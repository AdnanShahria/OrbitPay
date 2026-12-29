/**
 * Timing-safe cryptography utilities built on standard Web Crypto API (crypto.subtle).
 * Fully compatible with Cloudflare Workers / Pages Functions edge runtime.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const HMAC_KEY_CACHE_MAX = 128;
const hmacKeyCache = new Map<string, Promise<CryptoKey>>();

/**
 * Returns a cached HMAC-SHA256 CryptoKey for `secret` (bounded LRU Map) to avoid
 * re-importing the raw key material on every JWT verify/sign or webhook HMAC call.
 */
function getHmacSha256Key(secret: string): Promise<CryptoKey> {
  const cached = hmacKeyCache.get(secret);
  if (cached) {
    hmacKeyCache.delete(secret);
    hmacKeyCache.set(secret, cached);
    return cached;
  }

  const keyPromise = crypto.subtle
    .importKey(
      'raw',
      textEncoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    )
    .catch((err) => {
      hmacKeyCache.delete(secret);
      throw err;
    });

  if (hmacKeyCache.size >= HMAC_KEY_CACHE_MAX) {
    const oldestKey = hmacKeyCache.keys().next().value;
    if (oldestKey !== undefined) {
      hmacKeyCache.delete(oldestKey);
    }
  }
  hmacKeyCache.set(secret, keyPromise);
  return keyPromise;
}

/**
 * Constant-time string equality check to mitigate timing attack side-channels.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Converts ArrayBuffer to lowercase hex string.
 */
export function bufferToHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Converts hex string to Uint8Array.
 */
export function hexToUint8Array(hex: string): Uint8Array {
  const sanitized = hex.trim();
  const match = sanitized.match(/.{1,2}/g) || [];
  return new Uint8Array(match.map((byte) => parseInt(byte, 16)));
}

/**
 * Returns a strict ArrayBuffer copy backed by the exact byte range of a Uint8Array,
 * satisfying Web Crypto BufferSource and Fetch BodyInit under TypeScript 5.7+.
 */
export function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Base64URL encoding without padding.
 */
export function base64UrlEncode(str: string): string {
  return base64UrlEncodeBytes(textEncoder.encode(str));
}

/**
 * Base64URL decoding.
 */
export function base64UrlDecode(base64url: string): string {
  let base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4 !== 0) {
    base64 += '=';
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return textDecoder.decode(bytes);
}

/**
 * Generates an HMAC-SHA256 signature as a lowercase hex string.
 */
export async function signHmacSha256(payload: string, secret: string): Promise<string> {
  const key = await getHmacSha256Key(secret);
  const signature = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payload));
  return bufferToHex(signature);
}

/**
 * Verifies an HMAC-SHA256 signature in constant time.
 */
export async function verifyHmacSha256(
  payload: string,
  receivedSignatureHex: string,
  secret: string
): Promise<boolean> {
  try {
    const expectedSignatureHex = await signHmacSha256(payload, secret);
    return timingSafeEqual(expectedSignatureHex, receivedSignatureHex.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Computes SHA-256 digest of input as a lowercase hex string.
 */
export async function hashSha256(input: string): Promise<string> {
  const digestBuffer = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  return bufferToHex(digestBuffer);
}

const ENCRYPTED_SECRET_PREFIX = 'enc:v1:';

async function deriveAesGcmKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/**
 * Encrypts a sensitive API key at rest using AES-256-GCM with a random 12-byte IV.
 * Stored as `enc:v1:<ivHex>:<cipherAndTagHex>`.
 */
export async function encryptSecret(plaintext: string, secret: string): Promise<string> {
  const trimmedSecret = secret.trim();
  if (!trimmedSecret) {
    throw new Error('Encryption secret is required');
  }
  const key = await deriveAesGcmKey(trimmedSecret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toExactArrayBuffer(iv) },
    key,
    textEncoder.encode(plaintext)
  );
  return `${ENCRYPTED_SECRET_PREFIX}${bufferToHex(iv)}:${bufferToHex(encrypted)}`;
}

/**
 * Decrypts an `enc:v1:<ivHex>:<cipherHex>` secret using AES-256-GCM.
 * Returns `null` if the payload is empty, malformed, or encrypted with a different key.
 */
export async function decryptSecret(
  ciphertext: string | null | undefined,
  secret: string | undefined
): Promise<string | null> {
  if (!ciphertext || !secret?.trim() || !ciphertext.startsWith(ENCRYPTED_SECRET_PREFIX)) {
    return null;
  }
  try {
    const rest = ciphertext.slice(ENCRYPTED_SECRET_PREFIX.length);
    const sepIndex = rest.indexOf(':');
    if (sepIndex <= 0) return null;
    const ivHex = rest.slice(0, sepIndex);
    const dataHex = rest.slice(sepIndex + 1);
    if (!ivHex || !dataHex) return null;
    const key = await deriveAesGcmKey(secret.trim());
    const iv = hexToUint8Array(ivHex);
    const data = hexToUint8Array(dataHex);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toExactArrayBuffer(iv) },
      key,
      toExactArrayBuffer(data)
    );
    return textDecoder.decode(decrypted);
  } catch {
    return null;
  }
}

/**
 * Computes salted/peppered SHA-256 hash for Android device API key.
 */
export async function hashDeviceApiKey(apiKey: string, pepper: string = ''): Promise<string> {
  const payload = pepper ? `${apiKey}:${pepper}` : apiKey;
  return hashSha256(payload);
}

/**
 * Generates cryptographically secure random token string.
 */
export function generateSecureToken(byteLength = 24): string {
  const buffer = new Uint8Array(byteLength);
  crypto.getRandomValues(buffer);
  return bufferToHex(buffer);
}

/**
 * Generates a merchant webhook secret (e.g., whsec_...).
 */
export function generateWebhookSecret(): string {
  return `whsec_${generateSecureToken(24)}`;
}

/**
 * Generates a mobile device API key (e.g., dev_live_...).
 */
export function generateDeviceApiKey(): string {
  return `dev_live_${generateSecureToken(20)}`;
}

function sanitizeApiKeySlug(slug?: string | null): string {
  if (!slug) return '';
  return slug
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 20);
}

/**
 * Generates a server-to-server merchant API key (e.g., sk_live_<slug>_<hex>).
 */
export function generateMerchantApiKey(slug?: string | null): string {
  const cleanSlug = sanitizeApiKeySlug(slug);
  return cleanSlug
    ? `sk_live_${cleanSlug}_${generateSecureToken(24)}`
    : `sk_live_${generateSecureToken(24)}`;
}

/**
 * Generates a server-to-server project-scoped API key (e.g., sk_proj_<slug>_<hex>).
 */
export function generateProjectApiKey(slug?: string | null): string {
  const cleanSlug = sanitizeApiKeySlug(slug);
  return cleanSlug
    ? `sk_proj_${cleanSlug}_${generateSecureToken(24)}`
    : `sk_proj_${generateSecureToken(24)}`;
}

/**
 * Generates a publishable merchant key (e.g., pk_live_...).
 */
export function generatePublishableKey(): string {
  return `pk_live_${generateSecureToken(16)}`;
}

/**
 * Creates a signed tamper-proof session token for checkout flows.
 */
export async function createSignedSessionToken<T extends Record<string, unknown>>(
  payload: T,
  secret: string
): Promise<string> {
  const serialized = JSON.stringify({
    ...payload,
    issuedAt: Date.now(),
  });
  const encodedPayload = base64UrlEncode(serialized);
  const signature = await signHmacSha256(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

/**
 * Verifies and unpacks a signed session token.
 */
export async function verifySignedSessionToken<T extends Record<string, unknown>>(
  token: string,
  secret: string
): Promise<T | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encodedPayload, receivedSignature] = parts;
    const isValid = await verifyHmacSha256(encodedPayload, receivedSignature, secret);
    if (!isValid) return null;
    const jsonStr = base64UrlDecode(encodedPayload);
    return JSON.parse(jsonStr) as T;
  } catch {
    return null;
  }
}

const PBKDF2_DEFAULT_ITERATIONS = 25000;
const PBKDF2_PREFIX = 'pbkdf2_sha256';
const PBKDF2_PEPPERED_PREFIX = 'pbkdf2_sha256_p';

/**
 * Hashes a user password using Web Crypto PBKDF2-SHA256 (25,000 iterations, random 16-byte salt).
 * Lowering default iterations from 100,000 to 25,000 cuts login CPU cost by ~75% to stay safely
 * within Cloudflare Workers CPU limits while preserving per-user random salts and optional server
 * pepper (`ENCRYPTION_PEPPER`). Note: rotating `ENCRYPTION_PEPPER` invalidates `pbkdf2_sha256_p` hashes.
 *
 * Format:
 * - Unpeppered: `pbkdf2_sha256$25000$<saltHex>$<hashHex>`
 * - Peppered:   `pbkdf2_sha256_p$25000$<saltHex>$<hashHex>`
 */
export async function hashPassword(password: string, pepper?: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);

  const trimmedPepper = pepper?.trim();
  const prefix = trimmedPepper ? PBKDF2_PEPPERED_PREFIX : PBKDF2_PREFIX;
  const secretInput = trimmedPepper ? `${password}:${trimmedPepper}` : password;

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secretInput),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toExactArrayBuffer(salt),
      iterations: PBKDF2_DEFAULT_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return `${prefix}$${PBKDF2_DEFAULT_ITERATIONS}$${bufferToHex(salt)}$${bufferToHex(derivedBits)}`;
}

/**
 * Verifies a password against a stored PBKDF2-SHA256 hash in constant time.
 * Backward-compatible with legacy 100,000-iteration unpeppered hashes (`pbkdf2_sha256$100000$...`)
 * as well as 25,000-iteration peppered (`pbkdf2_sha256_p`) and unpeppered (`pbkdf2_sha256`) hashes.
 */
export async function verifyPassword(
  password: string,
  storedHash: string,
  pepper?: string
): Promise<boolean> {
  try {
    const parts = storedHash.split('$');
    if (parts.length !== 4) {
      return false;
    }

    const prefix = parts[0];
    if (prefix !== PBKDF2_PREFIX && prefix !== PBKDF2_PEPPERED_PREFIX) {
      return false;
    }

    const trimmedPepper = pepper?.trim();
    if (prefix === PBKDF2_PEPPERED_PREFIX && !trimmedPepper) {
      return false;
    }

    const iterations = parseInt(parts[1], 10);
    if (!Number.isFinite(iterations) || iterations < 1000) {
      return false;
    }

    const saltHex = parts[2];
    const expectedHashHex = parts[3].toLowerCase();
    if (!saltHex || !expectedHashHex) {
      return false;
    }

    const secretInput = prefix === PBKDF2_PEPPERED_PREFIX ? `${password}:${trimmedPepper}` : password;
    const salt = hexToUint8Array(saltHex);
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      textEncoder.encode(secretInput),
      'PBKDF2',
      false,
      ['deriveBits']
    );

    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: toExactArrayBuffer(salt),
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );

    const actualHashHex = bufferToHex(derivedBits);
    return timingSafeEqual(actualHashHex, expectedHashHex);
  } catch {
    return false;
  }
}

const MAX_JWT_TOKEN_LENGTH = 2048;

export interface VerifyJwtOptions {
  /** Reject tokens without a numeric `exp` claim. Defaults to `false` for pre-deploy token compatibility. */
  requireExp?: boolean;
  /** Reject tokens without `iat`, `nbf`, and `jti` claims. */
  requireStandardClaims?: boolean;
  /** Expected `typ` payload claim (single string or allow-list). */
  expectedTyp?: string | readonly string[];
  /** Expected `aud` payload claim. */
  expectedAud?: string;
  /** Expected `iss` payload claim. */
  expectedIss?: string;
  /** Maximum permitted clock skew in seconds for `nbf`/`iat` checks (default: 30s). */
  maxSkewSeconds?: number;
}

/**
 * Generates an HMAC-SHA256 JWT (header.payload.signature).
 */
export async function signJwt<T extends Record<string, unknown>>(
  payload: T,
  secret: string
): Promise<string> {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;

  const key = await getHmacSha256Key(secret);
  const signature = await crypto.subtle.sign('HMAC', key, textEncoder.encode(signingInput));
  const encodedSig = base64UrlEncodeBytes(new Uint8Array(signature));
  return `${signingInput}.${encodedSig}`;
}

/**
 * Verifies an HMAC-SHA256 JWT in constant time and enforces structural, header, and claim checks.
 */
export async function verifyJwt<T extends Record<string, unknown>>(
  token: string,
  secret: string,
  options: VerifyJwtOptions = {}
): Promise<T | null> {
  try {
    if (!token || token.length > MAX_JWT_TOKEN_LENGTH) return null;

    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const [encodedHeader, encodedPayload, encodedSig] = parts;
    if (!encodedHeader || !encodedPayload || !encodedSig) return null;

    const header = JSON.parse(base64UrlDecode(encodedHeader)) as {
      alg?: unknown;
      crit?: unknown;
    };
    if (!header || typeof header !== 'object' || Array.isArray(header)) return null;
    if (header.alg !== 'HS256') return null;
    if (header.crit !== undefined) return null;

    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const key = await getHmacSha256Key(secret);

    const expectedSigBuffer = await crypto.subtle.sign('HMAC', key, textEncoder.encode(signingInput));
    const expectedSig = base64UrlEncodeBytes(new Uint8Array(expectedSigBuffer));

    if (!timingSafeEqual(expectedSig, encodedSig)) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecode(encodedPayload)) as T & {
      exp?: unknown;
      nbf?: unknown;
      iat?: unknown;
      jti?: unknown;
      iss?: unknown;
      aud?: unknown;
      typ?: unknown;
    };
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;

    const nowSeconds = Math.floor(Date.now() / 1000);
    const maxSkew =
      typeof options.maxSkewSeconds === 'number' && options.maxSkewSeconds >= 0
        ? options.maxSkewSeconds
        : 30;

    if (options.requireExp || payload.exp !== undefined) {
      if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
        return null;
      }
      if (nowSeconds >= payload.exp) {
        return null;
      }
    }

    if (options.requireStandardClaims) {
      if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat)) return null;
      if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf)) return null;
      if (typeof payload.jti !== 'string' || payload.jti.trim().length < 6) return null;
    }

    if (payload.nbf !== undefined) {
      if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf)) return null;
      if (payload.nbf > nowSeconds + maxSkew) return null;
    }

    if (payload.iat !== undefined) {
      if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat)) return null;
      if (payload.iat > nowSeconds + maxSkew) return null;
    }

    if (options.expectedTyp !== undefined) {
      const allowedTyps = Array.isArray(options.expectedTyp)
        ? options.expectedTyp
        : [options.expectedTyp];
      if (typeof payload.typ !== 'string' || !allowedTyps.includes(payload.typ)) {
        return null;
      }
    }

    if (options.expectedAud !== undefined) {
      if (payload.aud !== options.expectedAud) return null;
    }

    if (options.expectedIss !== undefined) {
      if (payload.iss !== options.expectedIss) return null;
    }

    return payload;
  } catch {
    return null;
  }
}
