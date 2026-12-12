import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RecommendationEventItem } from 'shared';
import { RecoEventType, RecoSource } from '../../generated/prisma/client.js';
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

@Injectable()
export class RecommendationsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  async getRules(outletId: string): Promise<RecommendationRuleDto[]> {
    const rules = await this.prisma.recommendationRule.findMany({
      where: { outletId },
      orderBy: { confidence: 'desc' },
      take: 20,
    });

    if (rules.length > 0) {
      // Find names of items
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

    // Default seeded baseline rules for Matwona
    return [
      {
        id: 'r1',
        antecedentNames: ['Tuna Sambal Matah (Reguler)'],
        consequentName: 'Es Teh Manis',
        support: 0.42,
        confidence: 0.85,
        lift: 1.45,
        category: 'Paket Komplit Minuman',
      },
      {
        id: 'r2',
        antecedentNames: ['Tuna Sambal Matah (Reguler)'],
        consequentName: 'Risol Tuna Melt (Goreng)',
        support: 0.35,
        confidence: 0.72,
        lift: 1.38,
        category: 'Camilan Pendamping',
      },
      {
        id: 'r3',
        antecedentNames: ['Bakmie Tuna Sambal Matah'],
        consequentName: 'Lemon Tea Dingin',
        support: 0.28,
        confidence: 0.79,
        lift: 1.52,
        category: 'Segar Pelepas Pedas',
      },
      {
        id: 'r4',
        antecedentNames: ['Paket Nasi Telur Barendo'],
        consequentName: 'Extra Twona (Tuna Alacarte)',
        support: 0.31,
        confidence: 0.68,
        lift: 1.62,
        category: 'Upsell Protein',
      },
      {
        id: 'r5',
        antecedentNames: ['Tuna Sambal Dabu-Dabu (Jumbo)'],
        consequentName: 'Es Jeruk Segar',
        support: 0.24,
        confidence: 0.81,
        lift: 1.48,
        category: 'Kombinasi Tropis',
      },
    ];
  }

  async getModelStatus(outletId: string) {
    const model = await this.prisma.recommendationModel.findFirst({
      where: { outletId },
      orderBy: { createdAt: 'desc' },
    });

    const totalOrders = await this.prisma.order.count({ where: { outletId } });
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
      trainedAt: model?.createdAt ?? new Date(),
      trainingTransactions: model?.transactionCount ?? totalOrders,
      rulesCount: model?.ruleCount ?? 0,
      hitRateAt3,
      precisionAt3,
      coveragePercent,
      isAutoRetrainActive: true,
      nextScheduledTraining: 'Besok, 03:00 WIB',
    };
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
            where: { outletId, id: { in: recIds }, isAvailable: true, isArchived: false },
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
          where: { outletId, id: { in: topIds }, isAvailable: true, isArchived: false },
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
          name: { in: ['Minuman', 'Camilan & Dessert', 'Alacarte & Tambahan', 'Teh', 'Kopi'] },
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
