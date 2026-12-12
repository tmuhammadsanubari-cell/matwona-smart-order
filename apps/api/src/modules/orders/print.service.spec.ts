import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PRINTER_STATIONS } from 'shared';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { RealtimeService } from '../realtime/realtime.service.js';
import { buildSplitTickets, encodeEscPosTicket, PrintService, type OrderWithStationItems } from './print.service.js';

describe('PrintService (Split Print Station)', () => {
  const sampleOrder = {
    id: 'ord-1',
    orderCode: 'MTW-261126-0001',
    outletId: 'out-1',
    tableId: 'tbl-1',
    customerName: 'Budi',
    customerPhone: null,
    status: 'CONFIRMED',
    paymentMethod: 'CASHIER',
    paymentStatus: 'UNPAID',
    subtotalAmount: 46000,
    discountAmount: 0,
    totalAmount: 46000,
    idempotencyKey: null,
    handledByUserId: null,
    paidByUserId: null,
    cancelReason: null,
    source: 'DIGITAL',
    externalRef: null,
    paidAt: null,
    exportedToPosAt: null,
    createdAt: new Date('2026-11-26T05:00:00Z'),
    updatedAt: new Date('2026-11-26T05:00:00Z'),
    table: { label: '3' },
    items: [
      {
        id: 'oi-1',
        orderId: 'ord-1',
        menuItemId: 'm-1',
        promoId: null,
        itemNameSnapshot: 'Matwona Sambal Matah Jumbo',
        quantity: 1,
        unitPrice: 29000,
        discountAmount: 0,
        lineTotal: 29000,
        note: 'pisahkan sambal',
        fromRecommendation: false,
        createdAt: new Date(),
        menuItem: { category: { name: 'Olahan Tuna', printerStation: 'kitchen' } },
      },
      {
        id: 'oi-2',
        orderId: 'ord-1',
        menuItemId: 'm-2',
        promoId: null,
        itemNameSnapshot: 'Kopi Susu Classic Ice',
        quantity: 1,
        unitPrice: 17000,
        discountAmount: 0,
        lineTotal: 17000,
        note: 'less sugar',
        fromRecommendation: false,
        createdAt: new Date(),
        menuItem: { category: { name: 'Signature Coffee', printerStation: 'bar' } },
      },
    ],
  } as unknown as OrderWithStationItems;

  it('memisahkan tiket kasir, kitchen (makanan), dan bar (minuman)', () => {
    const tickets = buildSplitTickets(
      sampleOrder,
      DEFAULT_PRINTER_STATIONS,
      'Matwona',
      'Jl. Matwona No. 12',
      'SELF_PICKUP_PAGER',
    );

    expect(tickets.map((t) => t.stationId)).toEqual(['cashier', 'kitchen', 'bar']);

    const cashier = tickets[0]!;
    expect(cashier.items).toHaveLength(2);
    expect(cashier.plainText).toContain('Self Pick-up (Ambil Pager)');
    expect(cashier.totalAmount).toBe(46000);

    const kitchen = tickets[1]!;
    expect(kitchen.items.map((i) => i.name)).toEqual(['Matwona Sambal Matah Jumbo']);
    expect(kitchen.plainText).toContain('CATATAN: pisahkan sambal');
    expect(kitchen.plainText).not.toContain('Kopi Susu Classic Ice');

    const bar = tickets[2]!;
    expect(bar.items.map((i) => i.name)).toEqual(['Kopi Susu Classic Ice']);
    expect(bar.plainText).toContain('CATATAN: less sugar');
  });

  it('menghasilkan buffer ESC/POS yang valid dengan init & partial cut', () => {
    const tickets = buildSplitTickets(
      sampleOrder,
      DEFAULT_PRINTER_STATIONS,
      'Matwona',
      'Jl. Matwona No. 12',
      'TABLE_SERVICE',
    );
    const buf = encodeEscPosTicket(tickets[1]!);
    expect(buf.subarray(0, 2)).toEqual(Buffer.from([0x1b, 0x40]));
    expect(buf.subarray(buf.length - 4)).toEqual(Buffer.from([0x1d, 0x56, 0x42, 0x00]));
    expect(buf.toString('ascii')).toContain('MTW-261126-0001');
  });

  it('menyertakan pagerNumber di tiket kasir, dapur, dan header ESC/POS (S3-19)', () => {
    const withPager = { ...sampleOrder, pagerNumber: 'P-12' } as unknown as OrderWithStationItems;
    const tickets = buildSplitTickets(
      withPager,
      DEFAULT_PRINTER_STATIONS,
      'Matwona',
      'Jl. Matwona No. 12',
      'SELF_PICKUP_PAGER',
    );
    expect(tickets[0]?.pagerNumber).toBe('P-12');
    expect(tickets[0]?.plainText).toContain('Pager  : P-12');
    expect(tickets[1]?.pagerNumber).toBe('P-12');
    expect(tickets[1]?.plainText).toContain('PAGER  : P-12');

    const esc = encodeEscPosTicket(tickets[1]!).toString('ascii');
    expect(esc).toContain('MEJA 3 | PAGER P-12');
  });

  it('memblokir IP publik/metadata/loopback dan port selain 9100 untuk printer NETWORK_LAN (QA #105, S3-13)', async () => {
    const badStations = [
      { id: 'cashier', name: 'Kasir', type: 'BROWSER', isActive: true },
      { id: 'kitchen', name: 'Dapur', type: 'NETWORK_LAN', host: '169.254.169.254', port: 9100, isActive: true },
      { id: 'bar', name: 'Bar', type: 'NETWORK_LAN', host: '192.168.1.50', port: 22, isActive: true },
      { id: 'pub', name: 'Publik', type: 'NETWORK_LAN', host: '8.8.8.8', port: 9100, isActive: true },
      { id: 'loop', name: 'Loopback', type: 'NETWORK_LAN', host: '127.0.0.1', port: 9100, isActive: true },
    ];
    const prisma = {
      outlet: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'out-1',
          name: 'Matwona',
          address: 'Jl. Matwona No. 12',
          serviceMode: 'SELF_PICKUP_PAGER',
          printerStations: badStations,
        }),
      },
      order: {
        findFirst: vi.fn().mockResolvedValue(sampleOrder),
      },
    };
    const svc = new PrintService(prisma as unknown as PrismaService);
    const sendSpy = vi.spyOn(svc, 'sendToLanPrinter');

    const results = await svc.printOrder('out-1', 'ord-1', undefined, 'direct');
    const kitchenRes = results.find((r) => r.stationId === 'kitchen');
    const barRes = results.find((r) => r.stationId === 'bar');
    expect(kitchenRes?.success).toBe(false);
    expect(kitchenRes?.message).toMatch(/LAN privat/);
    expect(barRes?.success).toBe(false);
    expect(barRes?.message).toMatch(/9100/);

    expect((await svc.testPrinter('out-1', 'pub')).success).toBe(false);
    expect((await svc.testPrinter('out-1', 'loop')).success).toBe(false);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('memancarkan event print.tickets berisi escPosBase64 pada mode agent dan dispatchAutoPrint (S3-20, S3-21)', async () => {
    const lanStations = [
      { id: 'cashier', name: 'Kasir', type: 'BROWSER', isActive: true },
      { id: 'kitchen', name: 'Dapur', type: 'NETWORK_LAN', host: '192.168.1.20', port: 9100, isActive: true },
      { id: 'bar', name: 'Bar', type: 'NETWORK_LAN', host: '10.0.0.15', port: 9100, isActive: true },
    ];
    const prisma = {
      outlet: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'out-1',
          name: 'Matwona',
          address: 'Jl. Matwona No. 12',
          serviceMode: 'SELF_PICKUP_PAGER',
          printerStations: lanStations,
        }),
      },
      order: { findFirst: vi.fn().mockResolvedValue(sampleOrder) },
    };
    const realtime = { printTickets: vi.fn(), countPrintAgents: vi.fn().mockResolvedValue(1) };
    const svc = new PrintService(
      prisma as unknown as PrismaService,
      realtime as unknown as RealtimeService,
    );
    const sendSpy = vi.spyOn(svc, 'sendToLanPrinter');

    const results = await svc.printOrder('out-1', 'ord-1', undefined, 'agent');
    expect(results.find((r) => r.stationId === 'kitchen')).toMatchObject({
      success: true,
      dispatchedVia: 'PRINT_AGENT',
    });
    expect(sendSpy).not.toHaveBeenCalled();
    expect(realtime.printTickets).toHaveBeenCalledWith(
      'out-1',
      expect.objectContaining({
        orderId: 'ord-1',
        orderCode: 'MTW-261126-0001',
        trigger: 'MANUAL',
        tickets: expect.arrayContaining([
          expect.objectContaining({
            stationId: 'kitchen',
            escPosBase64: expect.any(String),
          }),
        ]),
      }),
    );

    realtime.printTickets.mockClear();
    await svc.dispatchAutoPrint('out-1', 'ord-1', 'AUTO_PAID');
    expect(realtime.printTickets).toHaveBeenCalledWith(
      'out-1',
      expect.objectContaining({
        orderId: 'ord-1',
        trigger: 'AUTO_PAID',
      }),
    );
    const emitted = realtime.printTickets.mock.calls[0]![1];
    const decoded = Buffer.from(emitted.tickets[1].escPosBase64, 'base64');
    expect(decoded.subarray(0, 2)).toEqual(Buffer.from([0x1b, 0x40]));
  });

  it('memformat jam tiket & tes printer dalam WIB tanpa bergantung TZ server (#139)', async () => {
    // 05:00 UTC = 12:00 WIB; 18:30 UTC = 01:30 WIB hari berikutnya.
    const ticketsNoon = buildSplitTickets(
      sampleOrder,
      DEFAULT_PRINTER_STATIONS,
      'Matwona',
      'Jl. Matwona No. 12',
      'SELF_PICKUP_PAGER',
    );
    expect(ticketsNoon[0]?.plainText).toContain('Waktu  : 26/11/2026 12:00:00 WIB');
    expect(ticketsNoon[1]?.plainText).toContain('WAKTU  : 26/11/2026 12:00:00 WIB');

    const lateNightOrder = {
      ...sampleOrder,
      createdAt: new Date('2026-11-26T18:30:00Z'),
    } as unknown as OrderWithStationItems;
    const ticketsLate = buildSplitTickets(
      lateNightOrder,
      DEFAULT_PRINTER_STATIONS,
      'Matwona',
      'Jl. Matwona No. 12',
      'TABLE_SERVICE',
    );
    expect(ticketsLate[0]?.plainText).toContain('Waktu  : 27/11/2026 01:30:00 WIB');

    const prisma = {
      outlet: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'out-1',
          name: 'Matwona',
          address: 'Jl. Matwona No. 12',
          serviceMode: 'SELF_PICKUP_PAGER',
          printerStations: [
            { id: 'kitchen', name: 'Dapur', type: 'NETWORK_LAN', host: '192.168.1.20', port: 9100, isActive: true },
          ],
        }),
      },
    };
    const realtime = { printTickets: vi.fn(), countPrintAgents: vi.fn().mockResolvedValue(1) };
    const prevMode = process.env.PRINT_DISPATCH_MODE;
    process.env.PRINT_DISPATCH_MODE = 'agent';
    try {
      const svc = new PrintService(prisma as unknown as PrismaService, realtime as unknown as RealtimeService);
      const res = await svc.testPrinter('out-1', 'kitchen');
      expect(res.success).toBe(true);
      const sentTicket = realtime.printTickets.mock.calls[0]?.[1]?.tickets?.[0];
      expect(sentTicket?.plainText).toMatch(/Waktu : \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2} WIB/);
    } finally {
      if (prevMode === undefined) delete process.env.PRINT_DISPATCH_MODE;
      else process.env.PRINT_DISPATCH_MODE = prevMode;
    }
  });

  it('mengalihkan item dari stasiun nonaktif ke stasiun aktif atau tiket cadangan agar tidak hilang (#139)', () => {
    const barInactiveStations = [
      { id: 'cashier', name: 'Kasir Depan', type: 'BROWSER' as const, isActive: true },
      { id: 'kitchen', name: 'Dapur (Kitchen)', type: 'NETWORK_LAN' as const, host: '192.168.1.20', port: 9100, isActive: true },
      { id: 'bar', name: 'Bar & Minuman', type: 'BLUETOOTH' as const, isActive: false },
    ];
    const tickets = buildSplitTickets(
      sampleOrder,
      barInactiveStations,
      'Matwona',
      'Jl. Matwona No. 12',
      'SELF_PICKUP_PAGER',
    );
    expect(tickets.map((t) => t.stationId)).toEqual(['cashier', 'kitchen']);
    const kitchen = tickets[1]!;
    expect(kitchen.items.map((i) => i.name)).toEqual(['Matwona Sambal Matah Jumbo', 'Kopi Susu Classic Ice']);
    expect(kitchen.warning).toContain('Bar & Minuman');
    expect(kitchen.plainText).toContain('ALIHAN STASIUN NONAKTIF: BAR & MINUMAN');
    expect(kitchen.plainText).toContain('[Asal: Bar & Minuman - nonaktif]');

    // Bila semua stasiun persiapan (kitchen & bar) nonaktif, buat tiket cadangan agar item tetap tercetak.
    const allPrepInactive = barInactiveStations.map((s) => (s.id === 'cashier' ? s : { ...s, isActive: false }));
    const fallbackTickets = buildSplitTickets(
      sampleOrder,
      allPrepInactive,
      'Matwona',
      'Jl. Matwona No. 12',
      'SELF_PICKUP_PAGER',
    );
    expect(fallbackTickets.map((t) => t.stationId)).toEqual(['cashier', 'fallback-prep']);
    const fallback = fallbackTickets[1]!;
    expect(fallback.items).toHaveLength(2);
    expect(fallback.warning).toContain('Dapur (Kitchen)');
    expect(fallback.warning).toContain('Bar & Minuman');
  });

  it('mengembalikan gagal pada mode agent bila tidak ada agen cetak lokal yang tersambung (#139)', async () => {
    const lanStations = [
      { id: 'cashier', name: 'Kasir', type: 'BROWSER', isActive: true },
      { id: 'kitchen', name: 'Dapur', type: 'NETWORK_LAN', host: '192.168.1.20', port: 9100, isActive: true },
    ];
    const prisma = {
      outlet: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'out-1',
          name: 'Matwona',
          address: 'Jl. Matwona No. 12',
          serviceMode: 'SELF_PICKUP_PAGER',
          printerStations: lanStations,
        }),
      },
      order: { findFirst: vi.fn().mockResolvedValue(sampleOrder) },
    };
    const realtime = { printTickets: vi.fn(), countPrintAgents: vi.fn().mockResolvedValue(0) };
    const svc = new PrintService(prisma as unknown as PrismaService, realtime as unknown as RealtimeService);
    const sendSpy = vi.spyOn(svc, 'sendToLanPrinter');

    const results = await svc.printOrder('out-1', 'ord-1', 'kitchen', 'agent');
    expect(results).toEqual([
      expect.objectContaining({
        stationId: 'kitchen',
        success: false,
        dispatchedVia: 'PRINT_AGENT',
        message: expect.stringMatching(/Tidak ada agen cetak lokal yang tersambung/),
      }),
    ]);
    expect(realtime.printTickets).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();

    const prevMode = process.env.PRINT_DISPATCH_MODE;
    process.env.PRINT_DISPATCH_MODE = 'agent';
    try {
      const testRes = await svc.testPrinter('out-1', 'kitchen');
      expect(testRes).toMatchObject({
        stationId: 'kitchen',
        success: false,
        dispatchedVia: 'PRINT_AGENT',
        message: expect.stringMatching(/Tidak ada agen cetak lokal yang tersambung/),
      });
      expect(realtime.printTickets).not.toHaveBeenCalled();
    } finally {
      if (prevMode === undefined) delete process.env.PRINT_DISPATCH_MODE;
      else process.env.PRINT_DISPATCH_MODE = prevMode;
    }
  });
});
