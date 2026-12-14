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

## Handoff tim setelah sinkronisasi branch

Pada 14 Desember, `git pull --ff-only origin fajri` menghasilkan `Already up to date`. Ujung `main`, `irham`, `dika`, dan `feat/fe2-completion` sudah menjadi ancestor branch `fajri`. PR #142 tetap menjadi tempat review integrasi; tiga pemeriksaan CI pada commit `b91a436` lulus.

| Peran | Tindak lanjut dari QA retest |
| --- | --- |
| QA — Naufal | Retest N1/N2 pada staging; uji keranjang dengan model rekomendasi terlatih agar sumber `CART_ASSOCIATION` terlihat; lanjut uji HP fisik dan kondisi API mati. |
| BE — Irham | Verifikasi N2 dan item impor yang aktif/tidak aktif pada database staging. |
| AI — Andhika | Tambahkan tes `apps/reco` untuk A1, A2, A5 sebagaimana disarankan QA. |
| PM — Rizki | Putuskan K1: apakah promo nominal tetap dihitung per porsi. |
| FE1 — Fajri | N1 sudah diimplementasikan dan ditandai untuk retest QA; tidak ada perubahan lanjutan sebelum hasil staging. |
| FE2 — Taura; SA — Deven | Menerima status integrasi untuk koordinasi analitik owner dan dokumentasi; tidak ada temuan baru yang ditugaskan langsung kepada keduanya dalam laporan ini. |

A8, dua endpoint performa rekomendasi, masih terbuka dengan prioritas rendah menurut QA. Tidak ada klaim bahwa pengujian staging/produksi sudah selesai.
