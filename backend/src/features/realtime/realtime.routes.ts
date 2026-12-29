import { Hono, type MiddlewareHandler } from 'hono';
import { streamSSE } from 'hono/streaming';
import { and, eq, gt } from 'drizzle-orm';
import type { AppContextEnv } from '../../shared/types';
import { generateSecureToken } from '../../shared/crypto';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors';
import { ensureRuntimeSchema } from '../../db/bootstrap';
import {
  authenticateAdminJwt,
  authenticateMonitorJwt,
  authMasterAdminMiddleware,
  authMerchantOrDeviceMiddleware,
  authenticateJwtSession,
  peekJwtTyp,
  requireAdminWriteMiddleware,
} from '../../shared/middleware';
import {
  ADMIN_PUSH_HUB_ROOM_ID,
  emitMerchantRealtimeEvent,
  realtimeHub,
  type RealtimeEvent,
} from './realtime.service';
import { ingestDeviceSmsBatch } from '../device/device.service';
import { merchants, routerKvStore } from '../../db/schema';

const router = new Hono<AppContextEnv>();
const REALTIME_TICKET_TTL_SECONDS = 30;
const REALTIME_TICKET_PREFIX = 'rt_ticket:';

interface RealtimeTicketPayload {
  merchantId?: string;
  adminUserId?: string;
  adminEmail?: string;
  adminRole?: string;
  sessionId?: string;
  authType?: AppContextEnv['Variables']['authType'];
  isAdminStream: boolean;
  impersonation?: {
    sessionId: string;
    parentAdminSessionId: string;
    adminUserId: string;
    adminEmail: string;
    adminRole: 'SUPER_ADMIN' | 'ADMIN_OPERATOR' | 'SUPPORT_MONITOR';
    targetMerchantId: string;
    accessMode: 'READ_ONLY' | 'SUPPORT';
    deviceType: 'WEB' | 'ANDROID';
    expiresAt: string;
    absoluteExpiresAt: string;
  };
  expiresAtMs: number;
}

async function storeRealtimeTicket(
  c: Parameters<MiddlewareHandler<AppContextEnv>>[0],
  ticket: string,
  payload: RealtimeTicketPayload
): Promise<void> {
  const key = `${REALTIME_TICKET_PREFIX}${ticket}`;
  const serialized = JSON.stringify(payload);
  if (c.env.KV) {
    await c.env.KV.put(key, serialized, { expirationTtl: REALTIME_TICKET_TTL_SECONDS });
    return;
  }
  const db = c.get('db');
  await ensureRuntimeSchema(db);
  await db.insert(routerKvStore).values({
    key,
    valueJson: serialized,
    expiresAt: new Date(payload.expiresAtMs),
    updatedAt: new Date(),
  });
}

async function consumeRealtimeTicket(
  c: Parameters<MiddlewareHandler<AppContextEnv>>[0],
  ticket: string
): Promise<RealtimeTicketPayload | null> {
  const key = `${REALTIME_TICKET_PREFIX}${ticket}`;
  if (c.env.KV) {
    const raw = await c.env.KV.get(key);
    if (!raw) return null;
    await c.env.KV.delete(key);
    try {
      const parsed = JSON.parse(raw) as RealtimeTicketPayload;
      if (!parsed || typeof parsed.expiresAtMs !== 'number' || Date.now() >= parsed.expiresAtMs) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  const db = c.get('db');
  await ensureRuntimeSchema(db);
  const now = new Date();
  const deleted = await db
    .delete(routerKvStore)
    .where(and(eq(routerKvStore.key, key), gt(routerKvStore.expiresAt, now)))
    .returning({ valueJson: routerKvStore.valueJson });

  const raw = deleted[0]?.valueJson;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as RealtimeTicketPayload;
    if (!parsed || typeof parsed.expiresAtMs !== 'number' || Date.now() >= parsed.expiresAtMs) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Authenticates SSE / WS connections via:
 * 1. `?ticket=<rt_opaque>` (30s single-use ticket issued by POST /api/v1/realtime/ticket)
 * 2. `Authorization: Bearer <admin_jwt | monitor_jwt | merchant_jwt>`
 * 3. Legacy `?adminToken=` / `?token=` (strictly REJECTED for `ORBIT_MONITOR_JWT`)
 */
const authStreamMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const db = c.get('db');

  // 1. Preferred single-use ticket query parameter
  const ticket = c.req.query('ticket')?.trim();
  if (ticket) {
    const payload = await consumeRealtimeTicket(c, ticket);
    if (!payload) {
      throw new UnauthorizedError('Invalid, expired, or already-used realtime ticket');
    }
    if (payload.isAdminStream && payload.adminUserId) {
      c.set('adminUserId', payload.adminUserId);
      c.set('adminEmail', payload.adminEmail);
      c.set('adminRole', payload.adminRole);
      c.set('adminSessionId', payload.sessionId);
      c.set('adminAuthMethod', 'jwt');
    } else if (payload.merchantId) {
      c.set('merchantId', payload.merchantId);
      c.set('sessionId', payload.sessionId);
      c.set('authType', payload.authType);
      if (payload.impersonation) {
        c.set('impersonation', {
          ...payload.impersonation,
          expiresAt: new Date(payload.impersonation.expiresAt),
          absoluteExpiresAt: new Date(payload.impersonation.absoluteExpiresAt),
        });
      }
    } else {
      throw new UnauthorizedError('Invalid realtime ticket scope');
    }
    await next();
    return;
  }

  // 2. Authorization: Bearer header
  const authHeader = c.req.header('authorization');
  const bearerToken =
    authHeader && authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.substring(7).trim()
      : undefined;

  if (bearerToken && bearerToken.split('.').length === 3) {
    const typ = peekJwtTyp(bearerToken);
    if (typ === 'ORBIT_ADMIN_JWT') {
      await authenticateAdminJwt(c, db, bearerToken);
      await next();
      return;
    }
    if (typ === 'ORBIT_MONITOR_JWT') {
      await authenticateMonitorJwt(c, db, bearerToken, c.req.header('x-merchant-id')?.trim());
      await next();
      return;
    }
    await authenticateJwtSession(c, db, bearerToken, c.req.header('x-merchant-id')?.trim());
    await next();
    return;
  }

  // 3. Legacy query token fallback (forbidden for ORBIT_MONITOR_JWT)
  const adminToken = c.req.query('adminToken')?.trim();
  if (adminToken && adminToken.split('.').length === 3) {
    if (peekJwtTyp(adminToken) === 'ORBIT_MONITOR_JWT') {
      throw new UnauthorizedError('Monitor JWTs cannot be passed via query parameter; use POST /api/v1/realtime/ticket');
    }
    await authenticateAdminJwt(c, db, adminToken);
    await next();
    return;
  }

  const queryToken = c.req.query('token')?.trim();
  if (queryToken && queryToken.split('.').length === 3 && !authHeader) {
    if (peekJwtTyp(queryToken) === 'ORBIT_MONITOR_JWT') {
      throw new UnauthorizedError('Monitor JWTs cannot be passed via query parameter; use POST /api/v1/realtime/ticket');
    }
    await authenticateJwtSession(c, db, queryToken, c.req.header('x-merchant-id')?.trim());
    await next();
    return;
  }

  return authMerchantOrDeviceMiddleware(c, next);
};

/**
 * POST /api/v1/realtime/ticket
 * Issues a 30-second single-use opaque ticket for SSE / WebSocket connections.
 */
router.post('/ticket', authStreamMiddleware, async (c) => {
  const authType = c.get('authType');
  const imp = c.get('impersonation');
  const isAdminStream = authType !== 'impersonation' && Boolean(c.get('adminUserId'));
  const merchantId = c.get('merchantId');

  if (!isAdminStream && !merchantId) {
    throw new UnauthorizedError('Authenticated merchant, monitor, or admin context required');
  }

  const ticket = `rt_${generateSecureToken(24)}`;
  const expiresAtMs = Date.now() + REALTIME_TICKET_TTL_SECONDS * 1000;

  const payload: RealtimeTicketPayload = {
    merchantId: isAdminStream ? undefined : merchantId,
    adminUserId: isAdminStream ? c.get('adminUserId') : undefined,
    adminEmail: isAdminStream ? c.get('adminEmail') : undefined,
    adminRole: isAdminStream ? c.get('adminRole') : undefined,
    sessionId: isAdminStream ? c.get('adminSessionId') : c.get('sessionId'),
    authType,
    isAdminStream,
    ...(imp
      ? {
          impersonation: {
            sessionId: imp.sessionId,
            parentAdminSessionId: imp.parentAdminSessionId,
            adminUserId: imp.adminUserId,
            adminEmail: imp.adminEmail,
            adminRole: imp.adminRole,
            targetMerchantId: imp.targetMerchantId,
            accessMode: imp.accessMode,
            deviceType: imp.deviceType,
            expiresAt: imp.expiresAt.toISOString(),
            absoluteExpiresAt: imp.absoluteExpiresAt.toISOString(),
          },
        }
      : {}),
    expiresAtMs,
  };

  await storeRealtimeTicket(c, ticket, payload);

  return c.json({
    success: true,
    data: {
      ticket,
      expiresIn: REALTIME_TICKET_TTL_SECONDS,
      expiresAt: new Date(expiresAtMs).toISOString(),
      scope: isAdminStream ? 'admin' : 'merchant',
      ...(isAdminStream ? {} : { merchantId }),
    },
  });
});

/**
 * GET /api/v1/realtime/stream
 * Server-Sent Events (SSE) live stream for Master Admin Hub (all tenants)
 * and Merchant Portal / Monitor Mode (strictly tenant-isolated).
 */
router.get('/stream', authStreamMiddleware, async (c) => {
  const adminUserId = c.get('adminUserId');
  const isAdminStream = c.get('authType') !== 'impersonation' && Boolean(adminUserId);
  const callerMerchantId = c.get('merchantId');

  if (!isAdminStream && !callerMerchantId) {
    throw new UnauthorizedError('Caller scope missing for realtime stream');
  }

  const scopedRoomKey = isAdminStream ? ADMIN_PUSH_HUB_ROOM_ID : callerMerchantId!;

  return streamSSE(c, async (stream) => {
    await stream.writeSSE({
      event: 'CONNECTED',
      data: JSON.stringify(
        isAdminStream
          ? {
              status: 'connected',
              scope: 'admin',
              adminUserId,
              timestamp: new Date().toISOString(),
              message: 'ORBIT Payment Hub Admin Realtime SSE Stream Active',
            }
          : {
              status: 'connected',
              scope: 'merchant',
              merchantId: callerMerchantId,
              timestamp: new Date().toISOString(),
              message: 'ORBIT Payment Hub Realtime SSE Stream Active',
            }
      ),
    });

    const unsubscribe = realtimeHub.subscribe(async (event: RealtimeEvent) => {
      // Strictly tenant-isolated for merchants & Monitor Mode; Admin stream receives hub business events
      if (!isAdminStream && event.merchantId !== callerMerchantId) {
        return;
      }
      try {
        await stream.writeSSE({
          event: event.type,
          data: JSON.stringify(event.data),
          id: String(Date.now()),
        });
      } catch (err) {
        console.warn('Error pushing SSE event to client:', err);
      }
    }, scopedRoomKey);

    const pingInterval = setInterval(async () => {
      try {
        await stream.writeSSE({
          event: 'PING',
          data: JSON.stringify({ timestamp: new Date().toISOString() }),
        });
      } catch {
        clearInterval(pingInterval);
      }
    }, 15000);

    stream.onAbort(() => {
      clearInterval(pingInterval);
      unsubscribe();
    });

    await stream.sleep(60000 * 60 * 24);
  });
});

/**
 * GET /api/v1/realtime/ws
 * Upgrades an authenticated Admin, Monitor Mode, or Merchant Portal connection to the
 * MerchantPushHub Durable Object WebSocket (`clientType=web`).
 */
router.get('/ws', authStreamMiddleware, async (c) => {
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
    return c.json({ success: false, error: 'WebSocket upgrade required' }, 426);
  }

  const isAdmin = c.get('authType') !== 'impersonation' && Boolean(c.get('adminUserId'));
  const merchantId = c.get('merchantId');
  if (!isAdmin && !merchantId) {
    return c.json({ success: false, error: 'Unauthorized: caller context missing' }, 401);
  }

  if (!c.env.PUSH_HUB) {
    return c.json(
      { success: false, error: 'Self-hosted push hub binding (PUSH_HUB) is not configured' },
      503
    );
  }

  const roomId = isAdmin ? ADMIN_PUSH_HUB_ROOM_ID : merchantId!;
  const connectUrl = new URL('https://push-hub.internal/connect');
  connectUrl.searchParams.set('clientType', 'web');
  const imp = c.get('impersonation');
  if (imp) {
    connectUrl.searchParams.set('imp', imp.sessionId);
    connectUrl.searchParams.set('adminSid', imp.parentAdminSessionId);
  } else if (isAdmin && c.get('adminSessionId')) {
    connectUrl.searchParams.set('adminSid', c.get('adminSessionId')!);
  }

  return c.env.PUSH_HUB.get(c.env.PUSH_HUB.idFromName(roomId)).fetch(connectUrl.toString(), {
    headers: c.req.raw.headers,
  });
});

/**
 * POST /api/v1/realtime/simulate
 * Fail-closed simulation endpoint: disabled in production and gated by Master Admin Key everywhere.
 */
router.post('/simulate', authMasterAdminMiddleware, requireAdminWriteMiddleware, async (c) => {
  if (c.env.ENVIRONMENT === 'production') {
    throw new ForbiddenError('Simulation endpoint is disabled in production');
  }

  const db = c.get('db');
  const body = await c.req.json().catch(() => ({}));

  const provider = (body.provider || ['BKASH', 'NAGAD', 'ROCKET'][Math.floor(Math.random() * 3)]) as
    | 'BKASH'
    | 'NAGAD'
    | 'ROCKET';
  const amount = Number(body.amount) || Math.floor(Math.random() * 4000) + 500;
  const randomSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
  const trxId =
    body.trxId ||
    `${provider === 'BKASH' ? 'BLM' : provider === 'NAGAD' ? '72J' : '984'}${randomSuffix}`;
  const senderNumber = body.senderNumber || `017${Math.floor(10000000 + Math.random() * 90000000)}`;

  let rawSms = '';
  let smsSender = 'bKash';
  if (provider === 'BKASH') {
    smsSender = 'bKash';
    rawSms = `You have received Tk ${amount.toFixed(2)} from ${senderNumber}. Fee Tk 0.00. Balance Tk 150,000.00. TrxID ${trxId} at ${new Date().toLocaleString()}`;
  } else if (provider === 'NAGAD') {
    smsSender = 'NAGAD';
    rawSms = `Money received: Amount: Tk ${amount.toFixed(2)}, Sender: ${senderNumber}, TxnID: ${trxId}, Balance: Tk 85,000.00, ${new Date().toLocaleString()}`;
  } else {
    smsSender = '16216';
    rawSms = `Tk${amount.toFixed(2)} received from A/C:${senderNumber}. Fee Tk0.00. TxnId:${trxId}. Date:${new Date().toLocaleString()}`;
  }

  const merchantList = body.merchantId
    ? await db.select().from(merchants).where(eq(merchants.id, String(body.merchantId))).limit(1)
    : await db.select().from(merchants).where(eq(merchants.isActive, true)).limit(1);
  const merchant = merchantList[0];

  let ingestResult = { ingestedCount: 0, autoVerifiedCount: 0, flaggedCount: 0 };
  if (merchant) {
    ingestResult = await ingestDeviceSmsBatch(
      db,
      merchant,
      [
        {
          provider,
          amount,
          senderNumber,
          trxId,
          rawSms,
          receivedAt: Date.now(),
          smsSender,
          source: 'SMS',
        },
      ],
      c.env,
      c
    );

    emitMerchantRealtimeEvent(
      c.env,
      'TRANSACTION_NEW',
      {
        merchantId: merchant.id,
        provider,
        trxId,
        amount,
        senderNumber,
        rawSms,
        ingestResult,
        timestamp: new Date().toISOString(),
      },
      merchant.id,
      c
    );
  }

  return c.json({
    success: true,
    data: {
      provider,
      trxId,
      amount,
      senderNumber,
      rawSms,
      ingestResult,
      subscribers: realtimeHub.subscriberCount,
    },
  });
});

export default router;
