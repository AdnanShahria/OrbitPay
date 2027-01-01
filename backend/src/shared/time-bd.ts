import { sql, type SQL } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';

export const BD_OFFSET_SEC = 6 * 3600; // Asia/Dhaka = UTC+6
export const BD_OFFSET_MS = BD_OFFSET_SEC * 1000;
const DAY_SEC = 24 * 3600;

export type AnalyticsPeriod =
  | 'this_month'
  | 'last_month'
  | 'last_30d'
  | 'last_90d'
  | 'all_time'
  | 'month';

export interface BdMonthBounds {
  year: number;
  month: number; // 1..12
  yearMonth: string; // YYYY-MM
  startEpochSec: number;
  endEpochSec: number;
  prevYearMonth: string;
  prevStartEpochSec: number;
  prevEndEpochSec: number;
  daysElapsedInMonth: number;
  totalDaysInMonth: number;
}

export interface BdPeriodBounds {
  period: AnalyticsPeriod;
  monthKey: string | null; // YYYY-MM when period is this_month | last_month | month
  startEpochSec: number | null;
  endEpochSec: number | null;
  prevStartEpochSec: number | null;
  prevEndEpochSec: number | null;
  calendarDays: number;
  dailyChartStartEpochSec: number;
  dailyChartDays: number;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function formatBdYearMonth(year: number, month1Based: number): string {
  return `${year}-${pad2(month1Based)}`;
}

/**
 * Returns the UTC epoch seconds representing 00:00:00 Asia/Dhaka on the 1st of (year, month1Based).
 */
export function bdMonthStartEpochSec(year: number, month1Based: number): number {
  return Math.floor(Date.UTC(year, month1Based - 1, 1) / 1000) - BD_OFFSET_SEC;
}

/**
 * Returns the total number of calendar days in (year, month1Based).
 */
export function daysInYearMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

/**
 * Converts a UTC epoch-seconds timestamp to a YYYY-MM-DD date string in Asia/Dhaka (UTC+6).
 */
export function epochSecToBdDateKey(epochSec: number): string {
  const shifted = new Date((epochSec + BD_OFFSET_SEC) * 1000);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/**
 * Converts a UTC epoch-seconds timestamp to a YYYY-MM month string in Asia/Dhaka (UTC+6).
 */
export function epochSecToBdMonthKey(epochSec: number): string {
  const shifted = new Date((epochSec + BD_OFFSET_SEC) * 1000);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}`;
}

/**
 * Shifts a YYYY-MM string by deltaMonths (positive or negative).
 */
export function shiftYearMonth(yearMonth: string, deltaMonths: number): string {
  const [yStr, mStr] = yearMonth.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const totalMonths = y * 12 + (m - 1) + deltaMonths;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = ((totalMonths % 12) + 12) % 12 + 1;
  return formatBdYearMonth(nextYear, nextMonth);
}

/**
 * Computes exact Asia/Dhaka (UTC+6) calendar month bounds for `now`.
 */
export function getBdMonthBounds(now: Date = new Date()): BdMonthBounds {
  const shifted = new Date(now.getTime() + BD_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1; // 1..12
  const day = shifted.getUTCDate();

  const yearMonth = formatBdYearMonth(year, month);
  const startEpochSec = bdMonthStartEpochSec(year, month);

  const nextMonthYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const endEpochSec = bdMonthStartEpochSec(nextMonthYear, nextMonth);

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYearMonth = formatBdYearMonth(prevYear, prevMonth);
  const prevStartEpochSec = bdMonthStartEpochSec(prevYear, prevMonth);
  const prevEndEpochSec = startEpochSec;

  const totalDaysInMonth = daysInYearMonth(year, month);
  const daysElapsedInMonth = Math.max(1, Math.min(day, totalDaysInMonth));

  return {
    year,
    month,
    yearMonth,
    startEpochSec,
    endEpochSec,
    prevYearMonth,
    prevStartEpochSec,
    prevEndEpochSec,
    daysElapsedInMonth,
    totalDaysInMonth,
  };
}

/**
 * Computes UTC epoch-second boundaries for an analytics period in Asia/Dhaka (UTC+6).
 */
export function getBdPeriodBounds(
  period: AnalyticsPeriod,
  monthParam?: string,
  now: Date = new Date()
): BdPeriodBounds {
  const cur = getBdMonthBounds(now);
  const shifted = new Date(now.getTime() + BD_OFFSET_MS);
  const todayBdStartEpochSec =
    Math.floor(
      Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) / 1000
    ) - BD_OFFSET_SEC;

  if (period === 'this_month') {
    return {
      period,
      monthKey: cur.yearMonth,
      startEpochSec: cur.startEpochSec,
      endEpochSec: cur.endEpochSec,
      prevStartEpochSec: cur.prevStartEpochSec,
      prevEndEpochSec: cur.prevEndEpochSec,
      calendarDays: cur.daysElapsedInMonth,
      dailyChartStartEpochSec: cur.startEpochSec,
      dailyChartDays: cur.daysElapsedInMonth,
    };
  }

  if (period === 'last_month') {
    const [py, pm] = cur.prevYearMonth.split('-').map(Number);
    const totalDays = daysInYearMonth(py, pm);
    const prev2Key = shiftYearMonth(cur.prevYearMonth, -1);
    const [p2y, p2m] = prev2Key.split('-').map(Number);
    return {
      period,
      monthKey: cur.prevYearMonth,
      startEpochSec: cur.prevStartEpochSec,
      endEpochSec: cur.prevEndEpochSec,
      prevStartEpochSec: bdMonthStartEpochSec(p2y, p2m),
      prevEndEpochSec: cur.prevStartEpochSec,
      calendarDays: totalDays,
      dailyChartStartEpochSec: cur.prevStartEpochSec,
      dailyChartDays: totalDays,
    };
  }

  if (period === 'month' && monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
    const [y, m] = monthParam.split('-').map(Number);
    if (y >= 2020 && y <= 2100 && m >= 1 && m <= 12) {
      const startEpochSec = bdMonthStartEpochSec(y, m);
      const nextY = m === 12 ? y + 1 : y;
      const nextM = m === 12 ? 1 : m + 1;
      const endEpochSec = bdMonthStartEpochSec(nextY, nextM);
      const prevKey = shiftYearMonth(monthParam, -1);
      const [py, pm] = prevKey.split('-').map(Number);
      const totalDays = daysInYearMonth(y, m);
      const isCurrent = monthParam === cur.yearMonth;
      const calendarDays = isCurrent ? cur.daysElapsedInMonth : totalDays;

      return {
        period: 'month',
        monthKey: monthParam,
        startEpochSec,
        endEpochSec,
        prevStartEpochSec: bdMonthStartEpochSec(py, pm),
        prevEndEpochSec: startEpochSec,
        calendarDays,
        dailyChartStartEpochSec: startEpochSec,
        dailyChartDays: calendarDays,
      };
    }
  }

  if (period === 'last_30d') {
    const startEpochSec = todayBdStartEpochSec - 29 * DAY_SEC;
    const endEpochSec = todayBdStartEpochSec + DAY_SEC;
    return {
      period,
      monthKey: null,
      startEpochSec,
      endEpochSec,
      prevStartEpochSec: startEpochSec - 30 * DAY_SEC,
      prevEndEpochSec: startEpochSec,
      calendarDays: 30,
      dailyChartStartEpochSec: startEpochSec,
      dailyChartDays: 30,
    };
  }

  if (period === 'last_90d') {
    const startEpochSec = todayBdStartEpochSec - 89 * DAY_SEC;
    const endEpochSec = todayBdStartEpochSec + DAY_SEC;
    return {
      period,
      monthKey: null,
      startEpochSec,
      endEpochSec,
      prevStartEpochSec: startEpochSec - 90 * DAY_SEC,
      prevEndEpochSec: startEpochSec,
      calendarDays: 90,
      dailyChartStartEpochSec: todayBdStartEpochSec - 29 * DAY_SEC,
      dailyChartDays: 30,
    };
  }

  // all_time fallback
  return {
    period: 'all_time',
    monthKey: null,
    startEpochSec: null,
    endEpochSec: null,
    prevStartEpochSec: null,
    prevEndEpochSec: null,
    calendarDays: 0, // resolved dynamically from earliest record in service
    dailyChartStartEpochSec: todayBdStartEpochSec - 29 * DAY_SEC,
    dailyChartDays: 30,
  };
}

/**
 * Normalizes a SQLite integer timestamp expression to Unix epoch SECONDS,
 * handling both seconds (Drizzle default) and legacy milliseconds (> 1e10).
 */
export function normEpochSecSql(col: SQLiteColumn | SQL): SQL<number> {
  return sql<number>`(CASE WHEN ${col} > 10000000000 THEN CAST(${col} / 1000 AS INTEGER) ELSE ${col} END)`;
}

/**
 * SQLite expression returning `YYYY-MM` in Asia/Dhaka (UTC+6) from an epoch-seconds expression.
 */
export function bdMonthKeySql(epochSecExpr: SQL<number>): SQL<string> {
  return sql<string>`strftime('%Y-%m', ${epochSecExpr} + ${BD_OFFSET_SEC}, 'unixepoch')`;
}

/**
 * SQLite expression returning `YYYY-MM-DD` in Asia/Dhaka (UTC+6) from an epoch-seconds expression.
 */
export function bdDateKeySql(epochSecExpr: SQL<number>): SQL<string> {
  return sql<string>`strftime('%Y-%m-%d', ${epochSecExpr} + ${BD_OFFSET_SEC}, 'unixepoch')`;
}

/**
 * SQLite expression returning hour `0..23` in Asia/Dhaka (UTC+6) from an epoch-seconds expression.
 */
export function bdHourSql(epochSecExpr: SQL<number>): SQL<number> {
  return sql<number>`CAST(strftime('%H', ${epochSecExpr} + ${BD_OFFSET_SEC}, 'unixepoch') AS INTEGER)`;
}

/**
 * SQLite expression returning weekday `0..6` (0 = Sunday .. 6 = Saturday) in Asia/Dhaka (UTC+6).
 */
export function bdWeekdaySql(epochSecExpr: SQL<number>): SQL<number> {
  return sql<number>`CAST(strftime('%w', ${epochSecExpr} + ${BD_OFFSET_SEC}, 'unixepoch') AS INTEGER)`;
}
