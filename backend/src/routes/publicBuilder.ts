import { eq, inArray, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  buildStorePublicUrl,
  PHOTO_PRESETS_CDN,
  THEME_HEX_MAP,
  type AppContext,
} from '../context.js';
import { authTokens, products, stores, subscriptions, users } from '../db/schema.js';
import { generateRandomToken, hashPassword, sha256Hex } from '../lib/crypto.js';
import { ALLOWED_IMAGE_MIME_TYPES, MAX_UPLOAD_BYTES } from '../lib/r2.js';
import {
  generateSlugSuggestions,
  isReservedSlug,
  isValidSlug,
  slugifyBrand,
} from '../lib/slug.js';
import { createSession, setSessionCookie } from '../middleware/auth.js';

const presignSchema = z.object({
  purpose: z.enum(['logo', 'product']),
  contentType: z.string().refine((v) => ALLOWED_IMAGE_MIME_TYPES.has(v), {
    message: 'Usa una imagen JPG, PNG o WebP.',
  }),
  sizeBytes: z.number().int().min(1).max(MAX_UPLOAD_BYTES, 'Tamaño máximo permitido: 5 MB.'),
});

const publishSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Escribe tu nombre completo.').max(100),
    email: z.string().trim().email('Ingresa un correo electrónico válido.'),
    authMode: z.enum(['password', 'magic_link']),
    password: z.string().optional(),
    brandName: z.string().trim().min(2, 'Escribe el nombre de tu marca.').max(40),
    slug: z.string().optional(),
    themeId: z.enum(['pine', 'ink', 'emerald', 'sand', 'slate', 'espresso']).default('pine'),
    logoTempKey: z.string().min(3).max(300).optional(),
    product: z.object({
      name: z.string().trim().min(1, 'Escribe el nombre de tu producto.').max(60),
      priceMxn: z.number().int().min(1).max(999_999),
      imageTempKey: z.string().min(3).max(300).optional(),
      presetId: z.string().optional(),
    }),
  })
  .superRefine((data, ctx) => {
    if (data.authMode === 'password') {
      if (!data.password || data.password.length < 8) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['password'],
          message: 'La contraseña debe tener al menos 8 caracteres.',
        });
      }
    }
  });

export function registerPublicBuilderRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/v1/subdomains/check', async (request, reply) => {
    const query = z
      .object({
        slug: z.string().default(''),
      })
      .parse(request.query);

    const normalized = slugifyBrand(query.slug);
    if (!isValidSlug(normalized)) {
      return reply.code(200).send({
        available: false,
        reason: 'invalid',
        normalizedSlug: normalized,
        suggestions: [],
      });
    }

    if (isReservedSlug(normalized)) {
      return reply.code(200).send({
        available: false,
        reason: 'reserved',
        normalizedSlug: normalized,
        suggestions: [],
      });
    }

    const existing = await ctx.db
      .select({ slug: stores.slug })
      .from(stores)
      .where(eq(stores.slug, normalized))
      .limit(1);

    if (existing.length === 0) {
      return reply.code(200).send({
        available: true,
        reason: 'available',
        normalizedSlug: normalized,
        suggestions: [],
      });
    }

    const baseCandidates = [
      `${normalized.slice(0, 34)}mx`,
      `${normalized.slice(0, 34)}tienda`,
      `${normalized.slice(0, 34)}2`,
      `${normalized.slice(0, 34)}3`,
      `${normalized.slice(0, 32)}oficial`,
    ];
    const takenRows = await ctx.db
      .select({ slug: stores.slug })
      .from(stores)
      .where(inArray(stores.slug, baseCandidates));
    const takenSet = new Set([normalized, ...takenRows.map((r) => r.slug)]);

    return reply.code(200).send({
      available: false,
      reason: 'taken',
      normalizedSlug: normalized,
      suggestions: generateSlugSuggestions(normalized, takenSet),
    });
  });

  app.post('/api/v1/uploads/presign', async (request, reply) => {
    const body = presignSchema.parse(request.body);
    const result = await ctx.r2.createPresignedUpload(body);
    return reply.code(200).send(result);
  });

  app.post('/api/v1/onboarding/publish', async (request, reply) => {
    const body = publishSchema.parse(request.body);
    const email = body.email.toLowerCase();
    const normalizedSlug = slugifyBrand(body.slug || body.brandName);

    if (!isValidSlug(normalizedSlug)) {
      return reply.code(400).send({
        error: 'El nombre de marca debe generar un subdominio de al menos 3 letras o números.',
      });
    }
    if (isReservedSlug(normalizedSlug)) {
      return reply.code(409).send({
        error: 'Ese subdominio está reservado. Elige otro nombre de marca.',
        suggestions: [],
      });
    }

    const [existingUsers, existingStores] = await Promise.all([
      ctx.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .limit(1),
      ctx.db
        .select({ slug: stores.slug })
        .from(stores)
        .where(
          or(
            eq(stores.slug, normalizedSlug),
            eq(stores.slug, `${normalizedSlug.slice(0, 34)}mx`),
            eq(stores.slug, `${normalizedSlug.slice(0, 34)}2`)
          )
        ),
    ]);

    if (existingUsers.length > 0) {
      return reply.code(409).send({
        error: 'Ya existe una cuenta registrada con ese correo. Inicia sesión para continuar.',
      });
    }

    const takenSet = new Set(existingStores.map((s) => s.slug));
    if (takenSet.has(normalizedSlug)) {
      return reply.code(409).send({
        error: 'Este subdominio ya está en uso.',
        suggestions: generateSlugSuggestions(normalizedSlug, takenSet),
      });
    }

    const passwordHash =
      body.authMode === 'password' && body.password ? await hashPassword(body.password) : null;

    const presetMedia =
      (body.product.presetId && PHOTO_PRESETS_CDN[body.product.presetId]) ||
      PHOTO_PRESETS_CDN['preset-bag'];

    const productImageUrl = body.product.imageTempKey
      ? ctx.r2.resolvePublicUrl(body.product.imageTempKey)
      : presetMedia.imageUrl;
    const productThumbnailUrl = body.product.imageTempKey
      ? ctx.r2.resolvePublicUrl(body.product.imageTempKey)
      : presetMedia.thumbnailUrl;

    const logoUrl = body.logoTempKey ? ctx.r2.resolvePublicUrl(body.logoTempKey) : null;
    const themeHex = THEME_HEX_MAP[body.themeId] || THEME_HEX_MAP.pine;

    const created = await ctx.db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          fullName: body.fullName,
          email,
          passwordHash,
        })
        .returning();

      const [store] = await tx
        .insert(stores)
        .values({
          ownerId: user.id,
          brandName: body.brandName,
          slug: normalizedSlug,
          themeId: body.themeId,
          themeHex,
          logoUrl,
          status: 'draft',
        })
        .returning();

      const [product] = await tx
        .insert(products)
        .values({
          storeId: store.id,
          name: body.product.name,
          priceMxnCents: body.product.priceMxn * 100,
          imageUrl: productImageUrl,
          thumbnailUrl: productThumbnailUrl,
          sortOrder: 0,
          isActive: true,
        })
        .returning();

      const [subscription] = await tx
        .insert(subscriptions)
        .values({
          storeId: store.id,
          planCode: 'lite_99_mxn',
          amountMxnCents: 9900,
          status: 'incomplete',
        })
        .returning();

      return { user, store, product, subscription };
    });

    const storeUrl = buildStorePublicUrl(ctx.env, created.store);
    const preapproval = await ctx.mp.createSubscriptionPreapproval({
      storeId: created.store.id,
      payerEmail: email,
      brandName: created.store.brandName,
      backUrl: `${ctx.env.APP_BASE_URL}/?publish=success&slug=${encodeURIComponent(created.store.slug)}`,
    });

    await ctx.db
      .update(subscriptions)
      .set({ mpPreapprovalId: preapproval.id, updatedAt: new Date() })
      .where(eq(subscriptions.id, created.subscription.id));

    if (ctx.queues.images && ctx.r2.isConfigured()) {
      if (body.logoTempKey) {
        await ctx.queues.images.add('process-logo', {
          tempKey: body.logoTempKey,
          storeId: created.store.id,
          purpose: 'logo',
        });
      }
      if (body.product.imageTempKey) {
        await ctx.queues.images.add('process-product', {
          tempKey: body.product.imageTempKey,
          storeId: created.store.id,
          purpose: 'product',
          targetId: created.product.id,
        });
      }
    }

    if (body.authMode === 'password') {
      const session = await createSession(ctx, {
        userId: created.user.id,
        userAgent: request.headers['user-agent'],
        ipAddress: request.ip,
      });
      setSessionCookie(ctx, reply, session.rawToken, session.expiresAt);
    } else {
      const rawMagicToken = generateRandomToken(32);
      await ctx.db.insert(authTokens).values({
        userId: created.user.id,
        purpose: 'magic_link',
        tokenHash: sha256Hex(rawMagicToken),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      });
      await ctx.email.sendMagicLinkEmail({
        to: email,
        fullName: created.user.fullName,
        verifyUrl: `${ctx.env.APP_BASE_URL}/auth/magic?token=${encodeURIComponent(rawMagicToken)}`,
      });
    }

    return reply.code(201).send({
      storeId: created.store.id,
      slug: created.store.slug,
      storeUrl,
      checkoutUrl: preapproval.initPoint,
      preapprovalId: preapproval.id,
      authMode: body.authMode,
    });
  });
}
