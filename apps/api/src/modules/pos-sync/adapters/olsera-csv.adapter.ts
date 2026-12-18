import { stringify } from 'csv-stringify/sync';
import { POS_EXPORT_COLUMNS } from 'shared';
import { formatWibDateTime, wibDate } from '../../../common/wib.js';
import type {
  ExternalProduct,
  ExternalTransaction,
  PaidOrderForPos,
  PosSyncAdapter,
  PullInput,
  PullResult,
  PushResult,
  RowError,
} from './pos-sync.adapter.js';
import { detectCsvDelimiter, parseSpreadsheetFile } from './spreadsheet-parser.js';

export { detectCsvDelimiter };

export const DEFAULT_PRODUCT_MAPPING: Record<string, string> = {
  'kode produk': 'externalId',
  'id produk': 'externalId',
  'product id': 'externalId',
  id: 'externalId',
  sku: 'sku',
  'kode sku': 'sku',
  'item sku': 'sku',
  'nama produk': 'name',
  nama: 'name',
  'product name': 'name',
  product: 'name',
  'item name': 'name',
  kategori: 'categoryName',
  category: 'categoryName',
  group: 'categoryName',
  grup: 'categoryName',
  'item group': 'categoryName',
  'harga jual': 'price',
  harga: 'price',
  price: 'price',
  stok: 'stock',
  stock: 'stock',
  qty: 'stock',
  status: 'isActive',
  aktif: 'isActive',
  // S3-26 (FR-027): pemetaan kolom varian
  variant_group: 'variantGroup',
  'variant group': 'variantGroup',
  'grup varian': 'variantGroup',
  'kelompok varian': 'variantGroup',
  variant_label: 'variantLabel',
  'variant label': 'variantLabel',
  'label varian': 'variantLabel',
  variant: 'variantLabel',
  varian: 'variantLabel',
  spice_level: 'spiceLevel',
  'spice level': 'spiceLevel',
  'level pedas': 'spiceLevel',
  'tingkat pedas': 'spiceLevel',
  pedas: 'spiceLevel',
};

export const DEFAULT_TRANSACTION_MAPPING: Record<string, string> = {
  kode_pesanan: 'externalRef',
  ref: 'externalRef',
  no_transaksi: 'externalRef',
  'no. transaksi': 'externalRef',
  'no transaksi': 'externalRef',
  'nomor transaksi': 'externalRef',
  'no. order': 'externalRef',
  'no order': 'externalRef',
  order_no: 'externalRef',
  'order no': 'externalRef',
  order_id: 'externalRef',
  'order id': 'externalRef',
  invoice: 'externalRef',
  no_invoice: 'externalRef',
  'no invoice': 'externalRef',
  // Waktu & tanggal (order time di Olsera berisi tanggal+jam lengkap; order date sering 00:00:00)
  'order time': 'occurredTime',
  order_time: 'occurredTime',
  'posting time': 'postingTime',
  'order date': 'occurredDate',
  order_date: 'occurredDate',
  tanggal: 'occurredAt',
  'tgl. transaksi': 'occurredAt',
  'tgl transaksi': 'occurredAt',
  'tanggal transaksi': 'occurredAt',
  waktu: 'occurredAt',
  date: 'occurredAt',
  time: 'occurredAt',
  created_at: 'occurredAt',
  // Item & kategori
  item: 'name',
  'item name': 'name',
  item_name: 'name',
  nama_produk: 'name',
  'nama produk': 'name',
  'nama item': 'name',
  'nama barang': 'name',
  product: 'name',
  'product name': 'name',
  menu: 'name',
  sku: 'sku',
  'kode sku': 'sku',
  'item sku': 'sku',
  item_sku: 'sku',
  id_produk: 'externalProductId',
  'id produk': 'externalProductId',
  'kode produk': 'externalProductId',
  'product id': 'externalProductId',
  external_id: 'externalProductId',
  // Kuantitas & harga
  qty: 'quantity',
  qty_with_converter: 'quantity',
  jumlah: 'quantity',
  'sold qty': 'quantity',
  sold_qty: 'quantity',
  quantity: 'quantity',
  harga: 'unitPrice',
  'harga satuan': 'unitPrice',
  unit_price: 'unitPrice',
  'unit price': 'unitPrice',
  'harga jual': 'unitPrice',
  price: 'unitPrice',
  basic_price: 'basicPrice',
  'add-on price': 'addonPrice',
  diskon: 'discountAmount',
  discount: 'discountAmount',
  'discount amount': 'discountAmount',
  'diskon item': 'discountAmount',
  prorate_discount_billing: 'prorateDiscount',
  potongan: 'discountAmount',
  total: 'total',
  amount: 'total',
  subtotal: 'total',
  line_total: 'total',
  'subtotal sales amount': 'total',
  'total sales amount': 'total',
  // Pembayaran & status
  metode_bayar: 'paymentMethod',
  'metode bayar': 'paymentMethod',
  'metode pembayaran': 'paymentMethod',
  metode_pembayaran: 'paymentMethod',
  payment_method: 'paymentMethod',
  'payment method': 'paymentMethod',
  'payment type': 'paymentMethod',
  payment_type: 'paymentMethod',
  pembayaran: 'paymentMethod',
  'cara bayar': 'paymentMethod',
  paid: 'paidFlag',
  'order status': 'orderStatus',
  order_status: 'orderStatus',
  status: 'orderStatus',
  'return date': 'returnDate',
  return_date: 'returnDate',
};

const KNOWN_PRODUCT_HEADERS = new Set(Object.keys(DEFAULT_PRODUCT_MAPPING));
const KNOWN_TRANSACTION_HEADERS = new Set(Object.keys(DEFAULT_TRANSACTION_MAPPING));

export const SALES_REPORT_WARNING =
  'File terdeteksi sebagai laporan penjualan Olsera (bukan ekspor master produk). ' +
  'Harga satuan dihitung dari subtotal dibagi jumlah terjual; stok dan status ketersediaan menu tidak diubah.';

const INACTIVE_STATUS_VALUES = new Set([
  'nonaktif',
  'tidak aktif',
  'inactive',
  'false',
  '0',
  'habis',
  'sold out',
  'no',
  'off',
  'discontinued',
]);

const ACTIVE_STATUS_VALUES = new Set(['aktif', 'active', 'true', '1', 'tersedia', 'yes', 'on']);
const UNLIMITED_STOCK_VALUES = new Set(['unlimited', 'tak terbatas', 'tidak dilacak', '-']);
const UNIT_PRICE_HEADERS = new Set(['harga jual', 'harga', 'price', 'unit price']);
const CANCELLED_ORDER_STATUSES = new Set(['x', 'cancelled', 'canceled', 'void', 'batal', 'dibatalkan', 'refund', 'refunded']);
const SUMMARY_ROW_MARKERS = new Set(['total', 'grand total', 'subtotal', 'jumlah total', 'ringkasan']);

/** Deteksi apakah header berasal dari laporan penjualan Olsera per SKU. */
export function isOlseraSalesReport(headers: string[]): boolean {
  const normalized = new Set(headers.map((h) => h.trim().toLowerCase().replace(/_/g, ' ')));
  const hasSalesCols = normalized.has('subtotal sales amount') && normalized.has('sold qty');
  const hasExplicitPrice = [...UNIT_PRICE_HEADERS].some((h) => normalized.has(h));
  return hasSalesCols && !hasExplicitPrice;
}

/** Normalisasi nominal Rupiah: "Rp 45.000", "45000", "45.000,00", "33000.0" -> 45000, 33000. */
export function parseRupiah(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  if (!str) return null;

  const s = str.replace(/^rp\.?\s*/i, '').replace(/\s+/g, '');

  // Format desimal standar (misal dari ekspor Olsera: "33000.0", "10837.5", "0.0")
  if (/^\d+\.\d+$/.test(s)) {
    const parts = s.split('.');
    if (parts[0]!.length >= 4 || parts[1]!.length !== 3) {
      const num = Number(s);
      return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
    }
  }

  // Format Indonesia: titik ribuan, koma desimal
  const cleaned = s.replace(/\./g, '').replace(/,.*$/, '');
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
}

/** Timestamp tanpa offset pada CSV/Excel Olsera/Matwona dianggap waktu lokal WIB (UTC+7). */
export function parseCsvDate(value: string): Date {
  const trimmed = value.trim();
  // YYYY-MM-DD HH:mm[:ss]
  const isoLocal = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/.exec(trimmed);
  if (isoLocal) {
    return new Date(`${isoLocal[1]}T${isoLocal[2]}+07:00`);
  }
  // YYYY-MM-DD saja
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T00:00:00+07:00`);
  }
  // DD/MM/YYYY [HH:mm[:ss]] atau DD-MM-YYYY [HH:mm[:ss]]
  const idLocal = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?$/.exec(trimmed);
  if (idLocal) {
    const dd = idLocal[1]!.padStart(2, '0');
    const mm = idLocal[2]!.padStart(2, '0');
    const yyyy = idLocal[3]!;
    const time = idLocal[4] ?? '00:00:00';
    return new Date(`${yyyy}-${mm}-${dd}T${time}+07:00`);
  }
  return new Date(trimmed);
}

/** Gabungkan order time / order date / posting time Olsera agar jam transaksi (WIB) akurat. */
function resolveTransactionTimestamp(mapped: Record<string, string>): { raw: string; date: Date } | null {
  const timeVal = mapped.occurredTime?.trim();
  const dateVal = mapped.occurredDate?.trim();
  const genericVal = mapped.occurredAt?.trim();
  const postingVal = mapped.postingTime?.trim();

  // Bila order time berisi tanggal+jam penuh (mis. "2026-11-06 16:10:56"), prioritaskan!
  if (timeVal && /\d{4}[-/]\d{2}[-/]\d{2}|\d{1,2}[-/]\d{1,2}[-/]\d{4}/.test(timeVal)) {
    return { raw: timeVal, date: parseCsvDate(timeVal) };
  }
  // Bila order time hanya berisi jam ("16:10:56") dan order date ada tanggalnya, gabungkan.
  if (timeVal && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(timeVal) && dateVal) {
    const dateOnly = dateVal.split(/[ T]/)[0]!;
    const combined = `${dateOnly} ${timeVal}`;
    return { raw: combined, date: parseCsvDate(combined) };
  }
  if (genericVal) {
    return { raw: genericVal, date: parseCsvDate(genericVal) };
  }
  if (postingVal) {
    return { raw: postingVal, date: parseCsvDate(postingVal) };
  }
  if (dateVal) {
    return { raw: dateVal, date: parseCsvDate(dateVal) };
  }
  return null;
}

function isSummaryRow(record: Record<string, string>): boolean {
  const firstNonEmpty = Object.values(record)
    .map((v) => v.trim().toLowerCase())
    .find(Boolean);
  return Boolean(firstNonEmpty && SUMMARY_ROW_MARKERS.has(firstNonEmpty));
}

function salesReportUnitPrice(record: Record<string, string>): { price: number } | { reason: string } {
  const cells = new Map(Object.entries(record).map(([k, v]) => [k.trim().toLowerCase().replace(/_/g, ' '), v]));
  const subtotal = parseRupiah(cells.get('subtotal sales amount'));
  const soldQty = Number(cells.get('sold qty'));
  if (subtotal === null || subtotal <= 0 || !(soldQty > 0)) {
    return { reason: 'Harga satuan tidak bisa dihitung: subtotal atau jumlah terjual kosong/nol' };
  }
  const price = subtotal / soldQty;
  const rounded = Math.round(price);
  if (Math.abs(price - rounded) > 0.01) {
    return { reason: `Harga satuan tidak bulat (subtotal ${subtotal} dibagi ${soldQty} terjual)` };
  }
  return { price: rounded };
}

function parseOptionalVariantText(raw: string | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed === '-') return null;
  return trimmed;
}

/** Template CSV siap isi untuk upload master produk (termasuk kolom varian S3-26). */
export function buildProductTemplateCsv(): Buffer {
  const csv = stringify(
    [
      {
        'Kode Produk': 'OLS-TN-01',
        SKU: 'TN-SMT-R',
        'Nama Produk': 'Tuna Sambal Matah (Reguler)',
        Kategori: 'Olahan Tuna',
        'Harga Jual': 19000,
        Stok: 30,
        Status: 'Aktif',
        variant_group: 'Tuna Reguler',
        variant_label: 'Sambal Matah',
        spice_level: 'Pedas Lv. 2',
      },
      {
        'Kode Produk': 'OLS-TN-02',
        SKU: 'TN-DAB-R',
        'Nama Produk': 'Tuna Sambal Dabu-Dabu (Reguler)',
        Kategori: 'Olahan Tuna',
        'Harga Jual': 19000,
        Stok: 25,
        Status: 'Aktif',
        variant_group: 'Tuna Reguler',
        variant_label: 'Sambal Dabu-Dabu',
        spice_level: 'Pedas Lv. 1',
      },
      {
        'Kode Produk': 'OLS-MN-01',
        SKU: 'MN-ETM',
        'Nama Produk': 'Es Teh Manis',
        Kategori: 'Minuman',
        'Harga Jual': 5000,
        Stok: 'unlimited',
        Status: 'Aktif',
        variant_group: '',
        variant_label: '',
        spice_level: '',
      },
    ],
    {
      header: true,
      columns: [
        'Kode Produk',
        'SKU',
        'Nama Produk',
        'Kategori',
        'Harga Jual',
        'Stok',
        'Status',
        'variant_group',
        'variant_label',
        'spice_level',
      ],
    },
  );
  return Buffer.from(`\uFEFF${csv}`, 'utf-8');
}

/** Template CSV siap isi untuk upload riwayat transaksi Olsera (analitik & data latih AI). */
export function buildTransactionTemplateCsv(): Buffer {
  const csv = stringify(
    [
      {
        no_transaksi: 'OLS-20261201-0001',
        tanggal: '2026-12-01 12:15:00',
        sku: 'TN-SMT-R',
        nama_produk: 'Matwona Sambal Matah Reguler',
        qty: 2,
        harga: 19000,
        diskon: 0,
        total: 38000,
        metode_bayar: 'CASH',
      },
      {
        no_transaksi: 'OLS-20261201-0001',
        tanggal: '2026-12-01 12:15:00',
        sku: 'MN-ETM',
        nama_produk: 'Sweet Iced Tea',
        qty: 2,
        harga: 8000,
        diskon: 0,
        total: 16000,
        metode_bayar: 'CASH',
      },
    ],
    {
      header: true,
      columns: ['no_transaksi', 'tanggal', 'sku', 'nama_produk', 'qty', 'harga', 'diskon', 'total', 'metode_bayar'],
    },
  );
  return Buffer.from(`\uFEFF${csv}`, 'utf-8');
}

/**
 * Adapter sinkronisasi POS berbasis upload/unduh file Excel (.xlsx) & CSV Olsera (ADR 0002, FR-013, FR-014, S3-26).
 * Jalur sinkronisasi utama Matwona (tanpa ketergantungan Olsera Open API).
 */
export class OlseraCsvAdapter implements PosSyncAdapter {
  readonly name = 'olsera-csv' as const;

  async pullProducts(input: PullInput): Promise<PullResult<ExternalProduct>> {
    if (!input.file || input.file.length === 0) {
      return { items: [], errors: [{ row: 0, reason: 'File kosong atau tidak ada' }], warnings: [] };
    }

    let parsed;
    try {
      parsed = await parseSpreadsheetFile(input.file, KNOWN_PRODUCT_HEADERS);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { items: [], errors: [{ row: 0, reason: `Format file tidak valid: ${msg}` }], warnings: [] };
    }

    if (parsed.rows.length === 0) {
      return { items: [], errors: [{ row: 0, reason: 'File tidak memiliki baris data produk' }], warnings: [] };
    }

    const mapping = input.columnMapping ?? DEFAULT_PRODUCT_MAPPING;
    const normalizedMap = new Map<string, string>();
    for (const [k, v] of Object.entries(mapping)) {
      normalizedMap.set(k.trim().toLowerCase(), v);
    }

    const salesReport = isOlseraSalesReport(parsed.headers);
    const warnings: string[] = [];
    if (parsed.format === 'xlsx') {
      warnings.push('File Excel (.xlsx) terdeteksi dan dibaca langsung tanpa konversi manual.');
    }
    if (salesReport) {
      warnings.push(SALES_REPORT_WARNING);
    }
    if (parsed.delimiter === ';') {
      warnings.push('Delimiter titik koma (;) terdeteksi otomatis (format Excel Indonesia).');
    }

    const items: ExternalProduct[] = [];
    const errors: RowError[] = [];
    const seenSkus = new Set<string>();
    const unknownStatuses = new Set<string>();

    for (const { rowNum, record } of parsed.rows) {
      if (isSummaryRow(record)) continue;
      const mapped: Record<string, string> = {};

      for (const [header, val] of Object.entries(record)) {
        const targetField = normalizedMap.get(header.trim().toLowerCase());
        if (targetField && mapped[targetField] === undefined) {
          mapped[targetField] = val;
        }
      }

      const name = (mapped.name ?? '').trim();
      if (!name) {
        errors.push({ row: rowNum, reason: 'Nama produk kosong' });
        continue;
      }

      let price: number | null;
      if (salesReport) {
        const derived = salesReportUnitPrice(record);
        if ('reason' in derived) {
          errors.push({ row: rowNum, reason: derived.reason });
          continue;
        }
        price = derived.price;
      } else {
        price = parseRupiah(mapped.price);
      }
      if (price === null) {
        errors.push({ row: rowNum, reason: 'Harga kosong atau tidak valid' });
        continue;
      }

      const sku = (mapped.sku ?? '').trim() || undefined;
      if (sku) {
        if (seenSkus.has(sku)) {
          errors.push({ row: rowNum, reason: `SKU duplikat: ${sku}` });
          continue;
        }
        seenSkus.add(sku);
      }

      const externalId = (mapped.externalId ?? '').trim() || sku || name;

      let stock: number | null | undefined;
      if (!salesReport && mapped.stock !== undefined) {
        const rawStock = String(mapped.stock).trim();
        if (rawStock !== '') {
          if (UNLIMITED_STOCK_VALUES.has(rawStock.toLowerCase())) {
            stock = null;
          } else {
            const parsedStock = Number(rawStock.replace(',', '.'));
            if (!Number.isFinite(parsedStock) || parsedStock < 0) {
              errors.push({ row: rowNum, reason: `Nilai stok tidak valid: "${rawStock}"` });
              continue;
            }
            stock = Math.floor(parsedStock);
          }
        }
      }

      let isActive: boolean | undefined;
      if (!salesReport && mapped.isActive !== undefined) {
        const actStr = String(mapped.isActive).trim().toLowerCase();
        if (actStr !== '') {
          if (INACTIVE_STATUS_VALUES.has(actStr)) {
            isActive = false;
          } else if (ACTIVE_STATUS_VALUES.has(actStr)) {
            isActive = true;
          } else {
            unknownStatuses.add(actStr);
          }
        }
      }

      const variantGroup = parseOptionalVariantText(mapped.variantGroup);
      const variantLabel = parseOptionalVariantText(mapped.variantLabel);
      const spiceLevel = parseOptionalVariantText(mapped.spiceLevel);

      items.push({
        externalId,
        sku,
        name,
        categoryName: (mapped.categoryName ?? '').trim() || undefined,
        price,
        ...(stock !== undefined ? { stock } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
        ...(variantGroup !== undefined ? { variantGroup } : {}),
        ...(variantLabel !== undefined ? { variantLabel } : {}),
        ...(spiceLevel !== undefined ? { spiceLevel } : {}),
      });
    }

    if (unknownStatuses.size > 0) {
      warnings.push(
        `Status tidak dikenali (${[...unknownStatuses].join(', ')}) — status ketersediaan menu lama dipertahankan.`,
      );
    }

    return { items, errors, warnings };
  }

  async pullTransactions(input: PullInput): Promise<PullResult<ExternalTransaction> & { skippedVoidRows?: number; fileFormat?: 'xlsx' | 'csv' }> {
    if (!input.file || input.file.length === 0) {
      return { items: [], errors: [{ row: 0, reason: 'File kosong atau tidak ada' }], warnings: [] };
    }

    let parsed;
    try {
      parsed = await parseSpreadsheetFile(input.file, KNOWN_TRANSACTION_HEADERS);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { items: [], errors: [{ row: 0, reason: `Format file tidak valid: ${msg}` }], warnings: [] };
    }

    const normalizedMap = new Map<string, string>();
    for (const [k, v] of Object.entries(DEFAULT_TRANSACTION_MAPPING)) {
      normalizedMap.set(k.trim().toLowerCase(), v);
    }
    if (input.columnMapping) {
      for (const [k, v] of Object.entries(input.columnMapping)) {
        normalizedMap.set(k.trim().toLowerCase(), v);
      }
    }

    const txMap = new Map<string, ExternalTransaction>();
    const errors: RowError[] = [];
    const warnings: string[] = [];
    let skippedVoidRows = 0;

    if (parsed.format === 'xlsx') {
      warnings.push('File Excel (.xlsx) ekspor Olsera terdeteksi dan dibaca langsung.');
    }
    if (parsed.delimiter === ';') {
      warnings.push('Delimiter titik koma (;) terdeteksi otomatis.');
    }

    let lastRef = '';
    for (const { rowNum, record } of parsed.rows) {
      if (isSummaryRow(record)) continue;

      const mapped: Record<string, string> = {};
      for (const [header, val] of Object.entries(record)) {
        const targetField = normalizedMap.get(header.trim().toLowerCase());
        if (targetField && (mapped[targetField] === undefined || mapped[targetField] === '')) {
          mapped[targetField] = val;
        }
      }

      // Lewati baris batal, belum bayar, atau retur agar omzet & AI tetap akurat.
      const orderStatus = (mapped.orderStatus ?? '').trim().toLowerCase();
      const paidFlag = (mapped.paidFlag ?? '').trim().toLowerCase();
      const returnDate = (mapped.returnDate ?? '').trim();
      if (
        (orderStatus && CANCELLED_ORDER_STATUSES.has(orderStatus)) ||
        paidFlag === '0' ||
        paidFlag === 'false' ||
        returnDate !== ''
      ) {
        skippedVoidRows++;
        continue;
      }

      const rawRef = (mapped.externalRef ?? '').trim();
      const name = (mapped.name ?? '').trim();
      // Carry-forward nomor transaksi untuk file Excel yang mengosongkan kolom nomor pada item lanjutan di struk yang sama.
      const ref = rawRef || (name && lastRef ? lastRef : '');
      if (!ref) {
        errors.push({ row: rowNum, reason: 'Nomor transaksi/kode pesanan kosong' });
        continue;
      }
      lastRef = ref;

      if (!name) {
        errors.push({ row: rowNum, reason: 'Nama item/produk kosong' });
        continue;
      }

      const rawQty = mapped.quantity?.trim();
      const qtyNum = rawQty ? Number(rawQty.replace(',', '.')) : 1;
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
        errors.push({ row: rowNum, reason: `Jumlah (qty) tidak valid: "${rawQty}"` });
        continue;
      }
      const qty = Math.max(1, Math.round(qtyNum));

      const parsedPrice = parseRupiah(mapped.unitPrice) ?? parseRupiah(mapped.basicPrice);
      const addonPrice = parseRupiah(mapped.addonPrice) ?? 0;
      const itemDiscount = parseRupiah(mapped.discountAmount) ?? 0;
      const prorateDiscount = parseRupiah(mapped.prorateDiscount) ?? 0;
      const discount = itemDiscount + prorateDiscount;
      const parsedTotal = parseRupiah(mapped.total);

      const price =
        parsedPrice !== null
          ? parsedPrice + addonPrice
          : parsedTotal !== null
            ? Math.max(0, Math.round((parsedTotal + discount) / qty))
            : 0;
      const lineTotal = parsedTotal !== null ? parsedTotal : Math.max(0, price * qty - discount);

      let tx = txMap.get(ref);
      if (!tx) {
        const tsInfo = resolveTransactionTimestamp(mapped);
        if (tsInfo && Number.isNaN(tsInfo.date.getTime())) {
          errors.push({ row: rowNum, reason: `Format tanggal tidak valid: "${tsInfo.raw}"` });
          continue;
        }
        tx = {
          externalRef: ref,
          occurredAt: tsInfo ? tsInfo.date : new Date(),
          paymentMethod: mapped.paymentMethod?.trim() || undefined,
          total: 0,
          lines: [],
        };
        txMap.set(ref, tx);
      }

      tx.lines.push({
        sku: (mapped.sku ?? '').trim() || undefined,
        externalProductId: (mapped.externalProductId ?? '').trim() || undefined,
        name,
        quantity: qty,
        unitPrice: price,
        discountAmount: discount,
      });
      tx.total += lineTotal;
    }

    if (skippedVoidRows > 0) {
      warnings.push(`${skippedVoidRows} baris batal/retur/belum dibayar dilewati otomatis.`);
    }

    return {
      items: Array.from(txMap.values()),
      errors,
      warnings,
      skippedVoidRows,
      fileFormat: parsed.format,
    };
  }

  async pushTransactions(orders: PaidOrderForPos[]): Promise<PushResult> {
    const rows = orders.flatMap((o) =>
      o.lines.map((l) => ({
        kode_pesanan: o.orderCode,
        tanggal: formatWibDateTime(o.paidAt),
        meja: o.tableLabel ?? 'Tanpa Meja',
        item: l.name,
        sku: l.sku ?? '',
        qty: l.quantity,
        harga: l.unitPrice,
        diskon: l.discountAmount,
        total: l.lineTotal,
        metode_bayar: o.paymentMethod,
        status_bayar: 'PAID',
      })),
    );

    const csvContent = stringify(rows, {
      header: true,
      columns: [...POS_EXPORT_COLUMNS],
    });

    const ymd = wibDate(new Date()).replace(/-/g, '');
    const fileName = `matwona_transaksi_${ymd}.csv`;

    return {
      kind: 'file',
      fileName,
      content: Buffer.from(csvContent, 'utf-8'),
      count: orders.length,
    };
  }
}
