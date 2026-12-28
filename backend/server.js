/**
 * HimeEve Centralized Provider Backend (Zero-Dependency Node 22)
 *
 * Single place to manage ALL providers for every HimeEve APK user without rebuilding the APK.
 *
 * Public Endpoints (consumed by APKs):
 *   GET  /health                     -> Service status & provider counts
 *   GET  /manifest.json              -> Live active manifest (no-store, sorted by priority)
 *   GET  /health-report.json         -> Latest automated ffprobe/RSS health report
 *   GET  /curated-catalog.json       -> Bundled curated VOD catalog
 *   GET  /verified-live-channels.json-> Verified HLS live TV list
 *   GET  /api/providers              -> All providers + summary counts
 *   GET  /api/catalog?category=...   -> Unified aggregator with fault isolation & cache
 *   GET  /admin                      -> Pure Light single-page web admin panel
 *
 * Admin Endpoints (Bearer $ADMIN_TOKEN required when ADMIN_TOKEN is set):
 *   POST   /api/providers            -> Add one provider (auto-detects URL / YouTube ID / JSON)
 *   PUT    /api/providers/:value     -> Update/toggle/re-prioritize one provider
 *   DELETE /api/providers/:value     -> Remove one provider
 *   POST   /api/providers/:value/probe -> Live health probe for one provider
 *   POST   /api/providers/bulk-import  -> Import array or remote manifest.json URL
 */

"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT_DIR = path.join(__dirname, "..");
const MANIFEST_PATH = process.env.MANIFEST_FILE || path.join(ROOT_DIR, "manifest.json");
const CURATED_PATH = process.env.CURATED_FILE || path.join(ROOT_DIR, "curated-catalog.json");
const LIVE_CHANNELS_PATH = process.env.LIVE_CHANNELS_FILE || path.join(ROOT_DIR, "verified-live-channels.json");
const HEALTH_REPORT_PATH = process.env.HEALTH_REPORT_FILE || path.join(ROOT_DIR, "health-report.json");
const ADMIN_HTML_PATH = path.join(__dirname, "admin.html");

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const ADMIN_TOKEN = (process.env.ADMIN_TOKEN || "").trim();
const ALLOW_UNAUTH_LOCAL = process.env.ALLOW_UNAUTH_LOCAL !== "false";
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || 10000);
const CATALOG_CACHE_TTL_MS = Number(process.env.CATALOG_CACHE_TTL_MS || 60000);
const UA = "HimeEveProviderBackend/1.0 (https://github.com/flowzyren-wq/himeeve-providers)";
const ALLOW_PRIVATE_HTTP_FOR_TESTS = process.env.ALLOW_PRIVATE_HTTP_FOR_TESTS === "1";

const ALLOWED_TYPES = new Set(["anime", "film", "tokusatsu", "global"]);
const GH_BLOB_RE = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i;
const YT_URL_RE = /^https:\/\/(?:www\.|m\.)?youtube\.com\/(?:channel\/(UC[A-Za-z0-9_-]{16,})|feeds\/videos\.xml\?channel_id=(UC[A-Za-z0-9_-]{16,}))/i;
const BARE_YT_RE = /^UC[A-Za-z0-9_-]{18,}$/;

const catalogCache = new Map();
const startedAt = Date.now();

function normalizeGitHubRaw(rawUrl) {
  const s = String(rawUrl || "").trim();
  const m = s.match(GH_BLOB_RE);
  if (!m) return s;
  return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${m[4]}`;
}

function isAllowedUrl(url) {
  const u = String(url || "").trim();
  if (!u) return false;
  if (/archive\.org/i.test(u)) return false;
  if (u.startsWith("https://")) return true;
  if (ALLOW_PRIVATE_HTTP_FOR_TESTS && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(u)) {
    return true;
  }
  return false;
}

function hasArchiveOrg(obj) {
  const raw = JSON.stringify(obj || {}).toLowerCase();
  return raw.includes("archive.org") || raw.includes('"archive_org"');
}

function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

function loadManifest() {
  const list = readJsonFile(MANIFEST_PATH, []);
  if (!Array.isArray(list)) return [];
  return list.sort((a, b) => Number(a.priority || 50) - Number(b.priority || 50));
}

function saveManifest(list) {
  const sorted = [...list].sort((a, b) => Number(a.priority || 50) - Number(b.priority || 50));
  writeJsonAtomic(MANIFEST_PATH, sorted);
  catalogCache.clear();
  return sorted;
}

function slugifyId(seed) {
  const hash = crypto.createHash("sha1").update(String(seed)).digest("hex").slice(0, 8);
  return `custom_${hash}`;
}

function summarize(manifest) {
  const active = manifest.filter((p) => !p.disabled);
  const direct = active.filter((p) => p.role === "playable_stream");
  const yt = active.filter((p) => p.role === "official_youtube" && p.sourceType === "youtube_rss");
  const byCategory = { anime: 0, film: 0, tokusatsu: 0, global: 0 };
  for (const p of active) {
    const k = String(p.type || "film").toLowerCase();
    byCategory[k] = (byCategory[k] || 0) + 1;
  }
  return {
    total: manifest.length,
    active: active.length,
    disabled: manifest.length - active.length,
    directPlayable: direct.length,
    officialYouTubeRss: yt.length,
    subtitleProviders: active.filter((p) => p.role === "subtitle_provider").length,
    byCategory,
  };
}

/**
 * Normalizes any developer input into a clean ProviderConfig object:
 * - Bare YouTube UC... ID or channel/RSS URL -> `youtube_rss`
 * - Direct HTTPS JSON URL -> `custom_json`
 * - Full JSON object -> validated & filled with safe defaults
 */
function normalizeProviderInput(input, fallbackCategory = "film") {
  if (!input) return { error: "Payload kosong." };

  const catDefault = ALLOWED_TYPES.has(String(fallbackCategory).toLowerCase())
    ? String(fallbackCategory).toLowerCase()
    : "film";

  // Allow string shorthand: { input: "https://..." } or bare string
  if (typeof input === "string") {
    const s = input.trim();
    if (!s) return { error: "URL atau ID provider kosong." };
    if (/archive\.org/i.test(s) || /"archive_org"/i.test(s)) {
      return { error: "Sumber archive.org diblokir sesuai kebijakan HimeEve." };
    }
    if (BARE_YT_RE.test(s)) {
      return normalizeProviderInput({ channel: s, type: catDefault, sourceType: "youtube_rss" }, catDefault);
    }
    const ytMatch = s.match(YT_URL_RE);
    if (ytMatch) {
      const cid = ytMatch[1] || ytMatch[2];
      return normalizeProviderInput({ channel: cid, type: catDefault, sourceType: "youtube_rss" }, catDefault);
    }
    const url = normalizeGitHubRaw(s);
    if (!isAllowedUrl(url)) {
      return { error: "URL wajib HTTPS dan bukan archive.org." };
    }
    return normalizeProviderInput({ baseUrl: url, type: catDefault, sourceType: "custom_json" }, catDefault);
  }

  if (typeof input !== "object" || Array.isArray(input)) {
    return { error: "Format provider harus berupa objek JSON atau string URL/ID." };
  }

  // Handle wrapper { input: "...", type: "anime", display_name: "..." }
  if (typeof input.input === "string" && !input.baseUrl && !input.channel) {
    const parsed = normalizeProviderInput(input.input, input.type || catDefault);
    if (parsed.error) return parsed;
    if (input.display_name || input.displayName) {
      parsed.entry.display_name = String(input.display_name || input.displayName).trim();
    }
    if (input.priority !== undefined) parsed.entry.priority = Number(input.priority) || 20;
    if (input.notes) parsed.entry.notes = String(input.notes).trim();
    return parsed;
  }

  if (hasArchiveOrg(input)) {
    return { error: "Sumber archive.org diblokir sesuai kebijakan HimeEve." };
  }

  const channel = String(input.channel || "").trim();
  const rawBaseUrl = normalizeGitHubRaw(input.baseUrl || input.url || "");
  const sourceType = String(input.sourceType || "").trim() ||
    (channel.startsWith("UC") && !rawBaseUrl ? "youtube_rss" : "custom_json");

  let baseUrl = rawBaseUrl;
  if (sourceType === "youtube_rss") {
    if (!channel || !channel.startsWith("UC")) {
      const m = rawBaseUrl.match(YT_URL_RE);
      if (m) {
        const cid = m[1] || m[2];
        baseUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${cid}`;
        input.channel = cid;
      } else {
        return { error: "Provider youtube_rss butuh channel ID berawalan UC..." };
      }
    } else if (!baseUrl) {
      baseUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${channel}`;
    }
  } else if (baseUrl && !isAllowedUrl(baseUrl)) {
    return { error: "baseUrl wajib menggunakan HTTPS dan bukan archive.org." };
  } else if (!baseUrl && sourceType === "custom_json") {
    return { error: "baseUrl HTTPS wajib diisi untuk provider custom_json." };
  }

  const finalChannel = String(input.channel || channel || "").trim();
  const type = ALLOWED_TYPES.has(String(input.type || "").toLowerCase())
    ? String(input.type).toLowerCase()
    : catDefault;

  const role = String(input.role || "").trim() || (
    sourceType === "youtube_rss"
      ? "official_youtube"
      : sourceType === "stremio_subtitles"
        ? "subtitle_provider"
        : "playable_stream"
  );

  const value = String(input.value || input.id || "").trim() ||
    (sourceType === "youtube_rss" && finalChannel
      ? `yt_${finalChannel.slice(-8)}`
      : slugifyId(`${sourceType}:${baseUrl}:${finalChannel}`));

  let hostLabel = value;
  try {
    if (baseUrl) hostLabel = new URL(baseUrl).hostname.replace(/^www\./, "");
  } catch {}

  const displayName = String(input.display_name || input.displayName || "").trim() ||
    (sourceType === "youtube_rss" ? `YouTube Resmi · ${finalChannel.slice(-6)}` : `Provider · ${hostLabel}`);

  const entry = {
    display_name: displayName,
    value,
    version: String(input.version || "1.0.0"),
    icon: String(input.icon || ""),
    type,
    role,
    sourceType,
    source: String(input.source || "backend_managed"),
    baseUrl,
    priority: Number.isFinite(Number(input.priority)) ? Number(input.priority) : 20,
    disabled: Boolean(input.disabled),
    supportsSearch: input.supportsSearch !== undefined ? Boolean(input.supportsSearch) : role !== "subtitle_provider",
    supportsEpisodes: input.supportsEpisodes !== undefined ? Boolean(input.supportsEpisodes) : role === "playable_stream",
    supportsStream: input.supportsStream !== undefined ? Boolean(input.supportsStream) : role === "playable_stream",
    notes: String(input.notes || "Dikelola lewat HimeEve Centralized Provider Backend."),
  };
  if (finalChannel) entry.channel = finalChannel;
  if (input.origin) entry.origin = String(input.origin).trim();
  if (input.query) entry.query = String(input.query).trim();

  return { entry };
}

function decodeXml(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function parseYouTubeRssItems(xml, provider) {
  const items = [];
  for (const m of String(xml).matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const b = m[1];
    const vid = (b.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1];
    const title = decodeXml((b.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "").trim();
    if (!vid || !title) continue;
    const thumb = (b.match(/<media:thumbnail[^>]*url="([^"]+)"/) || [])[1] || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
    const yearMatch = (b.match(/<published>(\d{4})-/) || [])[1];
    items.push({
      id: `yt:${vid}`,
      title,
      category: provider.type,
      year: yearMatch ? Number(yearMatch) : 0,
      image: thumb,
      streamUrl: `https://www.youtube.com/watch?v=${vid}`,
      streamType: "youtube",
      provider: provider.value,
      providerName: provider.display_name,
    });
  }
  return items;
}

async function fetchProviderItems(provider, limit = 12) {
  if (provider.sourceType === "curated_catalog") {
    const cat = readJsonFile(CURATED_PATH, { items: [] });
    return (cat.items || [])
      .filter((i) => !provider.type || provider.type === "global" || i.category === provider.type)
      .slice(0, limit)
      .map((i) => ({ ...i, provider: provider.value, providerName: provider.display_name }));
  }

  if (provider.sourceType === "iptv_org") {
    const ch = readJsonFile(LIVE_CHANNELS_PATH, { channels: [] });
    const wantCat = provider.type === "anime" ? "anime" : "film";
    return (ch.channels || [])
      .filter((c) => (provider.origin ? String(c.country || "").toUpperCase() === String(provider.origin).toUpperCase() : c.category === wantCat))
      .slice(0, limit)
      .map((c) => ({
        id: `iptv:${c.id}`,
        title: c.name,
        category: c.category,
        image: c.logo || "",
        streamUrl: c.url,
        streamType: "m3u8",
        quality: c.resolution || "LIVE",
        provider: provider.value,
        providerName: provider.display_name,
      }));
  }

  if (provider.sourceType === "youtube_rss") {
    const url = provider.baseUrl || `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(provider.channel || "")}`;
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`RSS HTTP ${res.status}`);
    const xml = await res.text();
    return parseYouTubeRssItems(xml, provider).slice(0, limit);
  }

  if (provider.sourceType === "custom_json") {
    if (!isAllowedUrl(provider.baseUrl)) throw new Error("Invalid custom_json URL");
    const res = await fetch(provider.baseUrl, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`JSON HTTP ${res.status}`);
    const json = await res.json();
    const rawItems = Array.isArray(json) ? json : (json.items || json.metas || []);
    return rawItems
      .filter((x) => x && (x.title || x.name) && (x.streamUrl || x.url) && isAllowedUrl(x.streamUrl || x.url))
      .slice(0, limit)
      .map((x) => ({
        id: x.id || slugifyId(`${provider.value}:${x.title || x.name}`),
        title: x.title || x.name,
        category: String(x.category || provider.type).toLowerCase(),
        year: Number(x.year || 0),
        image: x.image || x.poster || "",
        cover: x.cover || x.background || x.image || "",
        description: x.description || "",
        streamUrl: x.streamUrl || x.url,
        streamType: x.streamType || (String(x.streamUrl || x.url).includes(".m3u8") ? "m3u8" : "mp4"),
        quality: x.quality || "HD",
        provider: provider.value,
        providerName: provider.display_name,
      }));
  }

  if (provider.sourceType === "nasa_video") {
    const res = await fetch(provider.baseUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`NASA HTTP ${res.status}`);
    const json = await res.json();
    return (json?.collection?.items || []).slice(0, limit).map((it) => ({
      id: `nasa:${it.data?.[0]?.nasa_id || ""}`,
      title: it.data?.[0]?.title || "NASA Video",
      category: "film",
      image: it.links?.[0]?.href || "",
      description: it.data?.[0]?.description || "",
      streamType: "mp4",
      provider: provider.value,
      providerName: provider.display_name,
    }));
  }

  if (provider.sourceType === "loc_screening_room") {
    const res = await fetch(provider.baseUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`LOC HTTP ${res.status}`);
    const json = await res.json();
    return (json?.results || []).slice(0, limit).map((r) => ({
      id: `loc:${slugifyId(r.url || r.title)}`,
      title: r.title || "LOC Film",
      category: provider.type,
      image: (r.image_url || [])[0] || "",
      streamType: "mp4",
      provider: provider.value,
      providerName: provider.display_name,
    }));
  }

  return [];
}

async function probeProvider(provider) {
  const t0 = Date.now();
  try {
    if (provider.sourceType === "stremio_subtitles") {
      const res = await fetch(`${provider.baseUrl.replace(/\/$/, "")}/subtitles/movie/tt0063350.json`, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return { ok: res.ok, value: provider.value, status: res.ok ? "ACTIVE" : `HTTP_${res.status}`, latencyMs: Date.now() - t0 };
    }
    const items = await fetchProviderItems(provider, 5);
    return {
      ok: items.length > 0,
      value: provider.value,
      status: items.length > 0 ? "ACTIVE" : "EMPTY",
      itemCount: items.length,
      sampleTitle: items[0]?.title || "",
      latencyMs: Date.now() - t0,
    };
  } catch (err) {
    return {
      ok: false,
      value: provider.value,
      status: "FAILED",
      error: err.message || String(err),
      latencyMs: Date.now() - t0,
    };
  }
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function readBodyJson(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error("Payload melebihi batas 2MB."));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error("JSON tidak valid.")); }
    });
    req.on("error", reject);
  });
}

function isAuthorized(req) {
  if (!ADMIN_TOKEN) {
    const addr = req.socket?.remoteAddress || "";
    const isLocal = addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
    return ALLOW_UNAUTH_LOCAL && isLocal;
  }
  const auth = String(req.headers.authorization || "");
  if (!auth.startsWith("Bearer ")) return false;
  const token = auth.slice(7).trim();
  const a = Buffer.from(token);
  const b = Buffer.from(ADMIN_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createServer() {
  return http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      });
      return res.end();
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    try {
      // Admin Web Dashboard
      if (req.method === "GET" && (pathname === "/" || pathname === "/admin")) {
        const html = fs.readFileSync(ADMIN_HTML_PATH, "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(html);
      }

      // Public static-compatible endpoints consumed directly by HimeEve APK
      if (req.method === "GET" && pathname === "/manifest.json") {
        return sendJson(res, 200, loadManifest());
      }
      if (req.method === "GET" && pathname === "/health-report.json") {
        return sendJson(res, 200, readJsonFile(HEALTH_REPORT_PATH, { providers: [] }));
      }
      if (req.method === "GET" && pathname === "/curated-catalog.json") {
        return sendJson(res, 200, readJsonFile(CURATED_PATH, { items: [] }));
      }
      if (req.method === "GET" && pathname === "/verified-live-channels.json") {
        return sendJson(res, 200, readJsonFile(LIVE_CHANNELS_PATH, { channels: [] }));
      }
      if (req.method === "GET" && pathname === "/health") {
        const manifest = loadManifest();
        return sendJson(res, 200, {
          ok: true,
          service: "himeeve-provider-backend",
          version: "1.0.0",
          uptimeSec: Math.round((Date.now() - startedAt) / 1000),
          authRequired: Boolean(ADMIN_TOKEN),
          archiveOrgExcluded: true,
          summary: summarize(manifest),
        });
      }

      // Public provider list + summary
      if (req.method === "GET" && pathname === "/api/providers") {
        const manifest = loadManifest();
        const catFilter = (url.searchParams.get("category") || "").toLowerCase();
        const items = catFilter && catFilter !== "all"
          ? manifest.filter((p) => String(p.type).toLowerCase() === catFilter)
          : manifest;
        return sendJson(res, 200, { summary: summarize(manifest), providers: items });
      }

      // Public unified aggregator (isolates dead/failing providers automatically!)
      if (req.method === "GET" && pathname === "/api/catalog") {
        const category = (url.searchParams.get("category") || "all").toLowerCase();
        const query = (url.searchParams.get("q") || "").trim().toLowerCase();
        const limitPerProvider = Math.min(Math.max(Number(url.searchParams.get("limit") || 10), 1), 30);
        const cacheKey = `${category}:${query}:${limitPerProvider}`;
        const cached = catalogCache.get(cacheKey);
        if (cached && Date.now() - cached.ts < CATALOG_CACHE_TTL_MS) {
          return sendJson(res, 200, { ...cached.payload, cached: true });
        }

        const active = loadManifest().filter((p) => {
          if (p.disabled || p.role === "subtitle_provider") return false;
          if (category !== "all" && String(p.type).toLowerCase() !== category) return false;
          return true;
        });

        const errors = [];
        const settled = await Promise.all(active.map(async (p) => {
          try {
            const list = await fetchProviderItems(p, limitPerProvider);
            return query
              ? list.filter((it) =>
                String(it.title || "").toLowerCase().includes(query) ||
                String(it.description || "").toLowerCase().includes(query))
              : list;
          } catch (err) {
            errors.push({ provider: p.value, error: err.message || String(err) });
            return [];
          }
        }));

        const items = settled.flat();
        const payload = {
          category,
          query,
          providersChecked: active.length,
          providersFailed: errors.length,
          totalItems: items.length,
          errors,
          items,
          cached: false,
        };
        catalogCache.set(cacheKey, { ts: Date.now(), payload });
        return sendJson(res, 200, payload);
      }

      // Public template catalog compatible with CustomJsonProviderAdapter
      if (req.method === "GET" && pathname === "/template-catalog.json") {
        return sendJson(res, 200, readJsonFile(path.join(__dirname, "template-catalog.json"), { items: [] }));
      }

      // --- Admin endpoints ---
      if (["POST", "PUT", "DELETE"].includes(req.method) && pathname.startsWith("/api/providers")) {
        if (!isAuthorized(req)) {
          return sendJson(res, 401, {
            error: ADMIN_TOKEN
              ? "Unauthorized: sertakan header Authorization: Bearer <ADMIN_TOKEN>."
              : "ADMIN_TOKEN wajib diatur untuk akses non-localhost.",
          });
        }

        // POST /api/providers/preview -> auto-detect format, metadata & sample items
        if (req.method === "POST" && pathname === "/api/providers/preview") {
          const body = await readBodyJson(req);
          const norm = normalizeProviderInput(body.input || body, body.type || "film");
          if (norm.error) return sendJson(res, 400, { error: norm.error });

          const t0 = Date.now();
          const entry = norm.entry;
          const fetchUrl = entry.baseUrl;
          try {
            const r = await fetch(fetchUrl, {
              headers: { "User-Agent": UA, Accept: "application/json, application/atom+xml, application/xml, text/plain" },
              signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });
            if (!r.ok) {
              return sendJson(res, 502, { ok: false, error: `Server sumber mengembalikan HTTP ${r.status}.` });
            }
            const rawText = await r.text();
            const trimmed = rawText.trimStart();

            // 1. Auto-detect YouTube Atom/RSS XML
            if (trimmed.startsWith("<") && rawText.includes("<entry>") && rawText.includes("yt:videoId")) {
              const items = parseYouTubeRssItems(rawText, entry);
              const channelTitle = decodeXml((rawText.match(/<feed[\s\S]*?<title>([\s\S]*?)<\/title>/) || [])[1] || "").trim();
              if (channelTitle && !body.display_name) entry.display_name = `${channelTitle} (YouTube Resmi)`;
              return sendJson(res, 200, {
                ok: true,
                detectedFormat: "youtube_rss",
                itemCount: items.length,
                latencyMs: Date.now() - t0,
                samples: items.slice(0, 3).map((x) => ({ title: x.title, year: x.year, image: x.image, streamUrl: x.streamUrl })),
                suggestedProvider: entry,
              });
            }

            // 2. Auto-detect JSON catalog (custom_json / PeerTube / public API)
            let parsedJson = null;
            try { parsedJson = JSON.parse(rawText); } catch {}
            if (parsedJson !== null) {
              const arr = Array.isArray(parsedJson)
                ? parsedJson
                : (parsedJson.items || parsedJson.metas || parsedJson.data || parsedJson.results || []);
              if (Array.isArray(arr) && arr.length > 0) {
                const isCustom = arr.some((x) => x && (x.streamUrl || x.url));
                const firstCat = String(arr.find((x) => x && x.category)?.category || "").toLowerCase();
                if (ALLOWED_TYPES.has(firstCat) && !body.type) entry.type = firstCat;
                const samples = arr.slice(0, 3).map((x) => ({
                  title: x?.title || x?.name || "Tanpa judul",
                  year: Number(x?.year || 0),
                  category: x?.category || entry.type,
                  image: x?.image || x?.poster || x?.thumbnailPath || "",
                  streamUrl: x?.streamUrl || x?.url || "",
                }));
                return sendJson(res, 200, {
                  ok: true,
                  detectedFormat: isCustom ? "custom_json" : "public_api_json",
                  itemCount: arr.length,
                  latencyMs: Date.now() - t0,
                  samples,
                  suggestedProvider: entry,
                });
              }
            }

            return sendJson(res, 422, {
              ok: false,
              error: "Format belum dikenali otomatis. Pastikan URL mengembalikan JSON array/{items} atau XML Atom/RSS YouTube.",
            });
          } catch (err) {
            return sendJson(res, 502, { ok: false, error: `Gagal membaca URL: ${err.message || err}` });
          }
        }

        // POST /api/providers/bulk-import
        if (req.method === "POST" && pathname === "/api/providers/bulk-import") {
          const body = await readBodyJson(req);
          let rawList = [];
          if (Array.isArray(body)) rawList = body;
          else if (Array.isArray(body.providers)) rawList = body.providers;
          else if (typeof body.manifestUrl === "string") {
            const target = normalizeGitHubRaw(body.manifestUrl);
            if (!isAllowedUrl(target)) return sendJson(res, 400, { error: "manifestUrl wajib HTTPS dan non-archive.org." });
            const r = await fetch(target, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
            if (!r.ok) return sendJson(res, 502, { error: `Gagal memuat manifestUrl (HTTP ${r.status}).` });
            rawList = await r.json();
          } else {
            return sendJson(res, 400, { error: "Kirim { providers: [...] } atau { manifestUrl: 'https://...' }." });
          }
          if (!Array.isArray(rawList) || rawList.length === 0) {
            return sendJson(res, 400, { error: "Daftar provider kosong." });
          }

          const manifest = loadManifest();
          const added = [];
          const rejected = [];
          for (const raw of rawList) {
            const norm = normalizeProviderInput(raw, body.type || "film");
            if (norm.error) {
              rejected.push({ raw, reason: norm.error });
              continue;
            }
            const idx = manifest.findIndex((p) => p.value === norm.entry.value);
            if (idx >= 0) manifest[idx] = norm.entry;
            else manifest.push(norm.entry);
            added.push(norm.entry.value);
          }
          const saved = saveManifest(manifest);
          return sendJson(res, 200, { ok: true, addedCount: added.length, added, rejected, summary: summarize(saved) });
        }

        // POST /api/providers/:value/probe
        const probeMatch = pathname.match(/^\/api\/providers\/([^/]+)\/probe$/);
        if (req.method === "POST" && probeMatch) {
          const val = decodeURIComponent(probeMatch[1]);
          const target = loadManifest().find((p) => p.value === val);
          if (!target) return sendJson(res, 404, { error: `Provider '${val}' tidak ditemukan.` });
          const result = await probeProvider(target);
          return sendJson(res, result.ok ? 200 : 502, result);
        }

        // POST /api/providers
        if (req.method === "POST" && pathname === "/api/providers") {
          const body = await readBodyJson(req);
          const norm = normalizeProviderInput(body, body.type || "film");
          if (norm.error) return sendJson(res, 400, { error: norm.error });

          const shouldVerify = url.searchParams.get("verify") === "1" || body.verify === true;
          let probe = null;
          if (shouldVerify) {
            probe = await probeProvider(norm.entry);
            if (!probe.ok) {
              return sendJson(res, 422, { error: "Verifikasi provider gagal.", probe });
            }
          }

          const manifest = loadManifest();
          const idx = manifest.findIndex((p) => p.value === norm.entry.value);
          const action = idx >= 0 ? "updated" : "created";
          if (idx >= 0) manifest[idx] = norm.entry;
          else manifest.push(norm.entry);
          const saved = saveManifest(manifest);
          return sendJson(res, idx >= 0 ? 200 : 201, {
            ok: true,
            action,
            provider: norm.entry,
            probe,
            summary: summarize(saved),
          });
        }

        // PUT /api/providers/:value
        const itemMatch = pathname.match(/^\/api\/providers\/([^/]+)$/);
        if (req.method === "PUT" && itemMatch) {
          const val = decodeURIComponent(itemMatch[1]);
          const body = await readBodyJson(req);
          if (hasArchiveOrg(body)) {
            return sendJson(res, 400, { error: "Sumber archive.org diblokir sesuai kebijakan HimeEve." });
          }
          const manifest = loadManifest();
          const idx = manifest.findIndex((p) => p.value === val);
          if (idx < 0) return sendJson(res, 404, { error: `Provider '${val}' tidak ditemukan.` });

          const merged = { ...manifest[idx], ...body, value: val };
          const norm = normalizeProviderInput(merged, merged.type || "film");
          if (norm.error) return sendJson(res, 400, { error: norm.error });
          manifest[idx] = norm.entry;
          const saved = saveManifest(manifest);
          return sendJson(res, 200, { ok: true, provider: norm.entry, summary: summarize(saved) });
        }

        // DELETE /api/providers/:value
        if (req.method === "DELETE" && itemMatch) {
          const val = decodeURIComponent(itemMatch[1]);
          const manifest = loadManifest();
          const next = manifest.filter((p) => p.value !== val);
          if (next.length === manifest.length) {
            return sendJson(res, 404, { error: `Provider '${val}' tidak ditemukan.` });
          }
          const saved = saveManifest(next);
          return sendJson(res, 200, { ok: true, removed: val, summary: summarize(saved) });
        }
      }

      return sendJson(res, 404, { error: `Endpoint tidak ditemukan: ${req.method} ${pathname}` });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || "Internal server error" });
    }
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`HimeEve Provider Backend running at http://${HOST}:${PORT}`);
    console.log(`Admin dashboard: http://localhost:${PORT}/admin`);
    console.log(`Manifest path:   ${MANIFEST_PATH}`);
    console.log(`Admin auth:      ${ADMIN_TOKEN ? "Bearer ADMIN_TOKEN enabled" : "localhost-only (set ADMIN_TOKEN for production)"}`);
  });
}

module.exports = { createServer, normalizeProviderInput, normalizeGitHubRaw, parseYouTubeRssItems, summarize };
