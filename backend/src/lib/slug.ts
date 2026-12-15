export const RESERVED_SLUGS = new Set([
  'www',
  'api',
  'app',
  'admin',
  'panel',
  'cdn',
  'assets',
  'billing',
  'auth',
  'soporte',
  'status',
  'vendefacil',
  'demo',
  'mail',
  'checkout',
  'static',
  'tiendas',
  'help',
  'docs',
]);

/**
 * Mirrors frontend `slugifyBrand` (`src/utils/formatters.js`), enforcing lowercase a-z0-9 up to 40 chars.
 */
export function slugifyBrand(name: string): string {
  if (!name || typeof name !== 'string') return '';
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 40);
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9]{3,40}$/.test(slug);
}

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}

export function generateSlugSuggestions(baseSlug: string, takenSlugs: Set<string>): string[] {
  const cleanBase = baseSlug.slice(0, 34);
  const candidates = [
    `${cleanBase}mx`,
    `${cleanBase}tienda`,
    `${cleanBase}2`,
    `${cleanBase}3`,
    `${cleanBase}oficial`,
  ];
  return candidates
    .filter((c) => isValidSlug(c) && !isReservedSlug(c) && !takenSlugs.has(c))
    .slice(0, 3);
}
