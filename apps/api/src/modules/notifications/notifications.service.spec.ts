import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderWithItems } from '../orders/order.mapper.js';
import { escapeTelegramHtml, NotificationsService } from './notifications.service.js';

function makeOrder(overrides: Partial<OrderWithItems> = {}): OrderWithItems {
  return {
    id: 'ord-1',
    orderCode: 'MTW-261209-0001',
    outletId: 'out-1',
    tableId: 'tbl-1',
    customerName: 'Budi*_Santoso <VIP> & Co',
    customerPhone: null,
    status: 'NEW',
    paymentMethod: 'CASHIER',
    paymentStatus: 'UNPAID',
    subtotalAmount: 29000,
    discountAmount: 0,
    totalAmount: 29000,
    idempotencyKey: null,
    handledByUserId: null,
    paidByUserId: null,
    pagerNumber: 'P-07',
    cancelReason: null,
    source: 'DIGITAL',
    externalRef: null,
    paidAt: null,
    exportedToPosAt: null,
    createdAt: new Date('2026-12-09T04:00:00Z'),
    updatedAt: new Date('2026-12-09T04:00:00Z'),
    table: { label: 'A3' },
    items: [
      {
        id: 'oi-1',
        orderId: 'ord-1',
        menuItemId: 'm-1',
        promoId: null,
        itemNameSnapshot: 'Tuna Sambal_Matah [Jumbo]',
        quantity: 1,
        discountedQuantity: 0,
        unitPrice: 29000,
        discountAmount: 0,
        lineTotal: 29000,
        note: 'sambal_dipisah *ekstra* `jeruk` <tidak pedas>',
        fromRecommendation: false,
        createdAt: new Date(),
      },
    ],
    ...overrides,
  };
}

describe('NotificationsService (FR-029, fix QA #106)', () => {
  const service = new NotificationsService();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('escapeTelegramHtml mengamankan karakter &, <, > tanpa merusak teks biasa', () => {
    expect(escapeTelegramHtml('a < b & c > d sambal_dipisah *ok*')).toBe(
      'a &lt; b &amp; c &gt; d sambal_dipisah *ok*',
    );
  });

  it('sendOrderAlert memakai parse_mode HTML dan meng-escape catatan item/nama pelanggan', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    await service.sendOrderAlert(
      {
        name: 'Matwona <Bandung>',
        telegramBotToken: '12345:SECRET',
        telegramChatId: '-100999',
        whatsappWebhookUrl: 'https://hooks.example.com/matwona?token=abc',
      },
      makeOrder(),
    );

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [tgUrl, tgInit] = fetchSpy.mock.calls[0]!;
    expect(tgUrl).toBe('https://api.telegram.org/bot12345:SECRET/sendMessage');
    const tgBody = JSON.parse(tgInit!.body as string);
    expect(tgBody.parse_mode).toBe('HTML');
    expect(tgBody.text).toContain('Matwona &lt;Bandung&gt;');
    expect(tgBody.text).toContain('Budi*_Santoso &lt;VIP&gt; &amp; Co');
    expect(tgBody.text).toContain('sambal_dipisah *ekstra* `jeruk` &lt;tidak pedas&gt;');
    expect(tgBody.text).toContain('Pager: P-07');

    const [waUrl, waInit] = fetchSpy.mock.calls[1]!;
    expect(waUrl).toBe('https://hooks.example.com/matwona?token=abc');
    const waBody = JSON.parse(waInit!.body as string);
    expect(waBody.event).toBe('order.created');
    expect(waBody.text).toContain('sambal_dipisah *ekstra* `jeruk` <tidak pedas>');
  });

  it('menolak URL webhook WhatsApp non-HTTPS dan alamat privat/lokal (anti-SSRF)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    for (const unsafeUrl of [
      'http://hooks.example.com/insecure',
      'https://localhost/internal',
      'https://127.0.0.1/admin',
      'https://169.254.169.254/latest/meta-data',
      'https://192.168.1.50/hook',
      'https://10.0.0.5/hook',
    ]) {
      const res = await service.sendTestNotification({
        name: 'Matwona',
        telegramBotToken: null,
        telegramChatId: null,
        whatsappWebhookUrl: unsafeUrl,
      });
      expect(res.whatsapp.configured).toBe(true);
      expect(res.whatsapp.sent).toBe(false);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sendStockReminderAlert mengirim pengingat terjadwal ke Telegram & WhatsApp', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    await service.sendStockReminderAlert(
      {
        name: 'Matwona',
        telegramBotToken: 'bot-tok',
        telegramChatId: '-1001',
        whatsappWebhookUrl: 'https://relay.example.com/wa',
      },
      [
        { name: 'Tuna_Matah', stock: 2, isAvailable: true },
        { name: 'Ayam Bakar', stock: 0, isAvailable: false },
      ],
      '11:00 WIB',
    );

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const tgBody = JSON.parse(fetchSpy.mock.calls[0]![1]!.body as string);
    expect(tgBody.parse_mode).toBe('HTML');
    expect(tgBody.text).toContain('11:00 WIB');
    expect(tgBody.text).toContain('Tuna_Matah');
    expect(tgBody.text).toContain('HABIS');
  });

  it('tidak melempar error saat upstream Telegram gagal / HTTP 400', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Bad Request', { status: 400 }));
    const result = await service.sendTestNotification({
      name: 'Matwona',
      telegramBotToken: 'bad-tok',
      telegramChatId: '123',
      whatsappWebhookUrl: null,
    });
    expect(result.telegram).toMatchObject({ configured: true, sent: false });
    expect(result.whatsapp).toMatchObject({ configured: false, sent: false });
  });
});
