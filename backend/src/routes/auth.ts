import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { buildStorePublicUrl, type AppContext } from '../context.js';
import {
  authTokens,
  mercadopagoConnections,
  orders,
  products,
  sessions,
  stores,
  subscriptions,
  users,
} from '../db/schema.js';
import {
  generateRandomToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../lib/crypto.js';
import {
  clearSessionCookie,
  createRequireAuth,
  createSession,
  setSessionCookie,
} from '../middleware/auth.js';

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const emailOnlySchema = z.object({
  email: z.string().trim().email(),
});

const magicVerifySchema = z.object({
  token: z.string().min(16),
});

const resetConfirmSchema = z.object({
  token: z.string().min(16),
  newPassword: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres.'),
});

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  const requireAuth = createRequireAuth(ctx);

  app.post('/api/v1/auth/login', async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const email = body.email.toLowerCase();

    const rows = await ctx.db
      .select({
        user: users,
        store: stores,
      })
      .from(users)
      .innerJoin(stores, eq(stores.ownerId, users.id))
      .where(and(eq(users.email, email), isNull(users.deletedAt)))
      .limit(1);

    if (rows.length === 0 || !rows[0].user.passwordHash) {
      return reply.code(401).send({ error: 'Correo o contraseña incorrectos.' });
    }

    const valid = await verifyPassword(body.password, rows[0].user.passwordHash);
    if (!valid) {
      return reply.code(401).send({ error: 'Correo o contraseña incorrectos.' });
    }

    const session = await createSession(ctx, {
      userId: rows[0].user.id,
      userAgent: request.headers['user-agent'],
      ipAddress: request.ip,
    });
    setSessionCookie(ctx, reply, session.rawToken, session.expiresAt);

    return reply.code(200).send({
      user: {
        id: rows[0].user.id,
        fullName: rows[0].user.fullName,
        email: rows[0].user.email,
      },
      store: {
        id: rows[0].store.id,
        brandName: rows[0].store.brandName,
        slug: rows[0].store.slug,
        status: rows[0].store.status,
        storeUrl: buildStorePublicUrl(ctx.env, rows[0].store),
      },
    });
  });

  app.post('/api/v1/auth/magic-link', async (request, reply) => {
    const body = emailOnlySchema.parse(request.body);
    const email = body.email.toLowerCase();

    const found = await ctx.db
      .select()
      .from(users)
      .where(and(eq(users.email, email), isNull(users.deletedAt)))
      .limit(1);

    if (found.length > 0) {
      const rawToken = generateRandomToken(32);
      await ctx.db.insert(authTokens).values({
        userId: found[0].id,
        purpose: 'magic_link',
        tokenHash: sha256Hex(rawToken),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      });
      await ctx.email.sendMagicLinkEmail({
        to: email,
        fullName: found[0].fullName,
        verifyUrl: `${ctx.env.APP_BASE_URL}/auth/magic?token=${encodeURIComponent(rawToken)}`,
      });
    }

    return reply.code(200).send({
      ok: true,
      message: 'Si el correo está registrado, enviaremos un enlace de acceso.',
    });
  });

  app.post('/api/v1/auth/magic-link/verify', async (request, reply) => {
    const body = magicVerifySchema.parse(request.body);
    const tokenHash = sha256Hex(body.token);
    const now = new Date();

    const verified = await ctx.db.transaction(async (tx) => {
      const rows = await tx
        .select({
          tokenRow: authTokens,
          user: users,
          store: stores,
        })
        .from(authTokens)
        .innerJoin(users, eq(authTokens.userId, users.id))
        .innerJoin(stores, eq(stores.ownerId, users.id))
        .where(
          and(
            eq(authTokens.tokenHash, tokenHash),
            eq(authTokens.purpose, 'magic_link'),
            isNull(authTokens.consumedAt),
            gt(authTokens.expiresAt, now),
            isNull(users.deletedAt)
          )
        )
        .limit(1);

      if (rows.length === 0) return null;

      await tx
        .update(authTokens)
        .set({ consumedAt: now })
        .where(eq(authTokens.id, rows[0].tokenRow.id));

      await tx
        .update(users)
        .set({
          emailVerifiedAt: sql`COALESCE(${users.emailVerifiedAt}, ${now})`,
          updatedAt: now,
        })
        .where(eq(users.id, rows[0].user.id));

      return rows[0];
    });

    if (!verified) {
      return reply.code(401).send({ error: 'Enlace inválido o expirado.' });
    }

    const session = await createSession(ctx, {
      userId: verified.user.id,
      userAgent: request.headers['user-agent'],
      ipAddress: request.ip,
    });
    setSessionCookie(ctx, reply, session.rawToken, session.expiresAt);

    return reply.code(200).send({
      ok: true,
      user: {
        id: verified.user.id,
        fullName: verified.user.fullName,
        email: verified.user.email,
      },
      store: {
        id: verified.store.id,
        brandName: verified.store.brandName,
        slug: verified.store.slug,
        status: verified.store.status,
      },
    });
  });

  app.post('/api/v1/auth/password-reset', async (request, reply) => {
    const body = emailOnlySchema.parse(request.body);
    const email = body.email.toLowerCase();

    const found = await ctx.db
      .select()
      .from(users)
      .where(and(eq(users.email, email), isNull(users.deletedAt)))
      .limit(1);

    if (found.length > 0) {
      const rawToken = generateRandomToken(32);
      await ctx.db.insert(authTokens).values({
        userId: found[0].id,
        purpose: 'password_reset',
        tokenHash: sha256Hex(rawToken),
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      });
      await ctx.email.sendPasswordResetEmail({
        to: email,
        fullName: found[0].fullName,
        resetUrl: `${ctx.env.APP_BASE_URL}/auth/reset?token=${encodeURIComponent(rawToken)}`,
      });
    }

    return reply.code(200).send({
      ok: true,
      message: 'Si tu correo existe en VendeFácil, enviaremos instrucciones para restablecer tu acceso.',
    });
  });

  app.post('/api/v1/auth/password-reset/confirm', async (request, reply) => {
    const body = resetConfirmSchema.parse(request.body);
    const tokenHash = sha256Hex(body.token);
    const now = new Date();
    const newHash = await hashPassword(body.newPassword);

    const updated = await ctx.db.transaction(async (tx) => {
      const rows = await tx
        .select({ tokenRow: authTokens })
        .from(authTokens)
        .innerJoin(users, eq(authTokens.userId, users.id))
        .where(
          and(
            eq(authTokens.tokenHash, tokenHash),
            eq(authTokens.purpose, 'password_reset'),
            isNull(authTokens.consumedAt),
            gt(authTokens.expiresAt, now),
            isNull(users.deletedAt)
          )
        )
        .limit(1);

      if (rows.length === 0) return false;

      const userId = rows[0].tokenRow.userId;
      await tx
        .update(authTokens)
        .set({ consumedAt: now })
        .where(eq(authTokens.id, rows[0].tokenRow.id));

      await tx
        .update(users)
        .set({ passwordHash: newHash, updatedAt: now })
        .where(eq(users.id, userId));

      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

      return true;
    });

    if (!updated) {
      return reply.code(400).send({ error: 'Token de recuperación inválido o expirado.' });
    }

    return reply.code(200).send({ ok: true });
  });

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const rawToken = request.cookies[ctx.env.SESSION_COOKIE_NAME];
    if (rawToken) {
      await ctx.db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(eq(sessions.tokenHash, sha256Hex(rawToken)));
    }
    clearSessionCookie(ctx, reply);
    return reply.code(200).send({ ok: true });
  });

  app.get('/api/v1/auth/me', { preHandler: requireAuth }, async (request, reply) => {
    const auth = request.auth!;

    const [subRows, mpRows] = await Promise.all([
      ctx.db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.storeId, auth.store.id))
        .limit(1),
      ctx.db
        .select({
          mpUserId: mercadopagoConnections.mpUserId,
          liveMode: mercadopagoConnections.liveMode,
          connectedAt: mercadopagoConnections.connectedAt,
        })
        .from(mercadopagoConnections)
        .where(eq(mercadopagoConnections.storeId, auth.store.id))
        .limit(1),
    ]);

    return reply.code(200).send({
      user: {
        id: auth.user.id,
        fullName: auth.user.fullName,
        email: auth.user.email,
        whatsappPhone: auth.user.whatsappPhone,
      },
      store: {
        id: auth.store.id,
        brandName: auth.store.brandName,
        slug: auth.store.slug,
        categoryTitle: auth.store.categoryTitle,
        themeId: auth.store.themeId,
        themeHex: auth.store.themeHex,
        logoUrl: auth.store.logoUrl,
        whatsappAlertsEnabled: auth.store.whatsappAlertsEnabled,
        customDomain: auth.store.customDomain,
        customDomainStatus: auth.store.customDomainStatus,
        status: auth.store.status,
        storeUrl: buildStorePublicUrl(ctx.env, auth.store),
      },
      subscription: subRows[0] ?? null,
      mercadopago: mpRows[0] ?? null,
    });
  });

  // LFPDPPP ARCO: Portability / Access export
  app.get('/api/v1/auth/arco/export', { preHandler: requireAuth }, async (request, reply) => {
    const auth = request.auth!;

    const [storeProducts, storeOrders] = await Promise.all([
      ctx.db.select().from(products).where(eq(products.storeId, auth.store.id)),
      ctx.db.select().from(orders).where(eq(orders.storeId, auth.store.id)),
    ]);

    return reply.code(200).send({
      exportedAt: new Date().toISOString(),
      user: {
        id: auth.user.id,
        fullName: auth.user.fullName,
        email: auth.user.email,
        whatsappPhone: auth.user.whatsappPhone,
        createdAt: auth.user.createdAt,
      },
      store: auth.store,
      products: storeProducts,
      orders: storeOrders,
    });
  });

  // LFPDPPP ARCO: Account deletion / anonymization
  app.delete('/api/v1/auth/arco/account', { preHandler: requireAuth }, async (request, reply) => {
    const auth = request.auth!;
    const now = new Date();

    await ctx.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          fullName: 'Usuario eliminado',
          email: `deleted-${auth.user.id}@deleted.vendefacil.invalid`,
          passwordHash: null,
          whatsappPhone: null,
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, auth.user.id));

      await tx
        .update(stores)
        .set({ status: 'paused', updatedAt: now })
        .where(eq(stores.id, auth.store.id));

      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, auth.user.id), isNull(sessions.revokedAt)));
    });

    clearSessionCookie(ctx, reply);
    return reply.code(200).send({ ok: true });
  });
}
