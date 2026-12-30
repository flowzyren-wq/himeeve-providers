/**
 * HimeEve Centralized Provider Backend — Cloudflare Worker (Zero-Dependency ES Module)
 *
 * Auth:
 *   - Username + Password via POST /api/auth/login (env.ADMIN_USER + env.ADMIN_PASS) -> 24h HMAC Bearer token
 *   - Or direct static Bearer token (env.ADMIN_TOKEN)
 *
 * Public Endpoints:
 *   GET  / or /admin                   -> Pure Light web admin dashboard (with Login screen)
 *   GET  /health                       -> Service status & provider summary
 *   GET  /api/format                   -> Machine-readable API & provider schema spec for AI agents
 *   GET  /manifest.json                -> Live active manifest (no-store, sorted by priority)
 *   GET  /api/scraped/:id.json         -> Hosted JSON catalog uploaded via POST /api/providers/ingest
 *   GET  /health-report.json           -> Automated ffprobe health report snapshot
 *   GET  /curated-catalog.json         -> Bundled curated VOD catalog
 *   GET  /verified-live-channels.json  -> Verified HLS live TV list
 *   GET  /template-catalog.json        -> Ready-to-copy standard JSON catalog template
 *   GET  /api/providers                -> All providers + summary counts
 *   GET  /api/catalog?category=...     -> Unified aggregator with fault isolation
 *
 * Auth Endpoints:
 *   POST /api/auth/login               -> { username, password } -> { token, username, expiresAt }
 *   GET  /api/auth/me                  -> Verify current Bearer token
 *
 * Admin Endpoints (Authorization: Bearer <session_token | ADMIN_TOKEN> required):
 *   POST   /api/providers              -> Add/update one provider (?verify=1 optional)
 *   POST   /api/providers/ingest       -> Upload scraped items JSON directly (auto-hosted + registered)
 *   POST   /api/providers/preview      -> Auto-detect custom_json, public_api_json, #EXTM3U
 *   POST   /api/providers/bulk-import  -> Import array or remote manifest.json URL
 *   PUT    /api/providers/:value       -> Update/toggle/re-prioritize one provider
 *   DELETE /api/providers/:value       -> Remove one provider (+ its scraped KV catalog if any)
 *   POST   /api/providers/:value/probe -> Live health probe for one provider
 */

import {
  adminHtml,
  seedManifest,
  curatedCatalog,
  liveChannels,
  healthReport,
  templateCatalog,
} from "./bundle.js";

const KV_KEY = "manifest";
const SCRAPED_PREFIX = "scraped:";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const UA = "HimeEveProviderBackend-CF/1.2 (https://github.com/flowzyren-wq/himeeve-providers)";
const ALLOWED_TYPES = new Set(["anime", "film", "tokusatsu", "global"]);
const GH_BLOB_RE = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function buildFormatSpec(origin) {
  return {
    service: "HimeEve Provider Backend",
    version: "1.2.0",
    origin,
    syncIntervalApk: "5 menit (otomatis di semua APK HimeEve tanpa rebuild)",
    policy: {
      httpsOnly: true,
      archiveOrgForbidden: true,
      youtubeRssIncluded: false,
    },
    auth: {
      loginEndpoint: `${origin}/api/auth/login`,
      method: "POST",
      body: { username: "<ADMIN_USER>", password: "<ADMIN_PASS>" },
      response: { token: "<bearer_token>", username: "<user>", expiresAt: "<iso>" },
      usage: "Header -> Authorization: Bearer <token>",
      alternative: "Gunakan env.ADMIN_TOKEN langsung sebagai Bearer token.",
    },
    endpoints: {
      listProviders: `GET ${origin}/api/providers`,
      liveManifest: `GET ${origin}/manifest.json`,
      previewUrl: `POST ${origin}/api/providers/preview`,
      addProviderFromUrl: `POST ${origin}/api/providers`,
      ingestScrapedJson: `POST ${origin}/api/providers/ingest`,
      bulkImport: `POST ${origin}/api/providers/bulk-import`,
      updateProvider: `PUT ${origin}/api/providers/:value`,
      deleteProvider: `DELETE ${origin}/api/providers/:value`,
      probeProvider: `POST ${origin}/api/providers/:value/probe`,
      templateCatalog: `GET ${origin}/template-catalog.json`,
    },
    supportedFormats: [
      {
        format: "custom_json",
        description: "File JSON di URL HTTPS atau dikirim langsung via POST /api/providers/ingest",
        schema: {
          items: [
            {
              title: "string (wajib)",
              year: "number (opsional)",
              category: "anime | film | tokusatsu (wajib)",
              description: "string (opsional)",
              image: "https://... portrait poster (opsional)",
              cover: "https://... backdrop (opsional)",
              streamUrl: "https://... .m3u8 atau .mp4 (wajib, non-archive.org)",
              streamType: "m3u8 | mp4 (opsional, auto-detect)",
              quality: "string, mis: 1080p HLS (opsional)",
              genres: ["Anime", "Aksi"],
            },
          ],
        },
      },
      {
        format: "m3u_playlist",
        description: "Playlist HLS #EXTM3U (akan dideteksi otomatis oleh /api/providers/preview)",
        example: "#EXTM3U\n#EXTINF:-1 tvg-logo=\"https://.../logo.png\",Nama Channel\nhttps://.../stream.m3u8",
      },
      {
        format: "public_api_json",
        description: "Endpoint API publik yang mengembalikan array / {items} / {metas} / {data} / {results}",
      },
    ],
  };
}

function normalizeGitHubRaw(rawUrl) {
  const s = String(rawUrl || "").trim();
  const m = s.match(GH_BLOB_RE);
  if (!m) return s;
  return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${m[4]}`;
}

function isAllowedUrl(url, env) {
  const u = String(url || "").trim();
  if (!u) return false;
  if (/archive\.org/i.test(u)) return false;
  if (u.startsWith("https://")) return true;
  if (env?.ALLOW_PRIVATE_HTTP_FOR_TESTS === "1" && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(u)) {
    return true;
  }
  return false;
}

function hasArchiveOrg(obj) {
  const raw = JSON.stringify(obj || {}).toLowerCase();
  return raw.includes("archive.org") || raw.includes('"archive_org"');
}

function sanitizeId(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
}

function sortManifest(list) {
  return [...list].sort((a, b) => Number(a.priority || 50) - Number(b.priority || 50));
}

async function shortHash(seed) {
  const data = new TextEncoder().encode(String(seed));
  const digest = await crypto.subtle.digest("SHA-1", data);
  return [...new Uint8Array(digest)]
    .slice(0, 4)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(String(a || ""));
  const bb = enc.encode(String(b || ""));
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

function toBase64Url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str) {
  const padded = String(str || "").replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(str || "").length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function signingSecret(env) {
  return String(env?.ADMIN_TOKEN || env?.ADMIN_PASS || "").trim();
}

async function signSessionToken(username, env) {
  const secret = signingSecret(env);
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify({ u: username, exp })));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return { token: `hs.${payload}.${toBase64Url(sig)}`, expiresAt: new Date(exp).toISOString() };
}

async function verifyAuth(request, env) {
  const auth = String(request.headers.get("Authorization") || "");
  if (!auth.startsWith("Bearer ")) return { ok: false };
  const token = auth.slice(7).trim();
  if (!token) return { ok: false };

  const staticToken = String(env?.ADMIN_TOKEN || "").trim();
  if (staticToken && timingSafeEqualStr(token, staticToken)) {
    return { ok: true, username: String(env?.ADMIN_USER || "token-admin"), method: "token" };
  }

  if (token.startsWith("hs.")) {
    const secret = signingSecret(env);
    if (!secret) return { ok: false };
    const parts = token.split(".");
    if (parts.length !== 3) return { ok: false };
    const [, payloadB64, sigB64] = parts;
    try {
      const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const expected = toBase64Url(
        new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64)))
      );
      if (!timingSafeEqualStr(sigB64, expected)) return { ok: false };
      const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64)));
      if (!parsed?.exp || Date.now() > Number(parsed.exp)) return { ok: false };
      return { ok: true, username: String(parsed.u || "admin"), method: "session" };
    } catch {
      return { ok: false };
    }
  }
  return { ok: false };
}

function summarize(manifest) {
  const active = manifest.filter((p) => !p.disabled);
  const direct = active.filter((p) => p.role === "playable_stream");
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
    subtitleProviders: active.filter((p) => p.role === "subtitle_provider").length,
    byCategory,
  };
}

function jsonResponse(status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

async function loadManifest(env) {
  if (env?.PROVIDERS_KV) {
    const stored = await env.PROVIDERS_KV.get(KV_KEY, "json");
    if (Array.isArray(stored) && stored.length > 0) {
      return sortManifest(stored);
    }
  }
  return sortManifest(seedManifest);
}

async function saveManifest(env, list) {
  if (!env?.PROVIDERS_KV) {
    const err = new Error(
      "PROVIDERS_KV belum di-bind di Cloudflare Worker. Buat KV namespace lalu bind sebagai PROVIDERS_KV."
    );
    err.status = 503;
    throw err;
  }
  const sorted = sortManifest(list);
  await env.PROVIDERS_KV.put(KV_KEY, JSON.stringify(sorted));
  return sorted;
}

async function normalizeProviderInput(input, fallbackCategory = "film", env) {
  if (!input) return { error: "Payload kosong." };

  const catDefault = ALLOWED_TYPES.has(String(fallbackCategory).toLowerCase())
    ? String(fallbackCategory).toLowerCase()
    : "film";

  if (typeof input === "string") {
    const s = input.trim();
    if (!s) return { error: "URL provider kosong." };
    if (/archive\.org/i.test(s) || /"archive_org"/i.test(s)) {
      return { error: "Sumber archive.org diblokir sesuai kebijakan HimeEve." };
    }
    const url = normalizeGitHubRaw(s);
    if (!isAllowedUrl(url, env)) {
      return { error: "URL wajib HTTPS dan bukan archive.org." };
    }
    return normalizeProviderInput({ baseUrl: url, type: catDefault, sourceType: "custom_json" }, catDefault, env);
  }

  if (typeof input !== "object" || Array.isArray(input)) {
    return { error: "Format provider harus berupa objek JSON atau string URL HTTPS." };
  }

  if (typeof input.input === "string" && !input.baseUrl) {
    const parsed = await normalizeProviderInput(input.input, input.type || catDefault, env);
    if (parsed.error) return parsed;
    if (input.display_name || input.displayName) {
      parsed.entry.display_name = String(input.display_name || input.displayName).trim();
    }
    if (input.priority !== undefined) parsed.entry.priority = Number(input.priority) || 15;
    if (input.notes) parsed.entry.notes = String(input.notes).trim();
    return parsed;
  }

  if (hasArchiveOrg(input)) {
    return { error: "Sumber archive.org diblokir sesuai kebijakan HimeEve." };
  }

  const baseUrl = normalizeGitHubRaw(input.baseUrl || input.url || "");
  if (!baseUrl) return { error: "baseUrl HTTPS wajib diisi." };
  if (!isAllowedUrl(baseUrl, env)) {
    return { error: "baseUrl wajib menggunakan HTTPS dan bukan archive.org." };
  }

  const sourceType = String(input.sourceType || "custom_json").trim();
  const type = ALLOWED_TYPES.has(String(input.type || "").toLowerCase())
    ? String(input.type).toLowerCase()
    : catDefault;
  const role =
    String(input.role || "").trim() ||
    (sourceType === "stremio_subtitles" ? "subtitle_provider" : "playable_stream");
  const value =
    String(input.value || input.id || "").trim() || `custom_${await shortHash(`${sourceType}:${baseUrl}`)}`;

  let hostLabel = value;
  try {
    hostLabel = new URL(baseUrl).hostname.replace(/^www\./, "");
  } catch {}
  const displayName =
    String(input.display_name || input.displayName || "").trim() || `Provider · ${hostLabel}`;

  const entry = {
    display_name: displayName,
    value,
    version: String(input.version || "1.0.0"),
    icon: String(input.icon || ""),
    type,
    role,
    sourceType,
    source: String(input.source || "cloudflare_backend"),
    baseUrl,
    priority: Number.isFinite(Number(input.priority)) ? Number(input.priority) : 15,
    disabled: Boolean(input.disabled),
    supportsSearch: input.supportsSearch !== undefined ? Boolean(input.supportsSearch) : role !== "subtitle_provider",
    supportsEpisodes: input.supportsEpisodes !== undefined ? Boolean(input.supportsEpisodes) : role === "playable_stream",
    supportsStream: input.supportsStream !== undefined ? Boolean(input.supportsStream) : role === "playable_stream",
    notes: String(input.notes || "Dikelola lewat HimeEve Cloudflare Backend."),
  };
  if (input.origin) entry.origin = String(input.origin).trim();
  if (input.channel) entry.channel = String(input.channel).trim();
  if (input.query) entry.query = String(input.query).trim();
  return { entry };
}

function normalizeScrapedItem(raw, fallbackType, providerValue, idx) {
  if (!raw || typeof raw !== "object") return null;
  const title = String(raw.title || raw.name || "").trim();
  const streamUrl = String(raw.streamUrl || raw.url || "").trim();
  if (!title || !streamUrl) return null;
  if (/archive\.org/i.test(streamUrl)) return null;
  if (!streamUrl.startsWith("https://")) return null;
  const category = ALLOWED_TYPES.has(String(raw.category || "").toLowerCase())
    ? String(raw.category).toLowerCase()
    : fallbackType;
  return {
    id: String(raw.id || `${providerValue}_${idx + 1}`),
    title,
    year: Number(raw.year || 0),
    category,
    type: String(raw.type || "movie"),
    imdb: Number(raw.imdb || 0),
    duration: String(raw.duration || ""),
    description: String(raw.description || raw.synopsis || ""),
    image: String(raw.image || raw.poster || ""),
    cover: String(raw.cover || raw.background || raw.image || raw.poster || ""),
    streamUrl,
    streamType: String(raw.streamType || (streamUrl.includes(".m3u8") ? "m3u8" : "mp4")),
    quality: String(raw.quality || "HD"),
    genres: Array.isArray(raw.genres) ? raw.genres.map(String) : [category === "anime" ? "Anime" : category === "tokusatsu" ? "Tokusatsu" : "Film"],
  };
}

async function parseM3uItems(text, provider, env) {
  const lines = String(text || "").split(/\r?\n/);
  const items = [];
  let pendingTitle = "";
  let pendingLogo = "";
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      pendingLogo = (line.match(/tvg-logo="([^"]+)"/i) || [])[1] || "";
      pendingTitle = line.split(",").slice(1).join(",").trim() || "Stream HLS";
    } else if (isAllowedUrl(line, env)) {
      items.push({
        id: `m3u_${await shortHash(line)}`,
        title: pendingTitle || "Live Stream",
        category: provider.type,
        image: pendingLogo,
        streamUrl: line,
        streamType: "m3u8",
        quality: "HLS",
        provider: provider.value,
        providerName: provider.display_name,
      });
      pendingTitle = "";
      pendingLogo = "";
    }
  }
  return items;
}

function matchesCatalogQuery(item, q) {
  if (!q) return true;
  const hay = `${item.title || ""} ${item.description || ""} ${(item.genres || []).join(" ")}`.toLowerCase();
  return hay.includes(q);
}

function collectLocMp4Urls(node, out) {
  if (!node || out.length >= 2) return;
  if (Array.isArray(node)) {
    for (const child of node) collectLocMp4Urls(child, out);
    return;
  }
  if (typeof node === "object") {
    const u = String(node.url || "").trim();
    if (u.startsWith("https://") && /\.mp4(\?.*)?$/i.test(u)) {
      out.push(u);
    }
    for (const val of Object.values(node)) collectLocMp4Urls(val, out);
  }
}

async function fetchProviderItems(provider, limit = 12, env, query = "") {
  const timeoutMs = Number(env?.REQUEST_TIMEOUT_MS || 10000);
  const q = String(query || "").trim().toLowerCase();

  if (provider.sourceType === "curated_catalog") {
    return (curatedCatalog.items || [])
      .filter((i) => !provider.type || provider.type === "global" || i.category === provider.type)
      .filter((i) => isAllowedUrl(i.streamUrl, env))
      .filter((i) => matchesCatalogQuery(i, q))
      .slice(0, limit)
      .map((i) => ({ ...i, provider: provider.value, providerName: provider.display_name }));
  }

  if (provider.sourceType === "iptv_org") {
    const wantCat = provider.type === "anime" ? "anime" : "film";
    return (liveChannels.channels || [])
      .filter((c) =>
        provider.origin
          ? String(c.country || "").toUpperCase() === String(provider.origin).toUpperCase()
          : c.category === wantCat
      )
      .filter((c) => isAllowedUrl(c.url, env))
      .filter((c) => matchesCatalogQuery({ title: c.name, description: c.group || "" }, q))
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

  if (provider.sourceType === "custom_json") {
    if (provider.source === "scraped_ingest" && env?.PROVIDERS_KV) {
      const saved = await env.PROVIDERS_KV.get(`${SCRAPED_PREFIX}${provider.value}`, "json");
      return (saved?.items || [])
        .filter((x) => x && isAllowedUrl(x.streamUrl, env))
        .filter((x) => matchesCatalogQuery(x, q))
        .slice(0, limit)
        .map((x) => ({
          ...x,
          provider: provider.value,
          providerName: provider.display_name,
        }));
    }
    if (!isAllowedUrl(provider.baseUrl, env)) throw new Error("Invalid custom_json URL");
    const res = await fetch(provider.baseUrl, {
      headers: { "User-Agent": UA, Accept: "application/json, text/plain" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`JSON HTTP ${res.status}`);
    const text = await res.text();
    if (text.trimStart().startsWith("#EXTM3U")) {
      return (await parseM3uItems(text, provider, env))
        .filter((x) => isAllowedUrl(x.streamUrl, env))
        .filter((x) => matchesCatalogQuery(x, q))
        .slice(0, limit);
    }
    const json = JSON.parse(text);
    const rawItems = Array.isArray(json)
      ? json
      : json.items || json.metas || json.data || json.results || [];
    const filtered = rawItems
      .filter((x) => x && (x.title || x.name) && (x.streamUrl || x.url) && isAllowedUrl(x.streamUrl || x.url, env))
      .filter((x) => matchesCatalogQuery({ title: x.title || x.name, description: x.description || "", genres: x.genres }, q))
      .slice(0, limit);
    const out = [];
    for (const x of filtered) {
      const streamUrl = x.streamUrl || x.url;
      out.push({
        id: x.id || `custom_${await shortHash(`${provider.value}:${x.title || x.name}`)}`,
        title: x.title || x.name,
        category: String(x.category || provider.type).toLowerCase(),
        year: Number(x.year || 0),
        image: x.image || x.poster || "",
        cover: x.cover || x.background || x.image || "",
        description: x.description || "",
        streamUrl,
        streamType: x.streamType || (String(streamUrl).includes(".m3u8") ? "m3u8" : "mp4"),
        quality: x.quality || "HD",
        provider: provider.value,
        providerName: provider.display_name,
      });
    }
    return out;
  }

  if (provider.sourceType === "loc_screening_room") {
    const res = await fetch(provider.baseUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`LOC HTTP ${res.status}`);
    const json = await res.json();
    const candidates = (json?.results || [])
      .filter((r) => matchesCatalogQuery({ title: r?.title, description: (r?.description || []).join(" ") }, q))
      .slice(0, Math.min(limit, 8));
    const resolved = await Promise.all(
      candidates.map(async (r) => {
        const itemUrl = String(r?.url || "").trim();
        if (!itemUrl.startsWith("https://www.loc.gov/item/")) return null;
        try {
          const itemJsonUrl = itemUrl.includes("?") ? `${itemUrl}&fo=json` : `${itemUrl.replace(/\/$/, "")}/?fo=json`;
          const ir = await fetch(itemJsonUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
          if (!ir.ok) return null;
          const ij = await ir.json();
          const mp4s = [];
          collectLocMp4Urls(ij, mp4s);
          const streamUrl = mp4s.find((u) => isAllowedUrl(u, env));
          if (!streamUrl) return null;
          const rawImg = (r.image_url || [])[0] || "";
          const usableImg = rawImg.startsWith("https://") && !/\.gif$/i.test(rawImg) ? rawImg : "";
          return {
            id: `loc:${await shortHash(itemUrl)}`,
            title: r.title || "LOC Film",
            category: provider.type,
            image: usableImg,
            cover: usableImg,
            description: Array.isArray(r.description) ? String(r.description[0] || "") : "",
            streamUrl,
            streamType: "mp4",
            quality: "LOC HD MP4",
            provider: provider.value,
            providerName: provider.display_name,
          };
        } catch {
          return null;
        }
      })
    );
    return resolved.filter(Boolean);
  }

  if (provider.sourceType === "dailymotion") {
    const searchQ = q || provider.query || (provider.type === "tokusatsu" ? "kamen rider episode" : provider.type === "anime" ? "anime sub indo" : "film indonesia full movie");
    const minMin = provider.type === "film" ? 40 : 12;
    const apiUrl = `https://api.dailymotion.com/videos?search=${encodeURIComponent(searchQ)}&longer_than=${minMin}&flags=no_live&fields=id,title,duration,thumbnail_720_url&limit=${Math.min(limit, 8)}`;
    const res = await fetch(apiUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`DM HTTP ${res.status}`);
    const list = (await res.json())?.list || [];
    const filtered = list.filter((v) => !/kimi\s*ai|k3\.1\s*pro|chatgpt|openai|smartwatch|ring\s*air|unboxing|toy\s*review|reaction|trailer|teaser|roblox|minecraft|gameplay|nintendo|game\s*boy|full\s*album|podcast|tutorial|alur\s+cerita|voyager:|\bnasa\b|relaxing\s*vibe/i.test(String(v?.title || "")));
    const resolved = await Promise.all(
      filtered.slice(0, Math.min(limit, 5)).map(async (v) => {
        try {
          const mr = await fetch(`https://www.dailymotion.com/player/metadata/video/${v.id}`, {
            headers: { "User-Agent": UA },
            signal: AbortSignal.timeout(6000),
          });
          if (!mr.ok) return null;
          const mj = await mr.json();
          if (mj.protected_delivery || mj.error) return null;
          const m3u = mj?.qualities?.auto?.[0]?.url;
          if (!isAllowedUrl(m3u, env)) return null;
          return {
            id: `dm:${v.id}`,
            title: String(v.title || mj.title || "Video").trim(),
            category: provider.type,
            duration: v.duration ? `${Math.round(v.duration / 60)} min` : "",
            image: v.thumbnail_720_url || mj?.posters?.["720"] || "",
            cover: v.thumbnail_720_url || mj?.posters?.["720"] || "",
            description: String(mj.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
            streamUrl: m3u,
            streamType: "m3u8",
            quality: "HD HLS",
            provider: provider.value,
            providerName: provider.display_name,
          };
        } catch {
          return null;
        }
      })
    );
    return resolved.filter(Boolean);
  }

  if (provider.sourceType === "aniraku") {
    const slugHints = [];
    const ql = q.toLowerCase();
    if (ql.includes("kimi no") || ql.includes("your name")) slugHints.push("/series/kimi-no-na-wa");
    if (ql.includes("daikirai") || ql.includes("girl i hate")) {
      slugHints.push("/series/class-no-daikirai-na-joshi-to-kekkon-suru-koto-ni-natta");
    }
    if (ql) {
      const auto = ql.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      if (auto.length >= 4) slugHints.push(`/series/${auto}`);
    }
    const targetListUrl = q
      ? `https://www.animegg.org/search/?q=${encodeURIComponent(ql.replace(/kimi no nawa/g, "kimi no na wa"))}`
      : "https://www.animegg.org/popular-series";
    let seriesPaths = [...new Set(slugHints)];
    try {
      const sr = await fetch(targetListUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(7000) });
      if (sr.ok) {
        const html = await sr.text();
        for (const m of html.matchAll(/href="(\/series\/[^"]+)"/gi)) {
          if (!seriesPaths.includes(m[1])) seriesPaths.push(m[1]);
        }
      }
    } catch {}
    const resolved = await Promise.all(
      seriesPaths.slice(0, Math.min(limit, 5)).map(async (path) => {
        try {
          const sh = await fetch(`https://www.animegg.org${path}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(6500) });
          if (!sh.ok) return null;
          const html = await sh.text();
          const epPath = (html.match(/href="(\/[a-z0-9-]+-episode-\d+[^"#]*)"/i) || [])[1];
          if (!epPath) return null;
          const eh = await fetch(`https://www.animegg.org${epPath}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(6500) });
          if (!eh.ok) return null;
          const emb = ((await eh.text()).match(/\/embed\/(\d+)/) || [])[1];
          if (!emb) return null;
          const bh = await fetch(`https://www.animegg.org/embed/${emb}`, {
            headers: { "User-Agent": UA, Referer: `https://www.animegg.org${epPath}` },
            signal: AbortSignal.timeout(6500),
          });
          if (!bh.ok) return null;
          const play = ((await bh.text()).match(/\/play\/\d+\/video\.mp4[^"'\s<>]*/) || [])[0];
          if (!play) return null;
          const h1Title = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
          const titleRaw = (h1Title.length >= 2 ? h1Title : "") ||
            (html.match(/<title>\s*(?:Watch\s+)?([^<]+?)(?:\s+Episodes)?\s*<\/title>/i)?.[1] || "").trim() ||
            path.replace("/series/", "").replace(/-/g, " ");
          const imgs = [...html.matchAll(/<img[^>]+src="([^"]+)"/gi)].map((m) => m[1]).filter((u) => u && !/logo|favicon|avatar/i.test(u));
          const imgRaw = imgs.find((u) => /vidcache|\/static\//i.test(u)) || imgs[0] || "";
          const img = imgRaw.startsWith("/") ? `https://www.animegg.org${imgRaw}` : imgRaw;
          return {
            id: `aniraku:${await shortHash(path)}`,
            title: titleRaw,
            category: "anime",
            image: img,
            cover: img,
            description: "Aniraku Multi-Engine HD MP4.",
            streamUrl: `https://www.animegg.org${play}`,
            streamType: "mp4",
            quality: "HD MP4",
            provider: provider.value,
            providerName: provider.display_name,
          };
        } catch {
          return null;
        }
      })
    );
    return resolved.filter(Boolean);
  }

  if (provider.sourceType === "donghub_kompi") {
    const targetUrl = q ? `https://donghive.vip/?s=${encodeURIComponent(q)}` : "https://donghive.vip/";
    const res = await fetch(targetUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return [];
    const html = await res.text();
    const eps = [...new Set([...html.matchAll(/href="(https:\/\/donghive\.vip\/[^"?#]+episode[^"?#]*\/)"/gi)].map((m) => m[1]))].slice(0, Math.min(limit, 5));
    const resolved = await Promise.all(
      eps.map(async (epUrl) => {
        try {
          const eh = await (await fetch(epUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(6500) })).text();
          let streamUrl = "";
          const dmId = (eh.match(/dailymotion\.com\/(?:embed\/video\/|player\/[^"'\s]+\?video=)([a-z0-9]+)/i) || [])[1];
          if (dmId) {
            const mj = await (await fetch(`https://www.dailymotion.com/player/metadata/video/${dmId}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(5500) })).json();
            const m3u = mj?.qualities?.auto?.[0]?.url;
            if (isAllowedUrl(m3u, env)) streamUrl = m3u;
          }
          if (!streamUrl) return null;
          const img = eh.match(/property="og:image"\s+content="([^"]+)"/i)?.[1] || "";
          const t = (eh.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || epUrl.split("/").filter(Boolean).pop() || "Donghub").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
          return {
            id: `dh:${await shortHash(epUrl)}`,
            title: t,
            category: "anime",
            image: img,
            cover: img,
            description: "Donghub Sub Indo HLS.",
            streamUrl,
            streamType: "m3u8",
            quality: "HD HLS",
            provider: provider.value,
            providerName: provider.display_name,
          };
        } catch {
          return null;
        }
      })
    );
    return resolved.filter(Boolean);
  }

  if (provider.sourceType === "peertube_federated") {
    const searchQ = q || provider.query || (provider.type === "tokusatsu" ? "kamen rider" : "full movie");
    const durMin = provider.type === "film" ? 1800 : 600;
    const res = await fetch(
      `https://sepiasearch.org/api/v1/search/videos?search=${encodeURIComponent(searchQ)}&durationMin=${durMin}&count=${Math.min(limit, 8)}`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) }
    );
    if (!res.ok) throw new Error(`Sepia HTTP ${res.status}`);
    const data = (await res.json())?.data || [];
    const resolved = await Promise.all(
      data.slice(0, Math.min(limit, 5)).map(async (v) => {
        try {
          const host = v?.account?.host || new URL(v.url).host;
          if (!host || !v?.uuid) return null;
          const vr = await fetch(`https://${host}/api/v1/videos/${v.uuid}`, {
            headers: { "User-Agent": UA },
            signal: AbortSignal.timeout(6000),
          });
          if (!vr.ok) return null;
          const vj = await vr.json();
          const hls = vj?.streamingPlaylists?.[0]?.playlistUrl;
          const mp4 = vj?.files?.[0]?.fileUrl || vj?.streamingPlaylists?.[0]?.files?.[0]?.fileUrl;
          const streamUrl = isAllowedUrl(hls, env) ? hls : isAllowedUrl(mp4, env) ? mp4 : "";
          if (!streamUrl) return null;
          const tp = vj.thumbnailPath || vj.previewPath || "";
          const img = tp ? `https://${host}${tp}` : "";
          return {
            id: `pt:${v.uuid}`,
            title: String(vj.name || v.name || "PeerTube Video").trim(),
            category: provider.type,
            duration: v.duration ? `${Math.round(v.duration / 60)} min` : "",
            image: img,
            cover: img,
            description: String(vj.description || v.description || "").trim(),
            streamUrl,
            streamType: streamUrl.includes(".m3u8") ? "m3u8" : "mp4",
            quality: streamUrl.includes(".m3u8") ? "HD HLS" : "HD MP4",
            provider: provider.value,
            providerName: provider.display_name,
          };
        } catch {
          return null;
        }
      })
    );
    return resolved.filter(Boolean);
  }

  if (provider.sourceType === "pluto_vod") {
    const bootUrl = `https://boot.pluto.tv/v4/start?appName=web&appVersion=8.0.0&deviceVersion=124.0&deviceModel=web&deviceMake=chrome&deviceType=web&clientID=${crypto.randomUUID()}&clientModelNumber=1.0.0`;
    const br = await fetch(bootUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!br.ok) throw new Error(`Pluto boot ${br.status}`);
    const bj = await br.json();
    const tok = bj?.sessionToken;
    const vodEp = bj?.servers?.vod;
    const stitcher = bj?.servers?.stitcher;
    if (!tok || !vodEp || !stitcher) return [];
    const catId = provider.channel || (provider.type === "anime" ? "60d6289d1cd46e0007152945" : provider.type === "tokusatsu" ? "5e7a5f672075160007d89633" : "5963dbe4491f7ff12f5a718c");
    const cr = await fetch(`${vodEp}/v4/vod/categories/${catId}/items?offset=${Math.min(limit, 10)}&page=1`, {
      headers: { "User-Agent": UA, Authorization: `Bearer ${tok}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!cr.ok) return [];
    const items = (await cr.json())?.items || [];
    return items
      .filter((it) => it?.stitched?.path && matchesCatalogQuery({ title: it.name, description: it.summary }, q))
      .slice(0, limit)
      .map((it) => {
        const poster = (it.covers || []).find((c) => c.aspectRatio === "347:500" || String(c.url).includes("poster"))?.url || it.covers?.[0]?.url || "";
        return {
          id: `pluto:${it._id}`,
          title: String(it.name || "Pluto VOD").trim(),
          category: provider.type,
          description: String(it.summary || it.description || "").trim(),
          image: poster,
          cover: poster,
          streamUrl: `${stitcher}/v2${it.stitched.path}?jwt=${tok}&masterJWTPassthrough=true`,
          streamType: "m3u8",
          quality: "HD HLS",
          provider: provider.value,
          providerName: provider.display_name,
        };
      });
  }

  return [];
}

async function probeProvider(provider, env) {
  const timeoutMs = Number(env?.REQUEST_TIMEOUT_MS || 10000);
  const t0 = Date.now();
  try {
    if (provider.sourceType === "stremio_subtitles") {
      const res = await fetch(`${provider.baseUrl.replace(/\/$/, "")}/subtitles/movie/tt0063350.json`, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { ok: res.ok, value: provider.value, status: res.ok ? "ACTIVE" : `HTTP_${res.status}`, latencyMs: Date.now() - t0 };
    }
    const items = await fetchProviderItems(provider, 5, env);
    return {
      ok: items.length > 0,
      value: provider.value,
      status: items.length > 0 ? "ACTIVE" : "EMPTY",
      itemCount: items.length,
      sampleTitle: items[0]?.title || "",
      latencyMs: Date.now() - t0,
    };
  } catch (err) {
    return { ok: false, value: provider.value, status: "FAILED", error: err.message || String(err), latencyMs: Date.now() - t0 };
  }
}

async function readBodyJson(request) {
  const raw = await request.text();
  if (raw.length > 5 * 1024 * 1024) throw new Error("Payload melebihi batas 5MB.");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("JSON tidak valid.");
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const origin = url.origin;
    const pathname = url.pathname;
    const timeoutMs = Number(env?.REQUEST_TIMEOUT_MS || 10000);

    try {
      if (request.method === "GET" && (pathname === "/" || pathname === "/admin")) {
        return new Response(adminHtml, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        });
      }

      if (request.method === "GET" && pathname === "/api/format") {
        return jsonResponse(200, buildFormatSpec(origin));
      }

      if (request.method === "POST" && pathname === "/api/auth/login") {
        const body = await readBodyJson(request);
        const cfgUser = String(env?.ADMIN_USER || "").trim();
        const cfgPass = String(env?.ADMIN_PASS || "");
        if (!cfgUser || !cfgPass) {
          return jsonResponse(503, { error: "ADMIN_USER dan ADMIN_PASS belum diset di Cloudflare Secrets." });
        }
        const okUser = timingSafeEqualStr(String(body.username || "").trim(), cfgUser);
        const okPass = timingSafeEqualStr(String(body.password || ""), cfgPass);
        if (!okUser || !okPass) {
          return jsonResponse(401, { error: "Username atau password salah." });
        }
        const session = await signSessionToken(cfgUser, env);
        return jsonResponse(200, { ok: true, username: cfgUser, ...session });
      }

      if (request.method === "GET" && pathname === "/api/auth/me") {
        const auth = await verifyAuth(request, env);
        if (!auth.ok) return jsonResponse(401, { authenticated: false });
        return jsonResponse(200, { authenticated: true, username: auth.username, method: auth.method });
      }

      const scrapedMatch = pathname.match(/^\/api\/scraped\/([^/]+)\.json$/);
      if (request.method === "GET" && scrapedMatch) {
        const id = sanitizeId(decodeURIComponent(scrapedMatch[1]));
        if (!env?.PROVIDERS_KV) return jsonResponse(404, { error: "Katalog tidak ditemukan." });
        const saved = await env.PROVIDERS_KV.get(`${SCRAPED_PREFIX}${id}`, "json");
        if (!saved) return jsonResponse(404, { error: `Katalog scraped '${id}' tidak ditemukan.` });
        return jsonResponse(200, saved);
      }

      if (request.method === "GET" && pathname === "/manifest.json") {
        return jsonResponse(200, await loadManifest(env));
      }
      if (request.method === "GET" && pathname === "/health-report.json") {
        return jsonResponse(200, healthReport);
      }
      if (request.method === "GET" && pathname === "/curated-catalog.json") {
        return jsonResponse(200, curatedCatalog);
      }
      if (request.method === "GET" && pathname === "/verified-live-channels.json") {
        return jsonResponse(200, liveChannels);
      }
      if (request.method === "GET" && pathname === "/template-catalog.json") {
        return jsonResponse(200, templateCatalog);
      }
      if (request.method === "GET" && pathname === "/health") {
        const manifest = await loadManifest(env);
        return jsonResponse(200, {
          ok: true,
          service: "himeeve-provider-backend",
          runtime: "cloudflare-worker",
          version: "1.2.0",
          kvBound: Boolean(env?.PROVIDERS_KV),
          loginConfigured: Boolean(String(env?.ADMIN_USER || "").trim() && String(env?.ADMIN_PASS || "")),
          tokenConfigured: Boolean(String(env?.ADMIN_TOKEN || "").trim()),
          archiveOrgExcluded: true,
          summary: summarize(manifest),
        });
      }

      if (request.method === "GET" && pathname === "/api/providers") {
        const manifest = await loadManifest(env);
        const catFilter = (url.searchParams.get("category") || "").toLowerCase();
        const items =
          catFilter && catFilter !== "all"
            ? manifest.filter((p) => String(p.type).toLowerCase() === catFilter)
            : manifest;
        return jsonResponse(200, { summary: summarize(manifest), providers: items });
      }

      if (request.method === "GET" && pathname === "/api/catalog") {
        const category = (url.searchParams.get("category") || "all").toLowerCase();
        const query = (url.searchParams.get("q") || "").trim().toLowerCase();
        const limitPerProvider = Math.min(Math.max(Number(url.searchParams.get("limit") || 10), 1), 30);

        const active = (await loadManifest(env)).filter((p) => {
          if (p.disabled || p.role === "subtitle_provider") return false;
          if (category !== "all" && String(p.type).toLowerCase() !== category) return false;
          return true;
        });

        const errors = [];
        const settled = await Promise.all(
          active.map(async (p) => {
            try {
              const list = await fetchProviderItems(p, limitPerProvider, env, query);
              return list.filter((it) => it && isAllowedUrl(it.streamUrl, env));
            } catch (err) {
              errors.push({ provider: p.value, error: err.message || String(err) });
              return [];
            }
          })
        );

        const items = settled.flat();
        return jsonResponse(200, {
          category,
          query,
          providersChecked: active.length,
          providersFailed: errors.length,
          totalItems: items.length,
          errors,
          items,
        });
      }

      // --- Admin endpoints ---
      if (["POST", "PUT", "DELETE"].includes(request.method) && pathname.startsWith("/api/providers")) {
        const auth = await verifyAuth(request, env);
        if (!auth.ok) {
          return jsonResponse(401, {
            error: "Unauthorized: login lewat POST /api/auth/login atau sertakan Authorization: Bearer <token>.",
          });
        }

        // Direct scraped JSON ingest (AI sends scraped items -> auto-hosted at /api/scraped/:id.json + registered)
        if (request.method === "POST" && pathname === "/api/providers/ingest") {
          if (!env?.PROVIDERS_KV) {
            return jsonResponse(503, { error: "PROVIDERS_KV belum di-bind di Cloudflare Worker." });
          }
          const body = await readBodyJson(request);
          const rawItems = Array.isArray(body)
            ? body
            : Array.isArray(body.items)
              ? body.items
              : Array.isArray(body.metas)
                ? body.metas
                : [];
          if (rawItems.length === 0) {
            return jsonResponse(400, { error: "Kirim array `items` berisi minimal 1 judul dengan `title` & `streamUrl` HTTPS." });
          }
          const type = ALLOWED_TYPES.has(String(body.type || "").toLowerCase())
            ? String(body.type).toLowerCase()
            : "film";
          const value = sanitizeId(body.value || body.id || "") || `scraped_${await shortHash(`${type}:${Date.now()}:${rawItems[0]?.title || ""}`)}`;
          const validItems = rawItems
            .map((it, i) => normalizeScrapedItem(it, type, value, i))
            .filter(Boolean);
          if (validItems.length === 0) {
            return jsonResponse(400, { error: "Tidak ada item valid (wajib `title` dan `streamUrl` HTTPS non-archive.org)." });
          }

          const catalogPayload = {
            id: value,
            updatedAt: new Date().toISOString(),
            itemCount: validItems.length,
            items: validItems,
          };
          await env.PROVIDERS_KV.put(`${SCRAPED_PREFIX}${value}`, JSON.stringify(catalogPayload));

          const catalogUrl = `${origin}/api/scraped/${value}.json`;
          const entry = {
            display_name: String(body.display_name || body.displayName || "").trim() || `Scraped · ${value}`,
            value,
            version: String(body.version || "1.0.0"),
            icon: String(body.icon || ""),
            type,
            role: "playable_stream",
            sourceType: "custom_json",
            source: "scraped_ingest",
            baseUrl: catalogUrl,
            priority: Number.isFinite(Number(body.priority)) ? Number(body.priority) : 10,
            disabled: false,
            supportsSearch: true,
            supportsEpisodes: true,
            supportsStream: true,
            notes: `Diunggah via /api/providers/ingest (${validItems.length} item).`,
          };

          const manifest = await loadManifest(env);
          const idx = manifest.findIndex((p) => p.value === value);
          if (idx >= 0) manifest[idx] = entry;
          else manifest.push(entry);
          const saved = await saveManifest(env, manifest);

          return jsonResponse(idx >= 0 ? 200 : 201, {
            ok: true,
            value,
            itemCount: validItems.length,
            skippedCount: rawItems.length - validItems.length,
            catalogUrl,
            provider: entry,
            summary: summarize(saved),
          });
        }

        if (request.method === "POST" && pathname === "/api/providers/preview") {
          const body = await readBodyJson(request);
          const norm = await normalizeProviderInput(body.input || body, body.type || "film", env);
          if (norm.error) return jsonResponse(400, { error: norm.error });

          const t0 = Date.now();
          const entry = norm.entry;
          try {
            const r = await fetch(entry.baseUrl, {
              headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*" },
              signal: AbortSignal.timeout(timeoutMs),
            });
            if (!r.ok) {
              return jsonResponse(502, { ok: false, error: `Server sumber mengembalikan HTTP ${r.status}.` });
            }
            const rawText = await r.text();
            if (rawText.trimStart().startsWith("#EXTM3U")) {
              const items = await parseM3uItems(rawText, entry, env);
              return jsonResponse(200, {
                ok: true,
                detectedFormat: "m3u_playlist",
                itemCount: items.length,
                latencyMs: Date.now() - t0,
                samples: items.slice(0, 3).map((x) => ({ title: x.title, image: x.image, streamUrl: x.streamUrl })),
                suggestedProvider: entry,
              });
            }

            let parsedJson = null;
            try {
              parsedJson = JSON.parse(rawText);
            } catch {}
            if (parsedJson !== null) {
              const arr = Array.isArray(parsedJson)
                ? parsedJson
                : parsedJson.items || parsedJson.metas || parsedJson.data || parsedJson.results || [];
              if (Array.isArray(arr) && arr.length > 0) {
                const isCustom = arr.some((x) => x && (x.streamUrl || x.url));
                const firstCat = String(arr.find((x) => x && x.category)?.category || "").toLowerCase();
                if (ALLOWED_TYPES.has(firstCat) && !body.type) entry.type = firstCat;
                const samples = arr.slice(0, 3).map((x) => ({
                  title: x?.title || x?.name || "Tanpa judul",
                  year: Number(x?.year || 0),
                  category: x?.category || entry.type,
                  image: x?.image || x?.poster || "",
                  streamUrl: x?.streamUrl || x?.url || "",
                }));
                return jsonResponse(200, {
                  ok: true,
                  detectedFormat: isCustom ? "custom_json" : "public_api_json",
                  itemCount: arr.length,
                  latencyMs: Date.now() - t0,
                  samples,
                  suggestedProvider: entry,
                });
              }
            }

            return jsonResponse(422, {
              ok: false,
              error: "Format belum dikenali. Gunakan JSON array/{items}/{metas} atau playlist #EXTM3U.",
            });
          } catch (err) {
            return jsonResponse(502, { ok: false, error: `Gagal membaca URL: ${err.message || err}` });
          }
        }

        if (request.method === "POST" && pathname === "/api/providers/bulk-import") {
          const body = await readBodyJson(request);
          let rawList = [];
          if (Array.isArray(body)) rawList = body;
          else if (Array.isArray(body.providers)) rawList = body.providers;
          else if (typeof body.manifestUrl === "string") {
            const target = normalizeGitHubRaw(body.manifestUrl);
            if (!isAllowedUrl(target, env)) {
              return jsonResponse(400, { error: "manifestUrl wajib HTTPS dan non-archive.org." });
            }
            const r = await fetch(target, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
            if (!r.ok) return jsonResponse(502, { error: `Gagal memuat manifestUrl (HTTP ${r.status}).` });
            rawList = await r.json();
          } else {
            return jsonResponse(400, { error: "Kirim { providers: [...] } atau { manifestUrl: 'https://...' }." });
          }
          if (!Array.isArray(rawList) || rawList.length === 0) {
            return jsonResponse(400, { error: "Daftar provider kosong." });
          }

          const manifest = await loadManifest(env);
          const added = [];
          const rejected = [];
          for (const raw of rawList) {
            const norm = await normalizeProviderInput(raw, body.type || "film", env);
            if (norm.error) {
              rejected.push({ raw, reason: norm.error });
              continue;
            }
            const idx = manifest.findIndex((p) => p.value === norm.entry.value);
            if (idx >= 0) manifest[idx] = norm.entry;
            else manifest.push(norm.entry);
            added.push(norm.entry.value);
          }
          const saved = await saveManifest(env, manifest);
          return jsonResponse(200, { ok: true, addedCount: added.length, added, rejected, summary: summarize(saved) });
        }

        const probeMatch = pathname.match(/^\/api\/providers\/([^/]+)\/probe$/);
        if (request.method === "POST" && probeMatch) {
          const val = decodeURIComponent(probeMatch[1]);
          const target = (await loadManifest(env)).find((p) => p.value === val);
          if (!target) return jsonResponse(404, { error: `Provider '${val}' tidak ditemukan.` });
          const result = await probeProvider(target, env);
          return jsonResponse(result.ok ? 200 : 502, result);
        }

        if (request.method === "POST" && pathname === "/api/providers") {
          const body = await readBodyJson(request);
          const norm = await normalizeProviderInput(body, body.type || "film", env);
          if (norm.error) return jsonResponse(400, { error: norm.error });

          const shouldVerify = url.searchParams.get("verify") === "1" || body.verify === true;
          let probe = null;
          if (shouldVerify) {
            probe = await probeProvider(norm.entry, env);
            if (!probe.ok) return jsonResponse(422, { error: "Verifikasi provider gagal.", probe });
          }

          const manifest = await loadManifest(env);
          const idx = manifest.findIndex((p) => p.value === norm.entry.value);
          const action = idx >= 0 ? "updated" : "created";
          if (idx >= 0) manifest[idx] = norm.entry;
          else manifest.push(norm.entry);
          const saved = await saveManifest(env, manifest);
          return jsonResponse(idx >= 0 ? 200 : 201, {
            ok: true,
            action,
            provider: norm.entry,
            probe,
            summary: summarize(saved),
          });
        }

        const itemMatch = pathname.match(/^\/api\/providers\/([^/]+)$/);
        if (request.method === "PUT" && itemMatch) {
          const val = decodeURIComponent(itemMatch[1]);
          const body = await readBodyJson(request);
          if (hasArchiveOrg(body)) {
            return jsonResponse(400, { error: "Sumber archive.org diblokir sesuai kebijakan HimeEve." });
          }
          const manifest = await loadManifest(env);
          const idx = manifest.findIndex((p) => p.value === val);
          if (idx < 0) return jsonResponse(404, { error: `Provider '${val}' tidak ditemukan.` });

          const merged = { ...manifest[idx], ...body, value: val };
          const norm = await normalizeProviderInput(merged, merged.type || "film", env);
          if (norm.error) return jsonResponse(400, { error: norm.error });
          manifest[idx] = norm.entry;
          const saved = await saveManifest(env, manifest);
          return jsonResponse(200, { ok: true, provider: norm.entry, summary: summarize(saved) });
        }

        if (request.method === "DELETE" && itemMatch) {
          const val = decodeURIComponent(itemMatch[1]);
          const manifest = await loadManifest(env);
          const next = manifest.filter((p) => p.value !== val);
          if (next.length === manifest.length) {
            return jsonResponse(404, { error: `Provider '${val}' tidak ditemukan.` });
          }
          if (env?.PROVIDERS_KV) {
            try { await env.PROVIDERS_KV.delete(`${SCRAPED_PREFIX}${val}`); } catch {}
          }
          const saved = await saveManifest(env, next);
          return jsonResponse(200, { ok: true, removed: val, summary: summarize(saved) });
        }
      }

      return jsonResponse(404, { error: `Endpoint tidak ditemukan: ${request.method} ${pathname}` });
    } catch (err) {
      return jsonResponse(err.status || 500, { error: err.message || "Internal server error" });
    }
  },
};
