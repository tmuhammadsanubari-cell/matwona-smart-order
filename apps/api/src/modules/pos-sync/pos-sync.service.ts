import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  ErrorCode,
  type PosSyncChange,
  type PosSyncDiffRow,
  type PosSyncMissingItem,
  type PosSyncPreviewDto,
  type RecommendationSyncResultDto,
  type TransactionCoverageDto,
  type TransactionDuplicateStrategy,
  type TransactionOverlapStatus,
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
  type ExternalTransaction,
  type PaidOrderForPos,
  type PosSyncAdapter,
  type RowError,
} from './adapters/pos-sync.adapter.js';
import { normalizeMenuName, OLSERA_ITEM_NAME_TO_SKU } from './adapters/spreadsheet-parser.js';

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
 * dan importTransactions (#137, #138). Item aktif selalu menang bila nama/SKU sama dengan item terarsip.
 */
function indexMenuItems<T extends MatchableMenuItem>(items: T[]) {
  const byOlsera = new Map<string, T>();
  const bySku = new Map<string, T>();
  const byName = new Map<string, T>();
  const byNormalizedName = new Map<string, T>();
  const ordered = [...items].sort((a, b) => Number(Boolean(b.isArchived)) - Number(Boolean(a.isArchived)));
  for (const item of ordered) {
    byName.set(item.name.trim().toLowerCase(), item);
    byNormalizedName.set(normalizeMenuName(item.name), item);
    if (item.sku) bySku.set(item.sku.trim().toUpperCase(), item);
    if (item.olseraProductId) byOlsera.set(item.olseraProductId, item);
  }
  return { byOlsera, bySku, byName, byNormalizedName };
}

function registerMenuItem<T extends MatchableMenuItem>(
  index: ReturnType<typeof indexMenuItems<T>>,
  item: T,
): void {
  index.byName.set(item.name.trim().toLowerCase(), item);
  index.byNormalizedName.set(normalizeMenuName(item.name), item);
  if (item.sku) index.bySku.set(item.sku.trim().toUpperCase(), item);
  if (item.olseraProductId) index.byOlsera.set(item.olseraProductId, item);
}

function findMatchingMenuItem<T extends MatchableMenuItem>(
  index: ReturnType<typeof indexMenuItems<T>>,
  lookup: { externalId?: string; sku?: string; name: string },
  options?: { useOlseraAliases?: boolean },
): T | undefined {
  const skuKey = lookup.sku?.trim().toUpperCase();
  const normName = normalizeMenuName(lookup.name);
  const direct =
    (lookup.externalId ? index.byOlsera.get(lookup.externalId) : undefined) ??
    (skuKey ? index.bySku.get(skuKey) : undefined) ??
    index.byName.get(lookup.name.trim().toLowerCase()) ??
    index.byNormalizedName.get(normName);

  if (direct && !direct.isArchived) return direct;

  if (options?.useOlseraAliases) {
    const aliasSku = OLSERA_ITEM_NAME_TO_SKU[normName];
    if (aliasSku) {
      const aliased = index.bySku.get(aliasSku.toUpperCase());
      if (aliased && !aliased.isArchived) return aliased;
      if (!direct && aliased) return aliased;
    }
  }

  return direct;
}

function computeWibDateRange(dates: Date[]): { from: string | null; to: string | null } {
  if (dates.length === 0) return { from: null, to: null };
  let minMs = Number.POSITIVE_INFINITY;
  let maxMs = Number.NEGATIVE_INFINITY;
  for (const d of dates) {
    const ms = d.getTime();
    if (Number.isNaN(ms)) continue;
    if (ms < minMs) minMs = ms;
    if (ms > maxMs) maxMs = ms;
  }
  if (!Number.isFinite(minMs) || !Number.isFinite(maxMs)) return { from: null, to: null };
  return { from: wibDate(new Date(minMs)), to: wibDate(new Date(maxMs)) };
}

function chunkArray<T>(items: T[], size = 1000): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

interface TransactionLogPayload {
  dateRange?: { from?: string | null; to?: string | null };
  importedCount?: number;
  updatedCount?: number;
  skippedCount?: number;
  duplicateStrategy?: TransactionDuplicateStrategy;
  fileFormat?: 'xlsx' | 'csv';
}

function readTransactionLogPayload(raw: unknown): TransactionLogPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as TransactionLogPayload;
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
          registerMenuItem(itemIndex, merged);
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
            registerMenuItem(itemIndex, created);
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
      take: 25,
      include: { triggeredBy: { select: { name: true, role: true } } },
    });

    return logs.map((l) => {
      const payload = l.entity === SyncEntity.TRANSACTION ? readTransactionLogPayload(l.previewPayload) : null;
      return {
        id: l.id,
        createdAt: l.createdAt.toISOString(),
        direction: l.direction === SyncDirection.PULL ? 'Tarik' : 'Kirim',
        entity: l.entity === SyncEntity.PRODUCT ? 'Produk' : 'Transaksi',
        status: l.status,
        successCount: l.successCount,
        failedCount: l.failedCount,
        fileName: l.fileName,
        userName: l.triggeredBy?.name ?? 'Sistem',
        ...(payload?.dateRange?.from !== undefined ? { dateFrom: payload.dateRange.from ?? null } : {}),
        ...(payload?.dateRange?.to !== undefined ? { dateTo: payload.dateRange.to ?? null } : {}),
        ...(payload?.updatedCount !== undefined ? { updatedCount: payload.updatedCount } : {}),
        ...(payload?.skippedCount !== undefined ? { skippedCount: payload.skippedCount } : {}),
      };
    });
  }

  private async getExistingOlseraSummary(outletId: string): Promise<{
    earliestDate: string | null;
    latestDate: string | null;
    totalOlseraOrders: number;
    totalOlseraRevenue: number;
  }> {
    if (!this.prisma.order.aggregate) {
      return { earliestDate: null, latestDate: null, totalOlseraOrders: 0, totalOlseraRevenue: 0 };
    }
    const agg = await this.prisma.order.aggregate({
      where: {
        outletId,
        source: OrderSource.OLSERA_IMPORT,
        status: { not: OrderStatus.CANCELLED },
      },
      _count: { id: true },
      _min: { paidAt: true },
      _max: { paidAt: true },
      _sum: { totalAmount: true },
    });
    return {
      totalOlseraOrders: agg._count?.id ?? 0,
      totalOlseraRevenue: agg._sum?.totalAmount ?? 0,
      earliestDate: agg._min?.paidAt ? wibDate(agg._min.paidAt) : null,
      latestDate: agg._max?.paidAt ? wibDate(agg._max.paidAt) : null,
    };
  }

  /** Ringkasan cakupan data transaksi Olsera yang sudah tercatat (akumulatif per bulan + audit unggahan). */
  async getTransactionCoverage(outletId: string): Promise<TransactionCoverageDto> {
    const [olseraOrders, totalDigitalOrders, recentLogs] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          outletId,
          source: OrderSource.OLSERA_IMPORT,
          status: { not: OrderStatus.CANCELLED },
        },
        select: { paidAt: true, createdAt: true, totalAmount: true },
      }),
      this.prisma.order.count
        ? this.prisma.order.count({
            where: {
              outletId,
              source: OrderSource.DIGITAL,
              paymentStatus: PaymentStatus.PAID,
              status: { not: OrderStatus.CANCELLED },
            },
          })
        : Promise.resolve(0),
      this.prisma.posSyncLog.findMany({
        where: {
          outletId,
          direction: SyncDirection.PULL,
          entity: SyncEntity.TRANSACTION,
          status: { in: [SyncStatus.SUCCESS, SyncStatus.PARTIAL] },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: { triggeredBy: { select: { name: true } } },
      }),
    ]);

    let totalOlseraRevenue = 0;
    const dates: Date[] = [];
    const monthMap = new Map<string, { orderCount: number; totalAmount: number }>();

    for (const o of olseraOrders) {
      const when = o.paidAt ?? o.createdAt;
      dates.push(when);
      totalOlseraRevenue += o.totalAmount;
      const month = wibDate(when).slice(0, 7);
      const bucket = monthMap.get(month) ?? { orderCount: 0, totalAmount: 0 };
      bucket.orderCount++;
      bucket.totalAmount += o.totalAmount;
      monthMap.set(month, bucket);
    }

    const { from: earliestDate, to: latestDate } = computeWibDateRange(dates);
    const monthlyBreakdown = Array.from(monthMap.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([month, stats]) => ({ month, ...stats }));

    const recentUploads = recentLogs.map((l) => {
      const payload = readTransactionLogPayload(l.previewPayload);
      return {
        id: l.id,
        fileName: l.fileName,
        createdAt: l.createdAt.toISOString(),
        userName: l.triggeredBy?.name ?? 'Sistem',
        status: l.status,
        importedCount: payload?.importedCount ?? l.successCount,
        updatedCount: payload?.updatedCount ?? 0,
        skippedCount: payload?.skippedCount ?? 0,
        failedCount: l.failedCount,
        dateFrom: payload?.dateRange?.from ?? null,
        dateTo: payload?.dateRange?.to ?? null,
      };
    });

    return {
      totalOlseraOrders: olseraOrders.length,
      totalDigitalOrders,
      totalOlseraRevenue,
      earliestDate,
      latestDate,
      monthlyBreakdown,
      recentUploads,
    };
  }

  private async findExistingOrdersByRef(
    outletId: string,
    refs: string[],
  ): Promise<Map<string, { id?: string; externalRef: string; source?: OrderSource }>> {
    const map = new Map<string, { id?: string; externalRef: string; source?: OrderSource }>();
    const uniqueRefs = Array.from(new Set(refs.filter(Boolean)));
    for (const chunk of chunkArray(uniqueRefs, 1000)) {
      const rows = await this.prisma.order.findMany({
        where: { outletId, externalRef: { in: chunk } },
        select: { id: true, externalRef: true, source: true },
      });
      for (const r of rows) {
        if (r.externalRef) {
          map.set(r.externalRef, { id: r.id, externalRef: r.externalRef, source: r.source });
        }
      }
    }
    return map;
  }

  /** Pratinjau file Excel (.xlsx) / CSV riwayat transaksi tanpa mengubah database (FR-013, S2-09). */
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
    const [existingByRef, existingItems, existingCoverage] = await Promise.all([
      this.findExistingOrdersByRef(outletId, refs),
      this.prisma.menuItem.findMany({
        where: { outletId },
        select: { id: true, name: true, sku: true, olseraProductId: true, isArchived: true },
      }),
      this.getExistingOlseraSummary(outletId),
    ]);

    const itemIndex = indexMenuItems(existingItems);

    let duplicateOrders = 0;
    let totalLines = 0;
    let totalAmount = 0;
    let matchedActiveItems = 0;
    let unmatchedArchivedItems = 0;

    const sampleOrders = pullResult.items.slice(0, 25).map((tx) => {
      const isDuplicate = existingByRef.has(tx.externalRef);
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
      if (existingByRef.has(tx.externalRef)) duplicateOrders++;
      totalLines += tx.lines.length;
      totalAmount += tx.total;
      for (const line of tx.lines) {
        const matched = findMatchingMenuItem(
          itemIndex,
          { externalId: line.externalProductId, sku: line.sku, name: line.name },
          { useOlseraAliases: true },
        );
        if (matched && !matched.isArchived) matchedActiveItems++;
        else unmatchedArchivedItems++;
      }
    }

    const totalOrders = pullResult.items.length;
    const newOrders = totalOrders - duplicateOrders;
    const dateRange = computeWibDateRange(pullResult.items.map((t) => t.occurredAt));
    const rangeLabel =
      dateRange.from && dateRange.to
        ? dateRange.from === dateRange.to
          ? dateRange.from
          : `${dateRange.from} s/d ${dateRange.to}`
        : 'periode tidak diketahui';

    let overlapStatus: TransactionOverlapStatus = 'ALL_NEW';
    let overlapNotice: string | null = null;

    if (totalOrders > 0 && duplicateOrders === totalOrders) {
      overlapStatus = 'ALL_DUPLICATE';
      overlapNotice =
        `Ini adalah data lama: seluruh ${duplicateOrders} transaksi pada file ini (${rangeLabel}) sudah pernah tercatat sebelumnya. ` +
        'Apakah Anda tetap ingin melanjutkan untuk memperbarui rincian data lama tersebut, atau membatalkan?';
    } else if (duplicateOrders > 0 && newOrders > 0) {
      overlapStatus = 'PARTIAL_OVERLAP';
      overlapNotice =
        `Terdeteksi data lama yang tumpang tindih (${rangeLabel}): ${duplicateOrders} transaksi sudah tercatat sebelumnya dan ${newOrders} transaksi adalah data baru. ` +
        'Data sebelumnya tidak akan hilang — Anda bisa menambahkan data baru saja (disarankan agar omzet tidak ganda) atau sekaligus memperbarui data lama.';
    } else if (
      newOrders > 0 &&
      existingCoverage.latestDate &&
      dateRange.to &&
      dateRange.to < existingCoverage.latestDate
    ) {
      overlapStatus = 'OLDER_BACKFILL';
      overlapNotice =
        `File ini berisi data periode lebih lama (${rangeLabel}) dibanding data terbaru yang sudah tercatat (${existingCoverage.earliestDate ?? '-'} s/d ${existingCoverage.latestDate}). ` +
        `Apakah Anda ingin melanjutkan? ${newOrders} transaksi ini akan ditambahkan ke arsip riwayat tanpa menghapus data yang sudah ada.`;
    }

    return {
      fileName: fileName ?? 'olsera_transactions.xlsx',
      ...(pullResult.fileFormat ? { fileFormat: pullResult.fileFormat } : {}),
      dateRange,
      existingCoverage: {
        earliestDate: existingCoverage.earliestDate,
        latestDate: existingCoverage.latestDate,
        totalOlseraOrders: existingCoverage.totalOlseraOrders,
      },
      overlapStatus,
      overlapNotice,
      ...(pullResult.warnings && pullResult.warnings.length > 0 ? { warnings: pullResult.warnings } : {}),
      summary: {
        totalOrders,
        newOrders,
        duplicateOrders,
        totalLines,
        totalAmount,
        errorCount: pullResult.errors.length,
        matchedActiveItems,
        unmatchedArchivedItems,
        skippedVoidRows: pullResult.skippedVoidRows ?? 0,
      },
      sampleOrders,
      errors: pullResult.errors,
    };
  }

  private async buildImportedOrderPayload(
    outletId: string,
    tx: ExternalTransaction,
    itemIndex: ReturnType<
      typeof indexMenuItems<{
        id: string;
        name: string;
        sku: string | null;
        olseraProductId: string | null;
        price: number;
        isArchived: boolean;
      }>
    >,
    defaultCategoryId: string,
  ) {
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
      let menuItem = findMatchingMenuItem(
        itemIndex,
        {
          externalId: line.externalProductId,
          sku: line.sku,
          name: line.name,
        },
        { useOlseraAliases: true },
      );

      if (!menuItem) {
        // Item tak dikenal dari riwayat transaksi dibuat terarsip & nonaktif agar tidak muncul/dipesan pelanggan (#137).
        menuItem = await this.prisma.menuItem.create({
          data: {
            outletId,
            categoryId: defaultCategoryId,
            name: line.name,
            sku: line.sku,
            olseraProductId: line.externalProductId,
            price: line.unitPrice,
            isAvailable: false,
            isArchived: true,
          },
          select: { id: true, name: true, sku: true, olseraProductId: true, price: true, isArchived: true },
        });
        registerMenuItem(itemIndex, menuItem);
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
    return { paymentMethod, subtotalAmount, discountAmount, totalAmount, orderItemsData };
  }

  async importTransactions(
    outletId: string,
    fileBuffer: Buffer,
    fileName?: string,
    userId?: string,
    columnMapping?: Record<string, string>,
    shouldSaveMapping = false,
    duplicateStrategy: TransactionDuplicateStrategy = 'skip',
  ): Promise<{
    importedCount: number;
    updatedCount: number;
    skippedCount: number;
    dateRange: { from: string | null; to: string | null };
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
    const [existingItems, existingOrderByRef] = await Promise.all([
      this.prisma.menuItem.findMany({
        where: { outletId },
        select: { id: true, name: true, sku: true, olseraProductId: true, price: true, isArchived: true },
      }),
      this.findExistingOrdersByRef(outletId, refs),
    ]);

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
    let updatedCount = 0;
    let skippedCount = 0;
    const dailySeqMap = new Map<string, number>();

    for (const tx of pullResult.items) {
      const existingOrder = existingOrderByRef.get(tx.externalRef);
      if (existingOrder) {
        if (
          duplicateStrategy !== 'update' ||
          !existingOrder.id ||
          (existingOrder.source && existingOrder.source !== OrderSource.OLSERA_IMPORT)
        ) {
          skippedCount++;
          continue;
        }

        const built = await this.buildImportedOrderPayload(outletId, tx, itemIndex, defaultCategory.id);
        await this.prisma.$transaction(async (txClient) => {
          await txClient.orderItem.deleteMany({ where: { orderId: existingOrder.id } });
          await txClient.order.update({
            where: { id: existingOrder.id },
            data: {
              paymentMethod: built.paymentMethod,
              subtotalAmount: built.subtotalAmount,
              discountAmount: built.discountAmount,
              totalAmount: built.totalAmount,
              paidAt: tx.occurredAt,
              createdAt: tx.occurredAt,
              items: { create: built.orderItemsData },
            },
          });
        });
        updatedCount++;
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
      const built = await this.buildImportedOrderPayload(outletId, tx, itemIndex, defaultCategory.id);

      const created = await this.prisma.order.create({
        data: {
          outletId,
          orderCode,
          externalRef: tx.externalRef,
          source: OrderSource.OLSERA_IMPORT,
          customerName: 'Pelanggan Olsera',
          status: OrderStatus.COMPLETED,
          paymentStatus: PaymentStatus.PAID,
          paymentMethod: built.paymentMethod,
          subtotalAmount: built.subtotalAmount,
          discountAmount: built.discountAmount,
          totalAmount: built.totalAmount,
          paidAt: tx.occurredAt,
          createdAt: tx.occurredAt,
          items: { create: built.orderItemsData },
        },
      });

      existingOrderByRef.set(tx.externalRef, {
        id: created?.id,
        externalRef: tx.externalRef,
        source: OrderSource.OLSERA_IMPORT,
      });
      importedCount++;
    }

    const dateRange = computeWibDateRange(pullResult.items.map((t) => t.occurredAt));
    const logPayload: TransactionLogPayload = {
      dateRange,
      importedCount,
      updatedCount,
      skippedCount,
      duplicateStrategy,
      ...(pullResult.fileFormat ? { fileFormat: pullResult.fileFormat } : {}),
    };

    await this.prisma.posSyncLog.create({
      data: {
        outletId,
        adapter: this.adapter.name,
        direction: SyncDirection.PULL,
        entity: SyncEntity.TRANSACTION,
        status: pullResult.errors.length > 0 ? SyncStatus.PARTIAL : SyncStatus.SUCCESS,
        successCount: importedCount + updatedCount,
        failedCount: pullResult.errors.length,
        fileName: fileName ?? 'olsera_transactions.xlsx',
        triggeredByUserId: userId,
        errors: pullResult.errors.length > 0 ? JSON.parse(JSON.stringify(pullResult.errors)) : undefined,
        previewPayload: JSON.parse(JSON.stringify(logPayload)),
      },
    });

    let aiSync: RecommendationSyncResultDto | undefined;
    if (importedCount > 0 || updatedCount > 0) {
      await this.publicMenu.invalidate(outletId);
      if (this.recommendations) {
        aiSync = await this.recommendations.syncData(outletId).catch(() => undefined);
      }
    }

    return {
      importedCount,
      updatedCount,
      skippedCount,
      dateRange,
      errors: pullResult.errors,
      ...(aiSync ? { aiSync } : {}),
    };
  }
}
