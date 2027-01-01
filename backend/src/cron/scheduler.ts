import { and, eq, inArray, isNotNull, lte, or } from 'drizzle-orm';
import type { AppDb } from '../db/client';
import {
  adminSessions,
  authSessions,
  checkoutSessions,
  merchantWallets,
  merchants,
  otpCodes,
  paymentIntents,
  routerKvStore,
  routerProviderLogs,
  verificationQueue,
  type MerchantRecord,
} from '../db/schema';
import {
  parseActionsList,
  parseDisplayMetadata,
  resolveDisplayReferenceValue,
} from '../features/payments/verification.engine';
import { resolveProjectDispatchContext } from '../features/projects/projects.service';
import { emitMerchantRealtimeEvent } from '../features/realtime/realtime.service';
import {
  dispatchWebhook,
  processWebhookRetries,
  sendDynamicPushToMerchantDevices,
  sendTelegramOfficeAlert,
} from '../features/webhooks/webhook.dispatcher';
import { getBdMonthBounds } from '../shared/time-bd';
import type { Env } from '../shared/types';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const SIXTY_DAYS_MS = 60 * ONE_DAY_MS;
const CRON_BATCH_LIMIT = 5;

export type CronScope = 'minute' | 'hourly' | 'monthly' | 'all';

export interface CronRunResult {
  scope: CronScope;
  scheduledAt: string;
  minute?: {
    webhookRetries: { processed: number; succeeded: number; failed: number };
    escalatedIntents: number;
    expiredOpenIntents: number;
  };
  hourly?: {
    ran: boolean;
    reason?: 'outside_minute_window' | 'already_ran';
    bucketKey?: string;
  };
  monthly?: {
    ran: boolean;
    reason?: 'already_ran';
    bucketKey: string;
  };
}

async function prefetchMerchantsMap(
  db: AppDb,
  merchantIds: readonly string[]
): Promise<Map<string, MerchantRecord>> {
  const uniqueIds = Array.from(new Set(merchantIds));
  if (uniqueIds.length === 0) {
    return new Map();
  }
  const rows = await db.select().from(merchants).where(inArray(merchants.id, uniqueIds));
  return new Map(rows.map((m) => [m.id, m]));
}

/**
 * Atomically claims a one-shot bucket key in `router_kv_store` using SQLite
 * `ON CONFLICT DO NOTHING RETURNING key` (`INSERT OR IGNORE` semantics).
 */
async function acquireCronBucketLock(
  db: AppDb,
  key: string,
  now: Date,
  ttlMs: number
): Promise<boolean> {
  const inserted = await db
    .insert(routerKvStore)
    .values({
      key,
      valueJson: JSON.stringify({ ranAt: now.toISOString() }),
      expiresAt: new Date(now.getTime() + ttlMs),
      updatedAt: now,
    })
    .onConflictDoNothing({ target: routerKvStore.key })
    .returning({ key: routerKvStore.key });

  return inserted.length > 0;
}

/**
 * Transitions expired WAITING_FOR_SMS payment intents to MANUAL_REVIEW_REQUIRED (GRACE_PERIOD_EXCEEDED)
 * and dispatches `payment.escalated_manual` webhooks & alerts. Never expires submitted proofs.
 */
async function escalateExpiredGraceIntents(db: AppDb, env: Env, now: Date): Promise<number> {
  const expiredGraceIntents = await db
    .select()
    .from(paymentIntents)
    .where(and(eq(paymentIntents.status, 'WAITING_FOR_SMS'), lte(paymentIntents.graceExpiresAt, now)))
    .limit(CRON_BATCH_LIMIT);

  let escalatedCount = 0;

  if (expiredGraceIntents.length > 0) {
    const merchantMap = await prefetchMerchantsMap(
      db,
      expiredGraceIntents.map((i) => i.merchantId)
    );

    for (const intent of expiredGraceIntents) {
      const updatedRows = await db
        .update(paymentIntents)
        .set({
          status: 'MANUAL_REVIEW_REQUIRED',
          escalationReason: 'GRACE_PERIOD_EXCEEDED',
          stateVersion: intent.stateVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(paymentIntents.id, intent.id),
            eq(paymentIntents.status, 'WAITING_FOR_SMS'),
            eq(paymentIntents.stateVersion, intent.stateVersion)
          )
        )
        .returning();

      const updated = updatedRows[0];
      if (!updated) continue;
      escalatedCount++;

      await Promise.all([
        db
          .update(verificationQueue)
          .set({
            status: 'MANUAL_REVIEW_REQUIRED',
            escalationReason: 'GRACE_PERIOD_EXCEEDED',
            escalatedAt: now,
          })
          .where(
            and(
              eq(verificationQueue.merchantId, intent.merchantId),
              or(
                eq(verificationQueue.paymentIntentId, intent.id),
                eq(verificationQueue.externalOrderId, intent.externalRefId)
              ),
              eq(verificationQueue.status, 'WAITING_FOR_SMS')
            )
          ),
        db
          .update(checkoutSessions)
          .set({ status: 'ESCALATED' })
          .where(
            and(
              eq(checkoutSessions.merchantId, intent.merchantId),
              or(
                eq(checkoutSessions.paymentIntentId, intent.id),
                eq(checkoutSessions.externalOrderId, intent.externalRefId)
              ),
              inArray(checkoutSessions.status, ['OPEN', 'SUBMITTED'])
            )
          ),
      ]);

      const merchant = merchantMap.get(intent.merchantId);
      if (!merchant || !merchant.isActive) continue;

      const dispatchCtx = await resolveProjectDispatchContext(
        db,
        merchant,
        updated.projectId,
        updated.callbackUrl
      );
      const display = parseDisplayMetadata(
        updated.displayJson,
        dispatchCtx.effective.appName,
        updated.externalRefId
      );
      const actions = parseActionsList(updated.actionsJson);

      await Promise.allSettled([
        dispatchWebhook(
          db,
          merchant,
          'payment.escalated_manual',
          {
            paymentIntentId: updated.id,
            merchantId: merchant.id,
            projectId: updated.projectId,
            externalRefId: updated.externalRefId,
            externalOrderId: updated.externalRefId,
            vertical: updated.vertical,
            provider: updated.provider,
            trxId: updated.trxId,
            senderNumber: updated.senderNumber,
            baseAmount: updated.baseAmount,
            uniqueAmount: updated.uniqueAmount,
            paidAmount: updated.paidAmount,
            receiptUrl: updated.receiptUrl,
            escalationReason: 'GRACE_PERIOD_EXCEEDED',
            stateVersion: updated.stateVersion,
            status: 'MANUAL_REVIEW_REQUIRED',
            callbackUrl: updated.callbackUrl,
            escalatedAt: now.getTime(),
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
          paymentIntentId: updated.id,
          externalRefId: updated.externalRefId,
          referenceValue: resolveDisplayReferenceValue(display, updated.metadataJson),
          appName: display.appName || dispatchCtx.effective.appName,
          appDomain: display.appDomain,
          category: display.category || updated.vertical,
          referenceLabel: display.referenceLabel,
          title: 'Grace Period Exceeded — Manual Review',
          subtitle: display.subtitle || `TrxID ${updated.trxId || 'N/A'}`,
          amountFormatted: `৳${updated.paidAmount ?? updated.uniqueAmount}`,
          provider: updated.provider ?? undefined,
          paymentStatus: 'MANUAL_REVIEW_REQUIRED',
          adminDeepLink: display.adminDeepLink,
          actions,
        }),
        sendTelegramOfficeAlert(
          merchant,
          `⏱️ Grace Period Exceeded [${display.appName || dispatchCtx.effective.appName}]\nRef: ${updated.externalRefId}\nAmount: ৳${updated.paidAmount ?? updated.uniqueAmount}\nTrxID: ${updated.trxId || 'N/A'}\nRouted to Manual Review.`,
          dispatchCtx.project
        ),
      ]);

      emitMerchantRealtimeEvent(
        env,
        'QUEUE_UPDATED',
        {
          paymentIntentId: updated.id,
          orderId: updated.externalRefId,
          trxId: updated.trxId,
          expectedAmount: updated.paidAmount ?? updated.uniqueAmount,
          provider: updated.provider,
          status: 'MANUAL_REVIEW_REQUIRED',
          escalationReason: 'GRACE_PERIOD_EXCEEDED',
        },
        merchant.id
      );
    }
  }

  // Fallback for any legacy verificationQueue rows without a linked paymentIntentId
  const legacyExpired = await db
    .select({ id: verificationQueue.id })
    .from(verificationQueue)
    .where(
      and(
        eq(verificationQueue.status, 'WAITING_FOR_SMS'),
        lte(verificationQueue.expiresAt, now)
      )
    )
    .limit(1);

  if (legacyExpired.length > 0) {
    await db
      .update(verificationQueue)
      .set({
        status: 'MANUAL_REVIEW_REQUIRED',
        escalationReason: 'GRACE_PERIOD_EXCEEDED',
        escalatedAt: now,
      })
      .where(
        and(
          eq(verificationQueue.status, 'WAITING_FOR_SMS'),
          lte(verificationQueue.expiresAt, now)
        )
      );
  }

  return escalatedCount;
}

/**
 * Expires ONLY unsubmitted OPEN intents & sessions (`payment.expired`).
 */
async function expireUnsubmittedOpenSessions(db: AppDb, env: Env, now: Date): Promise<number> {
  const expiredOpenIntents = await db
    .select()
    .from(paymentIntents)
    .where(and(eq(paymentIntents.status, 'OPEN'), lte(paymentIntents.expiresAt, now)))
    .limit(CRON_BATCH_LIMIT);

  let expiredCount = 0;

  if (expiredOpenIntents.length > 0) {
    const merchantMap = await prefetchMerchantsMap(
      db,
      expiredOpenIntents.map((i) => i.merchantId)
    );

    for (const intent of expiredOpenIntents) {
      const updatedRows = await db
        .update(paymentIntents)
        .set({
          status: 'EXPIRED',
          stateVersion: intent.stateVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(paymentIntents.id, intent.id),
            eq(paymentIntents.status, 'OPEN'),
            eq(paymentIntents.stateVersion, intent.stateVersion)
          )
        )
        .returning();

      if (!updatedRows[0]) continue;
      expiredCount++;

      const merchant = merchantMap.get(intent.merchantId);
      if (!merchant || !merchant.isActive) continue;

      const dispatchCtx = await resolveProjectDispatchContext(
        db,
        merchant,
        intent.projectId,
        intent.callbackUrl
      );

      await dispatchWebhook(
        db,
        merchant,
        'payment.expired',
        {
          paymentIntentId: intent.id,
          merchantId: merchant.id,
          projectId: intent.projectId,
          externalRefId: intent.externalRefId,
          externalOrderId: intent.externalRefId,
          vertical: intent.vertical,
          baseAmount: intent.baseAmount,
          uniqueAmount: intent.uniqueAmount,
          stateVersion: updatedRows[0].stateVersion,
          status: 'EXPIRED',
          callbackUrl: intent.callbackUrl,
          expiredAt: now.getTime(),
        },
        1,
        undefined,
        dispatchCtx.targetUrlOverride,
        env,
        undefined,
        dispatchCtx.webhookOptions
      ).catch((err) => {
        console.warn('[Cron payment.expired Webhook Error]:', err);
      });

      emitMerchantRealtimeEvent(
        env,
        'ORDER_UPDATED',
        {
          paymentIntentId: intent.id,
          orderId: intent.externalRefId,
          status: 'EXPIRED',
        },
        merchant.id
      );
    }
  }

  // Only expire unsubmitted OPEN checkout sessions; SUBMITTED sessions remain until verified/escalated/rejected
  const staleOpenSessions = await db
    .select({ id: checkoutSessions.id })
    .from(checkoutSessions)
    .where(and(eq(checkoutSessions.status, 'OPEN'), lte(checkoutSessions.expiresAt, now)))
    .limit(1);

  if (staleOpenSessions.length > 0) {
    await db
      .update(checkoutSessions)
      .set({ status: 'EXPIRED' })
      .where(and(eq(checkoutSessions.status, 'OPEN'), lte(checkoutSessions.expiresAt, now)));
  }

  return expiredCount;
}

/**
 * Runs frequent 5-minute background jobs (webhook retries, grace-period escalations, open-session expiry)
 * with small bounded batch sizes and pre-fetched merchants to stay safely within Cron CPU budgets.
 */
export async function runMinuteJobs(db: AppDb, env: Env, now: Date) {
  const [retriesRes, escalatedRes, expiredRes] = await Promise.allSettled([
    processWebhookRetries(db, env, CRON_BATCH_LIMIT),
    escalateExpiredGraceIntents(db, env, now),
    expireUnsubmittedOpenSessions(db, env, now),
  ]);

  return {
    webhookRetries:
      retriesRes.status === 'fulfilled'
        ? retriesRes.value
        : { processed: 0, succeeded: 0, failed: 0 },
    escalatedIntents: escalatedRes.status === 'fulfilled' ? escalatedRes.value : 0,
    expiredOpenIntents: expiredRes.status === 'fulfilled' ? expiredRes.value : 0,
  };
}

/**
 * Runs hourly expired-row cleanup at most once per UTC hour using `scheduledAt.getUTCMinutes() < 5`
 * and an idempotent `cron:hourly:YYYY-MM-DDTHH` bucket lock in `routerKvStore`.
 */
export async function runHourlyCleanupIfDue(
  db: AppDb,
  scheduledAt: Date,
  options?: { ignoreMinuteWindow?: boolean }
): Promise<{
  ran: boolean;
  reason?: 'outside_minute_window' | 'already_ran';
  bucketKey?: string;
}> {
  if (!options?.ignoreMinuteWindow && scheduledAt.getUTCMinutes() >= 5) {
    return { ran: false, reason: 'outside_minute_window' };
  }

  const bucketKey = `cron:hourly:${scheduledAt.toISOString().slice(0, 13)}`;
  const acquired = await acquireCronBucketLock(db, bucketKey, scheduledAt, SEVEN_DAYS_MS);
  if (!acquired) {
    return { ran: false, reason: 'already_ran', bucketKey };
  }

  const otpCutoff = new Date(scheduledAt.getTime() - ONE_DAY_MS);
  const sessionCutoff = new Date(scheduledAt.getTime() - SEVEN_DAYS_MS);
  const logCutoff = new Date(scheduledAt.getTime() - THIRTY_DAYS_MS);

  await Promise.allSettled([
    db
      .delete(routerKvStore)
      .where(and(isNotNull(routerKvStore.expiresAt), lte(routerKvStore.expiresAt, scheduledAt))),
    db.delete(otpCodes).where(lte(otpCodes.expiresAt, otpCutoff)),
    db.delete(authSessions).where(lte(authSessions.expiresAt, sessionCutoff)),
    db.delete(adminSessions).where(lte(adminSessions.expiresAt, sessionCutoff)),
    db.delete(routerProviderLogs).where(lte(routerProviderLogs.createdAt, logCutoff)),
  ]);

  return { ran: true, bucketKey };
}

/**
 * Resets merchant wallet monthly volume quotas exactly once per Asia/Dhaka (UTC+6) month using an atomic
 * `INSERT OR IGNORE` lock on `cron:monthly_wallet_reset:YYYY-MM` in `routerKvStore`.
 */
export async function runMonthlyWalletResetIfDue(
  db: AppDb,
  scheduledAt: Date
): Promise<{ ran: boolean; reason?: 'already_ran'; bucketKey: string }> {
  const bdMonthKey = getBdMonthBounds(scheduledAt).yearMonth;
  const bucketKey = `cron:monthly_wallet_reset:${bdMonthKey}`;
  const acquired = await acquireCronBucketLock(db, bucketKey, scheduledAt, SIXTY_DAYS_MS);
  if (!acquired) {
    return { ran: false, reason: 'already_ran', bucketKey };
  }

  await db.update(merchantWallets).set({ currentMonthVolume: 0 });
  return { ran: true, bucketKey };
}

/**
 * Executes the consolidated cron pipeline for the requested scope.
 */
export async function runCronScope(
  db: AppDb,
  env: Env,
  scheduledAt: Date,
  scope: CronScope = 'all',
  options?: { ignoreMinuteWindow?: boolean }
): Promise<CronRunResult> {
  const result: CronRunResult = {
    scope,
    scheduledAt: scheduledAt.toISOString(),
  };

  if (scope === 'minute' || scope === 'all') {
    result.minute = await runMinuteJobs(db, env, scheduledAt);
  }

  if (scope === 'hourly' || scope === 'all') {
    result.hourly = await runHourlyCleanupIfDue(db, scheduledAt, {
      ignoreMinuteWindow: options?.ignoreMinuteWindow ?? scope === 'hourly',
    });
  }

  if (scope === 'monthly' || scope === 'all') {
    result.monthly = await runMonthlyWalletResetIfDue(db, scheduledAt);
  }

  return result;
}
