import { eq, and, desc, sql, gte, inArray, isNull, isNotNull, or } from 'drizzle-orm';
import type { Context } from 'hono';
import type { AppDb } from '../../db/client';
import {
  checkoutSessions,
  consumedTrxIds,
  merchants,
  merchantDevices,
  merchantOrders,
  paymentIntents,
  smsLedger,
  verificationQueue,
  type MerchantRecord,
  type MerchantOrderRecord,
  type MfsProvider,
  type AccountMode,
  type AccountType,
  type SmsLedgerRecord,
  type VerificationMode,
} from '../../db/schema';
import { generateSecureToken, hashDeviceApiKey } from '../../shared/crypto';
import { safeWaitUntil } from '../../shared/middleware';
import { sanitizePhoneNumber } from '../../shared/parsers/mfs';
import { evaluateSmsTrust } from '../../shared/sms-trust';
import { getBdMonthBounds, normEpochSecSql } from '../../shared/time-bd';
import type { AppContextEnv, Env } from '../../shared/types';
import {
  buildEscalationSummary,
  computeDeviceOnlineStatus,
  evaluateSixFactors,
  executeAtomicVerificationCas,
  parseActionsList,
  parseDisplayMetadata,
  resolveDisplayReferenceValue,
  syncVerifiedOrderAndSession,
  type EscalationSummary,
} from '../payments/verification.engine';
import {
  enrichWalletRecord,
  getWalletsOverview,
  incrementWalletVolume,
  isPlaceholderWalletNumber,
  listMerchantDevicesSummary,
  listWallets,
  type ConnectedDeviceSummary,
  type EnrichedWalletRecord,
} from '../wallets/wallets.service';
import {
  dispatchWebhook,
  sendDynamicPushToMerchantDevices,
  sendTelegramOfficeAlert,
} from '../webhooks/webhook.dispatcher';
import {
  hasPaymentInvoiceEmailBeenSent,
  notifyPaymentVerifiedInvoiceEmail,
  resolveCustomerEmailForOrder,
} from '../notifications/payment-email.service';
import { emitMerchantRealtimeEvent } from '../realtime/realtime.service';
import {
  isReceiverAllowedForProject,
  resolveProjectDispatchContext,
} from '../projects/projects.service';
import type { IngestMessageDTO, PreflightCheckDTO } from './device.schema';

export interface IngestBatchResult {
  ingestedCount: number;
  autoVerifiedCount: number;
  flaggedCount: number;
  verifiedTrxIds: string[];
}

export interface SyncVerifiedItem {
  trxId: string;
  externalOrderId: string;
  verifiedAt: string;
  amount: number;
  provider: MfsProvider;
}

export interface SyncReviewIntentItem {
  id: string;
  externalRefId: string;
  provider: string;
  amount: number;
  baseAmount: number;
  uniqueAmount: number;
  status: string;
  trxId: string;
  escalationReason: string;
  escalationSummary: EscalationSummary | null;
  title: string;
  updatedAt: string;
}

export interface DeviceSyncResult {
  serverTime: number;
  verified: SyncVerifiedItem[];
  orders: MerchantOrderRecord[];
  reviewIntents: SyncReviewIntentItem[];
  pendingConfirmationCount: number;
}

export interface DeviceStatsResult {
  merchantId: string;
  storeName: string;
  isOnline: boolean;
  lastSeenAt: Date | null;
  activeSockets: number;
  onlineDeviceCount: number;
  totalDeviceCount: number;
  totalVerifiedVolume: number;
  verifiedCount: number;
  unclaimedCount: number;
  pendingQueueCount: number;
  currentMonthKey: string;
  lastMonthKey: string;
  lastMonthVerifiedVolume: number;
  lastMonthVerifiedCount: number;
  allTimeVerifiedVolume: number;
  allTimeVerifiedCount: number;
  recentTransactions: SmsLedgerRecord[];
  devices: ConnectedDeviceSummary[];
  wallets: EnrichedWalletRecord[];
}

/**
 * Ingests a batch of incoming MFS SMS messages from any connected Android companion device.
 * Enforces anti-spoofing trust, attributes device & SIM slot telemetry, reconciles late SMS
 * on manually approved intents silently, and runs 6-factor validation + atomic CAS on waiting payments.
 */
export async function ingestDeviceSmsBatch(
  db: AppDb,
  merchant: MerchantRecord,
  messages: IngestMessageDTO[],
  fcmServerKeyOrEnv?: string | Env,
  ctx?: Context<AppContextEnv>,
  deviceId?: string
): Promise<IngestBatchResult> {
  const env = typeof fcmServerKeyOrEnv === 'string' ? undefined : fcmServerKeyOrEnv;
  let ingestedCount = 0;
  let autoVerifiedCount = 0;
  let flaggedCount = 0;
  const verifiedTrxIdsSet = new Set<string>();

  // Batch-prefetch existing sms_ledger and consumed_trx_ids rows in 2 D1 queries
  // instead of 2*N queries to stay safely within Cloudflare Workers Free 50-subrequest limit.
  const uniqueTrxIds = Array.from(
    new Set(messages.map((m) => m.trxId.trim().toUpperCase()).filter(Boolean))
  );
  const existingTrxSet = new Set<string>();
  const consumedByTrxMap = new Map<string, typeof consumedTrxIds.$inferSelect>();

  if (uniqueTrxIds.length > 0) {
    const [existingRows, consumedBatchRows] = await Promise.all([
      db
        .select({ trxId: smsLedger.trxId, status: smsLedger.status })
        .from(smsLedger)
        .where(and(eq(smsLedger.merchantId, merchant.id), inArray(smsLedger.trxId, uniqueTrxIds))),
      db
        .select()
        .from(consumedTrxIds)
        .where(
          and(
            eq(consumedTrxIds.merchantId, merchant.id),
            inArray(consumedTrxIds.trxId, uniqueTrxIds)
          )
        ),
    ]);
    for (const row of existingRows) {
      existingTrxSet.add(row.trxId);
      if (row.status === 'VERIFIED' || row.status === 'MANUAL_VERIFIED') {
        verifiedTrxIdsSet.add(row.trxId);
      }
    }
    for (const row of consumedBatchRows) consumedByTrxMap.set(row.trxId, row);
  }

  for (const msg of messages) {
    const normalizedTrxId = msg.trxId.trim().toUpperCase();
    const normalizedSender = sanitizePhoneNumber(msg.senderNumber, msg.provider);
    const receivedAtDate = msg.receivedAt ? new Date(msg.receivedAt) : new Date();
    const source = msg.source ?? 'SMS';
    const smsSender = msg.smsSender?.trim() || null;

    const normalizedReceiver = msg.receiverNumber
      ? sanitizePhoneNumber(msg.receiverNumber, msg.provider)
      : null;

    if (existingTrxSet.has(normalizedTrxId)) {
      continue;
    }
    existingTrxSet.add(normalizedTrxId);

    const trustFlag = evaluateSmsTrust({
      provider: msg.provider,
      trxId: normalizedTrxId,
      amount: msg.amount,
      rawSms: msg.rawSms,
      smsSender,
      source,
    });

    const ledgerId = `sms_${generateSecureToken(16)}`;

    // Check if TrxID was already manually approved prior to SMS arrival
    const consumedRow = consumedByTrxMap.get(normalizedTrxId);

    if (consumedRow) {
      const linkedIntentRows = consumedRow.paymentIntentId
        ? await db
            .select()
            .from(paymentIntents)
            .where(eq(paymentIntents.id, consumedRow.paymentIntentId))
            .limit(1)
        : [];
      const linkedIntent = linkedIntentRows[0];

      await db.insert(smsLedger).values({
        id: ledgerId,
        merchantId: merchant.id,
        provider: msg.provider,
        trxId: normalizedTrxId,
        amount: msg.amount,
        senderNumber: normalizedSender,
        rawSms: msg.rawSms,
        status: 'MANUAL_VERIFIED',
        matchType: 'MANUAL_VERIFIED',
        externalOrderId: linkedIntent?.externalRefId ?? consumedRow.externalRefId ?? null,
        paymentIntentId: linkedIntent?.id ?? consumedRow.paymentIntentId ?? null,
        deviceId: deviceId ?? null,
        simSlotIndex: msg.simSlotIndex ?? null,
        receiverNumber: normalizedReceiver,
        smsReceivedAt: receivedAtDate,
        verifiedAt: linkedIntent?.verifiedAt ?? new Date(),
        smsSender,
        source,
        trustFlag,
      });

      if (linkedIntent && linkedIntent.smsReconciliationState === 'PENDING_LATE_SMS') {
        await db
          .update(paymentIntents)
          .set({
            smsLedgerId: ledgerId,
            smsReconciliationState: trustFlag ? 'MISMATCH' : 'RECONCILED',
            updatedAt: new Date(),
          })
          .where(eq(paymentIntents.id, linkedIntent.id));
      }

      if (linkedIntent && linkedIntent.status === 'VERIFIED' && env) {
        const alreadySent = await hasPaymentInvoiceEmailBeenSent(
          db,
          merchant.id,
          linkedIntent.externalRefId
        );
        if (!alreadySent) {
          const resolvedCustomer = await resolveCustomerEmailForOrder(db, {
            merchantId: merchant.id,
            externalRefId: linkedIntent.externalRefId,
            paymentIntentId: linkedIntent.id,
            customerJson: linkedIntent.customerJson,
          });
          if (resolvedCustomer.email) {
            const dispatchCtx = await resolveProjectDispatchContext(
              db,
              merchant,
              linkedIntent.projectId,
              linkedIntent.callbackUrl
            );
            const display = parseDisplayMetadata(
              linkedIntent.displayJson,
              dispatchCtx.effective.appName,
              linkedIntent.externalRefId
            );
            safeWaitUntil(
              ctx,
              notifyPaymentVerifiedInvoiceEmail(db, env, {
                merchantId: merchant.id,
                storeName: display.appName || dispatchCtx.effective.appName,
                externalRefId: linkedIntent.externalRefId,
                paymentIntentId: linkedIntent.id,
                customerEmail: resolvedCustomer.email,
                customerName: resolvedCustomer.name,
                customerPhone: resolvedCustomer.phone || linkedIntent.senderNumber,
                baseAmount: linkedIntent.baseAmount,
                uniqueAmount: linkedIntent.uniqueAmount,
                paidAmount: linkedIntent.paidAmount ?? msg.amount,
                offsetCents: Math.round((linkedIntent.uniqueAmount - linkedIntent.baseAmount) * 100),
                provider: linkedIntent.provider ?? msg.provider,
                trxId: linkedIntent.trxId ?? normalizedTrxId,
                senderNumber: linkedIntent.senderNumber ?? normalizedSender,
                matchType: linkedIntent.matchType ?? 'MANUAL_VERIFIED',
                resolutionSource: linkedIntent.resolutionSource ?? 'LATE_SMS_RECONCILED',
                verifiedAt: linkedIntent.verifiedAt ?? new Date(),
              })
            );
          }
        }
      }

      ingestedCount++;
      verifiedTrxIdsSet.add(normalizedTrxId);
      continue;
    }

    const insertedLedgerRows = await db
      .insert(smsLedger)
      .values({
        id: ledgerId,
        merchantId: merchant.id,
        provider: msg.provider,
        trxId: normalizedTrxId,
        amount: msg.amount,
        senderNumber: normalizedSender,
        rawSms: msg.rawSms,
        status: 'UNCLAIMED',
        deviceId: deviceId ?? null,
        simSlotIndex: msg.simSlotIndex ?? null,
        receiverNumber: normalizedReceiver,
        smsReceivedAt: receivedAtDate,
        smsSender,
        source,
        trustFlag,
      })
      .returning();

    ingestedCount++;
    const ledgerRow = insertedLedgerRows[0];

    if (trustFlag !== null) {
      flaggedCount++;
      emitMerchantRealtimeEvent(
        env,
        'SMS_FLAGGED',
        {
          trxId: normalizedTrxId,
          provider: msg.provider,
          flag: trustFlag,
        },
        merchant.id,
        ctx
      );

      // Escalate any waiting intent/queue item matching this TrxID to MANUAL_REVIEW_REQUIRED
      const waitingQueueRows = await db
        .select()
        .from(verificationQueue)
        .where(
          and(
            eq(verificationQueue.merchantId, merchant.id),
            eq(verificationQueue.submittedTrxId, normalizedTrxId),
            eq(verificationQueue.status, 'WAITING_FOR_SMS')
          )
        )
        .limit(1);

      const waitingQ = waitingQueueRows[0];
      if (waitingQ) {
        const now = new Date();
        await db
          .update(verificationQueue)
          .set({
            status: 'MANUAL_REVIEW_REQUIRED',
            escalationReason: 'TRUST_FLAG_ANOMALY',
            escalatedAt: now,
          })
          .where(eq(verificationQueue.id, waitingQ.id));

        if (waitingQ.paymentIntentId) {
          await db
            .update(paymentIntents)
            .set({
              status: 'MANUAL_REVIEW_REQUIRED',
              escalationReason: 'TRUST_FLAG_ANOMALY',
              smsLedgerId: ledgerId,
              trustFlag,
              stateVersion: sql`${paymentIntents.stateVersion} + 1`,
              updatedAt: now,
            })
            .where(
              and(
                eq(paymentIntents.id, waitingQ.paymentIntentId),
                inArray(paymentIntents.status, ['OPEN', 'WAITING_FOR_SMS', 'MANUAL_REVIEW_REQUIRED'])
              )
            );
        }

        await db
          .update(checkoutSessions)
          .set({ status: 'ESCALATED' })
          .where(
            and(
              eq(checkoutSessions.merchantId, merchant.id),
              eq(checkoutSessions.externalOrderId, waitingQ.externalOrderId),
              inArray(checkoutSessions.status, ['OPEN', 'SUBMITTED'])
            )
          );
      }

      continue;
    }

    // Always allow auto-matching waiting or grace-period-expired queue entries
    // even if the grace period expired days ago or admin/user is offline.
    const eligibleStatuses = ['WAITING_FOR_SMS', 'MANUAL_REVIEW_REQUIRED'] as const;

    const pendingMatches = await db
      .select()
      .from(verificationQueue)
      .where(
        and(
          eq(verificationQueue.merchantId, merchant.id),
          eq(verificationQueue.submittedTrxId, normalizedTrxId),
          inArray(verificationQueue.status, [...eligibleStatuses])
        )
      )
      .orderBy(desc(verificationQueue.createdAt))
      .limit(1);

    const pendingQueueRecord = pendingMatches[0];
    if (!pendingQueueRecord || !ledgerRow) {
      continue;
    }

    if (
      pendingQueueRecord.status === 'MANUAL_REVIEW_REQUIRED' &&
      pendingQueueRecord.escalationReason !== 'GRACE_PERIOD_EXCEEDED' &&
      pendingQueueRecord.escalationReason !== 'DEVICE_OFFLINE_IMMEDIATE'
    ) {
      continue;
    }

    const intentRows = pendingQueueRecord.paymentIntentId
      ? await db
          .select()
          .from(paymentIntents)
          .where(eq(paymentIntents.id, pendingQueueRecord.paymentIntentId))
          .limit(1)
      : await db
          .select()
          .from(paymentIntents)
          .where(
            and(
              eq(paymentIntents.merchantId, merchant.id),
              eq(paymentIntents.externalRefId, pendingQueueRecord.externalOrderId)
            )
          )
          .limit(1);

    const intent = intentRows[0];
    if (intent && intent.verificationMode === 'PURE_MANUAL') {
      continue;
    }
    if (intent && !['WAITING_FOR_SMS', 'MANUAL_REVIEW_REQUIRED'].includes(intent.status)) {
      continue;
    }

    const effectiveBaseAmount =
      intent?.baseAmount ?? pendingQueueRecord.baseAmount ?? pendingQueueRecord.expectedAmount;
    const effectiveUniqueAmount =
      intent?.uniqueAmount ?? pendingQueueRecord.uniqueAmount ?? pendingQueueRecord.expectedAmount;
    const sessionCreatedAt = intent?.createdAt ?? pendingQueueRecord.createdAt;
    const verifiedTime = new Date();

    const sixFactor = evaluateSixFactors({
      sms: ledgerRow,
      merchant,
      submittedProvider: pendingQueueRecord.provider,
      submittedSender: pendingQueueRecord.submittedSender,
      baseAmount: effectiveBaseAmount,
      uniqueAmount: effectiveUniqueAmount,
      sessionCreatedAt,
      now: verifiedTime,
    });

    const targetProjectId = intent?.projectId ?? pendingQueueRecord.projectId ?? null;
    const receiverAllowed = sixFactor.ok
      ? await isReceiverAllowedForProject(
          db,
          merchant.id,
          targetProjectId,
          msg.provider,
          normalizedReceiver
        )
      : true;

    if (!sixFactor.ok || !receiverAllowed) {
      const escalationReason = !sixFactor.ok ? sixFactor.escalationReason : 'TRUST_FLAG_ANOMALY';
      const escalationDetail = !sixFactor.ok
        ? sixFactor.reason
        : 'SMS arrived on a SIM wallet not assigned to this project';

      await db
        .update(verificationQueue)
        .set({
          status: 'MANUAL_REVIEW_REQUIRED',
          escalationReason,
          escalatedAt: verifiedTime,
        })
        .where(eq(verificationQueue.id, pendingQueueRecord.id));

      if (intent) {
        await db
          .update(paymentIntents)
          .set({
            status: 'MANUAL_REVIEW_REQUIRED',
            escalationReason,
            smsLedgerId: ledgerId,
            trustFlag: ledgerRow.trustFlag,
            stateVersion: intent.stateVersion + 1,
            updatedAt: verifiedTime,
          })
          .where(
            and(
              eq(paymentIntents.id, intent.id),
              eq(paymentIntents.stateVersion, intent.stateVersion),
              inArray(paymentIntents.status, ['WAITING_FOR_SMS', 'MANUAL_REVIEW_REQUIRED'])
            )
          );
      }

      await db
        .update(checkoutSessions)
        .set({ status: 'ESCALATED' })
        .where(
          and(
            eq(checkoutSessions.merchantId, merchant.id),
            eq(checkoutSessions.externalOrderId, pendingQueueRecord.externalOrderId),
            inArray(checkoutSessions.status, ['OPEN', 'SUBMITTED'])
          )
        );

      const dispatchCtx = await resolveProjectDispatchContext(
        db,
        merchant,
        targetProjectId,
        intent?.callbackUrl
      );
      const display = parseDisplayMetadata(
        intent?.displayJson,
        dispatchCtx.effective.appName,
        pendingQueueRecord.externalOrderId
      );
      const actions = parseActionsList(intent?.actionsJson);

      safeWaitUntil(
        ctx,
        Promise.allSettled([
          dispatchWebhook(
            db,
            merchant,
            'payment.escalated_manual',
            {
              paymentIntentId: intent?.id ?? pendingQueueRecord.paymentIntentId,
              merchantId: merchant.id,
              projectId: targetProjectId,
              externalRefId: pendingQueueRecord.externalOrderId,
              externalOrderId: pendingQueueRecord.externalOrderId,
              provider: msg.provider,
              trxId: normalizedTrxId,
              baseAmount: effectiveBaseAmount,
              uniqueAmount: effectiveUniqueAmount,
              paidAmount: msg.amount,
              escalationReason,
              reason: escalationDetail,
              status: 'MANUAL_REVIEW_REQUIRED',
              callbackUrl: intent?.callbackUrl,
              escalatedAt: verifiedTime.getTime(),
            },
            1,
            undefined,
            dispatchCtx.targetUrlOverride,
            env,
            undefined,
            dispatchCtx.webhookOptions
          ),
          sendDynamicPushToMerchantDevices(db, env, merchant, {
            event: 'payment.escalated_manual',
            paymentIntentId: intent?.id,
            externalRefId: pendingQueueRecord.externalOrderId,
            referenceValue: resolveDisplayReferenceValue(display, intent?.metadataJson),
            appName: display.appName || dispatchCtx.effective.appName,
            appDomain: display.appDomain,
            category: display.category || intent?.vertical,
            referenceLabel: display.referenceLabel,
            title: `Manual Review (${escalationReason})`,
            subtitle: escalationDetail,
            amountFormatted: `৳${msg.amount}`,
            provider: msg.provider,
            paymentStatus: 'MANUAL_REVIEW_REQUIRED',
            adminDeepLink: display.adminDeepLink,
            actions,
          }),
          sendTelegramOfficeAlert(
            merchant,
            `⚠️ Payment Escalated [${display.appName || dispatchCtx.effective.appName}]\nRef: ${pendingQueueRecord.externalOrderId}\nReason: ${escalationReason}\n${escalationDetail}`,
            dispatchCtx.project
          ),
        ])
      );

      continue;
    }

    const isLateAuto = pendingQueueRecord.status === 'MANUAL_REVIEW_REQUIRED';
    const resolutionSource = isLateAuto ? 'LATE_SMS_AUTO' : 'AUTO_SMS';

    try {
      const updatedIntent = await executeAtomicVerificationCas(db, {
        merchantId: merchant.id,
        smsId: ledgerId,
        trxId: normalizedTrxId,
        provider: msg.provider,
        matchType: sixFactor.matchType,
        externalRefId: pendingQueueRecord.externalOrderId,
        paymentIntent: intent ?? null,
        resolutionSource,
        submittedSender: normalizedSender || pendingQueueRecord.submittedSender,
        paidAmount: msg.amount,
        now: verifiedTime,
      });

      await db
        .update(verificationQueue)
        .set({ status: 'MATCHED', resolvedAt: verifiedTime })
        .where(eq(verificationQueue.id, pendingQueueRecord.id));

      const syncResult = await syncVerifiedOrderAndSession(db, {
        merchantId: merchant.id,
        projectId: targetProjectId,
        externalOrderId: pendingQueueRecord.externalOrderId,
        paymentIntentId: intent?.id ?? pendingQueueRecord.paymentIntentId,
        baseAmount: effectiveBaseAmount,
        uniqueAmount: effectiveUniqueAmount,
        paidAmount: msg.amount,
        trxId: normalizedTrxId,
        matchType: sixFactor.matchType,
        customerEmail: pendingQueueRecord.customerEmail,
        customerPhone: normalizedSender || pendingQueueRecord.submittedSender,
        metadataJson: updatedIntent?.metadataJson ?? intent?.metadataJson,
      });

      await incrementWalletVolume(
        db,
        merchant.id,
        msg.provider,
        msg.amount,
        normalizedReceiver ?? undefined,
        { merchant, env }
      );

      const resolvedCustomer = await resolveCustomerEmailForOrder(db, {
        merchantId: merchant.id,
        externalRefId: pendingQueueRecord.externalOrderId,
        paymentIntentId: intent?.id ?? pendingQueueRecord.paymentIntentId,
        candidates: [pendingQueueRecord.customerEmail],
        customerJson: intent?.customerJson,
      });

      const dispatchCtx = await resolveProjectDispatchContext(
        db,
        merchant,
        targetProjectId,
        intent?.callbackUrl
      );
      const display = parseDisplayMetadata(
        intent?.displayJson,
        dispatchCtx.effective.appName,
        pendingQueueRecord.externalOrderId
      );
      const actions = parseActionsList(intent?.actionsJson);

      const webhookPayload = {
        paymentIntentId: intent?.id ?? pendingQueueRecord.paymentIntentId,
        merchantId: merchant.id,
        projectId: targetProjectId,
        externalRefId: pendingQueueRecord.externalOrderId,
        externalOrderId: pendingQueueRecord.externalOrderId,
        vertical: intent?.vertical ?? 'ecommerce',
        provider: msg.provider,
        trxId: normalizedTrxId,
        amount: msg.amount,
        baseAmount: effectiveBaseAmount,
        uniqueAmount: effectiveUniqueAmount,
        paidAmount: msg.amount,
        prepaidAmount: syncResult.prepaidAmount,
        dueAmount: syncResult.dueAmount,
        orderPaymentStatus: syncResult.paymentStatus,
        ...(syncResult.totalOrderAmount !== null
          ? { totalOrderAmount: syncResult.totalOrderAmount }
          : {}),
        ...(syncResult.paymentPlan ? { paymentPlan: syncResult.paymentPlan } : {}),
        matchType: sixFactor.matchType,
        senderNumber: normalizedSender,
        resolutionSource,
        stateVersion: updatedIntent?.stateVersion ?? (intent ? intent.stateVersion + 1 : 1),
        status: 'VERIFIED',
        callbackUrl: intent?.callbackUrl,
        verifiedAt: verifiedTime.getTime(),
      };

      const partialSuffix = syncResult.dueAmount > 0.01 ? ` • Due ৳${syncResult.dueAmount}` : '';

      safeWaitUntil(
        ctx,
        Promise.allSettled([
          dispatchWebhook(
            db,
            merchant,
            'payment.verified',
            webhookPayload,
            1,
            undefined,
            dispatchCtx.targetUrlOverride,
            env,
            undefined,
            dispatchCtx.webhookOptions
          ),
          sendDynamicPushToMerchantDevices(db, env, merchant, {
            event: 'payment.verified',
            paymentIntentId: intent?.id,
            externalRefId: pendingQueueRecord.externalOrderId,
            referenceValue: resolveDisplayReferenceValue(display, intent?.metadataJson),
            appName: display.appName || dispatchCtx.effective.appName,
            appDomain: display.appDomain,
            category: display.category || intent?.vertical,
            referenceLabel: display.referenceLabel,
            title: isLateAuto ? 'Late SMS Auto-Verified' : 'Auto-Reconciliation Match',
            subtitle: `${display.subtitle || `TrxID ${normalizedTrxId}`}${partialSuffix}`,
            amountFormatted: `৳${msg.amount}`,
            provider: msg.provider,
            paymentStatus: 'VERIFIED',
            adminDeepLink: display.adminDeepLink,
            actions,
            extraData: {
              prepaidAmount: String(syncResult.prepaidAmount),
              dueAmount: String(syncResult.dueAmount),
              orderPaymentStatus: syncResult.paymentStatus,
              ...(syncResult.paymentPlan ? { paymentPlan: syncResult.paymentPlan } : {}),
            },
          }),
          sendTelegramOfficeAlert(
            merchant,
            `✅ Reconciled [${display.appName || dispatchCtx.effective.appName}]\nRef: ${pendingQueueRecord.externalOrderId}\nAmount: ৳${msg.amount}${syncResult.dueAmount > 0.01 ? ` (Prepaid ৳${syncResult.prepaidAmount} • Due ৳${syncResult.dueAmount})` : ''} (${msg.provider})\nTrxID: ${normalizedTrxId}`,
            dispatchCtx.project
          ),
          ...(resolvedCustomer.email && env
            ? [
                notifyPaymentVerifiedInvoiceEmail(db, env, {
                  merchantId: merchant.id,
                  storeName: display.appName || dispatchCtx.effective.appName,
                  externalRefId: pendingQueueRecord.externalOrderId,
                  paymentIntentId: intent?.id ?? pendingQueueRecord.paymentIntentId,
                  customerEmail: resolvedCustomer.email,
                  customerName: resolvedCustomer.name,
                  customerPhone:
                    resolvedCustomer.phone || normalizedSender || pendingQueueRecord.submittedSender,
                  baseAmount: effectiveBaseAmount,
                  uniqueAmount: effectiveUniqueAmount,
                  paidAmount: msg.amount,
                  offsetCents: Math.round((effectiveUniqueAmount - effectiveBaseAmount) * 100),
                  provider: msg.provider,
                  trxId: normalizedTrxId,
                  senderNumber: normalizedSender,
                  matchType: sixFactor.matchType,
                  resolutionSource,
                  verifiedAt: verifiedTime,
                }),
              ]
            : []),
        ])
      );

      emitMerchantRealtimeEvent(
        env,
        'PAYMENT_VERIFIED',
        {
          paymentIntentId: intent?.id ?? pendingQueueRecord.paymentIntentId,
          orderId: pendingQueueRecord.externalOrderId,
          trxId: normalizedTrxId,
          amount: msg.amount,
          baseAmount: effectiveBaseAmount,
          uniqueAmount: effectiveUniqueAmount,
          matchType: sixFactor.matchType,
          provider: msg.provider,
        },
        merchant.id,
        ctx
      );

      autoVerifiedCount++;
      verifiedTrxIdsSet.add(normalizedTrxId);
    } catch (err) {
      console.warn('[Device Reconciler CAS Skip]:', err);
    }
  }

  if (ingestedCount > 0 && autoVerifiedCount === 0) {
    emitMerchantRealtimeEvent(
      env,
      'TRANSACTION_NEW',
      {
        merchantId: merchant.id,
        ingestedCount,
        autoVerifiedCount,
        flaggedCount,
        timestamp: new Date().toISOString(),
      },
      merchant.id,
      ctx
    );
  }

  return {
    ingestedCount,
    autoVerifiedCount,
    flaggedCount,
    verifiedTrxIds: Array.from(verifiedTrxIdsSet),
  };
}

/**
 * Computes telemetry and transaction analytics for the device & dashboard in Asia/Dhaka (UTC+6).
 * Reconciles active wallet monthly volumes against verified ledger records so hero and SIM meters stay aligned.
 */
export async function getDeviceStats(
  db: AppDb,
  merchantId: string,
  env?: Env
): Promise<DeviceStatsResult> {
  const merchantRes = await db.select().from(merchants).where(eq(merchants.id, merchantId)).limit(1);
  const merchant = merchantRes[0];

  const bounds = getBdMonthBounds(new Date());
  const curStart = bounds.startEpochSec;
  const curEnd = bounds.endEpochSec;
  const prevStart = bounds.prevStartEpochSec;
  const prevEnd = bounds.prevEndEpochSec;

  const smsTsSec = normEpochSecSql(sql`COALESCE(${smsLedger.verifiedAt}, ${smsLedger.smsReceivedAt})`);
  const smsRecvSec = normEpochSecSql(smsLedger.smsReceivedAt);
  const intentTsSec = normEpochSecSql(
    sql`COALESCE(${paymentIntents.verifiedAt}, ${paymentIntents.resolvedAt}, ${paymentIntents.updatedAt})`
  );
  const intentAmt = sql`COALESCE(${paymentIntents.paidAmount}, ${paymentIntents.uniqueAmount}, ${paymentIntents.baseAmount})`;

  const [
    recentTransactions,
    smsAggResult,
    intentAggResult,
    curMonthSmsByWallet,
    curMonthIntentByProvider,
    pendingQueueResult,
    onlineStatus,
    walletsOverview,
  ] = await Promise.all([
    db
      .select()
      .from(smsLedger)
      .where(eq(smsLedger.merchantId, merchantId))
      .orderBy(desc(smsLedger.smsReceivedAt))
      .limit(50),
    db
      .select({
        curStandaloneSum: sql<number>`COALESCE(SUM(CASE WHEN ${smsLedger.status} IN ('VERIFIED', 'MANUAL_VERIFIED') AND ${smsLedger.paymentIntentId} IS NULL AND ${smsTsSec} >= ${curStart} AND ${smsTsSec} < ${curEnd} THEN ${smsLedger.amount} ELSE 0 END), 0)`,
        curStandaloneCount: sql<number>`COALESCE(COUNT(CASE WHEN ${smsLedger.status} IN ('VERIFIED', 'MANUAL_VERIFIED') AND ${smsLedger.paymentIntentId} IS NULL AND ${smsTsSec} >= ${curStart} AND ${smsTsSec} < ${curEnd} THEN 1 END), 0)`,
        curUnclaimedCount: sql<number>`COALESCE(COUNT(CASE WHEN ${smsLedger.status} = 'UNCLAIMED' AND ${smsRecvSec} >= ${curStart} AND ${smsRecvSec} < ${curEnd} THEN 1 END), 0)`,
        prevStandaloneSum: sql<number>`COALESCE(SUM(CASE WHEN ${smsLedger.status} IN ('VERIFIED', 'MANUAL_VERIFIED') AND ${smsLedger.paymentIntentId} IS NULL AND ${smsTsSec} >= ${prevStart} AND ${smsTsSec} < ${prevEnd} THEN ${smsLedger.amount} ELSE 0 END), 0)`,
        prevStandaloneCount: sql<number>`COALESCE(COUNT(CASE WHEN ${smsLedger.status} IN ('VERIFIED', 'MANUAL_VERIFIED') AND ${smsLedger.paymentIntentId} IS NULL AND ${smsTsSec} >= ${prevStart} AND ${smsTsSec} < ${prevEnd} THEN 1 END), 0)`,
        allStandaloneSum: sql<number>`COALESCE(SUM(CASE WHEN ${smsLedger.status} IN ('VERIFIED', 'MANUAL_VERIFIED') AND ${smsLedger.paymentIntentId} IS NULL THEN ${smsLedger.amount} ELSE 0 END), 0)`,
        allStandaloneCount: sql<number>`COALESCE(COUNT(CASE WHEN ${smsLedger.status} IN ('VERIFIED', 'MANUAL_VERIFIED') AND ${smsLedger.paymentIntentId} IS NULL THEN 1 END), 0)`,
      })
      .from(smsLedger)
      .where(eq(smsLedger.merchantId, merchantId)),
    db
      .select({
        curSum: sql<number>`COALESCE(SUM(CASE WHEN ${intentTsSec} >= ${curStart} AND ${intentTsSec} < ${curEnd} THEN ${intentAmt} ELSE 0 END), 0)`,
        curCount: sql<number>`COALESCE(COUNT(CASE WHEN ${intentTsSec} >= ${curStart} AND ${intentTsSec} < ${curEnd} THEN 1 END), 0)`,
        prevSum: sql<number>`COALESCE(SUM(CASE WHEN ${intentTsSec} >= ${prevStart} AND ${intentTsSec} < ${prevEnd} THEN ${intentAmt} ELSE 0 END), 0)`,
        prevCount: sql<number>`COALESCE(COUNT(CASE WHEN ${intentTsSec} >= ${prevStart} AND ${intentTsSec} < ${prevEnd} THEN 1 END), 0)`,
        allSum: sql<number>`COALESCE(SUM(${intentAmt}), 0)`,
        allCount: sql<number>`COALESCE(COUNT(*), 0)`,
      })
      .from(paymentIntents)
      .where(and(eq(paymentIntents.merchantId, merchantId), eq(paymentIntents.status, 'VERIFIED'))),
    db
      .select({
        provider: smsLedger.provider,
        receiverNumber: smsLedger.receiverNumber,
        sumAmount: sql<number>`COALESCE(SUM(${smsLedger.amount}), 0)`,
      })
      .from(smsLedger)
      .where(
        and(
          eq(smsLedger.merchantId, merchantId),
          inArray(smsLedger.status, ['VERIFIED', 'MANUAL_VERIFIED']),
          sql`${smsTsSec} >= ${curStart} AND ${smsTsSec} < ${curEnd}`
        )
      )
      .groupBy(smsLedger.provider, smsLedger.receiverNumber),
    db
      .select({
        provider: paymentIntents.provider,
        sumAmount: sql<number>`COALESCE(SUM(${intentAmt}), 0)`,
      })
      .from(paymentIntents)
      .where(
        and(
          eq(paymentIntents.merchantId, merchantId),
          eq(paymentIntents.status, 'VERIFIED'),
          isNull(paymentIntents.smsLedgerId),
          sql`${intentTsSec} >= ${curStart} AND ${intentTsSec} < ${curEnd}`
        )
      )
      .groupBy(paymentIntents.provider),
    db
      .select({
        count: sql<number>`COALESCE(COUNT(*), 0)`,
      })
      .from(verificationQueue)
      .where(
        and(
          eq(verificationQueue.merchantId, merchantId),
          inArray(verificationQueue.status, ['WAITING_FOR_SMS', 'MANUAL_REVIEW_REQUIRED'])
        )
      ),
    merchant
      ? computeDeviceOnlineStatus(db, env, merchant)
      : Promise.resolve({ online: false, lastSeenAt: null, activeSockets: 0 }),
    getWalletsOverview(db, merchantId, env),
  ]);

  const round2 = (v: number) => Math.round(v * 100) / 100;

  const totalVerifiedVolume = round2(
    Number(intentAggResult[0]?.curSum || 0) + Number(smsAggResult[0]?.curStandaloneSum || 0)
  );
  const verifiedCount =
    Number(intentAggResult[0]?.curCount || 0) + Number(smsAggResult[0]?.curStandaloneCount || 0);

  const lastMonthVerifiedVolume = round2(
    Number(intentAggResult[0]?.prevSum || 0) + Number(smsAggResult[0]?.prevStandaloneSum || 0)
  );
  const lastMonthVerifiedCount =
    Number(intentAggResult[0]?.prevCount || 0) + Number(smsAggResult[0]?.prevStandaloneCount || 0);

  const allTimeVerifiedVolume = round2(
    Number(intentAggResult[0]?.allSum || 0) + Number(smsAggResult[0]?.allStandaloneSum || 0)
  );
  const allTimeVerifiedCount =
    Number(intentAggResult[0]?.allCount || 0) + Number(smsAggResult[0]?.allStandaloneCount || 0);

  // Reconcile per-wallet currentMonthVolume with true Asia/Dhaka current-month verified ledger sums
  const verifiedByWalletKey = new Map<string, number>();
  const verifiedUnattributedByProvider = new Map<string, number>();
  for (const row of curMonthSmsByWallet) {
    const amt = Number(row.sumAmount || 0);
    if (amt <= 0) continue;
    const rawReceiver = row.receiverNumber?.trim() || '';
    if (rawReceiver) {
      const key = `${row.provider}:${sanitizePhoneNumber(rawReceiver, row.provider)}`;
      verifiedByWalletKey.set(key, (verifiedByWalletKey.get(key) ?? 0) + amt);
    } else {
      verifiedUnattributedByProvider.set(
        row.provider,
        (verifiedUnattributedByProvider.get(row.provider) ?? 0) + amt
      );
    }
  }
  for (const row of curMonthIntentByProvider) {
    const prov = row.provider;
    const amt = Number(row.sumAmount || 0);
    if (!prov || amt <= 0) continue;
    verifiedUnattributedByProvider.set(
      prov,
      (verifiedUnattributedByProvider.get(prov) ?? 0) + amt
    );
  }

  const primaryWalletIdByProvider = new Map<string, string>();
  const activeCountByProvider = new Map<string, number>();
  for (const w of walletsOverview.wallets) {
    if (w.isActive && !w.isPlaceholder) {
      activeCountByProvider.set(w.provider, (activeCountByProvider.get(w.provider) ?? 0) + 1);
      if (w.isPrimary || !primaryWalletIdByProvider.has(w.provider)) {
        primaryWalletIdByProvider.set(w.provider, w.id);
      }
    }
  }

  const reconciledWallets = walletsOverview.wallets.map((w) => {
    const key = `${w.provider}:${sanitizePhoneNumber(w.walletNumber, w.provider)}`;
    let computedMonthVol = verifiedByWalletKey.get(key) ?? 0;
    if (
      primaryWalletIdByProvider.get(w.provider) === w.id ||
      activeCountByProvider.get(w.provider) === 1
    ) {
      computedMonthVol += verifiedUnattributedByProvider.get(w.provider) ?? 0;
    }
    const roundedComputed = round2(computedMonthVol);
    if (Math.abs(roundedComputed - Number(w.currentMonthVolume || 0)) > 0.009) {
      return enrichWalletRecord({ ...w, currentMonthVolume: roundedComputed }, walletsOverview.devices);
    }
    return w;
  });

  return {
    merchantId,
    storeName: merchant?.storeName || 'ORBIT Store',
    isOnline: onlineStatus.online,
    lastSeenAt: onlineStatus.lastSeenAt,
    activeSockets: onlineStatus.activeSockets,
    onlineDeviceCount: walletsOverview.summary.onlineDeviceCount,
    totalDeviceCount: walletsOverview.summary.totalDeviceCount,
    totalVerifiedVolume,
    verifiedCount,
    unclaimedCount: Number(smsAggResult[0]?.curUnclaimedCount || 0),
    pendingQueueCount: Number(pendingQueueResult[0]?.count || 0),
    currentMonthKey: bounds.yearMonth,
    lastMonthKey: bounds.prevYearMonth,
    lastMonthVerifiedVolume,
    lastMonthVerifiedCount,
    allTimeVerifiedVolume,
    allTimeVerifiedCount,
    recentTransactions,
    devices: walletsOverview.devices,
    wallets: reconciledWallets,
  };
}

/**
 * Updates per-device heartbeat, SIM slot telemetry, battery/network stats, and FCM push token.
 */
export async function recordDeviceHeartbeat(
  db: AppDb,
  merchantId: string,
  fcmToken?: string,
  rawDeviceKey?: string,
  pepper = '',
  telemetry?: {
    deviceId?: string;
    batteryLevel?: number;
    networkType?: string;
    appVersion?: string;
    smsPermission?: boolean;
    listenerEnabled?: boolean;
    simSlots?: Array<{ slotIndex?: number; carrierName?: string; phoneNumber?: string; source?: string }>;
  }
): Promise<void> {
  const now = new Date();
  const updateData: { lastSeenAt: Date; fcmToken?: string } = {
    lastSeenAt: now,
  };

  if (fcmToken) {
    updateData.fcmToken = fcmToken;
  }

  await db.update(merchants).set(updateData).where(eq(merchants.id, merchantId));

  const devicePatch: Partial<typeof merchantDevices.$inferInsert> = {
    lastSeenAt: now,
    ...(fcmToken ? { fcmToken } : {}),
    ...(telemetry?.batteryLevel !== undefined ? { batteryLevel: Math.round(telemetry.batteryLevel) } : {}),
    ...(telemetry?.networkType !== undefined ? { networkType: telemetry.networkType } : {}),
    ...(telemetry?.appVersion !== undefined ? { appVersion: telemetry.appVersion } : {}),
    ...(telemetry?.smsPermission !== undefined ? { smsPermission: telemetry.smsPermission } : {}),
    ...(telemetry?.listenerEnabled !== undefined ? { listenerEnabled: telemetry.listenerEnabled } : {}),
    ...(telemetry?.simSlots !== undefined ? { simSlotsJson: JSON.stringify(telemetry.simSlots) } : {}),
  };

  if (telemetry?.deviceId) {
    await db
      .update(merchantDevices)
      .set(devicePatch)
      .where(
        and(
          eq(merchantDevices.id, telemetry.deviceId),
          eq(merchantDevices.merchantId, merchantId),
          eq(merchantDevices.isActive, true)
        )
      );
  } else if (rawDeviceKey) {
    const keyHash = await hashDeviceApiKey(rawDeviceKey.trim(), pepper);
    await db
      .update(merchantDevices)
      .set(devicePatch)
      .where(
        and(
          eq(merchantDevices.merchantId, merchantId),
          eq(merchantDevices.deviceKeyHash, keyHash),
          eq(merchantDevices.isActive, true)
        )
      );
  }
}

/**
 * Lists all active companion devices for a merchant.
 */
export async function listMerchantDevices(db: AppDb, merchantId: string): Promise<ConnectedDeviceSummary[]> {
  return listMerchantDevicesSummary(db, merchantId);
}

/**
 * Deactivates (revokes) a paired companion device for a merchant.
 */
export async function deactivateMerchantDevice(
  db: AppDb,
  merchantId: string,
  deviceId: string
): Promise<{ deactivated: boolean }> {
  const updated = await db
    .update(merchantDevices)
    .set({ isActive: false })
    .where(and(eq(merchantDevices.id, deviceId), eq(merchantDevices.merchantId, merchantId)))
    .returning({ id: merchantDevices.id });

  return { deactivated: Boolean(updated[0]) };
}

/**
 * Lists merchant orders updated at or after `sinceMs`, capped at 100 items.
 */
export async function listOrdersUpdatedSince(
  db: AppDb,
  merchantId: string,
  sinceMs: number,
  limit = 100
): Promise<MerchantOrderRecord[]> {
  const cappedLimit = Math.min(Math.max(limit, 1), 100);
  const sinceDate = new Date(sinceMs);

  return db
    .select()
    .from(merchantOrders)
    .where(
      and(
        eq(merchantOrders.merchantId, merchantId),
        gte(merchantOrders.updatedAt, sinceDate)
      )
    )
    .orderBy(desc(merchantOrders.updatedAt))
    .limit(cappedLimit);
}

/**
 * Returns incremental sync payload for the mobile companion polling fallback.
 */
export async function getSyncPayload(
  db: AppDb,
  merchantId: string,
  sinceMs?: number
): Promise<DeviceSyncResult> {
  const serverTime = Date.now();
  const effectiveSinceMs = sinceMs ?? serverTime - 24 * 60 * 60 * 1000;
  const sinceDate = new Date(effectiveSinceMs);

  const [verifiedRows, orders, pendingRes, reviewRows] = await Promise.all([
    db
      .select()
      .from(smsLedger)
      .where(
        and(
          eq(smsLedger.merchantId, merchantId),
          inArray(smsLedger.status, ['VERIFIED', 'MANUAL_VERIFIED']),
          isNotNull(smsLedger.verifiedAt),
          gte(smsLedger.verifiedAt, sinceDate)
        )
      )
      .orderBy(desc(smsLedger.verifiedAt))
      .limit(100),
    listOrdersUpdatedSince(db, merchantId, effectiveSinceMs, 100),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(merchantOrders)
      .where(
        and(
          eq(merchantOrders.merchantId, merchantId),
          inArray(merchantOrders.orderStatus, ['NEW', 'AWAITING_CONFIRMATION'])
        )
      ),
    db
      .select()
      .from(paymentIntents)
      .where(
        and(
          eq(paymentIntents.merchantId, merchantId),
          eq(paymentIntents.status, 'MANUAL_REVIEW_REQUIRED'),
          gte(paymentIntents.updatedAt, sinceDate)
        )
      )
      .orderBy(desc(paymentIntents.updatedAt))
      .limit(50),
  ]);

  // Batch-load linked sms_ledger amounts in 1 query for authoritative escalationSummary
  const ledgerIds = Array.from(
    new Set(
      reviewRows
        .map((r) => r.smsLedgerId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    )
  );
  const ledgerAmountMap = new Map<string, number>();
  if (ledgerIds.length > 0) {
    const ledgerRows = await db
      .select({ id: smsLedger.id, amount: smsLedger.amount })
      .from(smsLedger)
      .where(and(eq(smsLedger.merchantId, merchantId), inArray(smsLedger.id, ledgerIds)));
    for (const lr of ledgerRows) {
      ledgerAmountMap.set(lr.id, lr.amount);
    }
  }

  return {
    serverTime,
    verified: verifiedRows.map((row) => ({
      trxId: row.trxId,
      externalOrderId: row.externalOrderId ?? '',
      verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : new Date().toISOString(),
      amount: row.amount,
      provider: row.provider,
    })),
    orders,
    reviewIntents: reviewRows.map((row) => {
      const display = parseDisplayMetadata(row.displayJson, '', row.externalRefId);
      const smsAmount = row.smsLedgerId ? ledgerAmountMap.get(row.smsLedgerId) ?? null : null;
      const escalationSummary = buildEscalationSummary(row, smsAmount);
      return {
        id: row.id,
        externalRefId: resolveDisplayReferenceValue(display, row.metadataJson) || row.externalRefId,
        provider: row.provider || 'MFS',
        amount: row.paidAmount ?? row.uniqueAmount,
        baseAmount: row.baseAmount,
        uniqueAmount: row.uniqueAmount,
        status: row.status,
        trxId: row.trxId || '',
        escalationReason: row.escalationReason || '',
        escalationSummary,
        title: display.title || display.appName || '',
        updatedAt: row.updatedAt.toISOString(),
      };
    }),
    pendingConfirmationCount: Number(pendingRes[0]?.count || 0),
  };
}

export type PreflightOverallStatus = 'READY' | 'ACTION_REQUIRED' | 'ERROR';

export type ProfileMatchStatus =
  | 'READY'
  | 'MATCHED'
  | 'PLACEHOLDER_NUMBER';

export interface PreflightWalletItem {
  id: string;
  provider: MfsProvider;
  accountType: AccountType;
  walletNumber: string;
  isPrimary: boolean;
  isActive: boolean;
  isPlaceholder: boolean;
}

export interface PreflightProfileMatch {
  walletId: string;
  provider: MfsProvider;
  walletNumber: string;
  accountType: AccountType;
  isPrimary: boolean;
  isActive: boolean;
  isPlaceholder: boolean;
  status: ProfileMatchStatus;
  matchedSimSlot: number | null;
  matchedCarrier: string | null;
  message: string;
}

export interface DevicePreflightResult {
  overallStatus: PreflightOverallStatus;
  checkedAt: string;
  merchant: {
    id: string;
    storeName: string;
    accountMode: AccountMode;
    ignoreStorefrontSync: boolean;
    verificationMode: VerificationMode;
    webhookConfigured: boolean;
    webhookUrl: string;
  };
  walletSummary: {
    totalCount: number;
    activeCount: number;
    placeholderOnly: boolean;
    hasPlaceholderWallets: boolean;
  };
  wallets: PreflightWalletItem[];
  profileMatches: PreflightProfileMatch[];
  deviceStatus: {
    online: boolean;
    lastSeenAt: string | null;
    activeSockets: number;
  };
  recommendations: string[];
}

const PREFLIGHT_PHONE_REGEX = /^01[3-9]\d{8,9}$/;

/**
 * Computes ORBIT Hub readiness and compares active merchant wallets against
 * SIM slot numbers reported or confirmed on the Android companion device.
 */
export async function getDevicePreflight(
  db: AppDb,
  env: Env | undefined,
  merchant: MerchantRecord,
  input?: PreflightCheckDTO
): Promise<DevicePreflightResult> {
  const [rawWallets, onlineStatus] = await Promise.all([
    listWallets(db, merchant.id),
    computeDeviceOnlineStatus(db, env, merchant),
  ]);

  const validDeviceSims = (input?.deviceSimNumbers ?? [])
    .map((slot) => ({
      ...slot,
      normalizedNumber: sanitizePhoneNumber(slot.phoneNumber || ''),
    }))
    .filter((slot) => PREFLIGHT_PHONE_REGEX.test(slot.normalizedNumber));

  const wallets: PreflightWalletItem[] = rawWallets.map((w) => ({
    id: w.id,
    provider: w.provider,
    accountType: w.accountType,
    walletNumber: w.walletNumber,
    isPrimary: w.isPrimary,
    isActive: w.isActive,
    isPlaceholder: isPlaceholderWalletNumber(w.walletNumber),
  }));

  const activeWallets = wallets.filter((w) => w.isActive && !w.isPlaceholder);
  const placeholderOnly = wallets.length > 0 && wallets.every((w) => w.isPlaceholder);
  const hasPlaceholderWallets = wallets.some((w) => w.isPlaceholder);

  const profileMatches: PreflightProfileMatch[] = [];

  for (const w of wallets) {
    if (w.isPlaceholder) {
      profileMatches.push({
        walletId: w.id,
        provider: w.provider,
        walletNumber: w.walletNumber,
        accountType: w.accountType,
        isPrimary: w.isPrimary,
        isActive: w.isActive,
        isPlaceholder: true,
        status: 'PLACEHOLDER_NUMBER',
        matchedSimSlot: null,
        matchedCarrier: null,
        message: 'Replace placeholder number with your real MFS SIM number.',
      });
      continue;
    }

    if (!w.isActive) {
      continue;
    }

    const normalizedWallet = sanitizePhoneNumber(w.walletNumber, w.provider);
    const matchedSim = validDeviceSims.find(
      (sim) => sanitizePhoneNumber(sim.phoneNumber, w.provider) === normalizedWallet
    );

    if (matchedSim) {
      profileMatches.push({
        walletId: w.id,
        provider: w.provider,
        walletNumber: w.walletNumber,
        accountType: w.accountType,
        isPrimary: w.isPrimary,
        isActive: w.isActive,
        isPlaceholder: false,
        status: 'MATCHED',
        matchedSimSlot: matchedSim.slotIndex ?? null,
        matchedCarrier: matchedSim.carrierName ?? null,
        message: 'Matches phone SIM',
      });
    } else {
      profileMatches.push({
        walletId: w.id,
        provider: w.provider,
        walletNumber: w.walletNumber,
        accountType: w.accountType,
        isPrimary: w.isPrimary,
        isActive: w.isActive,
        isPlaceholder: false,
        status: 'READY',
        matchedSimSlot: null,
        matchedCarrier: null,
        message: 'Active receiving wallet (no SIM match required)',
      });
    }
  }

  const webhookConfigured = Boolean(
    merchant.webhookUrl && merchant.webhookUrl.trim().startsWith('https://')
  );
  const isStandalone = merchant.accountMode === 'STANDALONE';
  const isManualMode = merchant.verificationMode === 'PURE_MANUAL';
  const needsWebhook = !isStandalone && !webhookConfigured;
  const needsSmsPermission = !isManualMode && input?.smsPermission === false;

  let overallStatus: PreflightOverallStatus = 'READY';
  if (
    activeWallets.length === 0 ||
    hasPlaceholderWallets ||
    needsWebhook ||
    needsSmsPermission
  ) {
    overallStatus = 'ACTION_REQUIRED';
  }

  const recommendations: string[] = [];
  if (activeWallets.length === 0) {
    recommendations.push(
      'No active MFS receiving wallets configured. Add a bKash, Nagad, Rocket, or Upay number in SIM Pool.'
    );
  }
  if (hasPlaceholderWallets) {
    recommendations.push(
      'Seeded placeholder wallet numbers (01700000000 / 01800000000) detected. Replace them with your real MFS SIM numbers.'
    );
  }
  if (needsWebhook) {
    recommendations.push(
      'Storefront HTTPS webhook URL is missing or invalid. Configure an https:// webhook URL in ORBIT Storefront & Webhook settings.'
    );
  }
  if (!isManualMode) {
    if (input?.smsPermission === false) {
      recommendations.push(
        'SMS permission is disabled. Grant SMS permission so ORBIT Companion can auto-reconcile incoming payments.'
      );
    }
    if (input?.listenerEnabled === false) {
      recommendations.push(
        'Notification Listener access is disabled. Enable ORBIT Notification Listener for backup MFS notification capture.'
      );
    }
    if (input?.batteryOptimizationIgnored === false) {
      recommendations.push(
        'Battery optimization is active. Exempt ORBIT Companion from battery restrictions to keep background capture running.'
      );
    }
  }

  return {
    overallStatus,
    checkedAt: new Date().toISOString(),
    merchant: {
      id: merchant.id,
      storeName: merchant.storeName,
      accountMode: merchant.accountMode,
      ignoreStorefrontSync: merchant.ignoreStorefrontSync,
      verificationMode: merchant.verificationMode,
      webhookConfigured,
      webhookUrl: merchant.webhookUrl,
    },
    walletSummary: {
      totalCount: wallets.length,
      activeCount: activeWallets.length,
      placeholderOnly,
      hasPlaceholderWallets,
    },
    wallets,
    profileMatches,
    deviceStatus: {
      online: onlineStatus.online,
      lastSeenAt: onlineStatus.lastSeenAt ? onlineStatus.lastSeenAt.toISOString() : null,
      activeSockets: onlineStatus.activeSockets,
    },
    recommendations,
  };
}
