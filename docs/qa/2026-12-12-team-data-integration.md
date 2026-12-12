# Pemeriksaan integrasi dan sumber data tim — 12 Desember 2026

Pemeriksaan ini melanjutkan regresi FE1 dengan acuan kerja seluruh tim: FE1, FE2, backend, serta branch AI/Data milik Andhika.

## Sumber branch dan data

- Remote sudah di-fetch ulang. Branch Andhika adalah `origin/dika`, ujung `d6915a0`, penulis `andhikamf`.
- Commit tersebut, pipeline AI `a0104fd`, perbaikan backend `4cfd157`, dan pekerjaan FE2 `a9bf3ea` sudah menjadi ancestor dari branch gabungan `fajri`.
- `apps/reco/app/db.py` membaca transaksi dari PostgreSQL; `seed_real_orders.py` mengimpor export per pesanan yang diberikan melalui `--excel`.
- Pemeriksaan tree `dika` dan riwayat file data belum menemukan export transaksi XLSX/CSV asli atau dump database yang dilacak Git. `data/` dan `*.xlsx` dikecualikan oleh `.gitignore`. CSV parser di `apps/api/test/fixtures` diberi label fiktif dalam README-nya.
- Jadi kode data Andhika sudah ikut ter-pull; isi database dan file Excel di laptop anggota tidak ikut berpindah melalui branch tersebut. Verifikasi transaksi nyata memerlukan export bersama atau koneksi database tim yang memang tersedia.

## Masalah integrasi yang diperbaiki

1. Skrip `apps/reco/scripts/demo_reco.py` sebelumnya membaca path Downloads absolut milik satu pengembang saat modul diimpor. Sekarang input eksplisit `--excel`, import tidak membaca file, dan error file/kolom/data kosong ditangani. Evaluasi ini tidak menulis database atau membuat pesanan pengganti.
2. `DEPLOY.md` dan komentar template Cloud Run sebelumnya meminta `INTERNAL_API_KEY`, sedangkan API dan Python membaca `RECO_INTERNAL_KEY`. Panduan disamakan dengan kode agar backend dan AI tidak memakai nama variabel berbeda dan menghasilkan penolakan `X-Internal-Key`.
3. Petunjuk sumber data tim ditambahkan pada `apps/reco/notebooks/README.md`: API dan AI memakai database yang sama, kunci internal yang sama, serta export yang sama. Docker bukan prasyarat bila PostgreSQL/database tim sudah tersedia.

## Perbaikan mesin lokal

Docker mencoba mengintegrasikan distro `Ubuntu` yang terdaftar dengan path disk yang tidak ditemukan. Referensi distro lama dilepas dari pengaturan Docker setelah file pengaturan dicadangkan. Engine berhasil diuji kembali (`29.1.3`), dan dua container tes `matwona-fe1-test-*` yang dibuat dalam sesi sebelumnya dibersihkan. Distro `Ubuntu-Pantun` dan PostgreSQL Windows yang sudah ada tidak dihapus atau diubah datanya. Docker kemudian dihentikan kembali.

Perubahan pengaturan Docker bersifat lokal dan tidak dimasukkan ke Git. Cadangan berada di folder pengaturan Docker dengan nama `settings-store.before-matwona-wsl-fix.json`.

## Status verifikasi

- Regresi sebelumnya: 327 tes web, 265 unit API, 65 E2E API, 10 tes Python, dan 24 skenario browser lulus; CI PR #142 hijau pada `af37388`. E2E tersebut memakai database pengujian, dan browser memakai fixture API.
- Empat regresi tambahan menguji import demo tanpa baca file, pesan file hilang, validasi kolom, dan export kosong. Hasil ini menguji perbaikan skrip; bukan bukti pemrosesan export transaksi nyata tim.
- Pengujian terhadap data asli Andhika belum diklaim dilakukan karena file dan koneksi database tim belum ditemukan dalam sumber yang tersedia.
- Pemeriksaan otomatis menolak perintah akses PostgreSQL lokal menggunakan kredensial contoh (`blocked by policy`, tanpa rincian). Perintah yang ditolak tidak dijalankan; autentikasi database atau pengaturan keamanannya tidak diubah.

Langkah lanjutan tim: Andhika membagikan lokasi export atau akses database yang dipakai, backend memastikan URL database API/AI dan `RECO_INTERNAL_KEY` selaras, lalu QA mengulangi alur pelanggan → rekomendasi → kasir → pager pada lingkungan tersebut. Data asli tetap dibagikan melalui kanal tim yang sesuai, mengikuti pengecualian data mitra dalam repo.
