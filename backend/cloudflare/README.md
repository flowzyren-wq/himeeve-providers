# HimeEve Provider Backend — Cloudflare Workers (Gratis + Custom Domain)

Deploy backend web `/admin` + API provider langsung ke **Cloudflare Workers** + **KV**, supaya:
- Lu punya link HTTPS permanen di domain lu sendiri (`https://api.domainlu.com/admin`)
- AI lu sendiri bisa langsung nambah / matiin / tes provider via web `/admin` **atau** REST API `POST /api/providers`
- Semua APK HimeEve otomatis sinkron `GET /manifest.json` setiap **5 menit** tanpa build ulang APK
- **Zero YouTube RSS**, **zero `archive.org`**

## Deploy 3 Langkah di Cloudflare Dashboard

1. **Buat KV Namespace**
   - Cloudflare Dashboard → **Storage & Databases** → **KV** → **Create namespace**
   - Nama: `PROVIDERS_KV`

2. **Connect Repo GitHub ke Cloudflare Workers**
   - **Workers & Pages** → **Create** → **Import a repository** → pilih `flowzyren-wq/himeeve-providers`
   - **Root directory**: `backend/cloudflare`
   - **Build command**: *(kosongkan)* atau `node sync.cjs`
   - **Deploy command**: `npx wrangler deploy`
   - Di **Settings → Variables and Secrets**, tambahkan:
     - **Secret** `ADMIN_TOKEN`: password/token acak panjang (untuk `/admin` & AI lu)
   - Di **Settings → Bindings → KV Namespace**, bind `PROVIDERS_KV` ke namespace yang lu buat di langkah 1.
   - *(Opsional via CLI)*:
     ```bash
     cd backend/cloudflare
     npx wrangler kv namespace create PROVIDERS_KV
     # masukkan id hasil output ke wrangler.toml
     npx wrangler secret put ADMIN_TOKEN
     npx wrangler deploy
     ```

3. **Pasang Custom Domain**
   - Worker lu → **Settings → Domains & Routes → Add Custom Domain**
   - Masukkan misal: `api.domainlu.com`
   - SSL aktif otomatis! Link yang siap dipakai:
     - Panel web: `https://api.domainlu.com/admin`
     - Manifest APK: `https://api.domainlu.com/manifest.json`
     - Template JSON: `https://api.domainlu.com/template-catalog.json`

## Contoh untuk AI Lu (REST API)

```bash
# 1. Auto-detect format (custom_json / public_api_json / #EXTM3U)
curl -X POST https://api.domainlu.com/api/providers/preview \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"input":"https://raw.githubusercontent.com/user/repo/main/catalog.json","type":"anime"}'

# 2. Tambah provider (langsung live di /manifest.json & APK)
curl -X POST https://api.domainlu.com/api/providers \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"display_name":"Katalog Anime","baseUrl":"https://domain-sumber/catalog.json","type":"anime","sourceType":"custom_json","priority":12}'

# 3. Bulk import array atau manifest.json
curl -X POST https://api.domainlu.com/api/providers/bulk-import \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"manifestUrl":"https://raw.githubusercontent.com/user/repo/main/manifest.json"}'
```
