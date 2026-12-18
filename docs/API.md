# Kontrak API — Matwona Smart Order

Base URL lokal: `http://localhost:4000/api`. Spesifikasi lengkap (contoh request/response, kode error) ada di `docs/PRD.md` bagian 4.3–4.5. File ini adalah daftar kerja yang **wajib diperbarui** setiap kali endpoint ditambah/diubah.

Legenda status: ⬜ belum · 🟨 sedang dikerjakan · ✅ selesai & teruji

CORS: hanya origin di `WEB_ORIGIN` (dipisah koma). Di luar `NODE_ENV=production`, origin LAN `http://192.168.*.*:3000` juga diterima (HTTP & Socket.IO) agar web bisa diuji di HP lewat Wi-Fi/hotspot laptop.

Header khusus:
- `X-Table-Token`: token meja (akses pelanggan)
- `Idempotency-Key`: UUID per pembuatan pesanan
- `X-CSRF-Token`: wajib pada request staf yang mengubah data
- `X-Internal-Key`: API → reco

## Health
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET | `/health` | publik |
| ✅ | GET | `/health/ready` | publik |

## Auth (FR-009)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | POST | `/auth/login` | publik |
| ✅ | POST | `/auth/refresh` | cookie refresh |
| ✅ | POST | `/auth/logout` | publik (cookie refresh opsional) |
| ✅ | GET | `/auth/me` | staf |

Catatan implementasi (S1-01):
- Cookie: `mtw_access` (HttpOnly, path `/`, 15 menit), `mtw_refresh` (HttpOnly, path `/api/auth`, 7 hari), `mtw_csrf` (bisa dibaca JS, path `/`). Semua `SameSite=Lax`; `Secure` aktif saat `NODE_ENV=production` atau `COOKIE_SECURE=true`. `COOKIE_DOMAIN` opsional untuk web & api beda subdomain.
- `login` & `refresh` → `{ success: true, data: { user: AuthUser, csrfToken } }`. Kirim `csrfToken` sebagai header `X-CSRF-Token` pada request staf `POST/PUT/PATCH/DELETE` (selain endpoint publik); jika tidak cocok → 403 `FORBIDDEN`.
- `login`: email/password salah → 401 `UNAUTHORIZED`; gagal ke-5 berturut-turut atau akun masih terkunci → 423 `ACCOUNT_LOCKED` (`details.lockedUntil`); akun nonaktif → 401 dan semua refresh token dicabut.
- `refresh`: rotasi setiap dipakai. Memakai ulang token lama mencabut semua sesi user. Gagal → 401 dan cookie dihapus.
- `logout` sengaja publik (menyimpang dari PRD 4.3 "✅") agar tetap bisa mencabut refresh token & menghapus cookie walau access token sudah kedaluwarsa.
- Semua endpoint wajib login kecuali yang ditandai `@Public()`. Klien non-browser boleh memakai `Authorization: Bearer <access>` (tanpa cek CSRF). Endpoint ber-`@Roles(...)` menolak role lain dengan 403 `FORBIDDEN`.

## Publik (FR-001…007, FR-012, FR-015)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET | `/public/outlets/:slug` | publik |
| ✅ | GET | `/public/outlets/:slug/menu` | publik |
| ✅ | GET | `/public/outlets/:slug/promos` | publik |
| ✅ | GET | `/public/tables/:token` | publik |
| ✅ | POST | `/public/orders` | table token |
| ✅ | POST | `/public/orders/preview` | table token |
| ✅ | GET | `/public/orders/:code` | table token |
| ✅ | POST | `/public/orders/:code/pay` | table token |
| ✅ | GET | `/public/recommendations` | publik |
| ✅ | POST | `/public/recommendation-events` | publik |

Catatan implementasi (S1-06):
- `POST /public/orders` wajib header `X-Table-Token` dan `Idempotency-Key` (UUID). Body `{ customerName, customerPhone?, paymentMethod: "CASHIER"|"QRIS", items: [{ menuItemId, quantity, note?, fromRecommendation?, expectedUnitPrice? }], recommendationSessionId? }` (skema `createOrderSchema`). Field lain (mis. harga/total dari klien) diabaikan.
- 201 → `PublicOrderDto`: `{ orderCode, table, customerName, status, paymentMethod, paymentStatus, subtotalAmount, discountAmount, totalAmount, items: [{ menuItemId, name, quantity, unitPrice, discountAmount, lineTotal, note }], createdAt }`. `CASHIER` → `paymentStatus = UNPAID`; `QRIS` → `PENDING` (transaksi Midtrans dibuat terpisah di S2-01).
- Harga & total selalu dihitung ulang dari DB (NFR-007). `expectedUnitPrice` opsional, yaitu harga yang dilihat pelanggan; jika berbeda dari DB → 409 `PRICE_CHANGED` (`details.items: [{ menuItemId, name, expectedUnitPrice, unitPrice }]`).
- Item tidak dikenal, diarsipkan, ditandai habis, atau stok kurang (dijumlah per menu) → 409 `ITEM_UNAVAILABLE` (`details.items: [{ menuItemId, name }]`). Dicek lebih dulu daripada `PRICE_CHANGED`.
- Stok item yang dilacak (`stock != null`) dikurangi dalam transaksi yang sama dengan `SELECT … FOR UPDATE`, lalu cache menu publik di-invalidate.
- Kode pesanan `MTW-YYMMDD-XXXX` (tanggal WIB, nomor urut per hari, diserialisasi dengan advisory lock).
- `Idempotency-Key` yang sudah dipakai → 409 `DUPLICATE_REQUEST` dengan `details.order` = pesanan awal (hanya jika meja sama; meja lain tanpa `details`). Request ulang tidak dihitung rate limit.
- Rate limit (NFR-009): maks. `ORDER_RATE_LIMIT_MAX` (5) pesanan per `ORDER_RATE_LIMIT_WINDOW_SEC` (600 dtk) per meja **dan** per IP → 429 `RATE_LIMITED`. Counter di Redis; bila Redis mati, memakai counter in-memory per instance. IP klien diambil dari `X-Forwarded-For` sesuai `TRUST_PROXY_HOPS` (default 1, untuk Cloud Run).
- Token tidak valid/kosong/meja nonaktif → 400 `INVALID_TABLE_TOKEN`. Header `Idempotency-Key` bukan UUID → 400 `VALIDATION_ERROR`.
- Diskon promo dihitung di server saat pesanan dibuat. Setelah commit, `order.created` dipancarkan ke room kasir (S1-08).
- `POST /public/orders/preview` menerima header `X-Table-Token` dan body `{ items: [{ menuItemId, quantity, expectedUnitPrice?, fromRecommendation? }] }`. Respons `{ subtotalAmount, discountAmount, totalAmount }` menggunakan aturan harga dan promo yang sama seperti pembuatan pesanan tanpa mengurangi stok/kuota. Hasil hanya pratinjau; harga dan ketersediaan dihitung ulang saat pesanan dikirim. Dibatasi 60 permintaan/menit per meja dan IP.
- `GET /public/orders/:code` (S1-08) wajib header `X-Table-Token` → `PublicOrderDto`. Hanya pesanan yang dibuat dari meja token tersebut; kode milik meja lain/tidak dikenal → 404 `NOT_FOUND`; token tidak valid → 400 `INVALID_TABLE_TOKEN`.

Catatan implementasi (S3-11, S3-12, S3-17; `fc6dbba`):
- `GET /public/outlets/:slug/menu` sekarang juga mengembalikan `outlet.qrisEnabled` dan `outlet.serviceMode` (`SELF_PICKUP_PAGER` | `TABLE_SERVICE`) agar checkout menyembunyikan QRIS dan halaman status menampilkan instruksi yang sesuai (FR-026).
- Item menu publik memuat `variantGroup`, `variantLabel`, `spiceLevel` (null bila bukan varian). Web mengelompokkan item ber-`variantGroup` sama dalam satu kategori menjadi satu kartu (FR-027). `stock` hanya dikirim bila stok dilacak dan tersisa 1–5 (untuk label "sisa sedikit").
- `GET /public/outlets/:slug` → `PublicOutletInfoDto` (nama, tagline, alamat, WhatsApp, koordinat, jam buka, `qrisEnabled`, `serviceMode`; tanpa token/rahasia).
- `GET /public/outlets/:slug/promos` → `PublicPromoDto[]` (promo aktif sesuai tanggal kalender WIB `wibDateOnly` dan kuota tersisa > 0).
- `POST /public/orders/preview` (header `X-Table-Token`, body `{ items }`) → `OrderPricePreviewDto` (pratinjau subtotal, diskon promo WIB, total tanpa membuat pesanan atau mengurangi stok).
- `POST /public/orders` dengan `paymentMethod = "QRIS"` saat outlet mematikan QRIS → 400 `VALIDATION_ERROR` "Pembayaran QRIS saat ini dinonaktifkan untuk outlet ini. Silakan bayar di kasir."
- Promo dengan kuota (`maxQuantity`) hanya berlaku bila sisa kuota > 0; diskon dihitung paling banyak sebanyak sisa kuota, lalu `usedQuantity` bertambah dalam transaksi yang sama. Kuota dikembalikan saat pesanan dibatalkan kasir atau QRIS kedaluwarsa.
- Setelah pesanan dibuat, notifikasi ke Telegram/webhook WhatsApp dikirim non-blocking (FR-029); bila ada item yang stoknya turun ke ≤ 5, peringatan stok ikut dikirim.

## Pembayaran (FR-005)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | POST | `/public/orders/:code/pay` | table token |
| ✅ | POST | `/payments/midtrans/notification` | signature |

Catatan implementasi (S2-01, S2-02):
- Bila outlet mematikan QRIS (`qrisEnabled = false`, default seed Matwona), `POST /public/orders/:code/pay` → 400 `VALIDATION_ERROR` "Pembayaran QRIS sedang dinonaktifkan oleh outlet." (FR-026).
- `POST /public/orders/:code/pay` (S2-01): Membuat transaksi Snap QRIS dengan batas waktu 15 menit. Wajib header `X-Table-Token` dari meja yang memesan. Mengembalikan `{ orderCode, snapToken, redirectUrl, expiresAt }`. Bila Midtrans API sedang mock/sandbox placeholder, token otomatis disimulasikan agar alur tetap berjalan.
- `POST /payments/midtrans/notification` (S2-02): Webhook publik notifikasi status transaksi Midtrans. Wajib verifikasi signature SHA-512 `SHA512(order_id + status_code + gross_amount + serverKey)`. Signature tidak valid, atau `MIDTRANS_SERVER_KEY` kosong/masih placeholder (`xxxx`), → 403 `FORBIDDEN`. Untuk simulasi lokal, isi key dummy yang mengandung `mock`: charge disimulasikan dan signature webhook dihitung dengan key tersebut. Idempoten (jika sudah PAID, abaikan). Pada status `settlement` / `capture`, pesanan ditandai `PAID` dan dipancarkan event `payment.updated`. Pada `expire`, `cancel`, atau `deny`, pesanan dibatalkan (`CANCELLED`), stok dikembalikan ke database, dan event `payment.updated` dipancarkan ke kasir dan pelanggan.

## Pesanan (FR-006, FR-008)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET | `/orders` | CASHIER, ADMIN |
| ✅ | GET | `/orders/:id` | CASHIER, ADMIN |
| ✅ | PATCH | `/orders/:id/status` | CASHIER, ADMIN |
| ✅ | POST | `/orders/:id/mark-paid` | CASHIER, ADMIN |
| ✅ | POST | `/orders/:id/cancel` | CASHIER, ADMIN |
| ✅ | GET | `/orders/:id/tickets` | CASHIER, ADMIN |
| ✅ | POST | `/orders/:id/print` | CASHIER, ADMIN |

Catatan implementasi (S3-13, S3-20, S3-21, cetak per station, FR-024):
- `GET /orders/:id/tickets` → `SplitPrintTicket[]`: tiket pertama selalu struk kasir (station `cashier`, berisi harga, subtotal, diskon, total, metode & status bayar, `pagerNumber` bila ada, dan baris "Self Pick-up (Ambil Pager)" pada mode `SELF_PICKUP_PAGER`); lalu satu tiket per station lain yang memiliki item (`kitchen`, `bar`, …) tanpa harga, dengan catatan item & nomor pager. Station item = `categories.printerStation`. Station nonaktif dilewati. Setiap tiket punya `plainText` siap cetak dan info printer (`type`, `host`, `port`). Pesanan outlet lain → 404.
- `POST /orders/:id/print` body opsional `{ stationId?, mode?: "auto"|"direct"|"agent" }` (tanpa body = semua tiket) → `PrintStationResult[]` (`{ stationId, stationName, type, success, message, dispatchedVia? }`). Tipe `NETWORK_LAN` dibatasi hanya ke IP privat LAN (`192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`) port `9100`. Bila `mode = "agent"` atau env `PRINT_DISPATCH_MODE=agent`, tiket (beserta `escPosBase64`) dipancarkan lewat event Socket.IO `print.tickets` untuk agen cetak lokal (`tools/print-agent/`); selain itu dikirim langsung via TCP (timeout 2,5 dtk). Gagal tidak melempar error, cukup `success: false` + pesan. `stationId` tidak ada di pesanan → 404.
- **Cetak otomatis (S3-21):** server memancarkan `print.tickets` secara non-blocking saat pesanan lunas (`AUTO_PAID`, mode `SELF_PICKUP_PAGER`) atau saat dikonfirmasi (`AUTO_CONFIRMED`, mode `TABLE_SERVICE`). Untuk deploy Cloud Run, jalankan `tools/print-agent/agent.mjs` di perangkat kasir dalam jaringan LAN outlet (S3-20).

Catatan implementasi (S1-07, S3-18, S3-19):
- Semua endpoint mengembalikan `StaffOrderDto` = `PublicOrderDto` (memuat `pagerNumber` & `serviceMode`) + `{ id, customerPhone, cancelReason, paidAt, updatedAt, allowedNextStatuses, canMarkPaid }`. UI kasir cukup menampilkan tombol sesuai `allowedNextStatuses` (sudah memperhitungkan syarat bayar) dan `canMarkPaid`.
- Hanya pesanan outlet staf dengan `source = DIGITAL`; pesanan outlet lain → 404 `NOT_FOUND`.
- `GET /orders?status=&from=YYYY-MM-DD&to=YYYY-MM-DD&q=` → terbaru dulu, maks. 200. Tanggal dalam WIB, inklusif; tanpa `from`/`to` = hari ini (WIB). `q` mencocokkan sebagian kode pesanan atau label meja persis (tanpa beda huruf besar/kecil). `from > to` → 400.
- `PATCH /orders/:id/status` body `{ status: CONFIRMED|PREPARING|SERVED|COMPLETED }`. Aturan dari `order-status.machine.ts`: transisi tidak sah → 409 `INVALID_STATUS_TRANSITION`; QRIS belum lunas → CONFIRMED, bayar di kasir belum lunas → CONFIRMED pada mode `SELF_PICKUP_PAGER` (S3-18), atau belum lunas → COMPLETED → 409 `PAYMENT_NOT_COMPLETED`. Kasir pertama yang memproses dicatat di `handledByUserId`.
- `POST /orders/:id/mark-paid` body opsional `{ pagerNumber? }` (maks. 20 karakter, S3-19) hanya untuk `paymentMethod = CASHIER`, `paymentStatus = UNPAID`, dan belum batal; selain itu 409 `INVALID_STATUS_TRANSITION`. Mengisi `paymentStatus = PAID`, `paidByUserId`, `paidAt`, `pagerNumber` (bila diisi), dan mencatat baris `payments` (`provider = CASHIER`).
- `POST /orders/:id/cancel` body `{ reason }` (5–200 karakter). Hanya dari NEW/CONFIRMED. Stok item yang dilacak dan kuota promo (sesuai `order_items.discounted_quantity`, S3-17) dikembalikan dalam transaksi yang sama lalu cache menu di-invalidate.
- Perubahan dilakukan bersyarat pada status saat dibaca: bila dua kasir mengubah pesanan yang sama bersamaan, yang kalah mendapat 409 `INVALID_STATUS_TRANSITION` ("muat ulang") dan stok tidak dikembalikan dua kali.
- Setiap perubahan memancarkan `order.updated` (status/batal) atau `payment.updated` (tandai lunas) ke room kasir & pesanan (S1-08).

## Menu (FR-010)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET/POST | `/categories` | ADMIN |
| ✅ | PUT/DELETE | `/categories/:id` | ADMIN |
| ✅ | PATCH | `/categories/reorder` | ADMIN |
| ✅ | GET | `/menu-items` | CASHIER, ADMIN |
| ✅ | POST | `/menu-items` | ADMIN |
| ✅ | PUT/DELETE | `/menu-items/:id` | ADMIN |
| ✅ | PATCH | `/menu-items/:id/availability` | CASHIER, ADMIN |
| ✅ | POST | `/menu-items/:id/image` | ADMIN |
| ✅ | DELETE | `/menu-items/:id/image` | ADMIN |

Catatan implementasi (S1-03):
- `GET /public/outlets/:slug/menu` → `PublicMenu`: `{ outlet, categories: [{ id, name, items: [{ id, name, description, price, imageUrl, isAvailable }] }] }`. Hanya kategori aktif yang punya item non-arsip; urut `sortOrder` lalu nama. `isAvailable = false` bila ditandai habis **atau** `stock = 0`. Harga promo menyusul di S3-08.
- Cache Redis key `menu:v1:<slug>`, TTL 60 detik, di-invalidate setiap perubahan kategori/item. Bila Redis mati, API langsung membaca DB (tidak error).
- `GET /categories` → `CategoryDto[]` (dengan `itemCount` item non-arsip). `POST` body `{ name, sortOrder?, isActive? }`. `PUT /categories/:id` parsial. `PATCH /categories/reorder` body `{ ids: [...] }` wajib memuat **semua** kategori outlet; `sortOrder` = posisi. `DELETE` hanya untuk kategori tanpa item (termasuk arsip) → selain itu 409 `CATEGORY_NOT_EMPTY`.
- `GET /menu-items?categoryId=&archived=true|false` (default non-arsip) → `MenuItemDto[]`, termasuk `olseraProductId` & `lastSyncedAt` untuk ikon "tersinkron Olsera".
- `POST /menu-items` body `{ categoryId, name, price, description?, stock?, sku?, isAvailable?, sortOrder? }`; `PUT /menu-items/:id` parsial (field yang tidak dikirim tidak berubah). Harga integer Rupiah ≥ 0. SKU unik per outlet → 409 `SKU_TAKEN`. Kategori outlet lain → 404.
- `PATCH /menu-items/:id/availability` body `{ isAvailable }`; item arsip → 404.
- `DELETE /menu-items/:id` **mengarsipkan** (`isArchived = true`), tidak menghapus permanen; response `MenuItemDto`.
- (S3-12, S3-13) `POST/PUT /categories` menerima `printerStation` (string 1–40, default `"kitchen"`; mengacu ke `id` di `outlet.printerStations`). `POST/PUT /menu-items` menerima `variantGroup` (≤ 80), `variantLabel` (≤ 60), `spiceLevel` (≤ 40), masing-masing boleh `null`.

Catatan implementasi (S2-11, foto menu):
- `POST /menu-items/:id/image` **multipart/form-data**, field `file` (+ header `X-CSRF-Token` seperti mutasi lain). JPG/PNG/WebP maks. 2 MB (`MENU_IMAGE_TYPES`, `MENU_IMAGE_MAX_BYTES` di `shared`); jenis dicek dari **isi file** (magic bytes), bukan dari `Content-Type`. Tanpa file / format lain / > 2 MB → 400 `VALIDATION_ERROR` (`details.field = "file"`); > 4 MB ditolak multer sebelum dibaca → 413 `VALIDATION_ERROR` "Ukuran file terlalu besar.". Item arsip/outlet lain → 404. Response `MenuItemDto` dengan `imageUrl` baru.
- Foto diunggah ke Cloudinary (signed upload REST, kredensial `CLOUDINARY_*` di `.env`) dengan `public_id` tetap `matwona/<outletId>/menu/<itemId>`: unggah ulang **menimpa** foto lama (`overwrite` + `invalidate`), URL memuat nomor versi sehingga cache browser ikut berganti. Foto asli dibatasi 1600 px sisi terpanjang saat disimpan; tampilan memakai transformasi `w_<lebar>,f_auto,q_auto` dari web (`cloudinary-loader.ts`).
- Kredensial kosong atau Cloudinary gagal/timeout 15 detik → 502 `IMAGE_UPLOAD_FAILED`; `imageUrl` lama tidak berubah.
- `DELETE /menu-items/:id/image` → `imageUrl = null` (menu kembali memakai placeholder). File di Cloudinary dibiarkan dan akan ditimpa bila item diberi foto lagi.
- Setiap perubahan foto meng-invalidate cache menu publik.

## Meja & QR (FR-011)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET/POST | `/tables` | ADMIN |
| ✅ | PUT | `/tables/:id` | ADMIN |
| ✅ | POST | `/tables/:id/regenerate-token` | ADMIN |
| ✅ | GET | `/tables/qr.pdf` | ADMIN |

Catatan implementasi (S1-02):
- `GET /tables` → `DiningTableDto[]` (`id, label, capacity, qrToken, isActive`) milik outlet admin, diurutkan natural (`2` sebelum `10`).
- `POST /tables` body `{ label, capacity? }` atau bulk `{ labels: ["A1","A2"] }` (maks. 100) → 201 `DiningTableDto[]`. Label di-trim, maks. 20 karakter, unik per outlet; bentrok → 409 `TABLE_LABEL_TAKEN` (`details.labels`).
- `PUT /tables/:id` body parsial `{ label?, capacity?, isActive? }` (minimal satu field). Meja outlet lain → 404 `NOT_FOUND`. Meja tidak dihapus; nonaktifkan dengan `isActive: false`.

Catatan implementasi (S2-04):
- `POST /tables/:id/regenerate-token` (tanpa body) → `DiningTableDto` dengan `qrToken` baru (acak 128-bit base62). Token lama langsung ditolak `GET /public/tables/:token` (400 `INVALID_TABLE_TOKEN`); QR lama harus dicetak ulang. Pesanan yang sudah ada tidak terpengaruh. Meja outlet lain → 404.
- `GET /tables/qr.pdf?ids=<uuid,uuid>&layout=a6|a4grid` → **file PDF** (`Content-Type: application/pdf`, `Content-Disposition: attachment`), bukan JSON. Default semua meja **aktif** outlet admin, layout `a6` (satu kartu A6 per halaman); `a4grid` = 4 kartu A6 per lembar A4 dengan garis potong. Meja nonaktif & meja outlet lain tidak dicetak; bila tidak ada yang tersisa → 404 `NOT_FOUND` (JSON). Query salah → 400.
- Isi QR: `<PUBLIC_WEB_URL>/m/<slug>/t/<token>`; `PUBLIC_WEB_URL` kosong → origin pertama `WEB_ORIGIN`. Kartu memuat nama Matwona + tagline (logo SVG resmi menyusul), "Meja <label>" (font mengecil otomatis untuk label panjang), "Scan untuk pesan", warna brand.

## Promo & Staf (FR-020, FR-021)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET/POST | `/promos` | ADMIN |
| ✅ | PUT | `/promos/:id` | ADMIN |
| ✅ | PATCH | `/promos/:id/toggle` | ADMIN |
| ✅ | DELETE | `/promos/:id` | ADMIN |
| ✅ | GET | `/staff` | ADMIN |
| ✅ | POST | `/staff` | ADMIN |
| ✅ | PATCH | `/staff/:id/toggle` | ADMIN |
| ✅ | PATCH | `/staff/:id/password` | ADMIN |
| ✅ | PATCH | `/staff/:id/pin` | ADMIN |
| ✅ | PATCH | `/staff/:id/position` | ADMIN |
| ✅ | PATCH | `/staff/:id/access` | ADMIN |
| ✅ | PATCH | `/staff/:id/mfa/reset` | ADMIN |
| ✅ | DELETE | `/staff/:id` | ADMIN |

Catatan implementasi (diperbarui 9 Des):
- `GET /promos` → `PromoDto[]` terbaru dulu, termasuk `itemCount` dan `menuItemIds` (kosong = berlaku untuk semua menu).
- `PUT /promos/:id` menerima perubahan parsial (`updatePromoSchema`, Zod): judul, deskripsi, banner HTTPS, tipe/nilai diskon (PERCENT maks. 100), minimal belanja, kuota, hari aktif, tanggal mulai–selesai (`startsOn <= endsOn`), status aktif, dan `menuItemIds` milik outlet.
- `POST /promos` divalidasi `createPromoSchema` (Zod): `{ title (2–80), description? (≤ 300), bannerUrl? (HTTPS), discountType: "PERCENT"|"NOMINAL", discountValue (int > 0; maks. 100 untuk PERCENT), minPurchase? (int ≥ 0), maxQuantity? (int ≥ 1 atau null), activeDays? (1–7), startsOn? (YYYY-MM-DD), endsOn? (YYYY-MM-DD ≥ startsOn), menuItemIds? (UUID milik outlet) }`. Response `PromoDto` memuat `bannerUrl`, `maxQuantity`, dan `usedQuantity`.
- `POST /staff` divalidasi `createStaffSchema` (Zod) → `StaffDto`. Body: `{ name, access: "NONE"|"CASHIER"|"ADMIN", email?, password?, pin? (4–6 digit), positionId? (UUID) }`. `CASHIER`/`ADMIN`: `email` wajib, `password` opsional (bila kosong dipakai password sementara bawaan dan akun wajib ganti password saat login pertama). `NONE` (karyawan tanpa login): `positionId` dan `pin` **wajib**, `email`/`password` **tidak boleh** dikirim; `users.email`, `password_hash`, `role` dibiarkan NULL. Jabatan harus milik outlet dan aktif. Email dipakai staf lain → 400 `VALIDATION_ERROR`.
- `StaffDto`: `{ id, name, email (NULL = tanpa login), role (NULL = tanpa login), access, positionId, positionName, isActive, hasPin, mfaEnabled, mustChangePassword, lastLoginAt, createdAt }`.
- `PATCH /staff/:id/pin` body `{ pin }` (4–6 digit, skema `setStaffPinSchema`) → `StaffDto` dengan `hasPin`. Password & PIN di-hash bcrypt memakai `BCRYPT_COST` dari env (FR-030).
- `PATCH /staff/:id/position` body `{ positionId: UUID | null }` (`setStaffPositionSchema`). Jabatan baru harus aktif; karyawan tanpa login tidak boleh dikosongkan jabatannya.
- `PATCH /staff/:id/access` body `{ access, email?, password?, pin? }` (`changeStaffAccessSchema`). Dari `NONE` ke `CASHIER`/`ADMIN`: `email` wajib, password sementara opsional, akun wajib ganti password saat login pertama. Ke `NONE`: staf harus sudah punya PIN (atau kirim `pin`) dan jabatan; email, password, 2FA, dan semua sesi dihapus, PIN dan riwayat absensi tetap. `ADMIN` → `CASHIER` mencabut sesi. Tidak boleh mengubah akses akun sendiri dan tidak boleh ke akses yang sama (400 `VALIDATION_ERROR`). Role dibaca ulang dari DB di setiap request, jadi pencabutan akses berlaku seketika (access token lama → 401).
- `PATCH /staff/:id/password` dan `PATCH /staff/:id/mfa/reset` ditolak (400) untuk karyawan tanpa login.
- `DELETE /staff/:id` ditolak (400) bila staf punya riwayat absensi (riwayat ikut terhapus oleh `ON DELETE CASCADE`); pakai `PATCH /staff/:id/toggle`.

## Jabatan Karyawan (FR-021)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET | `/positions` | ADMIN |
| ✅ | POST | `/positions` | ADMIN |
| ✅ | PATCH | `/positions/:id` | ADMIN |
| ✅ | PATCH | `/positions/:id/toggle` | ADMIN |

Catatan implementasi (S3-28, S3-29):
- Jabatan = label posisi kerja (mis. Kasir, Dapur, Bar, Waitress) yang diatur admin; **tidak memberi akses ke sistem**. Hak akses tetap `users.role` (`ADMIN`/`CASHIER`) atau NULL untuk karyawan tanpa login.
- `PositionDto` = `{ id, name, isActive, staffCount }`. `GET /positions` hanya jabatan aktif; `?includeInactive=true` menyertakan yang nonaktif.
- `POST /positions` dan `PATCH /positions/:id` body `{ name }` (2–60 karakter). Nama unik per outlet **tanpa membedakan huruf besar/kecil** (400 `VALIDATION_ERROR`).
- `PATCH /positions/:id/toggle` mengaktifkan/menonaktifkan. **Tidak ada endpoint hapus**: jabatan yang dipakai staf tetap utuh. Jabatan nonaktif tidak bisa dipilih untuk staf baru.
- Migrasi awal membuat jabatan Kasir, Dapur, Bar per outlet dan mengisi jabatan "Kasir" untuk akun kasir yang sudah ada.

## Outlet & Operasional (FR-024, FR-026, FR-028, FR-029)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET | `/outlet/settings` | ADMIN |
| ✅ | PATCH | `/outlet/settings` | ADMIN |
| ✅ | POST | `/outlet/notifications/test` | ADMIN |
| ✅ | POST | `/outlet/printers/test` | ADMIN |
| ✅ | GET | `/outlet/cashier-info` | CASHIER, ADMIN |
| ✅ | POST | `/outlet/stock-reminder/ping` | CASHIER, ADMIN |

Catatan implementasi (S3-11, S3-13, S3-14, S3-15, S3-23):
- `GET /outlet/settings` → `OutletSettingsDto`: `{ id, slug, name, qrisEnabled, serviceMode, stockReminderHours, telegramBotTokenConfigured, telegramBotTokenMasked, telegramChatId, whatsappWebhookUrl, whatsappWebhookUrlConfigured, whatsappWebhookUrlMasked, printerStations }`. Bot token Telegram dan URL webhook WhatsApp **tidak pernah** dikirim utuh (selalu disamarkan). `printerStations` kosong di DB → daftar default (`cashier` BROWSER, `kitchen` NETWORK_LAN 192.168.1.200:9100, `bar` BLUETOOTH).
- `PATCH /outlet/settings` body parsial (skema `outletSettingsUpdateSchema`, minimal satu field): `qrisEnabled`, `serviceMode`, `stockReminderHours` (jam 0–23, maks. 12; disimpan unik & terurut), `telegramBotToken`, `telegramChatId`, `whatsappWebhookUrl` (wajib HTTPS publik, anti-SSRF; string kosong → null), `printerStations` (maks. 10; untuk `NETWORK_LAN`, `host` wajib IP privat RFC1918 dan `port` = `9100`). Mengubah `qrisEnabled`/`serviceMode` meng-invalidate cache menu publik.
- `POST /outlet/notifications/test` (tanpa body) → `{ telegram: { configured, sent, message }, whatsapp: { configured, sent, message } }`. Telegram memakai Bot API `sendMessage` (`parse_mode: "HTML"` dengan escape `& < >` agar karakter `_ * [ \`` aman); WhatsApp = POST JSON ke URL webhook HTTPS publik. Timeout 4 dtk per kanal.
- `POST /outlet/printers/test` body `{ stationId }` → `PrintStationResult`. Station LAN (IP privat, port 9100) dikirimi tiket tes ESC/POS (langsung TCP atau lewat event `print.tickets` bila `PRINT_DISPATCH_MODE=agent`); station browser/Bluetooth hanya dikonfirmasi. Station tidak dikenal → 404.
- `GET /outlet/cashier-info` → `{ qrisEnabled, serviceMode, stockReminderHours, printerStations, lowStockItems: [{ id, name, stock, isAvailable }] }`. `lowStockItems` = item non-arsip yang ditandai habis atau stoknya ≤ 5 (maks. 25). Dipakai dashboard kasir untuk banner pengingat stok.
- `POST /outlet/stock-reminder/ping` (tanpa body) memancarkan `stock.reminder` ke room kasir dan mengembalikan payload yang sama. Penjadwal server `StockReminderScheduler` (S3-23) juga mengecek setiap menit dan mengirim `stock.reminder` + notifikasi Telegram/WhatsApp sekali per jam terjadwal WIB (deduplikasi Redis `SET NX`).

## Absensi (FR-030)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET | `/attendance/staff-options` | CASHIER, ADMIN |
| ✅ | POST | `/attendance/clock` | CASHIER, ADMIN |
| ✅ | GET | `/attendance` | ADMIN |

Catatan implementasi (S3-16):
- `GET /attendance/staff-options` → `StaffPinOptionDto[]`: `{ id, name, role (NULL = tanpa login), positionName, hasPin, clockedIn, lastClockInAt }` untuk staf aktif outlet, termasuk karyawan tanpa login.
- `POST /attendance/clock` body `{ userId, pin (4–6 digit), action: "IN"|"OUT", note? (≤ 200) }` → `StaffAttendanceDto` `{ id, userId, userName, userRole (NULL = tanpa login), userPositionName, clockInAt, clockOutAt, note }`. Karyawan tanpa login absen dengan cara yang sama (sesi kasir/admin di perangkat + PIN karyawan). Staf tidak aktif/outlet lain → 404; PIN belum diatur → 400 `VALIDATION_ERROR`; PIN salah → 401 `UNAUTHORIZED`; `IN` saat masih tercatat masuk atau `OUT` tanpa absen masuk → 400 `VALIDATION_ERROR`.
- Percobaan PIN salah dibatasi **5× per 10 menit per staf** (`429 RATE_LIMITED`, S3-25); reset otomatis setelah PIN benar. Shift terbuka ganda dicegah transaksi + partial unique index PostgreSQL (`WHERE clock_out_at IS NULL`).
- `GET /attendance?from=YYYY-MM-DD&to=YYYY-MM-DD&userId=` → `StaffAttendanceDto[]` terbaru dulu, maks. 200. Tanggal WIB inklusif; default 7 hari terakhir.

## Analitik (FR-017…019)
Semua menerima `from`, `to` (YYYY-MM-DD WIB; default 30 hari terakhir inklusif), dan `source=all|digital|olsera`.
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET | `/analytics/summary` | ADMIN |
| ✅ | GET | `/analytics/sales-trend` | ADMIN |
| ✅ | GET | `/analytics/top-items` | ADMIN |
| ✅ | GET | `/analytics/peak-hours` | ADMIN |
| ✅ | GET | `/analytics/menu-engineering` | ADMIN |
| ✅ | GET | `/analytics/recommendation-performance` | ADMIN |
| ✅ | GET | `/analytics/export.csv` | ADMIN |

Catatan implementasi (S3-05):
- Semua angka omzet & item hanya menghitung pesanan `PAID` dan tidak `CANCELLED`, dengan batas tanggal dan jam **WIB**.
- `GET /analytics/summary` mengembalikan KPI (`totalRevenue`, `totalOrders`, `paidOrders`, `averageOrderValue`, `digitalSharePercent`), `comparison` terhadap periode sebelumnya dengan durasi sama, serta cuplikan `salesTrend`, `topItems`, `peakHours`, `paymentMethods`.
- `GET /analytics/sales-trend?granularity=day|week|month` mengelompokkan omzet & jumlah pesanan (minggu dimulai Senin WIB).
- `GET /analytics/top-items?limit=1..50&sortBy=quantity|revenue` mengembalikan peringkat item beserta kategori & `sharePercent`.
- `GET /analytics/peak-hours` mengembalikan distribusi per jam (`byHour`, 0–23 WIB) dan matriks `heatmap` hari (`1=Senin..7=Minggu`) × jam.
- `GET /analytics/menu-engineering` mengklasifikasikan item ke kuadran `STAR`, `PLOWHORSE`, `PUZZLE`, `DOG` berdasarkan rata-rata qty & omzet periode terpilih.
- `GET /analytics/recommendation-performance` menghitung `impressions`, `clicks`, `addToCarts`, `purchases`, `ctrPercent`, `addToCartRatePercent`, `attachRatePercent`, `aovWithRecommendation`, `aovWithoutRecommendation`, `aovLiftPercent`, dan `weeklyTrend`.
- `GET /analytics/export.csv?report=summary|top-items|menu-engineering` mengembalikan file CSV UTF-8 (BOM) dengan `Content-Disposition: attachment` (diekspos lewat CORS).

## Sinkronisasi Upload Data POS & Konsol Uji Olsera (FR-013, FR-014, FR-023, S3-26)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET | `/pos-sync/template` | ADMIN |
| ✅ | POST | `/pos-sync/preview` | ADMIN |
| ✅ | POST | `/pos-sync/apply` | ADMIN |
| ✅ | POST | `/pos-sync/transactions/preview` | ADMIN |
| ✅ | POST | `/pos-sync/transactions/import` | ADMIN |
| ✅ | GET | `/pos-sync/export-transactions` | ADMIN |
| ✅ | GET | `/pos-sync/mapping` | ADMIN |
| ✅ | PUT | `/pos-sync/mapping` | ADMIN |
| ✅ | GET | `/pos-sync/history` | ADMIN |
| ✅ | GET | `/pos-sync/olsera-test/endpoints` | ADMIN |
| ✅ | POST | `/pos-sync/olsera-test/token` | ADMIN |
| ✅ | POST | `/pos-sync/olsera-test/probe` | ADMIN |

Catatan implementasi (upload data CSV sebagai jalur utama + konsol uji Olsera opsional):
- **Keputusan arsitektur (9–14 Des 2026):** sinkronisasi POS menggunakan **upload/unduh data CSV/Excel** (`POS_SYNC_ADAPTER=olsera-csv`) sebagai jalur utama (tidak bergantung pada Olsera API key). Halaman UI `/admin/olsera-test` dihapus dari dashboard admin agar owner fokus ke `/admin/sync`, sedangkan endpoint read-only `olsera-test/*` di backend tetap dipertahankan untuk Postman/pengujian opsional bila approval Olsera keluar di v1.1.
- Mendukung auto-deteksi delimiter `,`, `;` (Excel Indonesia), dan `\t`, serta file hingga 10 MB.
- `GET /pos-sync/template?entity=product|transaction` mengunduh template CSV UTF-8 (BOM) siap isi, termasuk kolom varian (`variant_group`, `variant_label`, `spice_level`, S3-26).
- `PUT /pos-sync/mapping` divalidasi `savePosMappingSchema` (`""` = kolom diabaikan; mendukung field produk + varian maupun `HISTORY_IMPORT`).
- `POST /pos-sync/preview` mendeteksi laporan penjualan Olsera per SKU (harga = `subtotal / sold qty`, stok/status tidak diubah + `warnings`), mempertahankan stok lama saat sel kosong (tulis `unlimited`/`-` untuk stok tak terbatas), mempertahankan kategori item lama, melaporkan detail `changes[]`, dan menyertakan `missingItems` (item aktif di DB yang tidak ada di file, tidak dihapus) untuk ditinjau admin.
- `POST /pos-sync/apply` (body `{ logId }` UUID) mem-preload menu & kategori sekali dalam transaksi (cepat untuk ≥ 500 baris) dan menyimpan `variantGroup`, `variantLabel`, `spiceLevel`.
- `POST /pos-sync/transactions/preview` & `POST /pos-sync/transactions/import` mendukung pemetaan kolom `HISTORY_IMPORT`, parse timestamp lokal WIB (`YYYY-MM-DD HH:mm:ss` / `DD/MM/YYYY`), dan deduplikasi `externalRef` idempoten.
- `GET /pos-sync/export-transactions?from=&to=` (menerima `YYYY-MM-DD` WIB maupun ISO 8601 seperti `2026-11-01T00:00:00+07:00`) mengekspor pesanan digital `PAID` lengkap dengan kolom `kode_pesanan,tanggal,meja,item,sku,qty,harga,diskon,total,metode_bayar,status_bayar` (waktu WIB), mengekspos `Content-Disposition` via CORS, dan mencatat `exportedToPosAt`.
- Konsol uji `olsera-test/*` tetap **read-only & stateless** melalui `pos-sync/adapters/olsera-openapi-probe.adapter.ts` (S3-24).

## Rekomendasi admin & publik (FR-015, FR-019, FR-022)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET | `/recommendations/rules` | ADMIN |
| ✅ | GET | `/recommendations/model-status` | ADMIN |
| ✅ | GET | `/public/recommendations` | publik (kanonis; alias `/recommendations/public` & `/recommendations/suggest`) |
| ✅ | POST | `/public/recommendation-events` | publik (divalidasi `recommendationEventBatchSchema`; alias `/recommendations/events`) |

## AI service internal (`apps/reco`, port 8000)
| Status | Method | Endpoint | Auth |
|---|---|---|---|
| ✅ | GET | `/health` | publik |
| ⬜ | GET | `/internal/recommend` | X-Internal-Key |
| ⬜ | POST | `/internal/train` | X-Internal-Key / OIDC |

## WebSocket `/realtime`
| Status | Event | Room | Payload |
|---|---|---|---|
| ✅ | `order.created` | `outlet:<id>:cashier` | `StaffOrderDto` |
| ✅ | `order.updated` | `outlet:<id>:cashier` | `{ orderCode, status, order: StaffOrderDto }` |
| ✅ | `order.updated` | `order:<code>` | `{ orderCode, status }` |
| ✅ | `payment.updated` | `outlet:<id>:cashier` | `{ orderCode, paymentStatus, order: StaffOrderDto }` |
| ✅ | `payment.updated` | `order:<code>` | `{ orderCode, paymentStatus }` |
| ✅ | `stock.reminder` | `outlet:<id>:cashier` | `{ message, lowStockItems: [{ id, name, stock }], triggeredAt }` (FR-028; dipancarkan oleh `POST /outlet/stock-reminder/ping` dan `StockReminderScheduler`) |
| ✅ | `print.tickets` | `outlet:<id>:cashier` | `{ orderId, orderCode, trigger: "AUTO_PAID"\|"AUTO_CONFIRMED"\|"MANUAL"\|"TEST", tickets: [{ ...SplitPrintTicket, escPosBase64 }], triggeredAt }` (FR-024, S3-20/S3-21) |
| ⬜ | `menu.updated` | `outlet:<id>:menu` | `{ menuItemId, isAvailable }` (belum dijadwalkan) |

Catatan implementasi (S1-08):
- URL: `NEXT_PUBLIC_SOCKET_URL` (lokal `http://localhost:4000/realtime`), path Socket.IO default `/socket.io`. Klien hanya **menerima** event; tidak ada event dari klien ke server.
- Room ditentukan server saat handshake (tipe `RealtimeHandshakeAuth` di `shared`):
  - **Kasir/admin**: `io(url, { withCredentials: true })` → cookie `mtw_access` dibaca; klien non-browser boleh `auth: { token }`. Masuk room kasir outletnya.
  - **Pelanggan**: `io(url, { auth: { tableToken, orderCode } })`. Pesanan harus dibuat dari meja token tersebut. Masuk room `order:<code>` saja.
- Handshake gagal → `connect_error` dengan `err.message` (bahasa Indonesia) dan `err.data.code`: `UNAUTHORIZED` (tanpa kredensial / sesi kedaluwarsa), `INVALID_TABLE_TOKEN`, `NOT_FOUND` (pesanan bukan milik meja). Saat `UNAUTHORIZED`, dashboard kasir sebaiknya memanggil `POST /auth/refresh` lalu menyambung ulang.
- Autentikasi hanya diperiksa saat handshake; koneksi yang sudah tersambung tidak diputus saat access token kedaluwarsa (15 menit). Reconnect berikutnya diperiksa ulang.
- Room pelanggan hanya menerima status (tanpa no. HP/nama); data lengkap lewat `GET /public/orders/:code`.
- Event dipancarkan setelah transaksi DB commit; kegagalan emit tidak menggagalkan request HTTP. Klien tetap harus mengambil ulang data setelah reconnect (FR-007/FR-008: polling 10 dtk / refresh saat tersambung).
- Multi-instance (NFR-015): `main.ts` memakai Redis adapter (`REDIS_URL`); bila Redis tidak tersedia saat start, memakai adapter in-memory (cukup untuk satu instance).
