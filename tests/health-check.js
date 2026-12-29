const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const ROOT = path.join(__dirname, "..");
const MANIFEST_PATH = path.join(ROOT, "manifest.json");
const CURATED_PATH = path.join(ROOT, "curated-catalog.json");
const REPORT_PATH = path.join(ROOT, "health-report.json");
const UA = "HimeEveHealthCheck/3.0 (https://github.com/flowzyren-wq/himeeve-providers)";
const TIMEOUT_MS = 14000;
const CONCURRENCY = Number(process.env.HEALTH_CONCURRENCY || 5);

async function fetchJson(url) {
  const t0 = Date.now();
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, ms: Date.now() - t0, json };
}

function execFileAsync(bin, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject({ err, stderr: String(stderr || err.message || "") });
      resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

async function verifyVideoDecode(url, referer = "") {
  if (/archive\.org/i.test(url)) return { ok: false, error: "FORBIDDEN: archive.org URL detected" };
  const extraHdr = referer ? ["-headers", `Referer: ${referer}\r\n`] : [];
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error", "-user_agent", UA, ...extraHdr, "-select_streams", "v:0",
      "-show_entries", "stream=codec_name,width,height", "-show_entries", "format=duration",
      "-of", "json", "-rw_timeout", "18000000", url,
    ], 28000);
    const meta = JSON.parse(stdout);
    const stream = meta.streams && meta.streams[0];
    const duration = Math.round(Number((meta.format && meta.format.duration) || 0));
    if (!stream || !stream.codec_name) return { ok: false, error: "No video stream" };
    await execFileAsync("ffmpeg", [
      "-v", "error", "-user_agent", UA, ...extraHdr, "-rw_timeout", "18000000",
      "-i", url, "-frames:v", "1", "-f", "null", "-",
    ], 28000);
    return { ok: true, codec: stream.codec_name, resolution: `${stream.width || 0}x${stream.height || 0}`, durationSec: duration, error: null };
  } catch (e) {
    return { ok: false, error: (e.stderr || String(e)).split("\n")[0].slice(0, 140) };
  }
}

function findMp4InObject(node, out = []) {
  if (out.length >= 3 || !node) return out;
  if (Array.isArray(node)) { for (const v of node) findMp4InObject(v, out); }
  else if (typeof node === "object") {
    if (typeof node.url === "string" && node.url.startsWith("https://") && node.url.toLowerCase().endsWith(".mp4")) out.push(node.url);
    for (const k of Object.keys(node)) findMp4InObject(node[k], out);
  }
  return out;
}

let iptvCache = null;
async function getIptvData() {
  if (iptvCache) return iptvCache;
  const [ch, st] = await Promise.all([
    fetchJson("https://iptv-org.github.io/api/channels.json"),
    fetchJson("https://iptv-org.github.io/api/streams.json"),
  ]);
  iptvCache = { channels: ch.json || [], streams: st.json || [] };
  return iptvCache;
}

async function fetchText(url, referer = "") {
  const headers = { "User-Agent": UA, Accept: "text/html,application/json,*/*" };
  if (referer) headers.Referer = referer;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "follow" });
  return { ok: res.ok, status: res.status, finalUrl: res.url, text: await res.text() };
}

async function resolveSample(entry) {
  if (entry.sourceType === "curated_catalog") {
    const cat = JSON.parse(fs.readFileSync(CURATED_PATH, "utf8"));
    const items = (cat.items || []).filter((i) => i.category === entry.type);
    if (!items.length) return { metaOk: false, totalCount: 0, ms: 0, error: "Empty curated category" };
    return { metaOk: true, totalCount: items.length, ms: 1, sampleTitle: items[0].title, videoUrl: items[0].streamUrl };
  }

  if (entry.sourceType === "loc_screening_room") {
    const res = await fetchJson(entry.baseUrl);
    const results = res.json?.results || [];
    for (const r of results.slice(0, 6)) {
      if (!r.url || !r.url.includes("/item/")) continue;
      const itemJsonUrl = r.url.includes("?") ? `${r.url}&fo=json` : `${r.url.replace(/\/$/, "")}/?fo=json`;
      const det = await fetchJson(itemJsonUrl);
      const mp4s = findMp4InObject(det.json || {});
      for (const u of mp4s) {
        const probe = await verifyVideoDecode(u);
        if (probe.ok) return { metaOk: true, totalCount: res.json.pagination?.of || results.length, ms: res.ms, sampleTitle: r.title, videoUrl: u, preVerified: probe };
      }
    }
    return { metaOk: false, totalCount: 0, ms: res.ms, error: "No playable MP4 decoded in LOC sample" };
  }

  if (entry.sourceType === "wikimedia_commons") {
    const res = await fetchJson(entry.baseUrl);
    const videos = Object.values(res.json?.query?.pages || {}).filter((p) => p.imageinfo?.[0]?.mime?.startsWith("video/"));
    if (!videos.length) return { metaOk: false, totalCount: 0, ms: res.ms, error: "Empty Wikimedia videos" };
    return { metaOk: true, totalCount: videos.length, ms: res.ms, sampleTitle: videos[0].title, videoUrl: String(videos[0].imageinfo[0].url).split("?")[0] };
  }

  if (entry.sourceType === "peertube_channel") {
    const res = await fetchJson(`${entry.origin}/api/v1/video-channels/${encodeURIComponent(entry.channel)}/videos?count=12&sort=-views`);
    const list = res.json?.data || [];
    if (!list.length) return { metaOk: false, totalCount: 0, ms: res.ms, error: "Empty channel" };
    const cand = list.find((v) => Number(v.duration || 0) >= 60) || list[0];
    const det = await fetchJson(`${entry.origin}/api/v1/videos/${encodeURIComponent(cand.uuid)}`);
    const videoUrl = det.json?.streamingPlaylists?.[0]?.playlistUrl || det.json?.files?.[0]?.fileDownloadUrl || det.json?.files?.[0]?.fileUrl || "";
    return { metaOk: true, totalCount: res.json.total || list.length, ms: res.ms, sampleTitle: cand.name, videoUrl };
  }

  if (entry.sourceType === "iptv_org") {
    const t0 = Date.now();
    const { channels, streams } = await getIptvData();
    const wantCat = entry.type === "anime" ? "animation" : "movies";
    const wantCountry = (entry.origin || "").toUpperCase();
    const chMap = new Map(channels.filter((c) => wantCountry ? c.country === wantCountry : (c.categories || []).includes(wantCat)).map((c) => [c.id, c]));
    const matching = streams.filter((s) => chMap.has(s.channel) && String(s.url || "").startsWith("https://") && s.url.includes(".m3u8"));
    if (!matching.length) return { metaOk: false, totalCount: 0, ms: Date.now() - t0, error: "No matching HLS streams" };
    for (const s of matching.slice(0, 6)) {
      const probe = await verifyVideoDecode(s.url);
      if (probe.ok) {
        return { metaOk: true, totalCount: matching.length, ms: Date.now() - t0, sampleTitle: chMap.get(s.channel).name, videoUrl: s.url, preVerified: probe };
      }
    }
    return { metaOk: true, totalCount: matching.length, ms: Date.now() - t0, error: "No sample live stream decoded" };
  }

  if (entry.sourceType === "samehadaku") {
    const listRes = await fetchJson("https://www.sankavollerei.web.id/anime/samehadaku/popular?page=1");
    const items = listRes.json?.data?.animeList || [];
    for (const it of items.slice(0, 8)) {
      const det = await fetchJson(`https://www.sankavollerei.web.id/anime/samehadaku/anime/${it.animeId}`);
      const epId = det.json?.data?.episodeList?.[0]?.episodeId;
      if (!epId) continue;
      const ep = await fetchJson(`https://www.sankavollerei.web.id/anime/samehadaku/episode/${epId}`);
      const srvs = ep.json?.data?.server?.qualities || [];
      for (const q of srvs) {
        for (const s of q.serverList || []) {
          if (/wibufile|pixeldrain|blogspot/i.test(s.title || "") && s.serverId) {
            const sr = await fetchJson(`https://www.sankavollerei.web.id/anime/samehadaku/server/${s.serverId}`);
            let u = sr.json?.data?.url;
            if (u && u.includes("blogger.com/video.g")) {
              const bh = await fetchText(u, "https://www.blogger.com/");
              const decoded = bh.text.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\\u0026/g, "&").replace(/\\u003d/g, "=").replace(/\\\//g, "/");
              u = (decoded.match(/https:\/\/[^"'\s\\]*googlevideo\.com\/videoplayback[^"'\s\\]*/) || [])[0];
            }
            if (u && u.startsWith("https://")) {
              const probe = await verifyVideoDecode(u);
              if (probe.ok) return { metaOk: true, totalCount: items.length, ms: listRes.ms, sampleTitle: it.title, videoUrl: u, preVerified: probe };
            }
          }
        }
      }
      for (const f of ep.json?.data?.downloadUrl?.formats || []) {
        for (const q of f.qualities || []) {
          for (const u of q.urls || []) {
            if (/pixeldrain|nakama/i.test(u.title || "") || /pixeldrain\.com/i.test(u.url || "")) {
              const r = await fetchText(u.url);
              const m = r.finalUrl.match(/pixeldrain\.com\/(?:u|api\/file)\/([a-zA-Z0-9]+)/i);
              if (m) {
                const cand = `https://pixeldrain.com/api/file/${m[1]}`;
                const probe = await verifyVideoDecode(cand);
                if (probe.ok) return { metaOk: true, totalCount: items.length, ms: listRes.ms, sampleTitle: it.title, videoUrl: cand, preVerified: probe };
              }
            }
          }
        }
      }
    }
    return { metaOk: false, totalCount: items.length, ms: listRes.ms, error: "No decoded Samehadaku sample found" };
  }

  if (entry.sourceType === "aniraku") {
    try {
      const gg = await fetchText("https://www.animegg.org/search/?q=shingeki", "https://www.animegg.org/");
      const ser = (gg.text.match(/href="(\/series\/[^"]+)"/i) || [])[1];
      if (ser) {
        const sh = await fetchText(`https://www.animegg.org${ser}`, "https://www.animegg.org/");
        const epPath = (sh.text.match(/href="(\/[a-z0-9-]+-episode-\d+[^"#]*)"/i) || [])[1];
        if (epPath) {
          const eh = await fetchText(`https://www.animegg.org${epPath}`, `https://www.animegg.org${ser}`);
          const emb = (eh.text.match(/\/embed\/(\d+)/) || [])[1];
          if (emb) {
            const bh = await fetchText(`https://www.animegg.org/embed/${emb}`, `https://www.animegg.org${epPath}`);
            const play = (bh.text.match(/\/play\/\d+\/video\.mp4[^"'\s<>]*/) || [])[0];
            if (play) {
              const probe = await verifyVideoDecode(`https://www.animegg.org${play}`, "https://www.animegg.org/");
              if (probe.ok) return { metaOk: true, totalCount: 1, ms: 500, sampleTitle: "AnimeGG Sample", videoUrl: `https://www.animegg.org${play}`, referer: "https://www.animegg.org/", preVerified: probe };
            }
          }
        }
      }
    } catch {}
    // Fallback: Otakudesu Sub Indo -> Desustream redirect -> Pixeldrain MP4
    const ongoing = await fetchJson("https://www.sankavollerei.web.id/anime/ongoing-anime?page=1");
    const items = ongoing.json?.data?.animeList || [];
    for (const a of items.slice(0, 8)) {
      const det = await fetchJson(`https://www.sankavollerei.web.id/anime/anime/${a.animeId}`);
      const epId = det.json?.data?.episodeList?.[0]?.episodeId;
      if (!epId) continue;
      const ep = await fetchJson(`https://www.sankavollerei.web.id/anime/episode/${epId}`);
      for (const q of ep.json?.data?.downloadUrl?.qualities || []) {
        for (const u of q.urls || []) {
          if (/pdrain|pixeldrain/i.test(u.title || "") || /pixeldrain/i.test(u.url || "")) {
            const r = await fetchText(u.url);
            const m = r.finalUrl.match(/pixeldrain\.com\/(?:u|api\/file)\/([a-zA-Z0-9]+)/i);
            if (m) {
              const cand = `https://pixeldrain.com/api/file/${m[1]}`;
              const probe = await verifyVideoDecode(cand);
              if (probe.ok) return { metaOk: true, totalCount: items.length, ms: ongoing.ms, sampleTitle: a.title, videoUrl: cand, preVerified: probe };
            }
          }
        }
      }
    }
    return { metaOk: false, totalCount: items.length, ms: 500, error: "Aniraku Otakudesu/AnimeGG sample failed" };
  }

  if (entry.sourceType === "anoboy" || entry.sourceType === "anoboy_api") {
    const res = await fetchJson("https://www.sankavollerei.web.id/anime/anoboy/home");
    const items = res.json?.anime_list || [];
    for (const it of items.slice(0, 8)) {
      const ep = await fetchJson(`https://www.sankavollerei.web.id/anime/anoboy/episode/${it.slug}`);
      const dls = [...(ep.json?.downloads || []), ...(ep.json?.data?.downloads || [])];
      for (const d of dls) {
        const inner = Array.isArray(d?.links) ? d.links : [d];
        for (const l of inner) {
          const u = String(l?.url || "");
          const m = u.match(/pixeldrain\.com\/(?:u|api\/file)\/([a-zA-Z0-9]+)/i);
          if (m) {
            const cand = `https://pixeldrain.com/api/file/${m[1]}`;
            const probe = await verifyVideoDecode(cand);
            if (probe.ok) return { metaOk: true, totalCount: items.length, ms: res.ms, sampleTitle: it.title, videoUrl: cand, preVerified: probe };
          }
        }
      }
      for (const s of [...(ep.json?.streams || []), ...(ep.json?.data?.streams || [])]) {
        const u = String(s.url || "");
        if (u.includes("blogger.com/video.g")) {
          const bh = await fetchText(u, "https://www.blogger.com/");
          const decoded = bh.text.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\\u0026/g, "&").replace(/\\u003d/g, "=").replace(/\\\//g, "/");
          const gvs = decoded.match(/https:\/\/[^"'\s\\]*googlevideo\.com\/videoplayback[^"'\s\\]*/g) || [];
          for (const gv of gvs) {
            const probe = await verifyVideoDecode(gv);
            if (probe.ok) return { metaOk: true, totalCount: items.length, ms: res.ms, sampleTitle: it.title, videoUrl: gv, preVerified: probe };
          }
        }
      }
    }
    return { metaOk: false, totalCount: items.length, ms: res.ms, error: "No direct Anoboy stream sample" };
  }

  if (entry.sourceType === "donghua") {
    const res = await fetchJson("https://www.sankavollerei.web.id/anime/donghua/home");
    const items = res.json?.latest_release || [];
    for (const it of items.slice(0, 6)) {
      const ep = await fetchJson(`https://www.sankavollerei.web.id/anime/donghua/episode/${it.slug}`);
      const okUrl = ep.json?.streaming?.main_url?.url || (ep.json?.streaming?.servers || []).find((s) => String(s.url || "").includes("ok.ru"))?.url;
      if (!okUrl) continue;
      const html = (await fetchText(okUrl, "https://anichin.moe/")).text.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\\\//g, "/").replace(/\\u0026/g, "&");
      const hls = (html.match(/"hlsManifestUrl"\s*:\s*"(https:\/\/[^"]+vkuser\.net[^"]+)"/) || [])[1];
      if (hls) return { metaOk: true, totalCount: items.length, ms: res.ms, sampleTitle: it.title, videoUrl: hls, referer: "https://ok.ru/" };
    }
    return { metaOk: false, totalCount: items.length, ms: res.ms, error: "No Donghua ok.ru sample" };
  }

  if (entry.sourceType === "nimegami_winbu") {
    const res = await fetchJson("https://www.sankavollerei.web.id/anime/nimegami/home");
    const items = res.json?.anime_list || [];
    for (const it of items.slice(0, 8)) {
      const det = await fetchJson(`https://www.sankavollerei.web.id/anime/nimegami/detail/${it.slug}`);
      const sbe = det.json?.streams_by_episode || {};
      for (const epArr of Object.values(sbe)) {
        for (const s of epArr) {
          if (/berkasdrive/i.test(s.name || "") && s.url) {
            const pg = await fetchText(s.url, "https://nimegami.id/");
            const mp4 = (pg.text.match(/https?:\/\/direct-stor\.berkasdrive\.com[^\s"'<>\\]+\.mp4[^\s"'<>\\]*/i) || [])[0];
            if (mp4) return { metaOk: true, totalCount: items.length, ms: res.ms, sampleTitle: it.slug, videoUrl: mp4, referer: "https://nimegami.id/" };
          }
        }
      }
    }
    return { metaOk: false, totalCount: items.length, ms: res.ms, error: "No Nimegami Berkasdrive sample" };
  }

  if (entry.sourceType === "pluto_vod") {
    const bootUrl = `https://boot.pluto.tv/v4/start?appName=web&appVersion=8.0.0&deviceVersion=124.0&deviceModel=web&deviceMake=chrome&deviceType=web&clientID=00000000-0000-4000-8000-000000000001&clientModelNumber=1.0.0`;
    const br = await fetchJson(bootUrl);
    const tok = br.json?.sessionToken;
    const vodEp = br.json?.servers?.vod;
    const stitcher = br.json?.servers?.stitcher;
    const cr = await fetch(
      `${vodEp}/v4/vod/categories/${entry.channel}/items?offset=10&page=1`,
      { headers: { "User-Agent": UA, Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(TIMEOUT_MS) }
    );
    const cj = await cr.json();
    for (const it of cj?.items || []) {
      if (it?.stitched?.path) {
        return { metaOk: true, totalCount: cj.items.length, ms: br.ms, sampleTitle: it.name, videoUrl: `${stitcher}/v2${it.stitched.path}?jwt=${tok}&masterJWTPassthrough=true` };
      }
      if (it?.type === "series") {
        const sr = await fetch(`${vodEp}/v4/vod/series/${it._id}/seasons?offset=10&page=1`, { headers: { "User-Agent": UA, Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
        const sj = await sr.json();
        const epPath = sj?.seasons?.[0]?.episodes?.[0]?.stitched?.path;
        if (epPath) {
          return { metaOk: true, totalCount: cj.items.length, ms: br.ms, sampleTitle: it.name, videoUrl: `${stitcher}/v2${epPath}?jwt=${tok}&masterJWTPassthrough=true` };
        }
      }
    }
    return { metaOk: false, totalCount: 0, ms: br.ms, error: "No Pluto VOD stream found" };
  }

  if (entry.sourceType === "donghub_kompi") {
    const page = await fetchText("https://donghive.vip/");
    const eps = [...new Set([...page.text.matchAll(/href="(https:\/\/donghive\.vip\/[^"]*episode[^"]*)"/gi)].map((m) => m[1]))].slice(0, 6);
    for (const epUrl of eps) {
      const eh = await fetchText(epUrl, "https://donghive.vip/");
      const dmId = (eh.text.match(/dailymotion\.com\/(?:embed\/video\/|player\/[^"'\s]+\?video=)([a-z0-9]+)/i) || [])[1];
      if (dmId) {
        const m = await fetchJson(`https://www.dailymotion.com/player/metadata/video/${dmId}`);
        const m3u = m.json?.qualities?.auto?.[0]?.url;
        if (m3u && !m.json?.protected_delivery) {
          const probe = await verifyVideoDecode(m3u);
          if (probe.ok) return { metaOk: true, totalCount: eps.length, ms: 400, sampleTitle: epUrl.split("/").filter(Boolean).pop(), videoUrl: m3u, preVerified: probe };
        }
      }
      const okId = (eh.text.match(/ok\.ru\/videoembed\/(\d+)/i) || [])[1];
      if (okId) {
        const html = (await fetchText(`https://ok.ru/videoembed/${okId}`, "https://donghive.vip/")).text.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\\\//g, "/").replace(/\\u0026/g, "&");
        const hls = (html.match(/"hlsManifestUrl"\s*:\s*"(https:\/\/[^"]+vkuser\.net[^"]+)"/) || [])[1];
        if (hls) {
          const probe = await verifyVideoDecode(hls, "https://ok.ru/");
          if (probe.ok) return { metaOk: true, totalCount: eps.length, ms: 400, sampleTitle: epUrl.split("/").filter(Boolean).pop(), videoUrl: hls, referer: "https://ok.ru/", preVerified: probe };
        }
      }
    }
    return { metaOk: false, totalCount: eps.length, ms: 400, error: "No Donghub direct sample" };
  }

  if (entry.sourceType === "dailymotion") {
    const minMin = entry.type === "film" ? 40 : 12;
    const res = await fetchJson(`https://api.dailymotion.com/videos?search=${encodeURIComponent(entry.query || "kamen rider episode")}&longer_than=${minMin}&flags=no_live&fields=id,title&limit=8`);
    for (const v of res.json?.list || []) {
      if (/unboxing|toy review|reaction|trailer|teaser|roblox|minecraft|gameplay|relaxing vibe/i.test(v.title || "")) continue;
      const m = await fetchJson(`https://www.dailymotion.com/player/metadata/video/${v.id}`);
      const m3u = m.json?.qualities?.auto?.[0]?.url;
      if (m3u && !m.json?.protected_delivery) {
        const probe = await verifyVideoDecode(m3u);
        if (probe.ok) return { metaOk: true, totalCount: res.json.total || 5, ms: res.ms, sampleTitle: v.title, videoUrl: m3u, preVerified: probe };
      }
    }
    return { metaOk: false, totalCount: 0, ms: res.ms, error: "No Dailymotion m3u8 sample" };
  }

  if (entry.sourceType === "peertube_federated") {
    const minDur = entry.type === "film" ? 1800 : 600;
    const res = await fetchJson(`https://sepiasearch.org/api/v1/search/videos?search=${encodeURIComponent(entry.query || "full movie")}&durationMin=${minDur}&count=8`);
    for (const v of res.json?.data || []) {
      const host = v?.account?.host || (v?.url ? new URL(v.url).host : "");
      if (!host || !v?.uuid) continue;
      const vr = await fetchJson(`https://${host}/api/v1/videos/${v.uuid}`);
      const u = vr.json?.streamingPlaylists?.[0]?.playlistUrl || vr.json?.files?.[0]?.fileUrl;
      if (u) return { metaOk: true, totalCount: res.json.total || 8, ms: res.ms, sampleTitle: v.name, videoUrl: u };
    }
    return { metaOk: false, totalCount: 0, ms: res.ms, error: "No PeerTube origin stream" };
  }

  return { metaOk: false, totalCount: 0, ms: 0, error: `Unsupported sourceType: ${entry.sourceType}` };
}

async function testOne(entry) {
  if (/archive\.org/i.test(entry.baseUrl || "") || entry.sourceType === "archive_org") {
    return { value: entry.value, category: entry.type, sourceType: entry.sourceType, sourceHost: entry.baseUrl, status: "FORBIDDEN_ARCHIVE_ORG", decodeVerified: false, error: "Archive.org is strictly excluded" };
  }
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const sample = await resolveSample(entry);
      if (!sample.videoUrl) {
        if (attempt === 1) continue;
        return { value: entry.value, category: entry.type, sourceType: entry.sourceType, sourceHost: new URL(entry.baseUrl).hostname, status: "FAILED_OR_DEAD", decodeVerified: false, totalCount: sample.totalCount || 0, latencyMs: sample.ms || 0, error: sample.error || "No video URL" };
      }
      const probe = sample.preVerified || await verifyVideoDecode(sample.videoUrl, sample.referer || "");
      if (probe.ok) {
        return { value: entry.value, category: entry.type, sourceType: entry.sourceType, sourceHost: new URL(entry.baseUrl).hostname, status: "ACTIVE_PLAYBACK_VERIFIED", decodeVerified: true, codec: probe.codec, resolution: probe.resolution, durationSec: probe.durationSec, totalCount: sample.totalCount || 0, sampleTitle: sample.sampleTitle || "", latencyMs: sample.ms || 0, error: null };
      }
      if (attempt === 2) {
        return { value: entry.value, category: entry.type, sourceType: entry.sourceType, sourceHost: new URL(entry.baseUrl).hostname, status: "FAILED_OR_DEAD", decodeVerified: false, totalCount: sample.totalCount || 0, sampleTitle: sample.sampleTitle || "", latencyMs: sample.ms || 0, error: probe.error };
      }
    } catch (e) {
      if (attempt === 2) return { value: entry.value, category: entry.type, sourceType: entry.sourceType, sourceHost: entry.baseUrl, status: "FAILED_OR_DEAD", decodeVerified: false, totalCount: 0, latencyMs: 0, error: e.message };
    }
  }
}

(async () => {
  await execFileAsync("ffprobe", ["-version"], 5000);
  await execFileAsync("ffmpeg", ["-version"], 5000);

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const archiveViolations = manifest.filter((e) => JSON.stringify(e).toLowerCase().includes("archive.org"));
  if (archiveViolations.length > 0) {
    console.error("ERROR: archive.org found in manifest.json:", archiveViolations.map((x) => x.value));
    process.exit(3);
  }
  const active = manifest.filter((e) => !e.disabled && e.role === "playable_stream");
  console.log(`Testing ${active.length} ZERO-ARCHIVE.ORG active providers, concurrency=${CONCURRENCY}...`);

  const results = [];
  let idx = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, active.length) }, async () => {
    while (idx < active.length) {
      const r = await testOne(active[idx++]);
      results.push(r);
      console.log(`[${results.length}/${active.length}] ${r.status} | ${r.sourceType} | ${r.value} | ${r.codec || "-"} ${r.resolution || ""} ${r.error || ""}`);
    }
  }));

  const passed = results.filter((r) => r.decodeVerified);
  const failed = results.filter((r) => !r.decodeVerified);
  const report = {
    version: "3.3.0",
    archiveOrgExcluded: true,
    checkedAt: new Date().toISOString(),
    verificationMethod: "ffprobe metadata + ffmpeg 1-frame decode",
    totals: {
      activePlayable: active.length,
      decodeVerified: passed.length,
      failed: failed.length,
      distinctVideoHosts: [...new Set(passed.map((r) => r.sourceHost))],
      distinctSourceTypes: [...new Set(passed.map((r) => r.sourceType))],
      byCategory: {
        anime: passed.filter((r) => r.category === "anime").length,
        film: passed.filter((r) => r.category === "film").length,
        tokusatsu: passed.filter((r) => r.category === "tokusatsu").length,
      },
    },
    providers: results.sort((a, b) => a.category.localeCompare(b.category) || a.value.localeCompare(b.value)),
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log("\n=== SUMMARY ===");
  console.log(JSON.stringify(report.totals, null, 2));
  if (failed.length > 0) process.exitCode = 1;
})();
