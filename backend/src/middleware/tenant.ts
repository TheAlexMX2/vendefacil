import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { AppContext } from '../context.js';
import { stores, type Store } from '../db/schema.js';

export function extractHostname(rawHost: string | undefined): string {
  if (!rawHost) return '';
  return rawHost.split(':')[0].trim().toLowerCase();
}

export async function resolvePublicStore(
  ctx: AppContext,
  request: FastifyRequest
): Promise<Store | null> {
  const query = request.query as { slug?: string } | undefined;
  const headerHost =
    (typeof request.headers['x-store-host'] === 'string'
      ? request.headers['x-store-host']
      : undefined) || request.headers.host;

  const host = extractHostname(headerHost);
  const rootDomain = ctx.env.STOREFRONT_ROOT_DOMAIN.toLowerCase();

  // 1. Check custom domain first when host is not our root domain or localhost
  if (
    host &&
    host !== rootDomain &&
    host !== `www.${rootDomain}` &&
    !host.endsWith(`.${rootDomain}`) &&
    host !== 'localhost' &&
    host !== '127.0.0.1'
  ) {
    const byDomain = await ctx.db
      .select()
      .from(stores)
      .where(and(eq(stores.customDomain, host), eq(stores.customDomainStatus, 'active')))
      .limit(1);
    if (byDomain.length > 0) return byDomain[0];
  }

  // 2. Check subdomain [slug].vendefacil.online
  let slug = '';
  if (host.endsWith(`.${rootDomain}`)) {
    slug = host.slice(0, -(rootDomain.length + 1));
  } else if (query?.slug && typeof query.slug === 'string') {
    slug = query.slug.trim().toLowerCase();
  }

  if (!slug || slug === 'www') return null;

  const bySlug = await ctx.db
    .select()
    .from(stores)
    .where(eq(stores.slug, slug))
    .limit(1);

  return bySlug[0] ?? null;
}
