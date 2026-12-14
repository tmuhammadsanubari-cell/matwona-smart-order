/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorCode } from 'shared';
import { MappingEntity, SyncDirection, SyncEntity, SyncStatus } from '../../generated/prisma/client.js';
import { priceOrder } from '../orders/order-pricing.js';
import { PosSyncService } from './pos-sync.service.js';

describe('PosSyncService', () => {
  let service: PosSyncService;
  let mockPrisma: any;
  let mockAdapter: any;
  let mockPublicMenu: any;

  const outletId = '11111111-1111-1111-1111-111111111111';
  const userId = '22222222-2222-2222-2222-222222222222';

  beforeEach(() => {
    mockPrisma = {
      posColumnMapping: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn(),
      },
      posSyncLog: {
        create: vi.fn().mockResolvedValue({ id: 'log-1' }),
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn(),
      },
      menuItem: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn(),
        create: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'item-new', ...data })),
        update: vi.fn().mockImplementation(({ where, data }) => Promise.resolve({ id: where.id, ...data })),
      },
      category: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue({ id: 'cat-1', name: 'Umum' }),
        create: vi.fn().mockResolvedValue({ id: 'cat-1', name: 'Umum' }),
      },
      order: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'order-1', ...data })),
      },
      $transaction: vi.fn().mockImplementation(async (cb) => cb(mockPrisma)),
    };

    mockAdapter = {
      name: 'olsera-csv',
      pullProducts: vi.fn(),
      pullTransactions: vi.fn(),
      pushTransactions: vi.fn(),
    };

    mockPublicMenu = {
      invalidate: vi.fn(),
    };

    service = new PosSyncService(mockPrisma, mockAdapter, mockPublicMenu);
  });

  describe('mapping & templates', () => {
    it('returns entity-specific default mappings when not saved', async () => {
      const prodMap = await service.getMapping(outletId, MappingEntity.PRODUCT);
      expect(prodMap['nama']).toBe('name');
      expect(prodMap['variant_group']).toBe('variantGroup');

      const trxMap = await service.getMapping(outletId, MappingEntity.HISTORY_IMPORT);
      expect(trxMap['no_transaksi']).toBe('externalRef');
    });

    it('saves custom mapping', async () => {
      const custom = { 'nama menu': 'name' };
      mockPrisma.posColumnMapping.upsert.mockResolvedValue({ mapping: custom });
      const saved = await service.saveMapping(outletId, MappingEntity.PRODUCT, custom);
      expect(saved).toEqual(custom);
    });

    it('returns downloadable CSV templates for product and transaction', () => {
      const p = service.getTemplate('product');
      expect(p.fileName).toBe('template_produk_olsera.csv');
      expect(p.content.toString('utf-8')).toContain('variant_group');

      const t = service.getTemplate('transaction');
      expect(t.fileName).toBe('template_transaksi_olsera.csv');
      expect(t.content.toString('utf-8')).toContain('no_transaksi');
    });
  });

  describe('previewProducts & applyProducts (FR-013, S3-26)', () => {
    it('mendeteksi perubahan varian, melaporkan missingItems untuk ditinjau, dan mempertahankan kategori lokal', async () => {
      mockPrisma.menuItem.findMany.mockResolvedValue([
        {
          id: 'item-1',
          name: 'Tuna Matah',
          price: 19000,
          stock: 10,
          sku: 'TN-1',
          olseraProductId: 'OLS-1',
          isAvailable: true,
          variantGroup: null,
          variantLabel: null,
          spiceLevel: null,
          category: { name: 'Olahan Tuna' },
        },
        {
          id: 'item-missing',
          name: 'Menu Lama Tidak Di File',
          price: 15000,
          stock: null,
          sku: 'OLD-1',
          olseraProductId: null,
          isAvailable: true,
          category: { name: 'Camilan' },
        },
      ]);

      mockAdapter.pullProducts.mockResolvedValue({
        items: [
          {
            externalId: 'OLS-1',
            sku: 'TN-1',
            name: 'Tuna Matah',
            categoryName: 'Kategori Olsera Lain',
            price: 20000,
            variantGroup: 'Tuna Reguler',
            variantLabel: 'Sambal Matah',
            spiceLevel: 'Pedas Lv. 2',
          },
        ],
        errors: [],
        warnings: [],
      });

      const preview = await service.previewProducts(outletId, Buffer.from('csv'), 'produk.csv', undefined, userId);
      expect(preview.summary).toEqual({
        newCount: 0,
        changedCount: 1,
        unchangedCount: 0,
        reactivatedCount: 0,
        missingCount: 1,
        errorCount: 0,
      });
      expect(preview.diff[0]?.categoryName).toBe('Olahan Tuna');
      expect(preview.diff[0]?.changes?.map((c) => c.field)).toEqual([
        'price',
        'variantGroup',
        'variantLabel',
        'spiceLevel',
      ]);
      expect(preview.missingItems).toEqual([
        { id: 'item-missing', name: 'Menu Lama Tidak Di File', sku: 'OLD-1', categoryName: 'Camilan' },
      ]);
    });

    it('applyProducts memproses 500 baris cepat tanpa N+1 findFirst dan menyimpan kolom varian (PRD 2.2.10)', async () => {
      const items500 = Array.from({ length: 500 }, (_, i) => ({
        externalId: `OLS-${i}`,
        sku: `SKU-${i}`,
        name: `Menu ${i}`,
        categoryName: i % 2 === 0 ? 'Olahan Tuna' : 'Minuman',
        price: 15000 + i * 100,
        stock: 20,
        isActive: true,
        variantGroup: i < 10 ? 'Tuna Series' : undefined,
        variantLabel: i < 10 ? `Varian ${i}` : undefined,
        spiceLevel: i < 10 ? 'Pedas Lv. 1' : undefined,
      }));

      mockPrisma.posSyncLog.findFirst.mockResolvedValue({
        id: 'log-500',
        outletId,
        status: SyncStatus.PREVIEW,
        failedCount: 0,
        previewPayload: { items: items500 },
      });

      const start = Date.now();
      const res = await service.applyProducts(outletId, 'log-500', userId);
      const elapsedMs = Date.now() - start;

      expect(res).toEqual({ applied: 500, createdCount: 500, updatedCount: 0, reactivatedCount: 0 });
      expect(elapsedMs).toBeLessThan(10_000);
      // Preload sekali, nol findFirst per baris
      expect(mockPrisma.menuItem.findFirst).not.toHaveBeenCalled();
      expect(mockPrisma.menuItem.create).toHaveBeenCalledTimes(500);
      expect(mockPrisma.menuItem.create.mock.calls[0]![0].data).toMatchObject({
        variantGroup: 'Tuna Series',
        variantLabel: 'Varian 0',
        spiceLevel: 'Pedas Lv. 1',
      });
      expect(mockPublicMenu.invalidate).toHaveBeenCalledWith(outletId);
    });

    it('menandai item terarsip di pratinjau (bukan Baru) dan mengaktifkannya kembali saat apply (#138)', async () => {
      mockPrisma.menuItem.findMany.mockResolvedValue([
        {
          id: 'item-archived-match',
          name: 'Tuna Sambal Roa',
          price: 24000,
          stock: null,
          sku: 'TSR-01',
          olseraProductId: null,
          isAvailable: false,
          isArchived: true,
          category: { name: 'Olahan Tuna' },
        },
        {
          id: 'item-archived-unmatched',
          name: 'Menu Arsip Lama',
          price: 12000,
          stock: null,
          sku: 'ARC-99',
          olseraProductId: null,
          isAvailable: false,
          isArchived: true,
          category: { name: 'Umum' },
        },
      ]);

      mockAdapter.pullProducts.mockResolvedValue({
        items: [
          {
            sku: 'TSR-01',
            name: 'Tuna Sambal Roa',
            categoryName: 'Olahan Tuna',
            price: 24000,
          },
        ],
        errors: [],
        warnings: [],
      });

      const preview = await service.previewProducts(outletId, Buffer.from('csv'), 'produk.csv', undefined, userId);
      expect(preview.summary).toEqual({
        newCount: 0,
        changedCount: 1,
        unchangedCount: 0,
        reactivatedCount: 1,
        missingCount: 0,
        errorCount: 0,
      });
      expect(preview.diff[0]).toMatchObject({
        name: 'Tuna Sambal Roa',
        status: 'changed',
        willUnarchive: true,
        changes: [{ field: 'availability', from: false, to: true }],
      });
      expect(preview.warnings?.[0]).toContain('menu terarsip');
      expect(preview.warnings?.[0]).toContain('Tuna Sambal Roa');
      // Item terarsip yang tidak ada di CSV tidak masuk missingItems (hanya item aktif).
      expect(preview.missingItems).toEqual([]);

      mockPrisma.posSyncLog.findFirst.mockResolvedValue({
        id: 'log-reactivate',
        outletId,
        status: SyncStatus.PREVIEW,
        failedCount: 0,
        previewPayload: {
          items: [{ sku: 'TSR-01', name: 'Tuna Sambal Roa', categoryName: 'Olahan Tuna', price: 24000 }],
        },
      });

      const applied = await service.applyProducts(outletId, 'log-reactivate', userId);
      expect(applied).toEqual({ applied: 1, createdCount: 0, updatedCount: 1, reactivatedCount: 1 });
      expect(mockPrisma.menuItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item-archived-match' },
          data: expect.objectContaining({
            isArchived: false,
            isAvailable: true,
          }),
        }),
      );
      expect(mockPrisma.menuItem.create).not.toHaveBeenCalled();
    });

    it('memperbarui kategori item terarsip mengikuti CSV pada preview & apply tanpa mengubah kategori item aktif (QA N2)', async () => {
      mockPrisma.menuItem.findMany.mockResolvedValue([
        {
          id: 'item-foreign-archived',
          name: 'Item Asing QA Test',
          price: 15000,
          stock: null,
          sku: 'QA-FOREIGN-1',
          olseraProductId: null,
          isAvailable: false,
          isArchived: true,
          categoryId: 'cat-tuna',
          category: { id: 'cat-tuna', name: 'Olahan Tuna' },
        },
        {
          id: 'item-active-keep-cat',
          name: 'Tuna Matah',
          price: 19000,
          stock: 10,
          sku: 'TN-1',
          olseraProductId: null,
          isAvailable: true,
          isArchived: false,
          categoryId: 'cat-tuna',
          category: { id: 'cat-tuna', name: 'Olahan Tuna' },
        },
      ]);

      mockAdapter.pullProducts.mockResolvedValue({
        items: [
          {
            sku: 'QA-FOREIGN-1',
            name: 'Item Asing QA Test',
            categoryName: 'Camilan & Dessert',
            price: 15000,
          },
          {
            sku: 'TN-1',
            name: 'Tuna Matah',
            categoryName: 'Kategori Olsera Lain',
            price: 20000,
          },
        ],
        errors: [],
        warnings: [],
      });

      const preview = await service.previewProducts(outletId, Buffer.from('csv'), 'produk.csv', undefined, userId);

      // Item terarsip (QA N2): preview memakai kategori CSV dan mencatat perubahan kategori.
      expect(preview.diff[0]).toMatchObject({
        name: 'Item Asing QA Test',
        categoryName: 'Camilan & Dessert',
        status: 'changed',
        willUnarchive: true,
        changes: [
          { field: 'category', from: 'Olahan Tuna', to: 'Camilan & Dessert' },
          { field: 'availability', from: false, to: true },
        ],
      });

      // Item aktif (PRD 2.2.10): kategori lokal tetap dipertahankan & tidak masuk daftar changes.
      expect(preview.diff[1]).toMatchObject({
        name: 'Tuna Matah',
        categoryName: 'Olahan Tuna',
        status: 'changed',
        changes: [{ field: 'price', from: 19000, to: 20000 }],
      });

      mockPrisma.category.findMany.mockResolvedValue([
        { id: 'cat-tuna', name: 'Olahan Tuna', sortOrder: 0 },
        { id: 'cat-camilan', name: 'Camilan & Dessert', sortOrder: 1 },
      ]);
      mockPrisma.posSyncLog.findFirst.mockResolvedValue({
        id: 'log-n2',
        outletId,
        status: SyncStatus.PREVIEW,
        failedCount: 0,
        previewPayload: {
          items: [
            { sku: 'QA-FOREIGN-1', name: 'Item Asing QA Test', categoryName: 'Camilan & Dessert', price: 15000 },
            { sku: 'TN-1', name: 'Tuna Matah', categoryName: 'Kategori Olsera Lain', price: 20000 },
          ],
        },
      });

      const applied = await service.applyProducts(outletId, 'log-n2', userId);
      expect(applied).toEqual({ applied: 2, createdCount: 0, updatedCount: 2, reactivatedCount: 1 });

      // Item terarsip dipindahkan ke categoryId Camilan & Dessert saat diaktifkan kembali.
      expect(mockPrisma.menuItem.update).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: { id: 'item-foreign-archived' },
          data: expect.objectContaining({
            categoryId: 'cat-camilan',
            isArchived: false,
            isAvailable: true,
          }),
        }),
      );

      // Item aktif tidak diubah categoryId-nya.
      const secondUpdateData = mockPrisma.menuItem.update.mock.calls[1]![0].data;
      expect(secondUpdateData).not.toHaveProperty('categoryId');
    });
  });

  describe('previewTransactions & importTransactions', () => {
    it('previewTransactions menghitung duplikat & total tanpa menulis ke DB', async () => {
      mockAdapter.pullTransactions.mockResolvedValue({
        items: [
          {
            externalRef: 'OLS-INV-001',
            occurredAt: new Date('2026-11-08T10:00:00Z'),
            paymentMethod: 'QRIS',
            total: 35000,
            lines: [{ name: 'Tuna', quantity: 1, unitPrice: 35000, discountAmount: 0 }],
          },
          {
            externalRef: 'OLS-INV-002',
            occurredAt: new Date('2026-11-08T10:05:00Z'),
            paymentMethod: 'Cash',
            total: 20000,
            lines: [{ name: 'Es Teh', quantity: 2, unitPrice: 10000, discountAmount: 0 }],
          },
        ],
        errors: [],
      });
      mockPrisma.order.findMany.mockResolvedValue([{ externalRef: 'OLS-INV-001' }]);

      const preview = await service.previewTransactions(outletId, Buffer.from('dummy'), 'trx.csv');
      expect(preview.summary).toEqual({
        totalOrders: 2,
        newOrders: 1,
        duplicateOrders: 1,
        totalLines: 2,
        totalAmount: 55000,
        errorCount: 0,
      });
      expect(mockPrisma.order.create).not.toHaveBeenCalled();
    });

    it('imports new orders from adapter and skips duplicates', async () => {
      const csvBuffer = Buffer.from('dummy');
      mockAdapter.pullTransactions.mockResolvedValue({
        items: [
          {
            externalRef: 'OLS-INV-001',
            occurredAt: new Date('2026-11-08T10:00:00Z'),
            paymentMethod: 'QRIS',
            total: 35000,
            lines: [
              {
                name: 'Tuna Sambal Matah',
                sku: 'TSM01',
                quantity: 1,
                unitPrice: 35000,
                discountAmount: 0,
              },
            ],
          },
          {
            externalRef: 'OLS-INV-002',
            occurredAt: new Date('2026-11-08T10:05:00Z'),
            paymentMethod: 'Cash',
            total: 20000,
            lines: [
              {
                name: 'Es Teh Manis',
                quantity: 2,
                unitPrice: 10000,
                discountAmount: 0,
              },
            ],
          },
        ],
        errors: [],
      });

      mockPrisma.order.findMany.mockResolvedValue([{ externalRef: 'OLS-INV-001' }]);
      mockPrisma.order.findFirst.mockResolvedValue(null);

      const res = await service.importTransactions(outletId, csvBuffer, 'olsera.csv', userId);

      expect(res.importedCount).toBe(1);
      expect(res.skippedCount).toBe(1);
      expect(mockPrisma.order.create).toHaveBeenCalledTimes(1);
      // Item tak dikenal dari riwayat transaksi dibuat terarsip & nonaktif (#137).
      expect(mockPrisma.menuItem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: 'Es Teh Manis',
            isAvailable: false,
            isArchived: true,
          }),
        }),
      );
      expect(mockPublicMenu.invalidate).toHaveBeenCalledWith(outletId);
      expect(mockPrisma.posSyncLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            entity: SyncEntity.TRANSACTION,
            direction: SyncDirection.PULL,
            successCount: 1,
          }),
        }),
      );
    });

    it('item placeholder dari impor riwayat terarsip tidak bisa dipesan pelanggan, tapi riwayat tetap terhubung (#137)', async () => {
      mockAdapter.pullTransactions.mockResolvedValue({
        items: [
          {
            externalRef: 'OLS-HIST-99',
            occurredAt: new Date('2026-10-15T06:00:00Z'),
            paymentMethod: 'Cash',
            total: 18000,
            lines: [
              {
                name: 'Menu Lama Sudah Dihapus',
                sku: 'OLD-HIST-99',
                quantity: 1,
                unitPrice: 18000,
                discountAmount: 0,
              },
            ],
          },
        ],
        errors: [],
      });
      mockPrisma.order.findMany.mockResolvedValue([]);
      mockPrisma.order.findFirst.mockResolvedValue(null);

      await service.importTransactions(outletId, Buffer.from('csv'), 'hist.csv', userId);

      const createdMenuArg = mockPrisma.menuItem.create.mock.calls[0]![0].data;
      expect(createdMenuArg).toMatchObject({
        name: 'Menu Lama Sudah Dihapus',
        isArchived: true,
        isAvailable: false,
      });

      const createdOrderArg = mockPrisma.order.create.mock.calls[0]![0].data;
      expect(createdOrderArg.items.create).toEqual([
        expect.objectContaining({
          menuItemId: 'item-new',
          itemNameSnapshot: 'Menu Lama Sudah Dihapus',
          quantity: 1,
          lineTotal: 18000,
        }),
      ]);

      // Pelanggan mencoba memesan placeholder tersebut langsung via priceOrder → ditolak ITEM_UNAVAILABLE.
      expect(() =>
        priceOrder(
          [{ menuItemId: 'item-new', quantity: 1, fromRecommendation: false }],
          [
            {
              id: 'item-new',
              name: createdMenuArg.name,
              price: createdMenuArg.price,
              stock: null,
              isAvailable: createdMenuArg.isAvailable,
              isArchived: createdMenuArg.isArchived,
            },
          ],
        ),
      ).toThrowError(expect.objectContaining({ code: ErrorCode.ITEM_UNAVAILABLE }));
    });
  });

  describe('exportTransactions', () => {
    it('pushes paid orders to adapter, stamps exportedToPosAt, and logs push', async () => {
      mockPrisma.order.findMany.mockResolvedValue([
        {
          id: 'order-1',
          orderCode: 'MTW-261108-0001',
          paidAt: new Date(),
          createdAt: new Date(),
          paymentMethod: 'QRIS',
          subtotalAmount: 35000,
          discountAmount: 0,
          totalAmount: 35000,
          table: { label: 'Meja 1' },
          items: [
            {
              itemNameSnapshot: 'Tuna Matah',
              quantity: 1,
              unitPrice: 35000,
              discountAmount: 0,
              lineTotal: 35000,
              menuItem: { sku: 'TN-1', olseraProductId: null },
            },
          ],
        },
      ]);

      mockAdapter.pushTransactions.mockResolvedValue({
        kind: 'file',
        fileName: 'export.csv',
        content: Buffer.from('test'),
        count: 1,
      });

      const res = await service.exportTransactions(outletId, '2026-11-01', '2026-11-08', userId);
      expect(res.kind).toBe('file');
      expect(mockPrisma.order.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: ['order-1'] }, outletId },
        }),
      );
      expect(mockPrisma.posSyncLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            direction: SyncDirection.PUSH,
            entity: SyncEntity.TRANSACTION,
            status: SyncStatus.SUCCESS,
          }),
        }),
      );
    });
  });
});
