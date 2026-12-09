import { z } from 'zod';

export const ANALYTICS_SOURCES = ['all', 'digital', 'olsera'] as const;
export type AnalyticsSource = (typeof ANALYTICS_SOURCES)[number];

export const ANALYTICS_GRANULARITIES = ['day', 'week', 'month'] as const;
export type AnalyticsGranularity = (typeof ANALYTICS_GRANULARITIES)[number];

export const ANALYTICS_EXPORT_REPORTS = ['summary', 'top-items', 'menu-engineering'] as const;
export type AnalyticsExportReport = (typeof ANALYTICS_EXPORT_REPORTS)[number];

export const MENU_ENGINEERING_QUADRANTS = ['STAR', 'PLOWHORSE', 'PUZZLE', 'DOG'] as const;
export type MenuEngineeringQuadrant = (typeof MENU_ENGINEERING_QUADRANTS)[number];

const dateRangeBase = {
  from: z.iso.date('Format tanggal awal harus YYYY-MM-DD').optional(),
  to: z.iso.date('Format tanggal akhir harus YYYY-MM-DD').optional(),
  source: z.enum(ANALYTICS_SOURCES).default('all'),
};

const refineDateOrder = <T extends { from?: string; to?: string }>(schema: z.ZodType<T>) =>
  schema.refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: 'Tanggal awal harus sebelum atau sama dengan tanggal akhir',
    path: ['to'],
  });

export const analyticsQuerySchema = refineDateOrder(z.object(dateRangeBase));
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;

export const analyticsTrendQuerySchema = refineDateOrder(
  z.object({
    ...dateRangeBase,
    granularity: z.enum(ANALYTICS_GRANULARITIES).default('day'),
  }),
);
export type AnalyticsTrendQuery = z.infer<typeof analyticsTrendQuerySchema>;

export const analyticsTopItemsQuerySchema = refineDateOrder(
  z.object({
    ...dateRangeBase,
    limit: z.coerce.number().int().min(1).max(50).default(10),
    sortBy: z.enum(['quantity', 'revenue']).default('quantity'),
  }),
);
export type AnalyticsTopItemsQuery = z.infer<typeof analyticsTopItemsQuerySchema>;

export const analyticsExportQuerySchema = refineDateOrder(
  z.object({
    ...dateRangeBase,
    report: z.enum(ANALYTICS_EXPORT_REPORTS).default('summary'),
  }),
);
export type AnalyticsExportQuery = z.infer<typeof analyticsExportQuerySchema>;

export interface AnalyticsComparison {
  previousFrom: string;
  previousTo: string;
  previousRevenue: number;
  previousOrders: number;
  previousAverageOrderValue: number;
  revenueGrowthPercent: number | null;
  ordersGrowthPercent: number | null;
}

export interface AnalyticsTrendPoint {
  period: string;
  revenue: number;
  orders: number;
  averageOrderValue: number;
}

export interface AnalyticsTopItem {
  id: string;
  name: string;
  categoryName: string;
  quantity: number;
  revenue: number;
  sharePercent: number;
}

export interface AnalyticsPeakHoursResult {
  from: string;
  to: string;
  source: AnalyticsSource;
  byHour: Array<{ hour: number; label: string; orderCount: number; revenue: number }>;
  /** Matriks hari (1=Senin..7=Minggu) × jam (0..23 WIB). */
  heatmap: Array<{ dayOfWeek: number; dayLabel: string; hour: number; orderCount: number; revenue: number }>;
}

export interface MenuEngineeringItem {
  id: string;
  name: string;
  categoryName: string;
  quantity: number;
  revenue: number;
  averagePrice: number;
  quadrant: MenuEngineeringQuadrant;
}

export interface MenuEngineeringResult {
  from: string;
  to: string;
  source: AnalyticsSource;
  thresholds: {
    avgQuantity: number;
    avgRevenue: number;
  };
  counts: Record<MenuEngineeringQuadrant, number>;
  items: MenuEngineeringItem[];
}

export interface RecommendationPerformanceResult {
  from: string;
  to: string;
  impressions: number;
  clicks: number;
  addToCarts: number;
  purchases: number;
  ctrPercent: number;
  addToCartRatePercent: number;
  attachRatePercent: number;
  totalDigitalOrders: number;
  ordersWithRecommendation: number;
  aovWithRecommendation: number;
  aovWithoutRecommendation: number;
  aovLiftPercent: number | null;
  weeklyTrend: Array<{
    weekStart: string;
    impressions: number;
    clicks: number;
    addToCarts: number;
    ctrPercent: number;
  }>;
}
