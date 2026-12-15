import { Worker, type ConnectionOptions } from 'bullmq';
import { eq, lt } from 'drizzle-orm';
import { Redis } from 'ioredis';
import pino from 'pino';
import { createDatabase } from './db/index.js';
import {
  mercadopagoConnections,
  orderItems,
  orders,
  products,
  stores,
  users,
} from './db/schema.js';
import { decryptSecret, encryptSecret } from './lib/crypto.js';
import { loadEnv } from './lib/env.js';
import { processImageToWebP } from './lib/imageProcessor.js';
import {
  createQueues,
  QUEUE_NAMES,
  type DomainVerifyJobPayload,
  type ImageProcessJobPayload,
  type NotificationJobPayload,
} from './lib/queues.js';
import { R2Storage } from './lib/r2.js';
import { CloudflareDomainsService } from './services/cloudflareDomains.js';
import { EmailService } from './services/email.js';
import { MercadoPagoService } from './services/mercadopago.js';
import { notifyOrderApproved, WhatsAppService } from './services/whatsapp.js';

async function startWorkers() {
  const env = loadEnv();
  const logger = pino({ level: env.NODE_ENV === 'production' ? 'info' : 'debug' });
  const { pool, db } = createDatabase(env.DATABASE_URL);
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const connection = redis as unknown as ConnectionOptions;

  const r2 = new R2Storage(env);
  const mp = new MercadoPagoService(env);
  const email = new EmailService(env);
  const whatsapp = new WhatsAppService(env);
  const domains = new CloudflareDomainsService(env);
  const queues = createQueues(env.REDIS_URL, true);

  // Schedule daily OAuth token refresh check at 04:00 AM
  await queues.oauthRefresh?.add(
    'daily-oauth-refresh',
    {},
    { repeat: { pattern: '0 4 * * *' }, jobId: 'daily-oauth-refresh' }
  );

  const notificationsWorker = new Worker<NotificationJobPayload>(
    QUEUE_NAMES.NOTIFICATIONS,
    async (job) => {
      const { orderId } = job.data;
      const rows = await db
        .select({
          order: orders,
          store: stores,
          owner: users,
        })
        .from(orders)
        .innerJoin(stores, eq(orders.storeId, stores.id))
        .innerJoin(users, eq(stores.ownerId, users.id))
        .where(eq(orders.id, orderId))
        .limit(1);

      if (rows.length === 0) return;

      const items = await db
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId));
      const itemsSummary = items
        .map((i) => `${i.productNameSnapshot} × ${i.quantity}`)
        .join(', ');

      await notifyOrderApproved({
        db,
        whatsappService: whatsapp,
        emailService: email,
        store: rows[0].store,
        owner: rows[0].owner,
        order: rows[0].order,
        itemsSummary,
      });
    },
    { connection }
  );

  const imagesWorker = new Worker<ImageProcessJobPayload>(
    QUEUE_NAMES.IMAGES,
    async (job) => {
      if (!r2.isConfigured()) return;
      const { tempKey, storeId, purpose, targetId } = job.data;
      const rawBuffer = await r2.getObjectBuffer(tempKey);
      const { mainWebp, thumbnailWebp } = await processImageToWebP(rawBuffer, purpose);

      const baseKey = tempKey.replace(/^raw\//, `stores/${storeId}/`).replace(/\.[^.]+$/, '');
      const mainUrl = await r2.putPublicObject(`${baseKey}.webp`, mainWebp, 'image/webp');
      const thumbUrl = await r2.putPublicObject(`${baseKey}-thumb.webp`, thumbnailWebp, 'image/webp');

      if (purpose === 'logo') {
        await db.update(stores).set({ logoUrl: mainUrl, updatedAt: new Date() }).where(eq(stores.id, storeId));
      } else if (purpose === 'product' && targetId) {
        await db
          .update(products)
          .set({ imageUrl: mainUrl, thumbnailUrl: thumbUrl, updatedAt: new Date() })
          .where(eq(products.id, targetId));
      }

      await r2.deleteObject(tempKey);
    },
    { connection }
  );

  const domainsWorker = new Worker<DomainVerifyJobPayload>(
    QUEUE_NAMES.DOMAINS,
    async (job) => {
      const { storeId, customDomain, cfCustomHostnameId } = job.data;
      const live = await domains.getCustomHostnameStatus(cfCustomHostnameId, customDomain);
      await db
        .update(stores)
        .set({ customDomainStatus: live.status, updatedAt: new Date() })
        .where(eq(stores.id, storeId));
    },
    { connection }
  );

  const oauthWorker = new Worker(
    QUEUE_NAMES.OAUTH_REFRESH,
    async () => {
      const threshold = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const expiring = await db
        .select()
        .from(mercadopagoConnections)
        .where(lt(mercadopagoConnections.tokenExpiresAt, threshold));

      for (const conn of expiring) {
        const refreshPlain = decryptSecret(conn.refreshTokenEncrypted, env.ENCRYPTION_KEY_HEX);
        const refreshed = await mp.refreshOAuthToken(refreshPlain);
        await db
          .update(mercadopagoConnections)
          .set({
            accessTokenEncrypted: encryptSecret(refreshed.accessToken, env.ENCRYPTION_KEY_HEX),
            refreshTokenEncrypted: encryptSecret(refreshed.refreshToken, env.ENCRYPTION_KEY_HEX),
            tokenExpiresAt: new Date(Date.now() + refreshed.expiresInSeconds * 1000),
            updatedAt: new Date(),
          })
          .where(eq(mercadopagoConnections.id, conn.id));
      }
    },
    { connection }
  );

  const shutdown = async () => {
    logger.info('Deteniendo workers BullMQ...');
    await Promise.allSettled([
      notificationsWorker.close(),
      imagesWorker.close(),
      domainsWorker.close(),
      oauthWorker.close(),
    ]);
    await queues.close();
    redis.disconnect();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  logger.info('Workers de VendeFácil iniciados correctamente.');
}

startWorkers().catch((err) => {
  console.error('Error iniciando workers:', err);
  process.exit(1);
});
