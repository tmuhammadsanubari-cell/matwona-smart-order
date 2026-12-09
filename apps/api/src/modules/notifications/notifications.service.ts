import { Injectable, Logger } from '@nestjs/common';
import { formatRupiah, isValidHttpsWebhookUrl } from 'shared';
import type { OrderWithItems } from '../orders/order.mapper.js';

export interface NotificationTarget {
  name: string;
  telegramBotToken: string | null;
  telegramChatId: string | null;
  whatsappWebhookUrl: string | null;
}

export interface NotificationTestResult {
  telegram: { configured: boolean; sent: boolean; message: string };
  whatsapp: { configured: boolean; sent: boolean; message: string };
}

/**
 * Escape karakter khusus HTML Telegram Bot API (`&`, `<`, `>`).
 * Mode HTML tahan terhadap karakter `_`, `*`, `[`, `]`, `` ` `` pada nama pelanggan/catatan item (fix QA #106).
 */
export function escapeTelegramHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * Layanan notifikasi eksternal untuk owner & kasir (Telegram Bot & WhatsApp Webhook, FR-029).
 * Dipanggil secara non-blocking agar alur pesanan tidak pernah gagal hanya karena gangguan jaringan.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  async sendOrderAlert(outlet: NotificationTarget, order: OrderWithItems): Promise<void> {
    if (!outlet.telegramBotToken && !outlet.whatsappWebhookUrl) return;

    const tableLabel = order.table?.label ?? '-';
    const methodLabel = order.paymentMethod === 'CASHIER' ? 'Bayar di Kasir' : 'QRIS';
    const pagerLine = order.pagerNumber ? `Pager: ${order.pagerNumber}` : null;

    const htmlLines = order.items.map(
      (it) =>
        `• ${it.quantity}× ${escapeTelegramHtml(it.itemNameSnapshot)} (${escapeTelegramHtml(formatRupiah(it.lineTotal))})` +
        (it.note ? `\n   📝 Catatan: ${escapeTelegramHtml(it.note)}` : ''),
    );

    const htmlText = [
      `🛎️ <b>PESANAN BARU · ${escapeTelegramHtml(outlet.name)}</b>`,
      `Kode: <code>${escapeTelegramHtml(order.orderCode)}</code>`,
      `Meja: <b>${escapeTelegramHtml(tableLabel)}</b> · ${escapeTelegramHtml(order.customerName)}`,
      ...(pagerLine ? [`📟 <b>${escapeTelegramHtml(pagerLine)}</b>`] : []),
      `Metode: ${methodLabel} (${escapeTelegramHtml(order.paymentStatus)})`,
      '',
      ...htmlLines,
      '',
      `💰 <b>Total: ${escapeTelegramHtml(formatRupiah(order.totalAmount))}</b>`,
    ].join('\n');

    const plainLines = order.items.map(
      (it) =>
        `• ${it.quantity}× ${it.itemNameSnapshot} (${formatRupiah(it.lineTotal)})` +
        (it.note ? `\n   📝 Catatan: ${it.note}` : ''),
    );
    const plainText = [
      `🛎️ PESANAN BARU · ${outlet.name}`,
      `Kode: ${order.orderCode}`,
      `Meja: ${tableLabel} · ${order.customerName}`,
      ...(pagerLine ? [`Pager: ${order.pagerNumber}`] : []),
      `Metode: ${methodLabel} (${order.paymentStatus})`,
      '',
      ...plainLines,
      '',
      `💰 Total: ${formatRupiah(order.totalAmount)}`,
    ].join('\n');

    await Promise.all([
      this.postTelegram(outlet.telegramBotToken, outlet.telegramChatId, htmlText),
      this.postWhatsappWebhook(outlet.whatsappWebhookUrl, {
        event: 'order.created',
        outlet: outlet.name,
        orderCode: order.orderCode,
        table: order.table?.label ?? '',
        pagerNumber: order.pagerNumber ?? null,
        customerName: order.customerName,
        paymentMethod: order.paymentMethod,
        totalAmount: order.totalAmount,
        text: plainText,
      }),
    ]);
  }

  async sendLowStockAlert(
    outlet: NotificationTarget,
    items: Array<{ name: string; stock: number | null }>,
  ): Promise<void> {
    if (!items.length || (!outlet.telegramBotToken && !outlet.whatsappWebhookUrl)) return;

    const htmlLines = items.map((i) =>
      i.stock === 0
        ? `• ❌ <b>${escapeTelegramHtml(i.name)}</b>: HABIS (0)`
        : `• ⚠️ <b>${escapeTelegramHtml(i.name)}</b>: sisa ${i.stock ?? '-'}`,
    );
    const htmlText = [
      `📦 <b>PERINGATAN STOK MENU · ${escapeTelegramHtml(outlet.name)}</b>`,
      ...htmlLines,
      'Segera cek ketersediaan di dapur/bar.',
    ].join('\n');

    const plainLines = items.map((i) =>
      i.stock === 0 ? `• ❌ ${i.name}: HABIS (0)` : `• ⚠️ ${i.name}: sisa ${i.stock ?? '-'}`,
    );
    const plainText = [
      `📦 PERINGATAN STOK MENU · ${outlet.name}`,
      ...plainLines,
      'Segera cek ketersediaan di dapur/bar.',
    ].join('\n');

    await Promise.all([
      this.postTelegram(outlet.telegramBotToken, outlet.telegramChatId, htmlText),
      this.postWhatsappWebhook(outlet.whatsappWebhookUrl, {
        event: 'stock.low',
        outlet: outlet.name,
        items,
        text: plainText,
      }),
    ]);
  }

  /** Pengingat cek stok terjadwal dari server (FR-028, S3-23). */
  async sendStockReminderAlert(
    outlet: NotificationTarget,
    items: Array<{ name: string; stock: number | null; isAvailable?: boolean }>,
    wibHourLabel: string,
  ): Promise<void> {
    if (!outlet.telegramBotToken && !outlet.whatsappWebhookUrl) return;

    const htmlBody =
      items.length > 0
        ? items.map((i) =>
            i.isAvailable === false || i.stock === 0
              ? `• ❌ <b>${escapeTelegramHtml(i.name)}</b>: HABIS`
              : `• ⚠️ <b>${escapeTelegramHtml(i.name)}</b>: sisa ${i.stock ?? '-'}`,
          )
        : ['Semua menu aktif tercatat masih tersedia. Tetap verifikasi stok fisik dapur/bar.'];

    const htmlText = [
      `⏰ <b>PENGINGAT CEK STOK (${escapeTelegramHtml(wibHourLabel)}) · ${escapeTelegramHtml(outlet.name)}</b>`,
      ...htmlBody,
    ].join('\n');

    const plainBody =
      items.length > 0
        ? items.map((i) =>
            i.isAvailable === false || i.stock === 0
              ? `• ❌ ${i.name}: HABIS`
              : `• ⚠️ ${i.name}: sisa ${i.stock ?? '-'}`,
          )
        : ['Semua menu aktif tercatat masih tersedia. Tetap verifikasi stok fisik dapur/bar.'];

    const plainText = [
      `⏰ PENGINGAT CEK STOK (${wibHourLabel}) · ${outlet.name}`,
      ...plainBody,
    ].join('\n');

    await Promise.all([
      this.postTelegram(outlet.telegramBotToken, outlet.telegramChatId, htmlText),
      this.postWhatsappWebhook(outlet.whatsappWebhookUrl, {
        event: 'stock.reminder',
        outlet: outlet.name,
        hourWib: wibHourLabel,
        items,
        text: plainText,
      }),
    ]);
  }

  async sendTestNotification(outlet: NotificationTarget): Promise<NotificationTestResult> {
    const htmlSample = `✅ Tes notifikasi dari <b>Matwona Smart Order</b> (${escapeTelegramHtml(outlet.name)}) berhasil terhubung!`;
    const plainSample = `✅ Tes notifikasi dari Matwona Smart Order (${outlet.name}) berhasil terhubung!`;

    let telegram: NotificationTestResult['telegram'];
    if (outlet.telegramBotToken && outlet.telegramChatId) {
      const ok = await this.postTelegram(outlet.telegramBotToken, outlet.telegramChatId, htmlSample);
      telegram = ok
        ? { configured: true, sent: true, message: 'Pesan tes berhasil dikirim ke Telegram.' }
        : { configured: true, sent: false, message: 'Gagal mengirim ke Telegram. Periksa Bot Token & Chat ID.' };
    } else {
      telegram = { configured: false, sent: false, message: 'Bot Token / Chat ID Telegram belum diisi.' };
    }

    let whatsapp: NotificationTestResult['whatsapp'];
    if (outlet.whatsappWebhookUrl) {
      if (!isValidHttpsWebhookUrl(outlet.whatsappWebhookUrl)) {
        whatsapp = {
          configured: true,
          sent: false,
          message: 'URL Webhook WhatsApp ditolak: wajib menggunakan HTTPS publik yang valid.',
        };
      } else {
        const ok = await this.postWhatsappWebhook(outlet.whatsappWebhookUrl, {
          event: 'test',
          outlet: outlet.name,
          text: plainSample,
        });
        whatsapp = ok
          ? { configured: true, sent: true, message: 'Payload tes terkirim ke Webhook WhatsApp.' }
          : { configured: true, sent: false, message: 'Gagal menghubungi URL Webhook WhatsApp.' };
      }
    } else {
      whatsapp = { configured: false, sent: false, message: 'URL Webhook WhatsApp belum diisi.' };
    }

    return { telegram, whatsapp };
  }

  private async postTelegram(botToken: string | null, chatId: string | null, htmlText: string): Promise<boolean> {
    if (!botToken || !chatId) return false;
    try {
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: htmlText, parse_mode: 'HTML' }),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        this.logger.warn(`Telegram HTTP ${res.status}: ${await res.text()}`);
        return false;
      }
      return true;
    } catch (err) {
      this.logger.warn(`Gagal kirim notifikasi Telegram: ${(err as Error).message}`);
      return false;
    }
  }

  private async postWhatsappWebhook(url: string | null, payload: Record<string, unknown>): Promise<boolean> {
    if (!url) return false;
    if (!isValidHttpsWebhookUrl(url)) {
      this.logger.warn('URL webhook WhatsApp ditolak karena bukan HTTPS publik yang valid.');
      return false;
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        this.logger.warn(`WhatsApp webhook HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (err) {
      this.logger.warn(`Gagal kirim webhook WhatsApp: ${(err as Error).message}`);
      return false;
    }
  }
}
