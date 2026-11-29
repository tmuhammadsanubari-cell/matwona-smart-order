import { describe, expect, it } from 'vitest';
import { OlseraCsvAdapter, parseRupiah } from './olsera-csv.adapter.js';

describe('OlseraCsvAdapter', () => {
  const adapter = new OlseraCsvAdapter();

  describe('parseRupiah', () => {
    it('mengubah string berformat Rupiah menjadi integer', () => {
      expect(parseRupiah('Rp 45.000')).toBe(45000);
      expect(parseRupiah('45000')).toBe(45000);
      expect(parseRupiah('Rp. 19.500,00')).toBe(19500);
      expect(parseRupiah('33000.0')).toBe(33000);
      expect(parseRupiah('10837.5')).toBe(10838);
      expect(parseRupiah('')).toBeNull();
      expect(parseRupiah(null)).toBeNull();
    });
  });

  describe('pullProducts', () => {
    it('mengimpor produk valid dan mendeteksi error baris tidak valid', async () => {
      const csv = `Kode Produk,SKU,Nama Produk,Kategori,Harga Jual,Stok,Status
OLS-001,TN-SMT,Tuna Sambal Matah,Olahan Tuna,"Rp 45.000",30,Aktif
OLS-002,TN-GPK,Tuna Geprek,Olahan Tuna,"Rp 38.000",25,Aktif
OLS-008,MN-EJR,Es Jeruk,Minuman,,40,Aktif
OLS-009,TN-SMT,Duplikat SKU,Olahan Tuna,"Rp 20.000",10,Aktif
OLS-010,TB-NSP,,Tambahan,"Rp 6.000",,Aktif`;

      const res = await adapter.pullProducts({ file: Buffer.from(csv) });
      expect(res.items).toHaveLength(2);
      expect(res.items[0]).toEqual({
        externalId: 'OLS-001',
        sku: 'TN-SMT',
        name: 'Tuna Sambal Matah',
        categoryName: 'Olahan Tuna',
        price: 45000,
        stock: 30,
        isActive: true,
      });

      // Errors: row 4 (OLS-008 harga kosong), row 5 (OLS-009 SKU duplikat), row 6 (OLS-010 nama kosong)
      expect(res.errors).toHaveLength(3);
      expect(res.errors[0]?.reason).toContain('Harga kosong');
      expect(res.errors[1]?.reason).toContain('SKU duplikat');
      expect(res.errors[2]?.reason).toContain('Nama produk kosong');
    });

    it('mendukung pemetaan kolom kustom', async () => {
      const csv = `Item Name,SKU Code,Price,Cat
Tuna Mayo,TN-MYO,17000,Non-Spicy`;

      const res = await adapter.pullProducts({
        file: Buffer.from(csv),
        columnMapping: {
          'Item Name': 'name',
          'SKU Code': 'sku',
          Price: 'price',
          Cat: 'categoryName',
        },
      });

      expect(res.items).toHaveLength(1);
      expect(res.items[0]?.name).toBe('Tuna Mayo');
      expect(res.items[0]?.price).toBe(17000);
      expect(res.items[0]?.categoryName).toBe('Non-Spicy');
    });

    it('mendukung format ekspor asli Olsera "Penjualan berdasarkan SKU"', async () => {
      const csv = `product,alternative_name,variant,group,sku,barcode,brand,sold qty,currency,subtotal sales amount,discount item amount,prorate discount billing,prorate redeem billing,total sales return,total sales amount,total cost price,profit,total sales order,average qty sold
Bakmie Abon Ayam,,,Bakmie,,,,1.0,IDR,33000.0,0.0,4950.0,0.0,0.0,28050.0,18491.0,9559.0,1.0,1.0
Bakmie Tuna Lada Garam,,,Bakmie,,,,3.0,IDR,105000.0,0.0,15750.0,0.0,0.0,89250.0,40899.0,48351.0,2.0,1.5
Es Kopi Susu,,,Kopi,,,,7.0,IDR,119000.0,0.0,17850.0,0.0,0.0,101150.0,57169.0,43981.0,6.0,1.17`;

      const res = await adapter.pullProducts({ file: Buffer.from(csv) });
      expect(res.errors).toHaveLength(0);
      expect(res.items).toHaveLength(3);
      expect(res.items[0]).toEqual({
        externalId: 'Bakmie Abon Ayam',
        sku: undefined,
        name: 'Bakmie Abon Ayam',
        categoryName: 'Bakmie',
        price: 33000,
      });
      expect(res.items[1]?.name).toBe('Bakmie Tuna Lada Garam');
      expect(res.items[1]?.categoryName).toBe('Bakmie');
      expect(res.items[2]?.name).toBe('Es Kopi Susu');
      expect(res.items[2]?.categoryName).toBe('Kopi');
      expect(res.warnings?.[0]).toContain('laporan penjualan');
    });

    it('laporan penjualan: harga satuan = subtotal / terjual meski pemetaan lama menunjuk subtotal & sold qty', async () => {
      const csv = `product,group,sold qty,subtotal sales amount
Bakmie Tuna Lada Garam,Bakmie,3.0,105000.0
Menu Gratis,Bakmie,2.0,0.0
Harga Campur,Bakmie,3.0,100000.0`;

      const res = await adapter.pullProducts({
        file: Buffer.from(csv),
        columnMapping: { product: 'name', group: 'categoryName', 'sold qty': 'stock', 'subtotal sales amount': 'price' },
      });

      expect(res.items).toHaveLength(1);
      expect(res.items[0]?.price).toBe(35000);
      expect(res.items[0]?.stock).toBeUndefined();
      expect(res.items[0]?.isActive).toBeUndefined();
      expect(res.errors.map((e) => e.row)).toEqual([3, 4]);
    });

    it('tanpa kolom stok & status → tidak mengisi nilai; sel stok kosong → null', async () => {
      const without = await adapter.pullProducts({ file: Buffer.from('Nama Produk,Harga Jual\nTuna Geprek,38000') });
      expect(without.items[0]?.stock).toBeUndefined();
      expect(without.items[0]?.isActive).toBeUndefined();
      expect(without.warnings).toEqual([]);

      const empty = await adapter.pullProducts({ file: Buffer.from('Nama Produk,Harga Jual,Stok\nTuna Geprek,38000,') });
      expect(empty.items[0]?.stock).toBeNull();
    });
  });

  describe('pullTransactions', () => {
    it('mengimpor transaksi Olsera dengan variasi kolom header', async () => {
      const csv = `no_transaksi,tanggal,nama_produk,qty,harga,diskon,metode_bayar
OLS-TRX-101,2026-11-08 11:30:00,Tuna Sambal Matah,2,35000,5000,QRIS
OLS-TRX-101,2026-11-08 11:30:00,Es Teh Manis,2,8000,0,QRIS
OLS-TRX-102,2026-11-08 12:15:00,Bakmie Tuna,1,33000,0,Tunai`;

      const res = await adapter.pullTransactions({ file: Buffer.from(csv) });
      expect(res.errors).toHaveLength(0);
      expect(res.items).toHaveLength(2);

      const trx1 = res.items.find((i) => i.externalRef === 'OLS-TRX-101');
      expect(trx1).toBeDefined();
      expect(trx1?.lines).toHaveLength(2);
      expect(trx1?.total).toBe(35000 * 2 - 5000 + 8000 * 2);
      expect(trx1?.paymentMethod).toBe('QRIS');

      const trx2 = res.items.find((i) => i.externalRef === 'OLS-TRX-102');
      expect(trx2).toBeDefined();
      expect(trx2?.lines).toHaveLength(1);
      expect(trx2?.lines[0]?.name).toBe('Bakmie Tuna');
      // Timestamps without an offset are WIB.
      expect(trx2?.occurredAt.toISOString()).toBe('2026-11-08T05:15:00.000Z');
    });
  });

  describe('pushTransactions', () => {
    it('menghasilkan CSV transaksi sesuai kolom Olsera', async () => {
      const res = await adapter.pushTransactions([
        {
          orderCode: 'MTW-261111-0001',
          // 23.30 UTC is already the next day in WIB.
          paidAt: new Date('2026-11-11T23:30:00Z'),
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
        expect(text).toContain(
          'MTW-261111-0001,2026-11-12 06:30:00,A3,Tuna Sambal Matah (Reguler),TN-SMT-R,1,19000,0,19000,CASHIER,PAID',
        );
      }
    });
  });
});
