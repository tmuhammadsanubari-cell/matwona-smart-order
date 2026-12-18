import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  ErrorCode,
  type PosSyncChange,
  type PosSyncDiffRow,
  type PosSyncMissingItem,
  type PosSyncPreviewDto,
  type RecommendationSyncResultDto,
  type TransactionPreviewDto,
} from 'shared';
import {
  MappingEntity,
  OrderSource,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  SyncDirection,
  SyncEntity,
  SyncStatus,
} from '../../generated/prisma/client.js';
import { AppException } from '../../common/app.exception.js';
import { wibDate, wibDayRange } from '../../common/wib.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PublicMenuService } from '../menu/public-menu.service.js';
import { RecommendationsService } from '../recommendations/recommendations.service.js';
import {
  buildProductTemplateCsv,
  buildTransactionTemplateCsv,
  DEFAULT_PRODUCT_MAPPING,
  DEFAULT_TRANSACTION_MAPPING,
} from './adapters/olsera-csv.adapter.js';
import {
  POS_SYNC_ADAPTER,
  type ExternalProduct,
  type PaidOrderForPos,
  type PosSyncAdapter,
  type RowError,
} from './adapters/pos-sync.adapter.js';

export type DiffProduct = PosSyncDiffRow;
export type PreviewResult = PosSyncPreviewDto;

type MatchableMenuItem = {
  id: string;
  name: string;
  sku?: string | null;
  olseraProductId?: string | null;
  isArchived?: boolean;
};

/**
 * Bangun indeks pencocokan item menu yang seragam untuk previewProducts, applyProducts,
 * dan importTransactions (#137, #138). Item aktif selalu menang bila nama sama dengan item terarsip.
 */
function indexMenuItems<T extends MatchableMenuItem>(items: T[]) {
  const byOlsera = new Map<string, T>();
  const bySku = new Map<string, T>();
  const byName = new Map<string, T>();
  const ordered = [...items].sort((a, b) => Number(Boolean(b.isArchived)) - Number(Boolean(a.isArchived)));
  for (const item of ordered) {
    byName.set(item.name.trim().toLowerCase(), item);
    if (item.sku) bySku.set(item.sku, item);
    if (item.olseraProductId) byOlsera.set(item.olseraProductId, item);
  }
  return { byOlsera, bySku, byName };
}

function findMatchingMenuItem<T extends MatchableMenuItem>(
  index: { byOlsera: Map<string, T>; bySku: Map<string, T>; byName: Map<string, T> },
  lookup: { externalId?: string; sku?: string; name: string },
): T | undefined {
  return (
    (lookup.externalId ? index.byOlsera.get(lookup.externalId) : undefined) ??
    (lookup.sku ? index.bySku.get(lookup.sku) : undefined) ??
    index.byName.get(lookup.name.trim().toLowerCase())
  );
}

/** Hitung field yang benar-benar berubah bila `next` diterapkan; field `undefined` tidak ditimpa. */
function diffProduct(
  current: {
    name: string;
    price: number;
    stock: number | null;
    isAvailable: boolean;
    isArchived?: boolean;
    category?: { name: string } | null;
    variantGroup?: string | null;
    variantLabel?: string | null;
    spiceLevel?: string | null;
  },
  next: ExternalProduct,
): PosSyncChange[] {
  const changes: PosSyncChange[] = [];
  if (current.name !== next.name) changes.push({ field: 'name', from: current.name, to: next.name });
  // Item aktif mempertahankan kategori lokal (PRD 2.2.10), sedangkan item terarsip (mis. placeholder riwayat transaksi)
  // mengikuti kategori dari CSV saat diaktifkan kembali agar tidak terjebak di kategori default pertama (QA N2).
  const nextCategory = next.categoryName?.trim();
  if (current.isArchived && nextCategory) {
    const currentCategory = current.category?.name?.trim() || 'Umum';
    if (currentCategory.toLowerCase() !== nextCategory.toLowerCase()) {
      changes.push({ field: 'category', from: currentCategory, to: nextCategory });
    }
  }
  if (current.price !== next.price) changes.push({ field: 'price', from: current.price, to: next.price });
  if (next.stock !== undefined && next.stock !== current.stock) {
    changes.push({ field: 'stock', from: current.stock, to: next.stock });
  }
  const nextAvailable = next.isActive !== undefined ? next.isActive : current.isArchived ? true : undefined;
  if (nextAvailable !== undefined && nextAvailable !== current.isAvailable) {
    changes.push({ field: 'availability', from: current.isAvailable, to: nextAvailable });
  }
  if (next.variantGroup !== undefined && (current.variantGroup ?? null) !== next.variantGroup) {
    changes.push({ field: 'variantGroup', from: current.variantGroup ?? null, to: next.variantGroup });
  }
  if (next.variantLabel !== undefined && (current.variantLabel ?? null) !== next.variantLabel) {
    changes.push({ field: 'variantLabel', from: current.variantLabel ?? null, to: next.variantLabel });
  }
  if (next.spiceLevel !== undefined && (current.spiceLevel ?? null) !== next.spiceLevel) {
    changes.push({ field: 'spiceLevel', from: current.spiceLevel ?? null, to: next.spiceLevel });
  }
  return changes;
}

@Injectable()
export class PosSyncService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(POS_SYNC_ADAPTER) private readonly adapter: PosSyncAdapter,
    @Inject(PublicMenuService) private readonly publicMenu: PublicMenuService,
    @Optional() @Inject(RecommendationsService) private readonly recommendations?: RecommendationsService,
  ) {}

  async getMapping(outletId: string, entity: MappingEntity = MappingEntity.PRODUCT): Promise<Record<string, string>> {
    const record = await this.prisma.posColumnMapping.findUnique({
      where: { outletId_entity: { outletId, entity } },
    });
    if (record && typeof record.mapping === 'object' && record.mapping !== null) {
      return record.mapping as Record<string, string>;
    }
    return entity === MappingEntity.HISTORY_IMPORT ? DEFAULT_TRANSACTION_MAPPING : DEFAULT_PRODUCT_MAPPING;
  }

  async saveMapping(
    outletId: string,
    entity: MappingEntity,
    mapping: Record<string, string>,
  ): Promise<Record<string, string>> {
    const record = await this.prisma.posColumnMapping.upsert({
      where: { outletId_entity: { outletId, entity } },
      create: { outletId, entity, mapping },
      update: { mapping },
    });
    return record.mapping as Record<string, string>;
  }

  getTemplate(entity: 'product' | 'transaction'): { fileName: string; content: Buffer } {
    if (entity === 'transaction') {
      return {
        fileName: 'template_transaksi_olsera.csv',
        content: buildTransactionTemplateCsv(),
      };
    }
    return {
      fileName: 'template_produk_olsera.csv',
      content: buildProductTemplateCsv(),
    };
  }

  async previewProducts(
    outletId: string,
    fileBuffer: Buffer,
    fileName?: string,
    columnMapping?: Record<string, string>,
    userId?: string,
    shouldSaveMapping = false,
  ): Promise<PreviewResult> {
    let effectiveMapping = columnMapping;
    if (effectiveMapping && shouldSaveMapping) {
      await this.saveMapping(outletId, MappingEntity.PRODUCT, effectiveMapping);
    } else if (!effectiveMapping) {
      effectiveMapping = await this.getMapping(outletId, MappingEntity.PRODUCT);
    }

    const pullResult = await this.adapter.pullProducts({
      file: fileBuffer,
      columnMapping: effectiveMapping,
    });

    // Ambil seluruh item (aktif & terarsip) agar aturan pencocokan sama persis dengan applyProducts (#138).
    const existingItems = await this.prisma.menuItem.findMany({
      where: { outletId },
      include: { category: true },
    });

    const itemIndex = indexMenuItems(existingItems);
    const matchedIds = new Set<string>();

    const diff: PosSyncDiffRow[] = [];
    let newCount = 0;
    let changedCount = 0;
    let unchangedCount = 0;
    let reactivatedCount = 0;
    const reactivatedNames: string[] = [];

    for (const item of pullResult.items) {
      const match = findMatchingMenuItem(itemIndex, item);

      if (!match) {
        newCount++;
        diff.push({
          name: item.name,
          categoryName: item.categoryName,
          sku: item.sku,
          ...(item.variantGroup !== undefined ? { variantGroup: item.variantGroup } : {}),
          ...(item.variantLabel !== undefined ? { variantLabel: item.variantLabel } : {}),
          ...(item.spiceLevel !== undefined ? { spiceLevel: item.spiceLevel } : {}),
          status: 'new',
          newPrice: item.price,
        });
      } else {
        matchedIds.add(match.id);
        const willUnarchive = Boolean(match.isArchived);
        const changes = diffProduct(match, item);
        const isChanged = willUnarchive || changes.length > 0;
        if (isChanged) changedCount++;
        else unchangedCount++;
        if (willUnarchive) {
          reactivatedCount++;
          reactivatedNames.push(item.name);
        }
        const csvCategory = item.categoryName?.trim();
        diff.push({
          name: item.name,
          // Item aktif tetap mengikuti kategori buku menu Smart Order (PRD 2.2.10); item terarsip mengikuti kategori CSV (QA N2).
          categoryName: willUnarchive && csvCategory ? csvCategory : (match.category?.name ?? item.categoryName),
          sku: item.sku ?? match.sku ?? undefined,
          ...(item.variantGroup !== undefined ? { variantGroup: item.variantGroup } : {}),
          ...(item.variantLabel !== undefined ? { variantLabel: item.variantLabel } : {}),
          ...(item.spiceLevel !== undefined ? { spiceLevel: item.spiceLevel } : {}),
          status: isChanged ? 'changed' : 'unchanged',
          ...(willUnarchive ? { willUnarchive: true } : {}),
          oldPrice: match.price,
          newPrice: item.price,
          ...(changes.length > 0 ? { changes } : {}),
        });
      }
    }

    // PRD 2.2.10: item aktif di Smart Order yang tidak ada di file tidak dihapus, ditandai untuk ditinjau.
    const missingItems: PosSyncMissingItem[] = existingItems
      .filter((i) => !i.isArchived && !matchedIds.has(i.id))
      .map((i) => ({
        id: i.id,
        name: i.name,
        sku: i.sku ?? null,
        categoryName: i.category?.name ?? 'Umum',
      }));

    const warnings = [...(pullResult.warnings ?? [])];
    if (reactivatedCount > 0) {
      const sample = reactivatedNames.slice(0, 5).join(', ');
      const extra = reactivatedNames.length > 5 ? `, dan ${reactivatedNames.length - 5} lainnya` : '';
      warnings.push(
        `${reactivatedCount} produk cocok dengan menu terarsip dan akan diaktifkan kembali saat diterapkan: ${sample}${extra}.`,
      );
    }

    const summary = {
      newCount,
      changedCount,
      unchangedCount,
      reactivatedCount,
      missingCount: missingItems.length,
      errorCount: pullResult.errors.length,
    };

    const log = await this.prisma.posSyncLog.create({
      data: {
        outletId,
        adapter: this.adapter.name,
        direction: SyncDirection.PULL,
        entity: SyncEntity.PRODUCT,
        status: SyncStatus.PREVIEW,
        successCount: pullResult.items.length,
        failedCount: pullResult.errors.length,
        fileName: fileName ?? 'olsera_products.csv',
        triggeredByUserId: userId,
        errors: pullResult.errors.length > 0 ? JSON.parse(JSON.stringify(pullResult.errors)) : undefined,
        previewPayload: JSON.parse(
          JSON.stringify({
            items: pullResult.items,
            summary,
          }),
        ),
      },
    });

    return {
      logId: log.id,
      fileName: fileName ?? 'olsera_products.csv',
      summary,
      diff,
      missingItems,
      errors: pullResult.errors,
      warnings,
    };
  }

  async applyProducts(outletId: string, logId: string, userId: string) {
    const log = await this.prisma.posSyncLog.findFirst({
      where: { id: logId, outletId },
    });

    if (!log) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Log sinkronisasi tidak ditemukan');
    }
    if (log.status !== SyncStatus.PREVIEW) {
      throw new AppException(ErrorCode.SYNC_FILE_INVALID, 'Data sinkronisasi ini sudah diterapkan atau kedaluwarsa');
    }

    const payload = log.previewPayload as { items?: ExternalProduct[] } | null;
    const items = payload?.items ?? [];

    let createdCount = 0;
    let updatedCount = 0;
    let reactivatedCount = 0;

    await this.prisma.$transaction(async (tx) => {
      // Preload kategori & menu sekali saja (hindari N+1 findFirst; target PRD: 500 baris ≤ 10 detik).
      const [existingCategories, existingItems] = await Promise.all([
        tx.category.findMany({ where: { outletId } }),
        tx.menuItem.findMany({ where: { outletId } }),
      ]);

      const catMap = new Map(existingCategories.map((c) => [c.name.trim().toLowerCase(), c]));
      const itemIndex = indexMenuItems(existingItems);

      let sortOrderCounter = existingCategories.length;
      const ensureCategory = async (name: string) => {
        const key = name.toLowerCase();
        let cat = catMap.get(key);
        if (!cat) {
          cat = await tx.category.create({
            data: { outletId, name, sortOrder: sortOrderCounter++ },
          });
          catMap.set(key, cat);
        }
        return cat;
      };

      const syncedAt = new Date();
      for (const item of items) {
        const lowerName = item.name.trim().toLowerCase();
        const existingItem = findMatchingMenuItem(itemIndex, item);

        if (existingItem) {
          const willUnarchive = Boolean(existingItem.isArchived);
          const nextAvailable =
            item.isActive !== undefined ? item.isActive : willUnarchive ? true : existingItem.isAvailable;
          const csvCategory = item.categoryName?.trim();
          // Item aktif mempertahankan categoryId lokal (PRD 2.2.10); item terarsip mengikuti kategori CSV saat diaktifkan kembali (QA N2).
          const reactivatedCategory = willUnarchive && csvCategory ? await ensureCategory(csvCategory) : null;
          const updated = await tx.menuItem.update({
            where: { id: existingItem.id },
            data: {
              name: item.name,
              ...(reactivatedCategory ? { categoryId: reactivatedCategory.id } : {}),
              price: item.price,
              stock: item.stock !== undefined ? item.stock : existingItem.stock,
              isAvailable: nextAvailable,
              isArchived: false,
              olseraProductId: item.externalId || existingItem.olseraProductId,
              sku: item.sku || existingItem.sku,
              ...(item.variantGroup !== undefined ? { variantGroup: item.variantGroup } : {}),
              ...(item.variantLabel !== undefined ? { variantLabel: item.variantLabel } : {}),
              ...(item.spiceLevel !== undefined ? { spiceLevel: item.spiceLevel } : {}),
              lastSyncedAt: syncedAt,
            },
          });
          const merged = { ...(updated ?? existingItem), isArchived: false };
          itemIndex.byName.set(lowerName, merged);
          if (merged.sku) itemIndex.bySku.set(merged.sku, merged);
          if (merged.olseraProductId) itemIndex.byOlsera.set(merged.olseraProductId, merged);
          if (willUnarchive) reactivatedCount++;
          updatedCount++;
        } else {
          const cat = await ensureCategory(item.categoryName?.trim() || 'Umum');
          const created = await tx.menuItem.create({
            data: {
              outletId,
              categoryId: cat.id,
              name: item.name,
              price: item.price,
              sku: item.sku || undefined,
              olseraProductId: item.externalId || undefined,
              stock: item.stock ?? null,
              isAvailable: item.isActive ?? true,
              ...(item.variantGroup !== undefined ? { variantGroup: item.variantGroup } : {}),
              ...(item.variantLabel !== undefined ? { variantLabel: item.variantLabel } : {}),
              ...(item.spiceLevel !== undefined ? { spiceLevel: item.spiceLevel } : {}),
              lastSyncedAt: syncedAt,
            },
          });
          if (created) {
            itemIndex.byName.set(lowerName, created);
            if (created.sku) itemIndex.bySku.set(created.sku, created);
            if (created.olseraProductId) itemIndex.byOlsera.set(created.olseraProductId, created);
          }
          createdCount++;
        }
      }

      await tx.posSyncLog.update({
        where: { id: log.id },
        data: {
          status: log.failedCount > 0 ? SyncStatus.PARTIAL : SyncStatus.SUCCESS,
          triggeredByUserId: userId,
        },
      });
    });

    await this.publicMenu.invalidate(outletId);
    return { applied: items.length, createdCount, updatedCount, reactivatedCount };
  }

  async exportTransactions(outletId: string, fromDate?: string, toDate?: string, userId?: string) {
    const today = wibDate(new Date());
    const defaultFrom = wibDate(new Date(Date.now() - 29 * 24 * 3600 * 1000));
    const isIsoDate = (v?: string) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));

    const paidAtFilter =
      (!fromDate || isIsoDate(fromDate)) && (!toDate || isIsoDate(toDate))
        ? wibDayRange(fromDate ?? toDate ?? defaultFrom, toDate ?? today)
        : {
            gte: fromDate ? new Date(fromDate) : new Date(Date.now() - 30 * 24 * 3600 * 1000),
            lte: toDate ? new Date(toDate) : new Date(),
          };

    const orders = await this.prisma.order.findMany({
      where: {
        outletId,
        source: OrderSource.DIGITAL,
        paymentStatus: PaymentStatus.PAID,
        status: { not: OrderStatus.CANCELLED },
        paidAt: paidAtFilter,
      },
      include: {
        table: true,
        items: { include: { menuItem: true } },
      },
      orderBy: { paidAt: 'asc' },
    });

    const ordersForPos: PaidOrderForPos[] = orders.map((o) => ({
      orderCode: o.orderCode,
      paidAt: o.paidAt ?? o.createdAt,
      tableLabel: o.table?.label ?? null,
      paymentMethod: o.paymentMethod,
      subtotalAmount: o.subtotalAmount,
      discountAmount: o.discountAmount,
      totalAmount: o.totalAmount,
      lines: o.items.map((i) => ({
        sku: i.menuItem?.sku ?? null,
        olseraProductId: i.menuItem?.olseraProductId ?? null,
        name: i.itemNameSnapshot,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        discountAmount: i.discountAmount,
        lineTotal: i.lineTotal,
      })),
    }));

    const result = await this.adapter.pushTransactions(ordersForPos);

    if (result.kind === 'file') {
      const exportedIds = orders.map((o) => o.id).filter(Boolean);
      if (exportedIds.length > 0 && this.prisma.order.updateMany) {
        await this.prisma.order.updateMany({
          where: { id: { in: exportedIds }, outletId },
          data: { exportedToPosAt: new Date() },
        });
      }
      await this.prisma.posSyncLog.create({
        data: {
          outletId,
          adapter: this.adapter.name,
          direction: SyncDirection.PUSH,
          entity: SyncEntity.TRANSACTION,
          status: SyncStatus.SUCCESS,
          successCount: orders.length,
          fileName: result.fileName,
          triggeredByUserId: userId,
        },
      });
    }

    return result;
  }

  async getLogs(outletId: string) {
    const logs = await this.prisma.posSyncLog.findMany({
      where: { outletId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: { triggeredBy: { select: { name: true, role: true } } },
    });

    return logs.map((l) => ({
      id: l.id,
      createdAt: l.createdAt.toISOString(),
      direction: l.direction === SyncDirection.PULL ? 'Tarik' : 'Kirim',
      entity: l.entity === SyncEntity.PRODUCT ? 'Produk' : 'Transaksi',
      status: l.status,
      successCount: l.successCount,
      failedCount: l.failedCount,
      fileName: l.fileName,
      userName: l.triggeredBy?.name ?? 'Sistem',
    }));
  }

  /** Pratinjau file CSV riwayat transaksi tanpa mengubah database (FR-013, S2-09). */
  async previewTransactions(
    outletId: string,
    fileBuffer: Buffer,
    fileName?: string,
    columnMapping?: Record<string, string>,
  ): Promise<TransactionPreviewDto> {
    const effectiveMapping = columnMapping ?? (await this.getMapping(outletId, MappingEntity.HISTORY_IMPORT));
    const pullResult = await this.adapter.pullTransactions({
      file: fileBuffer,
      columnMapping: effectiveMapping,
    });

    const refs = pullResult.items.map((t) => t.externalRef);
    const existingRows =
      refs.length > 0
        ? await this.prisma.order.findMany({
            where: { outletId, externalRef: { in: refs } },
            select: { externalRef: true },
          })
        : [];
    const existingRefs = new Set(existingRows.map((r) => r.externalRef).filter(Boolean));

    let duplicateOrders = 0;
    let totalLines = 0;
    let totalAmount = 0;
    const sampleOrders = pullResult.items.slice(0, 25).map((tx) => {
      const isDuplicate = existingRefs.has(tx.externalRef);
      return {
        externalRef: tx.externalRef,
        occurredAt: tx.occurredAt.toISOString(),
        paymentMethod: (tx.paymentMethod ?? '').toLowerCase().includes('qris') ? 'QRIS' : 'CASHIER',
        itemCount: tx.lines.length,
        total: tx.total,
        isDuplicate,
      };
    });

    for (const tx of pullResult.items) {
      if (existingRefs.has(tx.externalRef)) duplicateOrders++;
      totalLines += tx.lines.length;
      totalAmount += tx.total;
    }

    return {
      fileName: fileName ?? 'olsera_transactions.csv',
      summary: {
        totalOrders: pullResult.items.length,
        newOrders: pullResult.items.length - duplicateOrders,
        duplicateOrders,
        totalLines,
        totalAmount,
        errorCount: pullResult.errors.length,
      },
      sampleOrders,
      errors: pullResult.errors,
    };
  }

  async importTransactions(
    outletId: string,
    fileBuffer: Buffer,
    fileName?: string,
    userId?: string,
    columnMapping?: Record<string, string>,
    shouldSaveMapping = false,
  ): Promise<{
    importedCount: number;
    skippedCount: number;
    errors: RowError[];
    aiSync?: RecommendationSyncResultDto;
  }> {
    let effectiveMapping = columnMapping;
    if (effectiveMapping && shouldSaveMapping) {
      await this.saveMapping(outletId, MappingEntity.HISTORY_IMPORT, effectiveMapping);
    } else if (!effectiveMapping) {
      effectiveMapping = await this.getMapping(outletId, MappingEntity.HISTORY_IMPORT);
    }

    const pullResult = await this.adapter.pullTransactions({
      file: fileBuffer,
      columnMapping: effectiveMapping,
    });
    if (pullResult.items.length === 0 && pullResult.errors.length > 0) {
      throw new AppException(
        ErrorCode.SYNC_FILE_INVALID,
        pullResult.errors[0]?.reason ?? 'Format file transaksi tidak valid',
      );
    }

    const refs = pullResult.items.map((t) => t.externalRef);
    const [existingItems, existingOrderRows] = await Promise.all([
      this.prisma.menuItem.findMany({
        where: { outletId },
        select: { id: true, name: true, sku: true, olseraProductId: true, price: true, isArchived: true },
      }),
      refs.length > 0
        ? this.prisma.order.findMany({
            where: { outletId, externalRef: { in: refs } },
            select: { externalRef: true },
          })
        : Promise.resolve([]),
    ]);

    const existingRefs = new Set(existingOrderRows.map((o) => o.externalRef).filter(Boolean));
    const itemIndex = indexMenuItems(existingItems);

    let defaultCategory = await this.prisma.category.findFirst({
      where: { outletId },
      orderBy: { sortOrder: 'asc' },
    });
    if (!defaultCategory) {
      defaultCategory = await this.prisma.category.create({
        data: { outletId, name: 'Umum', sortOrder: 0 },
      });
    }

    let importedCount = 0;
    let skippedCount = 0;
    const dailySeqMap = new Map<string, number>();

    for (const tx of pullResult.items) {
      if (existingRefs.has(tx.externalRef)) {
        skippedCount++;
        continue;
      }

      const ymd = wibDate(tx.occurredAt).slice(2).replace(/-/g, '');
      const prefix = `OLS-${ymd}-`;

      let currentSeq = dailySeqMap.get(prefix);
      if (currentSeq === undefined) {
        const lastDaily = await this.prisma.order.findFirst({
          where: { orderCode: { startsWith: prefix } },
          orderBy: { orderCode: 'desc' },
          select: { orderCode: true },
        });
        currentSeq = lastDaily ? Number(lastDaily.orderCode.slice(prefix.length)) || 0 : 0;
      }
      currentSeq++;
      dailySeqMap.set(prefix, currentSeq);

      const orderCode = `${prefix}${String(currentSeq).padStart(4, '0')}`;
      const pmLower = (tx.paymentMethod ?? '').toLowerCase();
      const paymentMethod = pmLower.includes('qris') ? PaymentMethod.QRIS : PaymentMethod.CASHIER;

      const orderItemsData: Array<{
        menuItemId: string;
        itemNameSnapshot: string;
        quantity: number;
        unitPrice: number;
        discountAmount: number;
        lineTotal: number;
      }> = [];

      let subtotalAmount = 0;
      let discountAmount = 0;

      for (const line of tx.lines) {
        let menuItem = findMatchingMenuItem(itemIndex, {
          externalId: line.externalProductId,
          sku: line.sku,
          name: line.name,
        });

        if (!menuItem) {
          // Item tak dikenal dari riwayat transaksi dibuat terarsip & nonaktif agar tidak muncul/dipesan pelanggan (#137).
          menuItem = await this.prisma.menuItem.create({
            data: {
              outletId,
              categoryId: defaultCategory.id,
              name: line.name,
              sku: line.sku,
              olseraProductId: line.externalProductId,
              price: line.unitPrice,
              isAvailable: false,
              isArchived: true,
            },
            select: { id: true, name: true, sku: true, olseraProductId: true, price: true, isArchived: true },
          });
          itemIndex.byName.set(menuItem.name.trim().toLowerCase(), menuItem);
          if (menuItem.sku) itemIndex.bySku.set(menuItem.sku, menuItem);
          if (menuItem.olseraProductId) itemIndex.byOlsera.set(menuItem.olseraProductId, menuItem);
        }

        const lineTotal = line.unitPrice * line.quantity - line.discountAmount;
        subtotalAmount += line.unitPrice * line.quantity;
        discountAmount += line.discountAmount;

        orderItemsData.push({
          menuItemId: menuItem.id,
          itemNameSnapshot: line.name,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          discountAmount: line.discountAmount,
          lineTotal: Math.max(0, lineTotal),
        });
      }

      const totalAmount = tx.total > 0 ? tx.total : Math.max(0, subtotalAmount - discountAmount);

      await this.prisma.order.create({
        data: {
          outletId,
          orderCode,
          externalRef: tx.externalRef,
          source: OrderSource.OLSERA_IMPORT,
          customerName: 'Pelanggan Olsera',
          status: OrderStatus.COMPLETED,
          paymentStatus: PaymentStatus.PAID,
          paymentMethod,
          subtotalAmount,
          discountAmount,
          totalAmount,
          paidAt: tx.occurredAt,
          createdAt: tx.occurredAt,
          items: { create: orderItemsData },
        },
      });

      existingRefs.add(tx.externalRef);
      importedCount++;
    }

    await this.prisma.posSyncLog.create({
      data: {
        outletId,
        adapter: this.adapter.name,
        direction: SyncDirection.PULL,
        entity: SyncEntity.TRANSACTION,
        status: pullResult.errors.length > 0 ? SyncStatus.PARTIAL : SyncStatus.SUCCESS,
        successCount: importedCount,
        failedCount: pullResult.errors.length,
        fileName: fileName ?? 'olsera_transactions.csv',
        triggeredByUserId: userId,
        errors: pullResult.errors.length > 0 ? JSON.parse(JSON.stringify(pullResult.errors)) : undefined,
      },
    });

    let aiSync: RecommendationSyncResultDto | undefined;
    if (importedCount > 0) {
      await this.publicMenu.invalidate(outletId);
      if (this.recommendations) {
        aiSync = await this.recommendations.syncData(outletId).catch(() => undefined);
      }
    }

    return {
      importedCount,
      skippedCount,
      errors: pullResult.errors,
      ...(aiSync ? { aiSync } : {}),
    };
  }
}
