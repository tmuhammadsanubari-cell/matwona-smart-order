'use client';

import type { ReactNode } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatRupiah } from 'shared';
import type {
  AnalyticsGranularity,
  AnalyticsPeakHoursResult,
  AnalyticsTopItem,
  AnalyticsTrendPoint,
  MenuEngineeringItem,
  MenuEngineeringQuadrant,
  MenuEngineeringResult,
  RecommendationPerformanceResult,
} from 'shared';
import { Badge, cx, type BadgeTone } from '@/components/ui';
import { shiftYmd } from '@/lib/cashier-board';
import { DataTable } from './analytics-section';

// Semua grafik satu seri, jadi cukup satu warna brand; identitas dibawa posisi & label.
const SERIES = 'var(--color-primary)';
const GRID = 'var(--color-line)';
const TICK = { fill: 'var(--color-muted)', fontSize: 11 };

const compact = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 });
export const formatNumber = (value: number) => new Intl.NumberFormat('id-ID').format(value);
export const formatPercent = (value: number) => `${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(value)}%`;

const dayMonth = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const monthYear = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', month: 'short', year: 'numeric' });
export const periodLabel = (period: string) =>
  period.length === 7 ? monthYear.format(new Date(`${period}-01T00:00:00Z`)) : dayMonth.format(new Date(`${period}T00:00:00Z`));

/** API hanya mengirim periode yang ada transaksinya; periode kosong diisi 0 agar garis tidak menipu. */
export function fillTrend(points: AnalyticsTrendPoint[], from: string, to: string, granularity: AnalyticsGranularity) {
  const byPeriod = new Map(points.map((p) => [p.period, p]));
  const periods = new Set<string>();
  const monday = (ymd: string) => shiftYmd(ymd, -((new Date(`${ymd}T00:00:00Z`).getUTCDay() || 7) - 1));
  for (let day = from; day <= to; day = shiftYmd(day, 1)) {
    periods.add(granularity === 'month' ? day.slice(0, 7) : granularity === 'week' ? monday(day) : day);
  }
  return [...periods].map((period) => byPeriod.get(period) ?? { period, revenue: 0, orders: 0, averageOrderValue: 0 });
}

function TooltipBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-control border border-line bg-surface px-3 py-2 text-xs text-ink shadow-card">
      <p className="font-extrabold">{title}</p>
      {children}
    </div>
  );
}

/** Ambil baris data dari payload tooltip Recharts. */
const rowOf = <T,>(payload: ReadonlyArray<{ payload?: unknown }> | undefined) => payload?.[0]?.payload as T | undefined;

export function TrendChart({ points }: { points: AnalyticsTrendPoint[] }) {
  return (
    <>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="period" tickFormatter={periodLabel} tick={TICK} tickLine={false} minTickGap={24} />
            <YAxis tickFormatter={(v: number) => compact.format(v)} tick={TICK} tickLine={false} axisLine={false} width={52} />
            <Tooltip
              content={({ active, payload }) => {
                const row = rowOf<AnalyticsTrendPoint>(payload);
                if (!active || !row) return null;
                return (
                  <TooltipBox title={periodLabel(row.period)}>
                    <p>Omzet {formatRupiah(row.revenue)}</p>
                    <p>{formatNumber(row.orders)} pesanan lunas</p>
                    <p>Rata-rata {formatRupiah(row.averageOrderValue)}</p>
                  </TooltipBox>
                );
              }}
            />
            <Line
              dataKey="revenue"
              name="Omzet"
              stroke={SERIES}
              strokeWidth={2}
              dot={points.length <= 14 ? { r: 4, fill: SERIES, stroke: 'var(--color-surface)', strokeWidth: 2 } : false}
              activeDot={{ r: 6 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <DataTable
        columns={['Periode', 'Omzet', 'Pesanan', 'Rata-rata']}
        rows={points.map((p) => ({
          key: p.period,
          cells: [periodLabel(p.period), formatRupiah(p.revenue), formatNumber(p.orders), formatRupiah(p.averageOrderValue)],
        }))}
      />
    </>
  );
}

const shorten = (name: string) => (name.length > 18 ? `${name.slice(0, 17)}…` : name);

export function TopItemsChart({ items, metric }: { items: AnalyticsTopItem[]; metric: 'quantity' | 'revenue' }) {
  return (
    <>
      <div style={{ height: items.length * 32 + 32 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={items} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={GRID} horizontal={false} />
            <XAxis type="number" tickFormatter={(v: number) => compact.format(v)} tick={TICK} tickLine={false} />
            <YAxis type="category" dataKey="name" tickFormatter={shorten} tick={TICK} tickLine={false} width={124} interval={0} />
            <Tooltip
              cursor={{ fill: GRID, opacity: 0.4 }}
              content={({ active, payload }) => {
                const row = rowOf<AnalyticsTopItem>(payload);
                if (!active || !row) return null;
                return (
                  <TooltipBox title={row.name}>
                    <p>{formatNumber(row.quantity)} porsi</p>
                    <p>
                      {formatRupiah(row.revenue)} ({formatPercent(row.sharePercent)} omzet menu)
                    </p>
                  </TooltipBox>
                );
              }}
            />
            <Bar dataKey={metric} fill={SERIES} barSize={18} radius={[0, 4, 4, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <DataTable
        columns={['Menu', 'Porsi', 'Omzet', 'Kontribusi']}
        rows={items.map((i) => ({
          key: i.id,
          cells: [i.name, formatNumber(i.quantity), formatRupiah(i.revenue), formatPercent(i.sharePercent)],
        }))}
      />
    </>
  );
}

const DAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
// Satu warna, terang → gelap. Teks putih hanya di langkah tergelap agar kontras ≥ 4,5:1.
const HEAT_STEPS = [
  'bg-primary/15 text-ink',
  'bg-primary/35 text-ink',
  'bg-primary/60 text-ink',
  'bg-primary text-primary-foreground',
];

export function PeakHoursHeatmap({ data }: { data: AnalyticsPeakHoursResult }) {
  const hoursWithData = data.heatmap.map((c) => c.hour);
  const first = Math.min(...hoursWithData);
  const hours = Array.from({ length: Math.max(...hoursWithData) - first + 1 }, (_, i) => first + i);
  const max = Math.max(...data.heatmap.map((c) => c.orderCount));
  const cells = new Map(data.heatmap.map((c) => [`${c.dayOfWeek}:${c.hour}`, c.orderCount]));
  const busiest = data.byHour.reduce((best, h) => (h.orderCount > best.orderCount ? h : best));
  const hourText = (hour: number) => String(hour).padStart(2, '0');

  return (
    <>
      <p className="text-sm text-ink">
        Jam tersibuk: <strong>{busiest.label} WIB</strong> ({formatNumber(busiest.orderCount)} pesanan)
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0.5 text-center text-xs">
          <caption className="sr-only">Jumlah pesanan per hari dan jam (WIB)</caption>
          <thead>
            <tr className="text-muted">
              <th scope="col" className="w-9 text-left font-bold">
                Hari
              </th>
              {hours.map((hour) => (
                <th key={hour} scope="col" className="min-w-7 font-bold">
                  {hourText(hour)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAYS.map((day, index) => (
              <tr key={day}>
                <th scope="row" className="text-left font-bold text-muted">
                  {day}
                </th>
                {hours.map((hour) => {
                  const count = cells.get(`${index + 1}:${hour}`) ?? 0;
                  return (
                    <td
                      key={hour}
                      title={`${day} ${hourText(hour)}:00, ${count} pesanan`}
                      className={cx(
                        'h-8 rounded font-bold tabular-nums',
                        count === 0 ? 'bg-neutral-soft' : HEAT_STEPS[Math.ceil((count / max) * HEAT_STEPS.length) - 1],
                      )}
                    >
                      {count || <span className="sr-only">0</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export const QUADRANTS: Record<MenuEngineeringQuadrant, { label: string; hint: string; tone: BadgeTone }> = {
  STAR: { label: 'Star', hint: 'Laris dan omzet tinggi: pertahankan.', tone: 'primary' },
  PLOWHORSE: { label: 'Plowhorse', hint: 'Laris, omzet rendah: tinjau harga atau porsi.', tone: 'info' },
  PUZZLE: { label: 'Puzzle', hint: 'Omzet tinggi, kurang laris: promosikan.', tone: 'warning' },
  DOG: { label: 'Dog', hint: 'Kurang laris dan omzet rendah: tinjau ulang.', tone: 'neutral' },
};
/** Urutan kartu mengikuti letak kuadran di grafik: atas kiri, atas kanan, bawah kiri, bawah kanan. */
const QUADRANT_ORDER: MenuEngineeringQuadrant[] = ['PUZZLE', 'STAR', 'DOG', 'PLOWHORSE'];

export function MenuEngineeringChart({ data }: { data: MenuEngineeringResult }) {
  return (
    <>
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 8, right: 12, bottom: 16, left: 0 }}>
            <CartesianGrid stroke={GRID} />
            <XAxis
              type="number"
              dataKey="quantity"
              name="Porsi"
              tick={TICK}
              tickLine={false}
              label={{ value: 'Porsi terjual', position: 'insideBottom', offset: -10, ...TICK }}
            />
            <YAxis type="number" dataKey="revenue" name="Omzet" tickFormatter={(v: number) => compact.format(v)} tick={TICK} tickLine={false} width={52} />
            <ReferenceLine x={data.thresholds.avgQuantity} stroke="var(--color-muted)" strokeDasharray="4 4" />
            <ReferenceLine y={data.thresholds.avgRevenue} stroke="var(--color-muted)" strokeDasharray="4 4" />
            <Tooltip
              content={({ active, payload }) => {
                const row = rowOf<MenuEngineeringItem>(payload);
                if (!active || !row) return null;
                return (
                  <TooltipBox title={row.name}>
                    <p>{QUADRANTS[row.quadrant].label}</p>
                    <p>{formatNumber(row.quantity)} porsi</p>
                    <p>{formatRupiah(row.revenue)}</p>
                  </TooltipBox>
                );
              }}
            />
            <Scatter data={data.items} fill={SERIES} stroke="var(--color-surface)" strokeWidth={2} isAnimationActive={false} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <p className="text-xs text-muted">
        Garis putus-putus = rata-rata periode ini: {formatNumber(data.thresholds.avgQuantity)} porsi dan{' '}
        {formatRupiah(data.thresholds.avgRevenue)}.
      </p>
      <ul className="grid grid-cols-2 gap-2">
        {QUADRANT_ORDER.map((q) => (
          <li key={q} className="rounded-control border border-line p-2.5">
            <p className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <Badge tone={QUADRANTS[q].tone}>{QUADRANTS[q].label}</Badge>
              <span className="text-base font-extrabold whitespace-nowrap text-ink">{data.counts[q]} menu</span>
            </p>
            <p className="mt-1 text-xs text-muted">{QUADRANTS[q].hint}</p>
          </li>
        ))}
      </ul>
      <DataTable
        columns={['Menu', 'Kategori', 'Porsi', 'Omzet', 'Kuadran']}
        rows={data.items.map((i) => ({
          key: i.id,
          cells: [i.name, i.categoryName, formatNumber(i.quantity), formatRupiah(i.revenue), QUADRANTS[i.quadrant].label],
        }))}
      />
    </>
  );
}

export function StatTile({ label, value, note, wide }: { label: string; value: string; note?: ReactNode; wide?: boolean }) {
  return (
    <div
      role="group"
      aria-label={label}
      // Nominal besar tidak muat di setengah lebar 360 px.
      className={cx('flex min-w-0 flex-col gap-1 rounded-card border border-line bg-surface p-3', wide && 'col-span-2 lg:col-span-1')}
    >
      <p className="text-xs font-bold text-muted">{label}</p>
      <p className="text-xl font-extrabold break-words text-ink">{value}</p>
      {note && <p className="text-xs text-muted">{note}</p>}
    </div>
  );
}

export function RecommendationPerformance({ data }: { data: RecommendationPerformanceResult }) {
  const weeks = data.weeklyTrend;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        <StatTile label="Impresi" value={formatNumber(data.impressions)} note={`${formatNumber(data.clicks)} klik`} />
        <StatTile label="CTR" value={formatPercent(data.ctrPercent)} />
        <StatTile
          label="Rasio tambah keranjang"
          value={formatPercent(data.addToCartRatePercent)}
          note={`${formatNumber(data.addToCarts)} kali`}
        />
        <StatTile
          label="Attach rate"
          value={formatPercent(data.attachRatePercent)}
          note={`${formatNumber(data.ordersWithRecommendation)} dari ${formatNumber(data.totalDigitalOrders)} pesanan`}
        />
        <StatTile
          label="Rata-rata dengan rekomendasi"
          value={formatRupiah(data.aovWithRecommendation)}
          note={`Tanpa rekomendasi ${formatRupiah(data.aovWithoutRecommendation)}${
            data.aovLiftPercent === null ? '' : ` (selisih ${formatPercent(data.aovLiftPercent)})`
          }`}
        />
      </div>
      {weeks.length > 0 && (
        <>
          <p className="text-xs font-bold text-muted">CTR per minggu</p>
          <div className="h-40">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={weeks} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="weekStart" tickFormatter={periodLabel} tick={TICK} tickLine={false} />
                <YAxis tickFormatter={(v: number) => `${v}%`} tick={TICK} tickLine={false} axisLine={false} width={40} />
                <Tooltip
                  content={({ active, payload }) => {
                    const row = rowOf<(typeof weeks)[number]>(payload);
                    if (!active || !row) return null;
                    return (
                      <TooltipBox title={`Minggu ${periodLabel(row.weekStart)}`}>
                        <p>CTR {formatPercent(row.ctrPercent)}</p>
                        <p>{formatNumber(row.impressions)} impresi</p>
                      </TooltipBox>
                    );
                  }}
                />
                <Line dataKey="ctrPercent" stroke={SERIES} strokeWidth={2} dot={{ r: 4, fill: SERIES }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <DataTable
            columns={['Minggu', 'Impresi', 'Klik', 'Tambah keranjang', 'CTR']}
            rows={weeks.map((w) => ({
              key: w.weekStart,
              cells: [
                periodLabel(w.weekStart),
                formatNumber(w.impressions),
                formatNumber(w.clicks),
                formatNumber(w.addToCarts),
                formatPercent(w.ctrPercent),
              ],
            }))}
          />
        </>
      )}
    </>
  );
}
