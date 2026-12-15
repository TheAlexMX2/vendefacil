import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

type Argon2Fn = (
  algorithm: 'argon2id',
  parameters: {
    message: string;
    nonce: Buffer;
    parallelism: number;
    tagLength: number;
    memory: number;
    passes: number;
  },
  callback: (err: Error | null, derivedKey: Buffer) => void
) => void;

const nodeCrypto = crypto as typeof crypto & { argon2?: Argon2Fn };

const ARGON2_MEMORY = 65536;
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const KEY_LENGTH = 32;

function deriveArgon2id(password: string, salt: Buffer, memory = ARGON2_MEMORY, passes = ARGON2_PASSES, parallelism = ARGON2_PARALLELISM): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (typeof nodeCrypto.argon2 !== 'function') {
      reject(new Error('Argon2 no disponible en esta versión de Node'));
      return;
    }
    nodeCrypto.argon2(
      'argon2id',
      {
        message: password,
        nonce: salt,
        memory,
        passes,
        parallelism,
        tagLength: KEY_LENGTH,
      },
      (err, derived) => {
        if (err) reject(err);
        else resolve(derived);
      }
    );
  });
}

/**
 * Hashes a password with Node native Argon2id (or scrypt fallback on older runtimes).
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  if (typeof nodeCrypto.argon2 === 'function') {
    const derived = await deriveArgon2id(password, salt);
    return `argon2id$m=${ARGON2_MEMORY},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
  }

  const derived = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return `scrypt$16384$8$1$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts[0] === 'argon2id' && parts.length === 4) {
    const [, paramsStr, saltB64, hashB64] = parts;
    const params = Object.fromEntries(
      paramsStr.split(',').map((kv) => {
        const [k, v] = kv.split('=');
        return [k, Number(v)];
      })
    );
    const salt = Buffer.from(saltB64, 'base64url');
    const expected = Buffer.from(hashB64, 'base64url');
    if (!salt.length || !expected.length) return false;
    const derived = await deriveArgon2id(
      password,
      salt,
      params.m || ARGON2_MEMORY,
      params.t || ARGON2_PASSES,
      params.p || ARGON2_PARALLELISM
    );
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }

  if (parts[0] === 'scrypt' && parts.length === 6) {
    const salt = Buffer.from(parts[4], 'base64url');
    const expected = Buffer.from(parts[5], 'base64url');
    if (!salt.length || !expected.length) return false;
    const derived = (await scryptAsync(password, salt, expected.length)) as Buffer;
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }

  return false;
}

export function generateRandomToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function encryptSecret(plaintext: string, keyHex: string): string {
  const key = Buffer.from(keyHex, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptSecret(payload: string, keyHex: string): string {
  const [ivB64, tagB64, dataB64] = payload.split(':');
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Formato inválido de secreto cifrado');
  }
  const key = Buffer.from(keyHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function signHmacSha256(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

export function verifyHmacSha256(payload: string, signatureHex: string, secret: string): boolean {
  if (!/^[0-9a-fA-F]+$/.test(signatureHex)) return false;
  const expected = signHmacSha256(payload, secret);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signatureHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Verifies Mercado Pago webhook signature header (`x-signature: ts=...,v1=...`).
 */
export function verifyMercadoPagoSignature(params: {
  xSignature: string | undefined;
  xRequestId: string | undefined;
  dataId: string | undefined;
  secret: string;
}): boolean {
  const { xSignature, xRequestId, dataId, secret } = params;
  if (!xSignature || !xRequestId || !dataId || !secret) return false;

  const segments = Object.fromEntries(
    xSignature.split(',').map((part) => {
      const [k, v] = part.trim().split('=');
      return [k, v];
    })
  );

  const ts = segments.ts;
  const v1 = segments.v1;
  if (!ts || !v1) return false;

  const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
  return verifyHmacSha256(manifest, v1, secret);
}

export function createSignedState(payload: Record<string, unknown>, secret: string): string {
  const encoded = Buffer.from(
    JSON.stringify({ ...payload, iat: Date.now() }),
    'utf8'
  ).toString('base64url');
  const sig = signHmacSha256(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifySignedState<T extends Record<string, unknown>>(
  token: string,
  secret: string,
  maxAgeMs = 15 * 60 * 1000
): T | null {
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  if (!verifyHmacSha256(encoded, sig, secret)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T & {
      iat?: number;
    };
    if (!parsed.iat || Date.now() - parsed.iat > maxAgeMs) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
