import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { buildStorePublicUrl, type AppContext } from '../context.js';
import {
  mercadopagoConnections,
  orderItems,
  orders,
  products,
} from '../db/schema.js';
import { decryptSecret } from '../lib/crypto.js';
import { resolvePublicStore } from '../middleware/tenant.js';

const checkoutSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().min(1).max(99),
      })
    )
    .min(1)
    .max(10),
  buyer: z.object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().email(),
    phone: z.string().trim().max(25).optional(),
  }),
});

export function registerStorefrontRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/v1/public/storefront', async (request, reply) => {
    const store = await resolvePublicStore(ctx, request);
    if (!store || store.status !== 'active') {
      return reply.code(404).send({ error: 'Tienda no disponible.' });
    }

    const catalog = await ctx.db
      .select({
        id: products.id,
        name: products.name,
        description: products.description,
        priceMxnCents: products.priceMxnCents,
        imageUrl: products.imageUrl,
        thumbnailUrl: products.thumbnailUrl,
        sortOrder: products.sortOrder,
      })
      .from(products)
      .where(and(eq(products.storeId, store.id), eq(products.isActive, true)))
      .orderBy(asc(products.sortOrder), asc(products.createdAt))
      .limit(10);

    return reply.code(200).send({
      store: {
        brandName: store.brandName,
        slug: store.slug,
        categoryTitle: store.categoryTitle,
        themeId: store.themeId,
        themeHex: store.themeHex,
        logoUrl: store.logoUrl,
        storeUrl: buildStorePublicUrl(ctx.env, store),
      },
      products: catalog,
    });
  });

  app.post('/api/v1/public/checkout', async (request, reply) => {
    const store = await resolvePublicStore(ctx, request);
    if (!store || store.status !== 'active') {
      return reply.code(404).send({ error: 'Tienda no disponible.' });
    }

    const body = checkoutSchema.parse(request.body);

    const mpRows = await ctx.db
      .select()
      .from(mercadopagoConnections)
      .where(eq(mercadopagoConnections.storeId, store.id))
      .limit(1);

    if (mpRows.length === 0) {
      return reply.code(422).send({
        error: 'Esta tienda aún no termina de vincular su cuenta de Mercado Pago.',
      });
    }

    const productIds = [...new Set(body.items.map((i) => i.productId))];
    const dbProducts = await ctx.db
      .select()
      .from(products)
      .where(
        and(
          eq(products.storeId, store.id),
          eq(products.isActive, true),
          inArray(products.id, productIds)
        )
      );

    const productMap = new Map(dbProducts.map((p) => [p.id, p]));
    if (productMap.size !== productIds.length) {
      return reply.code(400).send({ error: 'Uno o más productos no están disponibles.' });
    }

    let totalMxnCents = 0;
    const normalizedItems = body.items.map((reqItem) => {
      const product = productMap.get(reqItem.productId)!;
      totalMxnCents += product.priceMxnCents * reqItem.quantity;
      return {
        productId: product.id,
        name: product.name,
        unitPriceMxnCents: product.priceMxnCents,
        quantity: reqItem.quantity,
      };
    });

    const createdOrder = await ctx.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM stores WHERE id = ${store.id} FOR UPDATE`);

      const countRes = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(orders)
        .where(eq(orders.storeId, store.id));
      const seq = (countRes[0]?.count ?? 0) + 1;
      const orderNumber = `VF-${String(seq).padStart(6, '0')}`;

      const [order] = await tx
        .insert(orders)
        .values({
          storeId: store.id,
          orderNumber,
          buyerName: body.buyer.name,
          buyerEmail: body.buyer.email.toLowerCase(),
          buyerPhone: body.buyer.phone ?? null,
          totalMxnCents,
          paymentStatus: 'pending',
          fulfillmentStatus: 'new',
        })
        .returning();

      await tx.insert(orderItems).values(
        normalizedItems.map((item) => ({
          orderId: order.id,
          productId: item.productId,
          productNameSnapshot: item.name,
          unitPriceMxnCents: item.unitPriceMxnCents,
          quantity: item.quantity,
        }))
      );

      return order;
    });

    const merchantAccessToken = decryptSecret(
      mpRows[0].accessTokenEncrypted,
      ctx.env.ENCRYPTION_KEY_HEX
    );
    const storePublicUrl = buildStorePublicUrl(ctx.env, store);
    const apiBase = `${request.protocol}://${request.hostname}${request.port ? `:${request.port}` : ''}`;

    const preference = await ctx.mp.createDirectCheckoutPreference({
      merchantAccessToken,
      orderId: createdOrder.id,
      orderNumber: createdOrder.orderNumber,
      items: normalizedItems.map((i) => ({
        title: i.name,
        quantity: i.quantity,
        unitPriceMxn: Math.round(i.unitPriceMxnCents / 100),
      })),
      buyer: {
        name: body.buyer.name,
        email: body.buyer.email.toLowerCase(),
      },
      notificationUrl: `${apiBase}/api/v1/webhooks/mercadopago/payments`,
      backUrls: {
        success: `${storePublicUrl}/?order=${encodeURIComponent(createdOrder.orderNumber)}&status=approved`,
        pending: `${storePublicUrl}/?order=${encodeURIComponent(createdOrder.orderNumber)}&status=pending`,
        failure: `${storePublicUrl}/?order=${encodeURIComponent(createdOrder.orderNumber)}&status=failure`,
      },
    });

    await ctx.db
      .update(orders)
      .set({ mpPreferenceId: preference.preferenceId, updatedAt: new Date() })
      .where(eq(orders.id, createdOrder.id));

    return reply.code(201).send({
      orderId: createdOrder.id,
      orderNumber: createdOrder.orderNumber,
      totalMxnCents,
      marketplaceFee: preference.marketplaceFee,
      preferenceId: preference.preferenceId,
      initPoint: preference.initPoint,
    });
  });
}
