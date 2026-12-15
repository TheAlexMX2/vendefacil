import { eq, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { buildStorePublicUrl, type AppContext } from '../context.js';
import {
  mercadopagoConnections,
  notificationLogs,
  orderItems,
  orders,
  stores,
  subscriptions,
  users,
  webhookEvents,
} from '../db/schema.js';
import { decryptSecret, verifyMercadoPagoSignature } from '../lib/crypto.js';
import { notifyOrderApproved } from '../services/whatsapp.js';

interface MercadoPagoWebhookBody {
  id?: string | number;
  type?: string;
  action?: string;
  data?: {
    id?: string | number;
    preference_id?: string;
    external_reference?: string;
  };
}

export function registerWebhookRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post('/api/v1/webhooks/mercadopago/subscriptions', async (request, reply) => {
    const body = (request.body || {}) as MercadoPagoWebhookBody;
    const query = (request.query || {}) as Record<string, string | undefined>;
    const dataId = String(body.data?.id ?? query['data.id'] ?? '');
    const xSignature = request.headers['x-signature'] as string | undefined;
    const xRequestId = request.headers['x-request-id'] as string | undefined;

    const valid = verifyMercadoPagoSignature({
      xSignature,
      xRequestId,
      dataId,
      secret: ctx.env.MP_WEBHOOK_SECRET,
    });
    if (!valid) {
      return reply.code(401).send({ error: 'Firma de webhook inválida.' });
    }

    const externalEventId = `sub:${body.id ?? xRequestId ?? dataId}`;
    const inserted = await ctx.db
      .insert(webhookEvents)
      .values({
        provider: 'mercadopago',
        externalEventId,
        topic: body.type || 'subscription_preapproval',
        payload: body as Record<string, unknown>,
        status: 'received',
      })
      .onConflictDoNothing()
      .returning({ id: webhookEvents.id });

    if (inserted.length === 0) {
      return reply.code(200).send({ ok: true, deduplicated: true });
    }

    const preapproval = await ctx.mp.getSubscriptionPreapproval(dataId);

    const subRows = await ctx.db
      .select({
        sub: subscriptions,
        store: stores,
        owner: users,
      })
      .from(subscriptions)
      .innerJoin(stores, eq(subscriptions.storeId, stores.id))
      .innerJoin(users, eq(stores.ownerId, users.id))
      .where(
        preapproval.externalReference
          ? or(
              eq(subscriptions.mpPreapprovalId, preapproval.id),
              eq(subscriptions.storeId, preapproval.externalReference)
            )
          : eq(subscriptions.mpPreapprovalId, preapproval.id)
      )
      .limit(1);

    if (subRows.length === 0) {
      await ctx.db
        .update(webhookEvents)
        .set({ status: 'ignored', processedAt: new Date() })
        .where(eq(webhookEvents.id, inserted[0].id));
      return reply.code(200).send({ ok: true, ignored: true });
    }

    const { sub, store, owner } = subRows[0];
    const now = new Date();
    const nextPeriodEnd = preapproval.nextPaymentDate
      ? new Date(preapproval.nextPaymentDate)
      : new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const mappedSubStatus =
      preapproval.status === 'authorized'
        ? 'authorized'
        : preapproval.status === 'cancelled'
          ? 'cancelled'
          : preapproval.status === 'paused'
            ? 'paused'
            : 'incomplete';

    const nextStoreStatus =
      mappedSubStatus === 'authorized'
        ? 'active'
        : mappedSubStatus === 'cancelled' || mappedSubStatus === 'paused'
          ? 'paused'
          : store.status;

    await ctx.db.transaction(async (tx) => {
      await tx
        .update(subscriptions)
        .set({
          status: mappedSubStatus,
          currentPeriodStart: mappedSubStatus === 'authorized' ? now : sub.currentPeriodStart,
          currentPeriodEnd: mappedSubStatus === 'authorized' ? nextPeriodEnd : sub.currentPeriodEnd,
          updatedAt: now,
        })
        .where(eq(subscriptions.id, sub.id));

      await tx
        .update(stores)
        .set({
          status: nextStoreStatus,
          publishedAt: nextStoreStatus === 'active' && !store.publishedAt ? now : store.publishedAt,
          updatedAt: now,
        })
        .where(eq(stores.id, store.id));

      await tx
        .update(webhookEvents)
        .set({ status: 'processed', processedAt: now })
        .where(eq(webhookEvents.id, inserted[0].id));
    });

    if (mappedSubStatus === 'authorized' && store.status !== 'active') {
      await ctx.email.sendWelcomeStoreActiveEmail({
        to: owner.email,
        fullName: owner.fullName,
        brandName: store.brandName,
        storeUrl: buildStorePublicUrl(ctx.env, store),
      });
    }

    return reply.code(200).send({ ok: true, status: mappedSubStatus, storeStatus: nextStoreStatus });
  });

  app.post('/api/v1/webhooks/mercadopago/payments', async (request, reply) => {
    const body = (request.body || {}) as MercadoPagoWebhookBody;
    const query = (request.query || {}) as Record<string, string | undefined>;
    const dataId = String(body.data?.id ?? query['data.id'] ?? '');
    const xSignature = request.headers['x-signature'] as string | undefined;
    const xRequestId = request.headers['x-request-id'] as string | undefined;

    const valid = verifyMercadoPagoSignature({
      xSignature,
      xRequestId,
      dataId,
      secret: ctx.env.MP_WEBHOOK_SECRET,
    });
    if (!valid) {
      return reply.code(401).send({ error: 'Firma de webhook inválida.' });
    }

    const externalEventId = `pay:${body.id ?? xRequestId ?? dataId}`;
    const inserted = await ctx.db
      .insert(webhookEvents)
      .values({
        provider: 'mercadopago',
        externalEventId,
        topic: body.type || 'payment',
        payload: body as Record<string, unknown>,
        status: 'received',
      })
      .onConflictDoNothing()
      .returning({ id: webhookEvents.id });

    if (inserted.length === 0) {
      return reply.code(200).send({ ok: true, deduplicated: true });
    }

    const matchConditions = [eq(orders.mpPaymentId, dataId)];
    if (body.data?.preference_id) {
      matchConditions.push(eq(orders.mpPreferenceId, body.data.preference_id));
    }
    if (
      body.data?.external_reference &&
      /^[0-9a-f-]{36}$/i.test(body.data.external_reference)
    ) {
      matchConditions.push(eq(orders.id, body.data.external_reference));
    }

    const orderRows = await ctx.db
      .select({
        order: orders,
        store: stores,
        owner: users,
        mpConn: mercadopagoConnections,
      })
      .from(orders)
      .innerJoin(stores, eq(orders.storeId, stores.id))
      .innerJoin(users, eq(stores.ownerId, users.id))
      .innerJoin(mercadopagoConnections, eq(mercadopagoConnections.storeId, stores.id))
      .where(or(...matchConditions))
      .limit(1);

    if (orderRows.length === 0) {
      await ctx.db
        .update(webhookEvents)
        .set({ status: 'ignored', processedAt: new Date() })
        .where(eq(webhookEvents.id, inserted[0].id));
      return reply.code(200).send({ ok: true, ignored: true });
    }

    const { order, store, owner, mpConn } = orderRows[0];
    const merchantToken = decryptSecret(mpConn.accessTokenEncrypted, ctx.env.ENCRYPTION_KEY_HEX);
    const paymentInfo = await ctx.mp.getPaymentById({
      merchantAccessToken: merchantToken,
      paymentId: dataId,
    });

    const now = new Date();
    const becameApproved = paymentInfo.status === 'approved' && order.paymentStatus !== 'approved';

    const [updatedOrder] = await ctx.db
      .update(orders)
      .set({
        mpPaymentId: paymentInfo.id,
        paymentStatus: paymentInfo.status,
        paymentMethodType: paymentInfo.paymentMethodType,
        paidAt: becameApproved ? now : order.paidAt,
        updatedAt: now,
      })
      .where(eq(orders.id, order.id))
      .returning();

    await ctx.db
      .update(webhookEvents)
      .set({ status: 'processed', processedAt: now })
      .where(eq(webhookEvents.id, inserted[0].id));

    if (becameApproved) {
      const items = await ctx.db
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, order.id));
      const itemsSummary = items
        .map((i) => `${i.productNameSnapshot} × ${i.quantity}`)
        .join(', ');

      if (ctx.queues.notifications && ctx.env.NODE_ENV !== 'test') {
        await ctx.queues.notifications.add('notify-order-paid', {
          orderId: order.id,
          storeId: store.id,
        });
      } else {
        await notifyOrderApproved({
          db: ctx.db,
          whatsappService: ctx.whatsapp,
          emailService: ctx.email,
          store,
          owner,
          order: updatedOrder,
          itemsSummary,
          logger: ctx.logger,
        });
      }
    }

    return reply.code(200).send({
      ok: true,
      orderNumber: updatedOrder.orderNumber,
      paymentStatus: updatedOrder.paymentStatus,
    });
  });

  app.post('/api/v1/webhooks/whatsapp', async (request, reply) => {
    const body = (request.body || {}) as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            statuses?: Array<{ id?: string; status?: string }>;
          };
        }>;
      }>;
    };

    const statuses =
      body.entry?.flatMap((e) => e.changes?.flatMap((c) => c.value?.statuses || []) || []) || [];

    for (const st of statuses) {
      if (!st.id || !st.status) continue;
      if (st.status === 'delivered' || st.status === 'failed' || st.status === 'sent') {
        await ctx.db
          .update(notificationLogs)
          .set({ status: st.status })
          .where(eq(notificationLogs.providerMessageId, st.id));
      }
    }

    return reply.code(200).send({ ok: true });
  });
}
