# HimeEve Provider Backend — Cloudflare Workers (Gratis + Custom Domain)

Backend web terpusat di **Cloudflare Workers + KV**:
- Login pakai **Username + Password** (`ADMIN_USER` / `ADMIN_PASS`) di `/admin` atau `POST /api/auth/login` (plus opsional `ADMIN_TOKEN`).
- Endpoint **`GET /api/format`** supaya AI lu bisa langsung baca format JSON & API.
- Endpoint **`POST /api/providers/ingest`** supaya AI lu bisa **langsung kirim hasil scraping JSON** tanpa perlu hosting terpisah — backend otomatis menyimpannya di `/api/scraped/<id>.json` dan mendaftarkannya ke `/manifest.json` APK.
- Semua APK HimeEve sinkron otomatis setiap **5 menit** tanpa build ulang.

## Cara Nyambungin ke Cloudflare (3 Langkah)

1. Buka [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Storage & Databases → KV → Create namespace** → beri nama **`PROVIDERS_KV`**.
2. **Workers & Pages → Create → Import a repository** → pilih `flowzyren-wq/himeeve-providers`:
   - **Root directory**: `backend/cloudflare`
   - **Deploy command**: `npx wrangler deploy`
   - **Settings → Bindings → KV Namespace**: bind `PROVIDERS_KV` ke namespace tadi.
   - **Settings → Variables and Secrets** → tambahkan sebagai **Secret**:
     - `ADMIN_USER` = username pilihan lu
     - `ADMIN_PASS` = password kuat pilihan lu
     - `ADMIN_TOKEN` = *(opsional)* token acak panjang
3. **Settings → Domains & Routes → Add Custom Domain** → masukkan domain lu (mis. `api.domainlu.com`).

## Alur untuk AI Lu

1. Baca format: `GET https://api.domainlu.com/api/format`
2. Login:
   ```bash
   curl -X POST https://api.domainlu.com/api/auth/login \
     -H "Content-Type: application/json" \
     -d '{"username":"<ADMIN_USER>","password":"<ADMIN_PASS>"}'
   ```
3. Kirim hasil scraping langsung (tidak perlu hosting file JSON di luar):
   ```bash
   curl -X POST https://api.domainlu.com/api/providers/ingest \
     -H "Authorization: Bearer <TOKEN_DARI_LOGIN>" \
     -H "Content-Type: application/json" \
     -d '{
       "value": "scraper_anime_utama",
       "display_name": "Anime Komunitas",
       "type": "anime",
       "priority": 10,
       "items": [
         {
           "title": "Judul Anime",
           "year": 2026,
           "category": "anime",
           "image": "https://cdn-kamu/poster.jpg",
           "streamUrl": "https://cdn-kamu/ep1/master.m3u8",
           "streamType": "m3u8",
           "quality": "1080p HLS"
         }
       ]
     }'
   ```
4. Atau tambah dari URL JSON / API publik / playlist `#EXTM3U`:
   ```bash
   curl -X POST https://api.domainlu.com/api/providers \
     -H "Authorization: Bearer <TOKEN_DARI_LOGIN>" \
     -H "Content-Type: application/json" \
     -d '{"display_name":"Katalog API","baseUrl":"https://sumber/catalog.json","type":"film","priority":12}'
   ```
