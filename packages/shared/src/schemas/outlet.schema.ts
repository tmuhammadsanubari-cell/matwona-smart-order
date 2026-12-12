import { z } from 'zod';

export const SERVICE_MODES = ['SELF_PICKUP_PAGER', 'TABLE_SERVICE'] as const;
export type ServiceMode = (typeof SERVICE_MODES)[number];

export const PRINTER_STATION_TYPES = ['BROWSER', 'NETWORK_LAN', 'BLUETOOTH'] as const;
export type PrinterStationType = (typeof PRINTER_STATION_TYPES)[number];

export const PRINTER_LAN_PORT = 9100;

/**
 * Validasi alamat IPv4 LAN privat RFC1918 (`192.168.x.x` atau `10.x.x.x` atau `172.16-31.x.x`).
 * Menolak loopback, cloud metadata (`169.254.x.x`), IP publik, dan hostname untuk mencegah SSRF/port scan.
 */
export function isPrivateLanIp(host: string): boolean {
  const trimmed = host.trim();
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(trimmed);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = octets as [number, number, number, number];
  if (a === 192 && b === 168) return true;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

/**
 * Validasi URL webhook WhatsApp eksternal: wajib HTTPS dan bukan alamat lokal/privat (anti-SSRF).
 */
export function isValidHttpsWebhookUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]') return false;
  if (hostname.endsWith('.local') || hostname.endsWith('.internal') || hostname.endsWith('.localhost')) return false;

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    const [a, b] = octets as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 192 && b === 168) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
  }
  // Tolak IPv6 literal lokal (fc00::/7, fe80::/10, ::1)
  if (hostname.startsWith('[') && /^\[(fc|fd|fe[89ab]|::1|::ffff:)/i.test(hostname)) return false;
  return true;
}

export const printerStationSchema = z
  .object({
    id: z.string().trim().min(1).max(40),
    name: z.string().trim().min(1).max(60),
    type: z.enum(PRINTER_STATION_TYPES),
    host: z.string().trim().max(100).nullable().optional(),
    port: z.number().int().min(1).max(65535).nullable().optional(),
    brand: z.string().trim().max(60).nullable().optional(),
    isActive: z.boolean().default(true),
  })
  .superRefine((station, ctx) => {
    if (station.type !== 'NETWORK_LAN') return;
    if (station.host && !isPrivateLanIp(station.host)) {
      ctx.addIssue({
        code: 'custom',
        path: ['host'],
        message: 'IP printer LAN harus berupa alamat IP privat (192.168.x.x, 10.x.x.x, atau 172.16–31.x.x).',
      });
    }
    if (station.port != null && station.port !== PRINTER_LAN_PORT) {
      ctx.addIssue({
        code: 'custom',
        path: ['port'],
        message: `Port printer LAN ESC/POS dibatasi ke ${PRINTER_LAN_PORT}.`,
      });
    }
  });
export type PrinterStationConfig = z.infer<typeof printerStationSchema>;

export const DEFAULT_PRINTER_STATIONS: PrinterStationConfig[] = [
  { id: 'cashier', name: 'Kasir Depan', type: 'BROWSER', brand: 'Generic Bluetooth / USB', isActive: true },
  { id: 'kitchen', name: 'Dapur (Kitchen)', type: 'NETWORK_LAN', host: '192.168.1.200', port: 9100, brand: 'Silicon LAN', isActive: true },
  { id: 'bar', name: 'Bar & Minuman', type: 'BLUETOOTH', brand: 'Bluetooth Depan', isActive: true },
];

export const outletSettingsUpdateSchema = z
  .object({
    qrisEnabled: z.boolean(),
    serviceMode: z.enum(SERVICE_MODES),
    stockReminderHours: z.array(z.number().int().min(0).max(23)).max(12),
    telegramBotToken: z.string().trim().max(200).nullable(),
    telegramChatId: z.string().trim().max(64).nullable(),
    whatsappWebhookUrl: z
      .string()
      .trim()
      .max(500)
      .refine((v) => v === '' || isValidHttpsWebhookUrl(v), {
        message: 'URL webhook WhatsApp harus menggunakan HTTPS publik yang valid.',
      })
      .nullable(),
    printerStations: z.array(printerStationSchema).max(10),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada pengaturan yang diubah');
export type OutletSettingsUpdateInput = z.infer<typeof outletSettingsUpdateSchema>;

export interface OutletSettingsDto {
  id: string;
  slug: string;
  name: string;
  qrisEnabled: boolean;
  serviceMode: ServiceMode;
  stockReminderHours: number[];
  telegramBotTokenConfigured: boolean;
  telegramBotTokenMasked: string | null;
  telegramChatId: string | null;
  /** Disamarkan untuk keamanan (tidak mengembalikan token mentah di URL). */
  whatsappWebhookUrl: string | null;
  whatsappWebhookUrlConfigured: boolean;
  whatsappWebhookUrlMasked: string | null;
  printerStations: PrinterStationConfig[];
}

/** Informasi publik outlet untuk landing page & menu digital (tanpa kredensial/rahasia). */
export interface PublicOutletInfoDto {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  address: string;
  phoneWhatsapp: string | null;
  latitude: number | null;
  longitude: number | null;
  openingHours: Record<string, unknown>;
  socialLinks: Record<string, unknown> | null;
  qrisEnabled: boolean;
  serviceMode: ServiceMode;
}

export interface SplitPrintTicket {
  stationId: string;
  stationName: string;
  type: PrinterStationType;
  host?: string | null;
  port?: number | null;
  orderCode: string;
  table: string;
  pagerNumber?: string | null;
  customerName: string;
  createdAt: string;
  paymentMethod: 'QRIS' | 'CASHIER';
  paymentStatus: string;
  serviceMode: ServiceMode;
  subtotalAmount?: number;
  discountAmount?: number;
  totalAmount?: number;
  items: Array<{
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    note: string | null;
    categoryName: string;
  }>;
  plainText: string;
  /** Peringatan opsional, mis. bila item dialihkan dari stasiun printer yang sedang nonaktif (#139). */
  warning?: string;
}

export interface PrintStationResult {
  stationId: string;
  stationName: string;
  type: PrinterStationType;
  success: boolean;
  message: string;
  dispatchedVia?: 'DIRECT_LAN' | 'PRINT_AGENT' | 'BROWSER';
}
