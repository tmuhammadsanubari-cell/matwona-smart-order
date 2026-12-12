# Notebooks

Untuk EDA data transaksi Olsera dan PoC FP-Growth (task S1-12). Hasil (grafik, tabel rule, metrik) dipakai di SDD bagian "Desain Model AI" dan laporan final.

Rencana notebook:
1. `01_eda_transaksi.ipynb`: jumlah transaksi, item per keranjang, distribusi menu, jam ramai.
2. `02_fpgrowth_poc.ipynb`: tuning `min_support`/`min_confidence`, 20 rule teratas.
3. `03_evaluasi.ipynb`: holdout 20%, HitRate@3 / Precision@3 vs baseline terlaris.

Baca data dari folder `data/` di root (di-gitignore). Jangan menyimpan output yang memuat data pelanggan.
Jalankan: `cd apps/reco && uv run jupyter lab`

## Sumber data untuk seluruh tim

Branch Andhika `dika` sudah memuat pipeline pembaca database dan skrip impor/evaluasi. File transaksi Excel dan isi database tidak otomatis ikut saat `git pull`: `.gitignore` mengecualikan `data/` dan `*.xlsx`. Pada pemeriksaan 12 Desember 2026 terhadap `dika` (`d6915a0`), belum ada export transaksi asli yang dilacak Git; CSV yang ada di `apps/api/test/fixtures` adalah data fiktif untuk tes parser.

Gunakan file export yang dibagikan Andhika melalui kanal tim atau database tim yang sudah berisi transaksi. Konfigurasi `DATABASE_URL` API dan `RECO_DATABASE_URL` AI harus menunjuk ke host/database yang sama (URL Python memakai driver `postgresql+psycopg`). `RECO_INTERNAL_KEY` harus sama pada kedua layanan. Docker bersifat opsional; database tim atau PostgreSQL yang sudah tersedia dapat dipakai langsung.

Untuk evaluasi file yang sama tanpa mengubah database, dari `apps/reco`:

```bash
uv run python -m scripts.demo_reco --excel "/lokasi/file-transaksi-tim.xlsx"
```

Skrip menerima export per pesanan dengan kolom `order no`, `order time`, `item name`, dan `order status`. Lokasi file diberikan oleh pemakai; tidak bergantung pada folder Downloads laptop Andhika. File kosong atau format salah dilaporkan dengan jelas. Jangan menjalankan `seed_synthetic_orders.py` sebagai pengganti data tim untuk validasi transaksi nyata.

Detail pemeriksaan integrasi: [catatan integrasi dan data tim](../../../docs/qa/2026-12-12-team-data-integration.md).
