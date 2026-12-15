import { Queue, type ConnectionOptions } from 'bullmq';
import { Redis } from 'ioredis';

export const QUEUE_NAMES = {
  NOTIFICATIONS: 'notifications',
  IMAGES: 'images',
  DOMAINS: 'domains',
  OAUTH_REFRESH: 'oauth-refresh',
} as const;

export interface NotificationJobPayload {
  orderId: string;
  storeId: string;
}

export interface ImageProcessJobPayload {
  tempKey: string;
  storeId: string;
  purpose: 'logo' | 'product';
  targetId?: string;
}

export interface DomainVerifyJobPayload {
  storeId: string;
  customDomain: string;
  cfCustomHostnameId: string;
}

export interface AppQueues {
  redis: Redis | null;
  notifications: Queue<NotificationJobPayload> | null;
  images: Queue<ImageProcessJobPayload> | null;
  domains: Queue<DomainVerifyJobPayload> | null;
  oauthRefresh: Queue<Record<string, never>> | null;
  pingRedis(): Promise<'ok' | 'disabled' | 'error'>;
  close(): Promise<void>;
}

const DEFAULT_JOB_OPTIONS = {
  attempts: 5,
  backoff: {
    type: 'exponential' as const,
    delay: 2_000,
  },
  removeOnComplete: 500,
  removeOnFail: 1_000,
};

export function createQueues(redisUrl: string, enabled = true): AppQueues {
  if (!enabled || !redisUrl) {
    return {
      redis: null,
      notifications: null,
      images: null,
      domains: null,
      oauthRefresh: null,
      async pingRedis() {
        return 'disabled';
      },
      async close() {},
    };
  }

  const redis = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: true,
  });

  // Prevent unhandled error crashes when Redis is transiently unavailable
  redis.on('error', () => {});

  const connection = redis as unknown as ConnectionOptions;

  const notifications = new Queue<NotificationJobPayload>(QUEUE_NAMES.NOTIFICATIONS, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
  const images = new Queue<ImageProcessJobPayload>(QUEUE_NAMES.IMAGES, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
  const domains = new Queue<DomainVerifyJobPayload>(QUEUE_NAMES.DOMAINS, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
  const oauthRefresh = new Queue<Record<string, never>>(QUEUE_NAMES.OAUTH_REFRESH, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  return {
    redis,
    notifications,
    images,
    domains,
    oauthRefresh,
    async pingRedis() {
      try {
        if (redis.status === 'wait') {
          await redis.connect();
        }
        const res = await redis.ping();
        return res === 'PONG' ? 'ok' : 'error';
      } catch {
        return 'error';
      }
    },
    async close() {
      await Promise.allSettled([
        notifications.close(),
        images.close(),
        domains.close(),
        oauthRefresh.close(),
      ]);
      redis.disconnect();
    },
  };
}
