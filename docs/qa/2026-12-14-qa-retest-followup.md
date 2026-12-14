# Tindak lanjut QA retest kedua — 14 Desember 2026

Sumber: `QARetestKEDUA.pdf` dari QA, pengujian 13 Desember pada branch `fajri` commit `4ede0ab`. Dokumen QA menyatakan Fitur A (QRIS dan teks pager), B (sumber event rekomendasi dan perbaikan AI), dan C (analitik owner) lolos pada lingkungan lokal dengan data seed. Hasil itu tidak membuktikan perilaku staging/produksi.

## Temuan baru

| ID | Pemilik | Tindak lanjut |
| --- | --- | --- |
| N1 | FE1 (Fajri) | Toggle QRIS di pengaturan outlet dihapus dari UI dan diganti penjelasan bahwa QRIS checkout sementara nonaktif. Menyimpan mode layanan/pengaturan lain tidak mengirim `qrisEnabled`, sehingga nilai yang ada di server tidak berubah. Tes UI mencakup nilai awal QRIS `true` dan `false`. |
| N2 | BE (Irham) | Perbaikan kategori saat aktivasi ulang item terarsip sudah ada di commit `4c632a1` pada branch `irham`; commit itu digabung ke `fajri`. Tes API setelah merge: 264 lulus. QA staging tetap diperlukan. |

## Batas verifikasi dari QA

- Rekomendasi keranjang pada data tes masih fallback `POPULAR_NOW`; sumber `CART_ASSOCIATION` dari model terlatih belum diuji langsung.
- Database staging/produksi, HP fisik, printer, dan Telegram sungguhan belum diuji.
- Pengamatan kasir berjam-jam, analitik sebelum 07.00 WIB, dan keadaan API mati belum dicoba.
- K1 (aturan promo nominal per porsi) menunggu keputusan PM; A8 (dua endpoint performa rekomendasi) berprioritas rendah.

## Pemeriksaan integrasi lokal

- `origin/irham` commit `4c632a1` digabung ke `fajri` melalui merge commit `8f9e652`.
- Shared build, 329 tes web, 264 tes API, lint dan typecheck web, serta build produksi web lulus setelah perbaikan N1.
- QA perlu mengulang N1 di staging; N2 dan sumber rekomendasi terlatih tetap perlu verifikasi dengan data nyata.
