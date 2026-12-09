# Matwona Local Print Agent (FR-024 · S3-20)

Agen cetak ringan yang dijalankan di **laptop / mini-PC / tablet kasir** di dalam jaringan Wi-Fi / LAN outlet Matwona.

## Mengapa diperlukan?
Ketika Backend API (`apps/api`) di-deploy di cloud (Google Cloud Run), server cloud **tidak dapat** membuka koneksi TCP langsung ke IP printer lokal (`192.168.1.200:9100`). Agen ini:
1. Terhubung ke `Socket.IO /realtime` milik API menggunakan akun staf (`CASHIER`/`ADMIN`).
2. Mendengarkan event `print.tickets` (otomatis saat pesanan lunas di mode `SELF_PICKUP_PAGER`, saat dikonfirmasi di mode `TABLE_SERVICE`, atau saat cetak manual/tes).
3. Meneruskan payload biner ESC/POS (`escPosBase64`) ke printer thermal LAN (**khusus IP privat RFC1918 & port `9100`**).

## Cara Menjalankan

> Prasyarat: Node.js ≥ 22 pada perangkat yang satu jaringan LAN/Wi-Fi dengan printer dapur (mis. Silicon LAN `192.168.1.200:9100`).

```bash
cd tools/print-agent
npm install   # atau pnpm install
```

### Windows PowerShell
```powershell
$env:PRINT_AGENT_API_URL = "https://api-staging-matwona.example.com" # atau http://localhost:4000
$env:PRINT_AGENT_EMAIL = "kasir@matwona.local"
$env:PRINT_AGENT_PASSWORD = "<password-kasir>"
# Opsional:
# $env:STATION_FILTER = "kitchen,bar"
# $env:DRY_RUN = "true"   # uji tanpa printer fisik
node agent.mjs
```

### Konfigurasi di Backend API (Cloud Run / Staging)
Set environment variable berikut di server API agar tombol **Kirim ke Printer LAN** dan **Tes Printer** langsung diteruskan ke agen lokal tanpa timeout TCP cloud:
```env
PRINT_DISPATCH_MODE=agent
```
*(Default lokal: `auto` = kirim TCP langsung ke LAN bila `PRINT_DISPATCH_MODE` tidak diset; set `PRINT_AUTO_DIRECT_LAN=true` bila menjalankan API lokal satu LAN dan ingin auto-print TCP langsung tanpa agen.)*
