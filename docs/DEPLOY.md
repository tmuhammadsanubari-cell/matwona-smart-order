# Panduan Deployment Staging & Production — Matwona Smart Order (S1-13 & R-01)

Dokumen ini menjelaskan cara men-deploy **NestJS API** & **FastAPI Reco** ke Google Cloud Run, **Next.js Web** ke Vercel, database PostgreSQL (Neon / Cloud SQL), Redis (Upstash), serta **Agen Cetak Lokal** di jaringan LAN outlet Matwona.

## 1. Arsitektur Layanan

| Komponen | Platform | Konfigurasi |
|---|---|---|
| `apps/web` | Vercel | [apps/web/vercel.json](../apps/web/vercel.json) (Root Directory: `apps/web`) |
| `apps/api` | Google Cloud Run | [infra/Dockerfile.api](../infra/Dockerfile.api), [infra/cloudrun-api.yaml](../infra/cloudrun-api.yaml) |
| `apps/reco` | Google Cloud Run | [infra/Dockerfile.reco](../infra/Dockerfile.reco), [infra/cloudrun-reco.yaml](../infra/cloudrun-reco.yaml) |
| PostgreSQL 16 | Neon / Cloud SQL | Migrasi via `pnpm --filter api exec prisma migrate deploy` |
| Redis 7 | Upstash | Cache menu, rate limit, Socket.IO Redis adapter, deduplikasi pengingat stok |
| Print Agent | Laptop/Mini-PC Kasir (LAN Outlet) | [tools/print-agent/agent.mjs](../tools/print-agent/agent.mjs) |

## 2. Variabel Lingkungan Wajib (`apps/api`)

| Variabel | Contoh / Keterangan |
|---|---|
| `DATABASE_URL` | `postgresql://user:pass@host:5432/matwona?sslmode=require` |
| `REDIS_URL` | `rediss://default:token@upstash-host:6379` |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | String acak min. 32 karakter (berbeda antar staging/prod) |
| `WEB_ORIGIN` | Origin web (pisah koma jika multi-domain), mis. `https://matwona.vercel.app` |
| `PUBLIC_WEB_URL` | Base URL untuk QR meja di PDF, mis. `https://matwona.vercel.app` |
| `COOKIE_SECURE` | `true` (wajib di HTTPS produksi) |
| `COOKIE_DOMAIN` | Opsional bila web & api beda subdomain (mis. `.matwona.id`) |
| `TRUST_PROXY_HOPS` | `1` (Cloud Run load balancer) |
| `POS_SYNC_ADAPTER` | `olsera-csv` (jalur sinkronisasi utama berbasis upload/unduh CSV) |
| `PRINT_DISPATCH_MODE` | `agent` (wajib di Cloud Run agar tiket LAN dikirim lewat Socket.IO ke agen lokal) |
| `RECO_SERVICE_URL` / `RECO_INTERNAL_KEY` | URL service `matwona-reco` dan kunci bersama untuk header `X-Internal-Key`; nilai `RECO_INTERNAL_KEY` harus sama pada API, reco, dan pemanggil scheduler |
| `MIDTRANS_SERVER_KEY` / `MIDTRANS_CLIENT_KEY` / `MIDTRANS_IS_PRODUCTION` | Opsional (QRIS dimatikan untuk Matwona, dapat diaktifkan per outlet) |
| `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` | Untuk upload foto menu |

## 3. Langkah Deploy Backend (`apps/api`)

```bash
# 1. Build & push image dari root repo
gcloud builds submit --tag REGION-docker.pkg.dev/PROJECT_ID/matwona/api:latest \
  --file infra/Dockerfile.api .

# 2. Jalankan migrasi Prisma terhadap database target
DATABASE_URL="<PROD_OR_STAGING_DB_URL>" pnpm --filter api exec prisma migrate deploy

# 3. Deploy Cloud Run (Staging: --min-instances=0, Production R-01: --min-instances=1)
gcloud run deploy matwona-api \
  --image REGION-docker.pkg.dev/PROJECT_ID/matwona/api:latest \
  --region asia-southeast2 \
  --allow-unauthenticated \
  --session-affinity \
  --min-instances 1 \
  --max-instances 5 \
  --set-env-vars "NODE_ENV=production,TRUST_PROXY_HOPS=1,COOKIE_SECURE=true,POS_SYNC_ADAPTER=olsera-csv,PRINT_DISPATCH_MODE=agent"

# 4. Verifikasi liveness & readiness
curl -fsS https://<API_URL>/health
curl -fsS https://<API_URL>/health/ready
```

## 4. Langkah Deploy Web (`apps/web` di Vercel)

1. Import repo di Vercel dan set **Root Directory** = `apps/web`.
2. Konfigurasi di [apps/web/vercel.json](../apps/web/vercel.json) otomatis membangun `packages/shared` lalu `apps/web`.
3. Set env di Vercel:
   - `NEXT_PUBLIC_API_URL=https://<API_URL>/api`
   - `NEXT_PUBLIC_SOCKET_URL=https://<API_URL>/realtime`
   - `NEXT_PUBLIC_MIDTRANS_CLIENT_KEY=<CLIENT_KEY>` (opsional)

## 5. Cloud Scheduler Retrain AI Harian (03:00 WIB / 20:00 UTC, S3-09)

```bash
gcloud scheduler jobs create http matwona-reco-retrain \
  --location asia-southeast2 \
  --schedule "0 3 * * *" \
  --time-zone "Asia/Jakarta" \
  --uri "https://<RECO_URL>/internal/train" \
  --http-method POST \
  --headers "X-Internal-Key=<RECO_INTERNAL_KEY>"
```

## 6. Agen Cetak Lokal di Outlet (S3-20)

Karena printer thermal dapur (`Silicon LAN`, port `9100`) berada di jaringan LAN lokal outlet dan tidak dapat dijangkau dari Cloud Run, jalankan agen cetak lokal pada perangkat kasir/mini-PC di Wi-Fi/LAN yang sama:

```bash
cd tools/print-agent
npm install
PRINT_AGENT_API_URL="https://<API_URL>" \
PRINT_AGENT_EMAIL="kasir@matwona.id" \
PRINT_AGENT_PASSWORD="<PASSWORD_KASIR>" \
npm start
```
