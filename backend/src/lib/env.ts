import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  APP_BASE_URL: z.string().url().default('http://localhost:5173'),
  STOREFRONT_ROOT_DOMAIN: z.string().min(3).default('vendefacil.online'),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),

  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgres://vendefacil:vendefacil_dev@127.0.0.1:5433/vendefacil'),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),

  SESSION_COOKIE_NAME: z.string().min(1).default('vf_session'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  ENCRYPTION_KEY_HEX: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY_HEX debe tener exactamente 64 caracteres hex (32 bytes)')
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  OAUTH_STATE_SECRET: z
    .string()
    .min(16)
    .default('dev-oauth-state-secret-change-in-production-32bytes'),

  R2_ACCOUNT_ID: z.string().default(''),
  R2_ACCESS_KEY_ID: z.string().default(''),
  R2_SECRET_ACCESS_KEY: z.string().default(''),
  R2_BUCKET_NAME: z.string().default('vendefacil-assets'),
  R2_PUBLIC_CDN_URL: z.string().default('https://cdn.vendefacil.online'),

  MP_ACCESS_TOKEN: z.string().default(''),
  MP_CLIENT_ID: z.string().default(''),
  MP_CLIENT_SECRET: z.string().default(''),
  MP_WEBHOOK_SECRET: z.string().default('dev-mp-webhook-secret-change-in-production'),
  MP_OAUTH_REDIRECT_URI: z
    .string()
    .default('http://localhost:3001/api/v1/dashboard/mercadopago/callback'),
  MP_PLAN_LITE_ID: z.string().default(''),
  MP_MOCK_MODE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),

  RESEND_API_KEY: z.string().default(''),
  EMAIL_FROM: z.string().default('VendeFácil <hola@vendefacil.online>'),

  WHATSAPP_PHONE_NUMBER_ID: z.string().default(''),
  WHATSAPP_ACCESS_TOKEN: z.string().default(''),
  WHATSAPP_TEMPLATE_ORDER_PAID: z.string().default('nuevo_pedido_pagado'),

  CLOUDFLARE_API_TOKEN: z.string().default(''),
  CLOUDFLARE_ZONE_ID: z.string().default(''),
  CLOUDFLARE_FALLBACK_ORIGIN: z.string().default('shops.vendefacil.online'),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  return envSchema.parse(raw);
}
