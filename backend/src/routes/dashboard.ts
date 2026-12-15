import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { buildStorePublicUrl, THEME_HEX_MAP, type AppContext } from '../context.js';
import {
  mercadopagoConnections,
  orders,
  products,
  stores,
  subscriptions,
  users,
} from '../db/schema.js';
import {
  createSignedState,
  encryptSecret,
  verifySignedState,
} from '../lib/crypto.js';
import { createRequireAuth } from '../middleware/auth.js';

const MAX_ACTIVE_PRODUCTS = 10;

const updateStoreSchema = z.object({
  brandName: z.string().trim().min(2).max(40).optional(),
  categoryTitle: z.string().trim().min(2).max(60).optional(),
  themeId: z.enum(['pine', 'ink', 'emerald', 'sand', 'slate', 'espresso']).optional(),
  logoUrl: z.string().url().nullable().optional(),
  whatsappAlertsEnabled: z.boolean().optional(),
  whatsappPhone: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/, 'Usa formato internacional E.164 (ej. +525512345678).')
    .nullable()
    .optional(),
});

const createProductSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(500).optional(),
  priceMxn: z.number().int().min(1).max(999_999),
  imageUrl: z.string().min(1),
  thumbnailUrl: z.string().min(1).optional(),
  sortOrder: z.number().int().min(0).max(999).default(0),
  isActive: z.boolean().default(true),
});

const updateProductSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  priceMxn: z.number().int().min(1).max(999_999).optional(),
  imageUrl: z.string().min(1).optional(),
  thumbnailUrl: z.string().min(1).optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
  isActive: z.boolean().optional(),
});

const updateOrderSchema = z.object({
  fulfillmentStatus: z.enum(['new', 'preparing', 'shipped', 'delivered', 'cancelled']),
});

const domainSchema = z.object({
  customDomain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/, 'Dominio inválido.'),
});

export function registerDashboardRoutes(app: FastifyInstance, ctx: AppContext): void {
  const requireAuth = createRequireAuth(ctx);

  // Public OAuth callback authenticated via HMAC-signed state
  app.get('/api/v1/dashboard/mercadopago/callback', async (request, reply) => {
    const query = z
      .object({
        code: z.string().min(1),
        state: z.string().min(1),
      })
      .parse(request.query);

    const parsedState = verifySignedState<{ storeId: string; userId: string }>(
      query.state,
      ctx.env.OAUTH_STATE_SECRET
    );
    if (!parsedState) {
      return reply.code(400).send({ error: 'Estado OAuth inválido o expirado.' });
    }

    const tokens = await ctx.mp.exchangeOAuthCode(query.code);
    const accessEncrypted = encryptSecret(tokens.accessToken, ctx.env.ENCRYPTION_KEY_HEX);
    const refreshEncrypted = encryptSecret(tokens.refreshToken, ctx.env.ENCRYPTION_KEY_HEX);
    const expiresAt = new Date(Date.now() + tokens.expiresInSeconds * 1000);
    const now = new Date();

    await ctx.db
      .insert(mercadopagoConnections)
      .values({
        storeId: parsedState.storeId,
        mpUserId: tokens.mpUserId,
        accessTokenEncrypted: accessEncrypted,
        refreshTokenEncrypted: refreshEncrypted,
        tokenExpiresAt: expiresAt,
        liveMode: tokens.liveMode,
        connectedAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: mercadopagoConnections.storeId,
        set: {
          mpUserId: tokens.mpUserId,
          accessTokenEncrypted: accessEncrypted,
          refreshTokenEncrypted: refreshEncrypted,
          tokenExpiresAt: expiresAt,
          liveMode: tokens.liveMode,
          updatedAt: now,
        },
      });

    return reply.code(200).send({
      ok: true,
      storeId: parsedState.storeId,
      mpUserId: tokens.mpUserId,
      liveMode: tokens.liveMode,
    });
  });

  // All remaining dashboard endpoints require a valid merchant session
  app.register(async (protectedApp) => {
    protectedApp.addHook('preHandler', requireAuth);

    protectedApp.get('/api/v1/dashboard/store', async (request, reply) => {
      const { store, user } = request.auth!;
      return reply.code(200).send({
        ...store,
        whatsappPhone: user.whatsappPhone,
        storeUrl: buildStorePublicUrl(ctx.env, store),
      });
    });

    protectedApp.patch('/api/v1/dashboard/store', async (request, reply) => {
      const { store, user } = request.auth!;
      const body = updateStoreSchema.parse(request.body);
      const now = new Date();

      const result = await ctx.db.transaction(async (tx) => {
        if (body.whatsappPhone !== undefined) {
          await tx
            .update(users)
            .set({ whatsappPhone: body.whatsappPhone, updatedAt: now })
            .where(eq(users.id, user.id));
        }

        const [updatedStore] = await tx
          .update(stores)
          .set({
            ...(body.brandName !== undefined ? { brandName: body.brandName } : {}),
            ...(body.categoryTitle !== undefined ? { categoryTitle: body.categoryTitle } : {}),
            ...(body.themeId !== undefined
              ? { themeId: body.themeId, themeHex: THEME_HEX_MAP[body.themeId] }
              : {}),
            ...(body.logoUrl !== undefined ? { logoUrl: body.logoUrl } : {}),
            ...(body.whatsappAlertsEnabled !== undefined
              ? { whatsappAlertsEnabled: body.whatsappAlertsEnabled }
              : {}),
            updatedAt: now,
          })
          .where(eq(stores.id, store.id))
          .returning();

        return updatedStore;
      });

      return reply.code(200).send({
        ...result,
        storeUrl: buildStorePublicUrl(ctx.env, result),
      });
    });

    protectedApp.get('/api/v1/dashboard/products', async (request, reply) => {
      const { store } = request.auth!;
      const list = await ctx.db
        .select()
        .from(products)
        .where(eq(products.storeId, store.id))
        .orderBy(asc(products.sortOrder), asc(products.createdAt));

      return reply.code(200).send({
        items: list,
        activeCount: list.filter((p) => p.isActive).length,
        limit: MAX_ACTIVE_PRODUCTS,
      });
    });

    protectedApp.post('/api/v1/dashboard/products', async (request, reply) => {
      const { store } = request.auth!;
      const body = createProductSchema.parse(request.body);

      const outcome = await ctx.db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM stores WHERE id = ${store.id} FOR UPDATE`);

        if (body.isActive) {
          const countRes = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(products)
            .where(and(eq(products.storeId, store.id), eq(products.isActive, true)));

          if ((countRes[0]?.count ?? 0) >= MAX_ACTIVE_PRODUCTS) {
            return { conflict: true as const };
          }
        }

        const [created] = await tx
          .insert(products)
          .values({
            storeId: store.id,
            name: body.name,
            description: body.description ?? null,
            priceMxnCents: body.priceMxn * 100,
            imageUrl: body.imageUrl,
            thumbnailUrl: body.thumbnailUrl || body.imageUrl,
            sortOrder: body.sortOrder,
            isActive: body.isActive,
          })
          .returning();

        return { conflict: false as const, product: created };
      });

      if (outcome.conflict) {
        return reply.code(409).send({
          error: `Has alcanzado el límite de ${MAX_ACTIVE_PRODUCTS} productos activos del Plan Lite.`,
        });
      }

      return reply.code(201).send(outcome.product);
    });

    protectedApp.patch('/api/v1/dashboard/products/:id', async (request, reply) => {
      const { store } = request.auth!;
      const params = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = updateProductSchema.parse(request.body);

      const outcome = await ctx.db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM stores WHERE id = ${store.id} FOR UPDATE`);

        const existingRows = await tx
          .select()
          .from(products)
          .where(and(eq(products.id, params.id), eq(products.storeId, store.id)))
          .limit(1);

        if (existingRows.length === 0) {
          return { notFound: true as const };
        }

        const existing = existingRows[0];
        if (body.isActive === true && !existing.isActive) {
          const countRes = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(products)
            .where(and(eq(products.storeId, store.id), eq(products.isActive, true)));

          if ((countRes[0]?.count ?? 0) >= MAX_ACTIVE_PRODUCTS) {
            return { conflict: true as const };
          }
        }

        const [updated] = await tx
          .update(products)
          .set({
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.description !== undefined ? { description: body.description } : {}),
            ...(body.priceMxn !== undefined ? { priceMxnCents: body.priceMxn * 100 } : {}),
            ...(body.imageUrl !== undefined ? { imageUrl: body.imageUrl } : {}),
            ...(body.thumbnailUrl !== undefined ? { thumbnailUrl: body.thumbnailUrl } : {}),
            ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
            ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
            updatedAt: new Date(),
          })
          .where(and(eq(products.id, params.id), eq(products.storeId, store.id)))
          .returning();

        return { notFound: false as const, conflict: false as const, product: updated };
      });

      if (outcome.notFound) {
        return reply.code(404).send({ error: 'Producto no encontrado.' });
      }
      if (outcome.conflict) {
        return reply.code(409).send({
          error: `Has alcanzado el límite de ${MAX_ACTIVE_PRODUCTS} productos activos del Plan Lite.`,
        });
      }

      return reply.code(200).send(outcome.product);
    });

    protectedApp.delete('/api/v1/dashboard/products/:id', async (request, reply) => {
      const { store } = request.auth!;
      const params = z.object({ id: z.string().uuid() }).parse(request.params);

      const deleted = await ctx.db
        .delete(products)
        .where(and(eq(products.id, params.id), eq(products.storeId, store.id)))
        .returning({ id: products.id });

      if (deleted.length === 0) {
        return reply.code(404).send({ error: 'Producto no encontrado.' });
      }

      return reply.code(200).send({ ok: true, id: deleted[0].id });
    });

    protectedApp.get('/api/v1/dashboard/orders', async (request, reply) => {
      const { store } = request.auth!;
      const list = await ctx.db
        .select()
        .from(orders)
        .where(eq(orders.storeId, store.id))
        .orderBy(desc(orders.createdAt))
        .limit(100);

      return reply.code(200).send({ items: list });
    });

    protectedApp.patch('/api/v1/dashboard/orders/:id', async (request, reply) => {
      const { store } = request.auth!;
      const params = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = updateOrderSchema.parse(request.body);

      const [updated] = await ctx.db
        .update(orders)
        .set({ fulfillmentStatus: body.fulfillmentStatus, updatedAt: new Date() })
        .where(and(eq(orders.id, params.id), eq(orders.storeId, store.id)))
        .returning();

      if (!updated) {
        return reply.code(404).send({ error: 'Pedido no encontrado.' });
      }

      return reply.code(200).send(updated);
    });

    protectedApp.get('/api/v1/dashboard/mercadopago/connect', async (request, reply) => {
      const { store, user } = request.auth!;
      const state = createSignedState(
        { storeId: store.id, userId: user.id },
        ctx.env.OAUTH_STATE_SECRET
      );
      const connectUrl = ctx.mp.buildOAuthConnectUrl({ state });
      return reply.code(200).send({ connectUrl, state });
    });

    protectedApp.delete('/api/v1/dashboard/mercadopago', async (request, reply) => {
      const { store } = request.auth!;
      await ctx.db
        .delete(mercadopagoConnections)
        .where(eq(mercadopagoConnections.storeId, store.id));
      return reply.code(200).send({ ok: true });
    });

    protectedApp.post('/api/v1/dashboard/domain', async (request, reply) => {
      const { store } = request.auth!;
      const body = domainSchema.parse(request.body);
      const domain = body.customDomain;

      if (
        domain === ctx.env.STOREFRONT_ROOT_DOMAIN ||
        domain.endsWith(`.${ctx.env.STOREFRONT_ROOT_DOMAIN}`)
      ) {
        return reply.code(400).send({
          error: `Los subdominios *.${ctx.env.STOREFRONT_ROOT_DOMAIN} se asignan automáticamente.`,
        });
      }

      const taken = await ctx.db
        .select({ id: stores.id })
        .from(stores)
        .where(eq(stores.customDomain, domain))
        .limit(1);

      if (taken.length > 0 && taken[0].id !== store.id) {
        return reply.code(409).send({ error: 'Ese dominio ya está conectado a otra tienda.' });
      }

      const cfStatus = await ctx.domains.createCustomHostname(domain);

      await ctx.db
        .update(stores)
        .set({
          customDomain: domain,
          customDomainStatus: cfStatus.status,
          cfCustomHostnameId: cfStatus.hostnameId,
          updatedAt: new Date(),
        })
        .where(eq(stores.id, store.id));

      if (ctx.queues.domains) {
        await ctx.queues.domains.add('verify-domain', {
          storeId: store.id,
          customDomain: domain,
          cfCustomHostnameId: cfStatus.hostnameId,
        });
      }

      return reply.code(201).send(cfStatus);
    });

    protectedApp.get('/api/v1/dashboard/domain', async (request, reply) => {
      const { store } = request.auth!;
      if (!store.customDomain || !store.cfCustomHostnameId) {
        return reply.code(200).send({
          customDomain: null,
          status: 'none',
          dnsRecords: [],
        });
      }

      const liveStatus = await ctx.domains.getCustomHostnameStatus(
        store.cfCustomHostnameId,
        store.customDomain
      );

      if (liveStatus.status !== store.customDomainStatus) {
        await ctx.db
          .update(stores)
          .set({ customDomainStatus: liveStatus.status, updatedAt: new Date() })
          .where(eq(stores.id, store.id));
      }

      return reply.code(200).send(liveStatus);
    });

    protectedApp.delete('/api/v1/dashboard/domain', async (request, reply) => {
      const { store } = request.auth!;
      if (store.cfCustomHostnameId) {
        await ctx.domains.deleteCustomHostname(store.cfCustomHostnameId);
      }

      await ctx.db
        .update(stores)
        .set({
          customDomain: null,
          customDomainStatus: 'none',
          cfCustomHostnameId: null,
          updatedAt: new Date(),
        })
        .where(eq(stores.id, store.id));

      return reply.code(200).send({ ok: true });
    });

    protectedApp.get('/api/v1/dashboard/billing/subscription', async (request, reply) => {
      const { store } = request.auth!;
      const rows = await ctx.db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.storeId, store.id))
        .limit(1);

      return reply.code(200).send(rows[0] ?? null);
    });

    protectedApp.post('/api/v1/dashboard/billing/cancel', async (request, reply) => {
      const { store } = request.auth!;
      const rows = await ctx.db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.storeId, store.id))
        .limit(1);

      if (rows.length === 0) {
        return reply.code(404).send({ error: 'Suscripción no encontrada.' });
      }

      const sub = rows[0];
      if (sub.mpPreapprovalId) {
        await ctx.mp.cancelSubscriptionPreapproval(sub.mpPreapprovalId);
      }

      const now = new Date();
      const [updated] = await ctx.db
        .update(subscriptions)
        .set({
          status: 'cancelled',
          cancelAtPeriodEnd: true,
          cancelledAt: now,
          updatedAt: now,
        })
        .where(eq(subscriptions.id, sub.id))
        .returning();

      await ctx.db
        .update(stores)
        .set({ status: 'paused', updatedAt: now })
        .where(eq(stores.id, store.id));

      return reply.code(200).send({
        ok: true,
        subscription: updated,
      });
    });
  });
}
