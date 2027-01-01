import { useQuery } from '@tanstack/react-query';
import { authFetch, getAuthToken, unwrapApiResponse } from '@/shared/utils/api';
import type { MfsProvider } from '@/shared/utils/format';

export type AnalyticsPeriod =
  | 'this_month'
  | 'last_month'
  | 'last_30d'
  | 'last_90d'
  | 'all_time'
  | 'month';

export interface AnalyticsOverviewData {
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

export interface AnalyticsHistoryResponse {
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

export function useAnalyticsOverview(params: {
  merchantId?: string;
  period: AnalyticsPeriod;
  month?: string;
  projectId?: string;
}) {
  return useQuery<AnalyticsOverviewData>({
    queryKey: ['analytics', 'overview', params.merchantId || 'me', params.period, params.month || '', params.projectId || ''],
    queryFn: async () => {
      const qs = new URLSearchParams({ period: params.period });
      if (params.period === 'month' && params.month) qs.set('month', params.month);
      if (params.projectId) qs.set('projectId', params.projectId);
      const res = await authFetch(`/api/v1/analytics/overview?${qs.toString()}`);
      return unwrapApiResponse<AnalyticsOverviewData>(res, 'Failed to load analytics overview');
    },
    enabled: Boolean(getAuthToken()),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

export function useAnalyticsHistory(params: {
  merchantId?: string;
  source: 'payments' | 'sms';
  period: AnalyticsPeriod;
  month?: string;
  status?: string;
  provider?: MfsProvider | 'ALL';
  search?: string;
  projectId?: string;
  limit?: number;
  offset?: number;
}) {
  return useQuery<AnalyticsHistoryResponse>({
    queryKey: [
      'analytics',
      'history',
      params.merchantId || 'me',
      params.source,
      params.period,
      params.month || '',
      params.status || 'ALL',
      params.provider || 'ALL',
      params.search || '',
      params.projectId || '',
      params.limit || 25,
      params.offset || 0,
    ],
    queryFn: async () => {
      const qs = new URLSearchParams({
        source: params.source,
        period: params.period,
        limit: String(params.limit || 25),
        offset: String(params.offset || 0),
      });
      if (params.period === 'month' && params.month) qs.set('month', params.month);
      if (params.status && params.status !== 'ALL') qs.set('status', params.status);
      if (params.provider && params.provider !== 'ALL') qs.set('provider', params.provider);
      if (params.search?.trim()) qs.set('search', params.search.trim());
      if (params.projectId) qs.set('projectId', params.projectId);
      const res = await authFetch(`/api/v1/analytics/history?${qs.toString()}`);
      return unwrapApiResponse<AnalyticsHistoryResponse>(res, 'Failed to load history');
    },
    enabled: Boolean(getAuthToken()),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });
}
