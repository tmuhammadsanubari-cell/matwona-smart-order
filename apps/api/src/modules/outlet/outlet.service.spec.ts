/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PRINTER_STATIONS, outletSettingsUpdateSchema } from 'shared';
import { maskWebhookUrl, OutletService } from './outlet.service.js';
import { StockReminderScheduler } from './stock-reminder.scheduler.js';

function makeOutlet(overrides: Record<string, unknown> = {}) {
  return {
    id: 'out-1',
    slug: 'matwona',
    name: 'Matwona',
    qrisEnabled: false,
    serviceMode: 'SELF_PICKUP_PAGER',
    stockReminderHours: [11, 15, 18],
    telegramBotToken: '123456:ABC-DEF-SECRET-9876',
    telegramChatId: '-100123456',
    whatsappWebhookUrl: 'https://hooks.example.com/send?token=supersecret9999',
    printerStations: DEFAULT_PRINTER_STATIONS,
    ...overrides,
  };
}

describe('OutletService (FR-026, FR-028, FR-029)', () => {
  function setup(outlet = makeOutlet()) {
    const prisma: any = {
      outlet: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(outlet),
        update: vi.fn(async ({ data }: any) => ({ ...outlet, ...data })),
        findMany: vi.fn().mockResolvedValue([outlet]),
      },
      menuItem: {
        findMany: vi.fn().mockResolvedValue([{ id: 'm1', name: 'Tuna Jumbo', stock: 3, isAvailable: true }]),
      },
    };
    const publicMenu: any = { invalidate: vi.fn() };
    const notifications: any = {
      sendTestNotification: vi.fn().mockResolvedValue({
        telegram: { configured: true, sent: true, message: 'OK' },
        whatsapp: { configured: true, sent: true, message: 'OK' },
      }),
      sendStockReminderAlert: vi.fn().mockResolvedValue(undefined),
    };
    const printService: any = {
      resolveStations: vi.fn((raw: unknown) => raw ?? DEFAULT_PRINTER_STATIONS),
      testPrinter: vi.fn().mockResolvedValue({
        stationId: 'kitchen',
        stationName: 'Dapur',
        type: 'NETWORK_LAN',
        success: true,
        message: 'OK',
      }),
    };
    const realtime: any = { stockReminder: vi.fn() };

    const service = new OutletService(prisma, publicMenu, notifications, printService, realtime);
    return { prisma, publicMenu, notifications, printService, realtime, service };
  }

  it('menyamarkan token Telegram dan URL webhook WhatsApp saat getSettings', async () => {
    const { service } = setup();
    const dto = await service.getSettings('out-1');

    expect(dto.telegramBotTokenConfigured).toBe(true);
    expect(dto.telegramBotTokenMasked).not.toContain('SECRET');
    expect(dto.whatsappWebhookUrlConfigured).toBe(true);
    expect(dto.whatsappWebhookUrl).toBe('https://hooks.example.com/••••9999');
    expect(dto.whatsappWebhookUrl).not.toContain('supersecret');
    expect(maskWebhookUrl(null)).toBeNull();
  });

  it('updateSettings mengurutkan & dedup stockReminderHours serta invalidate cache menu saat qris/serviceMode berubah', async () => {
    const { service, prisma, publicMenu } = setup();
    const updated = await service.updateSettings('out-1', {
      qrisEnabled: true,
      serviceMode: 'TABLE_SERVICE',
      stockReminderHours: [18, 11, 18, 9],
    });

    expect(prisma.outlet.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          qrisEnabled: true,
          serviceMode: 'TABLE_SERVICE',
          stockReminderHours: [9, 11, 18],
        }),
      }),
    );
    expect(publicMenu.invalidate).toHaveBeenCalledWith('out-1');
    expect(updated.qrisEnabled).toBe(true);
  });

  it('getPublicBySlug mengembalikan info publik tanpa rahasia dan melempar NOT_FOUND jika slug tidak ada', async () => {
    const { service, prisma } = setup();
    prisma.outlet.findUnique = vi.fn().mockResolvedValueOnce({
      id: 'out-1',
      slug: 'matwona',
      name: 'Matwona',
      tagline: 'Two worlds. One table.',
      description: 'Restoran tuna & ayam kampung',
      address: 'Jl. Matwona 12',
      phoneWhatsapp: '08123456789',
      latitude: '-6.200000',
      longitude: '106.816666',
      openingHours: { mon: ['10:00', '21:00'] },
      socialLinks: null,
      qrisEnabled: false,
      serviceMode: 'SELF_PICKUP_PAGER',
    });

    const pub = await service.getPublicBySlug('matwona');
    expect(pub).toMatchObject({ slug: 'matwona', latitude: -6.2, qrisEnabled: false });
    expect(pub).not.toHaveProperty('telegramBotToken');
    expect(pub).not.toHaveProperty('whatsappWebhookUrl');

    prisma.outlet.findUnique.mockResolvedValueOnce(null);
    await expect(service.getPublicBySlug('tidak-ada')).rejects.toThrow(/tidak ditemukan/i);
  });

  it('skema outletSettingsUpdateSchema menolak webhook non-HTTPS/privat dan printer LAN non-privat/bukan port 9100', () => {
    expect(
      outletSettingsUpdateSchema.safeParse({ whatsappWebhookUrl: 'http://example.com/hook' }).success,
    ).toBe(false);
    expect(
      outletSettingsUpdateSchema.safeParse({ whatsappWebhookUrl: 'https://192.168.1.10/hook' }).success,
    ).toBe(false);
    expect(
      outletSettingsUpdateSchema.safeParse({ whatsappWebhookUrl: 'https://hooks.example.com/wa' }).success,
    ).toBe(true);

    expect(
      outletSettingsUpdateSchema.safeParse({
        printerStations: [
          { id: 'kitchen', name: 'Dapur', type: 'NETWORK_LAN', host: '8.8.8.8', port: 9100, isActive: true },
        ],
      }).success,
    ).toBe(false);
    expect(
      outletSettingsUpdateSchema.safeParse({
        printerStations: [
          { id: 'kitchen', name: 'Dapur', type: 'NETWORK_LAN', host: '169.254.169.254', port: 9100, isActive: true },
        ],
      }).success,
    ).toBe(false);
    expect(
      outletSettingsUpdateSchema.safeParse({
        printerStations: [
          { id: 'kitchen', name: 'Dapur', type: 'NETWORK_LAN', host: '192.168.1.200', port: 22, isActive: true },
        ],
      }).success,
    ).toBe(false);
    expect(
      outletSettingsUpdateSchema.safeParse({
        printerStations: [
          { id: 'kitchen', name: 'Dapur', type: 'NETWORK_LAN', host: '192.168.1.200', port: 9100, isActive: true },
        ],
      }).success,
    ).toBe(true);
  });

  it('pingStockReminder memancarkan event stock.reminder ke kasir', async () => {
    const { service, realtime } = setup();
    const res = await service.pingStockReminder('out-1');
    expect(res.lowStockItems).toHaveLength(1);
    expect(realtime.stockReminder).toHaveBeenCalledWith('out-1', res);
  });

  it('StockReminderScheduler mengirim notifikasi sekali per jam WIB dan mencegah duplikat (S3-23)', async () => {
    const { prisma, notifications, realtime } = setup();
    const cache: any = { setIfAbsent: vi.fn().mockResolvedValue(true) };
    const scheduler = new StockReminderScheduler(prisma, cache, notifications, realtime);

    // 04:05 UTC = 11:05 WIB
    const wib11 = new Date('2026-12-09T04:05:00Z');
    expect(await scheduler.tick(wib11)).toBe(1);
    expect(realtime.stockReminder).toHaveBeenCalledTimes(1);
    expect(notifications.sendStockReminderAlert).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'out-1' }),
      expect.any(Array),
      '11:00 WIB',
    );

    // Panggilan ulang di jam yang sama tidak mengirim ganda
    expect(await scheduler.tick(new Date('2026-12-09T04:30:00Z'))).toBe(0);
    expect(realtime.stockReminder).toHaveBeenCalledTimes(1);
  });

  it('getLandingContent & updateLandingContent mengelola konten landing page dan menyinkronkan kolom outlet', async () => {
    const { service, prisma, publicMenu } = setup();
    const initial = await service.getLandingContent('out-1');
    expect(initial.heroTitle).toBe('Simply, makan tuna.');

    const updated = await service.updateLandingContent('out-1', {
      heroTitle: 'Tuna Segar Setiap Hari.',
      openingHoursLabel: '10.00–22.00',
      whatsappNumber: '0851-3983-9347',
      tiktokHandle: '@matwona.bdg',
      tiktokUrl: 'https://www.tiktok.com/@matwona.bdg',
    });

    expect(updated.heroTitle).toBe('Tuna Segar Setiap Hari.');
    expect(updated.whatsappNumber).toBe('6285139839347');
    expect(updated.tiktokHandle).toBe('@matwona.bdg');
    expect(prisma.outlet.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          phoneWhatsapp: '6285139839347',
          landingContent: expect.objectContaining({ heroTitle: 'Tuna Segar Setiap Hari.' }),
        }),
      }),
    );
    expect(publicMenu.invalidate).toHaveBeenCalledWith('out-1');
  });
});
