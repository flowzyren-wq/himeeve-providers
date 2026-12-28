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

async function verifyVideoDecode(url) {
  if (/archive\.org/i.test(url)) return { ok: false, error: "FORBIDDEN: archive.org URL detected" };
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error", "-user_agent", UA, "-select_streams", "v:0",
      "-show_entries", "stream=codec_name,width,height", "-show_entries", "format=duration",
      "-of", "json", "-rw_timeout", "18000000", url,
    ], 28000);
    const meta = JSON.parse(stdout);
    const stream = meta.streams && meta.streams[0];
    const duration = Math.round(Number((meta.format && meta.format.duration) || 0));
    if (!stream || !stream.codec_name) return { ok: false, error: "No video stream" };
    await execFileAsync("ffmpeg", [
      "-v", "error", "-user_agent", UA, "-rw_timeout", "18000000",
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
    for (const r of results.slice(0, 4)) {
      if (!r.url || !r.url.includes("/item/")) continue;
      const itemJsonUrl = r.url.includes("?") ? `${r.url}&fo=json` : `${r.url.replace(/\/$/, "")}/?fo=json`;
      const det = await fetchJson(itemJsonUrl);
      const mp4s = findMp4InObject(det.json || {});
      if (mp4s.length) return { metaOk: true, totalCount: res.json.pagination?.of || results.length, ms: res.ms, sampleTitle: r.title, videoUrl: mp4s[0] };
    }
    return { metaOk: false, totalCount: 0, ms: res.ms, error: "No MP4 found in LOC sample" };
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

  if (entry.sourceType === "nasa_video") {
    const res = await fetchJson(entry.baseUrl);
    const items = res.json?.collection?.items || [];
    if (!items.length) return { metaOk: false, totalCount: 0, ms: res.ms, error: "Empty NASA items" };
    const assetRes = await fetchJson(items[0].href);
    const arr = Array.isArray(assetRes.json) ? assetRes.json : [];
    const mp4 = (arr.find((u) => /~medium\.mp4$/i.test(u)) || arr.find((u) => /\.mp4$/i.test(u)) || "").replace(/^http:/i, "https:");
    return { metaOk: true, totalCount: res.json.collection?.metadata?.total_hits || items.length, ms: res.ms, sampleTitle: items[0].data?.[0]?.title, videoUrl: mp4 };
  }

  if (entry.sourceType === "iptv_org") {
    const t0 = Date.now();
    const { channels, streams } = await getIptvData();
    const wantCat = entry.type === "anime" ? "animation" : "movies";
    const wantCountry = (entry.origin || "").toUpperCase();
    const chMap = new Map(channels.filter((c) => wantCountry ? c.country === wantCountry : (c.categories || []).includes(wantCat)).map((c) => [c.id, c]));
    const matching = streams.filter((s) => chMap.has(s.channel) && String(s.url || "").startsWith("https://") && s.url.includes(".m3u8"));
    if (!matching.length) return { metaOk: false, totalCount: 0, ms: Date.now() - t0, error: "No matching HLS streams" };
    // Try up to 4 streams because individual live TV broadcasts can transiently go offline
    for (const s of matching.slice(0, 6)) {
      const probe = await verifyVideoDecode(s.url);
      if (probe.ok) {
        return { metaOk: true, totalCount: matching.length, ms: Date.now() - t0, sampleTitle: chMap.get(s.channel).name, videoUrl: s.url, preVerified: probe };
      }
    }
    return { metaOk: true, totalCount: matching.length, ms: Date.now() - t0, error: "No sample live stream decoded" };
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
      const probe = sample.preVerified || await verifyVideoDecode(sample.videoUrl);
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

  const ytActive = manifest.filter((e) => !e.disabled && e.role === "official_youtube" && e.sourceType === "youtube_rss");
  console.log(`\nChecking ${ytActive.length} official YouTube RSS feeds...`);
  const ytResults = await Promise.all(ytActive.map(async (entry) => {
    const t0 = Date.now();
    try {
      const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(entry.channel || "")}`;
      const res = await fetch(feedUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const xml = await res.text();
      const count = (xml.match(/<entry>/g) || []).length;
      const sampleTitle = (xml.match(/<entry>[\s\S]*?<title>([\s\S]*?)<\/title>/) || [])[1] || "";
      const ok = res.ok && count > 0;
      const out = {
        value: entry.value,
        category: entry.type,
        sourceType: entry.sourceType,
        sourceHost: "www.youtube.com",
        status: ok ? "OFFICIAL_RSS_ACTIVE" : "FAILED_OR_DEAD",
        decodeVerified: false,
        entriesCount: count,
        sampleTitle: sampleTitle.replace(/\s+/g, " ").trim().slice(0, 80),
        latencyMs: Date.now() - t0,
        error: ok ? null : `HTTP ${res.status}, entries=${count}`,
      };
      console.log(`[YT] ${out.status} | ${entry.type} | ${entry.value} | entries=${count} ${out.error || ""}`);
      return out;
    } catch (e) {
      return { value: entry.value, category: entry.type, sourceType: entry.sourceType, sourceHost: "www.youtube.com", status: "FAILED_OR_DEAD", decodeVerified: false, entriesCount: 0, latencyMs: Date.now() - t0, error: e.message };
    }
  }));

  const passed = results.filter((r) => r.decodeVerified);
  const failed = results.filter((r) => !r.decodeVerified);
  const ytPassed = ytResults.filter((r) => r.status === "OFFICIAL_RSS_ACTIVE");
  const ytFailed = ytResults.filter((r) => r.status !== "OFFICIAL_RSS_ACTIVE");
  const report = {
    version: "3.1.0",
    archiveOrgExcluded: true,
    checkedAt: new Date().toISOString(),
    verificationMethod: "ffprobe metadata + ffmpeg 1-frame decode (direct) + Atom XML entry check (official_youtube)",
    totals: {
      activePlayable: active.length,
      decodeVerified: passed.length,
      failed: failed.length,
      officialYouTubeRss: ytActive.length,
      officialYouTubeRssActive: ytPassed.length,
      officialYouTubeRssFailed: ytFailed.length,
      distinctVideoHosts: [...new Set(passed.map((r) => r.sourceHost))],
      distinctSourceTypes: [...new Set([...passed.map((r) => r.sourceType), ...ytPassed.map((r) => r.sourceType)])],
      byCategory: {
        anime: passed.filter((r) => r.category === "anime").length,
        film: passed.filter((r) => r.category === "film").length,
        tokusatsu: passed.filter((r) => r.category === "tokusatsu").length,
      },
      officialYouTubeByCategory: {
        anime: ytPassed.filter((r) => r.category === "anime").length,
        film: ytPassed.filter((r) => r.category === "film").length,
        tokusatsu: ytPassed.filter((r) => r.category === "tokusatsu").length,
      },
    },
    providers: [
      ...results.sort((a, b) => a.category.localeCompare(b.category) || a.value.localeCompare(b.value)),
      ...ytResults.sort((a, b) => a.category.localeCompare(b.category) || a.value.localeCompare(b.value)),
    ],
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log("\n=== SUMMARY ===");
  console.log(JSON.stringify(report.totals, null, 2));
  if (failed.length > 0 || ytFailed.length > 0) process.exitCode = 1;
})();
