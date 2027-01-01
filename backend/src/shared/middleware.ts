import type { MiddlewareHandler, ErrorHandler, Context } from 'hono';
import { ZodError } from 'zod';
import { eq, and, isNull, gt, or, sql } from 'drizzle-orm';
import { getDb, type AppDb } from '../db/client';
import { ensureRuntimeSchema } from '../db/bootstrap';
import {
  merchants,
  merchantProjects,
  merchantUsers,
  authSessions,
  merchantDevices,
  adminUsers,
  adminSessions,
  adminMerchantScopes,
  impersonationSessions,
  type AdminRole,
  type MerchantProjectRecord,
  type MonitorAccessMode,
} from '../db/schema';
import {
  base64UrlDecode,
  hashDeviceApiKey,
  hashSha256,
  timingSafeEqual,
  verifyJwt,
} from './crypto';
import { AppError, ForbiddenError, UnauthorizedError } from './errors';
import type { AppContextEnv, Env } from './types';

export const ORBIT_JWT_ISSUER = 'orbit-payment-hub';
export const ORBIT_MERCHANT_AUDIENCE = 'orbit-merchant-api';
export const ORBIT_ADMIN_AUDIENCE = 'orbit-admin-api';
export const ORBIT_MONITOR_AUDIENCE = 'orbit-monitor-api';

export interface OrbitJwtClaims extends Record<string, unknown> {
  typ?: 'ORBIT_MERCHANT_JWT' | string;
  iss?: string;
  aud?: string;
  jti?: string;
  sub: string;
  merchantId: string;
  email: string;
  role: string;
  sid: string;
  deviceType: 'WEB' | 'ANDROID';
  iat: number;
  nbf?: number;
  exp: number;
}

export interface OrbitAdminJwtClaims extends Record<string, unknown> {
  typ: 'ORBIT_ADMIN_JWT';
  iss?: string;
  aud?: string;
  jti?: string;
  sub: string;
  email: string;
  role: AdminRole;
  sid: string;
  authMethod: 'PASSWORD' | 'MASTER_KEY';
  iat: number;
  nbf?: number;
  exp: number;
}

export interface OrbitMonitorJwtClaims extends Record<string, unknown> {
  typ: 'ORBIT_MONITOR_JWT';
  iss: typeof ORBIT_JWT_ISSUER;
  aud: typeof ORBIT_MONITOR_AUDIENCE;
  jti: string;
  sub: string;
  adminEmail: string;
  adminRole: AdminRole;
  merchantId: string;
  sid: string;
  parentSid: string;
  accessMode: MonitorAccessMode;
  deviceType: 'WEB' | 'ANDROID';
  iat: number;
  nbf: number;
  exp: number;
  absExp: number;
}

/**
 * Safely peeks the unverified `typ` claim of a 3-segment JWT solely to select
 * the appropriate verification key/audience branch. Signature verification still
 * enforces exact `typ` afterward.
 */
export function peekJwtTyp(token: string): string | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    const parsed = JSON.parse(base64UrlDecode(parts[1])) as { typ?: unknown };
    return typeof parsed?.typ === 'string' ? parsed.typ : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the HMAC secret used for Merchant JWTs (`JWT_SECRET_MERCHANT`, falling back to
 * legacy `JWT_SECRET` for zero-downtime compatibility). Fails closed in production.
 */
export function resolveMerchantJwtSecret(env: Env): string {
  const configured = env.JWT_SECRET_MERCHANT?.trim() || env.JWT_SECRET?.trim();
  if (configured) {
    return configured;
  }
  if (env.ENVIRONMENT === 'production') {
    throw new AppError(
      'JWT_SECRET_MERCHANT (or JWT_SECRET) is not configured in production',
      500,
      'JWT_NOT_CONFIGURED'
    );
  }
  return 'orbit_dev_jwt_secret_2026';
}

/**
 * Resolves the HMAC secret used for Admin JWTs (`JWT_SECRET_ADMIN`, falling back to
 * legacy `JWT_SECRET` for zero-downtime compatibility). Fails closed in production.
 */
export function resolveAdminJwtSecret(env: Env): string {
  const configured = env.JWT_SECRET_ADMIN?.trim() || env.JWT_SECRET?.trim();
  if (configured) {
    return configured;
  }
  if (env.ENVIRONMENT === 'production') {
    throw new AppError(
      'JWT_SECRET_ADMIN (or JWT_SECRET) is not configured in production',
      500,
      'JWT_NOT_CONFIGURED'
    );
  }
  return 'orbit_dev_jwt_secret_2026';
}

/**
 * Resolves the cryptographically domain-separated HMAC secret used exclusively for
 * Monitor/Impersonation JWTs (`ORBIT_MONITOR_JWT`).
 * Prefers `JWT_SECRET_IMPERSONATION`; otherwise derives a SHA-256 domain-separated key
 * from `JWT_SECRET_ADMIN || JWT_SECRET` with `"orbit:monitor:jwt:v1:"` prefix.
 */
export async function resolveImpersonationJwtSecret(env: Env): Promise<string> {
  const explicit = env.JWT_SECRET_IMPERSONATION?.trim();
  if (explicit) {
    return explicit;
  }
  const base = env.JWT_SECRET_ADMIN?.trim() || env.JWT_SECRET?.trim();
  if (base) {
    return hashSha256(`orbit:monitor:jwt:v1:${base}`);
  }
  if (env.ENVIRONMENT === 'production') {
    throw new AppError(
      'JWT_SECRET_IMPERSONATION (or JWT_SECRET_ADMIN / JWT_SECRET) is not configured in production',
      500,
      'JWT_NOT_CONFIGURED'
    );
  }
  return hashSha256('orbit:monitor:jwt:v1:orbit_dev_jwt_secret_2026');
}

/**
 * Backward-compatible alias resolving the merchant JWT signing secret.
 */
export function resolveJwtSecret(env: Env): string {
  return resolveMerchantJwtSecret(env);
}

/**
 * Resolves the symmetric secret used to encrypt/decrypt viewable API keys at rest.
 * Returns `undefined` in production if no platform secret is configured so callers fail safely.
 */
export function resolveEncryptionSecret(env?: Env): string | undefined {
  if (!env) return undefined;
  const configured =
    env.ENCRYPTION_PEPPER?.trim() ||
    env.JWT_SECRET?.trim() ||
    env.MASTER_ADMIN_KEY?.trim();

  if (configured) {
    return configured;
  }

  return env.ENVIRONMENT !== 'production' ? 'orbit_dev_jwt_secret_2026' : undefined;
}

/**
 * Resolves the Master Admin Key from environment secrets, falling back to the
 * local development default only in non-production environments.
 */
export function resolveMasterAdminKey(env: Env): string | undefined {
  const configured = env.MASTER_ADMIN_KEY?.trim();
  if (configured) return configured;
  return env.ENVIRONMENT !== 'production' ? 'orbit_master_admin_2026' : undefined;
}

/**
 * Safely schedules a background promise on Cloudflare Worker ExecutionContext.waitUntil(),
 * falling back to detached promise execution with error logging in non-Worker runtimes.
 */
export function safeWaitUntil(
  c: { executionCtx?: { waitUntil(promise: Promise<unknown>): void } } | undefined,
  promise: Promise<unknown>
): void {
  const guarded = promise.catch((err) => {
    console.error('[Background Task Error]:', err);
  });

  try {
    if (c && typeof c.executionCtx?.waitUntil === 'function') {
      c.executionCtx.waitUntil(guarded);
      return;
    }
  } catch {
    // c.executionCtx throws outside Workers fetch lifecycle (e.g. unit tests)
  }

  void guarded;
}

function normalizeRoutePath(rawPath: string): string {
  if (!rawPath) return '/';
  const collapsed = rawPath.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
}

const MONITOR_ALWAYS_BLOCKED_EXACT = new Set([
  '/api/v1/device/ingest',
  '/api/v1/device/heartbeat',
  '/api/v1/device/ws',
  '/api/v1/merchants/settings',
  '/api/v1/merchants/keys/rotate',
  '/api/v1/merchants/webhook/test',
  '/api/v1/payment-intents/backfill',
  '/api/v1/orders/notify',
  '/api/v1/auth/logout',
]);

const MONITOR_ALWAYS_BLOCKED_PATTERNS: readonly RegExp[] = [
  /^\/api\/v1\/merchants\/setup-lock(\/|$)/,
  /^\/api\/v1\/merchants\/webhooks\/[^/]+\/replay$/,
];

const MONITOR_READ_ALLOW_PATTERNS: readonly RegExp[] = [
  /^\/api\/v1\/device\/(stats|devices|transactions|queue|sync|orders|preflight)$/,
  /^\/api\/v1\/analytics(\/.*)?$/,
  /^\/api\/v1\/orders(\/[^/]+)?$/,
  /^\/api\/v1\/transactions(\/queue)?$/,
  /^\/api\/v1\/payment-intents(\/[^/]+)?$/,
  /^\/api\/v1\/wallets(\/.*)?$/,
  /^\/api\/v1\/projects(\/[^/]+)?$/,
  /^\/api\/v1\/payment-links(\/[^/]+)?$/,
  /^\/api\/v1\/merchants\/profile$/,
  /^\/api\/v1\/auth\/me$/,
  /^\/api\/v1\/realtime\/(stream|ws)$/,
];

const MONITOR_SUPPORT_POST_ALLOW_PATTERNS: readonly RegExp[] = [
  /^\/api\/v1\/payments\/[^/]+\/(resolve|action)$/,
  /^\/api\/v1\/transactions\/manual-match$/,
  /^\/api\/v1\/device\/manual-match$/,
  /^\/api\/v1\/orders\/[^/]+\/action$/,
  /^\/api\/v1\/device\/orders\/[^/]+\/action$/,
  /^\/api\/v1\/device\/preflight\/check$/,
];

/**
 * Deny-by-default route guard for `ORBIT_MONITOR_JWT` impersonation sessions.
 * Deliberately ignores `X-HTTP-Method-Override` and evaluates strictly against the
 * real HTTP method and normalized request path.
 */
export function assertImpersonationRouteAllowed(
  rawMethod: string,
  rawPath: string,
  accessMode: MonitorAccessMode
): void {
  const method = rawMethod.toUpperCase();
  const path = normalizeRoutePath(rawPath);

  if (method === 'OPTIONS') {
    return;
  }

  // Hard-blocked routes (forbidden even in SUPPORT mode)
  if (MONITOR_ALWAYS_BLOCKED_EXACT.has(path)) {
    throw new ForbiddenError(
      'This endpoint is strictly blocked in Monitor Mode',
      'MONITOR_ROUTE_FORBIDDEN'
    );
  }
  if (MONITOR_ALWAYS_BLOCKED_PATTERNS.some((re) => re.test(path))) {
    throw new ForbiddenError(
      'This endpoint is strictly blocked in Monitor Mode',
      'MONITOR_ROUTE_FORBIDDEN'
    );
  }
  if (method === 'DELETE' && /^\/api\/v1\/device\/devices\/[^/]+$/.test(path)) {
    throw new ForbiddenError(
      'Device revocation is forbidden in Monitor Mode',
      'MONITOR_ROUTE_FORBIDDEN'
    );
  }

  const isMutating = method !== 'GET' && method !== 'HEAD';
  if (isMutating) {
    if (
      /^\/api\/v1\/(wallets|projects|payment-links)(\/|$)/.test(path) ||
      (method === 'POST' && path === '/api/v1/payment-intents')
    ) {
      throw new ForbiddenError(
        'Mutating merchant configuration is forbidden in Monitor Mode',
        'READ_ONLY_MONITOR_MODE'
      );
    }
  }

  // Realtime ticket issuance is allowed in both READ_ONLY and SUPPORT modes
  if (method === 'POST' && path === '/api/v1/realtime/ticket') {
    return;
  }

  // Safe GET/HEAD allow-list
  if (!isMutating && MONITOR_READ_ALLOW_PATTERNS.some((re) => re.test(path))) {
    return;
  }

  // Explicit audited POST allow-list in SUPPORT mode
  if (
    accessMode === 'SUPPORT' &&
    method === 'POST' &&
    MONITOR_SUPPORT_POST_ALLOW_PATTERNS.some((re) => re.test(path))
  ) {
    return;
  }

  throw new ForbiddenError(
    accessMode === 'READ_ONLY'
      ? 'Action blocked: active Monitor Mode session is READ_ONLY'
      : 'Action blocked: endpoint is not allowed in Monitor Mode',
    'READ_ONLY_MONITOR_MODE'
  );
}

/**
 * Verifies an `ORBIT_MONITOR_JWT` token with strict claim checks, runs a single D1 JOIN
 * validating `impersonation_sessions` + parent `admin_sessions` + live `admin_users` +
 * active `merchants` + `admin_merchant_scopes` (for SUPPORT_MONITOR), and optionally
 * enforces the deny-by-default route allow-list.
 */
export async function authenticateMonitorJwt(
  c: Context<AppContextEnv>,
  db: AppDb,
  token: string,
  merchantIdHeader?: string,
  options?: { skipRouteGuard?: boolean }
): Promise<OrbitMonitorJwtClaims> {
  await ensureRuntimeSchema(db);

  const secret = await resolveImpersonationJwtSecret(c.env);
  const claims = await verifyJwt<OrbitMonitorJwtClaims>(token, secret, {
    requireExp: true,
    requireStandardClaims: true,
    expectedTyp: 'ORBIT_MONITOR_JWT',
    expectedAud: ORBIT_MONITOR_AUDIENCE,
    expectedIss: ORBIT_JWT_ISSUER,
    maxSkewSeconds: 30,
  });

  if (
    !claims ||
    !claims.sid ||
    !claims.parentSid ||
    !claims.sub ||
    !claims.merchantId ||
    (claims.accessMode !== 'READ_ONLY' && claims.accessMode !== 'SUPPORT')
  ) {
    throw new UnauthorizedError('Invalid or expired Monitor Mode JWT token');
  }

  if (merchantIdHeader && merchantIdHeader !== claims.merchantId) {
    throw new ForbiddenError('Impersonation token merchant mismatch');
  }

  const now = new Date();
  const rows = await db
    .select({
      impId: impersonationSessions.id,
      parentSid: impersonationSessions.parentAdminSessionId,
      impAdminUserId: impersonationSessions.adminUserId,
      impMerchantId: impersonationSessions.targetMerchantId,
      impAccessMode: impersonationSessions.accessMode,
      impDeviceType: impersonationSessions.deviceType,
      impExpiresAt: impersonationSessions.expiresAt,
      impAbsoluteExpiresAt: impersonationSessions.absoluteExpiresAt,
      parentAuthMethod: adminSessions.authMethod,
      parentRole: adminSessions.role,
      parentEmail: adminSessions.adminEmail,
      adminUserId: adminUsers.id,
      adminUserEmail: adminUsers.email,
      adminUserRole: adminUsers.role,
      adminUserActive: adminUsers.isActive,
      scopeMerchantId: adminMerchantScopes.merchantId,
      scopeCanResolve: adminMerchantScopes.canResolvePayments,
      merchant: merchants,
    })
    .from(impersonationSessions)
    .innerJoin(
      adminSessions,
      and(
        eq(adminSessions.id, impersonationSessions.parentAdminSessionId),
        isNull(adminSessions.revokedAt),
        gt(adminSessions.expiresAt, now)
      )
    )
    .innerJoin(
      merchants,
      and(eq(merchants.id, impersonationSessions.targetMerchantId), eq(merchants.isActive, true))
    )
    .leftJoin(adminUsers, eq(adminUsers.id, impersonationSessions.adminUserId))
    .leftJoin(
      adminMerchantScopes,
      and(
        eq(adminMerchantScopes.adminUserId, impersonationSessions.adminUserId),
        eq(adminMerchantScopes.merchantId, impersonationSessions.targetMerchantId)
      )
    )
    .where(
      and(
        eq(impersonationSessions.id, claims.sid),
        eq(impersonationSessions.parentAdminSessionId, claims.parentSid),
        eq(impersonationSessions.targetMerchantId, claims.merchantId),
        isNull(impersonationSessions.revokedAt),
        gt(impersonationSessions.expiresAt, now),
        gt(impersonationSessions.absoluteExpiresAt, now)
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new UnauthorizedError('Impersonation session revoked, expired, or parent admin session ended');
  }

  // Enforce live admin user active state for password-based sessions
  if (row.parentAuthMethod === 'PASSWORD' && row.impAdminUserId !== 'master_admin') {
    if (!row.adminUserId || !row.adminUserActive) {
      throw new UnauthorizedError('Admin account is inactive or no longer exists');
    }
  }

  const liveRole: AdminRole =
    row.parentAuthMethod === 'PASSWORD' && row.adminUserRole
      ? row.adminUserRole
      : row.parentRole;

  if (liveRole === 'SUPPORT_MONITOR') {
    if (!row.scopeMerchantId) {
      throw new ForbiddenError('Support Monitor no longer has scope access to this merchant');
    }
    if (row.impAccessMode === 'SUPPORT' && !row.scopeCanResolve) {
      throw new ForbiddenError(
        'Support Monitor no longer has payment resolution permission for this merchant'
      );
    }
  }

  const effectiveAccessMode: MonitorAccessMode =
    row.impAccessMode === 'SUPPORT' && claims.accessMode === 'SUPPORT'
      ? 'SUPPORT'
      : 'READ_ONLY';

  if (!options?.skipRouteGuard) {
    assertImpersonationRouteAllowed(c.req.method, c.req.path, effectiveAccessMode);
  }

  const effectiveEmail = row.adminUserEmail || row.parentEmail || claims.adminEmail;

  c.set('merchant', row.merchant);
  c.set('merchantId', row.merchant.id);
  c.set('authType', 'impersonation');
  c.set('impersonation', {
    sessionId: row.impId,
    parentAdminSessionId: row.parentSid,
    adminUserId: row.impAdminUserId,
    adminEmail: effectiveEmail,
    adminRole: liveRole,
    targetMerchantId: row.impMerchantId,
    accessMode: effectiveAccessMode,
    deviceType: row.impDeviceType,
    expiresAt: row.impExpiresAt,
    absoluteExpiresAt: row.impAbsoluteExpiresAt,
  });

  return claims;
}

/**
 * Verifies a 3-segment Bearer JWT, routing `ORBIT_MONITOR_JWT` to the dedicated
 * impersonation verifier and rejecting `ORBIT_ADMIN_JWT` tokens on merchant routes.
 */
export async function authenticateJwtSession(
  c: Context<AppContextEnv>,
  db: AppDb,
  token: string,
  merchantIdHeader?: string
): Promise<void> {
  const tokenTyp = peekJwtTyp(token);
  if (tokenTyp === 'ORBIT_MONITOR_JWT') {
    await authenticateMonitorJwt(c, db, token, merchantIdHeader);
    return;
  }
  if (tokenTyp === 'ORBIT_ADMIN_JWT') {
    throw new UnauthorizedError('Admin tokens cannot be used directly on merchant endpoints; impersonate a project first');
  }

  const claims = await verifyJwt<OrbitJwtClaims>(token, resolveMerchantJwtSecret(c.env), {
    maxSkewSeconds: 30,
  });
  if (!claims || !claims.sub || !claims.merchantId || !claims.sid) {
    throw new UnauthorizedError('Invalid or expired JWT token');
  }
  if (claims.typ && claims.typ !== 'ORBIT_MERCHANT_JWT') {
    throw new UnauthorizedError('Unsupported JWT token type');
  }

  if (merchantIdHeader && merchantIdHeader !== claims.merchantId) {
    throw new UnauthorizedError('Token merchant mismatch');
  }

  const now = new Date();
  const rows = await db
    .select({
      sessionId: authSessions.id,
      userId: merchantUsers.id,
      userRole: merchantUsers.role,
      merchant: merchants,
    })
    .from(authSessions)
    .innerJoin(
      merchantUsers,
      and(eq(merchantUsers.id, authSessions.userId), eq(merchantUsers.isActive, true))
    )
    .innerJoin(
      merchants,
      and(eq(merchants.id, authSessions.merchantId), eq(merchants.isActive, true))
    )
    .where(
      and(
        eq(authSessions.id, claims.sid),
        eq(authSessions.userId, claims.sub),
        eq(authSessions.merchantId, claims.merchantId),
        isNull(authSessions.revokedAt),
        gt(authSessions.expiresAt, now)
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new UnauthorizedError('Session revoked, expired, or account inactive');
  }

  c.set('merchant', row.merchant);
  c.set('merchantId', row.merchant.id);
  c.set('userId', row.userId);
  c.set('sessionId', row.sessionId);
  c.set('userRole', row.userRole);
  c.set('authType', 'jwt');
}

/**
 * Extracts raw Bearer token from Authorization header if present.
 */
function extractBearerToken(authHeader?: string): string | undefined {
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.substring(7).trim();
  }
  return undefined;
}

/**
 * Middleware to attach Drizzle ORM client to request context.
 */
export const dbMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  if (!c.env?.DB) {
    throw new AppError('Cloudflare D1 Database binding (env.DB) is missing', 500, 'D1_NOT_BOUND');
  }
  const db = getDb(c.env.DB);
  c.set('db', db);
  await next();
};

async function attachOptionalProjectContext(
  c: Context<AppContextEnv>,
  db: AppDb,
  merchantId: string,
  projectIdHeader?: string
): Promise<void> {
  if (!projectIdHeader) return;
  const normalized = projectIdHeader.trim();
  const rows = await db
    .select()
    .from(merchantProjects)
    .where(
      and(
        or(
          eq(merchantProjects.id, normalized),
          sql`lower(${merchantProjects.slug}) = ${normalized.toLowerCase()}`
        ),
        eq(merchantProjects.merchantId, merchantId),
        eq(merchantProjects.isActive, true)
      )
    )
    .limit(1);

  const project = rows[0];
  if (!project) {
    throw new ForbiddenError(
      `Requested project '${normalized}' was not found or is inactive for merchant '${merchantId}'`
    );
  }
  c.set('project', project);
  c.set('projectId', project.id);
}

function buildMerchantIdOrSlugCondition(merchantIdOrSlug: string) {
  const normalized = merchantIdOrSlug.trim();
  return or(
    eq(merchants.id, normalized),
    sql`lower(${merchants.slug}) = ${normalized.toLowerCase()}`
  );
}

/**
 * Merchant Authentication Middleware
 * Accepts:
 * - Authorization: Bearer <jwt> (3 dot-separated segments, checked against auth_sessions)
 * - X-Merchant-Api-Key (sk_live_... merchant key or sk_proj_... project-scoped key)
 * - X-Merchant-Secret header (or Authorization: Bearer <webhookSecret>, merchant or project-scoped)
 */
export const authMerchantMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const db = c.get('db') || getDb(c.env.DB);
  const apiKeyHeader = c.req.header('x-merchant-api-key')?.trim();
  const secretHeader = c.req.header('x-merchant-secret')?.trim();
  const bearerToken = extractBearerToken(c.req.header('authorization'));
  const merchantIdHeader = c.req.header('x-merchant-id')?.trim();
  const projectIdHeader = c.req.header('x-project-id')?.trim();

  // 1. Bearer JWT when no API key or webhook secret header is given
  if (!apiKeyHeader && !secretHeader && bearerToken && bearerToken.split('.').length === 3) {
    await authenticateJwtSession(c, db, bearerToken, merchantIdHeader);
    await attachOptionalProjectContext(c, db, c.get('merchantId')!, projectIdHeader);
    await next();
    return;
  }

  // 2. X-Merchant-Api-Key (or Bearer sk_live_... / sk_proj_...)
  const candidateApiKey =
    apiKeyHeader ||
    (bearerToken && (bearerToken.startsWith('sk_live_') || bearerToken.startsWith('sk_proj_'))
      ? bearerToken
      : undefined);

  if (candidateApiKey) {
    const apiKeyHash = await hashSha256(candidateApiKey);
    const apiConditions = merchantIdHeader
      ? and(
          buildMerchantIdOrSlugCondition(merchantIdHeader),
          eq(merchants.apiKeyHash, apiKeyHash),
          eq(merchants.isActive, true)
        )
      : and(eq(merchants.apiKeyHash, apiKeyHash), eq(merchants.isActive, true));

    const results = await db.select().from(merchants).where(apiConditions).limit(1);
    const merchant = results[0];
    if (merchant) {
      c.set('merchant', merchant);
      c.set('merchantId', merchant.id);
      c.set('authType', 'api_key');
      await attachOptionalProjectContext(c, db, merchant.id, projectIdHeader);
      await next();
      return;
    }

    // Check project-scoped API key (sk_proj_...)
    const projectRows = await db
      .select()
      .from(merchantProjects)
      .where(and(eq(merchantProjects.apiKeyHash, apiKeyHash), eq(merchantProjects.isActive, true)))
      .limit(1);
    const project: MerchantProjectRecord | undefined = projectRows[0];
    if (project) {
      if (
        projectIdHeader &&
        projectIdHeader !== project.id &&
        projectIdHeader.toLowerCase() !== project.slug.toLowerCase()
      ) {
        throw new ForbiddenError('Project API key cannot access another project');
      }
      const parentConditions = merchantIdHeader
        ? and(
            eq(merchants.id, project.merchantId),
            buildMerchantIdOrSlugCondition(merchantIdHeader),
            eq(merchants.isActive, true)
          )
        : and(eq(merchants.id, project.merchantId), eq(merchants.isActive, true));
      const parentRows = await db.select().from(merchants).where(parentConditions).limit(1);
      const parentMerchant = parentRows[0];
      if (!parentMerchant) {
        throw new UnauthorizedError('Parent merchant for project API key is inactive or mismatched');
      }

      c.set('merchant', parentMerchant);
      c.set('merchantId', parentMerchant.id);
      c.set('project', project);
      c.set('projectId', project.id);
      c.set('projectAuthScoped', true);
      c.set('authType', 'api_key');
      await next();
      return;
    }

    throw new UnauthorizedError('Invalid merchant API key or merchant is inactive');
  }

  // 3. Fallback to X-Merchant-Secret / Bearer webhookSecret (merchant or project-scoped)
  const secret = secretHeader || bearerToken;
  if (!secret) {
    throw new UnauthorizedError(
      'Missing merchant credentials (X-Merchant-Api-Key, X-Merchant-Secret, or Authorization: Bearer)'
    );
  }

  const conditions = merchantIdHeader
    ? and(
        buildMerchantIdOrSlugCondition(merchantIdHeader),
        eq(merchants.webhookSecret, secret),
        eq(merchants.isActive, true)
      )
    : and(eq(merchants.webhookSecret, secret), eq(merchants.isActive, true));

  const results = await db.select().from(merchants).where(conditions).limit(1);
  const merchant = results[0];

  if (merchant) {
    c.set('merchant', merchant);
    c.set('merchantId', merchant.id);
    c.set('authType', 'webhook_secret');
    await attachOptionalProjectContext(c, db, merchant.id, projectIdHeader);
    await next();
    return;
  }

  const projectBySecretRows = await db
    .select()
    .from(merchantProjects)
    .where(and(eq(merchantProjects.webhookSecret, secret), eq(merchantProjects.isActive, true)))
    .limit(1);
  const projectBySecret = projectBySecretRows[0];
  if (projectBySecret) {
    if (
      projectIdHeader &&
      projectIdHeader !== projectBySecret.id &&
      projectIdHeader.toLowerCase() !== projectBySecret.slug.toLowerCase()
    ) {
      throw new ForbiddenError('Project webhook secret cannot access another project');
    }
    const parentConditions = merchantIdHeader
      ? and(
          eq(merchants.id, projectBySecret.merchantId),
          buildMerchantIdOrSlugCondition(merchantIdHeader),
          eq(merchants.isActive, true)
        )
      : and(eq(merchants.id, projectBySecret.merchantId), eq(merchants.isActive, true));
    const parentRows = await db.select().from(merchants).where(parentConditions).limit(1);
    const parentMerchant = parentRows[0];
    if (!parentMerchant) {
      throw new UnauthorizedError('Parent merchant for project secret is inactive or mismatched');
    }

    c.set('merchant', parentMerchant);
    c.set('merchantId', parentMerchant.id);
    c.set('project', projectBySecret);
    c.set('projectId', projectBySecret.id);
    c.set('projectAuthScoped', true);
    c.set('authType', 'webhook_secret');
    await next();
    return;
  }

  throw new UnauthorizedError('Invalid merchant credentials or merchant is inactive');
};

const LAST_SEEN_THROTTLE_MS = 60_000;

function isLastSeenStale(lastSeenAt: Date | null | undefined, now: Date): boolean {
  return !lastSeenAt || now.getTime() - lastSeenAt.getTime() > LAST_SEEN_THROTTLE_MS;
}

/**
 * Android Device Companion Authentication Middleware
 * Accepts EITHER:
 * - Authorization: Bearer <jwt> (3 segments, checked against auth_sessions)
 * - X-Device-Key (checked against merchant_devices.device_key_hash first, falling back to merchants.device_api_key_hash)
 * Throttles `last_seen_at` D1 writes (>60s stale or null) and runs them via `safeWaitUntil`.
 */
export const authDeviceMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const db = c.get('db') || getDb(c.env.DB);
  const deviceKey = c.req.header('x-device-key')?.trim();
  const bearerToken = extractBearerToken(c.req.header('authorization'));
  const merchantIdHeader = c.req.header('x-merchant-id')?.trim();
  const now = new Date();

  if (bearerToken && bearerToken.split('.').length === 3) {
    await authenticateJwtSession(c, db, bearerToken, merchantIdHeader);
    const merchant = c.get('merchant')!;
    const isImpersonation = c.get('authType') === 'impersonation';
    const pendingUpdates: Promise<unknown>[] = [];

    // Validate X-Device-Key strictly whenever supplied (even alongside a valid Bearer JWT)
    if (deviceKey) {
      const pepper = c.env.ENCRYPTION_PEPPER || '';
      const keyHash = await hashDeviceApiKey(deviceKey, pepper);
      const deviceRows = await db
        .select({ id: merchantDevices.id, lastSeenAt: merchantDevices.lastSeenAt })
        .from(merchantDevices)
        .where(
          and(
            eq(merchantDevices.merchantId, merchant.id),
            eq(merchantDevices.deviceKeyHash, keyHash),
            eq(merchantDevices.isActive, true)
          )
        )
        .limit(1);

      if (deviceRows[0]) {
        c.set('deviceId', deviceRows[0].id);
        if (!isImpersonation && isLastSeenStale(deviceRows[0].lastSeenAt, now)) {
          pendingUpdates.push(
            db
              .update(merchantDevices)
              .set({ lastSeenAt: now })
              .where(eq(merchantDevices.id, deviceRows[0].id))
          );
        }
      } else {
        // Check legacy merchants.device_api_key_hash for backward compatibility
        const legacyMatches = timingSafeEqual(keyHash, merchant.deviceApiKeyHash);
        if (!legacyMatches) {
          throw new UnauthorizedError('Invalid or revoked device API key');
        }
      }
    }

    // Never stamp fake online presence during Monitor Mode impersonation
    if (!isImpersonation && isLastSeenStale(merchant.lastSeenAt, now)) {
      pendingUpdates.push(
        db.update(merchants).set({ lastSeenAt: now }).where(eq(merchants.id, merchant.id))
      );
    }

    if (pendingUpdates.length > 0) {
      safeWaitUntil(c, Promise.all(pendingUpdates));
    }

    await next();
    return;
  }

  if (deviceKey) {
    const pepper = c.env.ENCRYPTION_PEPPER || '';
    const keyHash = await hashDeviceApiKey(deviceKey, pepper);

    const deviceConditions = merchantIdHeader
      ? and(
          eq(merchantDevices.merchantId, merchantIdHeader),
          eq(merchantDevices.deviceKeyHash, keyHash),
          eq(merchantDevices.isActive, true)
        )
      : and(eq(merchantDevices.deviceKeyHash, keyHash), eq(merchantDevices.isActive, true));

    const deviceRes = await db.select().from(merchantDevices).where(deviceConditions).limit(1);
    const device = deviceRes[0];

    if (device) {
      const merchantRes = await db
        .select()
        .from(merchants)
        .where(and(eq(merchants.id, device.merchantId), eq(merchants.isActive, true)))
        .limit(1);

      const merchant = merchantRes[0];
      if (!merchant) {
        throw new UnauthorizedError('Merchant is inactive or not found');
      }

      const pendingUpdates: Promise<unknown>[] = [];
      if (isLastSeenStale(device.lastSeenAt, now)) {
        pendingUpdates.push(
          db.update(merchantDevices).set({ lastSeenAt: now }).where(eq(merchantDevices.id, device.id))
        );
      }
      if (isLastSeenStale(merchant.lastSeenAt, now)) {
        pendingUpdates.push(
          db.update(merchants).set({ lastSeenAt: now }).where(eq(merchants.id, merchant.id))
        );
      }
      if (pendingUpdates.length > 0) {
        safeWaitUntil(c, Promise.all(pendingUpdates));
      }

      c.set('merchant', merchant);
      c.set('merchantId', merchant.id);
      c.set('deviceId', device.id);
      c.set('authType', 'device');
      if (device.userId) {
        c.set('userId', device.userId);
      }
      await next();
      return;
    }

    // Fallback to legacy merchants.device_api_key_hash
    const merchantConditions = merchantIdHeader
      ? and(
          eq(merchants.id, merchantIdHeader),
          eq(merchants.deviceApiKeyHash, keyHash),
          eq(merchants.isActive, true)
        )
      : and(eq(merchants.deviceApiKeyHash, keyHash), eq(merchants.isActive, true));

    const results = await db.select().from(merchants).where(merchantConditions).limit(1);
    const merchant = results[0];

    if (!merchant) {
      throw new UnauthorizedError('Invalid device API key or merchant is inactive');
    }

    if (isLastSeenStale(merchant.lastSeenAt, now)) {
      safeWaitUntil(
        c,
        db.update(merchants).set({ lastSeenAt: now }).where(eq(merchants.id, merchant.id))
      );
    }

    c.set('merchant', merchant);
    c.set('merchantId', merchant.id);
    c.set('authType', 'device');
    await next();
    return;
  }

  throw new UnauthorizedError('Missing device API key header (X-Device-Key) or Bearer JWT');
};

/**
 * Combined Middleware accepting either Merchant Auth (API Key / Secret / JWT) or Device Auth (X-Device-Key / JWT).
 */
export const authMerchantOrDeviceMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const bearerToken = extractBearerToken(c.req.header('authorization'));
  const deviceKey = c.req.header('x-device-key')?.trim();
  if (deviceKey || (bearerToken && bearerToken.split('.').length === 3)) {
    return authDeviceMiddleware(c, next);
  }
  return authMerchantMiddleware(c, next);
};

/**
 * Blocks MERCHANT_STAFF (and device keys) from owner-only portal/configuration mutations.
 */
export const requireOwnerRoleMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const role = c.get('userRole');
  const authType = c.get('authType');
  if (authType === 'impersonation') {
    throw new ForbiddenError('Monitor Mode impersonation sessions cannot perform owner-level actions');
  }
  if (role === 'MERCHANT_STAFF') {
    throw new ForbiddenError('Merchant owner role required for this action');
  }
  if (authType === 'device') {
    throw new ForbiddenError('Device credentials cannot perform owner-level configuration actions');
  }
  await next();
};

/**
 * Blocks sub-project-scoped credentials (`sk_proj_...` or project webhookSecret)
 * from mutating hub-wide merchant settings, SIM pools, keys, or sibling projects.
 */
export const requireMerchantWideScopeMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  if (c.get('projectAuthScoped')) {
    throw new ForbiddenError(
      'Sub-project credentials cannot access hub-wide merchant configuration or sibling projects'
    );
  }
  await next();
};

/**
 * Verifies a 3-segment Master Admin Bearer JWT (`ORBIT_ADMIN_JWT`), ensures the
 * `admin_sessions` row is active and unrevoked, loads live `admin_users.role` &
 * `isActive` from D1, and populates Admin context variables.
 */
export async function authenticateAdminJwt(
  c: Context<AppContextEnv>,
  db: AppDb,
  token: string
): Promise<OrbitAdminJwtClaims> {
  await ensureRuntimeSchema(db);

  const claims = await verifyJwt<OrbitAdminJwtClaims>(token, resolveAdminJwtSecret(c.env), {
    expectedTyp: 'ORBIT_ADMIN_JWT',
    maxSkewSeconds: 30,
  });
  if (!claims || claims.typ !== 'ORBIT_ADMIN_JWT' || !claims.sid || !claims.sub) {
    throw new UnauthorizedError('Invalid or expired Admin JWT token');
  }

  const now = new Date();
  const sessionRes = await db
    .select()
    .from(adminSessions)
    .where(
      and(
        eq(adminSessions.id, claims.sid),
        isNull(adminSessions.revokedAt),
        gt(adminSessions.expiresAt, now)
      )
    )
    .limit(1);

  const session = sessionRes[0];
  if (!session) {
    throw new UnauthorizedError('Admin session revoked or expired');
  }

  let liveRole: AdminRole = session.role;
  let liveEmail = session.adminEmail || claims.email;

  if (claims.authMethod === 'PASSWORD' && claims.sub !== 'master_admin') {
    const userRes = await db
      .select({
        id: adminUsers.id,
        email: adminUsers.email,
        role: adminUsers.role,
        isActive: adminUsers.isActive,
      })
      .from(adminUsers)
      .where(and(eq(adminUsers.id, claims.sub), eq(adminUsers.isActive, true)))
      .limit(1);

    const liveUser = userRes[0];
    if (!liveUser) {
      throw new UnauthorizedError('Admin account is inactive or not found');
    }
    liveRole = liveUser.role;
    liveEmail = liveUser.email;
  }

  c.set('adminUserId', claims.sub);
  c.set('adminSessionId', session.id);
  c.set('adminRole', liveRole);
  c.set('adminEmail', liveEmail);
  c.set('adminAuthMethod', 'jwt');

  return claims;
}

/**
 * Master Admin Authentication Middleware
 * Accepts EITHER:
 * - Authorization: Bearer <admin_jwt> (3 dot-separated segments verified against admin_sessions)
 * - X-Admin-Key header (validated in constant time against MASTER_ADMIN_KEY)
 */
export const authMasterAdminMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const db = c.get('db') || getDb(c.env.DB);
  const bearerToken = extractBearerToken(c.req.header('authorization'));

  if (bearerToken && bearerToken.split('.').length === 3) {
    await authenticateAdminJwt(c, db, bearerToken);
    await next();
    return;
  }

  const adminKey = c.req.header('x-admin-key')?.trim();
  const expectedKey = resolveMasterAdminKey(c.env);

  if (!expectedKey) {
    throw new AppError('MASTER_ADMIN_KEY is not configured on this environment', 500, 'ADMIN_NOT_CONFIGURED');
  }

  if (!adminKey || !timingSafeEqual(adminKey, expectedKey)) {
    throw new UnauthorizedError('Invalid or missing Master Admin credentials');
  }

  c.set('adminUserId', 'master_admin');
  c.set('adminRole', 'SUPER_ADMIN');
  c.set('adminEmail', 'master-key@orbit.internal');
  c.set('adminAuthMethod', 'master_key');

  await next();
};

/**
 * Restricts sensitive hub operations (admin user management, logout-all, project deletion)
 * to SUPER_ADMIN accounts or Master Key sessions.
 */
export const requireSuperAdminMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const authMethod = c.get('adminAuthMethod');
  const role = c.get('adminRole');
  if (authMethod === 'master_key' || role === 'SUPER_ADMIN') {
    await next();
    return;
  }
  throw new ForbiddenError('Super Admin role required for this action');
};

/**
 * Blocks read-only `SUPPORT_MONITOR` accounts from mutating or viewing sensitive hub
 * administration endpoints (credentials, key rotation, wallets, settings, users, releases, etc.).
 */
export const requireAdminWriteMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const role = c.get('adminRole');
  if (role === 'SUPPORT_MONITOR') {
    throw new ForbiddenError(
      'Support Monitor role is not authorized to access or modify this admin resource',
      'ADMIN_WRITE_FORBIDDEN'
    );
  }
  await next();
};

/**
 * Global Hono Error Handler
 */
export const errorHandler: ErrorHandler<AppContextEnv> = (err, c) => {
  console.error('[API Error]:', err);

  if (err instanceof ZodError) {
    return c.json(
      {
        success: false,
        error: {
          message: 'Input validation failed',
          code: 'VALIDATION_ERROR',
          details: err.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
      },
      400
    );
  }

  if (err instanceof AppError) {
    return c.json(
      {
        success: false,
        error: {
          message: err.message,
          code: err.code,
          details: err.details,
        },
      },
      err.statusCode as any
    );
  }

  return c.json(
    {
      success: false,
      error: {
        message: err.message || 'Internal server error',
        code: 'INTERNAL_SERVER_ERROR',
      },
    },
    500
  );
};
