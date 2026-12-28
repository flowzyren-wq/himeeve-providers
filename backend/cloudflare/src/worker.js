/**
 * HimeEve Centralized Provider Backend — Cloudflare Worker (Zero-Dependency ES Module)
 *
 * Manage ALL providers from one web dashboard (/admin) or JSON API (for your AI agent)
 * backed by Cloudflare KV (`PROVIDERS_KV`). Every HimeEve APK automatically syncs
 * GET /manifest.json every ~5 minutes without rebuilding or updating the APK.
 *
 * Public Endpoints:
 *   GET  / or /admin                   -> Pure Light web admin dashboard
 *   GET  /health                       -> Service status & provider summary
 *   GET  /manifest.json                -> Live active manifest (no-store, sorted by priority)
 *   GET  /health-report.json           -> Automated ffprobe health report snapshot
 *   GET  /curated-catalog.json         -> Bundled curated VOD catalog
 *   GET  /verified-live-channels.json  -> Verified HLS live TV list
 *   GET  /template-catalog.json        -> Ready-to-copy standard JSON catalog template
 *   GET  /api/providers                -> All providers + summary counts
 *   GET  /api/catalog?category=...     -> Unified aggregator with fault isolation
 *
 * Admin Endpoints (Authorization: Bearer <ADMIN_TOKEN> required):
 *   POST   /api/providers              -> Add/update one provider (?verify=1 optional)
 *   POST   /api/providers/preview      -> Auto-detect custom_json, public_api_json, #EXTM3U
 *   POST   /api/providers/bulk-import  -> Import array or remote manifest.json URL
 *   PUT    /api/providers/:value       -> Update/toggle/re-prioritize one provider
 *   DELETE /api/providers/:value       -> Remove one provider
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
const UA = "HimeEveProviderBackend-CF/1.0 (https://github.com/flowzyren-wq/himeeve-providers)";
const ALLOWED_TYPES = new Set(["anime", "film", "tokusatsu", "global"]);
const GH_BLOB_RE = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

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

function isAuthorized(request, env) {
  const token = String(env?.ADMIN_TOKEN || "").trim();
  if (!token) return false;
  const auth = String(request.headers.get("Authorization") || "");
  if (!auth.startsWith("Bearer ")) return false;
  return timingSafeEqualStr(auth.slice(7).trim(), token);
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

async function fetchProviderItems(provider, limit = 12, env) {
  const timeoutMs = Number(env?.REQUEST_TIMEOUT_MS || 10000);

  if (provider.sourceType === "curated_catalog") {
    return (curatedCatalog.items || [])
      .filter((i) => !provider.type || provider.type === "global" || i.category === provider.type)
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
    if (!isAllowedUrl(provider.baseUrl, env)) throw new Error("Invalid custom_json URL");
    const res = await fetch(provider.baseUrl, {
      headers: { "User-Agent": UA, Accept: "application/json, text/plain" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`JSON HTTP ${res.status}`);
    const text = await res.text();
    if (text.trimStart().startsWith("#EXTM3U")) {
      return (await parseM3uItems(text, provider, env)).slice(0, limit);
    }
    const json = JSON.parse(text);
    const rawItems = Array.isArray(json)
      ? json
      : json.items || json.metas || json.data || json.results || [];
    const filtered = rawItems
      .filter((x) => x && (x.title || x.name) && (x.streamUrl || x.url) && isAllowedUrl(x.streamUrl || x.url, env))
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

  if (provider.sourceType === "nasa_video") {
    const res = await fetch(provider.baseUrl, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(timeoutMs),
    });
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
    const res = await fetch(provider.baseUrl, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`LOC HTTP ${res.status}`);
    const json = await res.json();
    const out = [];
    for (const r of (json?.results || []).slice(0, limit)) {
      out.push({
        id: `loc:${await shortHash(r.url || r.title)}`,
        title: r.title || "LOC Film",
        category: provider.type,
        image: (r.image_url || [])[0] || "",
        streamType: "mp4",
        provider: provider.value,
        providerName: provider.display_name,
      });
    }
    return out;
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
      return {
        ok: res.ok,
        value: provider.value,
        status: res.ok ? "ACTIVE" : `HTTP_${res.status}`,
        latencyMs: Date.now() - t0,
      };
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
    return {
      ok: false,
      value: provider.value,
      status: "FAILED",
      error: err.message || String(err),
      latencyMs: Date.now() - t0,
    };
  }
}

async function readBodyJson(request) {
  const raw = await request.text();
  if (raw.length > 2 * 1024 * 1024) throw new Error("Payload melebihi batas 2MB.");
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
    const pathname = url.pathname;
    const timeoutMs = Number(env?.REQUEST_TIMEOUT_MS || 10000);

    try {
      if (request.method === "GET" && (pathname === "/" || pathname === "/admin")) {
        return new Response(adminHtml, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        });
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
          version: "1.1.0",
          kvBound: Boolean(env?.PROVIDERS_KV),
          authConfigured: Boolean(String(env?.ADMIN_TOKEN || "").trim()),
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
              const list = await fetchProviderItems(p, limitPerProvider, env);
              return query
                ? list.filter(
                    (it) =>
                      String(it.title || "").toLowerCase().includes(query) ||
                      String(it.description || "").toLowerCase().includes(query)
                  )
                : list;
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

      // --- Admin endpoints (always require Bearer ADMIN_TOKEN on Cloudflare) ---
      if (["POST", "PUT", "DELETE"].includes(request.method) && pathname.startsWith("/api/providers")) {
        if (!isAuthorized(request, env)) {
          return jsonResponse(401, {
            error: String(env?.ADMIN_TOKEN || "").trim()
              ? "Unauthorized: sertakan header Authorization: Bearer <ADMIN_TOKEN>."
              : "ADMIN_TOKEN secret belum diset di Cloudflare Worker.",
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
            const r = await fetch(target, {
              headers: { "User-Agent": UA },
              signal: AbortSignal.timeout(timeoutMs),
            });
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
