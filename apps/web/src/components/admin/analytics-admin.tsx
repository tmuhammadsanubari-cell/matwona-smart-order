'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ANALYTICS_EXPORT_REPORTS, ANALYTICS_GRANULARITIES, ANALYTICS_SOURCES, formatRupiah } from 'shared';
import type {
  AnalyticsComparison,
  AnalyticsExportReport,
  AnalyticsGranularity,
  AnalyticsPeakHoursResult,
  AnalyticsSource,
  AnalyticsTopItem,
  AnalyticsTrendPoint,
  MenuEngineeringResult,
  RecommendationPerformanceResult,
} from 'shared';
import { Button } from '@/components/ui';
import { ApiClientError } from '@/lib/api';
import { shiftYmd, todayWib } from '@/lib/cashier-board';
import { staffFetch } from '@/lib/staff-api';
import { downloadStaffFile } from '@/lib/staff-download';
import {
  fillTrend,
  formatNumber,
  formatPercent,
  MenuEngineeringChart,
  PeakHoursHeatmap,
  RecommendationPerformance,
  StatTile,
  TopItemsChart,
  TrendChart,
} from './analytics-charts';
import { Section } from './analytics-section';
import { AdminNotice } from './admin-notice';

interface Summary {
  totalRevenue: number;
  totalOrders: number;
  paidOrders: number;
  averageOrderValue: number;
  digitalSharePercent: number;
  comparison: AnalyticsComparison;
  paymentMethods: Array<{ method: string; count: number; total: number }>;
}
interface SalesTrend {
  from: string;
  to: string;
  granularity: AnalyticsGranularity;
  points: AnalyticsTrendPoint[];
}

const SOURCE_LABEL: Record<AnalyticsSource, string> = { all: 'Semua sumber', digital: 'Pesanan digital', olsera: 'Impor Olsera' };
const GRANULARITY_LABEL: Record<AnalyticsGranularity, string> = { day: 'Harian', week: 'Mingguan', month: 'Bulanan' };
const REPORT_LABEL: Record<AnalyticsExportReport, string> = {
  summary: 'Ringkasan',
  'top-items': 'Menu Terlaris',
  'menu-engineering': 'Menu Engineering',
};
const METHOD_LABEL: Record<string, string> = { CASHIER: 'Bayar di kasir', QRIS: 'QRIS' };

const FIELD = 'min-h-11 min-w-0 rounded-control border-[1.5px] border-line-strong bg-surface px-3 text-base text-ink focus:border-primary focus:outline-none';
const LABEL = 'flex min-w-0 flex-col gap-1 text-sm font-bold text-ink';

function growthNote(percent: number | null) {
  if (percent === null) return 'Belum ada pembanding';
  const direction = percent > 0 ? '▲ Naik' : percent < 0 ? '▼ Turun' : 'Tetap';
  return (
    <span className={percent < 0 ? 'font-bold text-danger' : 'font-bold text-primary'}>
      {direction} {formatPercent(Math.abs(percent))}
      <span className="font-normal text-muted"> dari periode sebelumnya</span>
    </span>
  );
}

function useReport<T>(path: string, params: string, enabled: boolean, extra = '') {
  return useQuery({
    queryKey: ['analytics', path, params, extra],
    queryFn: () => staffFetch<T>(`/analytics/${path}?${params}${extra}`),
    enabled,
  });
}

/** Analitik penjualan owner (FR-017, FR-018, FR-019, PRD 2.2.12). Default 30 hari terakhir WIB. */
export function AnalyticsAdmin() {
  const [from, setFrom] = useState(() => shiftYmd(todayWib(), -29));
  const [to, setTo] = useState(() => todayWib());
  const [source, setSource] = useState<AnalyticsSource>('all');
  const [granularity, setGranularity] = useState<AnalyticsGranularity>('day');
  const [sortBy, setSortBy] = useState<'quantity' | 'revenue'>('quantity');

  const validRange = Boolean(from && to && from <= to);
  const params = new URLSearchParams({ from, to, source }).toString();

  const summary = useReport<Summary>('summary', params, validRange);
  const trend = useReport<SalesTrend>('sales-trend', params, validRange, `&granularity=${granularity}`);
  const topItems = useReport<{ items: AnalyticsTopItem[] }>('top-items', params, validRange, `&sortBy=${sortBy}&limit=10`);
  const peakHours = useReport<AnalyticsPeakHoursResult>('peak-hours', params, validRange);
  const engineering = useReport<MenuEngineeringResult>('menu-engineering', params, validRange);
  const recommendation = useReport<RecommendationPerformanceResult>('recommendation-performance', params, validRange);

  const download = useMutation({
    mutationFn: (report: AnalyticsExportReport) =>
      downloadStaffFile(`/analytics/export.csv?${params}&report=${report}`, {
        fallbackName: `analitik-${report}-${from}_${to}.csv`,
        errorMessage: 'Gagal mengunduh CSV.',
      }),
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
        <label className={LABEL}>
          Dari
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={FIELD} />
        </label>
        <label className={LABEL}>
          Sampai
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className={FIELD} />
        </label>
        <label className={`${LABEL} col-span-2`}>
          Sumber data
          <select value={source} onChange={(e) => setSource(e.target.value as AnalyticsSource)} className={FIELD}>
            {ANALYTICS_SOURCES.map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <div role="group" aria-label="Ekspor CSV" className="col-span-2 flex flex-wrap items-center gap-2 sm:ml-auto">
          <span className="text-sm font-bold text-ink">Unduh CSV:</span>
          {ANALYTICS_EXPORT_REPORTS.map((report) => (
            <Button
              key={report}
              variant="secondary"
              disabled={!validRange || download.isPending}
              onClick={() => download.mutate(report)}
            >
              {REPORT_LABEL[report]}
            </Button>
          ))}
        </div>
      </div>

      {!validRange && <AdminNotice notice={{ tone: 'error', text: 'Tanggal awal harus sebelum atau sama dengan tanggal akhir.' }} />}
      {download.isError && (
        <AdminNotice
          notice={{ tone: 'error', text: download.error instanceof ApiClientError ? download.error.message : 'Gagal mengunduh CSV.' }}
        />
      )}

      {validRange && (
        <>
          <Section title="Ringkasan" query={summary} isEmpty={(d) => d.totalOrders === 0}>
            {(d) => (
              <>
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                  <StatTile wide label="Omzet" value={formatRupiah(d.totalRevenue)} note={growthNote(d.comparison.revenueGrowthPercent)} />
                  <StatTile label="Pesanan" value={formatNumber(d.totalOrders)} note={growthNote(d.comparison.ordersGrowthPercent)} />
                  <StatTile
                    label="Rata-rata per pesanan"
                    value={formatRupiah(d.averageOrderValue)}
                    note={`Sebelumnya ${formatRupiah(d.comparison.previousAverageOrderValue)}`}
                  />
                  <StatTile
                    wide
                    label="Pesanan digital"
                    value={formatPercent(d.digitalSharePercent)}
                    note={`${formatNumber(d.paidOrders)} pesanan lunas`}
                  />
                </div>
                {d.paymentMethods.length > 0 && (
                  <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink">
                    {d.paymentMethods.map((m) => (
                      <li key={m.method}>
                        <span className="font-bold">{METHOD_LABEL[m.method] ?? m.method}:</span> {formatNumber(m.count)} pesanan ·{' '}
                        {formatRupiah(m.total)}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </Section>

          <Section
            title="Tren Penjualan"
            description="Omzet dari pesanan lunas."
            query={trend}
            isEmpty={(d) => d.points.length === 0}
            actions={
              <label className="flex items-center gap-2 text-sm font-bold text-ink">
                Rentang titik
                <select value={granularity} onChange={(e) => setGranularity(e.target.value as AnalyticsGranularity)} className={FIELD}>
                  {ANALYTICS_GRANULARITIES.map((g) => (
                    <option key={g} value={g}>
                      {GRANULARITY_LABEL[g]}
                    </option>
                  ))}
                </select>
              </label>
            }
          >
            {(d) => <TrendChart points={fillTrend(d.points, d.from, d.to, d.granularity)} />}
          </Section>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <Section
              title="Menu Terlaris"
              query={topItems}
              isEmpty={(d) => d.items.length === 0}
              actions={
                <label className="flex items-center gap-2 text-sm font-bold text-ink">
                  Urutkan
                  <select value={sortBy} onChange={(e) => setSortBy(e.target.value as 'quantity' | 'revenue')} className={FIELD}>
                    <option value="quantity">Porsi</option>
                    <option value="revenue">Omzet</option>
                  </select>
                </label>
              }
            >
              {(d) => <TopItemsChart items={d.items} metric={sortBy} />}
            </Section>

            <Section
              title="Jam Ramai"
              description="Jumlah pesanan per hari dan jam (WIB)."
              query={peakHours}
              isEmpty={(d) => d.heatmap.length === 0}
            >
              {(d) => <PeakHoursHeatmap data={d} />}
            </Section>
          </div>

          <Section
            title="Menu Engineering"
            description="Popularitas dibanding omzet tiap menu."
            query={engineering}
            isEmpty={(d) => d.items.length === 0}
          >
            {(d) => <MenuEngineeringChart data={d} />}
          </Section>

          <Section
            title="Performa Rekomendasi"
            description="Hanya pesanan digital; filter sumber data tidak berlaku."
            query={recommendation}
            isEmpty={(d) => d.impressions === 0 && d.totalDigitalOrders === 0}
          >
            {(d) => <RecommendationPerformance data={d} />}
          </Section>
        </>
      )}
    </div>
  );
}
