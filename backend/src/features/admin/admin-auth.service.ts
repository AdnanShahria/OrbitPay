import type { Context } from 'hono';
import { and, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { AppDb } from '../../db/client';
import { ensureRuntimeSchema } from '../../db/bootstrap';
import {
  adminAuditLogs,
  adminMerchantScopes,
  adminSessions,
  adminUsers,
  impersonationSessions,
  merchants,
  paymentIntents,
  type AdminAuthMethod,
  type AdminRole,
  type AdminSessionRecord,
  type AdminUserRecord,
  type DeviceType,
  type MonitorAccessMode,
} from '../../db/schema';
import {
  generateSecureToken,
  hashPassword,
  signJwt,
  timingSafeEqual,
  verifyPassword,
} from '../../shared/crypto';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/errors';
import {
  ORBIT_ADMIN_AUDIENCE,
  ORBIT_JWT_ISSUER,
  ORBIT_MONITOR_AUDIENCE,
  resolveAdminJwtSecret,
  resolveImpersonationJwtSecret,
  resolveMasterAdminKey,
  type OrbitAdminJwtClaims,
  type OrbitMonitorJwtClaims,
} from '../../shared/middleware';
import { closePushHubSessions, getMerchantPushHubStatus } from '../../router/push-hub';
import { resolveAndPersistMerchantSlug } from '../../shared/slug';
import type { AppContextEnv, Env } from '../../shared/types';
import type {
  BootstrapAdminDTO,
  CreateAdminUserDTO,
  ExitImpersonationDTO,
  ImpersonateProjectDTO,
  MonitorScopeEntryDTO,
  UpdateAdminUserDTO,
} from './admin.schema';

const ADMIN_PASSWORD_SESSION_TTL_SECONDS = 12 * 60 * 60; // 12h
const ADMIN_MASTER_KEY_SESSION_TTL_SECONDS = 2 * 60 * 60; // 2h
const IMPERSONATION_ABSOLUTE_CAP_SECONDS = 2 * 60 * 60; // 2h
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$';

export interface AdminRequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AdminActor {
  id?: string | null;
  email?: string | null;
  sessionId?: string | null;
  ipAddress?: string | null;
}

export interface MonitorScopeEntryView {
  merchantId: string;
  canResolvePayments: boolean;
}

export interface SafeAdminUserView {
  id: string;
  email: string;
  fullName: string;
  role: AdminRole;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ActiveMonitorSessionView {
  id: string;
  parentAdminSessionId: string;
  adminUserId: string;
  adminEmail: string | null;
  adminRole: AdminRole | null;
  targetMerchantId: string;
  merchantName: string | null;
  merchantSlug: string | null;
  accessMode: MonitorAccessMode;
  deviceType: DeviceType;
  ipAddress: string | null;
  userAgent: string | null;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
  isActive: boolean;
}

export interface SafeAdminSessionView {
  id: string;
  adminUserId: string | null;
  adminEmail: string | null;
  authMethod: AdminAuthMethod;
  role: AdminRole;
  deviceType: DeviceType;
  deviceName: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  lastSeenAt: Date | null;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

function generateTempPassword(length = 12): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += PASSWORD_ALPHABET[bytes[i] % PASSWORD_ALPHABET.length];
  }
  return out;
}

function toSafeAdminUser(u: AdminUserRecord): SafeAdminUserView {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    isActive: u.isActive,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function toSafeAdminSession(s: AdminSessionRecord): SafeAdminSessionView {
  return {
    id: s.id,
    adminUserId: s.adminUserId,
    adminEmail: s.adminEmail,
    authMethod: s.authMethod,
    role: s.role,
    deviceType: s.deviceType,
    deviceName: s.deviceName,
    ipAddress: s.ipAddress,
    userAgent: s.userAgent,
    lastSeenAt: s.lastSeenAt,
    expiresAt: s.expiresAt,
    revokedAt: s.revokedAt,
    createdAt: s.createdAt,
  };
}

/**
 * Computes whether an admin role/account can enter `SUPPORT` Monitor Mode.
 * Always `true` for `SUPER_ADMIN` / `ADMIN_OPERATOR`; for `SUPPORT_MONITOR`, `true`
 * only when at least one `admin_merchant_scopes` row grants `can_resolve_payments = true`.
 */
export async function computeCanUseSupportMode(
  db: AppDb,
  adminUserId: string,
  role: AdminRole
): Promise<boolean> {
  if (role === 'SUPER_ADMIN' || role === 'ADMIN_OPERATOR') {
    return true;
  }
  if (!adminUserId || adminUserId === 'master_admin') {
    return false;
  }
  const rows = await db
    .select({ merchantId: adminMerchantScopes.merchantId })
    .from(adminMerchantScopes)
    .where(
      and(
        eq(adminMerchantScopes.adminUserId, adminUserId),
        eq(adminMerchantScopes.canResolvePayments, true)
      )
    )
    .limit(1);
  return Boolean(rows[0]);
}

/**
 * Revokes child `impersonation_sessions` tied to the supplied parent admin session IDs
 * and best-effort closes any tagged Durable Object WebSockets with code `4001`.
 */
async function cascadeRevokeImpersonationSessions(
  db: AppDb,
  env: Env | undefined,
  parentSessionIds: string[],
  now = new Date()
): Promise<number> {
  if (parentSessionIds.length === 0) return 0;

  const revoked = await db
    .update(impersonationSessions)
    .set({ revokedAt: now })
    .where(
      and(
        inArray(impersonationSessions.parentAdminSessionId, parentSessionIds),
        isNull(impersonationSessions.revokedAt)
      )
    )
    .returning({
      id: impersonationSessions.id,
      targetMerchantId: impersonationSessions.targetMerchantId,
      parentAdminSessionId: impersonationSessions.parentAdminSessionId,
    });

  if (env?.PUSH_HUB && revoked.length > 0) {
    await Promise.allSettled(
      revoked.map((row) =>
        closePushHubSessions(env, row.targetMerchantId, {
          impersonationSessionId: row.id,
          parentAdminSessionId: row.parentAdminSessionId,
          code: 4001,
          reason: 'Parent admin session revoked',
        })
      )
    );
  }

  return revoked.length;
}

export function extractAdminRequestMeta(c: Context<AppContextEnv>): AdminRequestMeta {
  const cfIp = c.req.header('cf-connecting-ip')?.trim();
  const xff = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  const userAgent = c.req.header('user-agent')?.trim();

  return {
    ipAddress: cfIp || xff || null,
    userAgent: userAgent ? userAgent.slice(0, 512) : null,
  };
}

export function extractAdminActor(c: Context<AppContextEnv>): AdminActor {
  const meta = extractAdminRequestMeta(c);
  return {
    id: c.get('adminUserId') || null,
    email: c.get('adminEmail') || null,
    sessionId: c.get('adminSessionId') || null,
    ipAddress: meta.ipAddress,
  };
}

async function hasAnyAdminUsers(db: AppDb): Promise<boolean> {
  const countRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(adminUsers);
  return (Number(countRows[0]?.count) || 0) > 0;
}

export async function recordAdminAudit(
  db: AppDb,
  entry: {
    actor?: AdminActor;
    action: string;
    targetType?: string;
    targetId?: string;
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  await ensureRuntimeSchema(db);
  await db.insert(adminAuditLogs).values({
    id: `aud_${generateSecureToken(12)}`,
    adminUserId: entry.actor?.id || null,
    adminEmail: entry.actor?.email || null,
    sessionId: entry.actor?.sessionId || null,
    action: entry.action,
    targetType: entry.targetType || null,
    targetId: entry.targetId || null,
    metadataJson: entry.metadata ? JSON.stringify(entry.metadata) : null,
    ipAddress: entry.actor?.ipAddress || null,
    createdAt: new Date(),
  });
}

/**
 * Authenticates an Admin account via email + PBKDF2 password, creates a 24h
 * `admin_sessions` row, signs an `ORBIT_ADMIN_JWT`, and records an audit event.
 */
export async function loginAdminWithPassword(
  db: AppDb,
  env: Env,
  email: string,
  password: string,
  meta: AdminRequestMeta,
  deviceInfo?: { deviceType?: DeviceType; deviceName?: string }
) {
  await ensureRuntimeSchema(db);

  const normalizedEmail = email.trim().toLowerCase();
  const userRes = await db
    .select()
    .from(adminUsers)
    .where(sql`lower(${adminUsers.email}) = ${normalizedEmail}`)
    .limit(1);

  const user = userRes[0];
  if (!user || !user.isActive) {
    throw new UnauthorizedError('Invalid admin email or password');
  }

  const valid = await verifyPassword(password, user.passwordHash, env.ENCRYPTION_PEPPER);
  if (!valid) {
    throw new UnauthorizedError('Invalid admin email or password');
  }

  const now = new Date();
  const iat = Math.floor(now.getTime() / 1000);
  const exp = iat + ADMIN_PASSWORD_SESSION_TTL_SECONDS;
  const expiresAt = new Date(exp * 1000);
  const sessionId = `ases_${generateSecureToken(16)}`;
  const deviceType: DeviceType = deviceInfo?.deviceType ?? 'WEB';
  const deviceName = deviceInfo?.deviceName?.trim() || null;

  const newSession: AdminSessionRecord = {
    id: sessionId,
    adminUserId: user.id,
    adminEmail: user.email,
    authMethod: 'PASSWORD',
    role: user.role,
    deviceType,
    deviceName,
    ipAddress: meta.ipAddress || null,
    userAgent: meta.userAgent || null,
    lastSeenAt: now,
    expiresAt,
    revokedAt: null,
    createdAt: now,
  };

  await db.insert(adminSessions).values(newSession);
  await db
    .update(adminUsers)
    .set({ lastLoginAt: now, updatedAt: now })
    .where(eq(adminUsers.id, user.id));

  const claims: OrbitAdminJwtClaims = {
    typ: 'ORBIT_ADMIN_JWT',
    iss: ORBIT_JWT_ISSUER,
    aud: ORBIT_ADMIN_AUDIENCE,
    jti: `jti_${generateSecureToken(12)}`,
    sub: user.id,
    email: user.email,
    role: user.role,
    sid: sessionId,
    authMethod: 'PASSWORD',
    iat,
    nbf: iat,
    exp,
  };

  const [accessToken, canUseSupportMode] = await Promise.all([
    signJwt(claims, resolveAdminJwtSecret(env)),
    computeCanUseSupportMode(db, user.id, user.role),
  ]);

  await recordAdminAudit(db, {
    actor: {
      id: user.id,
      email: user.email,
      sessionId,
      ipAddress: meta.ipAddress,
    },
    action: 'ADMIN_LOGIN_PASSWORD',
    targetType: 'admin_session',
    targetId: sessionId,
    metadata: { role: user.role, deviceType },
  });

  return {
    accessToken,
    session: toSafeAdminSession(newSession),
    admin: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      authMethod: 'PASSWORD' as const,
      isActive: user.isActive,
      lastLoginAt: now,
      canUseSupportMode,
    },
    canUseSupportMode,
    hasAdminUsers: true,
  };
}

/**
 * Authenticates via Master Admin Key, issues a tracked 2h `admin_sessions` row
 * (`authMethod: 'MASTER_KEY'`), signs an `ORBIT_ADMIN_JWT`, and logs an audit event.
 */
export async function loginAdminWithMasterKey(
  db: AppDb,
  env: Env,
  adminKey: string,
  meta: AdminRequestMeta,
  deviceInfo?: { deviceType?: DeviceType; deviceName?: string }
) {
  await ensureRuntimeSchema(db);

  const expectedKey = resolveMasterAdminKey(env);
  if (!expectedKey) {
    throw new AppError(
      'MASTER_ADMIN_KEY is not configured on this environment',
      500,
      'ADMIN_NOT_CONFIGURED'
    );
  }

  if (!adminKey || !timingSafeEqual(adminKey.trim(), expectedKey)) {
    throw new UnauthorizedError('Incorrect Master Admin Key');
  }

  const now = new Date();
  const iat = Math.floor(now.getTime() / 1000);
  const exp = iat + ADMIN_MASTER_KEY_SESSION_TTL_SECONDS;
  const expiresAt = new Date(exp * 1000);
  const sessionId = `ases_${generateSecureToken(16)}`;
  const adminEmail = 'master-key@orbit.internal';
  const deviceType: DeviceType = deviceInfo?.deviceType ?? 'WEB';
  const deviceName = deviceInfo?.deviceName?.trim() || null;

  const newSession: AdminSessionRecord = {
    id: sessionId,
    adminUserId: null,
    adminEmail,
    authMethod: 'MASTER_KEY',
    role: 'SUPER_ADMIN',
    deviceType,
    deviceName,
    ipAddress: meta.ipAddress || null,
    userAgent: meta.userAgent || null,
    lastSeenAt: now,
    expiresAt,
    revokedAt: null,
    createdAt: now,
  };

  await db.insert(adminSessions).values(newSession);

  const claims: OrbitAdminJwtClaims = {
    typ: 'ORBIT_ADMIN_JWT',
    iss: ORBIT_JWT_ISSUER,
    aud: ORBIT_ADMIN_AUDIENCE,
    jti: `jti_${generateSecureToken(12)}`,
    sub: 'master_admin',
    email: adminEmail,
    role: 'SUPER_ADMIN',
    sid: sessionId,
    authMethod: 'MASTER_KEY',
    iat,
    nbf: iat,
    exp,
  };

  const accessToken = await signJwt(claims, resolveAdminJwtSecret(env));
  const hasAdminUsers = await hasAnyAdminUsers(db);

  await recordAdminAudit(db, {
    actor: {
      id: 'master_admin',
      email: adminEmail,
      sessionId,
      ipAddress: meta.ipAddress,
    },
    action: 'ADMIN_LOGIN_MASTER_KEY',
    targetType: 'admin_session',
    targetId: sessionId,
    metadata: { deviceType },
  });

  return {
    accessToken,
    session: toSafeAdminSession(newSession),
    admin: {
      id: 'master_admin',
      email: adminEmail,
      fullName: 'Master Key Admin',
      role: 'SUPER_ADMIN' as const,
      authMethod: 'MASTER_KEY' as const,
      canUseSupportMode: true,
    },
    canUseSupportMode: true,
    hasAdminUsers,
  };
}

/**
 * Resolves the currently authenticated admin identity, session, and bootstrap state.
 */
export async function getAdminAuthContext(db: AppDb, c: Context<AppContextEnv>) {
  await ensureRuntimeSchema(db);

  const adminUserId = c.get('adminUserId') || 'master_admin';
  const adminSessionId = c.get('adminSessionId');
  const adminRole = (c.get('adminRole') as AdminRole | undefined) || 'SUPER_ADMIN';
  const adminEmail = c.get('adminEmail') || 'master-key@orbit.internal';
  const contextAuthMethod = c.get('adminAuthMethod');

  const [userRes, sessionRes, hasAdminUsers] = await Promise.all([
    adminUserId !== 'master_admin'
      ? db.select().from(adminUsers).where(eq(adminUsers.id, adminUserId)).limit(1)
      : Promise.resolve([] as AdminUserRecord[]),
    adminSessionId
      ? db.select().from(adminSessions).where(eq(adminSessions.id, adminSessionId)).limit(1)
      : Promise.resolve([] as AdminSessionRecord[]),
    hasAnyAdminUsers(db),
  ]);

  const user = userRes[0];
  const session = sessionRes[0];

  const resolvedAuthMethod: AdminAuthMethod =
    session?.authMethod ||
    (contextAuthMethod === 'master_key' || adminUserId === 'master_admin'
      ? 'MASTER_KEY'
      : 'PASSWORD');

  const effectiveRole = user?.role || adminRole;
  const canUseSupportMode = await computeCanUseSupportMode(db, user?.id || adminUserId, effectiveRole);

  return {
    admin: {
      id: user?.id || adminUserId,
      email: user?.email || adminEmail,
      fullName:
        user?.fullName ||
        (adminUserId === 'master_admin' ? 'Master Key Admin' : adminEmail),
      role: effectiveRole,
      authMethod: resolvedAuthMethod,
      canUseSupportMode,
    },
    canUseSupportMode,
    session: session ? toSafeAdminSession(session) : null,
    hasAdminUsers,
  };
}

/**
 * Creates the very first SUPER_ADMIN account when no admin_users exist yet.
 */
export async function bootstrapFirstAdmin(
  db: AppDb,
  env: Env,
  input: BootstrapAdminDTO,
  meta: AdminRequestMeta & { actor?: AdminActor }
) {
  await ensureRuntimeSchema(db);

  if (await hasAnyAdminUsers(db)) {
    throw new ConflictError(
      'Admin accounts have already been bootstrapped. Use standard admin user management.'
    );
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password, env.ENCRYPTION_PEPPER);
  const now = new Date();
  const id = `adm_${generateSecureToken(12)}`;

  const created: AdminUserRecord = {
    id,
    email: normalizedEmail,
    fullName: input.fullName.trim(),
    passwordHash,
    role: 'SUPER_ADMIN',
    isActive: true,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
  };

  await db.insert(adminUsers).values(created);

  await recordAdminAudit(db, {
    actor: meta.actor || {
      id: 'master_admin',
      email: 'master-key@orbit.internal',
      ipAddress: meta.ipAddress,
    },
    action: 'ADMIN_BOOTSTRAP',
    targetType: 'admin_user',
    targetId: id,
    metadata: { email: normalizedEmail, role: 'SUPER_ADMIN' },
  });

  return toSafeAdminUser(created);
}

/**
 * Revokes a single admin session on logout and writes an audit record.
 */
export async function logoutAdminSession(
  db: AppDb,
  sessionId: string | undefined,
  actor: AdminActor,
  env?: Env
) {
  await ensureRuntimeSchema(db);
  const now = new Date();

  if (sessionId) {
    await db
      .update(adminSessions)
      .set({ revokedAt: now })
      .where(and(eq(adminSessions.id, sessionId), isNull(adminSessions.revokedAt)));

    await cascadeRevokeImpersonationSessions(db, env, [sessionId], now);

    await recordAdminAudit(db, {
      actor,
      action: 'ADMIN_LOGOUT',
      targetType: 'admin_session',
      targetId: sessionId,
    });
  }

  return { loggedOut: true };
}

/**
 * Revokes all active admin sessions (optionally keeping the caller's current session)
 * and cascade-revokes all child impersonation sessions.
 */
export async function logoutAllAdminSessions(
  db: AppDb,
  exceptSessionId: string | undefined,
  actor: AdminActor,
  env?: Env
) {
  await ensureRuntimeSchema(db);
  const now = new Date();

  const whereClause = exceptSessionId
    ? and(isNull(adminSessions.revokedAt), ne(adminSessions.id, exceptSessionId))
    : isNull(adminSessions.revokedAt);

  const revokedRows = await db
    .update(adminSessions)
    .set({ revokedAt: now })
    .where(whereClause)
    .returning({ id: adminSessions.id });

  await cascadeRevokeImpersonationSessions(
    db,
    env,
    revokedRows.map((r) => r.id),
    now
  );

  await recordAdminAudit(db, {
    actor,
    action: 'ADMIN_LOGOUT_ALL',
    targetType: 'admin_session',
    targetId: exceptSessionId || 'ALL',
    metadata: {
      revokedCount: revokedRows.length,
      keptCurrentSession: Boolean(exceptSessionId),
    },
  });

  return {
    revokedCount: revokedRows.length,
    keptCurrentSession: Boolean(exceptSessionId),
  };
}

/**
 * Deduplicates monitor scopes by `merchantId` and validates that every referenced
 * merchant exists in the `merchants` table.
 */
async function dedupeAndValidateMonitorScopes(
  db: AppDb,
  scopes: MonitorScopeEntryDTO[]
): Promise<MonitorScopeEntryView[]> {
  const dedupedMap = new Map<string, boolean>();
  for (const scope of scopes) {
    const merchantId = scope.merchantId.trim();
    if (!merchantId) continue;
    dedupedMap.set(merchantId, Boolean(scope.canResolvePayments));
  }

  const deduped: MonitorScopeEntryView[] = Array.from(dedupedMap.entries()).map(
    ([merchantId, canResolvePayments]) => ({
      merchantId,
      canResolvePayments,
    })
  );

  if (deduped.length === 0) {
    return [];
  }

  const merchantIds = deduped.map((s) => s.merchantId);
  const existingMerchants = await db
    .select({ id: merchants.id })
    .from(merchants)
    .where(inArray(merchants.id, merchantIds));
  const validIds = new Set(existingMerchants.map((m) => m.id));
  const invalidIds = merchantIds.filter((id) => !validIds.has(id));
  if (invalidIds.length > 0) {
    throw new ValidationError(
      `Invalid or unknown merchant ID(s) in monitor scopes: ${invalidIds.join(', ')}`
    );
  }

  return deduped;
}

/**
 * Returns admin sessions (latest 50), safe admin user accounts (with attached scopes),
 * audit logs (latest 50), grouped monitor scopes, and live/recent impersonation sessions.
 */
export async function listAdminSecurityState(db: AppDb) {
  await ensureRuntimeSchema(db);
  const now = new Date();

  const [sessions, users, auditLogs, allScopes, monitorRows, activeCountRows] = await Promise.all([
    db
      .select()
      .from(adminSessions)
      .orderBy(desc(adminSessions.createdAt))
      .limit(50),
    db
      .select()
      .from(adminUsers)
      .orderBy(desc(adminUsers.createdAt)),
    db
      .select()
      .from(adminAuditLogs)
      .orderBy(desc(adminAuditLogs.createdAt))
      .limit(50),
    db
      .select({
        adminUserId: adminMerchantScopes.adminUserId,
        merchantId: adminMerchantScopes.merchantId,
        canResolvePayments: adminMerchantScopes.canResolvePayments,
      })
      .from(adminMerchantScopes),
    db
      .select({
        id: impersonationSessions.id,
        parentAdminSessionId: impersonationSessions.parentAdminSessionId,
        adminUserId: impersonationSessions.adminUserId,
        adminUserEmail: adminUsers.email,
        adminUserRole: adminUsers.role,
        parentAdminEmail: adminSessions.adminEmail,
        parentAdminRole: adminSessions.role,
        targetMerchantId: impersonationSessions.targetMerchantId,
        merchantName: merchants.storeName,
        merchantSlug: merchants.slug,
        accessMode: impersonationSessions.accessMode,
        deviceType: impersonationSessions.deviceType,
        ipAddress: impersonationSessions.ipAddress,
        userAgent: impersonationSessions.userAgent,
        expiresAt: impersonationSessions.expiresAt,
        absoluteExpiresAt: impersonationSessions.absoluteExpiresAt,
        revokedAt: impersonationSessions.revokedAt,
        createdAt: impersonationSessions.createdAt,
      })
      .from(impersonationSessions)
      .leftJoin(adminUsers, eq(adminUsers.id, impersonationSessions.adminUserId))
      .leftJoin(adminSessions, eq(adminSessions.id, impersonationSessions.parentAdminSessionId))
      .leftJoin(merchants, eq(merchants.id, impersonationSessions.targetMerchantId))
      .orderBy(desc(impersonationSessions.createdAt))
      .limit(50),
    db
      .select({ count: sql<number>`count(*)` })
      .from(impersonationSessions)
      .where(
        and(
          isNull(impersonationSessions.revokedAt),
          gt(impersonationSessions.expiresAt, now)
        )
      ),
  ]);

  const monitorScopes: Record<string, MonitorScopeEntryView[]> = {};
  for (const row of allScopes) {
    if (!monitorScopes[row.adminUserId]) {
      monitorScopes[row.adminUserId] = [];
    }
    monitorScopes[row.adminUserId].push({
      merchantId: row.merchantId,
      canResolvePayments: Boolean(row.canResolvePayments),
    });
  }

  const activeMonitors: ActiveMonitorSessionView[] = monitorRows.map((row) => ({
    id: row.id,
    parentAdminSessionId: row.parentAdminSessionId,
    adminUserId: row.adminUserId,
    adminEmail:
      row.adminUserEmail ??
      row.parentAdminEmail ??
      (row.adminUserId === 'master_admin' ? 'master-key@orbit.internal' : null),
    adminRole:
      row.adminUserRole ??
      row.parentAdminRole ??
      (row.adminUserId === 'master_admin' ? 'SUPER_ADMIN' : null),
    targetMerchantId: row.targetMerchantId,
    merchantName: row.merchantName ?? null,
    merchantSlug: row.merchantSlug ?? null,
    accessMode: row.accessMode,
    deviceType: row.deviceType,
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
    expiresAt: row.expiresAt,
    absoluteExpiresAt: row.absoluteExpiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
    isActive: row.revokedAt === null && row.expiresAt.getTime() > now.getTime(),
  }));

  const activeMonitorCount = Number(activeCountRows[0]?.count) || 0;

  return {
    sessions: sessions.map(toSafeAdminSession),
    users: users.map((u) => ({
      ...toSafeAdminUser(u),
      scopes: monitorScopes[u.id] ?? [],
    })),
    auditLogs,
    monitorScopes,
    activeMonitors,
    activeMonitorCount,
    hasAdminUsers: users.length > 0,
  };
}

/**
 * Revokes a specific admin session by ID.
 */
export async function revokeSpecificAdminSession(
  db: AppDb,
  sessionId: string,
  actor: AdminActor,
  env?: Env
) {
  await ensureRuntimeSchema(db);

  const existing = await db
    .select({ id: adminSessions.id })
    .from(adminSessions)
    .where(eq(adminSessions.id, sessionId))
    .limit(1);

  if (!existing[0]) {
    throw new NotFoundError(`Admin session '${sessionId}' not found`);
  }

  const now = new Date();
  await db
    .update(adminSessions)
    .set({ revokedAt: now })
    .where(and(eq(adminSessions.id, sessionId), isNull(adminSessions.revokedAt)));

  await cascadeRevokeImpersonationSessions(db, env, [sessionId], now);

  await recordAdminAudit(db, {
    actor,
    action: 'ADMIN_SESSION_REVOKED',
    targetType: 'admin_session',
    targetId: sessionId,
  });

  return {
    sessionId,
    revokedAt: now.toISOString(),
  };
}

/**
 * Creates a new Hub Admin account (SUPER_ADMIN, ADMIN_OPERATOR, or SUPPORT_MONITOR).
 * When creating a SUPPORT_MONITOR with `scopes`, deduplicates and validates merchants
 * before inserting into `admin_merchant_scopes`.
 */
export async function createAdminUser(
  db: AppDb,
  input: CreateAdminUserDTO,
  actor: AdminActor,
  pepper?: string
) {
  await ensureRuntimeSchema(db);

  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await db
    .select({ id: adminUsers.id })
    .from(adminUsers)
    .where(sql`lower(${adminUsers.email}) = ${normalizedEmail}`)
    .limit(1);

  if (existing[0]) {
    throw new ConflictError(`An admin user with email '${normalizedEmail}' already exists`);
  }

  let validatedScopes: MonitorScopeEntryView[] = [];
  if (input.role === 'SUPPORT_MONITOR' && input.scopes?.length) {
    validatedScopes = await dedupeAndValidateMonitorScopes(db, input.scopes);
  }

  const wasGenerated = !input.password;
  const rawPassword = input.password || generateTempPassword(12);
  const passwordHash = await hashPassword(rawPassword, pepper);
  const now = new Date();
  const id = `adm_${generateSecureToken(12)}`;

  const created: AdminUserRecord = {
    id,
    email: normalizedEmail,
    fullName: input.fullName.trim(),
    passwordHash,
    role: input.role,
    isActive: true,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
  };

  await db.insert(adminUsers).values(created);

  if (validatedScopes.length > 0) {
    await db.insert(adminMerchantScopes).values(
      validatedScopes.map((s) => ({
        adminUserId: id,
        merchantId: s.merchantId,
        canResolvePayments: s.canResolvePayments,
        createdByAdminId: actor.id || null,
        createdAt: now,
      }))
    );
  }

  await recordAdminAudit(db, {
    actor,
    action: 'ADMIN_USER_CREATED',
    targetType: 'admin_user',
    targetId: id,
    metadata: {
      email: normalizedEmail,
      role: input.role,
      scopesCount: validatedScopes.length,
    },
  });

  return {
    ...toSafeAdminUser(created),
    ...(input.role === 'SUPPORT_MONITOR' ? { scopes: validatedScopes } : {}),
    ...(wasGenerated ? { temporaryPassword: rawPassword } : {}),
  };
}

/**
 * Replaces all `admin_merchant_scopes` for an admin user and immediately revokes
 * any active impersonation sessions that no longer match the updated scope or
 * `canResolvePayments` permission.
 */
export async function replaceAdminUserScopes(
  db: AppDb,
  adminUserId: string,
  scopes: MonitorScopeEntryDTO[],
  actor: AdminActor,
  env?: Env
) {
  await ensureRuntimeSchema(db);

  const userRows = await db
    .select({ id: adminUsers.id, email: adminUsers.email, role: adminUsers.role })
    .from(adminUsers)
    .where(eq(adminUsers.id, adminUserId))
    .limit(1);

  if (!userRows[0]) {
    throw new NotFoundError(`Admin user '${adminUserId}' not found`);
  }

  const dedupedScopes = await dedupeAndValidateMonitorScopes(db, scopes);
  const now = new Date();

  await db.delete(adminMerchantScopes).where(eq(adminMerchantScopes.adminUserId, adminUserId));

  if (dedupedScopes.length > 0) {
    await db.insert(adminMerchantScopes).values(
      dedupedScopes.map((s) => ({
        adminUserId,
        merchantId: s.merchantId,
        canResolvePayments: s.canResolvePayments,
        createdByAdminId: actor.id || null,
        createdAt: now,
      }))
    );
  }

  const scopeMap = new Map(dedupedScopes.map((s) => [s.merchantId, s.canResolvePayments]));

  const activeImpersonations = await db
    .select({
      id: impersonationSessions.id,
      targetMerchantId: impersonationSessions.targetMerchantId,
      accessMode: impersonationSessions.accessMode,
    })
    .from(impersonationSessions)
    .where(
      and(
        eq(impersonationSessions.adminUserId, adminUserId),
        isNull(impersonationSessions.revokedAt),
        gt(impersonationSessions.expiresAt, now)
      )
    );

  const sessionsToRevoke = activeImpersonations.filter((sess) => {
    if (!scopeMap.has(sess.targetMerchantId)) {
      return true;
    }
    if (sess.accessMode === 'SUPPORT' && scopeMap.get(sess.targetMerchantId) === false) {
      return true;
    }
    return false;
  });

  if (sessionsToRevoke.length > 0) {
    await db
      .update(impersonationSessions)
      .set({ revokedAt: now })
      .where(
        and(
          inArray(
            impersonationSessions.id,
            sessionsToRevoke.map((s) => s.id)
          ),
          isNull(impersonationSessions.revokedAt)
        )
      );

    if (env?.PUSH_HUB) {
      await Promise.allSettled(
        sessionsToRevoke.map((s) =>
          closePushHubSessions(env, s.targetMerchantId, {
            impersonationSessionId: s.id,
            code: 4001,
            reason: 'Support Monitor merchant scope updated',
          })
        )
      );
    }
  }

  await recordAdminAudit(db, {
    actor,
    action: 'ADMIN_SCOPES_UPDATED',
    targetType: 'admin_user',
    targetId: adminUserId,
    metadata: {
      scopesCount: dedupedScopes.length,
      merchantIds: dedupedScopes.map((s) => s.merchantId),
      revokedImpersonationsCount: sessionsToRevoke.length,
    },
  });

  return {
    adminUserId,
    scopes: dedupedScopes,
    revokedImpersonationsCount: sessionsToRevoke.length,
  };
}

/**
 * Revokes a specific impersonation/monitor session by ID (idempotent if already revoked),
 * best-effort closes tagged PushHub WebSockets, and logs `MONITOR_SESSION_REVOKED`.
 */
export async function revokeImpersonationSession(
  db: AppDb,
  impersonationSessionId: string,
  actor: AdminActor,
  env?: Env
) {
  await ensureRuntimeSchema(db);

  const existingRows = await db
    .select({
      id: impersonationSessions.id,
      adminUserId: impersonationSessions.adminUserId,
      targetMerchantId: impersonationSessions.targetMerchantId,
      accessMode: impersonationSessions.accessMode,
      revokedAt: impersonationSessions.revokedAt,
    })
    .from(impersonationSessions)
    .where(eq(impersonationSessions.id, impersonationSessionId))
    .limit(1);

  const existing = existingRows[0];
  if (!existing) {
    throw new NotFoundError(`Impersonation session '${impersonationSessionId}' not found`);
  }

  const now = new Date();
  const effectiveRevokedAt = existing.revokedAt ?? now;

  if (!existing.revokedAt) {
    await db
      .update(impersonationSessions)
      .set({ revokedAt: now })
      .where(
        and(
          eq(impersonationSessions.id, impersonationSessionId),
          isNull(impersonationSessions.revokedAt)
        )
      );
  }

  if (env?.PUSH_HUB) {
    await closePushHubSessions(env, existing.targetMerchantId, {
      impersonationSessionId,
      code: 4001,
      reason: 'Monitor session revoked by Super Admin',
    }).catch(() => 0);
  }

  await recordAdminAudit(db, {
    actor,
    action: 'MONITOR_SESSION_REVOKED',
    targetType: 'impersonation_session',
    targetId: impersonationSessionId,
    metadata: {
      targetMerchantId: existing.targetMerchantId,
      targetAdminUserId: existing.adminUserId,
      accessMode: existing.accessMode,
      alreadyRevoked: Boolean(existing.revokedAt),
    },
  });

  return {
    id: impersonationSessionId,
    revokedAt: effectiveRevokedAt.toISOString(),
  };
}

/**
 * Updates an admin user's profile, role, active state, or resets their password.
 * Automatically revokes all active sessions when deactivated or password-reset.
 */
export async function updateAdminUser(
  db: AppDb,
  id: string,
  input: UpdateAdminUserDTO,
  actor: AdminActor,
  pepper?: string,
  env?: Env
) {
  await ensureRuntimeSchema(db);

  const existingRes = await db
    .select()
    .from(adminUsers)
    .where(eq(adminUsers.id, id))
    .limit(1);

  const existing = existingRes[0];
  if (!existing) {
    throw new NotFoundError(`Admin user '${id}' not found`);
  }

  if (actor.id === id && input.isActive === false) {
    throw new ValidationError('You cannot deactivate your own active admin account');
  }

  const now = new Date();
  const patch: Partial<AdminUserRecord> = {
    updatedAt: now,
  };

  const roleChanged = input.role !== undefined && input.role !== existing.role;
  if (input.fullName !== undefined) patch.fullName = input.fullName.trim();
  if (input.role !== undefined) patch.role = input.role;
  if (input.isActive !== undefined) patch.isActive = input.isActive;

  let generatedPassword: string | undefined;
  let passwordWasReset = false;

  if (input.resetPassword === true) {
    generatedPassword = generateTempPassword(12);
    patch.passwordHash = await hashPassword(generatedPassword, pepper);
    passwordWasReset = true;
  } else if (typeof input.resetPassword === 'string') {
    patch.passwordHash = await hashPassword(input.resetPassword, pepper);
    passwordWasReset = true;
  }

  await db.update(adminUsers).set(patch).where(eq(adminUsers.id, id));

  const shouldRevokeSessions = input.isActive === false || passwordWasReset || roleChanged;
  if (shouldRevokeSessions) {
    const revokedAdminSessions = await db
      .update(adminSessions)
      .set({ revokedAt: now })
      .where(and(eq(adminSessions.adminUserId, id), isNull(adminSessions.revokedAt)))
      .returning({ id: adminSessions.id });

    await cascadeRevokeImpersonationSessions(
      db,
      env,
      revokedAdminSessions.map((r) => r.id),
      now
    );
  }

  const updatedRes = await db
    .select()
    .from(adminUsers)
    .where(eq(adminUsers.id, id))
    .limit(1);

  const updated = updatedRes[0] || existing;

  await recordAdminAudit(db, {
    actor,
    action: 'ADMIN_USER_UPDATED',
    targetType: 'admin_user',
    targetId: id,
    metadata: {
      email: updated.email,
      role: updated.role,
      roleChanged,
      isActive: updated.isActive,
      passwordReset: passwordWasReset,
      sessionsRevoked: shouldRevokeSessions,
    },
  });

  return {
    user: toSafeAdminUser(updated),
    ...(generatedPassword ? { temporaryPassword: generatedPassword } : {}),
    sessionsRevoked: shouldRevokeSessions,
  };
}

/**
 * Issues a short-lived, domain-separated `ORBIT_MONITOR_JWT` impersonation token
 * bound to a tracked `impersonation_sessions` row and parent `admin_sessions` row.
 */
export async function issueImpersonationToken(
  db: AppDb,
  env: Env,
  c: Context<AppContextEnv>,
  targetMerchantId: string,
  input: ImpersonateProjectDTO
) {
  await ensureRuntimeSchema(db);

  const adminSessionId = c.get('adminSessionId');
  const adminUserId = c.get('adminUserId') || 'master_admin';
  const adminEmail = c.get('adminEmail') || 'master-key@orbit.internal';
  const adminRole = ((c.get('adminRole') as AdminRole | undefined) || 'SUPPORT_MONITOR') as AdminRole;
  const authMethod = c.get('adminAuthMethod');

  if (authMethod !== 'jwt' || !adminSessionId) {
    throw new UnauthorizedError(
      'Bearer ORBIT_ADMIN_JWT session is required to enter Monitor Mode (bare X-Admin-Key is not permitted)'
    );
  }

  const now = new Date();
  const [parentSessionRes, merchantRes] = await Promise.all([
    db
      .select()
      .from(adminSessions)
      .where(
        and(
          eq(adminSessions.id, adminSessionId),
          isNull(adminSessions.revokedAt),
          gt(adminSessions.expiresAt, now)
        )
      )
      .limit(1),
    db
      .select()
      .from(merchants)
      .where(and(eq(merchants.id, targetMerchantId), eq(merchants.isActive, true)))
      .limit(1),
  ]);

  const parentSession = parentSessionRes[0];
  if (!parentSession) {
    throw new UnauthorizedError('Parent admin session is revoked or expired');
  }

  const merchant = merchantRes[0];
  if (!merchant) {
    throw new NotFoundError(`Active merchant '${targetMerchantId}' not found`);
  }

  const requestedMode: MonitorAccessMode = input.accessMode ?? 'READ_ONLY';
  if (adminRole === 'SUPPORT_MONITOR') {
    const scopeRows = await db
      .select()
      .from(adminMerchantScopes)
      .where(
        and(
          eq(adminMerchantScopes.adminUserId, adminUserId),
          eq(adminMerchantScopes.merchantId, merchant.id)
        )
      )
      .limit(1);

    const scope = scopeRows[0];
    if (!scope) {
      throw new ForbiddenError('Support Monitor is not assigned to this merchant');
    }
    if (requestedMode === 'SUPPORT' && !scope.canResolvePayments) {
      throw new ForbiddenError(
        'Support Monitor does not have permission to resolve payments for this merchant'
      );
    }
  }

  // Detect whether this is a switch from another active impersonation session under the same parent
  const activePriorRows = await db
    .select({
      id: impersonationSessions.id,
      targetMerchantId: impersonationSessions.targetMerchantId,
    })
    .from(impersonationSessions)
    .where(
      and(
        eq(impersonationSessions.parentAdminSessionId, parentSession.id),
        isNull(impersonationSessions.revokedAt),
        gt(impersonationSessions.expiresAt, now)
      )
    )
    .limit(5);

  const isSwitch = activePriorRows.some((r) => r.targetMerchantId !== merchant.id);

  const meta = extractAdminRequestMeta(c);
  const requestedTtl = input.ttlSeconds ?? 900;
  const maxAbsoluteMs = Math.min(
    now.getTime() + IMPERSONATION_ABSOLUTE_CAP_SECONDS * 1000,
    parentSession.expiresAt.getTime()
  );
  const expiresAtMs = Math.min(now.getTime() + requestedTtl * 1000, maxAbsoluteMs);
  const expiresAt = new Date(expiresAtMs);
  const absoluteExpiresAt = new Date(maxAbsoluteMs);
  const iat = Math.floor(now.getTime() / 1000);
  const exp = Math.floor(expiresAtMs / 1000);
  const absExp = Math.floor(maxAbsoluteMs / 1000);
  const expiresIn = Math.max(0, exp - iat);
  const impersonationSessionId = `imp_${generateSecureToken(16)}`;
  const deviceType: DeviceType = input.deviceType ?? parentSession.deviceType ?? 'ANDROID';

  await db.insert(impersonationSessions).values({
    id: impersonationSessionId,
    parentAdminSessionId: parentSession.id,
    adminUserId,
    targetMerchantId: merchant.id,
    accessMode: requestedMode,
    deviceType,
    ipAddress: meta.ipAddress || null,
    userAgent: meta.userAgent || null,
    expiresAt,
    absoluteExpiresAt,
    revokedAt: null,
    createdAt: now,
  });

  const claims: OrbitMonitorJwtClaims = {
    typ: 'ORBIT_MONITOR_JWT',
    iss: ORBIT_JWT_ISSUER,
    aud: ORBIT_MONITOR_AUDIENCE,
    jti: `jti_${generateSecureToken(12)}`,
    sub: adminUserId,
    adminEmail,
    adminRole,
    merchantId: merchant.id,
    sid: impersonationSessionId,
    parentSid: parentSession.id,
    accessMode: requestedMode,
    deviceType,
    iat,
    nbf: iat,
    exp,
    absExp,
  };

  const secret = await resolveImpersonationJwtSecret(env);
  const [impersonationToken, slug, stuckRows, pushStatus] = await Promise.all([
    signJwt(claims, secret),
    resolveAndPersistMerchantSlug(db, merchant),
    db
      .select({
        manualReviewCount: sql<number>`sum(case when ${paymentIntents.status} = 'MANUAL_REVIEW_REQUIRED' then 1 else 0 end)`,
        waitingCount: sql<number>`sum(case when ${paymentIntents.status} = 'WAITING_FOR_SMS' then 1 else 0 end)`,
      })
      .from(paymentIntents)
      .where(
        and(
          eq(paymentIntents.merchantId, merchant.id),
          inArray(paymentIntents.status, ['MANUAL_REVIEW_REQUIRED', 'WAITING_FOR_SMS'])
        )
      ),
    env.PUSH_HUB ? getMerchantPushHubStatus(env, merchant.id) : Promise.resolve(null),
  ]);

  const manualReviewCount = Number(stuckRows[0]?.manualReviewCount) || 0;
  const waitingCount = Number(stuckRows[0]?.waitingCount) || 0;
  const stuckCount = manualReviewCount + waitingCount;
  const recentHeartbeat = merchant.lastSeenAt
    ? now.getTime() - merchant.lastSeenAt.getTime() < 5 * 60 * 1000
    : false;
  const hasLiveAndroidSocket = pushStatus
    ? (pushStatus.androidSockets ?? pushStatus.activeSockets) > 0
    : false;

  await recordAdminAudit(db, {
    actor: {
      id: adminUserId,
      email: adminEmail,
      sessionId: parentSession.id,
      ipAddress: meta.ipAddress,
    },
    action: isSwitch ? 'MONITOR_SWITCH' : 'MONITOR_START',
    targetType: 'merchant',
    targetId: merchant.id,
    metadata: {
      impersonationSessionId,
      accessMode: requestedMode,
      deviceType,
      expiresAt: expiresAt.toISOString(),
    },
  });

  // Strict monitor merchant DTO — NEVER leak webhookSecret, apiKey, deviceApiKey, or fcmToken
  return {
    impersonationToken,
    impersonationSessionId,
    tokenType: 'Bearer' as const,
    expiresAt: expiresAt.toISOString(),
    absoluteExpiresAt: absoluteExpiresAt.toISOString(),
    expiresIn,
    accessMode: requestedMode,
    adminSessionId: parentSession.id,
    impersonatedByAdminId: adminUserId,
    merchant: {
      id: merchant.id,
      storeName: merchant.storeName,
      slug,
      accountMode: merchant.accountMode,
      verificationMode: merchant.verificationMode,
      isActive: merchant.isActive,
      isOnline: recentHeartbeat || hasLiveAndroidSocket,
      lastSeenAt: merchant.lastSeenAt ? merchant.lastSeenAt.toISOString() : null,
      manualReviewCount,
      waitingCount,
      stuckCount,
    },
  };
}

/**
 * Exits an active Monitor Mode session, revokes the `impersonation_sessions` row,
 * logs `MONITOR_EXIT`, and best-effort closes tagged DO WebSockets with code `4001`.
 */
export async function exitImpersonation(
  db: AppDb,
  env: Env,
  c: Context<AppContextEnv>,
  input: ExitImpersonationDTO
) {
  await ensureRuntimeSchema(db);
  const now = new Date();
  const meta = extractAdminRequestMeta(c);
  const imp = c.get('impersonation');
  const adminSessionId = imp?.parentAdminSessionId || c.get('adminSessionId');
  const adminUserId = imp?.adminUserId || c.get('adminUserId') || 'master_admin';
  const adminEmail = imp?.adminEmail || c.get('adminEmail') || 'master-key@orbit.internal';

  const conditions = [isNull(impersonationSessions.revokedAt)];
  if (imp?.sessionId) {
    conditions.push(eq(impersonationSessions.id, imp.sessionId));
  } else if (input.impersonationSessionId) {
    conditions.push(eq(impersonationSessions.id, input.impersonationSessionId));
    if (adminSessionId) {
      conditions.push(eq(impersonationSessions.parentAdminSessionId, adminSessionId));
    }
  } else if (adminSessionId) {
    conditions.push(eq(impersonationSessions.parentAdminSessionId, adminSessionId));
    if (input.merchantId) {
      conditions.push(eq(impersonationSessions.targetMerchantId, input.merchantId));
    }
  } else {
    throw new UnauthorizedError('Active admin or monitor session required to exit impersonation');
  }

  const revoked = await db
    .update(impersonationSessions)
    .set({ revokedAt: now })
    .where(and(...conditions))
    .returning({
      id: impersonationSessions.id,
      targetMerchantId: impersonationSessions.targetMerchantId,
      parentAdminSessionId: impersonationSessions.parentAdminSessionId,
    });

  if (env.PUSH_HUB && revoked.length > 0) {
    await Promise.allSettled(
      revoked.map((row) =>
        closePushHubSessions(env, row.targetMerchantId, {
          impersonationSessionId: row.id,
          code: 4001,
          reason: 'Exited Monitor Mode',
        })
      )
    );
  }

  await recordAdminAudit(db, {
    actor: {
      id: adminUserId,
      email: adminEmail,
      sessionId: adminSessionId || null,
      ipAddress: meta.ipAddress,
    },
    action: 'MONITOR_EXIT',
    targetType: 'impersonation_session',
    targetId: revoked[0]?.id || imp?.sessionId || input.impersonationSessionId || 'NONE',
    metadata: {
      revokedCount: revoked.length,
      merchantIds: revoked.map((r) => r.targetMerchantId),
    },
  });

  return {
    exited: true,
    revokedCount: revoked.length,
  };
}
