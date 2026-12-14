/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import { createPromoSchema, ErrorCode } from 'shared';
import { AppException } from '../../common/app.exception.js';
import { PromosService } from './promos.service.js';

const ITEM_1 = '00000000-0000-4000-8000-000000000001';
const ITEM_2 = '00000000-0000-4000-8000-000000000002';

describe('PromosService & createPromoSchema (FR-020, fix QA #102)', () => {
  function setup() {
    const prisma: any = {
      outlet: {
        findUnique: vi.fn().mockResolvedValue({ id: 'out-1' }),
      },
      menuItem: {
        findMany: vi.fn().mockResolvedValue([{ id: ITEM_1 }]),
      },
      promo: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn(async ({ data }: any) => ({
          id: 'promo-1',
          ...data,
          usedQuantity: 0,
          createdAt: new Date(),
          _count: { items: data.items?.create?.length ?? 0 },
        })),
        update: vi.fn(async ({ data }: any) => ({
          id: 'promo-1',
          title: data.title ?? 'Jumat Tuna',
          description: data.description ?? null,
          bannerUrl: data.bannerUrl ?? null,
          discountType: data.discountType ?? 'PERCENT',
          discountValue: data.discountValue ?? 10,
          minPurchase: data.minPurchase ?? 0,
          maxQuantity: data.maxQuantity ?? null,
          usedQuantity: 0,
          activeDays: data.activeDays ?? [5],
          startsOn: data.startsOn ?? new Date('2026-12-01T00:00:00Z'),
          endsOn: data.endsOn ?? new Date('2026-12-31T00:00:00Z'),
          isActive: data.isActive ?? true,
          createdAt: new Date(),
          _count: { items: data.items?.create?.length ?? 0 },
        })),
        delete: vi.fn(),
      },
    };
    return { prisma, service: new PromosService(prisma) };
  }

  it('menolak diskon PERCENT > 100, judul kosong, nilai <= 0, dan tanggal terbalik', () => {
    expect(
      createPromoSchema.safeParse({
        title: 'Promo Gila',
        discountType: 'PERCENT',
        discountValue: 150,
      }).success,
    ).toBe(false);

    expect(
      createPromoSchema.safeParse({
        title: ' ',
        discountType: 'NOMINAL',
        discountValue: 5000,
      }).success,
    ).toBe(false);

    expect(
      createPromoSchema.safeParse({
        title: 'Diskon 0',
        discountType: 'NOMINAL',
        discountValue: 0,
      }).success,
    ).toBe(false);

    expect(
      createPromoSchema.safeParse({
        title: 'Tanggal Salah',
        discountType: 'PERCENT',
        discountValue: 10,
        startsOn: '2026-12-20',
        endsOn: '2026-12-10',
      }).success,
    ).toBe(false);

    expect(
      createPromoSchema.safeParse({
        title: 'Banner HTTP',
        discountType: 'PERCENT',
        discountValue: 10,
        bannerUrl: 'http://example.com/banner.jpg',
      }).success,
    ).toBe(false);
  });

  it('menolak menuItemIds milik outlet lain (isolasi tenant NFR-016)', async () => {
    const { service } = setup();
    const err = await service
      .create('out-1', {
        title: 'Jumat Berkah',
        bannerUrl: null,
        discountType: 'PERCENT',
        discountValue: 15,
        minPurchase: 20000,
        activeDays: [5],
        menuItemIds: [ITEM_1, ITEM_2],
      })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AppException);
    expect((err as AppException).code).toBe(ErrorCode.VALIDATION_ERROR);
  });

  it('membuat promo valid dengan periode, hari aktif, kuota, banner HTTPS, dan item terkait', async () => {
    const { service, prisma } = setup();
    const created = await service.create('out-1', {
      title: 'Jumat Tuna 10%',
      description: 'Khusus hari Jumat',
      bannerUrl: 'https://cdn.example.com/promo.webp',
      discountType: 'PERCENT',
      discountValue: 10,
      minPurchase: 25000,
      maxQuantity: 1000,
      activeDays: [5, 5, 1],
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
      menuItemIds: [ITEM_1],
    });

    expect(created.title).toBe('Jumat Tuna 10%');
    expect(created.activeDays).toEqual([1, 5]);
    expect(created.maxQuantity).toBe(1000);
    expect(created.itemCount).toBe(1);
    expect(prisma.promo.create).toHaveBeenCalledTimes(1);
  });

  it('update mengubah promo sebagian dan menolak PERCENT > 100 atau tanggal terbalik', async () => {
    const { service, prisma } = setup();
    prisma.promo.findFirst.mockResolvedValue({
      id: 'promo-1',
      outletId: 'out-1',
      discountType: 'PERCENT',
      discountValue: 10,
      startsOn: new Date('2026-12-01T00:00:00Z'),
      endsOn: new Date('2026-12-31T00:00:00Z'),
    });

    await expect(service.update('out-1', 'promo-1', { discountValue: 120 })).rejects.toMatchObject({
      code: ErrorCode.VALIDATION_ERROR,
    });

    const updated = await service.update('out-1', 'promo-1', {
      title: 'Jumat Tuna 20%',
      discountValue: 20,
      menuItemIds: [ITEM_1],
    });
    expect(updated.title).toBe('Jumat Tuna 20%');
    expect(updated.discountValue).toBe(20);
  });

  it('listPublicActiveBySlug menyaring kuota habis dan memakai tanggal WIB (FR-012, FR-020)', async () => {
    const { service, prisma } = setup();
    prisma.promo.findMany.mockResolvedValue([
      {
        id: 'p-ok',
        title: 'Promo Aktif',
        description: null,
        bannerUrl: null,
        discountType: 'PERCENT',
        discountValue: 10,
        minPurchase: 0,
        maxQuantity: 100,
        usedQuantity: 25,
        activeDays: [5],
        startsOn: new Date('2026-12-01T00:00:00Z'),
        endsOn: new Date('2026-12-31T00:00:00Z'),
        items: [{ menuItemId: ITEM_1 }],
      },
      {
        id: 'p-habis',
        title: 'Promo Habis',
        description: null,
        bannerUrl: null,
        discountType: 'NOMINAL',
        discountValue: 5000,
        minPurchase: 0,
        maxQuantity: 10,
        usedQuantity: 10,
        activeDays: [],
        startsOn: new Date('2026-12-01T00:00:00Z'),
        endsOn: new Date('2026-12-31T00:00:00Z'),
        items: [],
      },
    ]);

    const res = await service.listPublicActiveBySlug('matwona', new Date('2026-12-09T16:30:00Z')); // 23:30 WIB 9 Des
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ id: 'p-ok', remainingQuantity: 75, menuItemIds: [ITEM_1] });
    expect(prisma.promo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          startsOn: { lte: new Date('2026-12-09T00:00:00.000Z') },
          endsOn: { gte: new Date('2026-12-09T00:00:00.000Z') },
        }),
      }),
    );

    prisma.outlet.findUnique.mockResolvedValueOnce(null);
    await expect(service.listPublicActiveBySlug('unknown')).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
  });

  it('daftar admin menyertakan menu terkait untuk form ubah promo', async () => {
    const { prisma, service } = setup();
    prisma.promo.findMany.mockResolvedValueOnce([
      { id: 'p1', title: 'Jumat Tuna', _count: { items: 2 }, items: [{ menuItemId: ITEM_1 }, { menuItemId: ITEM_2 }] },
    ]);

    const [promo] = await service.list('out-1');
    expect(promo).toMatchObject({ itemCount: 2, menuItemIds: [ITEM_1, ITEM_2] });
  });
});
