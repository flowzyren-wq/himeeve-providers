# HimeEve Centralized Provider Backend

Satu backend pusat (Node 22 tanpa dependency tambahan) untuk mengelola **semua provider** bagi seluruh pengguna APK HimeEve — **tanpa edit kode APK dan tanpa rebuild APK**.

## Cara Menjalankan Lokal
```bash
node backend/server.js
# Buka dashboard admin: http://localhost:8787/admin
# Endpoint APK:         http://localhost:8787/manifest.json
```

Untuk produksi, **wajib** set token admin:
```bash
ADMIN_TOKEN="ganti-dengan-token-panjang-acak" PORT=8080 node backend/server.js
```

## Endpoint Utama
### Publik (dibaca otomatis oleh semua APK)
- `GET /health` — status backend & ringkasan provider
- `GET /manifest.json` — daftar provider aktif (`Cache-Control: no-store`, diurutkan per `priority`)
- `GET /api/providers?category=all|anime|film|tokusatsu` — daftar + statistik
- `GET /api/catalog?category=anime&q=...&limit=10` — aggregator terpadu (isolasi error otomatis: 1 provider mati tidak merusak provider lain)
- `GET /curated-catalog.json`, `GET /verified-live-channels.json`, `GET /health-report.json`

### Admin (`Authorization: Bearer $ADMIN_TOKEN` di produksi)
- `POST /api/providers?verify=1` — tambah provider (cukup kirim `{ "input": "https://.../catalog.json", "type": "film" }` atau ID channel YouTube `UC...` atau objek JSON lengkap)
- `PUT /api/providers/:value` — ubah prioritas / aktifkan / matikan 1 provider
- `DELETE /api/providers/:value` — hapus 1 provider
- `POST /api/providers/:value/probe` — tes hidup 1 provider secara langsung
- `POST /api/providers/bulk-import` — impor array atau URL `manifest.json`

## Deploy & Hubungkan ke Semua APK
1. Deploy folder ini dengan `backend/Dockerfile` (Cloud Run, Railway, Render, Fly.io, atau VPS).
2. Jika tanpa server sendiri, cukup edit `manifest.json` langsung di GitHub — semua APK sudah otomatis sinkron dari `raw.githubusercontent.com/flowzyren-wq/himeeve-providers/main/manifest.json` tiap **5 menit** saat aplikasi dibuka.
3. Jika sudah deploy backend sendiri, cukup arahkan konstanta `DEFAULT_REMOTE_MANIFEST_URL` di `HimeEve/.../ProviderRegistry.kt` ke `https://<domain-backend-kamu>/manifest.json`.
