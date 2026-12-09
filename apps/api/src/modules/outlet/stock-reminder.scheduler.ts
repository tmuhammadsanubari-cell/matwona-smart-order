import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { wibDate, wibHour } from '../../common/wib.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CacheService } from '../../redis/cache.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';

const CHECK_INTERVAL_MS = 60_000;
const DEDUP_TTL_SECONDS = 2 * 60 * 60;

/**
 * Penjadwal pengingat cek stok dari sisi server sesuai `outlets.stock_reminder_hours` (WIB).
 * Mengirim event `stock.reminder` ke kasir + notifikasi Telegram/WhatsApp owner walaupun dashboard tutup (FR-028, S3-23).
 */
@Injectable()
export class StockReminderScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('StockReminderScheduler');
  private readonly sentLocal = new Set<string>();
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CacheService) private readonly cache: CacheService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST || process.env.DISABLE_STOCK_SCHEDULER === 'true') {
      return;
    }
    this.timer = setInterval(() => {
      void this.tick().catch((err) => {
        this.logger.warn(`Gagal menjalankan cek jadwal pengingat stok: ${(err as Error)?.message ?? err}`);
      });
    }, CHECK_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /** Jalankan satu siklus pengecekan jadwal pengingat stok. Mengembalikan jumlah outlet yang dikirimi pengingat. */
  async tick(now = new Date()): Promise<number> {
    const dateKey = wibDate(now);
    const hour = wibHour(now);
    const hourLabel = `${String(hour).padStart(2, '0')}:00 WIB`;

    const outlets = await this.prisma.outlet.findMany({
      where: { stockReminderHours: { has: hour } },
      select: {
        id: true,
        name: true,
        telegramBotToken: true,
        telegramChatId: true,
        whatsappWebhookUrl: true,
      },
    });

    let sentCount = 0;
    for (const outlet of outlets) {
      const dedupKey = `stock-reminder:sent:${outlet.id}:${dateKey}:${hour}`;
      const acquired = await this.acquireOnce(dedupKey);
      if (!acquired) continue;

      const flaggedItems = await this.prisma.menuItem.findMany({
        where: {
          outletId: outlet.id,
          isArchived: false,
          OR: [{ isAvailable: false }, { stock: { lte: 5 } }],
        },
        select: { id: true, name: true, stock: true, isAvailable: true },
        orderBy: [{ stock: 'asc' }, { name: 'asc' }],
        take: 25,
      });

      this.realtime.stockReminder(outlet.id, {
        message: `Jadwal pengingat cek stok (${hourLabel}): periksa ketersediaan menu dapur & bar.`,
        lowStockItems: flaggedItems.map((i) => ({ id: i.id, name: i.name, stock: i.stock })),
        triggeredAt: now.toISOString(),
      });

      await this.notifications.sendStockReminderAlert(outlet, flaggedItems, hourLabel);
      sentCount += 1;
      this.logger.log(`Pengingat stok ${hourLabel} dikirim untuk outlet ${outlet.name} (${flaggedItems.length} item disorot).`);
    }

    return sentCount;
  }

  private async acquireOnce(key: string): Promise<boolean> {
    if (this.sentLocal.has(key)) return false;
    const redisAcquired = await this.cache.setIfAbsent(key, '1', DEDUP_TTL_SECONDS);
    if (redisAcquired === false) {
      this.sentLocal.add(key);
      return false;
    }
    this.sentLocal.add(key);
    // Jaga ukuran cache lokal tetap kecil pada proses jangka panjang.
    if (this.sentLocal.size > 500) {
      const first = this.sentLocal.values().next().value;
      if (first) this.sentLocal.delete(first);
    }
    return true;
  }
}
