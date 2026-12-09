# Serah terima aset visual FE1 untuk S4-07

Materi berikut tersedia di repo untuk QA (@valtheen) saat menyusun poster dan video promosi Matwona. Ini adalah serah terima aset FE1; poster, rekaman alur produk, video final, dan persetujuan mitra tetap ditangani QA bersama tim.

## Identitas brand

| Kebutuhan | Berkas | Catatan |
| --- | --- | --- |
| Logo pada latar hijau | `apps/web/public/brand/matwona-logo.png` | PNG transparan, 710 × 168 px. |
| Logo pada latar terang | `apps/web/public/brand/matwona-logo-green.png` | PNG transparan, 710 × 168 px. |
| Warna | `#106F4D`, `#069D70`, `#FFFFCA` | Ikuti `docs/design/BRAND.md` dan Brand Guideline mitra. |
| Tagline | “Two worlds. One table. Simply, makan.” | Teks pada landing page. |

## Foto produk asli

| Kelompok | Contoh berkas | Ukuran |
| --- | --- | --- |
| Olahan tuna | `apps/web/public/menu/tuna-matah-reguler.png`, `tuna-dabu-reguler.png`, `tuna-lada-reguler.png` | Masing-masing 1024 × 1024 px, transparan. |
| Bakmie | `apps/web/public/menu/bakmie-tuna.png`, `bakmie-ayam.png` | Masing-masing 1024 × 1024 px, transparan. |
| Minuman | `apps/web/public/menu/kopi-susu-ice.png`, `black-tea-ice.png` | Masing-masing 1024 × 1024 px, transparan. |

Asal dan padanan seluruh foto ada di `apps/web/public/menu/credits.json` dan `docs/design/MOBILE-CONTENT.md`. Pakai file PNG asli untuk komposisi final agar resolusinya penuh. `tuna-matah-reguler-hero.webp` adalah versi ringan untuk landing mobile, bukan master poster. Pertahankan seluruh produk dalam bingkai tanpa crop atau perubahan proporsi; sediakan ruang kosong sesuai rasio foto. Jangan memasangkan foto ke menu lain. Foto suasana dari Wikimedia Commons pada landing memerlukan atribusi sesuai sumber, jadi paket di atas memakai foto produk dari mitra.

## Yang masih diperlukan untuk menutup S4-07

- QA menyusun poster dan video akhir dengan aset di atas.
- BE menyediakan URL production atau staging yang siap direkam; QA merekam alur QR meja, menu, kasir, dan owner.
- QA dan mitra memeriksa klaim harga, promosi aktif, kontak, dan jam buka sebelum publikasi.
- Simpan tautan hasil final dan bukti persetujuan di issue S4-07, lalu serahkan ke PM untuk R-03.
