import type { PrismaService } from '../../prisma/prisma.service.js';
import { PromosService } from './promos.service.js';

it('shows only promos active today in WIB with quota remaining', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-29T17:30:00Z')); // 30 Nov 00:30 WIB
  try {
    const findUnique = vi.fn().mockResolvedValue({ id: 'outlet-1' });
    const findMany = vi.fn().mockResolvedValue([
      { id: 'active', title: 'Promo aktif', description: null, discountType: 'PERCENT', discountValue: 10, minPurchase: 0, activeDays: [1], maxQuantity: null, usedQuantity: 0, endsOn: new Date('2026-11-30'), createdAt: new Date() },
      { id: 'wrong-day', title: 'Jumat', description: null, discountType: 'PERCENT', discountValue: 10, minPurchase: 0, activeDays: [5], maxQuantity: null, usedQuantity: 0, endsOn: new Date('2026-11-30'), createdAt: new Date() },
      { id: 'sold-out', title: 'Habis', description: null, discountType: 'NOMINAL', discountValue: 5000, minPurchase: 0, activeDays: [], maxQuantity: 5, usedQuantity: 5, endsOn: new Date('2026-11-30'), createdAt: new Date() },
    ]);
    const service = new PromosService({ outlet: { findUnique }, promo: { findMany } } as unknown as PrismaService);
    expect((await service.listActiveForOutlet('matwona')).map((promo) => promo.id)).toEqual(['active']);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ startsOn: { lte: new Date('2026-11-30') }, endsOn: { gte: new Date('2026-11-30') } }),
    }));
  } finally {
    vi.useRealTimers();
  }
});
