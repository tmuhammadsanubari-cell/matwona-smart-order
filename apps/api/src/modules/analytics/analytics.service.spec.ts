/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import { AnalyticsService } from './analytics.service.js';

function makeOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ord-1',
    source: 'DIGITAL',
    paymentMethod: 'CASHIER',
    paymentStatus: 'PAID',
    totalAmount: 50000,
    createdAt: new Date('2026-12-01T05:00:00Z'), // 2026-12-01 12:00 WIB (Selasa = 2)
    items: [
      {
        menuItemId: 'm-tuna',
        itemNameSnapshot: 'Tuna Sambal Matah',
        quantity: 2,
        lineTotal: 50000,
        fromRecommendation: false,
        menuItem: { category: { name: 'Olahan Tuna' } },
      },
    ],
    ...overrides,
  };
}

describe('AnalyticsService (S3-05, FR-017, FR-018, FR-019)', () => {
  function setup() {
    const prisma: any = {
      order: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      recommendationEvent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    return { prisma, service: new AnalyticsService(prisma) };
  }

  it('getSummary: menghitung omzet hanya dari pesanan PAID, AOV akurat, dan perbandingan periode sebelumnya', async () => {
    const { prisma, service } = setup();
    // Periode sekarang: 2 PAID (50k + 30k = 80k), 1 UNPAID (20k tidak masuk omzet)
    prisma.order.findMany
      .mockResolvedValueOnce([
        makeOrder({ id: 'o1', totalAmount: 50000, paymentStatus: 'PAID', source: 'DIGITAL', paymentMethod: 'CASHIER' }),
        makeOrder({
          id: 'o2',
          totalAmount: 30000,
          paymentStatus: 'PAID',
          source: 'OLSERA_IMPORT',
          paymentMethod: 'QRIS',
          createdAt: new Date('2026-12-01T17:30:00Z'), // 2026-12-02 00:30 WIB!
          items: [
            { menuItemId: 'm-teh', itemNameSnapshot: 'Es Teh', quantity: 3, lineTotal: 30000, menuItem: { category: { name: 'Minuman' } } },
          ],
        }),
        makeOrder({ id: 'o3', totalAmount: 20000, paymentStatus: 'UNPAID', source: 'DIGITAL' }),
      ])
      // Periode sebelumnya: 1 PAID (40k)
      .mockResolvedValueOnce([{ paymentStatus: 'PAID', totalAmount: 40000 }]);

    const summary = await service.getSummary('out-1', '2026-12-01', '2026-12-02', 'all');

    expect(summary.totalRevenue).toBe(80000);
    expect(summary.totalOrders).toBe(3);
    expect(summary.paidOrders).toBe(2);
    expect(summary.averageOrderValue).toBe(40000); // 80k / 2 paid orders
    expect(summary.digitalSharePercent).toBe(67); // 2/3
    expect(summary.comparison).toMatchObject({
      previousFrom: '2026-11-29',
      previousTo: '2026-11-30',
      previousRevenue: 40000,
      previousOrders: 1,
      revenueGrowthPercent: 100,
      ordersGrowthPercent: 200,
    });
    // o2 (17:30 UTC 1 Des) masuk tanggal 2026-12-02 WIB
    expect(summary.salesTrend).toEqual([
      { date: '2026-12-01', revenue: 50000, orders: 2 },
      { date: '2026-12-02', revenue: 30000, orders: 1 },
    ]);
  });

  it('getSalesTrend: mengelompokkan per minggu (Senin WIB) dan per bulan', async () => {
    const { prisma, service } = setup();
    const rows = [
      { totalAmount: 25000, createdAt: new Date('2026-12-01T05:00:00Z') }, // Selasa 1 Des → Senin 2026-11-30
      { totalAmount: 35000, createdAt: new Date('2026-12-04T05:00:00Z') }, // Jumat 4 Des → Senin 2026-11-30
      { totalAmount: 40000, createdAt: new Date('2026-12-07T05:00:00Z') }, // Senin 7 Des → Senin 2026-12-07
    ];
    prisma.order.findMany.mockResolvedValueOnce(rows).mockResolvedValueOnce(rows);

    const weekly = await service.getSalesTrend('out-1', '2026-12-01', '2026-12-10', 'digital', 'week');
    expect(weekly.points).toEqual([
      { period: '2026-11-30', revenue: 60000, orders: 2, averageOrderValue: 30000 },
      { period: '2026-12-07', revenue: 40000, orders: 1, averageOrderValue: 40000 },
    ]);

    const monthly = await service.getSalesTrend('out-1', '2026-12-01', '2026-12-10', 'all', 'month');
    expect(monthly.points).toEqual([
      { period: '2026-12', revenue: 100000, orders: 3, averageOrderValue: 33333 },
    ]);
  });

  it('getTopItems: mengurutkan berdasarkan revenue/quantity dan menghitung sharePercent', async () => {
    const { prisma, service } = setup();
    prisma.order.findMany.mockResolvedValue([
      makeOrder({
        items: [
          { menuItemId: 'm-teh', itemNameSnapshot: 'Es Teh', quantity: 10, lineTotal: 50000, menuItem: { category: { name: 'Minuman' } } },
          { menuItemId: 'm-tuna', itemNameSnapshot: 'Tuna Jumbo', quantity: 5, lineTotal: 150000, menuItem: { category: { name: 'Olahan Tuna' } } },
        ],
      }),
    ]);

    const byRev = await service.getTopItems('out-1', '2026-12-01', '2026-12-05', 'all', 10, 'revenue');
    expect(byRev.totalItemRevenue).toBe(200000);
    expect(byRev.items[0]).toMatchObject({ id: 'm-tuna', quantity: 5, revenue: 150000, sharePercent: 75 });
    expect(byRev.items[1]).toMatchObject({ id: 'm-teh', quantity: 10, revenue: 50000, sharePercent: 25 });
  });

  it('getPeakHours: membentuk distribusi jam WIB dan heatmap hari × jam', async () => {
    const { prisma, service } = setup();
    prisma.order.findMany.mockResolvedValue([
      // 2026-12-04T05:15:00Z = Jumat (5) 12:15 WIB
      { createdAt: new Date('2026-12-04T05:15:00Z'), paymentStatus: 'PAID', totalAmount: 45000 },
      { createdAt: new Date('2026-12-04T05:45:00Z'), paymentStatus: 'PAID', totalAmount: 55000 },
      // 2026-12-04T18:10:00Z = Sabtu (6) 01:10 WIB
      { createdAt: new Date('2026-12-04T18:10:00Z'), paymentStatus: 'PAID', totalAmount: 20000 },
    ]);

    const res = await service.getPeakHours('out-1', '2026-12-01', '2026-12-05', 'all');
    expect(res.byHour.find((h) => h.hour === 12)).toEqual({ hour: 12, label: '12:00', orderCount: 2, revenue: 100000 });
    expect(res.byHour.find((h) => h.hour === 1)).toEqual({ hour: 1, label: '01:00', orderCount: 1, revenue: 20000 });
    expect(res.heatmap).toEqual([
      { dayOfWeek: 5, dayLabel: 'Jumat', hour: 12, orderCount: 2, revenue: 100000 },
      { dayOfWeek: 6, dayLabel: 'Sabtu', hour: 1, orderCount: 1, revenue: 20000 },
    ]);
  });

  it('getMenuEngineering: mengklasifikasikan STAR, PLOWHORSE, PUZZLE, DOG sesuai garis batas rata-rata (FR-018)', async () => {
    const { prisma, service } = setup();
    // 4 item: avgQty = (20+16+4+2)/4 = 10.5, avgRev = (400k+80k+280k+40k)/4 = 200k
    prisma.order.findMany.mockResolvedValue([
      makeOrder({
        items: [
          { menuItemId: 'star', itemNameSnapshot: 'Tuna Jumbo', quantity: 20, lineTotal: 400000, menuItem: { category: { name: 'Tuna' } } },
          { menuItemId: 'plow', itemNameSnapshot: 'Es Teh', quantity: 16, lineTotal: 80000, menuItem: { category: { name: 'Minuman' } } },
          { menuItemId: 'puzz', itemNameSnapshot: 'Paket Keluarga', quantity: 4, lineTotal: 280000, menuItem: { category: { name: 'Paket' } } },
          { menuItemId: 'dog', itemNameSnapshot: 'Kerupuk', quantity: 2, lineTotal: 40000, menuItem: { category: { name: 'Tambahan' } } },
        ],
      }),
    ]);

    const res = await service.getMenuEngineering('out-1', '2026-12-01', '2026-12-10', 'all');
    expect(res.thresholds).toEqual({ avgQuantity: 10.5, avgRevenue: 200000 });
    expect(res.counts).toEqual({ STAR: 1, PLOWHORSE: 1, PUZZLE: 1, DOG: 1 });
    expect(res.items.find((i) => i.id === 'star')?.quadrant).toBe('STAR');
    expect(res.items.find((i) => i.id === 'plow')?.quadrant).toBe('PLOWHORSE');
    expect(res.items.find((i) => i.id === 'puzz')?.quadrant).toBe('PUZZLE');
    expect(res.items.find((i) => i.id === 'dog')?.quadrant).toBe('DOG');
  });

  it('getRecommendationPerformance: menghitung CTR, attach rate, dan selisih AOV (FR-019)', async () => {
    const { prisma, service } = setup();
    prisma.recommendationEvent.findMany.mockResolvedValue([
      { eventType: 'IMPRESSION', createdAt: new Date('2026-12-02T05:00:00Z') },
      { eventType: 'IMPRESSION', createdAt: new Date('2026-12-02T05:01:00Z') },
      { eventType: 'IMPRESSION', createdAt: new Date('2026-12-02T05:02:00Z') },
      { eventType: 'IMPRESSION', createdAt: new Date('2026-12-02T05:03:00Z') },
      { eventType: 'CLICK', createdAt: new Date('2026-12-02T05:04:00Z') },
      { eventType: 'ADD_TO_CART', createdAt: new Date('2026-12-02T05:05:00Z') },
      { eventType: 'PURCHASED', createdAt: new Date('2026-12-02T05:06:00Z') },
    ]);
    prisma.order.findMany.mockResolvedValue([
      { totalAmount: 60000, items: [{ fromRecommendation: true }] },
      { totalAmount: 40000, items: [{ fromRecommendation: false }] },
    ]);

    const res = await service.getRecommendationPerformance('out-1', '2026-12-01', '2026-12-07');
    expect(res.impressions).toBe(4);
    expect(res.clicks).toBe(1);
    expect(res.ctrPercent).toBe(25);
    expect(res.addToCartRatePercent).toBe(25);
    expect(res.attachRatePercent).toBe(50);
    expect(res.aovWithRecommendation).toBe(60000);
    expect(res.aovWithoutRecommendation).toBe(40000);
    expect(res.aovLiftPercent).toBe(50);
    expect(res.weeklyTrend).toHaveLength(1);
  });

  it('exportCsv menghasilkan CSV UTF-8 dengan BOM untuk summary, top-items, dan menu-engineering', async () => {
    const { prisma, service } = setup();
    prisma.order.findMany.mockResolvedValue([makeOrder()]);

    const csvSummary = await service.exportCsv('out-1', '2026-12-01', '2026-12-05', 'all', 'summary');
    expect(csvSummary.fileName).toBe('matwona_analitik_all_20261201_20261205.csv');
    expect(csvSummary.content.toString('utf-8')).toContain('tanggal_wib,pesanan_lunas,omzet_rp,aov_rp');

    const csvEng = await service.exportCsv('out-1', '2026-12-01', '2026-12-05', 'digital', 'menu-engineering');
    expect(csvEng.fileName).toBe('matwona_menu_engineering_digital_20261201_20261205.csv');
    expect(csvEng.content.toString('utf-8')).toContain('Tuna Sambal Matah');
    expect(csvEng.content.toString('utf-8')).toContain('STAR');
  });
});
