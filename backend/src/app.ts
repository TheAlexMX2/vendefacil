import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { AppContext } from './context.js';
import { createDatabase } from './db/index.js';
import { loadEnv, type AppEnv } from './lib/env.js';
import { createQueues } from './lib/queues.js';
import { R2Storage } from './lib/r2.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerDashboardRoutes } from './routes/dashboard.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerPublicBuilderRoutes } from './routes/publicBuilder.js';
import { registerStorefrontRoutes } from './routes/storefront.js';
import { registerWebhookRoutes } from './routes/webhooks.js';
import { CloudflareDomainsService } from './services/cloudflareDomains.js';
import { EmailService } from './services/email.js';
import { MercadoPagoService } from './services/mercadopago.js';
import { WhatsAppService } from './services/whatsapp.js';

export interface BuildAppOptions {
  env?: AppEnv;
  enableQueues?: boolean;
  disableRateLimit?: boolean;
  logLevel?: string;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<{
  app: FastifyInstance;
  ctx: AppContext;
}> {
  const env = options.env ?? loadEnv();

  const app = Fastify({
    logger: {
      level: options.logLevel ?? (env.NODE_ENV === 'test' ? 'silent' : 'info'),
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          '*.password',
          '*.newPassword',
          '*.accessToken',
          '*.refreshToken',
          '*.access_token',
          '*.refresh_token',
        ],
        censor: '[REDACTED]',
      },
    },
    trustProxy: true,
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
  });

  await app.register(cookie);

  const allowedOrigins = env.CORS_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  await app.register(cors, {
    origin: allowedOrigins.length > 0 ? allowedOrigins : true,
    credentials: true,
  });

  if (!options.disableRateLimit && env.NODE_ENV !== 'test') {
    await app.register(rateLimit, {
      max: 120,
      timeWindow: '1 minute',
    });
  }

  const { pool, db } = createDatabase(env.DATABASE_URL);
  const queues = createQueues(env.REDIS_URL, options.enableQueues ?? env.NODE_ENV !== 'test');
  const r2 = new R2Storage(env);
  const mp = new MercadoPagoService(env);
  const email = new EmailService(env, app.log);
  const whatsapp = new WhatsAppService(env, app.log);
  const domains = new CloudflareDomainsService(env);

  const ctx: AppContext = {
    env,
    pool,
    db,
    queues,
    r2,
    mp,
    email,
    whatsapp,
    domains,
    logger: app.log,
  };

  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: err.issues[0]?.message || 'Datos de entrada inválidos.',
        issues: err.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      });
    }

    const pgErr = err as { code?: string; message?: string };
    if (pgErr.code === '23505') {
      return reply.code(409).send({
        error: 'Conflicto: el registro ya existe.',
      });
    }

    app.log.error({ err }, 'Error no controlado en API');
    return reply.code(500).send({
      error: 'Error interno del servidor.',
    });
  });

  registerHealthRoutes(app, ctx);
  registerPublicBuilderRoutes(app, ctx);
  registerAuthRoutes(app, ctx);
  registerDashboardRoutes(app, ctx);
  registerStorefrontRoutes(app, ctx);
  registerWebhookRoutes(app, ctx);

  app.addHook('onClose', async () => {
    await queues.close();
    await pool.end();
  });

  return { app, ctx };
}
