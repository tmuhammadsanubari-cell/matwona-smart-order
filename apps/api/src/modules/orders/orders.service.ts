import { Inject, Injectable, Optional } from '@nestjs/common';
import { ErrorCode } from 'shared';
import type { CreateOrderInput, OrderPricePreviewDto, OrderPreviewInput, PublicOrderDto } from 'shared';
import { AppException } from '../../common/app.exception.js';
import { wibDateOnly } from '../../common/wib.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RateLimitService } from '../../redis/rate-limit.service.js';
import { PublicMenuService } from '../menu/public-menu.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { TablesService } from '../tables/tables.service.js';
import { nextOrderCode, ORDER_CODE_PATTERN, orderCodePrefix } from './order-code.js';
import { orderInclude, toPublicOrderDto, toStaffOrderDto, type OrderWithItems } from './order.mapper.js';
import { priceOrder, type PricedOrder } from './order-pricing.js';

/** NFR-009: maks. 5 pesanan / 10 menit per token meja dan per IP (bisa diubah lewat env). */
export const orderRateLimit = () => ({
  max: Number(process.env.ORDER_RATE_LIMIT_MAX ?? 5),
  windowSeconds: Number(process.env.ORDER_RATE_LIMIT_WINDOW_SEC ?? 600),
});

export const orderRateLimitKeys = (tableId: string, ip: string) => [
  `rl:order:table:${tableId}`,
  `rl:order:ip:${ip}`,
];

export interface CreateOrderContext {
  tableToken: string;
  idempotencyKey: string;
  ip: string;
}

const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002';

/** Pesanan tamu dari QR meja (FR-004, FR-006). Transisi status ada di order-status.machine.ts. */
@Injectable()
export class OrdersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TablesService) private readonly tables: TablesService,
    @Inject(PublicMenuService) private readonly menu: PublicMenuService,
    @Inject(RateLimitService) private readonly rateLimit: RateLimitService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Optional() @Inject(NotificationsService) private readonly notifications?: NotificationsService,
  ) {}

  async create(input: CreateOrderInput, ctx: CreateOrderContext): Promise<PublicOrderDto> {
    const { table, outlet } = await this.tables.resolveToken(ctx.tableToken);

    const outletMeta = await this.prisma.outlet.findUnique({
      where: { id: outlet.id },
      select: {
        name: true,
        qrisEnabled: true,
        serviceMode: true,
        telegramBotToken: true,
        telegramChatId: true,
        whatsappWebhookUrl: true,
      },
    });

    if (input.paymentMethod === 'QRIS' && outletMeta?.qrisEnabled === false) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Pembayaran QRIS saat ini dinonaktifkan untuk outlet ini. Silakan bayar di kasir.',
      );
    }

    // Double-tap / retry: kembalikan pesanan awal tanpa menghitung rate limit lagi.
    const existing = await this.findByIdempotencyKey(ctx.idempotencyKey);
    if (existing) throw this.duplicate(existing, table.id);

    await this.enforceRateLimit(table.id, ctx.ip);

    let created: {
      order: OrderWithItems;
      stockChanged: boolean;
      lowStockItems: Array<{ name: string; stock: number | null }>;
    };
    try {
      created = await this.prisma.$transaction((tx) =>
        this.insertOrder(tx, input, { outletId: outlet.id, tableId: table.id, idempotencyKey: ctx.idempotencyKey }),
      );
    } catch (e) {
      // Request paralel dengan Idempotency-Key sama: yang kalah ditolak constraint unik.
      if (isUniqueViolation(e)) {
        const winner = await this.findByIdempotencyKey(ctx.idempotencyKey);
        if (winner) throw this.duplicate(winner, table.id);
      }
      throw e;
    }

    if (created.stockChanged) await this.menu.invalidate(outlet.id);
    this.realtime.orderCreated(outlet.id, toStaffOrderDto(created.order));

    if (this.notifications && outletMeta) {
      void this.notifications.sendOrderAlert(outletMeta, created.order);
      if (created.lowStockItems.length > 0) {
        void this.notifications.sendLowStockAlert(outletMeta, created.lowStockItems);
      }
    }

    return toPublicOrderDto(created.order);
  }

  /**
   * Pratinjau harga & diskon promo keranjang tanpa membuat pesanan/mengurangi stok (FR-004, FR-020).
   */
  async preview(
    input: OrderPreviewInput,
    tableToken: string,
    ip?: string,
    now = new Date(),
  ): Promise<OrderPricePreviewDto> {
    const { table, outlet } = await this.tables.resolveToken(tableToken);
    if (ip) {
      const allowed = await Promise.all([
        this.rateLimit.hit(`rl:preview:table:${table.id}`, 60, 60),
        this.rateLimit.hit(`rl:preview:ip:${ip}`, 60, 60),
      ]);
      if (allowed.includes(false)) {
        throw new AppException(ErrorCode.RATE_LIMITED, 'Terlalu banyak permintaan pratinjau harga. Coba lagi sebentar.');
      }
    }
    const ids = [...new Set(input.items.map((i) => i.menuItemId))];
    const todayWib = wibDateOnly(now);

    const [menuItems, dbPromos] = await Promise.all([
      this.prisma.menuItem.findMany({ where: { id: { in: ids }, outletId: outlet.id } }),
      this.prisma.promo.findMany({
        where: {
          outletId: outlet.id,
          isActive: true,
          startsOn: { lte: todayWib },
          endsOn: { gte: todayWib },
        },
        include: { items: true },
      }),
    ]);

    const promoTitleById = new Map(dbPromos.map((p) => [p.id, p.title]));
    const activePromos = dbPromos.map((p) => ({
      id: p.id,
      title: p.title,
      discountType: p.discountType,
      discountValue: p.discountValue,
      minPurchase: p.minPurchase,
      activeDays: p.activeDays,
      maxQuantity: p.maxQuantity,
      usedQuantity: p.usedQuantity,
      applicableMenuItemIds: p.items.map((pi) => pi.menuItemId),
    }));

    const priced = priceOrder(input.items, menuItems, activePromos, now);
    return {
      subtotalAmount: priced.subtotalAmount,
      discountAmount: priced.discountAmount,
      totalAmount: priced.totalAmount,
      lines: priced.lines.map((l) => ({
        menuItemId: l.menuItemId,
        name: l.itemNameSnapshot,
        quantity: l.quantity,
        discountedQuantity: l.discountedQuantity,
        unitPrice: l.unitPrice,
        discountAmount: l.discountAmount,
        lineTotal: l.lineTotal,
        promoId: l.promoId ?? null,
        promoTitle: l.promoId ? (promoTitleById.get(l.promoId) ?? null) : null,
      })),
    };
  }

  /**
   * Status pesanan untuk pelanggan (FR-007). Hanya bisa dibuka dengan token meja tempat pesanan
   * dibuat; kode milik meja lain dijawab NOT_FOUND agar tidak bocor (PRD 2.2.4).
   */
  async getForTable(orderCode: string, tableToken: string): Promise<PublicOrderDto> {
    const { table } = await this.tables.resolveToken(tableToken);
    const order = ORDER_CODE_PATTERN.test(orderCode)
      ? await this.prisma.order.findFirst({ where: { orderCode, tableId: table.id }, include: orderInclude })
      : null;
    if (!order) throw new AppException(ErrorCode.NOT_FOUND, 'Pesanan tidak ditemukan.');
    return toPublicOrderDto(order);
  }

  private async insertOrder(
    tx: Prisma.TransactionClient,
    input: CreateOrderInput,
    ref: { outletId: string; tableId: string; idempotencyKey: string },
  ) {
    const ids = [...new Set(input.items.map((i) => i.menuItemId))].sort();

    // Kunci baris menu (urutan id tetap agar tidak deadlock) supaya stok tidak oversell.
    await tx.$queryRaw`
      SELECT id FROM menu_items
      WHERE id = ANY(${ids}::uuid[]) AND outlet_id = ${ref.outletId}::uuid
      ORDER BY id
      FOR UPDATE`;
    const menuItems = await tx.menuItem.findMany({ where: { id: { in: ids }, outletId: ref.outletId } });

    const now = new Date();
    const todayWib = wibDateOnly(now);
    const promoWhere = {
      outletId: ref.outletId,
      isActive: true,
      startsOn: { lte: todayWib },
      endsOn: { gte: todayWib },
    };
    let dbPromos = await tx.promo.findMany({
      where: promoWhere,
      include: { items: true },
    });

    // Kunci baris promo berkuota (FOR UPDATE, urut id) untuk mencegah race condition (S3-17, QA #109).
    const cappedPromoIds = dbPromos
      .filter((p) => p.maxQuantity != null)
      .map((p) => p.id)
      .sort();
    if (cappedPromoIds.length > 0) {
      await tx.$queryRaw`
        SELECT id FROM promos
        WHERE id = ANY(${cappedPromoIds}::uuid[]) AND outlet_id = ${ref.outletId}::uuid
        ORDER BY id
        FOR UPDATE`;
      dbPromos = await tx.promo.findMany({
        where: promoWhere,
        include: { items: true },
      });
    }

    const promoById = new Map(dbPromos.map((p) => [p.id, p]));
    const activePromos = dbPromos.map((p) => ({
      id: p.id,
      title: p.title,
      discountType: p.discountType,
      discountValue: p.discountValue,
      minPurchase: p.minPurchase,
      activeDays: p.activeDays,
      maxQuantity: p.maxQuantity,
      usedQuantity: p.usedQuantity,
      applicableMenuItemIds: p.items.map((pi) => pi.menuItemId),
    }));

    const priced: PricedOrder = priceOrder(input.items, menuItems, activePromos, now);

    const lowStockItems: Array<{ name: string; stock: number | null }> = [];
    for (const [menuItemId, quantity] of priced.stockDecrements) {
      const updatedItem = await tx.menuItem.update({
        where: { id: menuItemId },
        data: { stock: { decrement: quantity } },
      });
      if (updatedItem && updatedItem.stock !== null && updatedItem.stock <= 5) {
        lowStockItems.push({ name: updatedItem.name, stock: updatedItem.stock });
      }
    }

    if (priced.promoUsageIncrements) {
      for (const [promoId, qtyUsed] of [...priced.promoUsageIncrements].sort(([a], [b]) => a.localeCompare(b))) {
        const promo = promoById.get(promoId);
        const maxQty = promo?.maxQuantity ?? null;
        const { count } = await tx.promo.updateMany({
          where:
            maxQty != null
              ? { id: promoId, usedQuantity: { lte: maxQty - qtyUsed } }
              : { id: promoId },
          data: { usedQuantity: { increment: qtyUsed } },
        });
        if (maxQty != null && count === 0) {
          throw new AppException(
            ErrorCode.PRICE_CHANGED,
            'Kuota promo baru saja habis atau berubah. Silakan periksa keranjang dan coba lagi.',
          );
        }
      }
    }

    // Serialisasi nomor urut harian antar transaksi; lock lepas saat commit/rollback.
    const prefix = orderCodePrefix(new Date());
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${prefix}))`;
    const last = await tx.order.findFirst({
      where: { orderCode: { startsWith: prefix } },
      orderBy: { orderCode: 'desc' },
      select: { orderCode: true },
    });

    const order = await tx.order.create({
      data: {
        orderCode: nextOrderCode(prefix, last?.orderCode ?? null),
        outletId: ref.outletId,
        tableId: ref.tableId,
        customerName: input.customerName,
        customerPhone: input.customerPhone ?? null,
        paymentMethod: input.paymentMethod,
        // Bayar di kasir: belum bayar. QRIS: menunggu pembayaran Midtrans (S2-01).
        paymentStatus: input.paymentMethod === 'CASHIER' ? 'UNPAID' : 'PENDING',
        subtotalAmount: priced.subtotalAmount,
        discountAmount: priced.discountAmount,
        totalAmount: priced.totalAmount,
        idempotencyKey: ref.idempotencyKey,
        items: { create: priced.lines },
      },
      include: orderInclude,
    });

    return { order, stockChanged: priced.stockDecrements.size > 0, lowStockItems };
  }

  private async enforceRateLimit(tableId: string, ip: string) {
    const { max, windowSeconds } = orderRateLimit();
    const results = await Promise.all(
      orderRateLimitKeys(tableId, ip).map((key) => this.rateLimit.hit(key, max, windowSeconds)),
    );
    if (results.includes(false)) {
      throw new AppException(
        ErrorCode.RATE_LIMITED,
        'Terlalu banyak pesanan dalam waktu singkat. Silakan coba lagi beberapa menit lagi atau hubungi kasir.',
      );
    }
  }

  private findByIdempotencyKey(idempotencyKey: string) {
    return this.prisma.order.findUnique({ where: { idempotencyKey }, include: orderInclude });
  }

  /** PRD 4.5: DUPLICATE_REQUEST membawa response awal, hanya untuk meja yang sama. */
  private duplicate(order: OrderWithItems, tableId: string) {
    const sameTable = order.tableId === tableId;
    return new AppException(
      ErrorCode.DUPLICATE_REQUEST,
      'Pesanan ini sudah dikirim sebelumnya.',
      sameTable ? { order: toPublicOrderDto(order) } : undefined,
    );
  }
}
