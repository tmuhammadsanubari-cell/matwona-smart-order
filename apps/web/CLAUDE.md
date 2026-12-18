# CLAUDE.md — apps/web (Next.js)

Baca `CLAUDE.md` root dan `docs/design/BRAND.md` dulu.

## Rute

| Rute | Pengguna | FR / Task |
|------|----------|-----------|
| `/` (`app/(landing)`) | Publik | FR-012 / S2-06 |
| `/m/[outlet]/t/[token]` | Pelanggan (tamu) | FR-001…004 / S1-04, S1-05, S1-09 |
| `/m/[outlet]/order/[code]` | Pelanggan | FR-007 / S1-09 |
| `/login` | Staf | FR-009 / S1-01 |
| `/cashier` | Kasir | FR-008 / S1-10 |
| `/admin/*` | Owner | FR-010, 011, 013, 017–022 |

## Sudah Ada

- Token brand Tailwind v4 di `src/app/globals.css` (`@theme`), font fallback Plus Jakarta Sans di `layout.tsx`
- Komponen dasar di `src/components/ui` (import dari `@/components/ui`): `Button` (primary/secondary/ghost/danger, `loading`, min. 44 px), `Card` (`muted` untuk item Habis), `Badge` (tone neutral/primary/success/danger/cream), `Input` & `Textarea` (label, hint, error + aria), `BottomSheet` (modal: Escape, klik latar, kunci scroll, fokus terjebak & dikembalikan, `footer` sticky untuk total). Gabung kelas dengan `cx`.
- Pratinjau komponen: `/dev/ui` (hanya `pnpm dev`, 404 di build produksi). Cek di lebar 360 px.
- Cek tampilan otomatis (Playwright/Chromium): `pnpm --filter web ui:check --url http://localhost:3000/<rute> --out <folder> [--click "Nama tombol"] [--fill "Label=nilai"] [--key Escape]` → screenshot 360×740 per langkah + laporan overflow horizontal, target sentuh < 44 px, dan error console. Butuh `npx playwright install chromium` sekali. Simpan screenshot di luar repo.
- Uji dari HP sungguhan: HP & laptop di jaringan yang sama (Wi-Fi kos sering memakai client isolation → pakai Mobile hotspot laptop, IP `192.168.137.1`), buka `http://<IP-laptop>:3000/...`. `allowedDevOrigins: ['192.168.*.*']` di `next.config.ts` mengizinkan JS dev dari IP tersebut; tanpa itu halaman tampil tetapi tidak interaktif.
- Test: Vitest + Testing Library (jsdom), file `*.test.ts(x)` di samping komponen. `contrast.test.ts` membaca token dari `globals.css` dan menguji kontras ≥ 4,5:1 (NFR-014) untuk setiap pasangan teks/latar komponen — tambahkan pasangan baru di sana bila memakai kombinasi warna baru.
- `src/lib/api.ts`: `apiFetch` (header `X-Table-Token`, `Idempotency-Key`, error `ApiClientError`)
- `src/stores/cart.ts`: keranjang Zustand dipersist per token meja. `skipHydration: true` → panggil `loadCartForTable(token)` setelah mount (sudah dilakukan `MenuView`) agar tidak ada hydration mismatch.
- Menu meja `/m/[outlet]/t/[token]` (S1-04): data diambil di server lewat `load-table-menu.ts` (no-store, paralel); token tidak valid → `InvalidQr`, slug salah → redirect; `loading.tsx` skeleton & `error.tsx`. UI di `src/components/menu` (`MenuView`, `CategoryTabs`, `MenuItemCard` dengan stepper ke keranjang). Pencarian `filterMenu` di `src/lib/menu.ts`; foto via `cloudinaryLoader`.
- Keranjang (S1-05) di `src/components/cart`: `CartBar` (fixed bawah, jumlah item + total) dan `CartSheet` (BottomSheet: baris + `QuantityStepper` 1–20, catatan ≤ 120 karakter, subtotal/diskon/total, tombol ke `/m/[outlet]/t/[token]/checkout`). `summarizeCart(lines, menuItems)` mengeluarkan item habis dari total dan menahan checkout; `syncWithMenu` menyamakan nama & harga dengan menu terbaru saat halaman dibuka. Link yang tampil sebagai tombol: `buttonClassName()`.
- Checkout `/m/[outlet]/t/[token]/checkout` (S1-09): `CheckoutView` validasi nama/HP dengan `createOrderSchema.pick(...)`, `placeOrder` (`src/lib/place-order.ts`) dengan satu `Idempotency-Key` per halaman (`uuidV4`, aman di HTTP non-secure), `DUPLICATE_REQUEST` = sukses, `ITEM_UNAVAILABLE` → item dihapus, `PRICE_CHANGED` → harga diperbarui. QRIS tampil nonaktif sampai S2-03. Sukses → `rememberOrder` + kosongkan keranjang → status.
- Status `/m/[outlet]/order/[code]` (S1-09): `OrderStatusView` membaca token meja dari `src/lib/placed-orders.ts` (localStorage, via `useSyncExternalStore`), TanStack Query + `connectRealtime` (`src/lib/socket.ts`); event memperbarui cache, polling 10 dtk saat socket putus. Progres di `src/lib/order-progress.ts`. Menu menampilkan banner "Lihat pesanan aktif".
- `Providers` (TanStack Query) di `src/app/providers.tsx`, dipasang di root layout.
- Staf (S1-10): `/login` (`LoginForm`, `?next=` hanya path internal). Halaman staf memakai `useStaffSession(roles)` (`src/components/auth`) → belum login/sesi habis diarahkan ke `/login?next=…`. Panggil API staf dengan `staffFetch` (`src/lib/staff-api.ts`): 401 → `POST /auth/refresh` sekali lalu ulangi. `apiFetch` otomatis mengirim `X-CSRF-Token` dari cookie `mtw_csrf` untuk POST/PUT/PATCH/DELETE.
- Dashboard kasir `/cashier` (S1-10) di `src/components/cashier`: `useCashierOrders` (GET /orders + socket room kasir; event memperbarui cache tampilan "hari ini", filter lain diambil ulang; refetch saat reconnect; polling 15 dtk saat putus), `useOrderAction`, `OrderCard` (tombol dari `allowedNextStatuses`/`canMarkPaid` server), `CancelOrderSheet`. Logika kolom/WIB di `src/lib/cashier-board.ts`, bunyi di `src/lib/notification-sound.ts` (Web Audio, aktif setelah interaksi pertama).
- Uji di HP tanpa ubah `.env`: `resolveDevUrl` (`src/lib/dev-url.ts`) mengganti host localhost di URL API/socket dengan host halaman saat `next dev`; pasangannya CORS LAN di `apps/api/src/common/cors.ts`.
- Halaman placeholder untuk rute lain (status pesanan, kasir, admin, landing)
- Halaman publik (FR-012): `/` dan `/menu` di `app/(landing)`, komponen di `src/components/landing`. Data menu lewat `MenuDataProvider` (API publik, cadangan `MATWONA_CATALOG`); penyajian (gabung ukuran & Non-Spicy, label pedas, best recommend) di `src/lib/landing-menu.ts`; alamat, jam, dan tautan outlet di `src/lib/outlet-info.ts`. Jangan beri header cache panjang ke `/menu` (hanya `/menu/:path+` untuk foto).

## Konvensi

- Pembaruan FE1 12 Desember 2026: opsi dan ikon QRIS checkout dikomentari sesuai arahan PM. Checkout baru selalu `CASHIER`, termasuk bila `qrisEnabled=true`. Instruksi/nomor pager pelanggan hanya untuk `serviceMode=SELF_PICKUP_PAGER`; event pembayaran memuat ulang DTO publik karena payload event tidak menyertakan nomor pager. Acuan verifikasi terbaru: `docs/qa/2026-12-12-fe1-regression.md`.

- Next.js 16 App Router: `params` di page adalah `Promise`, selalu `await params`.
- Server Component default; `'use client'` hanya untuk interaksi (keranjang, socket, form).
- Data fetching klien: TanStack Query. Realtime: `socket.io-client` ke `NEXT_PUBLIC_SOCKET_URL`, event dari `SocketEvent` di `shared`.
- Validasi form memakai skema Zod dari `shared` (mis. `createOrderSchema`).
- Format uang: `formatRupiah` dari `shared`. Label status: `ORDER_STATUS_LABEL`, `PAYMENT_STATUS_LABEL`.
- Mobile-first: desain di 360 px dulu, target sentuh ≥ 44 px, keranjang sebagai bottom sheet.
- Admin (S1-11): halaman `/admin/*` dibungkus `AdminShell` (`src/components/admin`, wajib ADMIN; halaman berupa client component karena `children` berupa fungsi). `/admin/menu` = `MenuAdmin`: kategori (urutan ↑/↓ via `/categories/reorder`, hapus hanya kategori kosong), menu (toggle Tersedia/Habis, form tambah/ubah, arsip dengan konfirmasi, lihat arsip). Form menu di `src/lib/menu-form.ts`: harga/stok integer ("45.000" diterima), edit hanya mengirim field yang berubah, peringatan Olsera untuk nama/harga/stok item ber-`olseraProductId`. Upload foto menyusul (S2-11).
- `/admin/staff` (FR-021, FR-030) = `StaffAdmin`: daftar karyawan dengan jabatan + hak akses (Administrator / Kasir / Tanpa login), tambah staf (Tanpa login = tanpa email/password, jabatan + PIN wajib), sheet `Jabatan` dan `Hak Akses` (`staff-access-sheets.tsx`), `PositionsCard` (tambah, ubah nama, aktif/nonaktif; tidak ada hapus), rekap absensi. Label di modal absensi dan rekap lewat `staffTag` (`src/lib/staff-label.ts`): jabatan bila ada, jika tidak hak aksesnya.
- `/admin/tables` (S2-05) = `TablesAdmin`: tambah meja satu/banyak (`parseTableLabels` di `src/lib/table-labels.ts`: "1, 2, 3" atau rentang "A1-A10"), ubah, aktif/nonaktif, ganti QR (konfirmasi), unduh PDF QR (semua aktif / terpilih / satu meja; A6 atau grid A4) lewat `downloadTablesQr` (`src/lib/tables-qr-download.ts`, bukan apiFetch karena respons berupa file; 401 → refresh sekali).
- `/admin/sync` (S2-10) = `OlseraSyncView`: unggah CSV → judul kolom dibaca di browser (`readCsvHeaders`, `src/lib/pos-sync-mapping.ts`) → pemetaan diisi dari `GET /pos-sync/mapping`, divalidasi (nama & harga wajib, satu field satu kolom) → opsional `PUT /pos-sync/mapping` → `POST /pos-sync/preview` → `POST /pos-sync/apply`. Hook di `use-pos-sync.ts`. Unduhan file staf (CSV ekspor, PDF QR) lewat `downloadStaffFile` (`src/lib/staff-download.ts`). Admin tidak memasang `<Toaster />`; umpan balik pakai notice inline (`role="status"`/`role="alert"`).
- Jangan menimpa warna varian `Button` lewat `className` (mis. `variant="ghost" className="text-danger"`): urutan kelas di CSS Tailwind yang menentukan, bukan urutan di atribut, sehingga hasilnya tak terduga. Pakai varian: `inverse` (latar hijau gelap/header), `danger-ghost` (aksi batal/hapus ringan).
- Tidak boleh hex warna di komponen; gunakan kelas token (`bg-primary`, `text-cream`, `text-muted`, `border-line`, `rounded-card`). `accent`/`success` jangan untuk teks kecil (kontras ±3,5:1); untuk status "berhasil" pakai `Badge tone="success"` (teks primary di `primary-soft`).
- Teks UI bahasa Indonesia, nada santai dan sopan.
- Gambar menu via `next/image` dari `res.cloudinary.com` (sudah diizinkan di `next.config.ts`).
- Target performa halaman menu: LCP ≤ 2,5 detik di 4G (NFR-001). Hindari library berat di rute pelanggan; Recharts hanya di `/admin`.
