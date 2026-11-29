import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import { isOlseraSalesReport, POS_EXPORT_COLUMNS as EXPORT_COLUMNS } from 'shared';
import { WIB_OFFSET_MS, wibDate } from '../../../common/wib.js';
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

export const DEFAULT_PRODUCT_MAPPING: Record<string, string> = {
  'kode produk': 'externalId',
  'id produk': 'externalId',
  'product id': 'externalId',
  id: 'externalId',
  sku: 'sku',
  'kode sku': 'sku',
  'nama produk': 'name',
  nama: 'name',
  'product name': 'name',
  product: 'name',
  kategori: 'categoryName',
  category: 'categoryName',
  group: 'categoryName',
  grup: 'categoryName',
  'harga jual': 'price',
  harga: 'price',
  price: 'price',
  'subtotal sales amount': 'price',
  stok: 'stock',
  stock: 'stock',
  qty: 'stock',
  status: 'isActive',
  aktif: 'isActive',
};

/** Normalisasi nominal Rupiah: "Rp 45.000", "45000", "45.000,00", "33000.0" -> 45000, 33000 */
export function parseRupiah(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  if (!str) return null;

  // Hapus 'Rp' dan spasi
  const s = str.replace(/^rp\.?\s*/i, '').replace(/\s+/g, '');

  // Format desimal standar (misal dari ekspor Olsera: "33000.0", "10837.5", "0.0")
  if (/^\d+\.\d+$/.test(s)) {
    const parts = s.split('.');
    if (parts[0]!.length >= 4 || parts[1]!.length !== 3) {
      const num = Number(s);
      return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
    }
  }

  // Format Indonesia: titik adalah ribuan, koma adalah desimal
  const cleaned = s.replace(/\./g, '').replace(/,.*$/, '');
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
}

export const SALES_REPORT_WARNING =
  'File ini laporan penjualan Olsera, bukan export produk. Harga dihitung dari subtotal dibagi jumlah terjual, ' +
  'sedangkan stok dan status menu tidak diubah. Periksa harga dan produk berstatus "Baru" sebelum menerapkan.';

/** Unit price from a sales report row, or the reason it cannot be derived. */
function salesReportPrice(record: Record<string, string>): { price: number } | { reason: string } {
  const cells = new Map(Object.entries(record).map(([k, v]) => [k.trim().toLowerCase().replace(/_/g, ' '), v]));
  const subtotal = parseRupiah(cells.get('subtotal sales amount'));
  const soldQty = Number(cells.get('sold qty'));
  if (subtotal === null || subtotal <= 0 || !(soldQty > 0)) {
    return { reason: 'Harga satuan tidak bisa dihitung: subtotal atau jumlah terjual kosong/nol' };
  }
  const price = subtotal / soldQty;
  if (!Number.isInteger(price)) {
    return { reason: `Harga satuan tidak bulat (subtotal ${subtotal} dibagi ${soldQty} terjual)` };
  }
  return { price };
}

/** Timestamps without an offset in Olsera/Matwona CSV files are WIB local time. */
function parseCsvDate(value: string): Date {
  const local = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/.exec(value.trim());
  return new Date(local ? `${local[1]}T${local[2]}+07:00` : value);
}

/** `YYYY-MM-DD HH:mm:ss` in WIB. */
const formatWib = (at: Date) => new Date(at.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ');

/**
 * Adapter sinkronisasi POS berbasis file CSV Olsera (ADR 0002, FR-013, FR-014).
 */
export class OlseraCsvAdapter implements PosSyncAdapter {
  readonly name = 'olsera-csv' as const;

  async pullProducts(input: PullInput): Promise<PullResult<ExternalProduct>> {
    if (!input.file || input.file.length === 0) {
      return { items: [], errors: [{ row: 0, reason: 'File CSV kosong atau tidak ada' }] };
    }

    let records: Array<Record<string, string>>;
    try {
      records = parse(input.file, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        bom: true,
        relax_column_count: true,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { items: [], errors: [{ row: 0, reason: `Format CSV tidak valid: ${msg}` }] };
    }

    const mapping = input.columnMapping ?? DEFAULT_PRODUCT_MAPPING;
    // Map lowercase mapping keys for robust lookup
    const normalizedMap = new Map<string, string>();
    for (const [k, v] of Object.entries(mapping)) {
      normalizedMap.set(k.trim().toLowerCase(), v);
    }

    const items: ExternalProduct[] = [];
    const errors: RowError[] = [];
    const seenSkus = new Set<string>();
    const salesReport = isOlseraSalesReport(Object.keys(records[0] ?? {}));

    for (const [idx, record] of records.entries()) {
      const rowNum = idx + 2; // baris 1 header
      const mapped: Record<string, string> = {};

      for (const [header, val] of Object.entries(record)) {
        const targetField = normalizedMap.get(header.trim().toLowerCase());
        if (targetField) {
          mapped[targetField] = val;
        }
      }

      const name = (mapped.name ?? '').trim();
      if (!name) {
        errors.push({ row: rowNum, reason: 'Nama produk kosong' });
        continue;
      }

      // A sales report only has totals, so the column mapped to "price" must not be used as is.
      let price: number | null;
      if (salesReport) {
        const derived = salesReportPrice(record);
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

      // `undefined` = the file says nothing, so the current value is kept; `null` = empty cell (unlimited stock).
      let stock: number | null | undefined;
      if (!salesReport && mapped.stock !== undefined) {
        const raw = String(mapped.stock).trim();
        const parsedStock = Number(raw);
        stock = raw !== '' && Number.isFinite(parsedStock) ? Math.max(0, Math.floor(parsedStock)) : null;
      }

      let isActive: boolean | undefined;
      if (!salesReport && mapped.isActive !== undefined) {
        const actStr = String(mapped.isActive).trim().toLowerCase();
        isActive = !['nonaktif', 'inactive', 'false', '0'].includes(actStr);
      }

      items.push({
        externalId,
        sku,
        name,
        categoryName: (mapped.categoryName ?? '').trim() || undefined,
        price,
        stock,
        isActive,
      });
    }

    return { items, errors, warnings: salesReport ? [SALES_REPORT_WARNING] : [] };
  }

  async pullTransactions(input: PullInput): Promise<PullResult<ExternalTransaction>> {
    if (!input.file || input.file.length === 0) {
      return { items: [], errors: [{ row: 0, reason: 'File CSV kosong atau tidak ada' }] };
    }

    let records: Array<Record<string, string>>;
    try {
      records = parse(input.file, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        bom: true,
        relax_column_count: true,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { items: [], errors: [{ row: 0, reason: `Format CSV tidak valid: ${msg}` }] };
    }

    const txMap = new Map<string, ExternalTransaction>();
    const errors: RowError[] = [];

    for (const [idx, record] of records.entries()) {
      const rowNum = idx + 2;

      // Normalisasi kunci header menjadi huruf kecil untuk kompatibilitas berbagai format ekspor Olsera
      const lowerRecord: Record<string, string> = {};
      for (const [k, v] of Object.entries(record)) {
        lowerRecord[k.trim().toLowerCase()] = v;
      }

      const ref = (
        lowerRecord['kode_pesanan'] ??
        lowerRecord['ref'] ??
        lowerRecord['no_transaksi'] ??
        lowerRecord['no. transaksi'] ??
        lowerRecord['no transaksi'] ??
        lowerRecord['nomor transaksi'] ??
        lowerRecord['order_no'] ??
        lowerRecord['order no'] ??
        lowerRecord['order_id'] ??
        lowerRecord['order id'] ??
        lowerRecord['invoice'] ??
        lowerRecord['no_invoice'] ??
        lowerRecord['no invoice'] ??
        ''
      ).trim();

      if (!ref) {
        errors.push({ row: rowNum, reason: 'Nomor transaksi/kode pesanan kosong' });
        continue;
      }

      const name = (
        lowerRecord['item'] ??
        lowerRecord['nama_produk'] ??
        lowerRecord['nama produk'] ??
        lowerRecord['product'] ??
        lowerRecord['product name'] ??
        lowerRecord['menu'] ??
        ''
      ).trim();

      const qty =
        Number(
          lowerRecord['qty'] ??
            lowerRecord['jumlah'] ??
            lowerRecord['sold qty'] ??
            lowerRecord['sold_qty'] ??
            lowerRecord['quantity'] ??
            1,
        ) || 1;

      const price =
        parseRupiah(
          lowerRecord['harga'] ??
            lowerRecord['unit_price'] ??
            lowerRecord['unit price'] ??
            lowerRecord['harga jual'] ??
            lowerRecord['price'],
        ) ?? 0;

      const discount =
        parseRupiah(
          lowerRecord['diskon'] ??
            lowerRecord['discount'] ??
            lowerRecord['potongan'],
        ) ?? 0;

      const total =
        parseRupiah(
          lowerRecord['total'] ??
            lowerRecord['subtotal'] ??
            lowerRecord['line_total'] ??
            lowerRecord['subtotal sales amount'] ??
            lowerRecord['total sales amount'],
        ) ?? (price * qty - discount);

      let tx = txMap.get(ref);
      if (!tx) {
        const dateStr =
          lowerRecord['tanggal'] ??
          lowerRecord['waktu'] ??
          lowerRecord['date'] ??
          lowerRecord['time'] ??
          lowerRecord['created_at'];
        const occurredAt = dateStr ? parseCsvDate(dateStr) : new Date();
        tx = {
          externalRef: ref,
          occurredAt: isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
          paymentMethod:
            lowerRecord['metode_bayar'] ??
            lowerRecord['metode pembayaran'] ??
            lowerRecord['metode_pembayaran'] ??
            lowerRecord['payment_method'] ??
            lowerRecord['payment method'] ??
            lowerRecord['cara bayar'],
          total: 0,
          lines: [],
        };
        txMap.set(ref, tx);
      }

      tx.lines.push({
        sku: (lowerRecord['sku'] ?? lowerRecord['kode sku'] ?? '').trim() || undefined,
        externalProductId:
          (
            lowerRecord['id_produk'] ??
            lowerRecord['id produk'] ??
            lowerRecord['kode produk'] ??
            lowerRecord['product id'] ??
            lowerRecord['external_id'] ??
            ''
          ).trim() || undefined,
        name: name || 'Item',
        quantity: qty,
        unitPrice: price,
        discountAmount: discount,
      });
      tx.total += total;
    }

    return { items: Array.from(txMap.values()), errors };
  }

  async pushTransactions(orders: PaidOrderForPos[]): Promise<PushResult> {
    const rows = orders.flatMap((o) =>
      o.lines.map((l) => ({
        kode_pesanan: o.orderCode,
        tanggal: formatWib(o.paidAt),
        meja: o.tableLabel ?? 'Tanpa Meja',
        item: l.name,
        sku: l.sku ?? '',
        qty: l.quantity,
        harga: l.unitPrice,
        diskon: l.discountAmount,
        total: l.lineTotal,
        metode_bayar: o.paymentMethod,
        status_bayar: 'PAID', // only paid orders are exported
      })),
    );

    const csvContent = stringify(rows, { header: true, columns: [...EXPORT_COLUMNS] });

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
