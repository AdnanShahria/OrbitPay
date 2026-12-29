import { Hono } from 'hono';
import type { AppDb } from '../../db/client';
import type { AppContextEnv } from '../../shared/types';
import {
  authenticateAdminJwt,
  authenticateMonitorJwt,
  authMasterAdminMiddleware,
  peekJwtTyp,
  requireAdminWriteMiddleware,
  requireSuperAdminMiddleware,
  resolveEncryptionSecret,
  resolveMasterAdminKey,
  safeWaitUntil,
} from '../../shared/middleware';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../../shared/errors';
import { emitMerchantRealtimeEvent } from '../realtime/realtime.service';
import { createWalletSchema, updateWalletSchema } from '../wallets/wallets.schema';
import {
  createWallet,
  updateWallet,
  deleteWallet,
  dispatchWalletSyncWebhook,
} from '../wallets/wallets.service';
import { createPaymentLinkSchema } from '../payment-links/payment-links.schema';
import { createPaymentLink } from '../payment-links/payment-links.service';
import { resolvePaymentSchema } from '../payments/payments.schema';
import { resolvePaymentIntent, resolvePublicOrigin } from '../payments/payments.service';
import { checkCoreTablesHealth, ensureRuntimeSchema } from '../../db/bootstrap';
import {
  verifyAdminKeySchema,
  adminLoginSchema,
  impersonateProjectSchema,
  exitImpersonationSchema,
  adminQueueQuerySchema,
  bootstrapAdminSchema,
  createAdminUserSchema,
  updateAdminUserSchema,
  updateAdminScopesSchema,
  logoutAllAdminSchema,
  createProjectSchema,
  updateProjectSchema,
  createProjectUserSchema,
  resetUserPasswordSchema,
} from './admin.schema';
import {
  bootstrapFirstAdmin,
  createAdminUser,
  exitImpersonation,
  extractAdminActor,
  extractAdminRequestMeta,
  getAdminAuthContext,
  issueImpersonationToken,
  listAdminSecurityState,
  loginAdminWithMasterKey,
  loginAdminWithPassword,
  logoutAdminSession,
  logoutAllAdminSessions,
  recordAdminAudit,
  replaceAdminUserScopes,
  revokeImpersonationSession,
  revokeSpecificAdminSession,
  updateAdminUser,
} from './admin-auth.service';
import {
  adminUpdateSubProjectSchema,
  createSubProjectSchema,
  rotateProjectKeysSchema,
} from '../projects/projects.schema';
import {
  createMerchantProject,
  deleteMerchantProject,
  listMerchantProjects,
  resolveAuthorizedProject,
  rotateMerchantProjectKeys,
  updateMerchantProject,
} from '../projects/projects.service';
import {
  getAdminOverview,
  getAdminProjects,
  getAdminProjectCredentials,
  createAdminProject,
  updateAdminProject,
  inspectAdminProject,
  deleteAdminProject,
  getAdminWebhooks,
  getAdminQueue,
  getProjectUsersAndSessions,
  createProjectUser,
  resetProjectUserPassword,
  revokeAdminSession,
} from './admin.service';
import { rotateKeysSchema } from '../merchants/merchants.schema';
import { rotateKeys } from '../merchants/merchants.service';
import { processWebhookRetries } from '../webhooks/webhook.dispatcher';
import {
  getPlatformSettings,
  updatePlatformSettings,
  updatePlatformSettingsSchema,
} from './platform-settings.service';
import { adminMerchantScopes, merchants } from '../../db/schema';
import { and, eq } from 'drizzle-orm';

const router = new Hono<AppContextEnv>();
const requireAdminAuth = authMasterAdminMiddleware;
const requireAdminWrite = requireAdminWriteMiddleware;

async function ensureAdminMerchantScope(
  db: AppDb,
  adminUserId: string | undefined,
  adminRole: string | undefined,
  merchantId: string,
  requireResolve = false
): Promise<void> {
  if (adminRole !== 'SUPPORT_MONITOR') return;
  if (!adminUserId) {
    throw new ForbiddenError('Support Monitor scope check failed');
  }
  const rows = await db
    .select({ canResolvePayments: adminMerchantScopes.canResolvePayments })
    .from(adminMerchantScopes)
    .where(
      and(
        eq(adminMerchantScopes.adminUserId, adminUserId),
        eq(adminMerchantScopes.merchantId, merchantId)
      )
    )
    .limit(1);
  if (!rows[0]) {
    throw new ForbiddenError('Support Monitor is not assigned to this merchant');
  }
  if (requireResolve && !rows[0].canResolvePayments) {
    throw new ForbiddenError(
      'Support Monitor does not have payment resolution permission for this merchant'
    );
  }
}

/**
 * POST /api/v1/admin/auth/login
 * Authenticates a Hub Admin via email + password OR Master Admin Key, issuing a signed Admin JWT.
 */
router.post('/auth/login', async (c) => {
  const db = c.get('db');
  const body = await c.req.json().catch(() => ({}));
  const input = adminLoginSchema.parse(body);
  const meta = extractAdminRequestMeta(c);
  const deviceInfo = { deviceType: input.deviceType, deviceName: input.deviceName };

  const result = input.adminKey
    ? await loginAdminWithMasterKey(db, c.env, input.adminKey, meta, deviceInfo)
    : await loginAdminWithPassword(db, c.env, input.email!, input.password!, meta, deviceInfo);

  return c.json({
    success: true,
    data: result,
  });
});

/**
 * POST /api/v1/admin/auth/exit-impersonation
 * Revokes an active Monitor Mode session and closes tagged push sockets.
 * Accepts EITHER `ORBIT_ADMIN_JWT` OR `ORBIT_MONITOR_JWT`.
 */
router.post('/auth/exit-impersonation', async (c) => {
  const db = c.get('db');
  const authHeader = c.req.header('authorization');
  const bearerToken =
    authHeader && authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.substring(7).trim()
      : undefined;

  if (!bearerToken || bearerToken.split('.').length !== 3) {
    throw new UnauthorizedError('Bearer Admin or Monitor JWT is required to exit impersonation');
  }

  const typ = peekJwtTyp(bearerToken);
  if (typ === 'ORBIT_MONITOR_JWT') {
    await authenticateMonitorJwt(c, db, bearerToken, undefined, { skipRouteGuard: true });
  } else if (typ === 'ORBIT_ADMIN_JWT') {
    await authenticateAdminJwt(c, db, bearerToken);
  } else {
    throw new UnauthorizedError('Unsupported token type for exit-impersonation');
  }

  const body = await c.req.json().catch(() => ({}));
  const input = exitImpersonationSchema.parse(body);
  const data = await exitImpersonation(db, c.env, c, input);
  return c.json({ success: true, data });
});

/**
 * POST /api/v1/admin/auth/verify
 * Backward-compatible Admin verification: accepts Bearer Admin JWT or `{ adminKey }`.
 */
router.post('/auth/verify', async (c) => {
  const db = c.get('db');
  const authHeader = c.req.header('authorization');
  const bearerToken =
    authHeader && authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.substring(7).trim()
      : undefined;

  if (bearerToken && bearerToken.split('.').length === 3) {
    await authenticateAdminJwt(c, db, bearerToken);
    const context = await getAdminAuthContext(db, c);
    return c.json({
      success: true,
      data: {
        role: 'MASTER_ADMIN',
        authenticatedAt: new Date().toISOString(),
        expiresIn: 86400,
        ...context,
      },
    });
  }

  const body = await c.req.json().catch(() => ({}));
  const input = verifyAdminKeySchema.parse(body);
  const result = await loginAdminWithMasterKey(
    db,
    c.env,
    input.adminKey,
    extractAdminRequestMeta(c)
  );

  return c.json({
    success: true,
    data: {
      role: 'MASTER_ADMIN',
      authenticatedAt: new Date().toISOString(),
      expiresIn: 86400,
      ...result,
    },
  });
});

/**
 * GET /api/v1/admin/auth/me
 * Returns the authenticated admin identity, current session, and bootstrap status.
 */
router.get('/auth/me', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const data = await getAdminAuthContext(db, c);
  return c.json({ success: true, data });
});

/**
 * POST /api/v1/admin/auth/bootstrap
 * Bootstraps the first SUPER_ADMIN account when no admin_users exist yet.
 */
router.post('/auth/bootstrap', requireAdminAuth, requireSuperAdminMiddleware, async (c) => {
  const db = c.get('db');
  const body = await c.req.json().catch(() => ({}));
  const input = bootstrapAdminSchema.parse(body);

  const created = await bootstrapFirstAdmin(db, c.env, input, {
    ...extractAdminRequestMeta(c),
    actor: extractAdminActor(c),
  });

  return c.json({ success: true, data: created }, 201);
});

/**
 * POST /api/v1/admin/auth/logout
 * Revokes the caller's current Admin JWT session.
 */
router.post('/auth/logout', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const result = await logoutAdminSession(
    db,
    c.get('adminSessionId'),
    extractAdminActor(c),
    c.env
  );
  c.header('Clear-Site-Data', '"cache"');
  return c.json({ success: true, data: result });
});

/**
 * POST /api/v1/admin/auth/logout-all
 * Revokes all active Admin sessions across all devices (optionally keeping current).
 */
router.post('/auth/logout-all', requireAdminAuth, requireSuperAdminMiddleware, async (c) => {
  const db = c.get('db');
  const body = await c.req.json().catch(() => ({}));
  const input = logoutAllAdminSchema.parse(body);
  const exceptSessionId = input.includeCurrent ? undefined : c.get('adminSessionId');

  const result = await logoutAllAdminSessions(db, exceptSessionId, extractAdminActor(c), c.env);
  if (input.includeCurrent) {
    c.header('Clear-Site-Data', '"cache"');
  }
  return c.json({ success: true, data: result });
});

/**
 * GET /api/v1/admin/auth/security
 * Lists recent admin sessions, admin accounts, and audit logs.
 */
router.get('/auth/security', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const data = await listAdminSecurityState(db);
  return c.json({ success: true, data });
});

/**
 * DELETE /api/v1/admin/auth/sessions/:sessionId
 * Revokes a specific Admin JWT session immediately.
 */
router.delete('/auth/sessions/:sessionId', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const sessionId = c.req.param('sessionId');
  const result = await revokeSpecificAdminSession(db, sessionId, extractAdminActor(c), c.env);
  return c.json({ success: true, data: result });
});

/**
 * POST /api/v1/admin/auth/users
 * Creates a new Hub Admin account (SUPER_ADMIN only).
 */
router.post('/auth/users', requireAdminAuth, requireSuperAdminMiddleware, async (c) => {
  const db = c.get('db');
  const body = await c.req.json().catch(() => ({}));
  const input = createAdminUserSchema.parse(body);

  const created = await createAdminUser(
    db,
    input,
    extractAdminActor(c),
    c.env.ENCRYPTION_PEPPER
  );
  return c.json({ success: true, data: created }, 201);
});

/**
 * PATCH /api/v1/admin/auth/users/:id
 * Updates an admin account, toggles active state, or resets password (SUPER_ADMIN only).
 */
router.patch('/auth/users/:id', requireAdminAuth, requireSuperAdminMiddleware, async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const input = updateAdminUserSchema.parse(body);

  const updated = await updateAdminUser(
    db,
    id,
    input,
    extractAdminActor(c),
    c.env.ENCRYPTION_PEPPER,
    c.env
  );
  return c.json({ success: true, data: updated });
});

/**
 * PUT /api/v1/admin/auth/users/:id/scopes
 * Replaces a Support Monitor / admin user's merchant scope assignments and revokes
 * any active impersonation sessions that fall outside the new scopes (SUPER_ADMIN only).
 */
router.put('/auth/users/:id/scopes', requireAdminAuth, requireSuperAdminMiddleware, async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const input = updateAdminScopesSchema.parse(body);

  const data = await replaceAdminUserScopes(
    db,
    id,
    input.scopes,
    extractAdminActor(c),
    c.env
  );
  return c.json({ success: true, data });
});

/**
 * DELETE /api/v1/admin/auth/impersonations/:impersonationSessionId
 * Immediately revokes an active Monitor Mode impersonation session (SUPER_ADMIN only).
 */
router.delete(
  '/auth/impersonations/:impersonationSessionId',
  requireAdminAuth,
  requireSuperAdminMiddleware,
  async (c) => {
    const db = c.get('db');
    const impersonationSessionId = c.req.param('impersonationSessionId');
    const data = await revokeImpersonationSession(
      db,
      impersonationSessionId,
      extractAdminActor(c),
      c.env
    );
    return c.json({ success: true, data });
  }
);

/**
 * GET /api/v1/admin/system/health
 * Reports environment bindings, D1 table readiness, and simulator status.
 */
router.get('/system/health', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const tables = await checkCoreTablesHealth(db);

  return c.json({
    success: true,
    data: {
      environment: c.env.ENVIRONMENT || 'production',
      simulatorEnabled: c.env.ENVIRONMENT !== 'production',
      d1Connected: true,
      r2Configured: Boolean(c.env.R2_BUCKET),
      pushHubConfigured: Boolean(c.env.PUSH_HUB),
      fcmConfigured: Boolean(c.env.FCM_SERVICE_ACCOUNT_JSON),
      masterKeyConfigured: Boolean(resolveMasterAdminKey(c.env)),
      tables,
    },
  });
});

/**
 * POST /api/v1/admin/system/ensure-schema
 * POST /api/v1/admin/repair-schema
 * Idempotently runs runtime D1 schema bootstrap and returns updated table health.
 */
async function handleRepairSchema(db: AppDb) {
  await ensureRuntimeSchema(db, { force: true });
  const tables = await checkCoreTablesHealth(db);
  return {
    success: true,
    data: {
      ensured: true,
      tables,
    },
  };
}

router.post('/system/ensure-schema', requireAdminAuth, requireAdminWrite, async (c) => {
  return c.json(await handleRepairSchema(c.get('db')));
});

router.post('/repair-schema', requireAdminAuth, requireAdminWrite, async (c) => {
  return c.json(await handleRepairSchema(c.get('db')));
});

/**
 * GET /api/v1/admin/settings
 * Returns platform-wide public branding, WhatsApp CTA, and orbitsaas.cloud marketing settings.
 */
router.get('/settings', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const settings = await getPlatformSettings(db);
  return c.json({ success: true, data: settings });
});

/**
 * PATCH /api/v1/admin/settings
 * Updates platform-wide WhatsApp CTA number and orbitsaas.cloud marketing settings.
 */
router.patch('/settings', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const body = await c.req.json().catch(() => ({}));
  const input = updatePlatformSettingsSchema.parse(body);
  const updated = await updatePlatformSettings(db, input, extractAdminActor(c));
  return c.json({ success: true, data: updated });
});

/**
 * GET /api/v1/admin/overview
 * Cross-project telemetry and global health metrics.
 */
router.get('/overview', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const stats = await getAdminOverview(db);
  return c.json({ success: true, data: stats });
});

/**
 * GET /api/v1/admin/projects
 * List all connected client projects / storefronts.
 */
router.get('/projects', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const projects = await getAdminProjects(db, c.env, {
    adminUserId: c.get('adminUserId'),
    adminRole: c.get('adminRole'),
  });
  return c.json({ success: true, data: projects });
});

/**
 * POST /api/v1/admin/projects/:id/impersonate
 * Mints a short-lived domain-separated `ORBIT_MONITOR_JWT` bound to `impersonation_sessions`.
 */
router.post('/projects/:id/impersonate', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const merchantId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const input = impersonateProjectSchema.parse(body);
  const data = await issueImpersonationToken(db, c.env, c, merchantId, input);
  return c.json({ success: true, data });
});

/**
 * POST /api/v1/admin/projects
 * Onboards a new client merchant store.
 */
router.post('/projects', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const body = await c.req.json();
  const input = createProjectSchema.parse(body);

  const result = await createAdminProject(
    db,
    input,
    c.env.ENCRYPTION_PEPPER || '',
    resolvePublicOrigin(c.req.url, c.env.PRODUCTION_DOMAIN),
    resolveEncryptionSecret(c.env)
  );
  return c.json({ success: true, data: result }, 201);
});

/**
 * PATCH /api/v1/admin/projects/:id
 * Updates project configuration or toggles active state.
 */
router.patch('/projects/:id', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json();
  const input = updateProjectSchema.parse(body);

  const updated = await updateAdminProject(db, id, input, c.env);
  return c.json({ success: true, data: updated });
});

/**
 * GET /api/v1/admin/projects/:id/inspect
 * Returns deep inspection telemetry (wallets, transactions, orders, queue) for a storefront.
 */
router.get('/projects/:id/inspect', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  await ensureAdminMerchantScope(db, c.get('adminUserId'), c.get('adminRole'), id);
  const data = await inspectAdminProject(db, id, c.env, {
    adminRole: c.get('adminRole'),
  });
  return c.json({ success: true, data });
});

/**
 * GET /api/v1/admin/projects/:id/credentials
 * Returns Admin-only merchant credentials (including viewable API key when encrypted copy exists)
 * and all sub-project IDs, API keys, publishable keys, and webhook secrets.
 */
router.get('/projects/:id/credentials', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const data = await getAdminProjectCredentials(db, id, resolveEncryptionSecret(c.env));
  return c.json({ success: true, data });
});

/**
 * POST /api/v1/admin/projects/:id/rotate-keys
 * Rotates a merchant's API key, webhook secret, and/or device key from Hub Admin.
 */
router.post('/projects/:id/rotate-keys', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const merchantId = c.req.param('id');
  await requireProjectMerchant(db, merchantId);
  const body = await c.req.json().catch(() => ({}));
  const input = rotateKeysSchema.parse(body);
  const result = await rotateKeys(
    db,
    merchantId,
    input.target,
    c.env.ENCRYPTION_PEPPER || '',
    resolveEncryptionSecret(c.env)
  );

  await recordAdminAudit(db, {
    actor: extractAdminActor(c),
    action: 'PROJECT_KEYS_ROTATED',
    targetType: 'merchant',
    targetId: merchantId,
    metadata: { target: input.target },
  });

  return c.json({ success: true, data: result });
});

/**
 * DELETE /api/v1/admin/projects/:id
 * Safely deletes a storefront and all dependent merchant-scoped records (SUPER_ADMIN only).
 */
router.delete('/projects/:id', requireAdminAuth, requireSuperAdminMiddleware, async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const deleted = await deleteAdminProject(db, id, extractAdminActor(c));
  return c.json({ success: true, data: deleted });
});

/**
 * GET /api/v1/admin/webhooks
 * Audit log of all outgoing webhooks across all projects.
 */
router.get('/webhooks', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const webhooks = await getAdminWebhooks(db);
  return c.json({ success: true, data: webhooks });
});

/**
 * POST /api/v1/admin/webhooks/retry
 * Dispatches pending webhooks with exponential backoff.
 */
router.post('/webhooks/retry', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const result = await processWebhookRetries(db, c.env);
  return c.json({ success: true, data: result });
});

/**
 * GET /api/v1/admin/queue
 * Cross-project pending & manual-review verification queue with escalationSummary.
 */
router.get('/queue', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const query = adminQueueQuerySchema.parse(c.req.query());
  const queue = await getAdminQueue(db, {
    status: query.status,
    merchantId: query.merchantId,
    viewer: {
      adminUserId: c.get('adminUserId'),
      adminRole: c.get('adminRole'),
    },
  });
  return c.json({ success: true, data: queue });
});

/**
 * POST /api/v1/admin/seed-demo
 * Seeds realistic connected projects for immediate multi-tenant demonstration.
 */
router.post('/seed-demo', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const demoProjects = [
    {
      id: 'mer_live_orbit_luxe_01',
      storeName: 'Orbit Luxe BD',
      webhookUrl: 'https://luxe.orbitsaas.cloud/payment/v1',
      gracePeriodMinutes: 1440,
    },
    {
      id: 'mer_live_newznbd_02',
      storeName: 'NewznBD Electronics',
      webhookUrl: 'https://newznbd.shop/payment/v1',
      gracePeriodMinutes: 45,
    },
    {
      id: 'mer_live_ecom_03',
      storeName: 'OrbitSaaS Cloud Store',
      webhookUrl: 'https://ecom.orbitsaas.cloud/payment/v1',
      gracePeriodMinutes: 1440,
    },
    {
      id: 'mer_live_nuzain_04',
      storeName: 'Nuzain',
      webhookUrl: 'https://nuzainbd.orbitsaas.cloud/payment/v1',
      gracePeriodMinutes: 1440,
    },
  ];

  const seeded = [];
  for (const p of demoProjects) {
    const existing = await db.select().from(merchants).where(eq(merchants.id, p.id)).limit(1);
    if (!existing[0]) {
      const created = await createAdminProject(
        db,
        createProjectSchema.parse(p),
        c.env.ENCRYPTION_PEPPER || '',
        undefined,
        resolveEncryptionSecret(c.env)
      );
      seeded.push(created);
    }
  }

  return c.json({ success: true, message: `Seeded ${seeded.length} demo projects`, seeded });
});

/**
 * GET /api/v1/admin/projects/:id/users
 * Lists provisioned users and recent JWT sessions for a project.
 */
router.get('/projects/:id/users', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const projectId = c.req.param('id');
  const result = await getProjectUsersAndSessions(db, projectId);
  return c.json({ success: true, data: result });
});

/**
 * POST /api/v1/admin/projects/:id/users
 * Provisions a new user account for a client project.
 */
router.post('/projects/:id/users', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const projectId = c.req.param('id');
  const body = await c.req.json();
  const input = createProjectUserSchema.parse(body);

  const created = await createProjectUser(db, projectId, input, c.env.ENCRYPTION_PEPPER);
  return c.json({ success: true, data: created }, 201);
});

/**
 * POST /api/v1/admin/users/:userId/reset-password
 * Resets a user's password and revokes their active sessions.
 */
router.post('/users/:userId/reset-password', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const userId = c.req.param('userId');
  const body = await c.req.json().catch(() => ({}));
  const input = resetUserPasswordSchema.parse(body);

  const result = await resetProjectUserPassword(db, userId, input.password, c.env.ENCRYPTION_PEPPER);
  return c.json({ success: true, data: result });
});

/**
 * DELETE /api/v1/admin/sessions/:sessionId
 * Immediately revokes an active JWT auth session.
 */
router.delete('/sessions/:sessionId', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const sessionId = c.req.param('sessionId');
  const result = await revokeAdminSession(db, sessionId);
  return c.json({ success: true, data: result });
});

async function requireProjectMerchant(db: AppDb, projectId: string) {
  const rows = await db.select().from(merchants).where(eq(merchants.id, projectId)).limit(1);
  if (!rows[0]) {
    throw new NotFoundError(`Project '${projectId}' not found`);
  }
  return rows[0];
}

/**
 * POST /api/v1/admin/projects/:id/wallets
 * Registers a new MFS wallet for a merchant project directly from Hub Admin.
 */
router.post('/projects/:id/wallets', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const projectId = c.req.param('id');
  const merchant = await requireProjectMerchant(db, projectId);
  const body = await c.req.json();
  const input = createWalletSchema.parse(body);

  const created = await createWallet(db, merchant.id, input);
  safeWaitUntil(c, dispatchWalletSyncWebhook(db, merchant, 'wallet.synced', c.env));
  emitMerchantRealtimeEvent(
    c.env,
    'WALLET_SYNCED',
    { merchantId: merchant.id, action: 'created' },
    merchant.id,
    c
  );
  return c.json({ success: true, data: created }, 201);
});

/**
 * PATCH /api/v1/admin/projects/:id/wallets/:walletId
 * Updates a merchant wallet number or status directly from Hub Admin.
 */
router.patch('/projects/:id/wallets/:walletId', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const projectId = c.req.param('id');
  const walletId = c.req.param('walletId');
  const merchant = await requireProjectMerchant(db, projectId);
  const body = await c.req.json();
  const input = updateWalletSchema.parse(body);

  const updated = await updateWallet(db, merchant.id, walletId, input);
  safeWaitUntil(c, dispatchWalletSyncWebhook(db, merchant, 'wallet.synced', c.env));
  emitMerchantRealtimeEvent(
    c.env,
    'WALLET_SYNCED',
    { merchantId: merchant.id, action: 'updated' },
    merchant.id,
    c
  );
  return c.json({ success: true, data: updated });
});

/**
 * DELETE /api/v1/admin/projects/:id/wallets/:walletId
 * Deletes a wallet belonging to the specified merchant project.
 */
router.delete('/projects/:id/wallets/:walletId', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const projectId = c.req.param('id');
  const walletId = c.req.param('walletId');
  const merchant = await requireProjectMerchant(db, projectId);

  await deleteWallet(db, merchant.id, walletId);
  safeWaitUntil(c, dispatchWalletSyncWebhook(db, merchant, 'wallet.synced', c.env));
  emitMerchantRealtimeEvent(
    c.env,
    'WALLET_SYNCED',
    { merchantId: merchant.id, action: 'deleted' },
    merchant.id,
    c
  );
  return c.json({ success: true, message: 'Wallet removed successfully' });
});

/**
 * POST /api/v1/admin/projects/:id/payment-links
 * Creates a hosted Payment Link for a merchant project directly from Hub Admin.
 */
router.post('/projects/:id/payment-links', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const projectId = c.req.param('id');
  const merchant = await requireProjectMerchant(db, projectId);
  const body = await c.req.json();
  const input = createPaymentLinkSchema.parse(body);
  const origin = resolvePublicOrigin(c.req.url, c.env.PRODUCTION_DOMAIN);
  const subProject = input.projectId
    ? await resolveAuthorizedProject(db, merchant.id, { requestedProjectId: input.projectId })
    : null;

  const created = await createPaymentLink(db, merchant, input, origin, subProject);
  emitMerchantRealtimeEvent(
    c.env,
    'PAYMENT_LINK_UPDATED',
    { merchantId: merchant.id, projectId: subProject?.id ?? null, action: 'created' },
    merchant.id,
    c
  );
  return c.json({ success: true, data: created }, 201);
});

/**
 * GET /api/v1/admin/projects/:id/sub-projects
 * Lists all sub-projects provisioned under a merchant account.
 */
router.get('/projects/:id/sub-projects', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const merchantId = c.req.param('id');
  await requireProjectMerchant(db, merchantId);
  const items = await listMerchantProjects(db, merchantId);
  return c.json({ success: true, data: items });
});

/**
 * POST /api/v1/admin/projects/:id/sub-projects
 * Provisions a new sub-project under a merchant with Common or Specific SIM wallet assignment.
 */
router.post('/projects/:id/sub-projects', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const merchantId = c.req.param('id');
  await requireProjectMerchant(db, merchantId);
  const body = await c.req.json();
  const input = createSubProjectSchema.parse(body);
  const created = await createMerchantProject(
    db,
    merchantId,
    input,
    c.env,
    resolveEncryptionSecret(c.env)
  );

  await recordAdminAudit(db, {
    actor: extractAdminActor(c),
    action: 'SUB_PROJECT_CREATED',
    targetType: 'merchant_project',
    targetId: created.project.id,
    metadata: {
      merchantId,
      name: created.project.name,
      walletSelectionMode: created.project.walletSelectionMode,
    },
  });

  emitMerchantRealtimeEvent(
    c.env,
    'WALLET_SYNCED',
    { merchantId, projectId: created.project.id, action: 'project_created' },
    merchantId,
    c
  );
  return c.json({ success: true, data: created }, 201);
});

/**
 * PATCH /api/v1/admin/projects/:id/sub-projects/:subProjectId
 * Updates a sub-project's settings, active status, or assigned SIM wallets.
 */
router.patch('/projects/:id/sub-projects/:subProjectId', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const merchantId = c.req.param('id');
  const subProjectId = c.req.param('subProjectId');
  await requireProjectMerchant(db, merchantId);
  const body = await c.req.json();
  const input = adminUpdateSubProjectSchema.parse(body);
  const updated = await updateMerchantProject(db, merchantId, subProjectId, input, c.env);

  await recordAdminAudit(db, {
    actor: extractAdminActor(c),
    action: 'SUB_PROJECT_UPDATED',
    targetType: 'merchant_project',
    targetId: subProjectId,
    metadata: {
      merchantId,
      walletSelectionMode: updated.walletSelectionMode,
      isActive: updated.isActive,
    },
  });

  return c.json({ success: true, data: updated });
});

/**
 * POST /api/v1/admin/projects/:id/sub-projects/:subProjectId/rotate-keys
 * Rotates a sub-project's API key and/or webhook secret.
 */
router.post('/projects/:id/sub-projects/:subProjectId/rotate-keys', requireAdminAuth, requireAdminWrite, async (c) => {
  const db = c.get('db');
  const merchantId = c.req.param('id');
  const subProjectId = c.req.param('subProjectId');
  await requireProjectMerchant(db, merchantId);
  const body = await c.req.json().catch(() => ({}));
  const input = rotateProjectKeysSchema.parse(body);
  const result = await rotateMerchantProjectKeys(
    db,
    merchantId,
    subProjectId,
    input.target,
    resolveEncryptionSecret(c.env)
  );

  await recordAdminAudit(db, {
    actor: extractAdminActor(c),
    action: 'SUB_PROJECT_KEYS_ROTATED',
    targetType: 'merchant_project',
    targetId: subProjectId,
    metadata: { merchantId, target: input.target },
  });

  return c.json({ success: true, data: result });
});

/**
 * DELETE /api/v1/admin/projects/:id/sub-projects/:subProjectId
 * Removes a sub-project under a merchant (SUPER_ADMIN only).
 */
router.delete(
  '/projects/:id/sub-projects/:subProjectId',
  requireAdminAuth,
  requireSuperAdminMiddleware,
  async (c) => {
    const db = c.get('db');
    const merchantId = c.req.param('id');
    const subProjectId = c.req.param('subProjectId');
    await requireProjectMerchant(db, merchantId);
    const deleted = await deleteMerchantProject(db, merchantId, subProjectId);

    await recordAdminAudit(db, {
      actor: extractAdminActor(c),
      action: 'SUB_PROJECT_DELETED',
      targetType: 'merchant_project',
      targetId: subProjectId,
      metadata: { merchantId, name: deleted.name },
    });

    return c.json({ success: true, data: deleted });
  }
);

/**
 * POST /api/v1/admin/projects/:id/payments/:paymentIntentId/resolve
 * Manually approves or rejects a pending payment intent for the specified merchant project.
 */
router.post('/projects/:id/payments/:paymentIntentId/resolve', requireAdminAuth, async (c) => {
  const db = c.get('db');
  const projectId = c.req.param('id');
  const paymentIntentId = c.req.param('paymentIntentId');
  await ensureAdminMerchantScope(db, c.get('adminUserId'), c.get('adminRole'), projectId, true);
  const merchant = await requireProjectMerchant(db, projectId);
  const body = await c.req.json();
  const input = resolvePaymentSchema.parse(body);
  const actor = extractAdminActor(c);
  const actorRole = c.get('adminRole') || 'SUPER_ADMIN';

  // Always ignore client-supplied resolvedBy; derive strictly from verified server actor context
  const result = await resolvePaymentIntent(
    db,
    c.env,
    merchant,
    paymentIntentId,
    {
      ...input,
      resolutionSource: 'ORBIT_DASHBOARD',
      resolvedBy: {
        id: actor.id ?? undefined,
        email: actor.email ?? undefined,
        role: actorRole,
      },
    },
    {
      ctx: c,
      actorMeta: {
        sessionId: actor.sessionId ?? null,
        ipAddress: actor.ipAddress ?? null,
      },
    }
  );

  await recordAdminAudit(db, {
    actor,
    action: 'PAYMENT_MANUAL_RESOLVE',
    targetType: 'payment_intent',
    targetId: paymentIntentId,
    metadata: {
      merchantId: merchant.id,
      decision: input.decision,
      reason: input.reason ?? null,
      trxId: input.trxId ?? null,
      actorRole,
    },
  });

  return c.json({ success: true, data: result });
});

export default router;
