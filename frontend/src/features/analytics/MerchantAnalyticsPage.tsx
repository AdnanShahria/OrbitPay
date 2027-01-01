import { useState, useMemo } from 'react';
import {
  useAnalyticsHistory,
  useAnalyticsOverview,
  type AnalyticsHistoryItem,
  type AnalyticsPeriod,
} from './useAnalytics';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/base/card/card';
import { Button } from '@/components/base/buttons/button';
import { Chip } from '@/components/base/badges/chip';
import { PillTabList, PillTab } from '@/components/base/tabs/pill-tab';
import { SearchField } from '@/components/base/search-field/search-field';
import { Select, SelectItem } from '@/components/base/select/select';
import { Skeleton } from '@/components/base/skeleton/skeleton';
import {
  Table,
  TableHeader,
  TableColumn,
  TableBody,
  TableRow,
  TableCell,
} from '@/components/base/table/table';
import { toast } from '@/components/base/toast/toast';
import { formatBDT, formatDate, MFS_METADATA, type MfsProvider } from '@/shared/utils/format';
import { cx } from '@/utils/cx';
import {
  RiRefreshLine,
  RiCalendarLine,
  RiTimeLine,
  RiBarChartBoxLine,
  RiFileCopyLine,
  RiCheckLine,
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiCloseLine,
} from '@remixicon/react';

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PAGE_SIZE = 25;

function formatMonthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return yearMonth;
  return new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' }).format(
    new Date(Date.UTC(y, m - 1, 15))
  );
}

function formatMonthShort(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return yearMonth;
  return new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'Asia/Dhaka' }).format(
    new Date(Date.UTC(y, m - 1, 15))
  );
}

function formatDayShort(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'Asia/Dhaka' }).format(
    new Date(Date.UTC(y, m - 1, d, 6, 0, 0))
  );
}

function formatHour12(hour24: number): string {
  const h = ((hour24 % 24) + 24) % 24;
  const suffix = h < 12 ? 'AM' : 'PM';
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${h12}:00 ${suffix}`;
}

export function MerchantAnalyticsPage({ merchantId }: { merchantId?: string }) {
  const [period, setPeriod] = useState<AnalyticsPeriod>('this_month');
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [chartMode, setChartMode] = useState<'monthly' | 'daily'>('monthly');

  const [historySource, setHistorySource] = useState<'payments' | 'sms'>('payments');
  const [historyStatus, setHistoryStatus] = useState<string>('ALL');
  const [historyProvider, setHistoryProvider] = useState<MfsProvider | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [inspectedItem, setInspectedItem] = useState<AnalyticsHistoryItem | null>(null);

  const overviewQuery = useAnalyticsOverview({
    merchantId,
    period,
    month: period === 'month' ? selectedMonth : undefined,
  });

  const historyQuery = useAnalyticsHistory({
    merchantId,
    source: historySource,
    period,
    month: period === 'month' ? selectedMonth : undefined,
    status: historyStatus,
    provider: historyProvider,
    search: searchQuery,
    limit: PAGE_SIZE,
    offset,
  });

  const data = overviewQuery.data;
  const kpis = data?.kpis;
  const story = data?.story;

  const activeMonthsDesc = useMemo(
    () => [...(data?.monthlyHistory ?? [])].sort((a, b) => b.month.localeCompare(a.month)),
    [data?.monthlyHistory]
  );

  const hourBlocks = useMemo(() => {
    const labels = ['12a–3a', '3a–6a', '6a–9a', '9a–12p', '12p–3p', '3p–6p', '6p–9p', '9p–12a'];
    const hourly = data?.hourlyDistribution ?? [];
    return labels.map((label, blockIdx) => {
      const slice = hourly.filter((h) => h.hour >= blockIdx * 3 && h.hour < blockIdx * 3 + 3);
      return {
        label,
        blockIdx,
        activity: slice.reduce((acc, s) => acc + s.totalActivityCount, 0),
        volume: slice.reduce((acc, s) => acc + s.verifiedVolume, 0),
      };
    });
  }, [data?.hourlyDistribution]);

  const maxHourActivity = Math.max(1, ...hourBlocks.map((b) => b.activity));
  const peakBlockIdx = story?.peakHour ? Math.floor(story.peakHour.hour24 / 3) : -1;

  const monthlySeries = data?.monthlyHistory ?? [];
  const maxMonthVol = Math.max(1, ...monthlySeries.map((m) => m.verifiedVolume));

  const dailySeries = data?.dailyHistory ?? [];
  const maxDayVol = Math.max(1, ...dailySeries.map((d) => d.verifiedVolume));

  const weekdaySeries = data?.weekdayDistribution ?? [];
  const maxWeekdayVol = Math.max(1, ...weekdaySeries.map((w) => w.verifiedVolume));

  const storyBullets = useMemo(() => {
    if (!data || !kpis || !story) return [];
    const lines: string[] = [];
    if (period === 'this_month' && kpis.verifiedCount === 0 && kpis.lastMonthVerifiedVolume > 0) {
      lines.push(
        `New month started — ${formatMonthLabel(kpis.lastMonthKey)} closed with ${formatBDT(kpis.lastMonthVerifiedVolume)} across ${kpis.lastMonthVerifiedCount} verified payments.`
      );
    }
    if (story.bestDay) {
      lines.push(
        `Best day: ${formatDayShort(story.bestDay.date)} with ${formatBDT(story.bestDay.volume)} (${story.bestDay.count} verified).`
      );
    }
    if (story.peakWindow) {
      lines.push(
        `Most active order time: ${formatHour12(story.peakWindow.startHour24)} – ${formatHour12(story.peakWindow.endHour24)} (${story.peakWindow.count} orders & payments).`
      );
    }
    if (story.busiestWeekday) {
      lines.push(
        `Busiest weekday: ${WEEKDAY_NAMES[story.busiestWeekday.weekday] || '—'} (${formatBDT(story.busiestWeekday.volume)}).`
      );
    }
    if (story.topProvider) {
      const provName = MFS_METADATA[story.topProvider.provider as MfsProvider]?.name || story.topProvider.provider;
      lines.push(
        `Top MFS provider: ${provName} with ${story.topProvider.sharePct.toFixed(1)}% share (${formatBDT(story.topProvider.volume)}).`
      );
    }
    return lines;
  }, [data, kpis, story, period]);

  const handleSelectPeriod = (next: AnalyticsPeriod) => {
    setPeriod(next);
    setSelectedMonth('');
    setOffset(0);
  };

  const handleDrillMonth = (monthKey: string) => {
    setPeriod('month');
    setSelectedMonth(monthKey);
    setChartMode('daily');
    setOffset(0);
  };

  const handleCopy = (trxId: string) => {
    navigator.clipboard.writeText(trxId);
    setCopiedId(trxId);
    toast.success('TrxID copied', { description: trxId });
    setTimeout(() => setCopiedId(null), 1600);
  };

  const periodPresets: Array<{ id: AnalyticsPeriod; label: string }> = [
    { id: 'this_month', label: 'This Month' },
    { id: 'last_month', label: 'Last Month' },
    { id: 'last_30d', label: '30 Days' },
    { id: 'last_90d', label: '90 Days' },
    { id: 'all_time', label: 'All Time' },
  ];

  const historyItems = historyQuery.data?.items ?? [];
  const historyTotal = historyQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(historyTotal / PAGE_SIZE));
  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;

  return (
    <div className="space-y-6">
      {/* Period & Month Filter Bar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <PillTabList aria-label="Analytics period selector" className="flex-wrap">
            {periodPresets.map((p) => (
              <PillTab
                key={p.id}
                variant="gray"
                isSelected={period === p.id}
                onSelect={() => handleSelectPeriod(p.id)}
              >
                {p.label}
              </PillTab>
            ))}
          </PillTabList>

          {activeMonthsDesc.length > 0 && (
            <Select
              aria-label="Jump to specific month"
              size="md"
              placeholder="Pick month"
              selectedKey={period === 'month' && selectedMonth ? selectedMonth : undefined}
              onSelectionChange={(key) => {
                if (key != null) {
                  handleDrillMonth(String(key));
                }
              }}
              className="min-w-40"
            >
              {activeMonthsDesc.map((m) => (
                <SelectItem key={m.month} id={m.month} textValue={formatMonthLabel(m.month)}>
                  <div className="flex items-center justify-between gap-3">
                    <span>{formatMonthLabel(m.month)}</span>
                    <span className="font-mono text-caption-2-medium text-text-tertiary tabular-nums">
                      {formatBDT(m.verifiedVolume)}
                    </span>
                  </div>
                </SelectItem>
              ))}
            </Select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-caption-1-regular text-text-tertiary">
            <RiTimeLine className="size-3.5" aria-hidden />
            <span>Asia/Dhaka (UTC+6)</span>
          </span>
          <Button
            variant="secondary"
            size="small"
            leadingIcon={RiRefreshLine}
            isLoading={overviewQuery.isFetching || historyQuery.isFetching}
            onClick={() => {
              overviewQuery.refetch();
              historyQuery.refetch();
            }}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Summary Row */}
      {overviewQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-33 w-full rounded-3xl" />
          ))}
        </div>
      ) : kpis ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card>
            <CardContent className="p-5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption-1-medium text-text-secondary">Verified volume</span>
                {kpis.volumeChangePct !== null && (
                  <Chip
                    variant="caption"
                    color={kpis.volumeChangePct > 0 ? 'lime' : kpis.volumeChangePct < 0 ? 'rose' : 'neutral'}
                  >
                    {kpis.volumeChangePct > 0 ? '+' : ''}
                    {kpis.volumeChangePct.toFixed(1)}%
                  </Chip>
                )}
              </div>
              <div className="text-title-1-medium font-semibold text-text-primary tabular-nums tnum">
                {formatBDT(kpis.verifiedVolume)}
              </div>
              <p className="text-caption-1-regular text-text-tertiary tabular-nums tnum">
                Last month: {formatBDT(kpis.lastMonthVerifiedVolume)} ({kpis.lastMonthVerifiedCount})
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5 space-y-1.5">
              <span className="text-caption-1-medium text-text-secondary">Daily average</span>
              <div className="text-title-1-medium font-semibold text-text-primary tabular-nums tnum">
                {formatBDT(kpis.dailyAvgVolume)}
              </div>
              <p className="text-caption-1-regular text-text-tertiary tabular-nums tnum">
                {kpis.dailyAvgOrders.toFixed(1)} orders/day · {kpis.dailyAvgPayments.toFixed(1)} payments/day
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5 space-y-1.5">
              <span className="text-caption-1-medium text-text-secondary">Average order value</span>
              <div className="text-title-1-medium font-semibold text-text-primary tabular-nums tnum">
                {formatBDT(kpis.avgTicketSize)}
              </div>
              <p className="text-caption-1-regular text-text-tertiary tabular-nums tnum">
                {kpis.verifiedCount.toLocaleString()} verified · All-time {kpis.allTimeVerifiedCount.toLocaleString()}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5 space-y-1.5">
              <span className="text-caption-1-medium text-text-secondary">Auto-verify rate</span>
              <div className="text-title-1-medium font-semibold text-text-primary tabular-nums tnum">
                {kpis.autoVerifyRatePct.toFixed(1)}%
              </div>
              <p className="text-caption-1-regular text-text-tertiary tabular-nums tnum">
                {kpis.autoVerifiedCount} auto · {kpis.manualVerifiedCount} manual · {kpis.unclaimedCount} unclaimed
              </p>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* Story Highlights Card */}
      {storyBullets.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-headline-medium flex items-center gap-2">
              <RiCalendarLine className="size-4 text-foreground-icon-secondary" aria-hidden />
              <span>Period story &amp; key insights</span>
            </CardTitle>
            <CardDescription>
              Automatic breakdown calculated in Bangladesh Standard Time (Asia/Dhaka).
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2">
            {storyBullets.map((line, i) => (
              <div
                key={i}
                className="flex items-start gap-2.5 rounded-2xl bg-background-secondary-default border border-separator-border px-3.5 py-2.5 text-caption-1-regular text-text-secondary tabular-nums"
              >
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-text-primary" aria-hidden />
                <span>{line}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Main Chart Grid: Wide History Chart + Peak Hours / Breakdowns */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Columns: Monthly / Daily Bar Chart + Clickable Monthly Table */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-headline-medium flex items-center gap-2">
                <RiBarChartBoxLine className="size-4 text-foreground-icon-secondary" aria-hidden />
                <span>{chartMode === 'monthly' ? '12-month verified history' : 'Daily verified history'}</span>
              </CardTitle>
              <CardDescription>
                {chartMode === 'monthly'
                  ? 'Select any month bar or row below to inspect its daily chart and full records.'
                  : `Day-by-day totals for ${period === 'month' && selectedMonth ? formatMonthLabel(selectedMonth) : period.replace('_', ' ')}.`}
              </CardDescription>
            </div>
            <PillTabList aria-label="Chart granularity">
              <PillTab variant="gray" isSelected={chartMode === 'monthly'} onSelect={() => setChartMode('monthly')}>
                Monthly
              </PillTab>
              <PillTab variant="gray" isSelected={chartMode === 'daily'} onSelect={() => setChartMode('daily')}>
                Daily
              </PillTab>
            </PillTabList>
          </CardHeader>

          <CardContent className="space-y-5">
            {chartMode === 'monthly' ? (
              <>
                <div className="h-48 w-full flex items-end gap-2 pt-4 pb-2 border-b border-separator-border">
                  {monthlySeries.map((m) => {
                    const heightPct =
                      m.verifiedVolume > 0 ? Math.max(6, Math.round((m.verifiedVolume / maxMonthVol) * 100)) : 2;
                    const isSelected = period === 'month' && selectedMonth === m.month;
                    return (
                      <button
                        key={m.month}
                        type="button"
                        onClick={() => handleDrillMonth(m.month)}
                        title={`${formatMonthLabel(m.month)}: ${formatBDT(m.verifiedVolume)} (${m.verifiedCount} verified)`}
                        className="flex-1 h-full flex flex-col items-center justify-end gap-1.5 group cursor-pointer"
                      >
                        <div className="w-full flex-1 flex items-end justify-center">
                          <div
                            className={cx(
                              'w-full max-w-8.5 rounded-t-md transition-colors',
                              isSelected
                                ? 'bg-text-primary'
                                : m.verifiedVolume > 0
                                  ? 'bg-status-lime-text/70 group-hover:bg-text-primary'
                                  : 'bg-background-secondary-default',
                            )}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span
                          className={cx(
                            'text-caption-2-medium tabular-nums truncate',
                            isSelected ? 'text-text-primary font-semibold' : 'text-text-tertiary',
                          )}
                        >
                          {formatMonthShort(m.month)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="overflow-x-auto">
                  <Table aria-label="Monthly breakdown table">
                    <TableHeader>
                      <TableColumn isRowHeader>Month</TableColumn>
                      <TableColumn>Verified volume</TableColumn>
                      <TableColumn>Verified</TableColumn>
                      <TableColumn>Orders</TableColumn>
                      <TableColumn>Daily avg</TableColumn>
                      <TableColumn>Unclaimed</TableColumn>
                    </TableHeader>
                    <TableBody>
                      {activeMonthsDesc.map((m) => (
                        <TableRow
                          key={m.month}
                          id={m.month}
                          onAction={() => handleDrillMonth(m.month)}
                          className="cursor-pointer"
                        >
                          <TableCell className="font-medium text-text-primary whitespace-nowrap">
                            {formatMonthLabel(m.month)}
                          </TableCell>
                          <TableCell className="font-mono tabular-nums tnum text-text-primary">
                            {formatBDT(m.verifiedVolume)}
                          </TableCell>
                          <TableCell className="tabular-nums tnum text-text-secondary">
                            {m.verifiedCount}
                          </TableCell>
                          <TableCell className="tabular-nums tnum text-text-secondary">
                            {m.ordersCount}
                          </TableCell>
                          <TableCell className="font-mono tabular-nums tnum text-text-secondary">
                            {formatBDT(m.dailyAvgVolume)}
                          </TableCell>
                          <TableCell className="tabular-nums tnum text-text-secondary">
                            {m.unclaimedCount}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </>
            ) : (
              <>
                <div className="h-48 w-full flex items-end gap-1 pt-4 pb-2 border-b border-separator-border">
                  {dailySeries.map((d) => {
                    const heightPct =
                      d.verifiedVolume > 0 ? Math.max(6, Math.round((d.verifiedVolume / maxDayVol) * 100)) : 2;
                    return (
                      <div
                        key={d.date}
                        title={`${formatDayShort(d.date)}: ${formatBDT(d.verifiedVolume)} (${d.verifiedCount} verified, ${d.ordersCount} orders)`}
                        className="flex-1 h-full flex items-end justify-center group"
                      >
                        <div
                          className={cx(
                            'w-full rounded-t-sm transition-colors',
                            d.verifiedVolume > 0
                              ? 'bg-text-primary/85 group-hover:bg-text-primary'
                              : 'bg-background-secondary-default',
                          )}
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
                  {[...dailySeries]
                    .sort((a, b) => b.date.localeCompare(a.date))
                    .map((d) => (
                      <div
                        key={d.date}
                        className="flex items-center justify-between gap-2 rounded-xl border border-separator-border bg-background-secondary-default/50 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="text-caption-1-semibold text-text-primary tabular-nums">
                            {formatDayShort(d.date)}
                          </div>
                          <div className="text-caption-2-medium text-text-tertiary tabular-nums">
                            {d.verifiedCount} verified · {d.ordersCount} orders
                            {d.unclaimedCount > 0 ? ` · ${d.unclaimedCount} unclaimed` : ''}
                          </div>
                        </div>
                        <span className="font-mono text-caption-1-semibold text-text-primary tabular-nums tnum whitespace-nowrap">
                          {formatBDT(d.verifiedVolume)}
                        </span>
                      </div>
                    ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Right Column: Peak Order Hours, Weekday & Provider Breakdown */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-headline-medium">Peak order hours</CardTitle>
                {story?.peakHour && (
                  <Chip variant="caption" color="neutral">
                    {formatHour12(story.peakHour.hour24)}
                  </Chip>
                )}
              </div>
              <CardDescription>3-hour blocks in Asia/Dhaka time.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="h-36 flex items-end gap-2">
                {hourBlocks.map((b) => {
                  const pct = b.activity > 0 ? Math.max(8, Math.round((b.activity / maxHourActivity) * 100)) : 3;
                  const isPeak = b.activity > 0 && b.blockIdx === peakBlockIdx;
                  return (
                    <div
                      key={b.label}
                      title={`${b.label}: ${b.activity} orders/payments · ${formatBDT(b.volume)}`}
                      className="flex-1 h-full flex flex-col items-center justify-end gap-1"
                    >
                      {b.activity > 0 && (
                        <span className="text-caption-2-medium text-text-tertiary tabular-nums">
                          {b.activity}
                        </span>
                      )}
                      <div className="w-full flex-1 flex items-end justify-center">
                        <div
                          className={cx(
                            'w-full rounded-t-sm',
                            isPeak
                              ? 'bg-text-primary'
                              : b.activity > 0
                                ? 'bg-text-secondary/35'
                                : 'bg-background-secondary-default',
                          )}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-text-tertiary tabular-nums whitespace-nowrap">
                        {b.label.split('–')[0]}
                      </span>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-headline-medium">Weekday rhythm</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {weekdaySeries.map((w) => {
                const pct = Math.min(100, Math.round((w.verifiedVolume / maxWeekdayVol) * 100));
                return (
                  <div key={w.weekday} className="flex items-center gap-2.5">
                    <span className="w-9 text-caption-1-medium text-text-secondary shrink-0">
                      {WEEKDAY_SHORT[w.weekday]}
                    </span>
                    <div className="flex-1 h-1.5 rounded-full bg-background-secondary-default overflow-hidden">
                      <div
                        className={cx(
                          'h-full rounded-full',
                          w.verifiedVolume === maxWeekdayVol && w.verifiedVolume > 0
                            ? 'bg-text-primary'
                            : 'bg-text-secondary/45',
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="text-caption-2-medium font-mono text-text-tertiary tabular-nums tnum whitespace-nowrap">
                      {formatBDT(w.verifiedVolume)}
                    </span>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-headline-medium">Provider share</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {(data?.providerBreakdown ?? []).length === 0 ? (
                <p className="text-caption-1-regular text-text-tertiary">No verified provider data in this period.</p>
              ) : (
                data!.providerBreakdown.map((p) => {
                  const meta = MFS_METADATA[p.provider as MfsProvider];
                  return (
                    <div key={p.provider} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-caption-1-regular">
                        <span className="inline-flex items-center gap-1.5 text-text-primary font-medium">
                          <span
                            aria-hidden
                            className="size-2 rounded-full"
                            style={{ backgroundColor: meta?.color || 'var(--color-text-secondary)' }}
                          />
                          {meta?.name || p.provider}
                        </span>
                        <span className="font-mono text-text-secondary tabular-nums tnum">
                          {formatBDT(p.verifiedVolume)} · {p.sharePct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-background-secondary-default overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, Math.max(0, p.sharePct))}%`,
                            backgroundColor: meta?.color || 'var(--color-text-primary)',
                          }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Full Multi-Month History Ledger */}
      <Card>
        <div className="flex flex-col gap-3 border-b border-separator-border p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <PillTabList aria-label="History source">
              <PillTab
                variant="gray"
                isSelected={historySource === 'payments'}
                onSelect={() => {
                  setHistorySource('payments');
                  setHistoryStatus('ALL');
                  setOffset(0);
                }}
              >
                Verified &amp; Submitted Payments
              </PillTab>
              <PillTab
                variant="gray"
                isSelected={historySource === 'sms'}
                onSelect={() => {
                  setHistorySource('sms');
                  setHistoryStatus('ALL');
                  setOffset(0);
                }}
              >
                SMS Ledger
              </PillTab>
            </PillTabList>

            <span className="text-caption-1-regular text-text-secondary tabular-nums tnum">
              {historyTotal.toLocaleString()} records · Verified{' '}
              <strong className="text-text-primary">
                {formatBDT(historyQuery.data?.summary.verifiedVolume ?? 0)}
              </strong>{' '}
              ({historyQuery.data?.summary.verifiedCount ?? 0})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SearchField
              aria-label="Search history"
              placeholder="Search TrxID, customer, order..."
              value={searchQuery}
              onChange={(val) => {
                setSearchQuery(val);
                setOffset(0);
              }}
              shape="pill"
              className="w-full sm:w-64"
            />

            <Select
              aria-label="Filter status"
              size="md"
              selectedKey={historyStatus}
              onSelectionChange={(k) => {
                if (k != null) {
                  setHistoryStatus(String(k));
                  setOffset(0);
                }
              }}
              className="min-w-35"
            >
              {(historySource === 'payments'
                ? [
                    { id: 'ALL', label: 'All statuses' },
                    { id: 'VERIFIED', label: 'Verified' },
                    { id: 'MANUAL_REVIEW', label: 'Manual review' },
                    { id: 'REJECTED', label: 'Rejected' },
                  ]
                : [
                    { id: 'ALL', label: 'All statuses' },
                    { id: 'VERIFIED', label: 'Verified' },
                    { id: 'UNCLAIMED', label: 'Unclaimed' },
                  ]
              ).map((opt) => (
                <SelectItem key={opt.id} id={opt.id} textValue={opt.label}>
                  {opt.label}
                </SelectItem>
              ))}
            </Select>

            <Select
              aria-label="Filter provider"
              size="md"
              selectedKey={historyProvider}
              onSelectionChange={(k) => {
                if (k != null) {
                  setHistoryProvider(String(k) as MfsProvider | 'ALL');
                  setOffset(0);
                }
              }}
              className="min-w-35"
            >
              {[
                { id: 'ALL', label: 'All providers' },
                { id: 'BKASH', label: 'bKash' },
                { id: 'NAGAD', label: 'Nagad' },
                { id: 'ROCKET', label: 'Rocket' },
                { id: 'UPAY', label: 'Upay' },
                { id: 'CELLFIN', label: 'Cellfin' },
              ].map((opt) => (
                <SelectItem key={opt.id} id={opt.id} textValue={opt.label}>
                  {opt.label}
                </SelectItem>
              ))}
            </Select>
          </div>
        </div>

        {historyQuery.isLoading ? (
          <div className="p-5 space-y-2.5">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-11 w-full rounded-xl" />
            ))}
          </div>
        ) : historyItems.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-body-medium text-text-primary">No matching history records</p>
            <p className="mt-1 text-caption-1-regular text-text-secondary">
              Try switching to All Time or choosing another month.
            </p>
          </div>
        ) : (
          <>
            <Table aria-label="Full analytics history table">
              <TableHeader>
                <TableColumn isRowHeader>Title / Reference</TableColumn>
                <TableColumn>Project</TableColumn>
                <TableColumn>Provider &amp; TrxID</TableColumn>
                <TableColumn>Amount</TableColumn>
                <TableColumn>Status</TableColumn>
                <TableColumn>Timestamp</TableColumn>
              </TableHeader>
              <TableBody>
                {historyItems.map((item) => {
                  const meta = item.provider ? MFS_METADATA[item.provider as MfsProvider] : null;
                  const isVerified = item.status === 'VERIFIED' || item.status === 'MANUAL_VERIFIED';
                  return (
                    <TableRow
                      key={`${item.source}_${item.id}`}
                      id={item.id}
                      onAction={() => setInspectedItem(item)}
                      className="cursor-pointer"
                    >
                      <TableCell>
                        <div className="min-w-0">
                          <div className="font-medium text-text-primary truncate max-w-55">
                            {item.title || item.externalRefId}
                          </div>
                          <div className="text-caption-2-medium font-mono text-text-tertiary truncate max-w-55">
                            {item.externalRefId}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-text-secondary whitespace-nowrap">
                        {item.projectName || '—'}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                          {meta && (
                            <span
                              className="size-2 rounded-full shrink-0"
                              style={{ backgroundColor: meta.color }}
                              aria-hidden
                            />
                          )}
                          <span className="font-mono text-caption-1-medium text-text-primary tabular-nums">
                            {item.trxId || '—'}
                          </span>
                          {item.trxId && (
                            <Button
                              variant="ghost"
                              size="xs"
                              iconOnly
                              leadingIcon={copiedId === item.trxId ? RiCheckLine : RiFileCopyLine}
                              aria-label={`Copy ${item.trxId}`}
                              onClick={() => handleCopy(item.trxId!)}
                            />
                          )}
                        </div>
                      </TableCell>
                      <TableCell
                        className={cx(
                          'font-mono font-semibold tabular-nums tnum whitespace-nowrap',
                          isVerified ? 'text-status-lime-text' : 'text-text-primary',
                        )}
                      >
                        {formatBDT(item.amount)}
                      </TableCell>
                      <TableCell>
                        <Chip
                          variant="caption"
                          color={
                            isVerified
                              ? 'lime'
                              : item.status === 'REJECTED'
                                ? 'rose'
                                : 'neutral'
                          }
                        >
                          {item.status.replace(/_/g, ' ')}
                        </Chip>
                      </TableCell>
                      <TableCell className="text-caption-1-regular text-text-secondary whitespace-nowrap tabular-nums">
                        {formatDate(item.eventAt)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            <div className="flex items-center justify-between gap-3 border-t border-separator-border px-5 py-3">
              <span className="text-caption-1-regular text-text-secondary tabular-nums">
                Page {currentPage} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="small"
                  leadingIcon={RiArrowLeftSLine}
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                >
                  Prev
                </Button>
                <Button
                  variant="secondary"
                  size="small"
                  trailingIcon={RiArrowRightSLine}
                  disabled={offset + PAGE_SIZE >= historyTotal}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      {/* Lightweight Detail Modal */}
      {inspectedItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setInspectedItem(null)}
        >
          <div
            className="w-full max-w-lg rounded-3xl border border-separator-border bg-background-primary-default p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-title-3-semibold text-text-primary">
                  {inspectedItem.title || inspectedItem.externalRefId}
                </h3>
                <p className="text-caption-1-regular text-text-tertiary tabular-nums">
                  {formatDate(inspectedItem.eventAt)}
                </p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                leadingIcon={RiCloseLine}
                aria-label="Close detail"
                onClick={() => setInspectedItem(null)}
              />
            </div>
            <div className="space-y-2 text-caption-1-regular border-y border-separator-border py-4">
              <div className="flex justify-between gap-4">
                <span className="text-text-tertiary">Amount</span>
                <span className="font-mono font-semibold text-text-primary tabular-nums">
                  {formatBDT(inspectedItem.amount)}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-text-tertiary">Status</span>
                <span className="font-medium text-text-primary">{inspectedItem.status}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-text-tertiary">Reference</span>
                <span className="font-mono text-text-primary">{inspectedItem.externalRefId}</span>
              </div>
              {inspectedItem.trxId && (
                <div className="flex justify-between gap-4">
                  <span className="text-text-tertiary">TrxID</span>
                  <span className="font-mono text-text-primary">{inspectedItem.trxId}</span>
                </div>
              )}
              {inspectedItem.senderNumber && (
                <div className="flex justify-between gap-4">
                  <span className="text-text-tertiary">Sender</span>
                  <span className="font-mono text-text-primary">{inspectedItem.senderNumber}</span>
                </div>
              )}
              {inspectedItem.receiverNumber && (
                <div className="flex justify-between gap-4">
                  <span className="text-text-tertiary">Receiver SIM</span>
                  <span className="font-mono text-text-primary">{inspectedItem.receiverNumber}</span>
                </div>
              )}
              {inspectedItem.projectName && (
                <div className="flex justify-between gap-4">
                  <span className="text-text-tertiary">Project</span>
                  <span className="text-text-primary">{inspectedItem.projectName}</span>
                </div>
              )}
            </div>
            {inspectedItem.rawSms && (
              <div className="rounded-xl bg-background-secondary-default border border-separator-border p-3 font-mono text-caption-2-medium text-text-secondary wrap-break-word">
                {inspectedItem.rawSms}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
