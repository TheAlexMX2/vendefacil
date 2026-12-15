import { and, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../context.js';
import { sessions, stores, users, type Store, type User } from '../db/schema.js';
import { generateRandomToken, sha256Hex } from '../lib/crypto.js';

export interface AuthContext {
  sessionId: string;
  user: User;
  store: Store;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

export async function createSession(
  ctx: AppContext,
  params: { userId: string; userAgent?: string; ipAddress?: string }
): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = generateRandomToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + ctx.env.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await ctx.db.insert(sessions).values({
    userId: params.userId,
    tokenHash,
    userAgent: params.userAgent?.slice(0, 300) ?? null,
    ipAddress: params.ipAddress ?? null,
    expiresAt,
  });

  return { rawToken, expiresAt };
}

export function setSessionCookie(
  ctx: AppContext,
  reply: FastifyReply,
  rawToken: string,
  expiresAt: Date
): void {
  reply.setCookie(ctx.env.SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: ctx.env.NODE_ENV === 'production',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(ctx: AppContext, reply: FastifyReply): void {
  reply.clearCookie(ctx.env.SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: ctx.env.NODE_ENV === 'production',
    path: '/',
  });
}

export function createRequireAuth(ctx: AppContext) {
  return async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
    // Enforce Origin verification on state-changing requests in production
    if (
      ctx.env.NODE_ENV === 'production' &&
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method)
    ) {
      const origin = request.headers.origin;
      const allowedOrigins = ctx.env.CORS_ORIGINS.split(',').map((s) => s.trim());
      if (origin && !allowedOrigins.includes(origin)) {
        return reply.code(403).send({ error: 'Origen no permitido.' });
      }
    }

    const rawToken = request.cookies[ctx.env.SESSION_COOKIE_NAME];
    if (!rawToken) {
      return reply.code(401).send({ error: 'Sesión requerida.' });
    }

    const tokenHash = sha256Hex(rawToken);
    const now = new Date();

    const rows = await ctx.db
      .select({
        sessionId: sessions.id,
        user: users,
        store: stores,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .innerJoin(stores, eq(stores.ownerId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, now),
          isNull(users.deletedAt)
        )
      )
      .limit(1);

    if (rows.length === 0) {
      return reply.code(401).send({ error: 'Sesión inválida o expirada.' });
    }

    request.auth = {
      sessionId: rows[0].sessionId,
      user: rows[0].user,
      store: rows[0].store,
    };
  };
}
