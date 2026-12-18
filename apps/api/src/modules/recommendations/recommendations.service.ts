import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  RecommendationEventItem,
  RecommendationSyncResultDto,
  RecommendationSyncStatusDto,
} from 'shared';
import { OrderSource, RecoEventType, RecoSource } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface RecommendationRuleDto {
  id: string;
  antecedentNames: string[];
  consequentName: string;
  support: number;
  confidence: number;
  lift: number;
  category: string;
}

export interface RecommendationItemDto {
  id: string;
  name: string;
  price: number;
  imageUrl: string | null;
  reason: string;
  source: 'CART_ASSOCIATION' | 'POPULAR_NOW';
}

const DEFAULT_TRAINING_WINDOW_DAYS = 180;
const MIN_TRAINING_BASKETS = 10;

@Injectable()
export class RecommendationsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  async getRules(outletId: string): Promise<RecommendationRuleDto[]> {
    const rules = await this.prisma.recommendationRule.findMany({
      where: { outletId, isActive: true },
      orderBy: [{ score: 'desc' }, { confidence: 'desc' }],
      take: 30,
    });

    if (rules.length === 0) {
      return [];
    }

    const allItemIds = new Set<string>();
    rules.forEach((r) => {
      r.antecedentItemIds.forEach((id) => allItemIds.add(id));
      allItemIds.add(r.consequentItemId);
    });

    const items = await this.prisma.menuItem.findMany({
      where: { id: { in: Array.from(allItemIds) } },
      select: { id: true, name: true },
    });
    const nameMap = new Map(items.map((i) => [i.id, i.name]));

    return rules.map((r) => ({
      id: r.id,
      antecedentNames: r.antecedentItemIds.map((id) => nameMap.get(id) ?? id),
      consequentName: nameMap.get(r.consequentItemId) ?? r.consequentItemId,
      support: Number(r.support),
      confidence: Number(r.confidence),
      lift: Number(r.lift),
      category: 'FP-Growth Auto',
    }));
  }

  async getModelStatus(outletId: string) {
    const model = await this.prisma.recommendationModel.findFirst({
      where: { outletId },
      orderBy: { createdAt: 'desc' },
    });

    const metrics =
      model?.metrics && typeof model.metrics === 'object' && !Array.isArray(model.metrics)
        ? (model.metrics as Record<string, unknown>)
        : {};
    const readMetric = (key: string): number | null => {
      const val = metrics[key];
      return typeof val === 'number' && Number.isFinite(val) ? val : null;
    };
    const hitRateAt3 = readMetric('hitRateAt3') ?? readMetric('hit_rate_at_k') ?? 0;
    const precisionAt3 = readMetric('precisionAt3') ?? readMetric('precision_at_k') ?? 0;
    const rawCoverage = readMetric('coveragePercent') ?? readMetric('coverage') ?? 0;
    const coveragePercent =
      rawCoverage <= 1 ? Math.round(rawCoverage * 1000) / 10 : Math.round(rawCoverage * 10) / 10;

    return {
      activeModel: model?.modelVersion ?? 'belum-dilatih',
      algorithm: 'FP-Growth + Lift Ranking',
      trainedAt: model?.createdAt ?? null,
      trainingTransactions: model?.transactionCount ?? 0,
      rulesCount: model?.ruleCount ?? 0,
      hitRateAt3,
      precisionAt3,
      coveragePercent,
      isAutoRetrainActive: true,
      nextScheduledTraining: 'Setiap hari, 03:00 WIB',
    };
  }

  /** Status kesiapan & sinkronisasi dataset transaksi terhadap mesin rekomendasi AI. */
  async getSyncStatus(outletId: string): Promise<RecommendationSyncStatusDto> {
    const windowDays = Number(this.config.get<number>('RECO_TRAINING_WINDOW_DAYS', DEFAULT_TRAINING_WINDOW_DAYS)) || DEFAULT_TRAINING_WINDOW_DAYS;
    const since = new Date(Date.now() - windowDays * 24 * 3600 * 1000);
    const paidWhere = {
      outletId,
      paymentStatus: 'PAID' as const,
      status: { not: 'CANCELLED' as const },
      createdAt: { gte: since },
    };

    const [
      recoOnline,
      model,
      activeRulesCount,
      totalPaidOrders,
      digitalOrders,
      olseraImportOrders,
      activeMenuItems,
      activeOrderItems,
      archivedOrderItemsCount,
    ] = await Promise.all([
      this.checkRecoHealth(),
      this.prisma.recommendationModel.findFirst({
        where: { outletId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.recommendationRule.count({ where: { outletId, isActive: true } }),
      this.prisma.order.count({ where: paidWhere }),
      this.prisma.order.count({ where: { ...paidWhere, source: OrderSource.DIGITAL } }),
      this.prisma.order.count({ where: { ...paidWhere, source: OrderSource.OLSERA_IMPORT } }),
      this.prisma.menuItem.count({ where: { outletId, isArchived: false } }),
      this.prisma.orderItem.findMany({
        where: {
          order: paidWhere,
          menuItem: { isArchived: false },
        },
        select: { orderId: true, menuItemId: true },
      }),
      this.prisma.orderItem.count({
        where: {
          order: paidWhere,
          menuItem: { isArchived: true },
        },
      }),
    ]);

    const itemsPerOrder = new Map<string, Set<string>>();
    for (const row of activeOrderItems) {
      let set = itemsPerOrder.get(row.orderId);
      if (!set) {
        set = new Set();
        itemsPerOrder.set(row.orderId, set);
      }
      set.add(row.menuItemId);
    }
    let multiItemBaskets = 0;
    for (const set of itemsPerOrder.values()) {
      if (set.size >= 2) multiItemBaskets++;
    }

    const unsyncedOrders = model
      ? await this.prisma.order.count({
          where: {
            outletId,
            paymentStatus: 'PAID',
            status: { not: 'CANCELLED' },
            createdAt: { gt: model.createdAt },
          },
        })
      : totalPaidOrders;

    const readyForFpGrowth = multiItemBaskets >= MIN_TRAINING_BASKETS;
    const needsSync = unsyncedOrders > 0 || (readyForFpGrowth && !model);

    return {
      recoOnline,
      windowDays,
      minBasketsRequired: MIN_TRAINING_BASKETS,
      totalPaidOrders,
      digitalOrders,
      olseraImportOrders,
      multiItemBaskets,
      activeMenuItems,
      archivedOrderItemsCount,
      unsyncedOrders,
      needsSync,
      readyForFpGrowth,
      lastTrainedAt: model?.createdAt.toISOString() ?? null,
      activeModelVersion: model?.modelVersion ?? null,
      activeRulesCount,
    };
  }

  /** Sinkronkan cache popularitas + latih ulang model FP-Growth dari data transaksi terbaru. */
  async syncData(outletId: string): Promise<RecommendationSyncResultDto> {
    const recoUrl = this.config.get<string>('RECO_SERVICE_URL', 'http://localhost:8000');
    const internalKey = this.config.get<string>('RECO_INTERNAL_KEY', '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (internalKey) headers['X-Internal-Key'] = internalKey;

    try {
      const qp = new URLSearchParams({ outlet_id: outletId });
      const resp = await fetch(`${recoUrl}/internal/sync?${qp.toString()}`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(60_000),
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        return {
          synced: false,
          trained: false,
          status: 'FAILED',
          ruleCount: 0,
          basketsCount: 0,
          modelVersion: null,
          message: `Gagal menyinkronkan data AI (${resp.status}): ${text}`,
        };
      }
      const payload = (await resp.json()) as {
        data?: {
          synced?: boolean;
          trained?: boolean;
          status?: string;
          rule_count?: number;
          baskets_count?: number;
          min_baskets_required?: number;
          model_version?: string | null;
        };
      };
      const data = payload.data ?? {};
      const trained = Boolean(data.trained);
      const ruleCount = data.rule_count ?? 0;
      const basketsCount = data.baskets_count ?? 0;
      const minReq = data.min_baskets_required ?? MIN_TRAINING_BASKETS;
      const modelVersion = data.model_version ?? null;

      if (trained) {
        return {
          synced: true,
          trained: true,
          status: 'TRAINED',
          ruleCount,
          basketsCount,
          modelVersion,
          message:
            ruleCount > 0
              ? `Data AI tersinkronkan (${basketsCount} keranjang). Model ${modelVersion ?? ''} aktif dengan ${ruleCount} aturan rekomendasi.`
              : `Data AI tersinkronkan (${basketsCount} keranjang), belum ada pasangan menu yang melampaui ambang confidence/lift.`,
        };
      }

      return {
        synced: true,
        trained: false,
        status: 'CACHE_SYNCED_ONLY',
        ruleCount: 0,
        basketsCount,
        modelVersion: null,
        message: `Cache popularitas AI diperbarui. Saat ini ada ${basketsCount}/${minReq} keranjang multi-item; butuh minimal ${minReq} transaksi dengan ≥2 menu aktif untuk melatih aturan FP-Growth.`,
      };
    } catch {
      return {
        synced: false,
        trained: false,
        status: 'FAILED',
        ruleCount: 0,
        basketsCount: 0,
        modelVersion: null,
        message: 'Layanan AI (reco) tidak dapat dijangkau saat ini. Coba lagi beberapa saat lagi.',
      };
    }
  }

  private async checkRecoHealth(): Promise<boolean> {
    const recoUrl = this.config.get<string>('RECO_SERVICE_URL', 'http://localhost:8000');
    try {
      const resp = await fetch(`${recoUrl}/health`, { signal: AbortSignal.timeout(1500) });
      return resp.ok;
    } catch {
      return false;
    }
  }

  async getPerformanceStats(outletId: string, days = 7) {
    const since = new Date();
    since.setDate(since.getDate() - days);

    const [impressions, addToCarts, cartAssocImpressions, popularImpressions] = await Promise.all([
      this.prisma.recommendationEvent.count({
        where: { outletId, eventType: RecoEventType.IMPRESSION, createdAt: { gte: since } },
      }),
      this.prisma.recommendationEvent.count({
        where: { outletId, eventType: RecoEventType.ADD_TO_CART, createdAt: { gte: since } },
      }),
      this.prisma.recommendationEvent.count({
        where: { outletId, eventType: RecoEventType.IMPRESSION, source: RecoSource.CART_ASSOCIATION, createdAt: { gte: since } },
      }),
      this.prisma.recommendationEvent.count({
        where: { outletId, eventType: RecoEventType.IMPRESSION, source: RecoSource.POPULAR_NOW, createdAt: { gte: since } },
      }),
    ]);

    const ctr = impressions > 0 ? Math.round((addToCarts / impressions) * 1000) / 10 : 0;

    // Top items yang paling sering ditambahkan dari rekomendasi
    const topAdded = await this.prisma.recommendationEvent.groupBy({
      by: ['menuItemId'],
      where: { outletId, eventType: RecoEventType.ADD_TO_CART, createdAt: { gte: since } },
      _count: { menuItemId: true },
      orderBy: { _count: { menuItemId: 'desc' } },
      take: 5,
    });

    const topItemIds = topAdded.map((r) => r.menuItemId);
    const topItems = topItemIds.length > 0
      ? await this.prisma.menuItem.findMany({ where: { id: { in: topItemIds } }, select: { id: true, name: true } })
      : [];
    const nameMap = new Map(topItems.map((i) => [i.id, i.name]));

    return {
      periodDays: days,
      impressions,
      addToCarts,
      ctr,
      cartAssocImpressions,
      popularImpressions,
      topAddedItems: topAdded.map((r) => ({ name: nameMap.get(r.menuItemId) ?? r.menuItemId, count: r._count.menuItemId })),
    };
  }

  async triggerRetrain(outletId: string): Promise<{ triggered: boolean; message: string }> {
    const recoUrl = this.config.get<string>('RECO_SERVICE_URL', 'http://localhost:8000');
    const internalKey = this.config.get<string>('RECO_INTERNAL_KEY', '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (internalKey) headers['X-Internal-Key'] = internalKey;

    try {
      const qp = new URLSearchParams({ outlet_id: outletId });
      const resp = await fetch(`${recoUrl}/internal/train?${qp.toString()}`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(60_000),
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        return { triggered: false, message: `Reco service error ${resp.status}: ${text}` };
      }
      const payload = (await resp.json()) as {
        data?: { rule_count?: number; rules_count?: number };
        rule_count?: number;
        rules_count?: number;
      };
      const ruleCount =
        payload.data?.rule_count ?? payload.data?.rules_count ?? payload.rule_count ?? payload.rules_count ?? 0;
      return { triggered: true, message: `Model berhasil dilatih ulang. ${ruleCount} aturan aktif.` };
    } catch {
      return { triggered: false, message: 'Reco service tidak dapat dijangkau. Coba lagi nanti.' };
    }
  }

  async getRecommendations(outletId: string, currentItemIds: string[]): Promise<RecommendationItemDto[]> {
    const recoUrl = this.config.get<string>('RECO_SERVICE_URL', 'http://localhost:8000');
    const internalKey = this.config.get<string>('RECO_INTERNAL_KEY', '');
    const timeoutMs = Number(this.config.get<number>('RECO_TIMEOUT_MS', 300)) || 300;

    // 1. Coba hubungi AI/ML microservice (FastAPI) dengan timeout 300 ms (NFR-004, NFR-020)
    try {
      const headers: Record<string, string> = {};
      if (internalKey) {
        headers['X-Internal-Key'] = internalKey;
      }

      const qp = new URLSearchParams({ outlet_id: outletId, cart_item_ids: currentItemIds.join(',') });
      const resp = await fetch(`${recoUrl}/internal/recommend?${qp.toString()}`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (resp.ok) {
        const data = (await resp.json()) as {
          success?: boolean;
          data?: { slot?: string; recommendations?: Array<{ menu_item_id: string; source: string; score: number }> };
        };
        const recs = data.data?.recommendations ?? [];
        if (recs.length) {
          const sourceMap = new Map(recs.map((r) => [r.menu_item_id, r.source]));
          const recIds = recs.map((r) => r.menu_item_id).filter((id) => !currentItemIds.includes(id));
          const items = await this.prisma.menuItem.findMany({
            where: { id: { in: recIds }, isAvailable: true, isArchived: false },
          });
          if (items.length) {
            return items.slice(0, 3).map((item) => {
              const src = (sourceMap.get(item.id) === 'POPULAR_NOW' ? 'POPULAR_NOW' : 'CART_ASSOCIATION') as 'CART_ASSOCIATION' | 'POPULAR_NOW';
              return {
                id: item.id,
                name: item.name,
                price: item.price,
                imageUrl: item.imageUrl,
                reason: src === 'POPULAR_NOW' ? 'Populer sekarang' : 'Sering dipesan bersamaan (AI Reco)',
                source: src,
              };
            });
          }
        }
      }
    } catch {
      // Fallback gracefully bila ML service timeout atau offline (NFR-020)
    }

    // 2. Fallback cerdas: Menu terlaris dalam 30 hari terakhir
    try {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000);
      const topItems = await this.prisma.orderItem.groupBy({
        by: ['menuItemId'],
        where: {
          order: {
            outletId,
            paymentStatus: 'PAID',
            status: { not: 'CANCELLED' },
            createdAt: { gte: thirtyDaysAgo },
          },
          menuItemId: { notIn: currentItemIds },
        },
        _sum: { quantity: true },
        orderBy: { _sum: { quantity: 'desc' } },
        take: 3,
      });

      const topIds = topItems.map((t) => t.menuItemId).filter(Boolean);
      if (topIds.length > 0) {
        const items = await this.prisma.menuItem.findMany({
          where: { id: { in: topIds }, isAvailable: true, isArchived: false },
        });
        if (items.length > 0) {
          return items.map((item) => ({
            id: item.id,
            name: item.name,
            price: item.price,
            imageUrl: item.imageUrl,
            reason: 'Paling sering dipesan (Populer)',
            source: 'POPULAR_NOW' as const,
          }));
        }
      }
    } catch {
      // Abaikan bila agregasi gagal
    }

    // 3. Fallback default: Menu kategori pelengkap / minuman
    const items = await this.prisma.menuItem.findMany({
      where: {
        outletId,
        id: { notIn: currentItemIds },
        isAvailable: true,
        isArchived: false,
        category: {
          name: { in: ['Minuman', 'Camilan & Dessert', 'Alacarte & Tambahan', 'Teh', 'Kopi', 'Signature Coffee', 'Tea & Refreshers', 'Camilan'] },
        },
      },
      take: 3,
      orderBy: { sortOrder: 'asc' },
    });

    return items.map((item) => ({
      id: item.id,
      name: item.name,
      price: item.price,
      imageUrl: item.imageUrl,
      reason: 'Paling cocok mendampingi sajianmu',
      source: 'POPULAR_NOW' as const,
    }));
  }

  async recordEvents(
    outletId: string,
    sessionId: string,
    events: RecommendationEventItem[],
  ): Promise<{ recorded: number }> {
    if (!events || events.length === 0) {
      return { recorded: 0 };
    }

    const data = events.map((e) => ({
      outletId,
      sessionId,
      menuItemId: e.menuItemId,
      eventType: (e.eventType as RecoEventType) ?? RecoEventType.IMPRESSION,
      source: (e.source as RecoSource) || RecoSource.CART_ASSOCIATION,
      modelVersion: e.modelVersion ?? null,
      orderId: e.orderId ?? null,
    }));

    await this.prisma.recommendationEvent.createMany({
      data,
    });

    return { recorded: data.length };
  }
}
