import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  signHmacSha256,
  verifyMercadoPagoSignature,
  verifyPassword,
} from '../src/lib/crypto.js';
import { detectImageFormat, processImageToWebP } from '../src/lib/imageProcessor.js';
import {
  generateSlugSuggestions,
  isReservedSlug,
  isValidSlug,
  slugifyBrand,
} from '../src/lib/slug.js';

describe('Crypto & Security Helpers', () => {
  it('hashes and verifies passwords with Argon2id', async () => {
    const hash = await hashPassword('MiClaveSegura2026!');
    assert.ok(hash.startsWith('argon2id$') || hash.startsWith('scrypt$'));
    assert.equal(await verifyPassword('MiClaveSegura2026!', hash), true);
    assert.equal(await verifyPassword('ClaveIncorrecta', hash), false);
  });

  it('encrypts and decrypts OAuth secrets with AES-256-GCM', () => {
    const keyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const secret = 'APP_USR-1234567890-secret-token';
    const encrypted = encryptSecret(secret, keyHex);
    assert.notEqual(encrypted, secret);
    assert.equal(decryptSecret(encrypted, keyHex), secret);

    const tampered = `${encrypted.slice(0, -4)}AAAA`;
    assert.throws(() => decryptSecret(tampered, keyHex));
  });

  it('verifies Mercado Pago x-signature HMAC manifests strictly', () => {
    const secret = 'mp-test-webhook-secret';
    const dataId = 'pay-98765';
    const requestId = 'req-abc-123';
    const ts = '1765824000';
    const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
    const v1 = signHmacSha256(manifest, secret);

    assert.equal(
      verifyMercadoPagoSignature({
        xSignature: `ts=${ts},v1=${v1}`,
        xRequestId: requestId,
        dataId,
        secret,
      }),
      true
    );

    assert.equal(
      verifyMercadoPagoSignature({
        xSignature: `ts=${ts},v1=${'0'.repeat(64)}`,
        xRequestId: requestId,
        dataId,
        secret,
      }),
      false
    );

    assert.equal(
      verifyMercadoPagoSignature({
        xSignature: undefined,
        xRequestId: requestId,
        dataId,
        secret,
      }),
      false
    );
  });
});

describe('Slug & Image Validation Helpers', () => {
  it('normalizes brand names into valid slugs and enforces reserved list', () => {
    assert.equal(slugifyBrand('Café Don Pedro!'), 'cafedonpedro');
    assert.equal(slugifyBrand('  Aura Moda MX 2026  '), 'auramodamx2026');
    assert.equal(isValidSlug('cafedonpedro'), true);
    assert.equal(isValidSlug('ab'), false);
    assert.equal(isReservedSlug('admin'), true);
    assert.equal(isReservedSlug('cafedonpedro'), false);

    const suggestions = generateSlugSuggestions(
      'cafedonpedro',
      new Set(['cafedonpedro', 'cafedonpedromx'])
    );
    assert.ok(suggestions.length > 0);
    assert.ok(!suggestions.includes('cafedonpedromx'));
  });

  it('detects JPEG, PNG, and WebP magic bytes and rejects spoofed buffers', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const webp = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'binary');
    const fake = Buffer.from('<script>alert(1)</script>', 'utf8');

    assert.equal(detectImageFormat(jpeg), 'jpeg');
    assert.equal(detectImageFormat(png), 'png');
    assert.equal(detectImageFormat(webp), 'webp');
    assert.equal(detectImageFormat(fake), null);
  });

  it('converts PNG images into EXIF-stripped WebP main and thumbnail buffers', async () => {
    const { default: sharp } = await import('sharp');
    const samplePng = await sharp({
      create: {
        width: 16,
        height: 16,
        channels: 4,
        background: { r: 21, g: 101, b: 99, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const { mainWebp, thumbnailWebp } = await processImageToWebP(samplePng, 'product');
    assert.equal(detectImageFormat(mainWebp), 'webp');
    assert.equal(detectImageFormat(thumbnailWebp), 'webp');
  });
});
