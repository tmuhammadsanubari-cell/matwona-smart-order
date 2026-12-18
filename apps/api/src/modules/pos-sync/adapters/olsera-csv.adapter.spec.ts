import { describe, expect, it } from 'vitest';
import {
  buildProductTemplateCsv,
  buildTransactionTemplateCsv,
  detectCsvDelimiter,
  OlseraCsvAdapter,
  parseCsvDate,
  parseRupiah,
  SALES_REPORT_WARNING,
} from './olsera-csv.adapter.js';
import { isLegacyXlsBuffer, isXlsxBuffer } from './spreadsheet-parser.js';

/** Bangun buffer .xlsx (ZIP STORE tanpa kompresi) valid untuk pengujian unit tanpa dependensi tambahan. */
function buildMinimalXlsx(rows: string[][], sheetName = 'sales_details_by_date'): Buffer {
  const xmlEscape = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const colLetter = (idx: number) => {
    let n = idx + 1;
    let out = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  };
  const sheetRowsXml = rows
    .map(
      (row, rIdx) =>
        `<row r="${rIdx + 1}">${row
          .map(
            (val, cIdx) =>
              `<c r="${colLetter(cIdx)}${rIdx + 1}" t="inlineStr"><is><t>${xmlEscape(val)}</t></is></c>`,
          )
          .join('')}</row>`,
    )
    .join('');

  const files: Array<{ name: string; content: Buffer }> = [
    {
      name: '[Content_Types].xml',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
          '</Types>',
      ),
    },
    {
      name: '_rels/.rels',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
          '</Relationships>',
      ),
    },
    {
      name: 'xl/workbook.xml',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          `<sheets><sheet name="${xmlEscape(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
          '</workbook>',
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
          '</Relationships>',
      ),
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRowsXml}</sheetData></worksheet>`,
      ),
    },
  ];

  // CRC32 tabel standar ZIP
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let crc = 0xffffffff;
    for (const b of buf) crc = crcTable[(crc ^ b) & 0xff]! ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf-8');
    const crc = crc32(f.content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(f.content.length, 18);
    local.writeUInt32LE(f.content.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localParts.push(local, nameBuf, f.content);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(f.content.length, 20);
    central.writeUInt32LE(f.content.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + f.content.length;
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

describe('OlseraCsvAdapter', () => {
  const adapter = new OlseraCsvAdapter();

  describe('parseRupiah & helpers', () => {
    it('mengubah string berformat Rupiah menjadi integer', () => {
      expect(parseRupiah('Rp 45.000')).toBe(45000);
      expect(parseRupiah('45000')).toBe(45000);
      expect(parseRupiah('Rp. 19.500,00')).toBe(19500);
      expect(parseRupiah('33000.0')).toBe(33000);
      expect(parseRupiah('10837.5')).toBe(10838);
      expect(parseRupiah('')).toBeNull();
      expect(parseRupiah(null)).toBeNull();
    });

    it('mendeteksi delimiter koma, titik koma (Excel ID), dan tab', () => {
      expect(detectCsvDelimiter(Buffer.from('Nama,Harga,Stok\nTuna,19000,10'))).toBe(',');
      expect(detectCsvDelimiter(Buffer.from('\uFEFFNama;Harga;Stok\nTuna;19000;10'))).toBe(';');
      expect(detectCsvDelimiter(Buffer.from('Nama\tHarga\tStok\nTuna\t19000\t10'))).toBe('\t');
    });

    it('mengurai tanggal lokal CSV sebagai WIB (+07:00)', () => {
      expect(parseCsvDate('2026-11-08 12:00:00').toISOString()).toBe('2026-11-08T05:00:00.000Z');
      expect(parseCsvDate('08/11/2026 07:30:00').toISOString()).toBe('2026-11-08T00:30:00.000Z');
    });
  });

  describe('pullProducts', () => {
    it('mengimpor produk valid, mendeteksi error baris tidak valid, dan memetakan kolom varian (S3-26)', async () => {
      const csv = `Kode Produk,SKU,Nama Produk,Kategori,Harga Jual,Stok,Status,variant_group,variant_label,spice_level
OLS-001,TN-SMT,Tuna Sambal Matah,Olahan Tuna,"Rp 45.000",30,Aktif,Tuna Jumbo,Sambal Matah,Pedas Lv. 2
OLS-002,TN-GPK,Tuna Geprek,Olahan Tuna,"Rp 38.000",,Habis,Tuna Jumbo,Geprek,Pedas Lv. 3
OLS-003,MN-ETM,Es Teh Manis,Minuman,5000,unlimited,Aktif,,,
OLS-008,MN-EJR,Es Jeruk,Minuman,,40,Aktif,,,
OLS-009,TN-SMT,Duplikat SKU,Olahan Tuna,"Rp 20.000",10,Aktif,,,
OLS-010,TB-NSP,,Tambahan,"Rp 6.000",,Aktif,,,`;

      const res = await adapter.pullProducts({ file: Buffer.from(csv) });
      expect(res.items).toHaveLength(3);
      expect(res.items[0]).toEqual({
        externalId: 'OLS-001',
        sku: 'TN-SMT',
        name: 'Tuna Sambal Matah',
        categoryName: 'Olahan Tuna',
        price: 45000,
        stock: 30,
        isActive: true,
        variantGroup: 'Tuna Jumbo',
        variantLabel: 'Sambal Matah',
        spiceLevel: 'Pedas Lv. 2',
      });
      // Sel stok kosong tidak menimpa jadi null (undefined = pertahankan stok lama); status "Habis" → false (QA #59)
      expect(res.items[1]).toMatchObject({
        externalId: 'OLS-002',
        isActive: false,
        variantGroup: 'Tuna Jumbo',
        variantLabel: 'Geprek',
        spiceLevel: 'Pedas Lv. 3',
      });
      expect(res.items[1]?.stock).toBeUndefined();
      // Nilai eksplisit "unlimited" → stock: null
      expect(res.items[2]?.stock).toBeNull();

      expect(res.errors).toHaveLength(3);
      expect(res.errors[0]?.reason).toContain('Harga kosong');
      expect(res.errors[1]?.reason).toContain('SKU duplikat');
      expect(res.errors[2]?.reason).toContain('Nama produk kosong');
    });

    it('mendukung CSV bertitik koma (;) dari Excel Indonesia dan pemetaan kolom kustom', async () => {
      const csv = `Item Name;SKU Code;Price;Cat;Grup Varian;Varian
Tuna Mayo;TN-MYO;17000;Non-Spicy;Tuna Reguler;Mayo`;

      const res = await adapter.pullProducts({
        file: Buffer.from(csv),
        columnMapping: {
          'Item Name': 'name',
          'SKU Code': 'sku',
          Price: 'price',
          Cat: 'categoryName',
          'Grup Varian': 'variantGroup',
          Varian: 'variantLabel',
        },
      });

      expect(res.items).toHaveLength(1);
      expect(res.items[0]).toMatchObject({
        name: 'Tuna Mayo',
        price: 17000,
        categoryName: 'Non-Spicy',
        variantGroup: 'Tuna Reguler',
        variantLabel: 'Mayo',
      });
      expect(res.warnings?.some((w) => w.includes('titik koma'))).toBe(true);
    });

    it('mendukung laporan penjualan Olsera per SKU: harga = subtotal / sold qty, stok & status tidak diubah (QA #59)', async () => {
      const csv = `product,alternative_name,variant,group,sku,barcode,brand,sold qty,currency,subtotal sales amount,discount item amount,prorate discount billing,prorate redeem billing,total sales return,total sales amount,total cost price,profit,total sales order,average qty sold
Bakmie Abon Ayam,,,Bakmie,,,,1.0,IDR,33000.0,0.0,4950.0,0.0,0.0,28050.0,18491.0,9559.0,1.0,1.0
Bakmie Tuna Lada Garam,,,Bakmie,,,,3.0,IDR,105000.0,0.0,15750.0,0.0,0.0,89250.0,40899.0,48351.0,2.0,1.5
Es Kopi Susu,,,Kopi,,,,7.0,IDR,119000.0,0.0,17850.0,0.0,0.0,101150.0,57169.0,43981.0,6.0,1.17`;

      const res = await adapter.pullProducts({ file: Buffer.from(csv) });
      expect(res.errors).toHaveLength(0);
      expect(res.warnings).toContain(SALES_REPORT_WARNING);
      expect(res.items).toHaveLength(3);
      expect(res.items[0]).toEqual({
        externalId: 'Bakmie Abon Ayam',
        sku: undefined,
        name: 'Bakmie Abon Ayam',
        categoryName: 'Bakmie',
        price: 33000,
      });
      expect(res.items[0]?.stock).toBeUndefined();
      expect(res.items[0]?.isActive).toBeUndefined();
      expect(res.items[1]?.price).toBe(35000);
      expect(res.items[2]?.price).toBe(17000);
    });
  });

  describe('pullTransactions', () => {
    it('mengimpor transaksi Olsera (termasuk delimiter ; dan timestamp WIB) dengan variasi header', async () => {
      const csv = `no_transaksi;tanggal;nama_produk;qty;harga;diskon;metode_bayar
OLS-TRX-101;2026-11-08 11:30:00;Tuna Sambal Matah;2;35000;5000;QRIS
OLS-TRX-101;2026-11-08 11:30:00;Es Teh Manis;2;8000;0;QRIS
OLS-TRX-102;2026-11-08 12:15:00;Bakmie Tuna;1;33000;0;Tunai`;

      const res = await adapter.pullTransactions({ file: Buffer.from(csv) });
      expect(res.errors).toHaveLength(0);
      expect(res.items).toHaveLength(2);

      const trx1 = res.items.find((i) => i.externalRef === 'OLS-TRX-101');
      expect(trx1).toBeDefined();
      expect(trx1?.occurredAt.toISOString()).toBe('2026-11-08T04:30:00.000Z');
      expect(trx1?.lines).toHaveLength(2);
      expect(trx1?.total).toBe(35000 * 2 - 5000 + 8000 * 2);
      expect(trx1?.paymentMethod).toBe('QRIS');
    });

    it('mendukung pemetaan kolom kustom pada impor transaksi', async () => {
      const csv = `Bill No,Paid Time,Menu Item,Qty,Total
INV-99,2026-12-01 18:00:00,Tuna Matah,2,38000`;
      const res = await adapter.pullTransactions({
        file: Buffer.from(csv),
        columnMapping: {
          'Bill No': 'externalRef',
          'Paid Time': 'occurredAt',
          'Menu Item': 'name',
          Qty: 'quantity',
          Total: 'total',
        },
      });
      expect(res.items).toHaveLength(1);
      expect(res.items[0]?.externalRef).toBe('INV-99');
      expect(res.items[0]?.lines[0]?.unitPrice).toBe(19000);
    });

    it('mendukung kolom asli Olsera sales_details_by_date: order time prioritas atas order date, prorate_discount_billing, dan lewati batal/retur/Total', async () => {
      const csv = `order no,order date,order time,return date,item name,item sku,qty,price,add-on price,prorate_discount_billing,discount amount,amount,paid,payment type,order status
BEDA26110700000005,2026-11-07 00:00:00,2026-11-07 16:10:56,,Ice Black Milk Tea,,1,18000,0,2700,0,15300,1,Qris by Netzme,Z
BEDA26110700000005,2026-11-07 00:00:00,2026-11-07 16:10:56,,Es Kopi Susu,,1,17000,0,2550,0,14450,1,Qris by Netzme,Z
BEDA26110700000006,2026-11-07 00:00:00,2026-11-07 17:00:00,,REG Nasi Tuna Dabu Dabu,,1,19000,0,0,0,19000,0,CASH,X
BEDA26110700000007,2026-11-07 00:00:00,2026-11-07 17:05:00,2026-11-07,Es Teh Manis,,1,8000,0,0,0,8000,1,CASH,Z
Total,,,,,,,,,,,56750,,,`;

      const res = await adapter.pullTransactions({ file: Buffer.from(csv) });
      expect(res.errors).toHaveLength(0);
      expect(res.skippedVoidRows).toBe(2);
      expect(res.items).toHaveLength(1);
      const tx = res.items[0]!;
      expect(tx.externalRef).toBe('BEDA26110700000005');
      // 16:10:56 WIB = 09:10:56 UTC (bukan 00:00:00 dari order date!)
      expect(tx.occurredAt.toISOString()).toBe('2026-11-07T09:10:56.000Z');
      expect(tx.paymentMethod).toBe('Qris by Netzme');
      expect(tx.total).toBe(29750);
      expect(tx.lines[0]?.discountAmount).toBe(2700);
      expect(tx.lines[1]?.discountAmount).toBe(2550);
    });

    it('membaca file biner Excel (.xlsx) asli langsung lewat read-excel-file dan menolak .xls lama dengan pesan jelas', async () => {
      const xlsx = buildMinimalXlsx([
        ['order no', 'order date', 'order time', 'item name', 'qty', 'price', 'prorate_discount_billing', 'amount', 'paid', 'payment type', 'order status'],
        ['BEDA26110600000001', '2026-11-06 00:00:00', '2026-11-06 16:10:56', 'REG Nasi Tuna Dabu Dabu', '2', '19000', '0', '38000', '1', 'CASH', 'Z'],
        ['BEDA26110600000001', '2026-11-06 00:00:00', '2026-11-06 16:10:56', 'Es Teh Manis', '1', '8000', '0', '8000', '1', 'CASH', 'Z'],
      ]);
      expect(isXlsxBuffer(xlsx)).toBe(true);

      const res = await adapter.pullTransactions({ file: xlsx });
      expect(res.fileFormat).toBe('xlsx');
      expect(res.errors).toHaveLength(0);
      expect(res.items).toHaveLength(1);
      expect(res.items[0]?.externalRef).toBe('BEDA26110600000001');
      expect(res.items[0]?.occurredAt.toISOString()).toBe('2026-11-06T09:10:56.000Z');
      expect(res.items[0]?.total).toBe(46000);
      expect(res.items[0]?.lines).toHaveLength(2);

      const legacyXls = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x00]);
      expect(isLegacyXlsBuffer(legacyXls)).toBe(true);
      const legacyRes = await adapter.pullTransactions({ file: legacyXls });
      expect(legacyRes.items).toHaveLength(0);
      expect(legacyRes.errors[0]?.reason).toContain('.xls');
    });
  });

  describe('pushTransactions & templates', () => {
    it('menghasilkan CSV transaksi lengkap dengan kolom sku, status_bayar, dan waktu WIB (PRD 2.2.10)', async () => {
      const res = await adapter.pushTransactions([
        {
          orderCode: 'MTW-261111-0001',
          paidAt: new Date('2026-11-11T12:00:00Z'), // 19:00:00 WIB
          tableLabel: 'A3',
          paymentMethod: 'CASHIER',
          subtotalAmount: 19000,
          discountAmount: 0,
          totalAmount: 19000,
          lines: [
            {
              sku: 'TN-SMT-R',
              olseraProductId: 'OLS-TN-01',
              name: 'Tuna Sambal Matah (Reguler)',
              quantity: 1,
              unitPrice: 19000,
              discountAmount: 0,
              lineTotal: 19000,
            },
          ],
        },
      ]);

      expect(res.kind).toBe('file');
      if (res.kind === 'file') {
        const text = res.content.toString('utf-8');
        expect(text).toContain('kode_pesanan,tanggal,meja,item,sku,qty,harga,diskon,total,metode_bayar,status_bayar');
        expect(text).toContain('2026-11-11 19:00:00');
        expect(text).toContain('TN-SMT-R');
        expect(text).toContain('PAID');
      }
    });

    it('menghasilkan template CSV produk & transaksi yang valid untuk diunggah ulang', async () => {
      const prod = await adapter.pullProducts({ file: buildProductTemplateCsv() });
      expect(prod.errors).toHaveLength(0);
      expect(prod.items.length).toBeGreaterThanOrEqual(3);
      expect(prod.items[0]?.variantGroup).toBe('Tuna Reguler');

      const trx = await adapter.pullTransactions({ file: buildTransactionTemplateCsv() });
      expect(trx.errors).toHaveLength(0);
      expect(trx.items).toHaveLength(1);
    });
  });
});
