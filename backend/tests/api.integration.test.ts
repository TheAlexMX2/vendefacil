import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { mercadopagoConnections, notificationLogs, orders } from '../src/db/schema.js';
import { signHmacSha256 } from '../src/lib/crypto.js';
import { loadEnv } from '../src/lib/env.js';

function createMpHeaders(params: { dataId: string; requestId: string; secret: string }) {
  const ts = '1765824000';
  const manifest = `id:${params.dataId};request-id:${params.requestId};ts:${ts};`;
  const v1 = signHmacSha256(manifest, params.secret);
  return {
    'x-signature': `ts=${ts},v1=${v1}`,
    'x-request-id': params.requestId,
  };
}

function extractCookieValue(setCookieHeader: string | string[] | undefined, cookieName: string): string {
  const arr = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  for (const header of arr) {
    const match = header.match(new RegExp(`${cookieName}=([^;]+)`));
    if (match) return `${cookieName}=${match[1]}`;
  }
  throw new Error(`Cookie ${cookieName} no encontrada`);
}

describe('VendeFácil API Integration (PostgreSQL)', () => {
  let app: Awaited<ReturnType<typeof buildApp>>['app'];
  let ctx: Awaited<ReturnType<typeof buildApp>>['ctx'];

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL:
      process.env.DATABASE_URL ||
      'postgres://vendefacil:vendefacil_dev@127.0.0.1:5433/vendefacil',
    MP_MOCK_MODE: 'true',
  });

  let merchantCookie = '';
  let storeId = '';
  let preapprovalId = '';
  let initialProductId = '';

  before(async () => {
    const built = await buildApp({ env, enableQueues: false, disableRateLimit: true });
    app = built.app;
    ctx = built.ctx;

    await runMigrations(ctx.pool);
    await ctx.pool.query(
      'TRUNCATE TABLE webhook_events, notification_logs, order_items, orders, mercadopago_connections, subscriptions, products, stores, auth_tokens, sessions, users RESTART IDENTITY CASCADE'
    );
  });

  after(async () => {
    await app.close();
  });

  it('GET /healthz reports PostgreSQL ok', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.equal(body.db, 'ok');
  });

  it('GET /api/v1/subdomains/check validates available and reserved slugs', async () => {
    const freeRes = await app.inject({
      method: 'GET',
      url: '/api/v1/subdomains/check?slug=Café%20Don%20Pedro',
    });
    assert.equal(freeRes.statusCode, 200);
    assert.equal(freeRes.json().available, true);
    assert.equal(freeRes.json().normalizedSlug, 'cafedonpedro');

    const reservedRes = await app.inject({
      method: 'GET',
      url: '/api/v1/subdomains/check?slug=admin',
    });
    assert.equal(reservedRes.statusCode, 200);
    assert.equal(reservedRes.json().available, false);
    assert.equal(reservedRes.json().reason, 'reserved');
  });

  it('POST /api/v1/onboarding/publish creates draft store, product, subscription and session', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/onboarding/publish',
      payload: {
        fullName: 'Sofía Mendoza',
        email: 'sofia@cafedonpedro.mx',
        authMode: 'password',
        password: 'PasswordSeguro2026',
        brandName: 'Café Don Pedro',
        themeId: 'pine',
        product: {
          name: 'Café de Especialidad 500g',
          priceMxn: 280,
          presetId: 'preset-bag',
        },
      },
    });

    assert.equal(res.statusCode, 201);
    const body = res.json();
    assert.equal(body.slug, 'cafedonpedro');
    assert.equal(body.storeUrl, 'https://cafedonpedro.vendefacil.online');
    assert.ok(body.preapprovalId);

    storeId = body.storeId;
    preapprovalId = body.preapprovalId;
    merchantCookie = extractCookieValue(res.headers['set-cookie'], env.SESSION_COOKIE_NAME);

    // Subdomain check now shows taken with suggestions
    const takenRes = await app.inject({
      method: 'GET',
      url: '/api/v1/subdomains/check?slug=cafedonpedro',
    });
    assert.equal(takenRes.json().available, false);
    assert.equal(takenRes.json().reason, 'taken');
    assert.ok(takenRes.json().suggestions.length > 0);
  });

  it('POST /api/v1/webhooks/mercadopago/subscriptions enforces HMAC and activates store idempotently', async () => {
    // 1. Invalid signature -> 401
    const badRes = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/mercadopago/subscriptions',
      headers: {
        'x-signature': 'ts=1765824000,v1=deadbeef',
        'x-request-id': 'req-sub-bad',
      },
      payload: {
        id: 'evt-sub-bad',
        type: 'subscription_preapproval',
        data: { id: preapprovalId },
      },
    });
    assert.equal(badRes.statusCode, 401);

    // 2. Valid signature -> activates store
    const headers = createMpHeaders({
      dataId: preapprovalId,
      requestId: 'req-sub-ok-1',
      secret: env.MP_WEBHOOK_SECRET,
    });
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/mercadopago/subscriptions',
      headers,
      payload: {
        id: 'evt-sub-1',
        type: 'subscription_preapproval',
        data: { id: preapprovalId },
      },
    });
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.json().status, 'authorized');
    assert.equal(okRes.json().storeStatus, 'active');

    // 3. Duplicate delivery -> deduplicated
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/mercadopago/subscriptions',
      headers,
      payload: {
        id: 'evt-sub-1',
        type: 'subscription_preapproval',
        data: { id: preapprovalId },
      },
    });
    assert.equal(dupRes.statusCode, 200);
    assert.equal(dupRes.json().deduplicated, true);
  });

  it('supports login, magic-link, and password-reset flows', async () => {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'sofia@cafedonpedro.mx',
        password: 'PasswordSeguro2026',
      },
    });
    assert.equal(loginRes.statusCode, 200);
    assert.equal(loginRes.json().store.status, 'active');

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: merchantCookie },
    });
    assert.equal(meRes.statusCode, 200);
    assert.equal(meRes.json().store.id, storeId);

    // Magic link request + verify
    const outboxBefore = ctx.email.mockOutbox.length;
    const magicReq = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/magic-link',
      payload: { email: 'sofia@cafedonpedro.mx' },
    });
    assert.equal(magicReq.statusCode, 200);
    const sentMail = ctx.email.mockOutbox[outboxBefore];
    const tokenMatch = sentMail.text.match(/token=([^\s]+)/);
    assert.ok(tokenMatch?.[1]);

    const verifyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/magic-link/verify',
      payload: { token: decodeURIComponent(tokenMatch[1]) },
    });
    assert.equal(verifyRes.statusCode, 200);
    assert.equal(verifyRes.json().ok, true);

    // Password reset request + confirm
    const resetOutboxBefore = ctx.email.mockOutbox.length;
    const resetReq = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password-reset',
      payload: { email: 'sofia@cafedonpedro.mx' },
    });
    assert.equal(resetReq.statusCode, 200);
    const resetMail = ctx.email.mockOutbox[resetOutboxBefore];
    const resetTokenMatch = resetMail.text.match(/token=([^\s]+)/);
    assert.ok(resetTokenMatch?.[1]);

    const resetConfirm = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password-reset/confirm',
      payload: {
        token: decodeURIComponent(resetTokenMatch[1]),
        newPassword: 'PasswordNuevo2026',
      },
    });
    assert.equal(resetConfirm.statusCode, 200);

    const newLoginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'sofia@cafedonpedro.mx',
        password: 'PasswordNuevo2026',
      },
    });
    assert.equal(newLoginRes.statusCode, 200);
    merchantCookie = extractCookieValue(newLoginRes.headers['set-cookie'], env.SESSION_COOKIE_NAME);
  });

  it('enforces Plan Lite maximum of 10 active products per store', async () => {
    const listBefore = await app.inject({
      method: 'GET',
      url: '/api/v1/dashboard/products',
      headers: { cookie: merchantCookie },
    });
    assert.equal(listBefore.statusCode, 200);
    assert.equal(listBefore.json().activeCount, 1);
    initialProductId = listBefore.json().items[0].id;

    // Add 9 more active products (reaching 10)
    for (let i = 2; i <= 10; i++) {
      const addRes = await app.inject({
        method: 'POST',
        url: '/api/v1/dashboard/products',
        headers: { cookie: merchantCookie },
        payload: {
          name: `Producto Café #${i}`,
          priceMxn: 150 + i * 10,
          imageUrl: 'https://cdn.vendefacil.online/presets/cafe-bolsa-500g.webp',
        },
      });
      assert.equal(addRes.statusCode, 201);
    }

    // 11th active product must fail with 409 Conflict
    const eleventhRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dashboard/products',
      headers: { cookie: merchantCookie },
      payload: {
        name: 'Producto #11 Excedente',
        priceMxn: 299,
        imageUrl: 'https://cdn.vendefacil.online/presets/cafe-bolsa-500g.webp',
      },
    });
    assert.equal(eleventhRes.statusCode, 409);
  });

  it('connects merchant Mercado Pago OAuth (encrypted at rest) and processes direct checkout with 0% fee', async () => {
    const connectRes = await app.inject({
      method: 'GET',
      url: '/api/v1/dashboard/mercadopago/connect',
      headers: { cookie: merchantCookie },
    });
    assert.equal(connectRes.statusCode, 200);
    const { state } = connectRes.json();

    const callbackRes = await app.inject({
      method: 'GET',
      url: `/api/v1/dashboard/mercadopago/callback?code=mock-code-xyz&state=${encodeURIComponent(state)}`,
    });
    assert.equal(callbackRes.statusCode, 200);
    assert.equal(callbackRes.json().ok, true);

    const connRows = await ctx.db
      .select()
      .from(mercadopagoConnections)
      .where(eq(mercadopagoConnections.storeId, storeId));
    assert.equal(connRows.length, 1);
    assert.ok(!connRows[0].accessTokenEncrypted.includes('MOCK-APP-USR'));

    // Public storefront resolved by Host
    const storefrontRes = await app.inject({
      method: 'GET',
      url: '/api/v1/public/storefront',
      headers: { host: 'cafedonpedro.vendefacil.online' },
    });
    assert.equal(storefrontRes.statusCode, 200);
    const storefront = storefrontRes.json();
    assert.equal(storefront.store.brandName, 'Café Don Pedro');
    assert.equal(storefront.products.length, 10);
    assert.equal(storefront.store.ownerId, undefined);

    // Public checkout calculates total server-side and keeps marketplaceFee === 0
    const checkoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/public/checkout',
      headers: { host: 'cafedonpedro.vendefacil.online' },
      payload: {
        items: [{ productId: initialProductId, quantity: 2 }],
        buyer: {
          name: 'Carlos Ruiz',
          email: 'carlos@comprador.mx',
        },
      },
    });
    assert.equal(checkoutRes.statusCode, 201);
    const checkout = checkoutRes.json();
    assert.equal(checkout.totalMxnCents, 56_000);
    assert.equal(checkout.marketplaceFee, 0);

    // Enable WhatsApp alerts on merchant store
    const patchStore = await app.inject({
      method: 'PATCH',
      url: '/api/v1/dashboard/store',
      headers: { cookie: merchantCookie },
      payload: {
        whatsappAlertsEnabled: true,
        whatsappPhone: '+525512345678',
      },
    });
    assert.equal(patchStore.statusCode, 200);

    // Payment webhook 1: OXXO pending -> stays pending, does NOT send WhatsApp notification
    const oxxoPaymentId = 'oxxo-pending-111';
    const oxxoRes = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/mercadopago/payments',
      headers: createMpHeaders({
        dataId: oxxoPaymentId,
        requestId: 'req-pay-oxxo-1',
        secret: env.MP_WEBHOOK_SECRET,
      }),
      payload: {
        id: 'evt-pay-oxxo-1',
        type: 'payment',
        data: {
          id: oxxoPaymentId,
          external_reference: checkout.orderId,
        },
      },
    });
    assert.equal(oxxoRes.statusCode, 200);
    assert.equal(oxxoRes.json().paymentStatus, 'pending');

    const logsAfterPending = await ctx.db
      .select()
      .from(notificationLogs)
      .where(eq(notificationLogs.orderId, checkout.orderId));
    assert.equal(logsAfterPending.length, 0);

    // Payment webhook 2: Approved -> marks order approved and dispatches WhatsApp + buyer email logs
    const approvedPaymentId = 'card-approved-222';
    const approvedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/mercadopago/payments',
      headers: createMpHeaders({
        dataId: approvedPaymentId,
        requestId: 'req-pay-ok-2',
        secret: env.MP_WEBHOOK_SECRET,
      }),
      payload: {
        id: 'evt-pay-ok-2',
        type: 'payment',
        data: {
          id: approvedPaymentId,
          external_reference: checkout.orderId,
        },
      },
    });
    assert.equal(approvedRes.statusCode, 200);
    assert.equal(approvedRes.json().paymentStatus, 'approved');

    const [updatedOrder] = await ctx.db
      .select()
      .from(orders)
      .where(eq(orders.id, checkout.orderId));
    assert.ok(updatedOrder.paidAt);

    const logsAfterApproved = await ctx.db
      .select()
      .from(notificationLogs)
      .where(eq(notificationLogs.orderId, checkout.orderId));
    assert.ok(logsAfterApproved.some((l) => l.channel === 'whatsapp' && l.status === 'sent'));
    assert.ok(logsAfterApproved.some((l) => l.channel === 'email' && l.status === 'sent'));
  });

  it('manages custom domains, ARCO export, and 1-click subscription cancellation', async () => {
    const domainRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dashboard/domain',
      headers: { cookie: merchantCookie },
      payload: { customDomain: 'tienda.cafedonpedro.com' },
    });
    assert.equal(domainRes.statusCode, 201);
    assert.equal(domainRes.json().customDomain, 'tienda.cafedonpedro.com');

    const domainStatusRes = await app.inject({
      method: 'GET',
      url: '/api/v1/dashboard/domain',
      headers: { cookie: merchantCookie },
    });
    assert.equal(domainStatusRes.statusCode, 200);
    assert.equal(domainStatusRes.json().status, 'active');

    const arcoRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/arco/export',
      headers: { cookie: merchantCookie },
    });
    assert.equal(arcoRes.statusCode, 200);
    assert.equal(arcoRes.json().products.length, 10);
    assert.equal(arcoRes.json().orders.length, 1);

    const cancelRes = await app.inject({
      method: 'POST',
      url: '/api/v1/dashboard/billing/cancel',
      headers: { cookie: merchantCookie },
    });
    assert.equal(cancelRes.statusCode, 200);
    assert.equal(cancelRes.json().subscription.status, 'cancelled');
    assert.equal(cancelRes.json().subscription.cancelAtPeriodEnd, true);
  });
});
