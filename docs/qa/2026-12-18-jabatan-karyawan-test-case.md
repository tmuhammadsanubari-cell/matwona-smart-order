# Test Case — Jabatan Karyawan & Hak Akses (S3-28 s.d. S3-32)

**Tanggal:** 18 Desember 2026 · **Branch:** `docs/S3-28-jabatan-karyawan`
**Acuan:** `docs/PRD.md` 2.2.19 (FR-021, FR-030), UAT-12 (Lampiran E); `docs/API.md` bagian "Jabatan Karyawan" dan "Staf"

Dokumen ini memetakan acceptance criteria ke test otomatis dan memuat skenario manual (UAT-12) yang harus dicek sebelum PR digabung.

---

## 1. Hasil Testing Otomatis

| Target | Lint | Typecheck | Unit test API | Unit test Web | E2E API |
| ------ | ---- | --------- | ------------- | ------------- | ------- |
| Branch ini (lokal) | ✅ | ✅ | ✅ 326/326 | ✅ 374/374 | ✅ 75/75 (8 file, termasuk `staff-positions.e2e-spec.ts`: 10 test) |

Lingkungan: Windows 11, Node 24, pnpm, Postgres + Redis dari `pnpm infra:up`. Migrasi `20261218065000_staff_positions_and_no_login` sudah dijalankan di DB lokal dan seed berhasil (jabatan Kasir/Dapur/Bar per outlet).

Cek tampilan 360 px (Playwright, login admin seed, `/admin/staff`): tanpa overflow horizontal dan tanpa error console pada halaman, sheet Tambah Staf (akses "Tanpa login") dan sheet Hak Akses. Semua tombol baru (Jabatan, Hak Akses, Tambah Jabatan, Ubah Nama, Nonaktifkan) setinggi ≥ 44 px.

---

## 2. Pemetaan Acceptance Criteria ke Test

| # | Kriteria | Test otomatis |
| - | -------- | ------------- |
| A1 | Admin menambah, mengubah nama, dan menonaktifkan jabatan; jabatan tidak pernah dihapus; nama unik per outlet (tanpa beda huruf besar/kecil) | `positions.service.spec.ts`; e2e "jabatan: CRUD, duplikat, RBAC"; `staff-admin.test.tsx` (PositionsCard) |
| A2 | Hanya ADMIN yang boleh mengelola jabatan | e2e RBAC (kasir → 403); `@Roles('ADMIN')` di controller |
| A3 | Karyawan "Tanpa login" dibuat tanpa email/password, wajib jabatan + PIN | `staff.service.spec.ts`; e2e "karyawan tanpa login"; validasi `createStaffSchema`; `staff-admin.test.tsx` |
| A4 | Jabatan nonaktif tidak bisa dipilih untuk staf | `staff.service.spec.ts`; e2e "jabatan nonaktif"; `useActivePositions` hanya memuat jabatan aktif |
| A5 | Akun tanpa login tidak pernah mendapat sesi (login, MFA, refresh, token) | `auth.service.spec.ts` (5 test "Karyawan tanpa login"); e2e |
| A6 | Karyawan tanpa login tampil di modal absensi dengan jabatannya dan bisa clock in/out dari perangkat kasir | `attendance.service.spec.ts`; e2e "absen masuk dan pulang"; `cashier-dashboard.test.tsx` |
| A7 | Rekap absensi memuat jabatan (`userPositionName`) | `attendance.service.spec.ts`; `staff-admin.test.tsx` (rekap); `staff-label.test.ts` |
| A8 | `PATCH /staff/:id/access`: naik dari Tanpa login butuh email, turun butuh PIN + jabatan; menurun mencabut sesi seketika; tidak bisa mengubah akses akun sendiri; akses sama ditolak | `staff.service.spec.ts`; e2e "naikkan/turunkan akses", "akses sendiri" |
| A9 | Reset password dan reset 2FA ditolak untuk akun tanpa login | `staff.service.spec.ts`; e2e |
| A10 | Staf berriwayat absensi tidak bisa dihapus | `staff.service.spec.ts`; e2e "hapus ditolak" |
| A11 | Konsistensi DB: `email`, `password_hash`, `role` terisi bersamaan atau kosong bersamaan | e2e "CHECK constraint" |
| A12 | Migrasi memberi jabatan awal Kasir/Dapur/Bar dan menautkan kasir lama ke Kasir | Diverifikasi di DB lokal (Bar 0, Dapur 0, Kasir 2 staf); seed |

---

## 3. Skenario Manual (UAT-12)

Prasyarat: `pnpm infra:up`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`. Gunakan lebar 360 px (DevTools atau HP). Akun: `admin@matwona.local` / `Admin123!`, `kasir@matwona.local` / `Kasir123!`.

| ID | Langkah | Hasil yang diharapkan | Hasil |
| -- | ------- | --------------------- | ----- |
| M1 | Login admin → `/admin/staff` → kartu **Jabatan Karyawan** → isi "Waitress" → **Tambah Jabatan** | Jabatan Waitress muncul dengan "0 staf". Menambah "waitress" (huruf kecil) ditolak sebagai duplikat | ☐ |
| M2 | **Ubah Nama** jabatan Waitress menjadi "Pelayan", lalu **Nonaktifkan** | Nama berubah; jabatan nonaktif tidak muncul di pilihan jabatan saat tambah staf | ☐ |
| M3 | **+ Tambah Staf Baru** → Hak Akses "Tanpa login (hanya absen PIN)" | Kolom email dan password hilang; jabatan dan PIN wajib diisi | ☐ |
| M4 | Isi nama "Budi Dapur", jabatan Dapur, PIN 6 digit → simpan | Budi muncul di daftar dengan label "Dapur" dan "Tidak login", teks "Tanpa email (absen PIN saja)"; tombol Reset Password tidak ada | ☐ |
| M5 | Login sebagai kasir → `/cashier` → buka absensi → pilih Budi → masukkan PIN → Masuk | Budi ada di daftar dengan jabatannya; absen masuk tercatat | ☐ |
| M6 | Ulangi dengan PIN salah 5 kali | Percobaan dibatasi (429 `RATE_LIMITED`) | ☐ |
| M7 | Absen pulang sebagai Budi | Absen pulang tercatat | ☐ |
| M8 | Admin → rekap absensi | Baris Budi menampilkan jabatan "Dapur" | ☐ |
| M9 | Admin → **Hak Akses** pada Kasir 1 → "Tanpa login" (isi PIN bila belum ada) | Sesi Kasir 1 langsung tidak berlaku (halaman kasir meminta login ulang) dan `kasir@matwona.local` tidak bisa login; Kasir 1 masih ada di daftar absensi | ☐ |
| M10 | Admin → **Hak Akses** pada Budi → "Kasir", isi email | Budi mendapat akun login sementara dan wajib ganti password di login pertama | ☐ |
| M11 | Admin → **Hak Akses** pada akun admin sendiri | Ditolak ("tidak boleh mengubah hak akses sendiri") | ☐ |
| M12 | Admin → **Jabatan** pada Budi → pilih Bar → simpan | Label berubah ke "Bar" di daftar, modal absensi, dan rekap | ☐ |
| M13 | Admin → **Hapus** pada staf yang sudah punya riwayat absensi | Ditolak dengan pesan agar menonaktifkan saja | ☐ |
| M14 | Ulangi M3–M4 dan M9 di lebar 360 px | Tidak ada teks terpotong atau scroll horizontal | ☐ (sudah dicek otomatis, lihat bagian 1) |

---

## 4. Catatan

- Pesan error aturan bisnis (mis. email sudah dipakai, jabatan nonaktif) tersedia lewat kode error di `packages/shared/src/error-codes.ts`; teks UI berbahasa Indonesia.
- Header AdminShell di 360 px memperlihatkan lencana "Admin" yang menimpa tautan "Keamanan" (tinggi 40 px < 44 px). Ini sudah ada sebelum perubahan ini dan di luar cakupan S3-28 s.d. S3-32; sebaiknya dibuat issue tersendiri.
- PRD header versi tetap 1.2 sampai PR direview PM (rzkisptraa); revisi tercatat sebagai 1.3 (menunggu review PM).
