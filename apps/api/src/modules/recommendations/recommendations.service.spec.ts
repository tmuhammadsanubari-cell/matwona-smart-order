/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecommendationsService } from './recommendations.service.js';
import { RecoEventType, RecoSource } from '../../generated/prisma/client.js';

describe('RecommendationsService', () => {
  let service: RecommendationsService;
  let mockPrisma: any;
  let mockConfig: any;

  const outletId = '11111111-1111-1111-1111-111111111111';

  beforeEach(() => {
    mockPrisma = {
      recommendationRule: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      recommendationModel: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      recommendationEvent: {
        createMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
      order: {
        count: vi.fn().mockResolvedValue(100),
      },
      orderItem: {
        groupBy: vi.fn().mockResolvedValue([]),
      },
      menuItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'item-1', name: 'Es Teh Manis', price: 8000, imageUrl: null },
          { id: 'item-2', name: 'Lemon Tea', price: 10000, imageUrl: null },
        ]),
      },
    };

    mockConfig = {
      get: vi.fn((key: string, defaultVal: any) => defaultVal),
    };

    service = new RecommendationsService(mockPrisma, mockConfig);
  });

  describe('recordEvents', () => {
    it('creates multiple recommendation event records', async () => {
      const events = [
        {
          menuItemId: '22222222-2222-2222-2222-222222222222',
          eventType: 'IMPRESSION' as const,
          source: 'CART_ASSOCIATION' as const,
          modelVersion: 'v1.0.0',
        },
        {
          menuItemId: '33333333-3333-3333-3333-333333333333',
          eventType: 'CLICK' as const,
          source: 'CART_ASSOCIATION' as const,
          modelVersion: 'v1.0.0',
        },
      ];

      const res = await service.recordEvents(outletId, 'session-abc', events);
      expect(res.recorded).toBe(2);
      expect(mockPrisma.recommendationEvent.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            outletId,
            sessionId: 'session-abc',
            menuItemId: '22222222-2222-2222-2222-222222222222',
            eventType: RecoEventType.IMPRESSION,
            source: RecoSource.CART_ASSOCIATION,
          }),
          expect.objectContaining({
            outletId,
            sessionId: 'session-abc',
            menuItemId: '33333333-3333-3333-3333-333333333333',
            eventType: RecoEventType.CLICK,
            source: RecoSource.CART_ASSOCIATION,
          }),
        ],
      });
    });

    it('returns 0 when events array is empty', async () => {
      const res = await service.recordEvents(outletId, 'session-abc', []);
      expect(res.recorded).toBe(0);
      expect(mockPrisma.recommendationEvent.createMany).not.toHaveBeenCalled();
    });
  });

  describe('getRules', () => {
    it('returns seeded default rules when DB has none', async () => {
      const rules = await service.getRules(outletId);
      expect(rules.length).toBeGreaterThan(0);
      expect(rules[0]?.category).toBe('Paket Komplit Minuman');
    });
  });

  describe('getModelStatus', () => {
    it('mengembalikan angka nol (bukan metrik tetap palsu) bila belum ada model terlatih', async () => {
      const status = await service.getModelStatus(outletId);
      expect(mockPrisma.recommendationModel.findFirst).toHaveBeenCalledWith({
        where: { outletId },
        orderBy: { createdAt: 'desc' },
      });
      expect(status.activeModel).toBe('belum-dilatih');
      expect(status.rulesCount).toBe(0);
      expect(status.hitRateAt3).toBe(0);
      expect(status.precisionAt3).toBe(0);
      expect(status.coveragePercent).toBe(0);
    });

    it('membaca metrik evaluasi asli (hitRateAt3, precisionAt3, coverage) dari recommendation_models', async () => {
      mockPrisma.recommendationModel.findFirst.mockResolvedValue({
        modelVersion: 'fpg-20261211-0300',
        createdAt: new Date('2026-12-11T03:00:00+07:00'),
        transactionCount: 145,
        ruleCount: 18,
        metrics: { hitRateAt3: 0.625, precisionAt3: 0.412, coverage: 0.785 },
      });
      const status = await service.getModelStatus(outletId);
      expect(status).toMatchObject({
        activeModel: 'fpg-20261211-0300',
        trainingTransactions: 145,
        rulesCount: 18,
        hitRateAt3: 0.625,
        precisionAt3: 0.412,
        coveragePercent: 78.5,
      });
    });
  });

  describe('triggerRetrain', () => {
    it('membaca data.rule_count dari respons FastAPI reco saat latih ulang', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: { outlet_id: outletId, rule_count: 12, status: 'TRAINED' } }),
      } as Response);

      try {
        const res = await service.triggerRetrain(outletId);
        expect(res).toEqual({
          triggered: true,
          message: 'Model berhasil dilatih ulang. 12 aturan aktif.',
        });
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  describe('getRecommendations fallback', () => {
    it('preserves mixed AI sources and scopes menu lookup to the requested outlet', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: { recommendations: [
          { menu_item_id: 'item-1', source: 'POPULAR_NOW', score: 1 },
          { menu_item_id: 'item-2', source: 'CART_ASSOCIATION', score: 2 },
        ] } }),
      } as Response);
      try {
        const recs = await service.getRecommendations(outletId, []);
        expect(recs.map(({ id, source }) => ({ id, source }))).toEqual([
          { id: 'item-1', source: 'POPULAR_NOW' },
          { id: 'item-2', source: 'CART_ASSOCIATION' },
        ]);
        expect(mockPrisma.menuItem.findMany).toHaveBeenCalledWith({
          where: { outletId, id: { in: ['item-1', 'item-2'] }, isAvailable: true, isArchived: false },
        });
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('labels database popularity fallback as POPULAR_NOW within the same outlet', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('offline'));
      mockPrisma.orderItem.groupBy.mockResolvedValueOnce([{ menuItemId: 'item-1' }]);
      try {
        const recs = await service.getRecommendations(outletId, []);
        expect(recs.every((item) => item.source === 'POPULAR_NOW')).toBe(true);
        expect(mockPrisma.menuItem.findMany).toHaveBeenCalledWith({
          where: { outletId, id: { in: ['item-1'] }, isAvailable: true, isArchived: false },
        });
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('returns fallback items when reco microservice is unreachable', async () => {
      const recs = await service.getRecommendations(outletId, ['item-x']);
      expect(recs.length).toBeGreaterThan(0);
      expect(recs[0]?.name).toBe('Es Teh Manis');
    });
  });
});
