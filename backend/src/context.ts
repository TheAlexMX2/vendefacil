import type { FastifyBaseLogger } from 'fastify';
import type pg from 'pg';
import type { Database } from './db/index.js';
import type { Store } from './db/schema.js';
import type { AppEnv } from './lib/env.js';
import type { AppQueues } from './lib/queues.js';
import type { R2Storage } from './lib/r2.js';
import type { CloudflareDomainsService } from './services/cloudflareDomains.js';
import type { EmailService } from './services/email.js';
import type { MercadoPagoService } from './services/mercadopago.js';
import type { WhatsAppService } from './services/whatsapp.js';

export const THEME_HEX_MAP: Record<string, string> = {
  pine: '#156563',
  ink: '#1C2434',
  emerald: '#147A5C',
  sand: '#E8E2D8',
  slate: '#3B627E',
  espresso: '#6B4B3A',
};

export const PHOTO_PRESETS_CDN: Record<string, { imageUrl: string; thumbnailUrl: string }> = {
  'preset-bag': {
    imageUrl: 'https://cdn.vendefacil.online/presets/cafe-bolsa-500g.webp',
    thumbnailUrl: 'https://cdn.vendefacil.online/presets/cafe-bolsa-500g-thumb.webp',
  },
  'preset-beans': {
    imageUrl: 'https://cdn.vendefacil.online/presets/grano-altura-500g.webp',
    thumbnailUrl: 'https://cdn.vendefacil.online/presets/grano-altura-500g-thumb.webp',
  },
  'preset-iced': {
    imageUrl: 'https://cdn.vendefacil.online/presets/cold-brew-355ml.webp',
    thumbnailUrl: 'https://cdn.vendefacil.online/presets/cold-brew-355ml-thumb.webp',
  },
  'preset-pastry': {
    imageUrl: 'https://cdn.vendefacil.online/presets/caja-desayuno.webp',
    thumbnailUrl: 'https://cdn.vendefacil.online/presets/caja-desayuno-thumb.webp',
  },
};

export interface AppContext {
  env: AppEnv;
  pool: pg.Pool;
  db: Database;
  queues: AppQueues;
  r2: R2Storage;
  mp: MercadoPagoService;
  email: EmailService;
  whatsapp: WhatsAppService;
  domains: CloudflareDomainsService;
  logger: FastifyBaseLogger;
}

export function buildStorePublicUrl(env: AppEnv, store: Pick<Store, 'slug' | 'customDomain' | 'customDomainStatus'>): string {
  if (store.customDomain && store.customDomainStatus === 'active') {
    return `https://${store.customDomain}`;
  }
  return `https://${store.slug}.${env.STOREFRONT_ROOT_DOMAIN}`;
}
