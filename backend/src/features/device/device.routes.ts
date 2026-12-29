import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { merchantDevices, merchants } from '../../db/schema';
import { ForbiddenError } from '../../shared/errors';
import type { AppContextEnv } from '../../shared/types';
import {
  authDeviceMiddleware,
  authMerchantMiddleware,
  authMerchantOrDeviceMiddleware,
  requireMerchantWideScopeMiddleware,
  requireOwnerRoleMiddleware,
  safeWaitUntil,
} from '../../shared/middleware';
import {
  ingestSmsBatchSchema,
  heartbeatSchema,
  deviceSyncQuerySchema,
  preflightCheckSchema,
} from './device.schema';
import {
  ingestDeviceSmsBatch,
  getDeviceStats,
  recordDeviceHeartbeat,
  getSyncPayload,
  getDevicePreflight,
  listMerchantDevices,
  deactivateMerchantDevice,
} from './device.service';
import { listOrdersQuerySchema, orderActionSchema } from '../orders/orders.schema';
import { listOrders, performOrderAction } from '../orders/orders.service';
import { listTransactionsQuerySchema, manualMatchSchema } from '../transactions/transactions.schema';
import { listTransactions, listPendingQueue, manualMatchTransaction } from '../transactions/transactions.service';
import { emitMerchantRealtimeEvent } from '../realtime/realtime.service';

const router = new Hono<AppContextEnv>();

/**
 * POST /api/v1/device/ingest
 * Ingests a batch of parsed SMS from the native Kotlin companion app.
 * Authenticated via X-Device-Key header or Bearer JWT.
 */
router.post('/ingest', authDeviceMiddleware, async (c) => {
  if (c.get('authType') === 'impersonation') {
    throw new ForbiddenError('SMS ingestion is strictly forbidden in Monitor Mode', 'MONITOR_ROUTE_FORBIDDEN');
  }
  const db = c.get('db');
  const merchant = c.get('merchant')!;
  const deviceId = c.get('deviceId');
  const body = await c.req.json();
  const input = ingestSmsBatchSchema.parse(body);

  const result = await ingestDeviceSmsBatch(
    db,
    merchant,
    input.messages,
    c.env,
    c,
    deviceId
  );

  return c.json({ success: true, data: result });
});

/**
 * GET /api/v1/device/stats
 * Telemetry endpoint providing live volume, counts, and recent 50 transactions.
 * Accessible via X-Device-Key, X-Merchant-Secret, or Bearer JWT.
 */
router.get('/stats', authMerchantOrDeviceMiddleware, async (c) => {
  const db = c.get('db');
  const merchantId = c.get('merchantId')!;
  const stats = await getDeviceStats(db, merchantId, c.env);
  return c.json({ success: true, data: stats });
});

/**
 * POST /api/v1/device/heartbeat
 * Companion app background pings to maintain live online status and register FCM token.
 */
router.post('/heartbeat', authDeviceMiddleware, async (c) => {
  if (c.get('authType') === 'impersonation') {
    throw new ForbiddenError('Device heartbeat is strictly forbidden in Monitor Mode', 'MONITOR_ROUTE_FORBIDDEN');
  }
  const db = c.get('db');
  const merchantId = c.get('merchantId')!;
  const deviceId = c.get('deviceId');
  const body = await c.req.json().catch(() => ({}));
  const input = heartbeatSchema.parse(body);

  await recordDeviceHeartbeat(
    db,
    merchantId,
    input.fcmToken,
    c.req.header('x-device-key'),
    c.env.ENCRYPTION_PEPPER,
    {
      deviceId,
      batteryLevel: input.batteryLevel,
      networkType: input.networkType,
      appVersion: input.appVersion,
      smsPermission: input.smsPermission,
      listenerEnabled: input.listenerEnabled,
      simSlots: input.simSlots,
    }
  );
  emitMerchantRealtimeEvent(
    c.env,
    'DEVICE_HEARTBEAT',
    {
      merchantId,
      deviceId: deviceId ?? null,
      isOnline: true,
      lastSeenAt: new Date().toISOString(),
      fcmEnabled: input.fcmEnabled,
      smsPermission: input.smsPermission,
      listenerEnabled: input.listenerEnabled,
      simSlots: input.simSlots ?? [],
    },
    merchantId,
    c
  );
  return c.json({ success: true, message: 'Heartbeat acknowledged' });
});

/**
 * GET /api/v1/device/devices
 * Lists all paired companion Android devices with live online status and SIM slots.
 */
router.get('/devices', authMerchantOrDeviceMiddleware, async (c) => {
  const db = c.get('db');
  const merchantId = c.get('merchantId')!;
  const devices = await listMerchantDevices(db, merchantId);
  return c.json({ success: true, data: devices });
});

/**
 * DELETE /api/v1/device/devices/:id
 * Deactivates (revokes) a companion device (merchant owner only).
 */
router.delete('/devices/:id', authMerchantMiddleware, requireOwnerRoleMiddleware, requireMerchantWideScopeMiddleware, async (c) => {
  const db = c.get('db');
  const merchantId = c.get('merchantId')!;
  const deviceId = c.req.param('id');
  const result = await deactivateMerchantDevice(db, merchantId, deviceId);
  return c.json({ success: true, data: result });
});

/**
 * GET /api/v1/device/transactions
 * Filterable, searchable, and paginated SMS ledger listing for the Android companion app.
 */
router.get('/transactions', authDeviceMiddleware, async (c) => {
  const db = c.get('db');
  const merchantId = c.get('merchantId')!;
  const query = listTransactionsQuerySchema.parse(c.req.query());

  const result = await listTransactions(db, merchantId, query);
  return c.json({ success: true, data: result });
});

/**
 * GET /api/v1/device/queue
 * Returns active WAITING_FOR_SMS entries for mobile manual match / typo rescue.
 */
router.get('/queue', authDeviceMiddleware, async (c) => {
  const db = c.get('db');
  const merchantId = c.get('merchantId')!;
  const queue = await listPendingQueue(db, merchantId);
  return c.json({ success: true, data: { queue } });
});

/**
 * POST /api/v1/device/manual-match
 * Manually links an UNCLAIMED SMS ledger entry to an external order ID.
 */
router.post('/manual-match', authDeviceMiddleware, async (c) => {
  const db = c.get('db');
  const merchant = c.get('merchant')!;
  const body = await c.req.json();
  const input = manualMatchSchema.parse(body);

  const matched = await manualMatchTransaction(db, merchant, input, c.env, c);
  return c.json({ success: true, data: matched });
});

/**
 * GET /api/v1/device/ws
 * Upgrades an authenticated Android companion device connection to the merchant's
 * self-hosted MerchantPushHub Durable Object WebSocket.
 */
router.get('/ws', authDeviceMiddleware, async (c) => {
  if (c.get('authType') === 'impersonation') {
    throw new ForbiddenError('Android device WebSocket is strictly forbidden in Monitor Mode', 'MONITOR_ROUTE_FORBIDDEN');
  }
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
    return c.json({ success: false, error: 'WebSocket upgrade required' }, 426);
  }

  if (!c.env.PUSH_HUB) {
    return c.json(
      { success: false, error: 'Self-hosted push hub binding (PUSH_HUB) is not configured' },
      503
    );
  }

  const merchantId = c.get('merchantId')!;
  const deviceId = c.get('deviceId');
  const db = c.get('db');
  const now = new Date();

  safeWaitUntil(
    c,
    Promise.all([
      db.update(merchants).set({ lastSeenAt: now }).where(eq(merchants.id, merchantId)),
      deviceId
        ? db.update(merchantDevices).set({ lastSeenAt: now }).where(eq(merchantDevices.id, deviceId))
        : Promise.resolve(),
    ]).catch(() => {
      // Ignore non-fatal presence stamp errors so WebSocket upgrade never fails
    })
  );

  const stub = c.env.PUSH_HUB.get(c.env.PUSH_HUB.idFromName(merchantId));
  const connectUrl = deviceId
    ? `https://push-hub.internal/connect?clientType=android&deviceId=${encodeURIComponent(deviceId)}`
    : 'https://push-hub.internal/connect?clientType=android';
  return stub.fetch(connectUrl, {
    headers: c.req.raw.headers,
  });
});

/**
 * GET /api/v1/device/sync
 * Incremental polling endpoint returning verified transactions and updated orders since `since` epoch ms.
 */
router.get('/sync', authDeviceMiddleware, async (c) => {
  const db = c.get('db');
  const merchantId = c.get('merchantId')!;
  const query = deviceSyncQuerySchema.parse(c.req.query());

  const result = await getSyncPayload(db, merchantId, query.since);
  return c.json({ success: true, data: result });
});

/**
 * GET /api/v1/device/orders
 * Convenience endpoint for Android companion app to list synchronized storefront orders.
 */
router.get('/orders', authDeviceMiddleware, async (c) => {
  const db = c.get('db');
  const merchantId = c.get('merchantId')!;
  const query = listOrdersQuerySchema.parse(c.req.query());

  const result = await listOrders(db, merchantId, query);
  return c.json({ success: true, data: result });
});

/**
 * POST /api/v1/device/orders/:externalOrderId/action
 * Convenience endpoint for Android companion app to confirm, ship, mark paid, or cancel orders.
 */
router.post('/orders/:externalOrderId/action', authDeviceMiddleware, async (c) => {
  const db = c.get('db');
  const merchant = c.get('merchant')!;
  const externalOrderId = c.req.param('externalOrderId');
  const body = await c.req.json();
  const input = orderActionSchema.parse(body);

  const result = await performOrderAction(db, merchant, externalOrderId, input, c.env);
  return c.json({ success: true, data: result });
});

/**
 * GET /api/v1/device/preflight
 * Returns ORBIT Hub wallet readiness, webhook health, and online status for the Android app.
 */
router.get('/preflight', authDeviceMiddleware, async (c) => {
  const db = c.get('db');
  const merchant = c.get('merchant')!;
  const data = await getDevicePreflight(db, c.env, merchant);
  return c.json({ success: true, data });
});

/**
 * POST /api/v1/device/preflight/check
 * Runs full system readiness + SIM slot number profile match against active ORBIT wallets.
 */
router.post('/preflight/check', authDeviceMiddleware, async (c) => {
  const db = c.get('db');
  const merchant = c.get('merchant')!;
  const body = await c.req.json().catch(() => ({}));
  const input = preflightCheckSchema.parse(body);
  const data = await getDevicePreflight(db, c.env, merchant, input);
  return c.json({ success: true, data });
});

export default router;
