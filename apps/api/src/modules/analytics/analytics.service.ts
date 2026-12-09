import { Inject, Injectable } from '@nestjs/common';
import { stringify } from 'csv-stringify/sync';
import type {
  AnalyticsComparison,
  AnalyticsExportReport,
  AnalyticsGranularity,
  AnalyticsPeakHoursResult,
  AnalyticsSource,
  AnalyticsTopItem,
  AnalyticsTrendPoint,
  MenuEngineeringItem,
  MenuEngineeringQuadrant,
  MenuEngineeringResult,
  RecommendationPerformanceResult,
} from 'shared';
import { wibDate, wibDayOfWeek, wibDayRange, wibHour } from '../../common/wib.js';
import { OrderSource, OrderStatus, PaymentStatus, type Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_LABELS = ['', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'] as const;

export interface AnalyticsSummary {
  from: string;
  to: string;
  source: AnalyticsSource;
  totalRevenue: number;
  totalOrders: number;
  paidOrders: number;
  averageOrderValue: number;
  digitalSharePercent: number;
  comparison: AnalyticsComparison;
  salesTrend: Array<{ date: string; revenue: number; orders: number }>;
  topItems: Array<{ id: string; name: string; quantity: number; revenue: number }>;
  peakHours: Array<{ hour: number; orderCount: number; label: string }>;
  paymentMethods: Array<{ method: string; count: number; total: number }>;
}

interface OrderRow {
  id: string;
  source: string;
  paymentMethod: string;
  paymentStatus: string;
  totalAmount: number;
  createdAt: Date;
  items: Array<{
    menuItemId: string;
    itemNameSnapshot: string;
    quantity: number;
    lineTotal: number;
    fromRecommendation?: boolean;
    menuItem?: { category?: { name: string } | null } | null;
  }>;
}

function roundPercent(value: number): number {
  return Math.round(value * 100) / 100;
}

function calcGrowthPercent(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : null;
  return roundPercent(((current - previous) / previous) * 100);
}

/** Hitung Senin (YYYY-MM-DD) dari tanggal kalender WIB `YYYY-MM-DD`. */
function mondayOfWibDate(ymd: string): string {
  const dt = new Date(`${ymd}T00:00:00Z`);
  const day = dt.getUTCDay() || 7; // 1=Mon..7=Sun
  dt.setUTCDate(dt.getUTCDate() - (day - 1));
  return dt.toISOString().slice(0, 10);
}

function shiftYmd(ymd: string, deltaDays: number): string {
  const dt = new Date(`${ymd}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function diffDaysInclusive(fromYmd: string, toYmd: string): number {
  const a = new Date(`${fromYmd}T00:00:00Z`).getTime();
  const b = new Date(`${toYmd}T00:00:00Z`).getTime();
  return Math.max(1, Math.round((b - a) / DAY_MS) + 1);
}

function resolveDateWindow(fromStr?: string, toStr?: string, now = new Date()): { from: string; to: string } {
  const today = wibDate(now);
  const to = toStr ?? today;
  // PRD 2.2.12: default 30 hari terakhir (inklusif) dalam WIB.
  const from = fromStr ?? shiftYmd(to, -29);
  return { from, to };
}

function sourceWhere(source: AnalyticsSource): Partial<Prisma.OrderWhereInput> {
  if (source === 'digital') return { source: OrderSource.DIGITAL };
  if (source === 'olsera') return { source: OrderSource.OLSERA_IMPORT };
  return {};
}

@Injectable()
export class AnalyticsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async fetchOrders(
    outletId: string,
    from: string,
    to: string,
    source: AnalyticsSource,
    includeCategory = false,
  ): Promise<OrderRow[]> {
    const range = wibDayRange(from, to);
    const rows = await this.prisma.order.findMany({
      where: {
        outletId,
        ...sourceWhere(source),
        createdAt: range,
        status: { not: OrderStatus.CANCELLED },
      },
      include: {
        items: includeCategory
          ? { include: { menuItem: { select: { category: { select: { name: true } } } } } }
          : true,
      },
      orderBy: { createdAt: 'asc' },
    });
    return rows as unknown as OrderRow[];
  }

  /** Ringkasan KPI, perbandingan periode sebelumnya, dan cuplikan grafik (FR-017). */
  async getSummary(
    outletId: string,
    fromStr?: string,
    toStr?: string,
    source: AnalyticsSource = 'all',
  ): Promise<AnalyticsSummary> {
    const { from, to } = resolveDateWindow(fromStr, toStr);
    const spanDays = diffDaysInclusive(from, to);
    const previousTo = shiftYmd(from, -1);
    const previousFrom = shiftYmd(previousTo, -(spanDays - 1));

    const [orders, prevOrders] = await Promise.all([
      this.fetchOrders(outletId, from, to, source, false),
      this.prisma.order.findMany({
        where: {
          outletId,
          ...sourceWhere(source),
          createdAt: wibDayRange(previousFrom, previousTo),
          status: { not: OrderStatus.CANCELLED },
        },
        select: { paymentStatus: true, totalAmount: true },
      }),
    ]);

    let totalRevenue = 0;
    let paidOrders = 0;
    let digitalOrdersCount = 0;
    const dateMap = new Map<string, { revenue: number; orders: number }>();
    const itemMap = new Map<string, { name: string; quantity: number; revenue: number }>();
    const hourMap = new Map<number, number>();
    const methodMap = new Map<string, { count: number; total: number }>();

    for (let h = 10; h <= 21; h++) {
      hourMap.set(h, 0);
    }

    for (const order of orders) {
      const isPaid = order.paymentStatus === PaymentStatus.PAID;
      if (isPaid) {
        paidOrders++;
        totalRevenue += order.totalAmount;
      }
      if (order.source === OrderSource.DIGITAL) {
        digitalOrdersCount++;
      }

      const dateKey = wibDate(order.createdAt);
      const existingDate = dateMap.get(dateKey) ?? { revenue: 0, orders: 0 };
      existingDate.orders++;
      if (isPaid) existingDate.revenue += order.totalAmount;
      dateMap.set(dateKey, existingDate);

      const h = wibHour(order.createdAt);
      hourMap.set(h, (hourMap.get(h) ?? 0) + 1);

      const m = methodMap.get(order.paymentMethod) ?? { count: 0, total: 0 };
      m.count++;
      if (isPaid) m.total += order.totalAmount;
      methodMap.set(order.paymentMethod, m);

      for (const item of order.items) {
        if (!isPaid) continue;
        const existingItem = itemMap.get(item.menuItemId) ?? {
          name: item.itemNameSnapshot,
          quantity: 0,
          revenue: 0,
        };
        existingItem.quantity += item.quantity;
        existingItem.revenue += item.lineTotal;
        itemMap.set(item.menuItemId, existingItem);
      }
    }

    let previousRevenue = 0;
    let previousPaidOrders = 0;
    for (const p of prevOrders) {
      if (p.paymentStatus === PaymentStatus.PAID) {
        previousPaidOrders++;
        previousRevenue += p.totalAmount;
      }
    }

    const totalOrders = orders.length;
    const averageOrderValue = paidOrders > 0 ? Math.round(totalRevenue / paidOrders) : 0;
    const previousAverageOrderValue = previousPaidOrders > 0 ? Math.round(previousRevenue / previousPaidOrders) : 0;
    const digitalSharePercent = totalOrders > 0 ? Math.round((digitalOrdersCount / totalOrders) * 100) : 0;

    return {
      from,
      to,
      source,
      totalRevenue,
      totalOrders,
      paidOrders,
      averageOrderValue,
      digitalSharePercent,
      comparison: {
        previousFrom,
        previousTo,
        previousRevenue,
        previousOrders: prevOrders.length,
        previousAverageOrderValue,
        revenueGrowthPercent: calcGrowthPercent(totalRevenue, previousRevenue),
        ordersGrowthPercent: calcGrowthPercent(totalOrders, prevOrders.length),
      },
      salesTrend: Array.from(dateMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, val]) => ({ date, revenue: val.revenue, orders: val.orders })),
      topItems: Array.from(itemMap.entries())
        .map(([id, val]) => ({ id, name: val.name, quantity: val.quantity, revenue: val.revenue }))
        .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
        .slice(0, 10),
      peakHours: Array.from(hourMap.entries())
        .map(([hour, orderCount]) => ({ hour, orderCount, label: `${String(hour).padStart(2, '0')}:00` }))
        .sort((a, b) => a.hour - b.hour),
      paymentMethods: Array.from(methodMap.entries()).map(([method, val]) => ({
        method,
        count: val.count,
        total: val.total,
      })),
    };
  }

  /** Tren omzet & jumlah pesanan per hari, minggu (mulai Senin WIB), atau bulan (FR-017). */
  async getSalesTrend(
    outletId: string,
    fromStr?: string,
    toStr?: string,
    source: AnalyticsSource = 'all',
    granularity: AnalyticsGranularity = 'day',
  ): Promise<{ from: string; to: string; source: AnalyticsSource; granularity: AnalyticsGranularity; points: AnalyticsTrendPoint[] }> {
    const { from, to } = resolveDateWindow(fromStr, toStr);
    const orders = await this.prisma.order.findMany({
      where: {
        outletId,
        ...sourceWhere(source),
        createdAt: wibDayRange(from, to),
        status: { not: OrderStatus.CANCELLED },
        paymentStatus: PaymentStatus.PAID,
      },
      select: { totalAmount: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });

    const buckets = new Map<string, { revenue: number; orders: number }>();
    for (const o of orders) {
      const ymd = wibDate(o.createdAt);
      const key =
        granularity === 'month'
          ? ymd.slice(0, 7)
          : granularity === 'week'
            ? mondayOfWibDate(ymd)
            : ymd;
      const cur = buckets.get(key) ?? { revenue: 0, orders: 0 };
      cur.revenue += o.totalAmount;
      cur.orders += 1;
      buckets.set(key, cur);
    }

    const points: AnalyticsTrendPoint[] = Array.from(buckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, val]) => ({
        period,
        revenue: val.revenue,
        orders: val.orders,
        averageOrderValue: val.orders > 0 ? Math.round(val.revenue / val.orders) : 0,
      }));

    return { from, to, source, granularity, points };
  }

  /** Daftar menu terlaris (hanya pesanan PAID & non-CANCELLED) beserta kontribusi omzet (FR-017). */
  async getTopItems(
    outletId: string,
    fromStr?: string,
    toStr?: string,
    source: AnalyticsSource = 'all',
    limit = 10,
    sortBy: 'quantity' | 'revenue' = 'quantity',
  ): Promise<{ from: string; to: string; source: AnalyticsSource; totalItemRevenue: number; items: AnalyticsTopItem[] }> {
    const { from, to } = resolveDateWindow(fromStr, toStr);
    const orders = await this.fetchOrders(outletId, from, to, source, true);

    const map = new Map<string, { name: string; categoryName: string; quantity: number; revenue: number }>();
    let totalItemRevenue = 0;

    for (const order of orders) {
      if (order.paymentStatus !== PaymentStatus.PAID) continue;
      for (const item of order.items) {
        const cur = map.get(item.menuItemId) ?? {
          name: item.itemNameSnapshot,
          categoryName: item.menuItem?.category?.name ?? 'Lainnya',
          quantity: 0,
          revenue: 0,
        };
        cur.quantity += item.quantity;
        cur.revenue += item.lineTotal;
        totalItemRevenue += item.lineTotal;
        map.set(item.menuItemId, cur);
      }
    }

    const items: AnalyticsTopItem[] = Array.from(map.entries())
      .map(([id, v]) => ({
        id,
        name: v.name,
        categoryName: v.categoryName,
        quantity: v.quantity,
        revenue: v.revenue,
        sharePercent: totalItemRevenue > 0 ? roundPercent((v.revenue / totalItemRevenue) * 100) : 0,
      }))
      .sort((a, b) =>
        sortBy === 'revenue'
          ? b.revenue - a.revenue || b.quantity - a.quantity
          : b.quantity - a.quantity || b.revenue - a.revenue,
      )
      .slice(0, limit);

    return { from, to, source, totalItemRevenue, items };
  }

  /** Analisis jam ramai WIB dan matriks heatmap hari × jam (FR-017). */
  async getPeakHours(
    outletId: string,
    fromStr?: string,
    toStr?: string,
    source: AnalyticsSource = 'all',
  ): Promise<AnalyticsPeakHoursResult> {
    const { from, to } = resolveDateWindow(fromStr, toStr);
    const orders = await this.prisma.order.findMany({
      where: {
        outletId,
        ...sourceWhere(source),
        createdAt: wibDayRange(from, to),
        status: { not: OrderStatus.CANCELLED },
      },
      select: { createdAt: true, paymentStatus: true, totalAmount: true },
    });

    const hourStats = new Map<number, { orderCount: number; revenue: number }>();
    for (let h = 0; h < 24; h++) {
      hourStats.set(h, { orderCount: 0, revenue: 0 });
    }

    const cellStats = new Map<string, { orderCount: number; revenue: number }>();
    for (const o of orders) {
      const h = wibHour(o.createdAt);
      const dow = wibDayOfWeek(o.createdAt);
      const rev = o.paymentStatus === PaymentStatus.PAID ? o.totalAmount : 0;

      const hs = hourStats.get(h)!;
      hs.orderCount += 1;
      hs.revenue += rev;

      const key = `${dow}:${h}`;
      const cs = cellStats.get(key) ?? { orderCount: 0, revenue: 0 };
      cs.orderCount += 1;
      cs.revenue += rev;
      cellStats.set(key, cs);
    }

    const byHour = Array.from(hourStats.entries()).map(([hour, v]) => ({
      hour,
      label: `${String(hour).padStart(2, '0')}:00`,
      orderCount: v.orderCount,
      revenue: v.revenue,
    }));

    const heatmap: AnalyticsPeakHoursResult['heatmap'] = [];
    for (let dow = 1; dow <= 7; dow++) {
      for (let h = 0; h < 24; h++) {
        const cell = cellStats.get(`${dow}:${h}`);
        if (cell) {
          heatmap.push({
            dayOfWeek: dow,
            dayLabel: DAY_LABELS[dow]!,
            hour: h,
            orderCount: cell.orderCount,
            revenue: cell.revenue,
          });
        }
      }
    }

    return { from, to, source, byHour, heatmap };
  }

  /**
   * Klasifikasi Menu Engineering (FR-018, PRD 2.2.12):
   * batas kuadran = rata-rata popularitas (qty) dan rata-rata omzet per item pada periode terpilih.
   */
  async getMenuEngineering(
    outletId: string,
    fromStr?: string,
    toStr?: string,
    source: AnalyticsSource = 'all',
  ): Promise<MenuEngineeringResult> {
    const { from, to } = resolveDateWindow(fromStr, toStr);
    const orders = await this.fetchOrders(outletId, from, to, source, true);

    const map = new Map<string, { name: string; categoryName: string; quantity: number; revenue: number }>();
    for (const order of orders) {
      if (order.paymentStatus !== PaymentStatus.PAID) continue;
      for (const item of order.items) {
        const cur = map.get(item.menuItemId) ?? {
          name: item.itemNameSnapshot,
          categoryName: item.menuItem?.category?.name ?? 'Lainnya',
          quantity: 0,
          revenue: 0,
        };
        cur.quantity += item.quantity;
        cur.revenue += item.lineTotal;
        map.set(item.menuItemId, cur);
      }
    }

    const entries = Array.from(map.entries());
    const count = entries.length;
    const avgQuantity =
      count > 0 ? roundPercent(entries.reduce((s, [, v]) => s + v.quantity, 0) / count) : 0;
    const avgRevenue =
      count > 0 ? Math.round(entries.reduce((s, [, v]) => s + v.revenue, 0) / count) : 0;

    const counts: Record<MenuEngineeringQuadrant, number> = {
      STAR: 0,
      PLOWHORSE: 0,
      PUZZLE: 0,
      DOG: 0,
    };

    const items: MenuEngineeringItem[] = entries
      .map(([id, v]) => {
        const highPop = v.quantity >= avgQuantity;
        const highRev = v.revenue >= avgRevenue;
        const quadrant: MenuEngineeringQuadrant =
          highPop && highRev
            ? 'STAR'
            : highPop
              ? 'PLOWHORSE'
              : highRev
                ? 'PUZZLE'
                : 'DOG';
        counts[quadrant]++;
        return {
          id,
          name: v.name,
          categoryName: v.categoryName,
          quantity: v.quantity,
          revenue: v.revenue,
          averagePrice: v.quantity > 0 ? Math.round(v.revenue / v.quantity) : 0,
          quadrant,
        };
      })
      .sort((a, b) => b.revenue - a.revenue || b.quantity - a.quantity);

    return {
      from,
      to,
      source,
      thresholds: { avgQuantity, avgRevenue },
      counts,
      items,
    };
  }

  /** Metrik performa rekomendasi AI online: impression, CTR, attach rate, dan selisih AOV (FR-019). */
  async getRecommendationPerformance(
    outletId: string,
    fromStr?: string,
    toStr?: string,
  ): Promise<RecommendationPerformanceResult> {
    const { from, to } = resolveDateWindow(fromStr, toStr);
    const range = wibDayRange(from, to);

    const [events, digitalOrders] = await Promise.all([
      this.prisma.recommendationEvent.findMany({
        where: { outletId, createdAt: range },
        select: { eventType: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.order.findMany({
        where: {
          outletId,
          source: OrderSource.DIGITAL,
          status: { not: OrderStatus.CANCELLED },
          paymentStatus: PaymentStatus.PAID,
          createdAt: range,
        },
        select: {
          totalAmount: true,
          items: { select: { fromRecommendation: true } },
        },
      }),
    ]);

    let impressions = 0;
    let clicks = 0;
    let addToCarts = 0;
    let purchases = 0;
    const weekMap = new Map<string, { impressions: number; clicks: number; addToCarts: number }>();

    for (const ev of events) {
      const weekKey = mondayOfWibDate(wibDate(ev.createdAt));
      const wk = weekMap.get(weekKey) ?? { impressions: 0, clicks: 0, addToCarts: 0 };
      if (ev.eventType === 'IMPRESSION') {
        impressions++;
        wk.impressions++;
      } else if (ev.eventType === 'CLICK') {
        clicks++;
        wk.clicks++;
      } else if (ev.eventType === 'ADD_TO_CART') {
        addToCarts++;
        wk.addToCarts++;
      } else if (ev.eventType === 'PURCHASED') {
        purchases++;
      }
      weekMap.set(weekKey, wk);
    }

    let withRecoCount = 0;
    let withRecoRev = 0;
    let withoutRecoCount = 0;
    let withoutRecoRev = 0;
    for (const order of digitalOrders) {
      const hasReco = order.items.some((i) => i.fromRecommendation);
      if (hasReco) {
        withRecoCount++;
        withRecoRev += order.totalAmount;
      } else {
        withoutRecoCount++;
        withoutRecoRev += order.totalAmount;
      }
    }

    const totalDigitalOrders = digitalOrders.length;
    const aovWithRecommendation = withRecoCount > 0 ? Math.round(withRecoRev / withRecoCount) : 0;
    const aovWithoutRecommendation = withoutRecoCount > 0 ? Math.round(withoutRecoRev / withoutRecoCount) : 0;

    return {
      from,
      to,
      impressions,
      clicks,
      addToCarts,
      purchases,
      ctrPercent: impressions > 0 ? roundPercent((clicks / impressions) * 100) : 0,
      addToCartRatePercent: impressions > 0 ? roundPercent((addToCarts / impressions) * 100) : 0,
      attachRatePercent: totalDigitalOrders > 0 ? roundPercent((withRecoCount / totalDigitalOrders) * 100) : 0,
      totalDigitalOrders,
      ordersWithRecommendation: withRecoCount,
      aovWithRecommendation,
      aovWithoutRecommendation,
      aovLiftPercent:
        withoutRecoCount > 0 && withRecoCount > 0
          ? calcGrowthPercent(aovWithRecommendation, aovWithoutRecommendation)
          : null,
      weeklyTrend: Array.from(weekMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([weekStart, w]) => ({
          weekStart,
          impressions: w.impressions,
          clicks: w.clicks,
          addToCarts: w.addToCarts,
          ctrPercent: w.impressions > 0 ? roundPercent((w.clicks / w.impressions) * 100) : 0,
        })),
    };
  }

  /** Ekspor laporan analitik sebagai file CSV UTF-8 dengan BOM (FR-017, FR-018). */
  async exportCsv(
    outletId: string,
    fromStr?: string,
    toStr?: string,
    source: AnalyticsSource = 'all',
    report: AnalyticsExportReport = 'summary',
  ): Promise<{ fileName: string; content: Buffer }> {
    const { from, to } = resolveDateWindow(fromStr, toStr);
    const suffix = `${from.replace(/-/g, '')}_${to.replace(/-/g, '')}`;

    if (report === 'top-items') {
      const data = await this.getTopItems(outletId, from, to, source, 50, 'revenue');
      const csv = stringify(
        data.items.map((item, idx) => ({
          peringkat: idx + 1,
          menu: item.name,
          kategori: item.categoryName,
          qty_terjual: item.quantity,
          omzet_rp: item.revenue,
          kontribusi_persen: item.sharePercent,
        })),
        {
          header: true,
          columns: ['peringkat', 'menu', 'kategori', 'qty_terjual', 'omzet_rp', 'kontribusi_persen'],
        },
      );
      return {
        fileName: `matwona_top_items_${source}_${suffix}.csv`,
        content: Buffer.from(`\uFEFF${csv}`, 'utf-8'),
      };
    }

    if (report === 'menu-engineering') {
      const data = await this.getMenuEngineering(outletId, from, to, source);
      const csv = stringify(
        data.items.map((item) => ({
          menu: item.name,
          kategori: item.categoryName,
          qty_terjual: item.quantity,
          omzet_rp: item.revenue,
          harga_rata_rata_rp: item.averagePrice,
          kuadran: item.quadrant,
        })),
        {
          header: true,
          columns: ['menu', 'kategori', 'qty_terjual', 'omzet_rp', 'harga_rata_rata_rp', 'kuadran'],
        },
      );
      return {
        fileName: `matwona_menu_engineering_${source}_${suffix}.csv`,
        content: Buffer.from(`\uFEFF${csv}`, 'utf-8'),
      };
    }

    const trend = await this.getSalesTrend(outletId, from, to, source, 'day');
    const csv = stringify(
      trend.points.map((p) => ({
        tanggal_wib: p.period,
        pesanan_lunas: p.orders,
        omzet_rp: p.revenue,
        aov_rp: p.averageOrderValue,
      })),
      {
        header: true,
        columns: ['tanggal_wib', 'pesanan_lunas', 'omzet_rp', 'aov_rp'],
      },
    );
    return {
      fileName: `matwona_analitik_${source}_${suffix}.csv`,
      content: Buffer.from(`\uFEFF${csv}`, 'utf-8'),
    };
  }
}
