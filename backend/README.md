# HimeEve Provider Backend (Website + API Pusat)

Kelola semua provider (`custom_json`, API publik, playlist `#EXTM3U`) dari **satu website (`/admin`)** — setiap perubahan otomatis diikuti oleh seluruh APK HimeEve (sinkron tiap 5 menit, tanpa rebuild APK).

## Link Repository & File Penting
- Repo: `https://github.com/flowzyren-wq/himeeve-providers`
- Backend: `https://github.com/flowzyren-wq/himeeve-providers/tree/main/backend`
- Dockerfile: `https://github.com/flowzyren-wq/himeeve-providers/blob/main/backend/Dockerfile`
- Template JSON: `https://raw.githubusercontent.com/flowzyren-wq/himeeve-providers/main/backend/template-catalog.json`
- Manifest aktif: `https://github.com/flowzyren-wq/himeeve-providers/blob/main/manifest.json`

## Deploy ke Domain Sendiri
1. Deploy repo `flowzyren-wq/himeeve-providers` menggunakan `backend/Dockerfile` (VPS / Coolify / Railway / Render / Fly.io / Cloud Run).
2. Set environment variable:
   ```env
   ADMIN_TOKEN=ganti-dengan-token-panjang-acak
   PORT=8080
   HOST=0.0.0.0
   ```
3. Arahkan DNS domain milikmu (misalnya `api.domainkamu.com`) ke server tersebut.
4. Buka **`https://api.domainkamu.com/admin`**, masukkan `ADMIN_TOKEN`, lalu tambah/tes/matikan/hapus provider dari website.
5. Hubungkan APK ke domainmu **1× saja**: ubah `DEFAULT_REMOTE_MANIFEST_URL` di `HimeEve/.../ProviderRegistry.kt` ke `https://api.domainkamu.com/manifest.json`.

## Endpoint Utama
- `GET /admin` — website dashboard kelola provider
- `GET /manifest.json` — daftar provider aktif untuk semua APK (`Cache-Control: no-store`)
- `GET /template-catalog.json` — template JSON siap pakai (Anime / Film / Tokusatsu)
- `GET /api/catalog?category=all|anime|film|tokusatsu&q=...` — aggregator terpadu dengan isolasi error otomatis
- `POST /api/providers/preview` — deteksi otomatis format (`custom_json`, `public_api_json`, `m3u_playlist`) & pratinjau metadata
- `POST /api/providers?verify=1` — tambah & tes provider baru
- `PUT /api/providers/:value` — ubah / matikan / aktifkan 1 provider
- `DELETE /api/providers/:value` — hapus 1 provider
- `POST /api/providers/:value/probe` — tes ulang 1 provider
- `POST /api/providers/bulk-import` — impor banyak provider sekaligus
