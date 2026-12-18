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

export const landingStepSchema = z.object({
  title: z.string().trim().min(1, 'Judul wajib diisi').max(80),
  text: z.string().trim().min(1, 'Deskripsi wajib diisi').max(260),
});

export const landingStoryPartSchema = z.object({
  word: z.string().trim().min(1, 'Kata wajib diisi').max(30),
  text: z.string().trim().min(1, 'Penjelasan wajib diisi').max(260),
});

export const landingFaqSchema = z.object({
  question: z.string().trim().min(1, 'Pertanyaan wajib diisi').max(160),
  answer: z.string().trim().min(1, 'Jawaban wajib diisi').max(500),
});

const safePublicUrl = (v: string) => {
  const t = v.trim();
  if (!t) return true;
  if (t.startsWith('/') && !t.startsWith('//')) return true;
  try {
    const parsed = new URL(t);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
};

const safeHttpsOnly = (v: string) => {
  const t = v.trim();
  if (!t) return true;
  try {
    const parsed = new URL(t);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

/** Konten landing page publik yang bisa diubah admin outlet (FR-012). */
export const landingContentSchema = z.object({
  outletName: z.string().trim().min(2, 'Nama outlet minimal 2 karakter').max(100),
  heroKicker: z.string().trim().min(1).max(120),
  heroTitle: z.string().trim().min(2, 'Judul hero minimal 2 karakter').max(120),
  tagline: z.string().trim().min(2).max(150),
  description: z.string().trim().min(10, 'Deskripsi minimal 10 karakter').max(500),
  heroImageUrl: z
    .string()
    .trim()
    .max(500)
    .refine(safePublicUrl, 'URL foto hero harus berupa path lokal (/...) atau URL HTTP(S) yang valid.'),
  heroImageAlt: z.string().trim().min(2).max(150),
  infoStripNote: z.string().trim().min(1).max(100),
  openingHoursLabel: z.string().trim().min(3).max(40),
  address: z.string().trim().min(5).max(300),
  shortAddress: z.string().trim().min(3).max(120),
  locationHeading: z.string().trim().min(2).max(80),
  locationNote: z.string().trim().max(200),
  whatsappNumber: z.string().trim().min(8, 'Nomor WhatsApp tidak valid').max(25),
  whatsappDisplay: z.string().trim().min(6).max(30),
  whatsappMessage: z.string().trim().max(240),
  mapsUrl: z.string().trim().max(500).refine(safeHttpsOnly, 'Tautan Google Maps harus HTTPS valid.'),
  mapsEmbedUrl: z
    .string()
    .trim()
    .max(600)
    .refine(
      (v) => !v || (safeHttpsOnly(v) && /^https:\/\/(www\.)?google\.com\/maps/i.test(v)),
      'Embed peta harus berasal dari https://www.google.com/maps.',
    ),
  instagramHandle: z.string().trim().max(60),
  instagramUrl: z.string().trim().max(300).refine(safeHttpsOnly, 'URL Instagram harus HTTPS valid.'),
  tiktokHandle: z.string().trim().max(60).optional().default(''),
  tiktokUrl: z.string().trim().max(300).refine(safeHttpsOnly, 'URL TikTok harus HTTPS valid.').optional().default(''),
  menuBoardKicker: z.string().trim().min(1).max(60).optional().default('MENU FAVORIT'),
  menuBoardHeading: z.string().trim().min(2).max(80).optional().default('Papan menu'),
  featuredCategoryIds: z.array(z.string().trim().min(1).max(80)).max(6).optional().default([]),
  hideUnavailableOnLanding: z.boolean().optional().default(false),
  orderHeading: z.string().trim().min(2).max(80),
  orderSteps: z.array(landingStepSchema).min(1).max(6),
  storyHeading: z.string().trim().min(2).max(80),
  nameStory: z.array(landingStoryPartSchema).min(1).max(6),
  kitchenStandards: z.array(landingStepSchema).min(1).max(8),
  faqs: z.array(landingFaqSchema).min(1).max(12),
});

export type LandingContentDto = z.infer<typeof landingContentSchema>;
export const landingContentUpdateSchema = landingContentSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan konten landing page.');
export type LandingContentUpdateInput = z.infer<typeof landingContentUpdateSchema>;

export const DEFAULT_LANDING_CONTENT: LandingContentDto = {
  outletName: 'Matwona',
  heroKicker: 'DAPUR TERBUKA · PALASARI 22, BANDUNG',
  heroTitle: 'Simply, makan tuna.',
  tagline: 'Two worlds. One table. Simply, makan.',
  description:
    'Tuna kualitas ekspor dan ayam kampung, dimasak dekat dengan orang yang memakannya. Rasa warung langganan, harga sehari-hari.',
  heroImageUrl: '/menu/tuna-matah-reguler-hero.webp',
  heroImageAlt: 'Matwona Sambal Matah Reguler',
  infoStripNote: 'Pesan lewat QR di meja',
  openingHoursLabel: '11.00–21.00',
  address: 'Jl. Palasari No. 22, Malabar, Kec. Lengkong, Kota Bandung 40262',
  shortAddress: 'Jl. Palasari No. 22, Bandung',
  locationHeading: 'Mampir, yuk.',
  locationNote: 'Cari papan hijau bertulisan Matwona.',
  whatsappNumber: '6285139839347',
  whatsappDisplay: '+62 851-3983-9347',
  whatsappMessage: 'Halo Matwona, saya mau tanya info menu dan lokasi',
  mapsUrl: 'https://share.google/PHQMnkG4VfUNKFSx1',
  mapsEmbedUrl: 'https://www.google.com/maps?q=Matwona%2C%20Jl.%20Palasari%20No.%2022%2C%20Bandung&output=embed',
  instagramHandle: '@matwona_',
  instagramUrl: 'https://www.instagram.com/matwona_/',
  tiktokHandle: '',
  tiktokUrl: '',
  menuBoardKicker: 'MENU FAVORIT',
  menuBoardHeading: 'Papan menu',
  featuredCategoryIds: [],
  hideUnavailableOnLanding: false,
  orderHeading: 'Duduk, scan, makan.',
  orderSteps: [
    { title: 'Scan QR di meja', text: 'Pilih menu dan ukuran langsung dari HP kamu.' },
    { title: 'Bayar di kasir', text: 'Ambil pager sambil menunggu pesanan dimasak.' },
    { title: 'Ambil saat pager bunyi', text: 'Pesananmu siap diambil di dapur terbuka.' },
  ],
  storyHeading: 'Kenapa Ma-Two-Na?',
  nameStory: [
    { word: 'Ma', text: 'Makan. Hangat dan akrab, seperti warung langganan dekat rumah.' },
    { word: 'Two', text: 'Dua dunia: tuna dari laut dan ayam kampung dari darat, di satu meja.' },
    { word: 'Twona', text: 'Olahan tuna untuk sehari-hari: segar, tinggi protein, harga terjangkau.' },
  ],
  kitchenStandards: [
    { title: 'Tuna segar di atas es', text: 'Dipotong setiap pagi dari pemasok ekspor.' },
    { title: 'Panggangan arang', text: 'Aroma asap yang meresap ke serat daging.' },
    { title: 'Sambal ulek dadakan', text: 'Matah serai dan dabu-dabu diracik tiap sesi.' },
    { title: 'Telur barendo panas', text: 'Digoreng saat pesananmu masuk.' },
  ],
  faqs: [
    {
      question: 'Di mana lokasi outlet Matwona Bandung?',
      answer: 'Matwona berlokasi di Jl. Palasari No. 22, Malabar, Kec. Lengkong, Kota Bandung, Jawa Barat 40262.',
    },
    {
      question: 'Jam berapa Matwona Bandung buka?',
      answer: 'Matwona buka setiap hari Senin sampai Minggu, mulai pukul 11.00 hingga 21.00 WIB.',
    },
    {
      question: 'Menu andalan apa saja yang ada di Matwona?',
      answer:
        'Menu favorit kami antara lain olahan tuna segar kualitas ekspor (Sambal Matah, Sambal Dabu-Dabu, Lada Hitam), Bakmie Tuna dan Ayam Kampung, Paket Nasi Telur Barendo, serta aneka kopi dan minuman mulai Rp 13.000 per porsi.',
    },
    {
      question: 'Bagaimana cara memesan di Matwona?',
      answer:
        'Datang langsung ke outlet kami di Jl. Palasari No. 22, scan kode QR yang ada di meja untuk memilih menu, lalu bayar di kasir sambil mengambil pager.',
    },
  ],
};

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
  landingContent?: LandingContentDto;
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
