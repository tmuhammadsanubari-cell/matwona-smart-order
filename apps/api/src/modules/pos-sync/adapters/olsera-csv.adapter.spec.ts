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
