import { z } from 'zod';

// Sumber: PRD 2.2.10 (FR-013, FR-014, S3-26) & tabel pos_column_mappings / pos_sync_logs (4.2)

/** Field produk Smart Order yang bisa menjadi tujuan kolom CSV Olsera (termasuk varian S3-26). */
export const POS_PRODUCT_FIELDS = [
  'externalId',
  'sku',
  'name',
  'categoryName',
  'price',
  'stock',
  'isActive',
  'variantGroup',
  'variantLabel',
  'spiceLevel',
] as const;
export type PosProductField = (typeof POS_PRODUCT_FIELDS)[number];
export const POS_PRODUCT_TARGET_FIELDS = POS_PRODUCT_FIELDS;
export type PosProductTargetField = PosProductField;

/** Field yang wajib dipetakan agar satu baris CSV bisa menjadi produk. */
export const POS_REQUIRED_PRODUCT_FIELDS = ['name', 'price'] as const satisfies readonly PosProductField[];

export const POS_PRODUCT_FIELD_LABEL: Record<PosProductField, string> = {
  externalId: 'ID Produk Olsera',
  sku: 'SKU',
  name: 'Nama',
  categoryName: 'Kategori',
  price: 'Harga',
  stock: 'Stok',
  isActive: 'Status Aktif',
  variantGroup: 'Grup Varian',
  variantLabel: 'Label Varian',
  spiceLevel: 'Level Pedas',
};

export const POS_TRANSACTION_TARGET_FIELDS = [
  'externalRef',
  'occurredAt',
  'name',
  'sku',
  'externalProductId',
  'quantity',
  'unitPrice',
  'discountAmount',
  'total',
  'paymentMethod',
] as const;
export type PosTransactionTargetField = (typeof POS_TRANSACTION_TARGET_FIELDS)[number];

export const POS_MAPPING_ENTITIES = ['PRODUCT', 'HISTORY_IMPORT'] as const;
export type PosMappingEntity = (typeof POS_MAPPING_ENTITIES)[number];

/**
 * Pemetaan `{ "Nama Produk": "name" }`: kunci = judul kolom CSV (dicocokkan tanpa beda huruf besar/kecil),
 * nilai = field tujuan, atau "" untuk kolom yang sengaja diabaikan.
 */
export const posColumnMappingSchema = z
  .record(
    z.string().trim().min(1, 'Nama kolom CSV wajib diisi').max(100),
    z.union([z.enum(POS_PRODUCT_FIELDS), z.literal('')]),
  )
  .refine((mapping) => Object.keys(mapping).length <= 200, 'Pemetaan maksimal 200 kolom');
export type PosColumnMapping = z.infer<typeof posColumnMappingSchema>;

const allPosTargetFields = new Set<string>([...POS_PRODUCT_FIELDS, ...POS_TRANSACTION_TARGET_FIELDS, '']);

/** PUT /pos-sync/mapping (mendukung PRODUCT maupun HISTORY_IMPORT, nilai "" = abaikan kolom). */
export const savePosMappingSchema = z.object({
  entity: z.enum(POS_MAPPING_ENTITIES).default('PRODUCT'),
  mapping: z
    .record(
      z.string().trim().min(1, 'Nama kolom CSV wajib diisi').max(100),
      z
        .string()
        .trim()
        .refine((v) => allPosTargetFields.has(v), 'Target kolom sinkronisasi tidak dikenali'),
    )
    .refine((mapping) => Object.keys(mapping).length <= 200, 'Pemetaan maksimal 200 kolom'),
});
export type SavePosMappingInput = z.infer<typeof savePosMappingSchema>;

export const applyPosSyncSchema = z.object({
  logId: z.uuid('logId harus berupa UUID yang valid'),
});
export type ApplyPosSyncInput = z.infer<typeof applyPosSyncSchema>;

const isoDateOrDateTime = z
  .string()
  .trim()
  .refine(
    (v) =>
      /^\d{4}-\d{2}-\d{2}$/.test(v) ||
      (!Number.isNaN(Date.parse(v)) && /^\d{4}-\d{2}-\d{2}T/.test(v)),
    'Format tanggal harus YYYY-MM-DD atau ISO 8601',
  );

export const exportTransactionsQuerySchema = z
  .object({
    from: isoDateOrDateTime.optional(),
    to: isoDateOrDateTime.optional(),
  })
  .refine(
    (v) => {
      if (!v.from || !v.to) return true;
      const a = /^\d{4}-\d{2}-\d{2}$/.test(v.from) ? Date.parse(`${v.from}T00:00:00+07:00`) : Date.parse(v.from);
      const b = /^\d{4}-\d{2}-\d{2}$/.test(v.to) ? Date.parse(`${v.to}T23:59:59.999+07:00`) : Date.parse(v.to);
      return a <= b;
    },
    {
      message: 'Tanggal awal harus sebelum atau sama dengan tanggal akhir',
      path: ['to'],
    },
  );
export type ExportTransactionsQuery = z.infer<typeof exportTransactionsQuerySchema>;

export const posTemplateQuerySchema = z.object({
  entity: z.enum(['product', 'transaction']).default('product'),
});
export type PosTemplateQuery = z.infer<typeof posTemplateQuerySchema>;

/** Kolom CSV ekspor transaksi (PRD 2.2.10). */
export const POS_EXPORT_COLUMNS = [
  'kode_pesanan',
  'tanggal',
  'meja',
  'item',
  'sku',
  'qty',
  'harga',
  'diskon',
  'total',
  'metode_bayar',
  'status_bayar',
] as const;

const normalizeHeader = (header: string) => header.trim().toLowerCase().replace(/_/g, ' ');

/** Kolom laporan penjualan yang menyimpan jumlah terjual (bukan stok menu). */
export const isSoldQtyHeader = (header: string) => normalizeHeader(header) === 'sold qty';

/** Laporan Olsera "Penjualan berdasarkan SKU": total penjualan per produk, bukan master produk. */
export function isOlseraSalesReport(headers: readonly string[]): boolean {
  const normalized = headers.map(normalizeHeader);
  return normalized.includes('sold qty') && normalized.includes('subtotal sales amount');
}

export type PosSyncChange =
  | { field: 'name'; from: string; to: string }
  | { field: 'category'; from: string; to: string }
  | { field: 'price'; from: number; to: number }
  | { field: 'stock'; from: number | null; to: number | null }
  | { field: 'availability'; from: boolean; to: boolean }
  | { field: 'variantGroup'; from: string | null; to: string | null }
  | { field: 'variantLabel'; from: string | null; to: string | null }
  | { field: 'spiceLevel'; from: string | null; to: string | null };

/** Satu baris pratinjau impor produk. */
export interface PosSyncDiffRow {
  name: string;
  categoryName?: string;
  sku?: string;
  variantGroup?: string | null;
  variantLabel?: string | null;
  spiceLevel?: string | null;
  status: 'new' | 'changed' | 'unchanged';
  /** true bila cocok dengan menu terarsip yang akan diaktifkan kembali saat diterapkan (#138). */
  willUnarchive?: boolean;
  oldPrice?: number;
  newPrice: number;
  /** Field yang akan berubah bila diterapkan (hanya untuk status "changed"). */
  changes?: PosSyncChange[];
}

export interface PosSyncRowError {
  row: number;
  reason: string;
}

export interface PosSyncMissingItem {
  id: string;
  name: string;
  sku: string | null;
  categoryName: string;
}

/** Respons POST /pos-sync/preview. */
export interface PosSyncPreviewDto {
  logId: string;
  fileName?: string;
  summary: {
    newCount: number;
    changedCount: number;
    unchangedCount: number;
    /** Jumlah baris yang cocok dengan menu terarsip dan akan diaktifkan kembali saat diterapkan (#138). */
    reactivatedCount?: number;
    missingCount?: number;
    errorCount: number;
  };
  diff: PosSyncDiffRow[];
  /** Item aktif di Smart Order yang tidak ada di file unggahan (tidak dihapus, untuk ditinjau admin). */
  missingItems?: PosSyncMissingItem[];
  errors: PosSyncRowError[];
  /** Peringatan tingkat file, mis. file ternyata laporan penjualan. */
  warnings?: string[];
}

export type PosSyncStatus = 'PREVIEW' | 'SUCCESS' | 'PARTIAL' | 'FAILED';

/** Satu entri GET /pos-sync/history (pos_sync_logs, FR-014). */
export interface PosSyncLogDto {
  id: string;
  createdAt: string;
  direction: string;
  entity: string;
  status: PosSyncStatus;
  successCount: number;
  failedCount: number;
  fileName: string | null;
  userName: string;
  dateFrom?: string | null;
  dateTo?: string | null;
  updatedCount?: number;
  skippedCount?: number;
}

export type TransactionOverlapStatus = 'ALL_NEW' | 'PARTIAL_OVERLAP' | 'ALL_DUPLICATE' | 'OLDER_BACKFILL';
export type TransactionDuplicateStrategy = 'skip' | 'update';

export interface TransactionCoverageDto {
  totalOlseraOrders: number;
  totalDigitalOrders: number;
  totalOlseraRevenue: number;
  earliestDate: string | null;
  latestDate: string | null;
  monthlyBreakdown: Array<{
    month: string;
    orderCount: number;
    totalAmount: number;
  }>;
  recentUploads: Array<{
    id: string;
    fileName: string | null;
    createdAt: string;
    userName: string;
    status: PosSyncStatus;
    importedCount: number;
    updatedCount: number;
    skippedCount: number;
    failedCount: number;
    dateFrom: string | null;
    dateTo: string | null;
  }>;
}

export interface TransactionPreviewDto {
  fileName: string;
  fileFormat?: 'xlsx' | 'csv';
  dateRange?: {
    from: string | null;
    to: string | null;
  };
  existingCoverage?: {
    earliestDate: string | null;
    latestDate: string | null;
    totalOlseraOrders: number;
  };
  overlapStatus?: TransactionOverlapStatus;
  overlapNotice?: string | null;
  warnings?: string[];
  summary: {
    totalOrders: number;
    newOrders: number;
    duplicateOrders: number;
    totalLines: number;
    totalAmount: number;
    errorCount: number;
    matchedActiveItems?: number;
    unmatchedArchivedItems?: number;
    skippedVoidRows?: number;
  };
  sampleOrders: Array<{
    externalRef: string;
    occurredAt: string;
    paymentMethod: string;
    itemCount: number;
    total: number;
    isDuplicate: boolean;
  }>;
  errors: PosSyncRowError[];
}

// ---------- Konsol uji baca-saja Olsera Open API (FR-023, opsional) ----------

export const OLSERA_ENVIRONMENTS = ['production', 'sandbox'] as const;
export type OlseraEnvironment = (typeof OLSERA_ENVIRONMENTS)[number];

export const OLSERA_BASE_URLS: Record<OlseraEnvironment, string> = {
  production: 'https://api-open.olsera.co.id',
  sandbox: 'https://api-open.all.olsera.indociti.com',
};

export const OLSERA_LANGS = ['id', 'en'] as const;
export type OlseraLang = (typeof OLSERA_LANGS)[number];

export interface OlseraSafeEndpointSpec {
  path: string;
  group: 'Global' | 'Produk & Kategori' | 'Pesanan' | 'Inventori' | 'Laporan' | 'Karyawan & Promo';
  label: string;
  description: string;
  recommendedQuery: Record<string, string | number>;
}

/**
 * Daftar endpoint Olsera Open API v1 yang DIJAMIN HANYA BACA (GET read-only).
 * Catatan: beberapa rute di Postman resmi Olsera (seperti salesreturn/updatestatus)
 * didaftarkan sebagai GET meski mengubah data, sehingga sengaja TIDAK masuk daftar ini.
 */
export const OLSERA_SAFE_READ_ENDPOINTS: readonly OlseraSafeEndpointSpec[] = [
  {
    path: 'global/store',
    group: 'Global',
    label: 'Daftar Toko / Outlet',
    description: 'Cek identitas store, nama toko, paket, dan store ID utama.',
    recommendedQuery: { per_page: 15, page: 1 },
  },
  {
    path: 'global/store/detail',
    group: 'Global',
    label: 'Detail Toko (butuh id)',
    description: 'Lihat detail satu toko berdasarkan parameter id.',
    recommendedQuery: { id: 1 },
  },
  {
    path: 'global/storeusers',
    group: 'Global',
    label: 'Daftar User Toko',
    description: 'Daftar user yang terdaftar di outlet Olsera.',
    recommendedQuery: { per_page: 15, page: 1 },
  },
  {
    path: 'collection',
    group: 'Produk & Kategori',
    label: 'Kategori / Collection',
    description: 'Ambil daftar kategori/koleksi menu di Olsera.',
    recommendedQuery: { per_page: 25, page: 1 },
  },
  {
    path: 'productgroup',
    group: 'Produk & Kategori',
    label: 'Grup Produk',
    description: 'Ambil pengelompokan produk (product group) di Olsera.',
    recommendedQuery: { per_page: 25, page: 1 },
  },
  {
    path: 'brand',
    group: 'Produk & Kategori',
    label: 'Daftar Brand',
    description: 'Daftar merek/brand produk.',
    recommendedQuery: { per_page: 15, page: 1 },
  },
  {
    path: 'product',
    group: 'Produk & Kategori',
    label: 'Daftar Produk (Menu, SKU, Harga, Stok)',
    description: 'Endpoint utama untuk melihat produk, SKU, harga jual, dan stok POS.',
    recommendedQuery: { per_page: 20, page: 1 },
  },
  {
    path: 'product/detail',
    group: 'Produk & Kategori',
    label: 'Detail Produk & Varian (butuh id)',
    description: 'Struktur lengkap satu produk beserta varian & foto berdasarkan id produk.',
    recommendedQuery: { id: 1 },
  },
  {
    path: 'productvariantonlysearch',
    group: 'Produk & Kategori',
    label: 'Daftar Varian Produk',
    description: 'Cari daftar varian produk (SKU & harga varian).',
    recommendedQuery: { per_page: 20, page: 1 },
  },
  {
    path: 'productcombo',
    group: 'Produk & Kategori',
    label: 'Daftar Paket / Combo',
    description: 'Ambil produk bertipe paket combo di Olsera.',
    recommendedQuery: { per_page: 15, page: 1 },
  },
  {
    path: 'prodaddons',
    group: 'Produk & Kategori',
    label: 'Add-on Produk (butuh product_id)',
    description: 'Ambil daftar add-on / topping untuk product_id tertentu.',
    recommendedQuery: { product_id: 1, per_page: 15, page: 1 },
  },
  {
    path: 'order/openorder',
    group: 'Pesanan',
    label: 'Open Order (Pesanan Aktif)',
    description: 'Lihat daftar pesanan yang masih berstatus open di POS.',
    recommendedQuery: { per_page: 15, page: 1 },
  },
  {
    path: 'order/openorder/detail',
    group: 'Pesanan',
    label: 'Detail Open Order (butuh id)',
    description: 'Detail item & pembayaran satu open order berdasarkan id.',
    recommendedQuery: { id: 1 },
  },
  {
    path: 'order/closeorder',
    group: 'Pesanan',
    label: 'Close Order (Transaksi Selesai)',
    description: 'Lihat riwayat transaksi selesai berdasarkan rentang tanggal YYYY-MM-DD.',
    recommendedQuery: { start_date: '2026-11-01', end_date: '2026-11-26', per_page: 15, page: 1 },
  },
  {
    path: 'order/closeorder/detail',
    group: 'Pesanan',
    label: 'Detail Close Order (butuh id)',
    description: 'Detail item transaksi selesai berdasarkan id.',
    recommendedQuery: { id: 1 },
  },
  {
    path: 'inventory/stockopname',
    group: 'Inventori',
    label: 'Daftar Stok Opname',
    description: 'Lihat riwayat pencatatan stok opname di Olsera.',
    recommendedQuery: { per_page: 15, page: 1 },
  },
  {
    path: 'inventory/stockmovement',
    group: 'Inventori',
    label: 'Pergerakan Stok',
    description: 'Lihat keluar-masuk stok produk dalam rentang tanggal.',
    recommendedQuery: { start_date: '2026-11-01', end_date: '2026-11-26', per_page: 15, page: 1 },
  },
  {
    path: 'report/salesdetails',
    group: 'Laporan',
    label: 'Laporan Detail Penjualan',
    description: 'Laporan detail penjualan berdasarkan rentang tanggal from & to (YYYY-MM-DD).',
    recommendedQuery: { from: '2026-11-01', to: '2026-11-26', per_page: 15, page: 1 },
  },
  {
    path: 'attendance/employee',
    group: 'Karyawan & Promo',
    label: 'Daftar Karyawan',
    description: 'Daftar data karyawan di sistem absensi Olsera.',
    recommendedQuery: { per_page: 15, page: 1 },
  },
  {
    path: 'attendance/shift',
    group: 'Karyawan & Promo',
    label: 'Daftar Shift Kerja',
    description: 'Jadwal shift karyawan terdaftar di Olsera.',
    recommendedQuery: { per_page: 15, page: 1 },
  },
  {
    path: 'discountvoucher',
    group: 'Karyawan & Promo',
    label: 'Daftar Voucher Diskon',
    description: 'Daftar voucher & kode promo aktif di Olsera.',
    recommendedQuery: { per_page: 15, page: 1 },
  },
] as const;

export const OLSERA_SAFE_READ_PATHS = new Set<string>(
  OLSERA_SAFE_READ_ENDPOINTS.map((e) => e.path),
);

export const OLSERA_ALLOWED_QUERY_KEYS = new Set<string>([
  'page',
  'per_page',
  'id',
  'collection_id',
  'product_id',
  'product_group_id',
  'start_date',
  'end_date',
  'from',
  'to',
  'search',
  'sort_column',
  'sort_type',
]);

export const olseraTestTokenSchema = z
  .object({
    environment: z.enum(OLSERA_ENVIRONMENTS).default('production'),
    lang: z.enum(OLSERA_LANGS).default('id'),
    grantType: z.enum(['secret_key', 'refresh_token']).default('secret_key'),
    appId: z.string().trim().max(120).optional(),
    secretKey: z.string().trim().max(240).optional(),
    refreshToken: z.string().trim().max(1000).optional(),
    bodyFormat: z.enum(['json', 'form']).default('json'),
  })
  .superRefine((val, ctx) => {
    if (val.grantType === 'secret_key') {
      if (!val.appId) {
        ctx.addIssue({ code: 'custom', path: ['appId'], message: 'App ID wajib diisi.' });
      }
      if (!val.secretKey) {
        ctx.addIssue({ code: 'custom', path: ['secretKey'], message: 'Secret Key wajib diisi.' });
      }
    } else if (!val.refreshToken) {
      ctx.addIssue({
        code: 'custom',
        path: ['refreshToken'],
        message: 'Refresh token wajib diisi untuk grant_type refresh_token.',
      });
    }
  });

export type OlseraTestTokenInput = z.infer<typeof olseraTestTokenSchema>;

export const olseraTestProbeSchema = z.object({
  environment: z.enum(OLSERA_ENVIRONMENTS).default('production'),
  lang: z.enum(OLSERA_LANGS).default('en'),
  accessToken: z.string().trim().min(10, 'Access token Olsera minimal 10 karakter').max(4000),
  path: z
    .string()
    .trim()
    .min(1, 'Path endpoint wajib dipilih')
    .max(120)
    .refine((p) => OLSERA_SAFE_READ_PATHS.has(p), {
      message: 'Endpoint ditolak: hanya endpoint GET read-only terverifikasi yang diizinkan.',
    }),
  query: z.record(z.string().trim().max(64), z.union([z.string().max(160), z.number()])).optional(),
});

export type OlseraTestProbeInput = z.infer<typeof olseraTestProbeSchema>;

export interface OlseraTestTokenResult {
  ok: boolean;
  statusCode: number;
  durationMs: number;
  endpoint: string;
  tokenType?: string;
  expiresIn?: number;
  accessToken?: string;
  refreshToken?: string;
  rawBody: unknown;
}

export interface OlseraTestProbeResult {
  ok: boolean;
  statusCode: number;
  durationMs: number;
  endpoint: string;
  safeReadOnly: true;
  itemCount?: number | null;
  rawBody: unknown;
}
