# Verifikasi FE1 — 12 Desember 2026

## Cakupan dan acuan

Arahan PM: QA A4 di issue #135 (sumber event rekomendasi), penghentian sementara QRIS checkout, dan QA F4 / issue #128 (instruksi serta nomor pager berdasarkan mode outlet). Dokumen acuan: `CLAUDE.md`, panduan web/API, bagian FE1 `PEMBAGIAN-TUGAS.md`, `BACKLOG.md`, PRD FR-004/005/007/015/016/019/026, kontrak `API.md`, ADR 0003, dokumen brand/mobile/aset FE1, dan laporan QA 2 Desember. Laporan QA 9 Desember terbaru dibaca dari issue #135, termasuk F4 dan A4.

## Kesegaran branch

Semua remote di-fetch sebelum integrasi dan diperiksa ulang sebelum push. Seluruh ujung branch remote saat pemeriksaan merupakan ancestor dari branch kerja `fajri` setelah integrasi.

| Sumber | Commit ujung yang diperiksa | Hasil |
| --- | --- | --- |
| `main` | `740c554` | Termuat |
| `fajri` lama | `6e07175` | Termuat |
| `feat/fajri-fe1-backlog` | `0ed4534` | Termuat melalui `main` |
| BE `irham` | `4cfd157` | Termuat |
| FE2 `feat/fe2-completion` | `a9bf3ea` | Termuat |
| AI `dika` | `d6915a0` | Termuat |

`fajri` menjadi branch tunggal FE1. Integrasi AI berkonflik pada retrain API dan halaman admin rekomendasi. Resolusi mempertahankan parser retrain BE yang mendukung payload lama/baru, halaman FE2 dengan data nyata dan penanganan error, serta perubahan AI untuk sumber event, zona waktu, training kosong, dan penghapusan endpoint performa duplikat.

## Hasil per permintaan

| Permintaan | Hasil |
| --- | --- |
| QA A4: jangan mencatat semua event keranjang sebagai `CART_ASSOCIATION` | Perbaikan dari AI diintegrasikan. `IMPRESSION`, `CLICK`, `ADD_TO_CART` memakai `item.source`, termasuk respons campuran; fallback ke sumber panel hanya untuk kontrak lama tanpa field sumber. Ditambah regresi frontend untuk semua jenis event dan sumber campuran. |
| Kegagalan metrik tidak menghambat pemesanan | Error API dan akses sessionStorage ditangkap; penambahan item tetap berjalan. |
| QRIS checkout disembunyikan dengan komentar kode | Opsi dan ikon QRIS dikomentari. Semua checkout baru mengirim `CASHIER`, termasuk bila API mengirim `qrisEnabled=true` atau field belum tersedia. Mengaktifkannya kembali memerlukan perubahan kode. |
| QA F4: teks pager mengikuti mode outlet | Instruksi pengambilan pager hanya untuk `SELF_PICKUP_PAGER` yang belum bayar dan belum batal. Mode `TABLE_SERVICE` dan field mode yang tidak tersedia mendapat instruksi kasir biasa. |
| #128: nomor pager pelanggan | Blok Nomor Pager muncul hanya pada mode self pickup dengan nomor terisi. Nomor kosong/whitespace dan pesanan batal tidak menampilkan blok. |
| Pembaruan pager realtime | Event publik tidak menyertakan pager. Setelah event pembayaran/status dengan kode pesanan yang sesuai, cache dipatch dan DTO publik dimuat ulang memakai token meja. |

## Batas perubahan FE1

Atas arahan Fajri, seluruh edit tambahan di area AI/Data dan deployment pada commit `bd9c1ea` telah dibatalkan. Perubahan query rekomendasi dan dua tes backend tambahan juga dikembalikan ke baseline integrasi `ea94f94`. README umum, API, dan PRD dikembalikan ke baseline agar FE1 tidak mengubah status area anggota lain.

Perubahan FE1 yang dipertahankan hanya komponen checkout, panel rekomendasi, status pelanggan, tes frontend, skrip regresi browser, dan catatan tugas FE1. Kode asli dari branch BE/FE2/AI yang sebelumnya digabung tetap termuat; itu adalah kontribusi pemilik area, bukan implementasi tambahan FE1. Acuan audit batas kode: `git diff ea94f94 -- apps/api apps/reco infra packages/shared tools` tidak menghasilkan perubahan.

Temuan sumber data dan nama variabel deploy pada pemeriksaan sebelumnya diserahkan sebagai catatan untuk pemilik area; perubahan kode/panduan area tersebut tidak lagi dibawa sebagai pekerjaan FE1.

## Pengujian lokal

Lingkungan: Windows, Node 24.13.0 dan pnpm 10.34.9. Pemeriksaan akhir batas FE1 menjalankan lint/typecheck/unit test/build dan browser. E2E dengan PostgreSQL/Redis dijalankan CI; Docker lokal tidak dinyalakan kembali. Hasil migrasi/E2E lokal pada sesi awal dicatat sebagai bukti historis, bukan pemeriksaan data asli tim.

| Pemeriksaan | Hasil |
| --- | --- |
| Install frozen lockfile dan generate Prisma | Lulus; URL DB pengujian disediakan ke proses, tanpa commit secret |
| Lint shared/API/web | Lulus |
| Typecheck shared/API/web | Lulus |
| Unit/komponen web | 327 lulus |
| Unit API | 263 lulus setelah tambahan backend FE1 dikembalikan |
| Migrasi database kosong (sesi awal) | Keempat migrasi lulus |
| E2E API + Postgres/Redis nyata | 65 tes; pemeriksaan akhir melalui CI |
| Build produksi shared/API/web | Lulus |
| Reco Python | 10 tes lulus; `ruff check` dan `ruff format --check` lulus |
| Browser Chromium build produksi | 24 skenario lulus pada 360 dan 390 px; tanpa overflow horizontal atau page error JavaScript |

Regresi browser menguji 8 kombinasi checkout dan pengiriman pesanan, serta 16 kombinasi status pesanan: dua lebar layar, dua mode outlet, dua nilai toggle QRIS, dan dua kondisi pembayaran. Screenshot dan `results.json` disimpan di folder temporer `matwona-fe1-mobile`. Data API untuk pemeriksaan browser adalah fixture terkontrol; ini terpisah dari 65 pengujian integrasi API dengan database nyata.

Cara mengulang pemeriksaan browser: jalankan build produksi, `pnpm --filter web start`, lalu `node apps/web/scripts/fe1-regression.mjs`. Port 3000 dan 4000 harus tersedia; skrip membuka server fixture hanya pada loopback. Skrip menutup browser dan server fixture setelah selesai.

## Handoff dan batas verifikasi

- Sesuai arahan Fajri, deployment dilakukan backend. Tidak ada klaim sudah deploy atau sudah diuji pada staging/production tim.
- Backend: jalankan migrasi sesuai `DEPLOY.md`, deploy dari commit gabungan, periksa API/socket URL dan CORS web, lalu jalankan smoke pelanggan → kasir → pager pada lingkungan target.
- QA: ulangi A4/F4 dan #128 pada HP/staging; uji printer fisik dan notifikasi sungguhan tetap menjadi tugas QA/BE terkait.
- PM: konfirmasi penghentian sementara QRIS checkout pada rilis ini; toggle admin tidak akan menampilkan opsi QRIS selama kode masih dikomentari.
- S2-06 masih membutuhkan pemeriksaan performa dan URL final; S4-07 masih memerlukan poster/video akhir dari QA. Pekerjaan tersebut tidak dinyatakan selesai oleh perbaikan A4/F4.
- Satu perintah gabungan seed/start API lokal ditolak pemeriksaan otomatis dengan pesan `blocked by policy`, tanpa rincian alasan. Database integrasi telah berhasil diuji secara terpisah; pemeriksaan browser menggunakan fixture yang terdokumentasi di atas.
- Peringatan deprecation driver `pg` dan loader konfigurasi Vite muncul pada tes yang lulus. Ini tidak dihitung sebagai bukti seluruh aplikasi bebas bug; tidak ada jaminan tanpa bug hanya dari pengujian otomatis.
