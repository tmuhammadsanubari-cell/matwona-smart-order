# Laporan Review & Testing — Kolom "Review" (13 item)

**Proyek:** matwona-smart-order · **Tanggal:** 2 Desember 2026 · **Basis:** `main` @ `6b4d26d`, PR #125 (`feat/fajri-fe1-backlog`), PR #27 (`feature/S2-10-sync-mapping`)
**Acuan:** `docs/PRD.md` (rev. 1.2) bagian 2.2.3, 2.2.10, 2.2.13–2.2.19; `docs/API.md`

---

## 1. Ringkasan

| #       | ID     | Judul singkat                                | Sumber kode    | Hasil                    | Rekomendasi                                                   |
| ------- | ------ | -------------------------------------------- | -------------- | ------------------------ | ------------------------------------------------------------- |
| 52      | S2-03  | Pilih ulang metode saat QRIS gagal           | PR #125        | ✅ Lulus (catatan minor) | Approve setelah PR #125 merge                                 |
| 89      | FE1-01 | Status pesanan bereaksi ke `payment.updated` | PR #125        | ✅ Lulus                 | Approve setelah PR #125 merge                                 |
| 104     | S3-12  | Varian menu + pop-up kategori                | main + PR #125 | ✅ Lulus                 | Approve                                                       |
| 27 / 59 | S2-10  | Halaman sinkronisasi Olsera                  | PR #27         | ⚠️ Perlu perbaikan       | Selesaikan konflik merge, tinjau aturan stok kosong           |
| 92      | BE-01  | Dokumentasi endpoint di `docs/API.md`        | main           | ⚠️ Perlu perbaikan       | Perbaiki rute rekomendasi yang tidak cocok                    |
| 103     | S3-11  | Mode layanan + toggle QRIS                   | main           | ⚠️ Sebagian              | Instruksi pager salah mode; 2 AC belum ada; tanpa test        |
| 105     | S3-13  | Station printer + ESC/POS LAN                | main           | ⚠️ Sebagian              | Cetak otomatis & agen cetak lokal belum ada                   |
| 107     | S3-15  | Pengingat cek stok kasir                     | main           | ❌ Bug                   | Jam pengingat "membeku" saat halaman dibuka                   |
| 106     | S3-14  | Notifikasi Telegram/WhatsApp                 | main           | ❌ Bug                   | Pesan Telegram gagal bila ada karakter Markdown               |
| 102     | FE2-02 | Halaman promo admin vs aturan server         | main           | ❌ Gagal AC              | Form tidak bisa atur periode/hari/item; server tanpa validasi |
| 108     | S3-16  | Absensi staf dengan PIN                      | main           | ❌ Gagal AC keamanan     | Tidak ada pembatasan tebakan PIN                              |
| 109     | S3-17  | Kuota promo                                  | main           | ❌ Bug (terbukti)        | Pengembalian kuota salah hitung + race condition              |

Temuan per item juga sudah diposting sebagai komentar di masing-masing issue dan di PR #27 (2 Des 2026).

**Hasil singkat:** 3 item siap disetujui, 4 perlu perbaikan kecil/sedang, 5 punya bug atau acceptance criteria (AC) yang belum terpenuhi. Semua test otomatis lulus. Masalahnya ada pada perilaku yang belum diuji, bukan test yang gagal.

---

## 2. Hasil Testing Otomatis

| Target           | Lint | Typecheck | Unit test API | Unit test Web | E2E API (CI GitHub)  |
| ---------------- | ---- | --------- | ------------- | ------------- | -------------------- |
| `main` @ 6b4d26d | ✅   | ✅        | ✅ 196/196    | ✅ 211/211    | —                    |
| PR #125          | ✅   | ✅        | ✅ 198/198    | ✅ 219/219    | ✅ `api-e2e` SUCCESS |
| PR #27           | ✅   | ✅        | ✅ 203/203    | ✅ 240/240    | ✅ `api-e2e` SUCCESS |

Lingkungan: Windows 11, Node 24.14, pnpm 10.34.9. Semua dijalankan lokal kecuali kolom E2E.

**Batas pengujian:**

- E2E API lokal (Postgres + Redis) **tidak dijalankan** karena Docker Desktop gagal menyala di mesin reviewer. Kolom E2E memakai hasil CI GitHub Actions pada PR.
- Belum ada uji manual di staging, uji printer fisik, maupun kirim Telegram/WhatsApp sungguhan.
- Uji tampilan 360 px tidak diulang. Hasil dari penulis PR #125 dikutip apa adanya.

**Test reproduksi tambahan (dibuat reviewer, lulus = bug terbukti):** lihat #109 di bawah.

**Celah cakupan test:** tidak ada satu pun test untuk modul `outlet`, `notifications`, penolakan QRIS saat `qrisEnabled=false`, dan endpoint set PIN staf. Ini sesuai catatan di issue, dan sampai sekarang belum dilengkapi.

---

## 3. Temuan per Item

### ✅ #52 S2-03 — Pilih ulang metode saat QRIS gagal (PR #125)

- QRIS `FAILED`/`EXPIRED` dan pesanan `CANCELLED` memunculkan kartu "Pilih ulang metode pembayaran", isi keranjang dipulihkan, lalu diarahkan ke checkout. Charge QRIS tidak dibuat lagi untuk pesanan yang sudah batal (`enabled` hanya saat `PENDING`).
- **Minor:** `retryPayment` memakai `item.menuItemId` yang bisa `null` (menu sudah dihapus), sehingga checkout ulang akan gagal validasi. Flag `fromRecommendation` juga tidak ikut dipulihkan. Saran: lewati item tanpa `menuItemId` dan beri tahu pelanggan.
- Dampak kecil karena QRIS dimatikan untuk Matwona.

### ✅ #89 FE1-01 — Status pesanan bereaksi ke `payment.updated` (PR #125)

- Listener sudah ada sejak sebelumnya. PR #125 menambah test realtime (status berubah ke PAID tanpa refresh). Lulus.

### ✅ #104 S3-12 — Varian menu & pop-up kategori

- Sesuai AC PRD 2.2.16: kartu gabungan per `variant_group`, varian habis `disabled`, label "Stok tinggal N", field `variantGroup/variantLabel/spiceLevel` di form admin, dan test `menu-groups.test.ts`.
- **Saran kecil:** stepper jumlah di pop-up varian belum dibatasi sisa stok; server tetap menolak saat pesanan dibuat.

### ⚠️ #59 S2-10 / PR #27 — Halaman sinkronisasi Olsera

- **Blokir merge:** PR tertinggal 3 commit dari `main` dan **konflik di `docs/PEMBAGIAN-TUGAS.md`**. Perlu rebase/merge ulang.
- Perbaikan bug di PR sudah benar dan teruji: harga dari laporan penjualan = subtotal ÷ terjual, stok/status tidak diubah oleh laporan penjualan, jam ekspor WIB, kolom `sku` + `status_bayar`, mapping divalidasi Zod, dan header `Content-Disposition` diekspos.
- **Perlu keputusan:** sel stok **kosong** pada export produk diartikan `null` (stok tak terbatas). Menu yang tadinya stok 3 bisa jadi tak terbatas hanya karena sel kosong. Saran: tampilkan perubahan ini sebagai peringatan di pratinjau, atau pertahankan nilai lama.
- Status selain `nonaktif/inactive/false/0` (mis. "Habis", "tidak aktif") dianggap **aktif**.
- Belum dikerjakan (diakui penulis): menu yang tidak ada di file ditandai untuk ditinjau (PRD 2.2.10), uji 500 baris ≤ 10 detik, dan uji dengan file asli dari mitra.

### ⚠️ #92 BE-01 — `docs/API.md`

- Endpoint Sprint 3B (outlet, attendance, PIN, print/tickets, olsera-test, stock-reminder) sudah tercatat.
- **Tidak cocok:** dokumen menulis `GET /public/recommendations`, padahal rute di kode adalah **`GET /recommendations/public`** (`recommendations.controller.ts:37`).
- **Tidak terdokumentasi & duplikat:** `POST /recommendations/events` (publik) sama persis dengan `POST /public/recommendation-events`. `GET /recommendations/suggest` dan `/recommendations/public` juga duplikat.
- **Keamanan (terkait):** kedua endpoint event rekomendasi bersifat publik dan memakai `@Body()` **tanpa ZodValidationPipe**, padahal menulis ke database. Saran: hapus duplikat dan tambahkan validasi skema.
- PR #125 sudah menambahkan `POST /public/orders/preview` dan `GET /public/outlets/:slug/promos` ke dokumen.

### ⚠️ #103 S3-11 — Mode layanan & toggle QRIS

- ✅ Toggle `qrisEnabled`/`serviceMode` dapat disimpan dan cache menu di-invalidate. Server menolak QRIS di **dua titik**: saat membuat pesanan (`orders.service.ts:63`) dan saat membuat charge (`payments.service.ts`).
- **Bug:** instruksi "…pelunasan & pengambilan pager" di halaman status (`order-status-view.tsx:170`) muncul untuk semua pesanan bayar di kasir, **tanpa memeriksa `serviceMode`**, sehingga outlet `TABLE_SERVICE` juga melihat teks pager.
- **AC belum ada (diakui PRD):** pesanan bayar-di-kasir yang belum lunas masih bisa dipindah ke `CONFIRMED` pada mode `SELF_PICKUP_PAGER` (aturan belum ada di `order-status.machine.ts`). Nomor pager juga belum ada.
- **Tanpa test:** tidak ada test penolakan QRIS maupun modul outlet.
- Catatan kode: pola `this.prisma.outlet?.findUnique ? … : null` hanya untuk menyesuaikan mock test. Bila mock tidak punya `outlet`, penolakan QRIS terlewati tanpa ketahuan. Lebih baik perbaiki mock-nya.

### ⚠️ #105 S3-13 — Station printer & ESC/POS LAN

- ✅ Pemetaan kategori → station, pemecahan struk kasir + tiket per station, station nonaktif dilewati, encoder ESC/POS, tes printer, timeout 2,5 dtk, dan error yang jelas tanpa membuat pesanan gagal. Ada `print.service.spec.ts`.
- **AC belum ada (diakui PRD):** cetak **otomatis** saat lunas/dikonfirmasi dan **agen cetak lokal**. Tanpa agen ini, kirim ke printer LAN dari API di Cloud Run **tidak akan sampai** ke printer di jaringan outlet. Ini kritis untuk target 7 Des.
- **Keamanan (rendah, khusus admin):** host/port station bebas diisi, lalu server membuka koneksi TCP ke alamat tersebut. Ini bisa dipakai untuk memindai jaringan internal server. Saran: batasi ke IP privat LAN (192.168.x/10.x) dan port 9100.

### ❌ #107 S3-15 — Pengingat cek stok

- **Bug:** `wibHour` dihitung **sekali** saat komponen dibuat (`useState` di `cashier-dashboard.tsx:68`). Jika kasir membuka dashboard jam 10.00 dan tidak me-refresh, pengingat jam 11.00/15.00/18.00 **tidak pernah muncul**. Padahal dashboard kasir biasanya dibiarkan terbuka seharian. Saran: perbarui jam lewat interval per menit.
- **Bug UX:** banner juga muncul setiap kali ada stok menipis, di luar jam pengingat, tetapi judulnya tetap "Pengingat Cek Stok (HH:00 WIB)" sesuai jam saat halaman dibuka.
- AC "pengingat dikirim dari server walau dashboard tertutup" belum ada (diakui PRD/API.md, rencana S3-23).

### ❌ #106 S3-14 — Notifikasi Telegram/WhatsApp

- ✅ Non-blocking (`void`), timeout 4 dtk, kegagalan hanya di-log, token ditampilkan tersamar, tombol tes melaporkan hasil per kanal, catatan item ikut dikirim.
- **Bug:** pesan dikirim dengan `parse_mode: 'Markdown'`, tetapi nama pelanggan, nama menu, dan **catatan item** (diisi bebas oleh pelanggan) disisipkan **tanpa escape**. Catatan seperti `sambal_dipisah` atau nama `Budi*` membuat Telegram menolak pesan (HTTP 400 "can't parse entities"), sehingga notifikasi pesanan itu **hilang diam-diam**. Saran: escape karakter `_ * [ \``, atau kirim tanpa `parse_mode`.
- URL webhook WhatsApp tidak divalidasi sebagai URL `https://`. Server mengirim POST ke alamat apa pun yang diisi admin (SSRF, khusus admin).
- `whatsappWebhookUrl` dikembalikan utuh ke klien. Jika URL berisi token, sebaiknya disamarkan seperti token Telegram.
- **Tanpa test** untuk modul notifikasi.

### ❌ #102 FE2-02 — Halaman promo admin vs aturan server

- **Gagal AC FR-020:** form hanya mengirim judul, deskripsi, tipe, nilai, minimal belanja, dan kuota. **Tidak ada input periode (mulai–selesai), hari aktif, item terkait, maupun banner.** Akibatnya setiap promo dari UI berlaku 30 hari untuk **semua item** dan semua hari.
- **Server tanpa validasi:** `POST /promos` memakai `@Body()` biasa tanpa Zod. Contoh: diskon `PERCENT` 150 diterima (dipotong ke harga sehingga menu jadi gratis), judul kosong menyebabkan error 500, nilai non-angka menjadi `NaN`/0.
- **Menyesatkan:** jika API gagal, halaman menampilkan **2 promo contoh palsu** seolah data asli, dan toggle tetap mengubah tampilan walau API gagal.
- **Bug di `main` (diperbaiki PR #125):** perbandingan `endsOn >= now` pada kolom `@db.Date` membuat promo berakhir sehari lebih awal (setelah 07.00 WIB di hari terakhir). Hari aktif juga dihitung dengan jam server UTC. PR #125 memperbaikinya dengan `wibDateOnly`/`wibDayOfWeek`.

### ❌ #108 S3-16 — Absensi staf dengan PIN

- ✅ PIN disimpan sebagai hash bcrypt, absen masuk ganda dan pulang tanpa masuk ditolak, rekap per tanggal/staf, ada `attendance.service.spec.ts`.
- **Gagal AC keamanan:** **tidak ada batas percobaan PIN** (AC: 5x/10 menit/staf). PIN 4 digit hanya 10.000 kombinasi, sehingga siapa pun yang login sebagai kasir bisa menebak PIN staf lain dengan skrip dalam hitungan menit.
- `POST /staff` (buat staf) **tidak memvalidasi PIN** (bisa "1" atau "abc"), berbeda dengan `PATCH /staff/:id/pin` yang mewajibkan 4–6 digit. Body juga tanpa Zod.
- **Race condition:** absen masuk dicek lalu dibuat tanpa transaksi/unique index, sehingga ketukan ganda bisa membuat 2 shift terbuka.
- Biaya bcrypt di-hardcode 8, tidak memakai `BCRYPT_COST` dari env.

### ❌ #109 S3-17 — Kuota promo

- **Bug 1 (terbukti dengan test):** saat kuota tersisa lebih sedikit dari jumlah pesanan, kuota dipakai sebanyak porsi yang didiskon saja (mis. 2). Namun saat pesanan **dibatalkan/kedaluwarsa**, kuota dikembalikan sebanyak **seluruh jumlah baris** (mis. 5).
  - Skenario: kuota 1000, terpakai 998, pesan 5 Tuna → terpakai 1000. Batal → terpakai **995** (seharusnya 998). Tercipta 3 porsi diskon ekstra.
  - Lokasi: `staff-orders.service.ts` `restorePromoQuota` dan `payments.service.ts` `restoreOrderStock`, keduanya memakai `item.quantity`.
  - Saran: simpan jumlah porsi yang didiskon per baris (kolom baru), lalu kembalikan sejumlah itu.
- **Bug 2 (race condition):** baris promo tidak dikunci (`FOR UPDATE`), dan increment `usedQuantity` tanpa syarat. Dua pesanan bersamaan saat sisa kuota 1 akan **sama-sama** mendapat diskon (kuota terlampaui). Saran: `updateMany` bersyarat `usedQuantity <= maxQuantity - qty` lalu cek `count`, atau kunci baris promo seperti menu.
- Belum ada test untuk pengembalian kuota.

---

## 4. Prioritas Perbaikan (sebelum target mitra 7 Des)

1. **#109** pengembalian kuota & race condition (uang/diskon salah).
2. **#108** batas percobaan PIN (keamanan, AC eksplisit).
3. **#106** escape Markdown Telegram (notifikasi hilang diam-diam).
4. **#107** jam pengingat stok yang membeku (fitur praktis tidak jalan).
5. **#102** lengkapi form promo + validasi Zod di `POST /promos`; hapus data contoh palsu.
6. **#105** keputusan jalur cetak LAN dari cloud (agen lokal) + cetak otomatis.
7. **#103** instruksi pager sesuai mode; aturan "lunas sebelum CONFIRMED"; test penolakan QRIS.
8. **PR #27** selesaikan konflik; putuskan aturan sel stok kosong.
9. **#92** samakan rute rekomendasi di dokumen, hapus duplikat, validasi body.
10. Tambah test untuk modul `outlet`, `notifications`, dan PIN.

---

## 5. Lampiran — Test Reproduksi #109

Dijalankan sementara di `apps/api/src/modules/orders/` lalu dihapus (tidak di-commit). Hasil: **lulus**, artinya bug terbukti.

```ts
const priced = priceOrder([{ menuItemId: TUNA, quantity: 5, fromRecommendation: false }], menu, [
  promo /* max 1000, used 998 */,
]);
expect(priced.promoUsageIncrements?.get('promo-quota')).toBe(2); // kuota terpakai 2 → 1000
// restorePromoQuota(tx, order) dengan mock tx.promo.updateMany
expect(used).toBe(995); // seharusnya 998
```
