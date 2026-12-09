import net from 'node:net';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  DEFAULT_PRINTER_STATIONS,
  ErrorCode,
  formatRupiah,
  isPrivateLanIp,
  PRINTER_LAN_PORT,
} from 'shared';
import type {
  PrintableStationTicket,
  PrinterStationConfig,
  PrintStationResult,
  PrintTicketTrigger,
  ServiceMode,
  SplitPrintTicket,
} from 'shared';
import { AppException } from '../../common/app.exception.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { orderInclude, type OrderWithItems } from './order.mapper.js';

export type OrderWithStationItems = Omit<OrderWithItems, 'items'> & {
  items: Array<
    OrderWithItems['items'][number] & {
      menuItem: { category: { name: string; printerStation: string } };
    }
  >;
};

export type PrintDispatchMode = 'auto' | 'direct' | 'agent';

const SEPARATOR = '================================';
const DASHES = '--------------------------------';

function validateLanTarget(host: string | null | undefined, port: number | null | undefined): string | null {
  if (!host?.trim()) return 'IP Address printer LAN belum diatur.';
  if (!isPrivateLanIp(host)) {
    return `IP printer "${host}" ditolak: hanya alamat LAN privat (192.168.x.x, 10.x.x.x, 172.16–31.x.x) yang diizinkan.`;
  }
  const effectivePort = port ?? PRINTER_LAN_PORT;
  if (effectivePort !== PRINTER_LAN_PORT) {
    return `Port printer ${effectivePort} ditolak: printer LAN ESC/POS dibatasi ke port ${PRINTER_LAN_PORT}.`;
  }
  return null;
}

/**
 * Layanan cetak struk kasir & split ticket per station dapur/bar (FR-024, S3-13, S3-20, S3-21).
 * Mendukung cetak langsung TCP LAN (port 9100, IP privat) dan relay Socket.IO ke agen cetak lokal.
 */
@Injectable()
export class PrintService {
  private readonly logger = new Logger('PrintService');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(RealtimeService) private readonly realtime?: RealtimeService,
  ) {}

  async getSplitTickets(outletId: string, orderId: string): Promise<SplitPrintTicket[]> {
    const [outlet, order] = await Promise.all([
      this.prisma.outlet.findUniqueOrThrow({ where: { id: outletId } }),
      this.prisma.order.findFirst({
        where: { id: orderId, outletId },
        include: {
          table: orderInclude.table,
          items: {
            orderBy: { createdAt: 'asc' },
            include: {
              menuItem: {
                select: {
                  category: { select: { name: true, printerStation: true } },
                },
              },
            },
          },
        },
      }),
    ]);

    if (!order) throw new AppException(ErrorCode.NOT_FOUND, 'Pesanan tidak ditemukan.');

    const stations = this.resolveStations(outlet.printerStations);
    return buildSplitTickets(
      order,
      stations,
      outlet.name,
      outlet.address,
      (outlet.serviceMode as ServiceMode) || 'SELF_PICKUP_PAGER',
    );
  }

  async printOrder(
    outletId: string,
    orderId: string,
    stationId?: string,
    mode: PrintDispatchMode = 'auto',
  ): Promise<PrintStationResult[]> {
    const tickets = await this.getSplitTickets(outletId, orderId);
    const targets = stationId ? tickets.filter((t) => t.stationId === stationId) : tickets;

    if (targets.length === 0) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Tiket untuk station printer tersebut tidak ditemukan pada pesanan ini.');
    }

    const useAgent = mode === 'agent' || (mode === 'auto' && process.env.PRINT_DISPATCH_MODE === 'agent');

    if (useAgent && this.realtime) {
      const printable = targets.map(withEscPosBase64);
      this.realtime.printTickets(outletId, {
        orderId,
        orderCode: targets[0]!.orderCode,
        trigger: 'MANUAL',
        tickets: printable,
        triggeredAt: new Date().toISOString(),
      });
    }

    const results: PrintStationResult[] = [];
    for (const ticket of targets) {
      if (ticket.type !== 'NETWORK_LAN') {
        results.push({
          stationId: ticket.stationId,
          stationName: ticket.stationName,
          type: ticket.type,
          success: true,
          dispatchedVia: 'BROWSER',
          message: 'Siap dicetak lewat dialog browser / printer Bluetooth perangkat kasir.',
        });
        continue;
      }

      const hostErr = validateLanTarget(ticket.host, ticket.port);
      if (hostErr) {
        results.push({
          stationId: ticket.stationId,
          stationName: ticket.stationName,
          type: ticket.type,
          success: false,
          message: `${ticket.stationName}: ${hostErr}`,
        });
        continue;
      }

      if (useAgent && this.realtime) {
        results.push({
          stationId: ticket.stationId,
          stationName: ticket.stationName,
          type: ticket.type,
          success: true,
          dispatchedVia: 'PRINT_AGENT',
          message: `Tiket dikirim ke agen cetak lokal (${ticket.host}:${ticket.port ?? PRINTER_LAN_PORT}).`,
        });
        continue;
      }

      const buf = encodeEscPosTicket(ticket);
      const sent = await this.sendToLanPrinter(ticket.host!, ticket.port ?? PRINTER_LAN_PORT, buf);
      results.push({
        stationId: ticket.stationId,
        stationName: ticket.stationName,
        type: ticket.type,
        success: sent.ok,
        dispatchedVia: 'DIRECT_LAN',
        message: sent.message,
      });
    }
    return results;
  }

  /**
   * Pancarkan cetak otomatis tiket station saat pesanan lunas (SELF_PICKUP_PAGER) atau
   * dikonfirmasi (TABLE_SERVICE). Non-blocking: kegagalan hanya dicatat di log (FR-024, S3-21).
   */
  async dispatchAutoPrint(
    outletId: string,
    orderId: string,
    trigger: Extract<PrintTicketTrigger, 'AUTO_PAID' | 'AUTO_CONFIRMED'>,
  ): Promise<void> {
    try {
      const tickets = await this.getSplitTickets(outletId, orderId);
      if (!tickets.length) return;

      const printable = tickets.map(withEscPosBase64);
      this.realtime?.printTickets(outletId, {
        orderId,
        orderCode: tickets[0]!.orderCode,
        trigger,
        tickets: printable,
        triggeredAt: new Date().toISOString(),
      });

      if (process.env.PRINT_AUTO_DIRECT_LAN === 'true') {
        for (const ticket of tickets) {
          if (ticket.type !== 'NETWORK_LAN') continue;
          const hostErr = validateLanTarget(ticket.host, ticket.port);
          if (hostErr) {
            this.logger.warn(`Auto-print ${ticket.orderCode} [${ticket.stationId}] dilewati: ${hostErr}`);
            continue;
          }
          const res = await this.sendToLanPrinter(
            ticket.host!,
            ticket.port ?? PRINTER_LAN_PORT,
            encodeEscPosTicket(ticket),
          );
          if (!res.ok) {
            this.logger.warn(`Auto-print ${ticket.orderCode} [${ticket.stationId}] gagal: ${res.message}`);
          }
        }
      }
    } catch (err) {
      this.logger.warn(`Gagal memicu auto-print untuk order ${orderId}: ${(err as Error)?.message ?? err}`);
    }
  }

  async testPrinter(outletId: string, stationId: string): Promise<PrintStationResult> {
    const outlet = await this.prisma.outlet.findUniqueOrThrow({ where: { id: outletId } });
    const stations = this.resolveStations(outlet.printerStations);
    const station = stations.find((s) => s.id === stationId);
    if (!station) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Konfigurasi printer station tidak ditemukan.');
    }

    if (station.type !== 'NETWORK_LAN') {
      return {
        stationId: station.id,
        stationName: station.name,
        type: station.type,
        success: true,
        dispatchedVia: 'BROWSER',
        message: `Station "${station.name}" menggunakan mode browser/Bluetooth (cetak via tombol Cetak Struk di kasir).`,
      };
    }

    const hostErr = validateLanTarget(station.host, station.port);
    if (hostErr) {
      return {
        stationId: station.id,
        stationName: station.name,
        type: station.type,
        success: false,
        message: hostErr,
      };
    }

    const effectivePort = station.port ?? PRINTER_LAN_PORT;
    const testTicket: SplitPrintTicket = {
      stationId: station.id,
      stationName: station.name,
      type: station.type,
      host: station.host,
      port: effectivePort,
      orderCode: 'TEST-PRINTER',
      table: 'UJI',
      customerName: 'Tes Koneksi LAN',
      createdAt: new Date().toISOString(),
      paymentMethod: 'CASHIER',
      paymentStatus: 'PAID',
      serviceMode: 'SELF_PICKUP_PAGER',
      items: [
        {
          name: `Tes Koneksi ${station.name}`,
          quantity: 1,
          unitPrice: 0,
          lineTotal: 0,
          note: `${station.brand ?? 'Thermal'} · ${station.host}:${effectivePort}`,
          categoryName: 'Sistem',
        },
      ],
      plainText: [
        SEPARATOR,
        `   TEST PRINTER: ${station.name.toUpperCase()}`,
        SEPARATOR,
        `Merek : ${station.brand ?? 'Generic ESC/POS'}`,
        `Host  : ${station.host}:${effectivePort}`,
        `Waktu : ${new Date().toLocaleString('id-ID')}`,
        DASHES,
        'Printer LAN terhubung dengan baik.',
        SEPARATOR,
      ].join('\n'),
    };

    if (process.env.PRINT_DISPATCH_MODE === 'agent' && this.realtime) {
      this.realtime.printTickets(outletId, {
        orderId: 'test',
        orderCode: 'TEST-PRINTER',
        trigger: 'TEST',
        tickets: [withEscPosBase64(testTicket)],
        triggeredAt: new Date().toISOString(),
      });
      return {
        stationId: station.id,
        stationName: station.name,
        type: station.type,
        success: true,
        dispatchedVia: 'PRINT_AGENT',
        message: `Tiket tes dikirim ke agen cetak lokal (${station.host}:${effectivePort}).`,
      };
    }

    const res = await this.sendToLanPrinter(station.host!, effectivePort, encodeEscPosTicket(testTicket));
    return {
      stationId: station.id,
      stationName: station.name,
      type: station.type,
      success: res.ok,
      dispatchedVia: 'DIRECT_LAN',
      message: res.message,
    };
  }

  resolveStations(raw: unknown): PrinterStationConfig[] {
    if (Array.isArray(raw) && raw.length > 0) {
      return raw as PrinterStationConfig[];
    }
    return DEFAULT_PRINTER_STATIONS;
  }

  async sendToLanPrinter(
    host: string,
    port: number,
    data: Buffer,
    timeoutMs = 2500,
  ): Promise<{ ok: boolean; message: string }> {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      let settled = false;

      const finish = (ok: boolean, message: string) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve({ ok, message });
      };

      socket.setTimeout(timeoutMs);
      socket.once('timeout', () => {
        finish(false, `Timeout menghubungi printer ${host}:${port}. Pastikan printer menyala & satu jaringan LAN.`);
      });
      socket.once('error', (err) => {
        this.logger.warn(`Printer LAN ${host}:${port} error: ${err.message}`);
        finish(false, `Gagal terhubung ke printer ${host}:${port} (${err.message}).`);
      });

      socket.connect(port, host, () => {
        socket.write(data, (writeErr) => {
          if (writeErr) {
            finish(false, `Gagal mengirim data ESC/POS ke ${host}:${port}: ${writeErr.message}`);
          } else {
            socket.end(() => finish(true, `Struk berhasil dikirim ke printer LAN ${host}:${port}.`));
          }
        });
      });
    });
  }
}

export function withEscPosBase64(ticket: SplitPrintTicket): PrintableStationTicket {
  return {
    ...ticket,
    escPosBase64: encodeEscPosTicket(ticket).toString('base64'),
  };
}

export function buildSplitTickets(
  order: OrderWithStationItems,
  stations: PrinterStationConfig[],
  outletName: string,
  outletAddress: string,
  serviceMode: ServiceMode,
): SplitPrintTicket[] {
  const stationById = new Map(stations.map((s) => [s.id, s]));
  const tableLabel = order.table?.label ?? '-';
  const pagerNumber = order.pagerNumber ?? null;
  const timeStr = new Date(order.createdAt).toLocaleString('id-ID');

  const cashierStation = stationById.get('cashier') ?? DEFAULT_PRINTER_STATIONS[0]!;
  const mappedItems = order.items.map((it) => ({
    name: it.itemNameSnapshot,
    quantity: it.quantity,
    unitPrice: it.unitPrice,
    lineTotal: it.lineTotal,
    note: it.note,
    categoryName: it.menuItem?.category?.name ?? 'Lainnya',
    stationId: it.menuItem?.category?.printerStation ?? 'kitchen',
  }));

  const cashierLines = [
    SEPARATOR,
    `         ${outletName.toUpperCase()}`,
    `    ${outletAddress}`,
    SEPARATOR,
    `Order  : ${order.orderCode}`,
    `Meja   : ${tableLabel}`,
    ...(pagerNumber ? [`Pager  : ${pagerNumber}`] : []),
    `Waktu  : ${timeStr}`,
    `Nama   : ${order.customerName}`,
    DASHES,
    ...mappedItems.map(
      (it) =>
        `${it.quantity}x ${it.name}\n   @${formatRupiah(it.unitPrice)} = ${formatRupiah(it.lineTotal)}` +
        (it.note ? `\n   (Catatan: ${it.note})` : ''),
    ),
    DASHES,
    `Subtotal   : ${formatRupiah(order.subtotalAmount)}`,
    ...(order.discountAmount > 0 ? [`Diskon     : -${formatRupiah(order.discountAmount)}`] : []),
    `TOTAL      : ${formatRupiah(order.totalAmount)}`,
    `Pembayaran : ${order.paymentMethod === 'CASHIER' ? 'KASIR' : 'QRIS'} (${order.paymentStatus})`,
    ...(serviceMode === 'SELF_PICKUP_PAGER' ? ['Layanan    : Self Pick-up (Ambil Pager)'] : []),
    SEPARATOR,
    ' Terima Kasih Atas Kunjungan Anda',
    SEPARATOR,
  ];

  const tickets: SplitPrintTicket[] = [
    {
      stationId: cashierStation.id,
      stationName: cashierStation.name,
      type: cashierStation.type,
      host: cashierStation.host,
      port: cashierStation.port,
      orderCode: order.orderCode,
      table: tableLabel,
      ...(pagerNumber !== null ? { pagerNumber } : {}),
      customerName: order.customerName,
      createdAt: order.createdAt.toISOString(),
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      serviceMode,
      subtotalAmount: order.subtotalAmount,
      discountAmount: order.discountAmount,
      totalAmount: order.totalAmount,
      items: mappedItems.map(({ stationId: _s, ...rest }) => rest),
      plainText: cashierLines.join('\n'),
    },
  ];

  // Kelompokkan item ke masing-masing station non-kasir (Kitchen, Bar, dll.)
  const byStation = new Map<string, typeof mappedItems>();
  for (const item of mappedItems) {
    if (item.stationId === 'cashier') continue;
    const list = byStation.get(item.stationId) ?? [];
    list.push(item);
    byStation.set(item.stationId, list);
  }

  for (const [stId, stationItems] of byStation.entries()) {
    const stationCfg = stationById.get(stId) ?? {
      id: stId,
      name: stId === 'bar' ? 'Bar & Minuman' : 'Dapur (Kitchen)',
      type: 'BROWSER' as const,
      isActive: true,
    };
    if (!stationCfg.isActive) continue;

    const prepLines = [
      SEPARATOR,
      `  [TIKET ${stationCfg.name.toUpperCase()}]`,
      SEPARATOR,
      `MEJA   : ${tableLabel}   (${order.customerName})`,
      ...(pagerNumber ? [`PAGER  : ${pagerNumber}`] : []),
      `ORDER  : ${order.orderCode}`,
      `WAKTU  : ${timeStr}`,
      DASHES,
      ...stationItems.flatMap((it) => [
        `${it.quantity}x ${it.name.toUpperCase()}`,
        ...(it.note ? [`   >> CATATAN: ${it.note}`] : []),
      ]),
      SEPARATOR,
    ];

    tickets.push({
      stationId: stationCfg.id,
      stationName: stationCfg.name,
      type: stationCfg.type,
      host: stationCfg.host,
      port: stationCfg.port,
      orderCode: order.orderCode,
      table: tableLabel,
      ...(pagerNumber !== null ? { pagerNumber } : {}),
      customerName: order.customerName,
      createdAt: order.createdAt.toISOString(),
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      serviceMode,
      items: stationItems.map(({ stationId: _s, ...rest }) => rest),
      plainText: prepLines.join('\n'),
    });
  }

  return tickets;
}

/** Generate perintah biner ESC/POS standar (kompatibel Silicon / Epson / Generic 58mm & 80mm). */
export function encodeEscPosTicket(ticket: SplitPrintTicket): Buffer {
  const ESC = 0x1b;
  const GS = 0x1d;
  const headerLine = ticket.pagerNumber
    ? `MEJA ${sanitizeAscii(ticket.table)} | PAGER ${sanitizeAscii(ticket.pagerNumber)}\n`
    : `MEJA ${sanitizeAscii(ticket.table)}\n`;
  const chunks: Buffer[] = [
    Buffer.from([ESC, 0x40]), // Initialize printer
    Buffer.from([ESC, 0x61, 0x01]), // Center align
    Buffer.from([GS, 0x21, 0x11]), // Double width + height
    Buffer.from(`${sanitizeAscii(ticket.stationName.toUpperCase())}\n`, 'ascii'),
    Buffer.from(headerLine, 'ascii'),
    Buffer.from([GS, 0x21, 0x00]), // Normal font
    Buffer.from([ESC, 0x61, 0x00]), // Left align
    Buffer.from(`${sanitizeAscii(ticket.plainText)}\n\n\n`, 'ascii'),
    Buffer.from([GS, 0x56, 0x42, 0x00]), // Partial paper cut
  ];
  return Buffer.concat(chunks);
}

const sanitizeAscii = (text: string) =>
  text
    .replaceAll('×', 'x')
    .replaceAll('—', '-')
    .replaceAll('–', '-')
    .replaceAll('·', '|')
    .replace(/[^\x20-\x7E\n]/g, '');
