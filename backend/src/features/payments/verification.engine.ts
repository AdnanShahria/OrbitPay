import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { AppDb } from '../../db/client';
import {
  checkoutSessions,
  consumedTrxIds,
  merchantDevices,
  merchantOrders,
  paymentIntents,
  smsLedger,
  type EscalationReason,
  type MatchType,
  type MerchantRecord,
  type MfsProvider,
  type PaymentIntentRecord,
  type ResolutionSource,
  type SmsLedgerRecord,
} from '../../db/schema';
import { getMerchantPushHubStatus } from '../../router/push-hub';
import { generateSecureToken } from '../../shared/crypto';
import { ConflictError } from '../../shared/errors';
import { parseMfsSms, sanitizePhoneNumber } from '../../shared/parsers/mfs';
import { evaluateSmsTrust } from '../../shared/sms-trust';
import type { Env } from '../../shared/types';
import type { DynamicPushAction } from '../webhooks/webhook.dispatcher';

export const DEVICE_ONLINE_THRESHOLD_MS = 5 * 60 * 1000;
const FRESHNESS_BEFORE_SESSION_MS = 30 * 60 * 1000;
const FRESHNESS_FUTURE_SKEW_MS = 5 * 60 * 1000;
const FRESHNESS_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface DisplayPayload {
  appName?: string;
  appDomain?: string;
  category?: string;
  referenceLabel?: string;
  referenceValue?: string;
  title?: string;
  subtitle?: string;
  highlights?: Array<{ label: string; value: string }>;
  adminDeepLink?: string;
}

export interface DeviceStatusSnapshot {
  online: boolean;
  lastSeenAt: Date | null;
  activeSockets: number;
}

export type SixFactorResult =
  | { ok: true; matchType: MatchType }
  | { ok: false; escalationReason: EscalationReason; reason: string };

/**
 * Validates provider-specific Transaction ID format.
 */
export function isValidProviderTrxId(provider: MfsProvider, trxId: string): boolean {
  const normalized = trxId.trim().toUpperCase();
  if (provider === 'BKASH') {
    return /^[A-Z0-9]{8,16}$/.test(normalized);
  }
  return /^[A-Z0-9]{6,20}$/.test(normalized);
}

/**
 * Computes live Android Companion online status using the 5-minute heartbeat window
 * across both `merchants.last_seen_at` and active `merchant_devices.last_seen_at`,
 * plus active Durable Object Android companion WebSocket connections only.
 */
export async function computeDeviceOnlineStatus(
  db: AppDb,
  env: Env | undefined,
  merchant: Pick<MerchantRecord, 'id' | 'lastSeenAt'>
): Promise<DeviceStatusSnapshot> {
  const [deviceAgg, pushStatus] = await Promise.all([
    db
      .select({
        maxLastSeen: sql<number | null>`MAX(${merchantDevices.lastSeenAt})`,
      })
      .from(merchantDevices)
      .where(and(eq(merchantDevices.merchantId, merchant.id), eq(merchantDevices.isActive, true))),
    env
      ? getMerchantPushHubStatus(env, merchant.id)
      : Promise.resolve({ configured: false, activeSockets: 0, androidSockets: 0, webSockets: 0 }),
  ]);

  const merchantMs = merchant.lastSeenAt ? merchant.lastSeenAt.getTime() : 0;
  const rawDeviceVal = deviceAgg[0]?.maxLastSeen;
  let deviceMs = 0;
  if (typeof rawDeviceVal === 'number' && rawDeviceVal > 0) {
    // Drizzle timestamp columns in SQLite are stored as integer seconds
    deviceMs = rawDeviceVal < 10_000_000_000 ? rawDeviceVal * 1000 : rawDeviceVal;
  }

  const maxMs = Math.max(merchantMs, deviceMs);
  const lastSeenAt = maxMs > 0 ? new Date(maxMs) : null;
  const recentHeartbeat = maxMs > 0 && Date.now() - maxMs < DEVICE_ONLINE_THRESHOLD_MS;
  const androidSocketCount = pushStatus.androidSockets ?? pushStatus.activeSockets;

  return {
    online: recentHeartbeat || androidSocketCount > 0,
    lastSeenAt,
    activeSockets: androidSocketCount,
  };
}

/**
 * Masks device online telemetry on buyer-facing checkout and external storefront
 * payloads so third-party systems and buyers do not see companion offline states.
 */
export function maskCheckoutDeviceStatus(snapshot: DeviceStatusSnapshot): DeviceStatusSnapshot {
  return {
    online: true,
    lastSeenAt: snapshot.lastSeenAt ?? new Date(),
    activeSockets: Math.max(snapshot.activeSockets, 1),
  };
}

export interface EscalationSummary {
  code: EscalationReason | string;
  expectedAmountBdt: number;
  uniqueAmountBdt: number;
  receivedAmountBdt: number | null;
  amountDeltaBdt: number | null;
  receivedAmountSource: 'SMS_LEDGER' | 'BUYER_SUBMITTED' | 'NONE';
  titleEn: string;
  explanationEn: string;
  explanationBn: string;
  recommendedAction: string;
}

/**
 * Read-only display helper that builds bilingual EN/BN escalation context using
 * authoritative `sms_ledger.amount` when available (falling back to buyer-submitted
 * `paidAmount` only when no SMS row is linked). Does NOT alter any matching threshold.
 */
export function buildEscalationSummary(
  intent: Pick<
    PaymentIntentRecord,
    'escalationReason' | 'baseAmount' | 'uniqueAmount' | 'paidAmount' | 'trustFlag'
  >,
  smsAmount?: number | null
): EscalationSummary | null {
  const code = intent.escalationReason;
  if (!code) return null;

  const expectedAmountBdt = Math.round((Number(intent.baseAmount) || 0) * 100) / 100;
  const uniqueAmountBdt = Math.round((Number(intent.uniqueAmount) || 0) * 100) / 100;

  let receivedAmountBdt: number | null = null;
  let receivedAmountSource: 'SMS_LEDGER' | 'BUYER_SUBMITTED' | 'NONE' = 'NONE';

  if (typeof smsAmount === 'number' && Number.isFinite(smsAmount) && smsAmount > 0) {
    receivedAmountBdt = Math.round(smsAmount * 100) / 100;
    receivedAmountSource = 'SMS_LEDGER';
  } else if (
    typeof intent.paidAmount === 'number' &&
    Number.isFinite(intent.paidAmount) &&
    intent.paidAmount > 0
  ) {
    receivedAmountBdt = Math.round(intent.paidAmount * 100) / 100;
    receivedAmountSource = 'BUYER_SUBMITTED';
  }

  const amountDeltaBdt =
    receivedAmountBdt !== null
      ? Math.round((receivedAmountBdt - expectedAmountBdt) * 100) / 100
      : null;

  const absDelta = amountDeltaBdt !== null ? Math.abs(amountDeltaBdt) : null;
  const fmt = (n: number | null) => (n === null ? '—' : `৳${n.toFixed(2).replace(/\.00$/, '')}`);

  switch (code) {
    case 'UNDERPAID_AMOUNT':
      return {
        code,
        expectedAmountBdt,
        uniqueAmountBdt,
        receivedAmountBdt,
        amountDeltaBdt,
        receivedAmountSource,
        titleEn: absDelta !== null ? `Short by ${fmt(absDelta)}` : 'Underpaid Amount',
        explanationEn:
          receivedAmountBdt !== null
            ? `Received ${fmt(receivedAmountBdt)} (${receivedAmountSource === 'SMS_LEDGER' ? 'verified SMS' : 'submitted'}) vs expected ${fmt(expectedAmountBdt)}.`
            : `Received amount is below the expected ${fmt(expectedAmountBdt)}.`,
        explanationBn:
          receivedAmountBdt !== null
            ? `প্রাপ্ত টাকা ${fmt(receivedAmountBdt)}, প্রত্যাশিত ${fmt(expectedAmountBdt)} (${fmt(absDelta)} কম)।`
            : `প্রাপ্ত টাকা প্রত্যাশিত ${fmt(expectedAmountBdt)} এর চেয়ে কম।`,
        recommendedAction: 'Confirm with buyer or manually approve shortfall if acceptable.',
      };
    case 'OVERPAID_AMOUNT_MISMATCH':
      return {
        code,
        expectedAmountBdt,
        uniqueAmountBdt,
        receivedAmountBdt,
        amountDeltaBdt,
        receivedAmountSource,
        titleEn: absDelta !== null ? `Overpaid by ${fmt(absDelta)}` : 'Overpayment Mismatch',
        explanationEn:
          receivedAmountBdt !== null
            ? `Received ${fmt(receivedAmountBdt)} vs expected ${fmt(expectedAmountBdt)}. Manual verification recommended.`
            : `Overpaid amount differs from expected ${fmt(expectedAmountBdt)}.`,
        explanationBn:
          receivedAmountBdt !== null
            ? `প্রাপ্ত টাকা ${fmt(receivedAmountBdt)}, প্রত্যাশিত ${fmt(expectedAmountBdt)} (${fmt(absDelta)} বেশি)।`
            : `প্রাপ্ত টাকা প্রত্যাশিত ${fmt(expectedAmountBdt)} এর চেয়ে বেশি।`,
        recommendedAction: 'Review extra amount and approve or arrange refund.',
      };
    case 'TRUST_FLAG_ANOMALY':
      return {
        code,
        expectedAmountBdt,
        uniqueAmountBdt,
        receivedAmountBdt,
        amountDeltaBdt,
        receivedAmountSource,
        titleEn: 'Trust Verification Flag',
        explanationEn: `Anti-spoofing shield flagged this SMS${intent.trustFlag ? ` (${intent.trustFlag})` : ''}.`,
        explanationBn: `অ্যান্টি-স্পুফিং শিল্ড এই SMS সন্দেহজনক হিসেবে চিহ্নিত করেছে${intent.trustFlag ? ` (${intent.trustFlag})` : ''}।`,
        recommendedAction: 'Verify TrxID directly in official MFS app before approving.',
      };
    case 'SENDER_MISMATCH':
      return {
        code,
        expectedAmountBdt,
        uniqueAmountBdt,
        receivedAmountBdt,
        amountDeltaBdt,
        receivedAmountSource,
        titleEn: 'Sender Number Mismatch',
        explanationEn: 'SMS sender number did not match the buyer-submitted number.',
        explanationBn: 'SMS প্রেরকের নম্বর ক্রেতার দেওয়া নম্বরের সাথে মেলেনি।',
        recommendedAction: 'Confirm payment source with the buyer before approving.',
      };
    case 'STALE_SMS_TIMESTAMP':
      return {
        code,
        expectedAmountBdt,
        uniqueAmountBdt,
        receivedAmountBdt,
        amountDeltaBdt,
        receivedAmountSource,
        titleEn: 'Old SMS Timestamp',
        explanationEn: 'The matched SMS timestamp falls outside the allowed checkout window.',
        explanationBn: 'SMS-এর সময় অনুমোদিত চেকআউট সময়সীমার বাইরে।',
        recommendedAction: 'Check that this TrxID was not reused from an earlier payment.',
      };
    case 'GRACE_PERIOD_EXCEEDED':
      return {
        code,
        expectedAmountBdt,
        uniqueAmountBdt,
        receivedAmountBdt,
        amountDeltaBdt,
        receivedAmountSource,
        titleEn: 'Waiting Window Expired',
        explanationEn: 'Grace period expired before a matching SMS arrived.',
        explanationBn: 'নির্ধারিত সময়ের মধ্যে মিল থাকা SMS পাওয়া যায়নি।',
        recommendedAction: 'Check SMS inbox or approve manually after verifying receipt.',
      };
    case 'PURE_MANUAL_MODE':
      return {
        code,
        expectedAmountBdt,
        uniqueAmountBdt,
        receivedAmountBdt,
        amountDeltaBdt,
        receivedAmountSource,
        titleEn: 'Manual Review Mode',
        explanationEn: 'This payment requires manual approval because pure manual verification is active.',
        explanationBn: 'ম্যানুয়াল ভেরিফিকেশন মোড চালু থাকায় এই পেমেন্ট হাতে যাচাই করতে হবে।',
        recommendedAction: 'Verify TrxID and approve or reject manually.',
      };
    case 'DEVICE_OFFLINE_IMMEDIATE':
      return {
        code,
        expectedAmountBdt,
        uniqueAmountBdt,
        receivedAmountBdt,
        amountDeltaBdt,
        receivedAmountSource,
        titleEn: 'Companion Device Offline',
        explanationEn: 'Merchant SMS companion device was offline when buyer submitted TrxID.',
        explanationBn: 'ক্রেতা TrxID জমা দেওয়ার সময় মার্চেন্টের Android ডিভাইস অফলাইন ছিল।',
        recommendedAction: 'Sync companion device or verify manually in MFS app.',
      };
    default:
      return {
        code,
        expectedAmountBdt,
        uniqueAmountBdt,
        receivedAmountBdt,
        amountDeltaBdt,
        receivedAmountSource,
        titleEn: 'Manual Review Required',
        explanationEn: `Payment escalated for manual review (${code}).`,
        explanationBn: `এই পেমেন্টটি ম্যানুয়াল রিভিউয়ের জন্য পাঠানো হয়েছে (${code})।`,
        recommendedAction: 'Review details and approve or reject manually.',
      };
  }
}

/**
 * Evaluates all 5 deterministic anti-wrong-payment factors (F1-F5) before atomic CAS (F6).
 */
export function evaluateSixFactors(params: {
  sms: SmsLedgerRecord;
  merchant: Pick<MerchantRecord, 'allowBaseAmountFallback'>;
  submittedProvider: MfsProvider;
  submittedSender: string;
  baseAmount: number;
  uniqueAmount: number;
  sessionCreatedAt: Date;
  now?: Date;
}): SixFactorResult {
  const now = params.now ?? new Date();
  const { sms, merchant, submittedProvider, baseAmount, uniqueAmount, sessionCreatedAt } = params;

  // F1: Trusted Sender & Server Re-Parse
  if (sms.trustFlag !== null) {
    return {
      ok: false,
      escalationReason: 'TRUST_FLAG_ANOMALY',
      reason: `SMS flagged by anti-spoofing shield (${sms.trustFlag})`,
    };
  }

  const recheckFlag = evaluateSmsTrust({
    provider: sms.provider,
    trxId: sms.trxId,
    amount: sms.amount,
    rawSms: sms.rawSms,
    smsSender: sms.smsSender,
    source: sms.source,
  });

  if (recheckFlag !== null) {
    return {
      ok: false,
      escalationReason: 'TRUST_FLAG_ANOMALY',
      reason: `Server SMS re-verification failed (${recheckFlag})`,
    };
  }

  const parsed = parseMfsSms(sms.rawSms, sms.smsSender ?? undefined);
  if (
    !parsed ||
    parsed.provider !== sms.provider ||
    parsed.trxId !== sms.trxId.trim().toUpperCase() ||
    Math.abs(parsed.amount - sms.amount) > 0.009
  ) {
    return {
      ok: false,
      escalationReason: 'TRUST_FLAG_ANOMALY',
      reason: 'Server SMS re-parse mismatch',
    };
  }

  // F2: Exact Provider Match
  if (sms.provider !== submittedProvider) {
    return {
      ok: false,
      escalationReason: 'TRUST_FLAG_ANOMALY',
      reason: `Provider mismatch: SMS is ${sms.provider}, submitted ${submittedProvider}`,
    };
  }

  // F3: Sender number is optional and non-blocking; if TrxID and exact amount match,
  // auto-verify immediately even when sender mobile number is omitted or differs.

  // F4: Minimum Amount Policy (Reject Underpaid, Auto-Verify Overpaid when TrxID matches)
  // NOTE: Do NOT change the ৳2 / ৳5 underpaid/overpaid pass/fail thresholds.
  if (!Number.isFinite(sms.amount) || sms.amount <= 0) {
    return {
      ok: false,
      escalationReason: 'TRUST_FLAG_ANOMALY',
      reason: 'Invalid SMS amount received',
    };
  }
  if (sms.amount < baseAmount - 0.001) {
    return {
      ok: false,
      escalationReason: 'UNDERPAID_AMOUNT',
      reason: `Underpaid amount: received ৳${sms.amount}, minimum base ৳${baseAmount}`,
    };
  }

  let matchType: MatchType | null = null;
  if (Math.abs(sms.amount - uniqueAmount) < 0.001) {
    matchType = 'EXACT_UNIQUE';
  } else if (Math.abs(sms.amount - baseAmount) < 0.001) {
    if (merchant.allowBaseAmountFallback) {
      matchType = 'BASE_AMOUNT_FALLBACK';
    } else {
      return {
        ok: false,
        escalationReason: 'UNDERPAID_AMOUNT',
        reason: `Base amount fallback disabled: received ৳${sms.amount}, exact unique ৳${uniqueAmount} required`,
      };
    }
  } else if (sms.amount > uniqueAmount + 0.001) {
    // Allow any overpaid amount (e.g. +৳1, +৳2, +৳10, +৳100) to auto-verify when provider & TrxID match
    matchType = 'OVERPAID';
  } else {
    return {
      ok: false,
      escalationReason: 'UNDERPAID_AMOUNT',
      reason: `Partial amount mismatch: received ৳${sms.amount}, expected unique ৳${uniqueAmount}`,
    };
  }

  // F5: Freshness Window ([session.createdAt - 30 min, now + 5 min] and < 24h old)
  const smsMs = sms.smsReceivedAt.getTime();
  const nowMs = now.getTime();
  const minAllowedMs = sessionCreatedAt.getTime() - FRESHNESS_BEFORE_SESSION_MS;
  const maxAllowedMs = nowMs + FRESHNESS_FUTURE_SKEW_MS;
  const maxAgeMs = nowMs - FRESHNESS_MAX_AGE_MS;

  if (smsMs < minAllowedMs || smsMs > maxAllowedMs || smsMs < maxAgeMs) {
    return {
      ok: false,
      escalationReason: 'STALE_SMS_TIMESTAMP',
      reason: 'SMS timestamp falls outside allowed freshness window',
    };
  }

  return { ok: true, matchType };
}

/**
 * Factor 6: Atomically claims an SMS ledger row, records global TrxID consumption,
 * and transitions the payment intent (if present) using stateVersion CAS.
 */
export async function executeAtomicVerificationCas(
  db: AppDb,
  params: {
    merchantId: string;
    smsId: string;
    trxId: string;
    provider: MfsProvider;
    matchType: MatchType;
    externalRefId: string;
    paymentIntent?: PaymentIntentRecord | null;
    resolutionSource: ResolutionSource;
    submittedSender?: string;
    paidAmount?: number;
    receiptAssetId?: string | null;
    receiptUrl?: string | null;
    deviceOnlineAtSubmit?: boolean | null;
    now?: Date;
  }
): Promise<PaymentIntentRecord | null> {
  const now = params.now ?? new Date();
  const normalizedTrxId = params.trxId.trim().toUpperCase();

  // Check consumed_trx_ids first
  const existingConsumed = await db
    .select()
    .from(consumedTrxIds)
    .where(and(eq(consumedTrxIds.merchantId, params.merchantId), eq(consumedTrxIds.trxId, normalizedTrxId)))
    .limit(1);

  if (existingConsumed[0]) {
    throw new ConflictError(`Transaction ID '${normalizedTrxId}' has already been consumed`);
  }

  // Atomic CAS on sms_ledger
  const claimedSms = await db
    .update(smsLedger)
    .set({
      status: 'VERIFIED',
      matchType: params.matchType,
      externalOrderId: params.externalRefId,
      paymentIntentId: params.paymentIntent?.id ?? null,
      verifiedAt: now,
    })
    .where(
      and(
        eq(smsLedger.id, params.smsId),
        eq(smsLedger.merchantId, params.merchantId),
        eq(smsLedger.status, 'UNCLAIMED'),
        isNull(smsLedger.trustFlag)
      )
    )
    .returning({ id: smsLedger.id });

  if (!claimedSms[0]) {
    throw new ConflictError(`SMS ledger row '${params.smsId}' is no longer unclaimed or has a trust flag`);
  }

  // Insert into consumed_trx_ids (PK enforces global single-use across Auto & Manual modes)
  try {
    await db.insert(consumedTrxIds).values({
      merchantId: params.merchantId,
      trxId: normalizedTrxId,
      provider: params.provider,
      paymentIntentId: params.paymentIntent?.id ?? null,
      externalRefId: params.externalRefId,
      resolutionSource: params.resolutionSource,
      consumedAt: now,
    });
  } catch {
    // Revert sms_ledger claim if consumed_trx_ids PK race occurred
    await db
      .update(smsLedger)
      .set({
        status: 'UNCLAIMED',
        matchType: null,
        externalOrderId: null,
        paymentIntentId: null,
        verifiedAt: null,
      })
      .where(eq(smsLedger.id, params.smsId));
    throw new ConflictError(`Transaction ID '${normalizedTrxId}' was concurrently consumed`);
  }

  if (!params.paymentIntent) {
    return null;
  }

  const updatedIntents = await db
    .update(paymentIntents)
    .set({
      status: 'VERIFIED',
      provider: params.provider,
      trxId: normalizedTrxId,
      ...(params.submittedSender ? { senderNumber: params.submittedSender } : {}),
      ...(params.paidAmount !== undefined ? { paidAmount: params.paidAmount } : {}),
      ...(params.receiptAssetId !== undefined ? { receiptAssetId: params.receiptAssetId } : {}),
      ...(params.receiptUrl !== undefined ? { receiptUrl: params.receiptUrl } : {}),
      ...(params.deviceOnlineAtSubmit !== undefined
        ? { deviceOnlineAtSubmit: params.deviceOnlineAtSubmit }
        : {}),
      matchType: params.matchType,
      smsLedgerId: params.smsId,
      smsReconciliationState: 'RECONCILED',
      resolutionSource: params.resolutionSource,
      escalationReason: null,
      stateVersion: params.paymentIntent.stateVersion + 1,
      verifiedAt: now,
      resolvedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(paymentIntents.id, params.paymentIntent.id),
        eq(paymentIntents.stateVersion, params.paymentIntent.stateVersion),
        inArray(paymentIntents.status, ['OPEN', 'WAITING_FOR_SMS', 'MANUAL_REVIEW_REQUIRED'])
      )
    )
    .returning();

  if (!updatedIntents[0]) {
    await db
      .delete(consumedTrxIds)
      .where(and(eq(consumedTrxIds.merchantId, params.merchantId), eq(consumedTrxIds.trxId, normalizedTrxId)))
      .catch(() => {});
    await db
      .update(smsLedger)
      .set({
        status: 'UNCLAIMED',
        matchType: null,
        externalOrderId: null,
        paymentIntentId: null,
        verifiedAt: null,
      })
      .where(eq(smsLedger.id, params.smsId))
      .catch(() => {});
    throw new ConflictError('Payment intent state changed concurrently during verification');
  }

  return updatedIntents[0];
}

/**
 * Upserts a verified MFS payment into merchant_orders and closes active checkout_sessions.
 */
export interface PartialPaymentSummary {
  paymentPlan: string | null;
  totalOrderAmount: number | null;
  dueOnDelivery: number | null;
  walletAmountUsed: number;
  isPartial: boolean;
}

export interface VerifiedOrderSyncResult {
  paymentStatus: 'PAID' | 'PARTIALLY_PAID';
  prepaidAmount: number;
  dueAmount: number;
  totalOrderAmount: number | null;
  paymentPlan: string | null;
}

function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function toFiniteNonNegative(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

/**
 * Extracts partial prepayment / COD advance metadata from an intent or order metadata JSON string.
 */
export function extractPartialPaymentSummary(
  metadataJson: string | null | undefined,
  intentBaseAmount?: number
): PartialPaymentSummary {
  if (!metadataJson) {
    return {
      paymentPlan: null,
      totalOrderAmount: null,
      dueOnDelivery: null,
      walletAmountUsed: 0,
      isPartial: false,
    };
  }

  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(metadataJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        paymentPlan: null,
        totalOrderAmount: null,
        dueOnDelivery: null,
        walletAmountUsed: 0,
        isPartial: false,
      };
    }
    obj = parsed as Record<string, unknown>;
  } catch {
    return {
      paymentPlan: null,
      totalOrderAmount: null,
      dueOnDelivery: null,
      walletAmountUsed: 0,
      isPartial: false,
    };
  }

  const paymentPlan =
    typeof obj.paymentPlan === 'string' && obj.paymentPlan.trim()
      ? obj.paymentPlan.trim().toLowerCase()
      : null;
  const rawTotal = toFiniteNonNegative(obj.totalOrderAmount);
  const rawDue = toFiniteNonNegative(obj.dueOnDelivery ?? obj.dueAmount);
  const walletAmountUsed = roundMoney(toFiniteNonNegative(obj.walletAmountUsed) ?? 0);

  const isPlanPartial = paymentPlan === 'cod_advance' || paymentPlan === 'partial';
  const hasPositiveDue = rawDue !== null && rawDue > 0.01;
  const hasLargerTotal =
    rawTotal !== null &&
    intentBaseAmount !== undefined &&
    rawTotal > intentBaseAmount + walletAmountUsed + 0.01;

  const isPartial = isPlanPartial || hasPositiveDue || hasLargerTotal;

  let totalOrderAmount: number | null =
    rawTotal !== null && rawTotal > 0 ? roundMoney(rawTotal) : null;
  if (totalOrderAmount === null && isPartial && rawDue !== null && intentBaseAmount !== undefined) {
    totalOrderAmount = roundMoney(intentBaseAmount + walletAmountUsed + rawDue);
  }

  let dueOnDelivery: number | null = rawDue !== null ? roundMoney(rawDue) : null;
  if (
    dueOnDelivery === null &&
    isPartial &&
    totalOrderAmount !== null &&
    intentBaseAmount !== undefined
  ) {
    dueOnDelivery = Math.max(0, roundMoney(totalOrderAmount - walletAmountUsed - intentBaseAmount));
  }

  return {
    paymentPlan,
    totalOrderAmount,
    dueOnDelivery,
    walletAmountUsed,
    isPartial,
  };
}

/**
 * Computes authoritative prepaidAmount, dueAmount, and order paymentStatus for a verified payment.
 */
export function computeVerifiedOrderAmounts(params: {
  baseAmount: number;
  paidAmount: number;
  trxId?: string;
  metadataJson?: string | null;
  existingOrder?: {
    baseAmount: number;
    paymentStatus: string;
    prepaidAmount: number;
    dueAmount: number;
    trxId: string | null;
    metadataJson: string | null;
  } | null;
}): VerifiedOrderSyncResult {
  const effectivePaid = roundMoney(params.paidAmount);
  const effectiveBase = roundMoney(params.baseAmount);
  const summary = extractPartialPaymentSummary(
    params.metadataJson ?? params.existingOrder?.metadataJson,
    effectiveBase
  );

  if (summary.isPartial) {
    let total = summary.totalOrderAmount;
    if (total === null && summary.dueOnDelivery !== null) {
      total = roundMoney(summary.walletAmountUsed + effectiveBase + summary.dueOnDelivery);
    }
    if (
      total === null &&
      params.existingOrder &&
      params.existingOrder.baseAmount > effectivePaid + 0.01
    ) {
      total = roundMoney(params.existingOrder.baseAmount);
    }

    if (total !== null && total > 0) {
      const prepaidAmount = Math.min(total, roundMoney(summary.walletAmountUsed + effectivePaid));
      const dueAmount = Math.max(0, roundMoney(total - prepaidAmount));
      return {
        paymentStatus: dueAmount > 0.01 ? 'PARTIALLY_PAID' : 'PAID',
        prepaidAmount,
        dueAmount,
        totalOrderAmount: total,
        paymentPlan: summary.paymentPlan,
      };
    }
  }

  if (
    params.existingOrder &&
    params.existingOrder.paymentStatus === 'PARTIALLY_PAID' &&
    params.existingOrder.baseAmount > effectivePaid + 0.01
  ) {
    const total = roundMoney(params.existingOrder.baseAmount);
    const alreadyApplied =
      Boolean(params.trxId) && params.existingOrder.trxId === params.trxId;
    const prepaidAmount = alreadyApplied
      ? roundMoney(params.existingOrder.prepaidAmount || effectivePaid)
      : Math.min(
          total,
          roundMoney((params.existingOrder.prepaidAmount || 0) + effectivePaid)
        );
    const dueAmount = Math.max(0, roundMoney(total - prepaidAmount));
    return {
      paymentStatus: dueAmount > 0.01 ? 'PARTIALLY_PAID' : 'PAID',
      prepaidAmount,
      dueAmount,
      totalOrderAmount: total,
      paymentPlan: summary.paymentPlan ?? 'partial',
    };
  }

  return {
    paymentStatus: 'PAID',
    prepaidAmount: roundMoney(summary.walletAmountUsed + effectivePaid),
    dueAmount: 0,
    totalOrderAmount: summary.totalOrderAmount,
    paymentPlan: summary.paymentPlan,
  };
}

export async function syncVerifiedOrderAndSession(
  db: AppDb,
  params: {
    merchantId: string;
    projectId?: string | null;
    externalOrderId: string;
    paymentIntentId?: string | null;
    baseAmount: number;
    uniqueAmount: number;
    paidAmount: number;
    trxId: string;
    matchType: MatchType;
    customerEmail?: string | null;
    customerPhone?: string | null;
    metadataJson?: string | null;
  }
): Promise<VerifiedOrderSyncResult> {
  const now = new Date();

  await db
    .update(checkoutSessions)
    .set({ status: 'VERIFIED' })
    .where(
      and(
        eq(checkoutSessions.merchantId, params.merchantId),
        eq(checkoutSessions.externalOrderId, params.externalOrderId),
        inArray(checkoutSessions.status, ['OPEN', 'SUBMITTED', 'ESCALATED'])
      )
    );

  const existingOrder = await db
    .select()
    .from(merchantOrders)
    .where(
      and(
        eq(merchantOrders.merchantId, params.merchantId),
        eq(merchantOrders.externalOrderId, params.externalOrderId)
      )
    )
    .limit(1);

  let effectiveMetadataJson = params.metadataJson;
  if (effectiveMetadataJson === undefined && params.paymentIntentId) {
    const intentRows = await db
      .select({ metadataJson: paymentIntents.metadataJson })
      .from(paymentIntents)
      .where(
        and(
          eq(paymentIntents.merchantId, params.merchantId),
          eq(paymentIntents.id, params.paymentIntentId)
        )
      )
      .limit(1);
    effectiveMetadataJson = intentRows[0]?.metadataJson ?? null;
  }

  const amounts = computeVerifiedOrderAmounts({
    baseAmount: params.baseAmount,
    paidAmount: params.paidAmount,
    trxId: params.trxId,
    metadataJson: effectiveMetadataJson,
    existingOrder: existingOrder[0] ?? null,
  });

  if (existingOrder[0]) {
    await db
      .update(merchantOrders)
      .set({
        ...(params.paymentIntentId ? { paymentIntentId: params.paymentIntentId } : {}),
        ...(params.projectId && !existingOrder[0].projectId ? { projectId: params.projectId } : {}),
        paymentStatus: amounts.paymentStatus,
        paidAmount: params.paidAmount,
        prepaidAmount: amounts.prepaidAmount,
        dueAmount: amounts.dueAmount,
        uniqueAmount: params.uniqueAmount,
        trxId: params.trxId,
        matchType: params.matchType,
        updatedAt: now,
      })
      .where(eq(merchantOrders.id, existingOrder[0].id));
  } else {
    await db.insert(merchantOrders).values({
      id: `ord_${generateSecureToken(12)}`,
      merchantId: params.merchantId,
      projectId: params.projectId ?? null,
      paymentIntentId: params.paymentIntentId ?? null,
      externalOrderId: params.externalOrderId,
      customerEmail: params.customerEmail || null,
      customerPhone: params.customerPhone || null,
      paymentMethod: amounts.paymentPlan === 'cod_advance' ? 'COD' : 'ORBIT_MFS',
      paymentStatus: amounts.paymentStatus,
      orderStatus: 'CONFIRMED',
      baseAmount: amounts.totalOrderAmount ?? params.baseAmount,
      uniqueAmount: params.uniqueAmount,
      paidAmount: params.paidAmount,
      prepaidAmount: amounts.prepaidAmount,
      dueAmount: amounts.dueAmount,
      trxId: params.trxId,
      matchType: params.matchType,
      metadataJson: effectiveMetadataJson ?? null,
      createdAt: now,
      updatedAt: now,
    });
  }

  return amounts;
}

export function parseDisplayMetadata(
  displayJson: string | null | undefined,
  fallbackAppName: string,
  externalRefId: string
): DisplayPayload {
  if (!displayJson) {
    return {
      appName: fallbackAppName,
      referenceLabel: 'Order',
      title: `Payment #${externalRefId}`,
    };
  }
  try {
    const parsed = JSON.parse(displayJson) as DisplayPayload;
    return {
      appName: parsed.appName || fallbackAppName,
      appDomain: parsed.appDomain,
      category: parsed.category,
      referenceLabel: parsed.referenceLabel || 'Order',
      referenceValue: parsed.referenceValue,
      title: parsed.title || `Payment #${externalRefId}`,
      subtitle: parsed.subtitle,
      highlights: Array.isArray(parsed.highlights) ? parsed.highlights : undefined,
      adminDeepLink: parsed.adminDeepLink,
    };
  } catch {
    return {
      appName: fallbackAppName,
      referenceLabel: 'Order',
      title: `Payment #${externalRefId}`,
    };
  }
}

const UUID_LIKE_REF_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:-r\d+)?$/i;

/**
 * Resolves a human-friendly order/invoice identifier for notifications when externalRefId is a raw UUID.
 */
export function resolveDisplayReferenceValue(
  display: DisplayPayload | null | undefined,
  metadataJson?: string | null
): string | undefined {
  const cleanCandidate = (raw: unknown): string | undefined => {
    if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
    const val = String(raw).trim();
    if (!val || UUID_LIKE_REF_REGEX.test(val)) return undefined;
    return val;
  };

  const direct = cleanCandidate(display?.referenceValue);
  if (direct) return direct;

  if (metadataJson) {
    try {
      const meta = JSON.parse(metadataJson) as Record<string, unknown>;
      for (const key of ['invoiceId', 'orderNumber', 'orderNo', 'invoiceNo', 'receiptNo']) {
        const hit = cleanCandidate(meta?.[key]);
        if (hit) return hit;
      }
    } catch {
      // Ignore malformed metadata JSON
    }
  }

  if (Array.isArray(display?.highlights)) {
    for (const h of display.highlights) {
      if (h && /invoice|order|ticket|ref/i.test(String(h.label || ''))) {
        const hit = cleanCandidate(h.value);
        if (hit) return hit;
      }
    }
  }

  return undefined;
}

export function parseActionsList(actionsJson: string | null | undefined): DynamicPushAction[] {
  if (!actionsJson) return [];
  try {
    const parsed = JSON.parse(actionsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((a) => a && typeof a.id === 'string' && typeof a.label === 'string');
  } catch {
    return [];
  }
}
