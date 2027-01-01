import { and, desc, eq, inArray, like, or, sql, type SQL } from 'drizzle-orm';
import type { AppDb } from '../../db/client';
import {
  merchantOrders,
  merchantProjects,
  paymentIntents,
  smsLedger,
  type MfsProvider,
} from '../../db/schema';
import {
  bdDateKeySql,
  bdHourSql,
  bdMonthKeySql,
  bdWeekdaySql,
  epochSecToBdDateKey,
  getBdMonthBounds,
  getBdPeriodBounds,
  normEpochSecSql,
  shiftYearMonth,
  type AnalyticsPeriod,
} from '../../shared/time-bd';
import { parseDisplayMetadata } from '../payments/verification.engine';
import type { AnalyticsHistoryQuery, AnalyticsOverviewQuery } from './analytics.schema';

const DAY_SEC = 24 * 3600;
const round2 = (v: number): number => Math.round((Number(v) || 0) * 100) / 100;
const round1 = (v: number): number => Math.round((Number(v) || 0) * 10) / 10;

function calcChangePct(current: number, previous: number): number | null {
  if (previous <= 0) {
    return current > 0 ? null : 0;
  }
  return round1(((current - previous) / previous) * 100);
}

function safeParseJsonObj(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export interface AnalyticsOverviewResult {
  periodInfo: {
    period: AnalyticsPeriod;
    monthKey: string | null;
    startIso: string | null;
    endIso: string | null;
    calendarDays: number;
    activeDays: number;
    timezone: string;
  };
  kpis: {
    verifiedVolume: number;
    verifiedCount: number;
    prevPeriodVolume: number;
    prevPeriodCount: number;
    volumeChangePct: number | null;
    countChangePct: number | null;
    currentMonthKey: string;
    lastMonthKey: string;
    lastMonthVerifiedVolume: number;
    lastMonthVerifiedCount: number;
    allTimeVerifiedVolume: number;
    allTimeVerifiedCount: number;
    dailyAvgVolume: number;
    activeDayAvgVolume: number;
    dailyAvgPayments: number;
    dailyAvgOrders: number;
    avgTicketSize: number;
    totalOrdersCount: number;
    paidOrdersCount: number;
    unclaimedCount: number;
    unclaimedVolume: number;
    pendingReviewCount: number;
    rejectedCount: number;
    autoVerifiedCount: number;
    manualVerifiedCount: number;
    autoVerifyRatePct: number;
  };
  story: {
    bestDay: { date: string; volume: number; count: number } | null;
    peakHour: { hour24: number; count: number; volume: number } | null;
    peakWindow: { startHour24: number; endHour24: number; count: number; volume: number } | null;
    busiestWeekday: { weekday: number; count: number; volume: number } | null;
    topProvider: { provider: string; volume: number; count: number; sharePct: number } | null;
    topProject: {
      projectId: string | null;
      projectName: string;
      volume: number;
      count: number;
      sharePct: number;
    } | null;
  };
  monthlyHistory: Array<{
    month: string;
    verifiedVolume: number;
    verifiedCount: number;
    ordersCount: number;
    unclaimedCount: number;
    dailyAvgVolume: number;
    avgTicketSize: number;
  }>;
  dailyHistory: Array<{
    date: string;
    verifiedVolume: number;
    verifiedCount: number;
    ordersCount: number;
    unclaimedCount: number;
  }>;
  hourlyDistribution: Array<{
    hour: number;
    paymentsCount: number;
    ordersCount: number;
    totalActivityCount: number;
    verifiedVolume: number;
  }>;
  weekdayDistribution: Array<{
    weekday: number;
    count: number;
    ordersCount: number;
    verifiedVolume: number;
  }>;
  providerBreakdown: Array<{
    provider: string;
    verifiedVolume: number;
    verifiedCount: number;
    unclaimedCount: number;
    sharePct: number;
  }>;
  projectBreakdown: Array<{
    projectId: string | null;
    projectName: string;
    verifiedVolume: number;
    verifiedCount: number;
    sharePct: number;
  }>;
}

/**
 * Computes rich multi-month, daily, hourly (peak time), weekday, provider, and project analytics
 * strictly in Asia/Dhaka (UTC+6), using a small bounded set of parallel D1 queries.
 */
export async function getMerchantAnalyticsOverview(
  db: AppDb,
  merchantId: string,
  query: AnalyticsOverviewQuery
): Promise<AnalyticsOverviewResult> {
  const now = new Date();
  const curMonth = getBdMonthBounds(now);
  const bounds = getBdPeriodBounds(query.period, query.month, now);
  const projectIdFilter = query.projectId?.trim() || undefined;

  const intentVerifiedTs = normEpochSecSql(
    sql`COALESCE(${paymentIntents.verifiedAt}, ${paymentIntents.resolvedAt}, ${paymentIntents.updatedAt})`
  );
  const intentCreatedTs = normEpochSecSql(paymentIntents.createdAt);
  const intentAmt = sql`COALESCE(${paymentIntents.paidAmount}, ${paymentIntents.uniqueAmount}, ${paymentIntents.baseAmount})`;
  const orderCreatedTs = normEpochSecSql(merchantOrders.createdAt);
  const smsVerifiedTs = normEpochSecSql(sql`COALESCE(${smsLedger.verifiedAt}, ${smsLedger.smsReceivedAt})`);
  const smsRecvTs = normEpochSecSql(smsLedger.smsReceivedAt);

  const intentBaseConds: SQL[] = [eq(paymentIntents.merchantId, merchantId)];
  const orderBaseConds: SQL[] = [eq(merchantOrders.merchantId, merchantId)];
  if (projectIdFilter) {
    intentBaseConds.push(eq(paymentIntents.projectId, projectIdFilter));
    orderBaseConds.push(eq(merchantOrders.projectId, projectIdFilter));
  }

  // Last 12 BD months window (inclusive of current month)
  const oldest12MonthKey = shiftYearMonth(curMonth.yearMonth, -11);

  const [
    intentRows,
    orderRows,
    smsMonthlyRows,
    smsDailyRows,
    projectsList,
  ] = await Promise.all([
    // 1. Grouped payment_intents across all statuses/time (compact bucketed rows by date/hour/weekday/provider/project/status/resolution)
    db
      .select({
        status: paymentIntents.status,
        resolutionSource: paymentIntents.resolutionSource,
        matchType: paymentIntents.matchType,
        provider: paymentIntents.provider,
        projectId: paymentIntents.projectId,
        monthKey: bdMonthKeySql(sql`CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN ${intentVerifiedTs} ELSE ${intentCreatedTs} END`),
        dateKey: bdDateKeySql(sql`CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN ${intentVerifiedTs} ELSE ${intentCreatedTs} END`),
        hour: bdHourSql(sql`CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN ${intentVerifiedTs} ELSE ${intentCreatedTs} END`),
        weekday: bdWeekdaySql(sql`CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN ${intentVerifiedTs} ELSE ${intentCreatedTs} END`),
        tsMin: sql<number>`MIN(CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN ${intentVerifiedTs} ELSE ${intentCreatedTs} END)`,
        tsMax: sql<number>`MAX(CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN ${intentVerifiedTs} ELSE ${intentCreatedTs} END)`,
        cnt: sql<number>`COUNT(*)`,
        sumAmt: sql<number>`COALESCE(SUM(${intentAmt}), 0)`,
      })
      .from(paymentIntents)
      .where(and(...intentBaseConds))
      .groupBy(
        paymentIntents.status,
        paymentIntents.resolutionSource,
        paymentIntents.matchType,
        paymentIntents.provider,
        paymentIntents.projectId,
        bdMonthKeySql(sql`CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN ${intentVerifiedTs} ELSE ${intentCreatedTs} END`),
        bdDateKeySql(sql`CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN ${intentVerifiedTs} ELSE ${intentCreatedTs} END`),
        bdHourSql(sql`CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN ${intentVerifiedTs} ELSE ${intentCreatedTs} END`),
        bdWeekdaySql(sql`CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN ${intentVerifiedTs} ELSE ${intentCreatedTs} END`)
      ),
    // 2. Orders bucketed by month/date/hour/weekday/paymentStatus
    db
      .select({
        paymentStatus: merchantOrders.paymentStatus,
        monthKey: bdMonthKeySql(orderCreatedTs),
        dateKey: bdDateKeySql(orderCreatedTs),
        hour: bdHourSql(orderCreatedTs),
        weekday: bdWeekdaySql(orderCreatedTs),
        cnt: sql<number>`COUNT(*)`,
      })
      .from(merchantOrders)
      .where(and(...orderBaseConds))
      .groupBy(
        merchantOrders.paymentStatus,
        bdMonthKeySql(orderCreatedTs),
        bdDateKeySql(orderCreatedTs),
        bdHourSql(orderCreatedTs),
        bdWeekdaySql(orderCreatedTs)
      ),
    // 3. SMS ledger monthly aggregates (standalone verified + unclaimed) — skipped when scoped to a project
    projectIdFilter
      ? Promise.resolve([])
      : db
          .select({
            status: smsLedger.status,
            provider: smsLedger.provider,
            hasIntent: sql<number>`CASE WHEN ${smsLedger.paymentIntentId} IS NULL THEN 0 ELSE 1 END`,
            monthKey: bdMonthKeySql(sql`CASE WHEN ${smsLedger.status} IN ('VERIFIED','MANUAL_VERIFIED') THEN ${smsVerifiedTs} ELSE ${smsRecvTs} END`),
            cnt: sql<number>`COUNT(*)`,
            sumAmt: sql<number>`COALESCE(SUM(${smsLedger.amount}), 0)`,
          })
          .from(smsLedger)
          .where(eq(smsLedger.merchantId, merchantId))
          .groupBy(
            smsLedger.status,
            smsLedger.provider,
            sql`CASE WHEN ${smsLedger.paymentIntentId} IS NULL THEN 0 ELSE 1 END`,
            bdMonthKeySql(sql`CASE WHEN ${smsLedger.status} IN ('VERIFIED','MANUAL_VERIFIED') THEN ${smsVerifiedTs} ELSE ${smsRecvTs} END`)
          ),
    // 4. SMS ledger daily aggregates (standalone verified + unclaimed) — bounded to chart range or selected period
    projectIdFilter
      ? Promise.resolve([])
      : db
          .select({
            status: smsLedger.status,
            provider: smsLedger.provider,
            hasIntent: sql<number>`CASE WHEN ${smsLedger.paymentIntentId} IS NULL THEN 0 ELSE 1 END`,
            dateKey: bdDateKeySql(sql`CASE WHEN ${smsLedger.status} IN ('VERIFIED','MANUAL_VERIFIED') THEN ${smsVerifiedTs} ELSE ${smsRecvTs} END`),
            hour: bdHourSql(sql`CASE WHEN ${smsLedger.status} IN ('VERIFIED','MANUAL_VERIFIED') THEN ${smsVerifiedTs} ELSE ${smsRecvTs} END`),
            weekday: bdWeekdaySql(sql`CASE WHEN ${smsLedger.status} IN ('VERIFIED','MANUAL_VERIFIED') THEN ${smsVerifiedTs} ELSE ${smsRecvTs} END`),
            cnt: sql<number>`COUNT(*)`,
            sumAmt: sql<number>`COALESCE(SUM(${smsLedger.amount}), 0)`,
          })
          .from(smsLedger)
          .where(
            and(
              eq(smsLedger.merchantId, merchantId),
              bounds.startEpochSec !== null && bounds.endEpochSec !== null
                ? sql`(CASE WHEN ${smsLedger.status} IN ('VERIFIED','MANUAL_VERIFIED') THEN ${smsVerifiedTs} ELSE ${smsRecvTs} END) >= ${Math.min(bounds.startEpochSec, bounds.dailyChartStartEpochSec)} AND (CASE WHEN ${smsLedger.status} IN ('VERIFIED','MANUAL_VERIFIED') THEN ${smsVerifiedTs} ELSE ${smsRecvTs} END) < ${bounds.endEpochSec}`
                : sql`1 = 1`
            )
          )
          .groupBy(
            smsLedger.status,
            smsLedger.provider,
            sql`CASE WHEN ${smsLedger.paymentIntentId} IS NULL THEN 0 ELSE 1 END`,
            bdDateKeySql(sql`CASE WHEN ${smsLedger.status} IN ('VERIFIED','MANUAL_VERIFIED') THEN ${smsVerifiedTs} ELSE ${smsRecvTs} END`),
            bdHourSql(sql`CASE WHEN ${smsLedger.status} IN ('VERIFIED','MANUAL_VERIFIED') THEN ${smsVerifiedTs} ELSE ${smsRecvTs} END`),
            bdWeekdaySql(sql`CASE WHEN ${smsLedger.status} IN ('VERIFIED','MANUAL_VERIFIED') THEN ${smsVerifiedTs} ELSE ${smsRecvTs} END`)
          ),
    // 5. Merchant sub-projects for friendly display names
    db
      .select({ id: merchantProjects.id, name: merchantProjects.name })
      .from(merchantProjects)
      .where(eq(merchantProjects.merchantId, merchantId)),
  ]);

  const projectNameMap = new Map<string, string>();
  for (const p of projectsList) {
    projectNameMap.set(p.id, p.name);
  }

  const inSelectedRange = (tsSec: number): boolean => {
    if (bounds.startEpochSec !== null && tsSec < bounds.startEpochSec) return false;
    if (bounds.endEpochSec !== null && tsSec >= bounds.endEpochSec) return false;
    return true;
  };
  const inPrevRange = (tsSec: number): boolean => {
    if (bounds.prevStartEpochSec === null || bounds.prevEndEpochSec === null) return false;
    return tsSec >= bounds.prevStartEpochSec && tsSec < bounds.prevEndEpochSec;
  };
  const dateKeyToStartEpochSec = (dk: string): number => {
    const [y, m, d] = dk.split('-').map(Number);
    return Math.floor(Date.UTC(y, m - 1, d) / 1000) - 6 * 3600;
  };

  // Monthly buckets (seed continuous 12-month timeline)
  const monthlyMap = new Map<
    string,
    { verifiedVolume: number; verifiedCount: number; ordersCount: number; unclaimedCount: number }
  >();
  for (let i = 11; i >= 0; i--) {
    const mk = shiftYearMonth(curMonth.yearMonth, -i);
    monthlyMap.set(mk, { verifiedVolume: 0, verifiedCount: 0, ordersCount: 0, unclaimedCount: 0 });
  }
  const ensureMonth = (mk: string) => {
    let e = monthlyMap.get(mk);
    if (!e) {
      e = { verifiedVolume: 0, verifiedCount: 0, ordersCount: 0, unclaimedCount: 0 };
      monthlyMap.set(mk, e);
    }
    return e;
  };

  // Daily chart buckets (continuous timeline across chart window)
  const dailyMap = new Map<
    string,
    { verifiedVolume: number; verifiedCount: number; ordersCount: number; unclaimedCount: number }
  >();
  for (let i = 0; i < bounds.dailyChartDays; i++) {
    const dk = epochSecToBdDateKey(bounds.dailyChartStartEpochSec + i * DAY_SEC);
    dailyMap.set(dk, { verifiedVolume: 0, verifiedCount: 0, ordersCount: 0, unclaimedCount: 0 });
  }
  const activeDailyTotals = new Map<string, { volume: number; count: number }>();

  const hourly = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    paymentsCount: 0,
    ordersCount: 0,
    totalActivityCount: 0,
    verifiedVolume: 0,
  }));
  const weekdays = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    count: 0,
    ordersCount: 0,
    verifiedVolume: 0,
  }));
  const providerMap = new Map<
    string,
    { verifiedVolume: number; verifiedCount: number; unclaimedCount: number }
  >();
  const projectMap = new Map<string, { projectId: string | null; volume: number; count: number }>();

  let verifiedVolume = 0;
  let verifiedCount = 0;
  let prevPeriodVolume = 0;
  let prevPeriodCount = 0;
  let lastMonthVerifiedVolume = 0;
  let lastMonthVerifiedCount = 0;
  let allTimeVerifiedVolume = 0;
  let allTimeVerifiedCount = 0;
  let pendingReviewCount = 0;
  let rejectedCount = 0;
  let autoVerifiedCount = 0;
  let manualVerifiedCount = 0;
  let unclaimedCount = 0;
  let unclaimedVolume = 0;
  let totalOrdersCount = 0;
  let paidOrdersCount = 0;
  let earliestActiveEpochSec: number | null = null;

  // 1. Fold paymentIntents
  for (const row of intentRows) {
    const cnt = Number(row.cnt || 0);
    const amt = Number(row.sumAmt || 0);
    const dk = row.dateKey;
    const mk = row.monthKey;
    const tsApprox = row.tsMin ? Number(row.tsMin) : dateKeyToStartEpochSec(dk);
    const hr = Math.max(0, Math.min(23, Number(row.hour || 0)));
    const wd = Math.max(0, Math.min(6, Number(row.weekday || 0)));

    if (earliestActiveEpochSec === null || tsApprox < earliestActiveEpochSec) {
      earliestActiveEpochSec = tsApprox;
    }

    if (row.status === 'VERIFIED') {
      allTimeVerifiedVolume += amt;
      allTimeVerifiedCount += cnt;
      if (mk === curMonth.prevYearMonth) {
        lastMonthVerifiedVolume += amt;
        lastMonthVerifiedCount += cnt;
      }
      const mBucket = ensureMonth(mk);
      mBucket.verifiedVolume += amt;
      mBucket.verifiedCount += cnt;

      const dBucket = dailyMap.get(dk);
      if (dBucket) {
        dBucket.verifiedVolume += amt;
        dBucket.verifiedCount += cnt;
      }

      if (inPrevRange(dateKeyToStartEpochSec(dk) + 12 * 3600)) {
        prevPeriodVolume += amt;
        prevPeriodCount += cnt;
      }

      if (inSelectedRange(dateKeyToStartEpochSec(dk) + 12 * 3600)) {
        verifiedVolume += amt;
        verifiedCount += cnt;

        const isAuto =
          row.resolutionSource === 'AUTO_SMS' ||
          row.resolutionSource === 'LATE_SMS_AUTO' ||
          (!row.resolutionSource && row.matchType !== 'MANUAL_VERIFIED');
        if (isAuto) {
          autoVerifiedCount += cnt;
        } else {
          manualVerifiedCount += cnt;
        }

        const ad = activeDailyTotals.get(dk) ?? { volume: 0, count: 0 };
        ad.volume += amt;
        ad.count += cnt;
        activeDailyTotals.set(dk, ad);

        hourly[hr].paymentsCount += cnt;
        hourly[hr].totalActivityCount += cnt;
        hourly[hr].verifiedVolume += amt;

        weekdays[wd].count += cnt;
        weekdays[wd].verifiedVolume += amt;

        const prov = row.provider || 'UNKNOWN';
        const pEntry = providerMap.get(prov) ?? {
          verifiedVolume: 0,
          verifiedCount: 0,
          unclaimedCount: 0,
        };
        pEntry.verifiedVolume += amt;
        pEntry.verifiedCount += cnt;
        providerMap.set(prov, pEntry);

        const projKey = row.projectId || '__default__';
        const projEntry = projectMap.get(projKey) ?? {
          projectId: row.projectId || null,
          volume: 0,
          count: 0,
        };
        projEntry.volume += amt;
        projEntry.count += cnt;
        projectMap.set(projKey, projEntry);
      }
    } else if (inSelectedRange(dateKeyToStartEpochSec(dk) + 12 * 3600)) {
      if (row.status === 'MANUAL_REVIEW_REQUIRED' || row.status === 'WAITING_FOR_SMS') {
        pendingReviewCount += cnt;
      } else if (row.status === 'REJECTED') {
        rejectedCount += cnt;
      }
    }
  }

  // 2. Fold merchantOrders
  for (const row of orderRows) {
    const cnt = Number(row.cnt || 0);
    const dk = row.dateKey;
    const mk = row.monthKey;
    const hr = Math.max(0, Math.min(23, Number(row.hour || 0)));
    const wd = Math.max(0, Math.min(6, Number(row.weekday || 0)));

    ensureMonth(mk).ordersCount += cnt;
    const dBucket = dailyMap.get(dk);
    if (dBucket) {
      dBucket.ordersCount += cnt;
    }

    if (inSelectedRange(dateKeyToStartEpochSec(dk) + 12 * 3600)) {
      totalOrdersCount += cnt;
      if (row.paymentStatus === 'PAID') {
        paidOrdersCount += cnt;
      }
      hourly[hr].ordersCount += cnt;
      hourly[hr].totalActivityCount += cnt;
      weekdays[wd].ordersCount += cnt;
    }
  }

  // 3. Fold SMS monthly (for standalone verified & unclaimed monthly history)
  for (const row of smsMonthlyRows) {
    const cnt = Number(row.cnt || 0);
    const amt = Number(row.sumAmt || 0);
    const mk = row.monthKey;
    const isStandaloneVerified =
      (row.status === 'VERIFIED' || row.status === 'MANUAL_VERIFIED') && Number(row.hasIntent) === 0;

    if (isStandaloneVerified) {
      allTimeVerifiedVolume += amt;
      allTimeVerifiedCount += cnt;
      if (mk === curMonth.prevYearMonth) {
        lastMonthVerifiedVolume += amt;
        lastMonthVerifiedCount += cnt;
      }
      const mb = ensureMonth(mk);
      mb.verifiedVolume += amt;
      mb.verifiedCount += cnt;
    } else if (row.status === 'UNCLAIMED') {
      ensureMonth(mk).unclaimedCount += cnt;
    }
  }

  // 4. Fold SMS daily (for standalone verified & unclaimed inside active period / chart)
  for (const row of smsDailyRows) {
    const cnt = Number(row.cnt || 0);
    const amt = Number(row.sumAmt || 0);
    const dk = row.dateKey;
    const hr = Math.max(0, Math.min(23, Number(row.hour || 0)));
    const wd = Math.max(0, Math.min(6, Number(row.weekday || 0)));
    const isStandaloneVerified =
      (row.status === 'VERIFIED' || row.status === 'MANUAL_VERIFIED') && Number(row.hasIntent) === 0;
    const dayMidSec = dateKeyToStartEpochSec(dk) + 12 * 3600;

    if (isStandaloneVerified) {
      const dbkt = dailyMap.get(dk);
      if (dbkt) {
        dbkt.verifiedVolume += amt;
        dbkt.verifiedCount += cnt;
      }
      if (inPrevRange(dayMidSec)) {
        prevPeriodVolume += amt;
        prevPeriodCount += cnt;
      }
      if (inSelectedRange(dayMidSec)) {
        verifiedVolume += amt;
        verifiedCount += cnt;
        if (row.status === 'MANUAL_VERIFIED') {
          manualVerifiedCount += cnt;
        } else {
          autoVerifiedCount += cnt;
        }
        const ad = activeDailyTotals.get(dk) ?? { volume: 0, count: 0 };
        ad.volume += amt;
        ad.count += cnt;
        activeDailyTotals.set(dk, ad);

        hourly[hr].paymentsCount += cnt;
        hourly[hr].totalActivityCount += cnt;
        hourly[hr].verifiedVolume += amt;

        weekdays[wd].count += cnt;
        weekdays[wd].verifiedVolume += amt;

        const prov = row.provider || 'UNKNOWN';
        const pEntry = providerMap.get(prov) ?? {
          verifiedVolume: 0,
          verifiedCount: 0,
          unclaimedCount: 0,
        };
        pEntry.verifiedVolume += amt;
        pEntry.verifiedCount += cnt;
        providerMap.set(prov, pEntry);
      }
    } else if (row.status === 'UNCLAIMED') {
      const dbkt = dailyMap.get(dk);
      if (dbkt) {
        dbkt.unclaimedCount += cnt;
      }
      if (inSelectedRange(dayMidSec)) {
        unclaimedCount += cnt;
        unclaimedVolume += amt;
        const prov = row.provider || 'UNKNOWN';
        const pEntry = providerMap.get(prov) ?? {
          verifiedVolume: 0,
          verifiedCount: 0,
          unclaimedCount: 0,
        };
        pEntry.unclaimedCount += cnt;
        providerMap.set(prov, pEntry);
      }
    }
  }

  // Compute calendar days for all_time
  let calendarDays = bounds.calendarDays;
  if (bounds.period === 'all_time') {
    if (earliestActiveEpochSec !== null) {
      calendarDays = Math.max(
        1,
        Math.ceil((Math.floor(now.getTime() / 1000) - earliestActiveEpochSec) / DAY_SEC)
      );
    } else {
      calendarDays = curMonth.daysElapsedInMonth;
    }
  }
  calendarDays = Math.max(1, calendarDays);

  const activeDays = activeDailyTotals.size;
  const effectiveVerifiedVol = round2(verifiedVolume);
  const dailyAvgVolume = round2(effectiveVerifiedVol / calendarDays);
  const activeDayAvgVolume = activeDays > 0 ? round2(effectiveVerifiedVol / activeDays) : 0;
  const dailyAvgPayments = round2(verifiedCount / calendarDays);
  const dailyAvgOrders = round2(totalOrdersCount / calendarDays);
  const avgTicketSize = verifiedCount > 0 ? round2(effectiveVerifiedVol / verifiedCount) : 0;
  const autoVerifyRatePct =
    verifiedCount > 0 ? round1((autoVerifiedCount / verifiedCount) * 100) : 0;

  // Story highlights
  let bestDay: AnalyticsOverviewResult['story']['bestDay'] = null;
  for (const [date, v] of activeDailyTotals.entries()) {
    if (!bestDay || v.volume > bestDay.volume || (v.volume === bestDay.volume && v.count > bestDay.count)) {
      bestDay = { date, volume: round2(v.volume), count: v.count };
    }
  }

  let peakHour: AnalyticsOverviewResult['story']['peakHour'] = null;
  for (const h of hourly) {
    if (h.totalActivityCount === 0) continue;
    if (
      !peakHour ||
      h.totalActivityCount > peakHour.count ||
      (h.totalActivityCount === peakHour.count && h.verifiedVolume > peakHour.volume)
    ) {
      peakHour = { hour24: h.hour, count: h.totalActivityCount, volume: round2(h.verifiedVolume) };
    }
  }

  // Peak 3-hour window
  let peakWindow: AnalyticsOverviewResult['story']['peakWindow'] = null;
  for (let start = 0; start < 24; start++) {
    let wCount = 0;
    let wVol = 0;
    for (let offset = 0; offset < 3; offset++) {
      const slot = hourly[(start + offset) % 24];
      wCount += slot.totalActivityCount;
      wVol += slot.verifiedVolume;
    }
    if (wCount === 0) continue;
    if (
      !peakWindow ||
      wCount > peakWindow.count ||
      (wCount === peakWindow.count && wVol > peakWindow.volume)
    ) {
      peakWindow = {
        startHour24: start,
        endHour24: (start + 3) % 24,
        count: wCount,
        volume: round2(wVol),
      };
    }
  }

  let busiestWeekday: AnalyticsOverviewResult['story']['busiestWeekday'] = null;
  for (const w of weekdays) {
    const activity = w.count + w.ordersCount;
    if (activity === 0) continue;
    if (
      !busiestWeekday ||
      w.verifiedVolume > busiestWeekday.volume ||
      (w.verifiedVolume === busiestWeekday.volume && activity > busiestWeekday.count)
    ) {
      busiestWeekday = { weekday: w.weekday, count: Math.max(w.count, activity), volume: round2(w.verifiedVolume) };
    }
  }

  const providerBreakdown = Array.from(providerMap.entries())
    .map(([provider, stats]) => ({
      provider,
      verifiedVolume: round2(stats.verifiedVolume),
      verifiedCount: stats.verifiedCount,
      unclaimedCount: stats.unclaimedCount,
      sharePct:
        effectiveVerifiedVol > 0 ? round1((stats.verifiedVolume / effectiveVerifiedVol) * 100) : 0,
    }))
    .sort((a, b) => b.verifiedVolume - a.verifiedVolume || b.verifiedCount - a.verifiedCount);

  const projectBreakdown = Array.from(projectMap.values())
    .map((stats) => ({
      projectId: stats.projectId,
      projectName: stats.projectId
        ? projectNameMap.get(stats.projectId) || 'Store Project'
        : 'Direct / Default',
      verifiedVolume: round2(stats.volume),
      verifiedCount: stats.count,
      sharePct:
        effectiveVerifiedVol > 0 ? round1((stats.volume / effectiveVerifiedVol) * 100) : 0,
    }))
    .sort((a, b) => b.verifiedVolume - a.verifiedVolume || b.verifiedCount - a.verifiedCount);

  const topProvider = providerBreakdown[0] && providerBreakdown[0].verifiedCount > 0
    ? {
        provider: providerBreakdown[0].provider,
        volume: providerBreakdown[0].verifiedVolume,
        count: providerBreakdown[0].verifiedCount,
        sharePct: providerBreakdown[0].sharePct,
      }
    : null;

  const topProject = projectBreakdown[0] && projectBreakdown[0].verifiedCount > 0
    ? {
        projectId: projectBreakdown[0].projectId,
        projectName: projectBreakdown[0].projectName,
        volume: projectBreakdown[0].verifiedVolume,
        count: projectBreakdown[0].verifiedCount,
        sharePct: projectBreakdown[0].sharePct,
      }
    : null;

  // Build monthlyHistory sorted chronologically (last 12+ months, filtered cleanly)
  const monthlyHistory = Array.from(monthlyMap.entries())
    .filter(([mk, data]) => mk >= oldest12MonthKey || data.verifiedCount > 0 || data.ordersCount > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, data]) => {
      const [y, m] = month.split('-').map(Number);
      const days =
        month === curMonth.yearMonth
          ? curMonth.daysElapsedInMonth
          : new Date(Date.UTC(y, m, 0)).getUTCDate();
      const vol = round2(data.verifiedVolume);
      return {
        month,
        verifiedVolume: vol,
        verifiedCount: data.verifiedCount,
        ordersCount: data.ordersCount,
        unclaimedCount: data.unclaimedCount,
        dailyAvgVolume: days > 0 ? round2(vol / days) : 0,
        avgTicketSize: data.verifiedCount > 0 ? round2(vol / data.verifiedCount) : 0,
      };
    });

  const dailyHistory = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, data]) => ({
      date,
      verifiedVolume: round2(data.verifiedVolume),
      verifiedCount: data.verifiedCount,
      ordersCount: data.ordersCount,
      unclaimedCount: data.unclaimedCount,
    }));

  return {
    periodInfo: {
      period: bounds.period,
      monthKey: bounds.monthKey,
      startIso: bounds.startEpochSec !== null ? new Date(bounds.startEpochSec * 1000).toISOString() : null,
      endIso: bounds.endEpochSec !== null ? new Date(bounds.endEpochSec * 1000).toISOString() : null,
      calendarDays,
      activeDays,
      timezone: 'Asia/Dhaka',
    },
    kpis: {
      verifiedVolume: effectiveVerifiedVol,
      verifiedCount,
      prevPeriodVolume: round2(prevPeriodVolume),
      prevPeriodCount,
      volumeChangePct:
        bounds.period === 'all_time' ? null : calcChangePct(effectiveVerifiedVol, prevPeriodVolume),
      countChangePct:
        bounds.period === 'all_time' ? null : calcChangePct(verifiedCount, prevPeriodCount),
      currentMonthKey: curMonth.yearMonth,
      lastMonthKey: curMonth.prevYearMonth,
      lastMonthVerifiedVolume: round2(lastMonthVerifiedVolume),
      lastMonthVerifiedCount,
      allTimeVerifiedVolume: round2(allTimeVerifiedVolume),
      allTimeVerifiedCount,
      dailyAvgVolume,
      activeDayAvgVolume,
      dailyAvgPayments,
      dailyAvgOrders,
      avgTicketSize,
      totalOrdersCount,
      paidOrdersCount,
      unclaimedCount,
      unclaimedVolume: round2(unclaimedVolume),
      pendingReviewCount,
      rejectedCount,
      autoVerifiedCount,
      manualVerifiedCount,
      autoVerifyRatePct,
    },
    story: {
      bestDay,
      peakHour,
      peakWindow,
      busiestWeekday,
      topProvider,
      topProject,
    },
    monthlyHistory,
    dailyHistory,
    hourlyDistribution: hourly.map((h) => ({ ...h, verifiedVolume: round2(h.verifiedVolume) })),
    weekdayDistribution: weekdays.map((w) => ({ ...w, verifiedVolume: round2(w.verifiedVolume) })),
    providerBreakdown,
    projectBreakdown,
  };
}

export interface AnalyticsHistoryItem {
  id: string;
  source: 'payments' | 'sms';
  externalRefId: string;
  title: string;
  subtitle: string;
  projectId: string | null;
  projectName: string | null;
  vertical: string | null;
  provider: string | null;
  status: string;
  amount: number;
  baseAmount: number;
  trxId: string | null;
  senderNumber: string | null;
  receiverNumber: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  matchType: string | null;
  resolutionSource: string | null;
  rawSms: string | null;
  smsSender: string | null;
  trustFlag: string | null;
  eventAt: string;
  createdAt: string;
  verifiedAt: string | null;
}

export interface AnalyticsHistoryResult {
  source: 'payments' | 'sms';
  items: AnalyticsHistoryItem[];
  total: number;
  summary: {
    verifiedVolume: number;
    verifiedCount: number;
  };
  limit: number;
  offset: number;
}

/**
 * Paginated multi-month history explorer for both payment intents and SMS ledger.
 */
export async function getMerchantAnalyticsHistory(
  db: AppDb,
  merchantId: string,
  query: AnalyticsHistoryQuery
): Promise<AnalyticsHistoryResult> {
  const bounds = getBdPeriodBounds(query.period, query.month, new Date());
  const statusFilter = query.status?.trim().toUpperCase();
  const search = query.search?.trim();
  const projectIdFilter = query.projectId?.trim() || undefined;

  if (query.source === 'sms') {
    const conds: SQL[] = [eq(smsLedger.merchantId, merchantId)];
    const tsExpr = normEpochSecSql(sql`COALESCE(${smsLedger.verifiedAt}, ${smsLedger.smsReceivedAt})`);

    if (bounds.startEpochSec !== null) {
      conds.push(sql`${tsExpr} >= ${bounds.startEpochSec}`);
    }
    if (bounds.endEpochSec !== null) {
      conds.push(sql`${tsExpr} < ${bounds.endEpochSec}`);
    }
    if (statusFilter && statusFilter !== 'ALL') {
      if (statusFilter === 'VERIFIED') {
        conds.push(inArray(smsLedger.status, ['VERIFIED', 'MANUAL_VERIFIED']));
      } else {
        conds.push(eq(smsLedger.status, statusFilter as typeof smsLedger.$inferSelect.status));
      }
    }
    if (query.provider) {
      conds.push(eq(smsLedger.provider, query.provider as MfsProvider));
    }
    if (search) {
      const pattern = `%${search}%`;
      const upperPattern = `%${search.toUpperCase()}%`;
      conds.push(
        or(
          like(smsLedger.trxId, upperPattern),
          like(smsLedger.senderNumber, pattern),
          like(smsLedger.receiverNumber, pattern),
          like(smsLedger.externalOrderId, pattern),
          like(smsLedger.rawSms, pattern)
        )!
      );
    }

    const whereClause = and(...conds);
    const [aggRows, rows] = await Promise.all([
      db
        .select({
          total: sql<number>`COUNT(*)`,
          verifiedCount: sql<number>`COALESCE(COUNT(CASE WHEN ${smsLedger.status} IN ('VERIFIED', 'MANUAL_VERIFIED') THEN 1 END), 0)`,
          verifiedVolume: sql<number>`COALESCE(SUM(CASE WHEN ${smsLedger.status} IN ('VERIFIED', 'MANUAL_VERIFIED') THEN ${smsLedger.amount} ELSE 0 END), 0)`,
        })
        .from(smsLedger)
        .where(whereClause),
      db
        .select()
        .from(smsLedger)
        .where(whereClause)
        .orderBy(desc(smsLedger.smsReceivedAt))
        .limit(query.limit)
        .offset(query.offset),
    ]);

    return {
      source: 'sms',
      items: rows.map((r) => ({
        id: r.id,
        source: 'sms',
        externalRefId: r.externalOrderId || r.trxId,
        title: r.externalOrderId ? `Order ${r.externalOrderId}` : `${r.provider} SMS`,
        subtitle: [r.provider, r.trxId, r.senderNumber].filter(Boolean).join(' · '),
        projectId: null,
        projectName: null,
        vertical: null,
        provider: r.provider,
        status: r.status,
        amount: Number(r.amount || 0),
        baseAmount: Number(r.amount || 0),
        trxId: r.trxId,
        senderNumber: r.senderNumber,
        receiverNumber: r.receiverNumber ?? null,
        customerName: null,
        customerPhone: r.senderNumber,
        customerEmail: null,
        matchType: r.matchType ?? null,
        resolutionSource: null,
        rawSms: r.rawSms,
        smsSender: r.smsSender ?? null,
        trustFlag: r.trustFlag ?? null,
        eventAt: (r.verifiedAt ?? r.smsReceivedAt).toISOString(),
        createdAt: r.smsReceivedAt.toISOString(),
        verifiedAt: r.verifiedAt ? r.verifiedAt.toISOString() : null,
      })),
      total: Number(aggRows[0]?.total || 0),
      summary: {
        verifiedVolume: round2(Number(aggRows[0]?.verifiedVolume || 0)),
        verifiedCount: Number(aggRows[0]?.verifiedCount || 0),
      },
      limit: query.limit,
      offset: query.offset,
    };
  }

  // Payments source
  const conds: SQL[] = [eq(paymentIntents.merchantId, merchantId)];
  const tsExpr = normEpochSecSql(
    sql`CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN COALESCE(${paymentIntents.verifiedAt}, ${paymentIntents.resolvedAt}, ${paymentIntents.updatedAt}) ELSE ${paymentIntents.createdAt} END`
  );
  const amtExpr = sql`COALESCE(${paymentIntents.paidAmount}, ${paymentIntents.uniqueAmount}, ${paymentIntents.baseAmount})`;

  if (bounds.startEpochSec !== null) {
    conds.push(sql`${tsExpr} >= ${bounds.startEpochSec}`);
  }
  if (bounds.endEpochSec !== null) {
    conds.push(sql`${tsExpr} < ${bounds.endEpochSec}`);
  }
  if (statusFilter && statusFilter !== 'ALL') {
    if (statusFilter === 'MANUAL_REVIEW') {
      conds.push(eq(paymentIntents.status, 'MANUAL_REVIEW_REQUIRED'));
    } else {
      conds.push(eq(paymentIntents.status, statusFilter as typeof paymentIntents.$inferSelect.status));
    }
  }
  if (query.provider) {
    conds.push(eq(paymentIntents.provider, query.provider as MfsProvider));
  }
  if (projectIdFilter) {
    conds.push(eq(paymentIntents.projectId, projectIdFilter));
  }
  if (search) {
    const pattern = `%${search}%`;
    const upperPattern = `%${search.toUpperCase()}%`;
    conds.push(
      or(
        like(paymentIntents.trxId, upperPattern),
        like(paymentIntents.externalRefId, pattern),
        like(paymentIntents.senderNumber, pattern),
        like(paymentIntents.customerJson, pattern),
        like(paymentIntents.displayJson, pattern)
      )!
    );
  }

  const whereClause = and(...conds);
  const [aggRows, rows] = await Promise.all([
    db
      .select({
        total: sql<number>`COUNT(*)`,
        verifiedCount: sql<number>`COALESCE(COUNT(CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN 1 END), 0)`,
        verifiedVolume: sql<number>`COALESCE(SUM(CASE WHEN ${paymentIntents.status} = 'VERIFIED' THEN ${amtExpr} ELSE 0 END), 0)`,
      })
      .from(paymentIntents)
      .where(whereClause),
    db
      .select({
        intent: paymentIntents,
        projectName: merchantProjects.name,
      })
      .from(paymentIntents)
      .leftJoin(merchantProjects, eq(merchantProjects.id, paymentIntents.projectId))
      .where(whereClause)
      .orderBy(desc(tsExpr))
      .limit(query.limit)
      .offset(query.offset),
  ]);

  return {
    source: 'payments',
    items: rows.map(({ intent, projectName }) => {
      const display = parseDisplayMetadata(intent.displayJson, projectName || 'ORBIT', intent.externalRefId);
      const cust = safeParseJsonObj(intent.customerJson);
      const customerName = typeof cust.name === 'string' && cust.name.trim() ? cust.name.trim() : null;
      const customerPhone = typeof cust.phone === 'string' && cust.phone.trim() ? cust.phone.trim() : null;
      const customerEmail = typeof cust.email === 'string' && cust.email.trim() ? cust.email.trim() : null;
      const amount = Number(intent.paidAmount ?? intent.uniqueAmount ?? intent.baseAmount ?? 0);
      const effectiveEventDate =
        intent.status === 'VERIFIED'
          ? intent.verifiedAt ?? intent.resolvedAt ?? intent.updatedAt
          : intent.createdAt;

      return {
        id: intent.id,
        source: 'payments',
        externalRefId: intent.externalRefId,
        title: display.title || customerName || intent.externalRefId,
        subtitle: [intent.provider, intent.trxId, intent.senderNumber || customerPhone]
          .filter(Boolean)
          .join(' · '),
        projectId: intent.projectId ?? null,
        projectName: projectName || display.appName || null,
        vertical: intent.vertical,
        provider: intent.provider ?? null,
        status: intent.status,
        amount,
        baseAmount: Number(intent.baseAmount || 0),
        trxId: intent.trxId ?? null,
        senderNumber: intent.senderNumber ?? null,
        receiverNumber: null,
        customerName,
        customerPhone,
        customerEmail,
        matchType: intent.matchType ?? null,
        resolutionSource: intent.resolutionSource ?? null,
        rawSms: null,
        smsSender: null,
        trustFlag: intent.trustFlag ?? null,
        eventAt: effectiveEventDate.toISOString(),
        createdAt: intent.createdAt.toISOString(),
        verifiedAt: intent.verifiedAt ? intent.verifiedAt.toISOString() : null,
      };
    }),
    total: Number(aggRows[0]?.total || 0),
    summary: {
      verifiedVolume: round2(Number(aggRows[0]?.verifiedVolume || 0)),
      verifiedCount: Number(aggRows[0]?.verifiedCount || 0),
    },
    limit: query.limit,
    offset: query.offset,
  };
}
