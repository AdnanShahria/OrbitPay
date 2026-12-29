import { Hono } from 'hono';
import type { AppContextEnv } from '../../shared/types';
import { authMerchantMiddleware } from '../../shared/middleware';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors';
import { toSafeMerchantSlug } from '../../shared/slug';
import { loginSchema } from './auth.schema';
import {
  loginUser,
  getCurrentAuthContext,
  revokeSession,
  listMerchantSessions,
} from './auth.service';

const router = new Hono<AppContextEnv>();

/**
 * POST /api/v1/auth/login
 * Authenticates admin-provisioned merchant users (Web Portal & Android Companion App).
 */
router.post('/login', async (c) => {
  const db = c.get('db');
  const body = await c.req.json();
  const input = loginSchema.parse(body);
  const ipAddress =
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim();

  const result = await loginUser(db, c.env, input, ipAddress);
  return c.json({ success: true, data: result });
});

/**
 * GET /api/v1/auth/me
 * Returns current authenticated user, session, and safe merchant profile (Bearer JWT required).
 */
router.get('/me', authMerchantMiddleware, async (c) => {
  const authType = c.get('authType');
  if (authType === 'impersonation') {
    const merchant = c.get('merchant');
    const imp = c.get('impersonation');
    if (!merchant || !imp) {
      throw new UnauthorizedError('Impersonation context missing');
    }
    return c.json({
      success: true,
      data: {
        authType: 'impersonation',
        user: {
          id: imp.adminUserId,
          merchantId: merchant.id,
          email: imp.adminEmail,
          fullName: `Monitor (${imp.adminRole})`,
          role: imp.adminRole,
          isActive: true,
          lastLoginAt: null,
        },
        session: {
          id: imp.sessionId,
          parentAdminSessionId: imp.parentAdminSessionId,
          deviceType: imp.deviceType,
          accessMode: imp.accessMode,
          expiresAt: imp.expiresAt,
          absoluteExpiresAt: imp.absoluteExpiresAt,
        },
        impersonation: {
          sessionId: imp.sessionId,
          parentAdminSessionId: imp.parentAdminSessionId,
          adminUserId: imp.adminUserId,
          adminEmail: imp.adminEmail,
          adminRole: imp.adminRole,
          accessMode: imp.accessMode,
          deviceType: imp.deviceType,
          expiresAt: imp.expiresAt,
          absoluteExpiresAt: imp.absoluteExpiresAt,
        },
        merchant: {
          id: merchant.id,
          storeName: merchant.storeName,
          slug: merchant.slug || toSafeMerchantSlug(merchant.storeName),
          accountMode: merchant.accountMode,
          verificationMode: merchant.verificationMode,
          ignoreStorefrontSync: merchant.ignoreStorefrontSync,
          gracePeriodMinutes: merchant.gracePeriodMinutes,
          lastSeenAt: merchant.lastSeenAt,
          isActive: merchant.isActive,
          createdAt: merchant.createdAt,
          updatedAt: merchant.updatedAt,
        },
      },
    });
  }

  const userId = c.get('userId');
  const sessionId = c.get('sessionId');
  const merchantId = c.get('merchantId');

  if (!userId || !sessionId || !merchantId) {
    throw new UnauthorizedError('Bearer JWT session token is required');
  }

  const db = c.get('db');
  const data = await getCurrentAuthContext(db, userId, sessionId, merchantId);
  return c.json({ success: true, data });
});

/**
 * POST /api/v1/auth/logout
 * Revokes the current JWT session immediately.
 */
router.post('/logout', authMerchantMiddleware, async (c) => {
  if (c.get('authType') === 'impersonation') {
    throw new ForbiddenError(
      'Cannot call merchant logout in Monitor Mode; use POST /api/v1/admin/auth/exit-impersonation',
      'MONITOR_ROUTE_FORBIDDEN'
    );
  }
  const sessionId = c.get('sessionId');
  const merchantId = c.get('merchantId');
  if (!sessionId) {
    throw new UnauthorizedError('Bearer JWT session token is required');
  }

  const db = c.get('db');
  await revokeSession(db, sessionId, {
    merchantId,
    deviceKey: c.req.header('x-device-key')?.trim(),
    pepper: c.env.ENCRYPTION_PEPPER || '',
  });
  return c.json({ success: true, message: 'Session revoked successfully' });
});

/**
 * GET /api/v1/auth/sessions
 * Lists recent sessions for the authenticated merchant.
 */
router.get('/sessions', authMerchantMiddleware, async (c) => {
  const db = c.get('db');
  const merchantId = c.get('merchantId')!;
  const sessions = await listMerchantSessions(db, merchantId);
  return c.json({ success: true, data: sessions });
});

export default router;
