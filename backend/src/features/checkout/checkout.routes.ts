import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { merchants, paymentIntents } from '../../db/schema';
import { base64UrlDecode, verifySignedSessionToken } from '../../shared/crypto';
import { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from '../../shared/errors';
import { base64ToUint8 } from '../../router/image';
import { authMerchantOrDeviceMiddleware } from '../../shared/middleware';
import type { AppContextEnv } from '../../shared/types';
import { checkoutResolveAliasSchema } from '../payments/payments.schema';
import { getPaymentIntentById, resolvePaymentIntent, resolvePublicOrigin } from '../payments/payments.service';
import { emitMerchantRealtimeEvent } from '../realtime/realtime.service';
import { createSessionSchema, verifyCheckoutSchema } from './checkout.schema';
import {
  createCheckoutSession,
  getCheckoutStatus,
  getPublicCheckoutSession,
  uploadCheckoutReceipt,
  verifyCheckoutPayment,
} from './checkout.service';

const router = new Hono<AppContextEnv>();

/**
 * POST /api/v1/checkout/session
 * Public or storefront initiated endpoint to generate session and rotate active SIM wallets.
 */
router.post('/session', async (c) => {
  const db = c.get('db');
  const body = await c.req.json();
  const input = createSessionSchema.parse(body);

  const session = await createCheckoutSession(
    db,
    input.merchantId,
    input.orderId,
    input.amount,
    input.customerEmail,
    input.provider,
    c.env,
    input.projectId,
    input.allowedProviders,
    input.customerPhone
  );

  return c.json({ success: true, data: session }, 201);
});

/**
 * GET /api/v1/checkout/sessions/:sessionId
 * Public immutable session hydration endpoint for Hosted Checkout & Embedded Widget.
 */
router.get('/sessions/:sessionId', async (c) => {
  const db = c.get('db');
  const sessionId = c.req.param('sessionId');
  const data = await getPublicCheckoutSession(db, c.env, sessionId);
  return c.json({ success: true, data });
});

/**
 * POST /api/v1/checkout/receipt
 * Signed sessionToken-authenticated payment proof screenshot upload (PNG/JPEG/WEBP, max 3).
 */
router.post('/receipt', async (c) => {
  const db = c.get('db');
  const contentType = c.req.header('content-type') || '';
  const headerToken = c.req.header('x-session-token')?.trim() || '';
  const origin = resolvePublicOrigin(c.req.url, c.env.PRODUCTION_DOMAIN);

  let sessionToken = headerToken;
  let fileName = 'receipt.png';
  let mimeType = 'image/png';
  let bytes: Uint8Array;

  if (contentType.includes('multipart/form-data')) {
    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!file || !(file instanceof File)) {
      throw new BadRequestError("Missing 'file' field in multipart/form-data upload");
    }
    const formToken = formData.get('sessionToken');
    if (!sessionToken && typeof formToken === 'string') {
      sessionToken = formToken.trim();
    }
    fileName = file.name || 'receipt.png';
    mimeType = file.type || 'image/png';
    bytes = new Uint8Array(await file.arrayBuffer());
  } else {
    const body = (await c.req.json()) as {
      sessionToken?: string;
      fileName?: string;
      mimeType?: string;
      base64?: string;
    };
    if (!sessionToken && body.sessionToken) {
      sessionToken = body.sessionToken.trim();
    }
    if (!body.base64) {
      throw new BadRequestError("Missing 'base64' or multipart 'file' payload");
    }
    fileName = body.fileName || 'receipt.png';
    mimeType = body.mimeType || 'image/png';
    bytes = base64ToUint8(body.base64);
  }

  const result = await uploadCheckoutReceipt(db, c.env, {
    sessionToken,
    fileName,
    mimeType,
    bytes,
    origin,
  });

  return c.json({ success: true, data: result }, 201);
});

/**
 * POST /api/v1/checkout/verify
 * Customer submits TrxID and Phone Number from modal or client widget.
 */
router.post('/verify', async (c) => {
  const db = c.get('db');
  const body = await c.req.json();
  const input = verifyCheckoutSchema.parse(body);

  const merchantRes = await db
    .select()
    .from(merchants)
    .where(and(eq(merchants.id, input.merchantId), eq(merchants.isActive, true)))
    .limit(1);

  const merchant = merchantRes[0];
  if (!merchant) {
    throw new NotFoundError(`Merchant '${input.merchantId}' not found or inactive`);
  }

  const result = await verifyCheckoutPayment(db, merchant, input, c.env, c);

  if (result.status === 'VERIFIED') {
    emitMerchantRealtimeEvent(
      c.env,
      'PAYMENT_VERIFIED',
      {
        paymentIntentId: result.paymentIntentId,
        orderId: input.orderId,
        trxId: result.trxId || input.trxId,
        amount: result.paidAmount ?? result.amount ?? input.paidAmount ?? input.amount,
        baseAmount: result.baseAmount,
        uniqueAmount: result.uniqueAmount,
        matchType: result.matchType,
        provider: input.provider,
      },
      merchant.id,
      c
    );
  } else {
    emitMerchantRealtimeEvent(
      c.env,
      'QUEUE_UPDATED',
      {
        paymentIntentId: result.paymentIntentId,
        orderId: input.orderId,
        trxId: input.trxId,
        expectedAmount: input.paidAmount ?? input.amount,
        provider: input.provider,
        status: result.status,
        escalationReason: result.escalationReason,
      },
      merchant.id,
      c
    );
  }

  return c.json({ success: true, data: result });
});

/**
 * POST /api/v1/checkout/resolve
 * Alias for `/api/v1/payments/:id/resolve` supporting reverse-sync from client admin panels.
 */
router.post('/resolve', authMerchantOrDeviceMiddleware, async (c) => {
  const db = c.get('db');
  const merchant = c.get('merchant')!;
  const body = await c.req.json();
  const input = checkoutResolveAliasSchema.parse(body);

  const targetId = input.paymentIntentId || input.externalOrderId;
  if (!targetId) {
    throw new BadRequestError('Either paymentIntentId or externalOrderId is required');
  }

  if (c.get('projectAuthScoped')) {
    const existing = await getPaymentIntentById(db, merchant, targetId);
    if (existing.projectId !== c.get('projectId')) {
      throw new ForbiddenError('Project credentials cannot resolve another project payment intent');
    }
  }

  const result = await resolvePaymentIntent(db, c.env, merchant, targetId, input, {
    authType: c.get('authType'),
    userId: c.get('userId'),
    ctx: c,
  });

  return c.json({ success: true, data: result });
});

/**
 * Verify optional checkout session token for full status payloads.
 * Returns true if valid and scoped to `(merchantId, orderId)`.
 * Throws UnauthorizedError if a token is supplied but invalid/expired/mismatched.
 */
async function verifyOptionalStatusToken(
  db: any,
  token: string,
  merchantId: string,
  orderId: string
): Promise<boolean> {
  if (!token) return false;
  const merchantRes = await db
    .select()
    .from(merchants)
    .where(and(eq(merchants.id, merchantId), eq(merchants.isActive, true)))
    .limit(1);
  const merchant = merchantRes[0];
  if (!merchant) {
    throw new UnauthorizedError('Merchant not found or inactive');
  }
  const claims = await verifySignedSessionToken<{
    merchantId?: string;
    orderId?: string;
    externalRefId?: string;
    exp?: number;
  }>(token, merchant.webhookSecret);
  if (
    !claims ||
    claims.merchantId !== merchant.id ||
    (typeof claims.exp === 'number' && Date.now() > claims.exp)
  ) {
    throw new UnauthorizedError('Invalid or expired checkout token');
  }
  const tokenOrderId = String(claims.orderId || claims.externalRefId || '').trim();
  if (tokenOrderId && tokenOrderId !== orderId) {
    throw new UnauthorizedError('Checkout token does not match requested order');
  }
  return true;
}

/**
 * GET /api/v1/checkout/status
 */
router.get('/status', async (c) => {
  const db = c.get('db');
  const orderId = c.req.query('orderId');
  const merchantId = c.req.query('merchantId');
  const authHeader = c.req.header('authorization') || '';
  const token = (
    c.req.query('token')?.trim() ||
    (authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '')
  );

  if (!orderId || !merchantId) {
    return c.json({ success: false, error: 'Query parameters orderId and merchantId are required' }, 400);
  }

  const isVerified = await verifyOptionalStatusToken(db, token, merchantId, orderId);
  const statusResult = await getCheckoutStatus(db, merchantId, orderId);
  if (isVerified) {
    return c.json(statusResult);
  }
  // Strip potentially sensitive fields on unauthenticated status polling (fixes NEW-1)
  return c.json({
    success: (statusResult as any)?.success ?? true,
    status: (statusResult as any)?.status ?? (statusResult as any)?.data?.status ?? null,
    orderId,
  });
});

/**
 * GET /api/v1/checkout/ws
 * Upgrades a buyer checkout session (`?token=<sessionToken_or_wsToken>`) to a
 * scoped WebSocket on the merchant's MerchantPushHub Durable Object.
 */
router.get('/ws', async (c) => {
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
    return c.json({ success: false, error: 'WebSocket upgrade required' }, 426);
  }

  const token = c.req.query('token')?.trim() || '';
  if (!token) {
    throw new UnauthorizedError('Checkout WebSocket token is required');
  }

  let unverifiedMerchantId = '';
  try {
    const [encodedPayload] = token.split('.');
    if (encodedPayload) {
      const parsed = JSON.parse(base64UrlDecode(encodedPayload)) as { merchantId?: string };
      unverifiedMerchantId = typeof parsed.merchantId === 'string' ? parsed.merchantId.trim() : '';
    }
  } catch {
    throw new UnauthorizedError('Malformed checkout token');
  }

  if (!unverifiedMerchantId) {
    throw new UnauthorizedError('Missing merchant context in checkout token');
  }

  const db = c.get('db');
  const merchantRes = await db
    .select()
    .from(merchants)
    .where(and(eq(merchants.id, unverifiedMerchantId), eq(merchants.isActive, true)))
    .limit(1);
  const merchant = merchantRes[0];
  if (!merchant) {
    throw new UnauthorizedError('Merchant not found or inactive');
  }

  const claims = await verifySignedSessionToken<{
    typ?: string;
    merchantId?: string;
    orderId?: string;
    externalRefId?: string;
    paymentIntentId?: string | null;
    exp?: number;
  }>(token, merchant.webhookSecret);

  if (
    !claims ||
    claims.merchantId !== merchant.id ||
    (typeof claims.exp === 'number' && Date.now() > claims.exp)
  ) {
    throw new UnauthorizedError('Invalid or expired checkout token');
  }

  const orderId = String(claims.orderId || claims.externalRefId || '').trim();
  const paymentIntentId = claims.paymentIntentId ? String(claims.paymentIntentId).trim() : '';
  if (!orderId && !paymentIntentId) {
    throw new UnauthorizedError('Checkout token missing order reference');
  }

  if (!c.env.PUSH_HUB) {
    return c.json(
      { success: false, error: 'Realtime push hub binding (PUSH_HUB) is not configured' },
      503
    );
  }

  const intentRows = await db
    .select({
      id: paymentIntents.id,
      status: paymentIntents.status,
      trxId: paymentIntents.trxId,
      paidAmount: paymentIntents.paidAmount,
      uniqueAmount: paymentIntents.uniqueAmount,
      matchType: paymentIntents.matchType,
      escalationReason: paymentIntents.escalationReason,
      externalRefId: paymentIntents.externalRefId,
    })
    .from(paymentIntents)
    .where(
      and(
        eq(paymentIntents.merchantId, merchant.id),
        paymentIntentId
          ? eq(paymentIntents.id, paymentIntentId)
          : eq(paymentIntents.externalRefId, orderId)
      )
    )
    .limit(1);

  const intent = intentRows[0];
  const doUrl = new URL('https://push-hub.internal/connect');
  doUrl.searchParams.set('clientType', 'checkout');
  if (orderId) doUrl.searchParams.set('orderId', orderId);
  if (paymentIntentId || intent?.id) {
    doUrl.searchParams.set('paymentIntentId', paymentIntentId || intent!.id);
  }
  if (intent) {
    doUrl.searchParams.set(
      'snapshot',
      JSON.stringify({
        status: intent.status,
        paymentIntentId: intent.id,
        orderId: intent.externalRefId,
        trxId: intent.trxId,
        amount: intent.paidAmount ?? intent.uniqueAmount,
        matchType: intent.matchType,
        escalationReason: intent.escalationReason,
      })
    );
  }

  return c.env.PUSH_HUB.get(c.env.PUSH_HUB.idFromName(merchant.id)).fetch(doUrl.toString(), {
    headers: c.req.raw.headers,
  });
});

/**
 * GET /api/v1/checkout/status/:orderId
 */
router.get('/status/:orderId', async (c) => {
  const db = c.get('db');
  const orderId = c.req.param('orderId');
  const merchantId = c.req.query('merchantId');
  const authHeader = c.req.header('authorization') || '';
  const token = (
    c.req.query('token')?.trim() ||
    (authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '')
  );

  if (!merchantId) {
    return c.json({ success: false, error: 'Query parameter merchantId is required' }, 400);
  }

  const isVerified = await verifyOptionalStatusToken(db, token, merchantId, orderId);
  const statusResult = await getCheckoutStatus(db, merchantId, orderId);
  if (isVerified) {
    return c.json({ success: true, data: statusResult });
  }
  // Strip potentially sensitive fields on unauthenticated status polling (fixes NEW-1)
  return c.json({
    success: true,
    data: {
      status: (statusResult as any)?.status ?? (statusResult as any)?.data?.status ?? null,
      orderId,
    },
  });
});

export default router;
