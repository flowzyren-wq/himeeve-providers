const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const MANIFEST_PATH = path.join(__dirname, "..", "manifest.json");
const REPORT_PATH = path.join(__dirname, "..", "health-report.json");
const UA = "HimeEveHealthCheck/1.2 (https://github.com/flowzyren-wq/himeeve-providers)";
const TIMEOUT_MS = 12000;
const CONCURRENCY = Number(process.env.HEALTH_CONCURRENCY || 6);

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
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=codec_name,width,height",
        "-show_entries", "format=duration",
        "-of", "json",
        "-rw_timeout", "18000000",
        url,
      ],
      28000
    );
    const meta = JSON.parse(stdout);
    const stream = meta.streams && meta.streams[0];
    const duration = Math.round(Number((meta.format && meta.format.duration) || 0));
    if (!stream || !stream.codec_name) return { ok: false, error: "No video stream" };
    await execFileAsync(
      "ffmpeg",
      ["-v", "error", "-rw_timeout", "18000000", "-i", url, "-frames:v", "1", "-f", "null", "-"],
      28000
    );
    return {
      ok: true,
      codec: stream.codec_name,
      resolution: `${stream.width || 0}x${stream.height || 0}`,
      durationSec: duration,
      error: null,
    };
  } catch (e) {
    return { ok: false, error: (e.stderr || String(e)).split("\n")[0].slice(0, 140) };
  }
}

async function resolveSample(entry) {
  if (entry.sourceType === "archive_org" && entry.query) {
    const searchUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(entry.query)}&fl[]=identifier&fl[]=title&rows=6&page=1&output=json`;
    const res = await fetchJson(searchUrl);
    const docs = res.json?.response?.docs || [];
    if (!res.ok || !docs.length) {
      return { metaOk: false, totalCount: 0, ms: res.ms, error: res.ok ? "Empty docs" : `HTTP ${res.status}` };
    }
    for (const d of docs.slice(0, 4)) {
      const mRes = await fetchJson(`https://archive.org/metadata/${encodeURIComponent(d.identifier)}/files`);
      const files = mRes.json?.result || [];
      const mp4 = files.find((f) => f && f.name && f.name.toLowerCase().endsWith(".mp4") && Number(f.size || 0) > 50000);
      if (mp4) {
        const enc = mp4.name.split("/").map(encodeURIComponent).join("/");
        return {
          metaOk: true,
          totalCount: res.json.response.numFound || docs.length,
          ms: res.ms,
          sampleTitle: Array.isArray(d.title) ? d.title[0] : String(d.title || d.identifier),
          videoUrl: `https://archive.org/download/${encodeURIComponent(d.identifier)}/${enc}`,
        };
      }
    }
    return { metaOk: true, totalCount: res.json.response.numFound || docs.length, ms: res.ms, error: "No MP4 found in sample items" };
  }

  if (entry.sourceType === "peertube_channel" && entry.origin && entry.channel) {
    const listUrl = `${entry.origin}/api/v1/video-channels/${encodeURIComponent(entry.channel)}/videos?count=12&sort=-views`;
    const res = await fetchJson(listUrl);
    const list = res.json?.data || [];
    if (!res.ok || !list.length) {
      return { metaOk: false, totalCount: 0, ms: res.ms, error: res.ok ? "Empty channel" : `HTTP ${res.status}` };
    }
    const candidate = list.find((v) => Number(v.duration || 0) >= 60) || list[0];
    const det = await fetchJson(`${entry.origin}/api/v1/videos/${encodeURIComponent(candidate.uuid)}`);
    const hls = det.json?.streamingPlaylists?.[0]?.playlistUrl;
    const mp4 = det.json?.files?.[0]?.fileDownloadUrl || det.json?.files?.[0]?.fileUrl;
    return {
      metaOk: true,
      totalCount: res.json.total || list.length,
      ms: res.ms,
      sampleTitle: candidate.name || candidate.uuid,
      videoUrl: hls || mp4 || "",
      error: hls || mp4 ? null : "No HLS/MP4 URL",
    };
  }

  if (entry.sourceType === "nasa_video") {
    const res = await fetchJson(entry.baseUrl);
    const items = res.json?.collection?.items || [];
    if (!res.ok || !items.length) {
      return { metaOk: false, totalCount: 0, ms: res.ms, error: res.ok ? "Empty NASA items" : `HTTP ${res.status}` };
    }
    const item = items[0];
    const assetRes = await fetchJson(item.href);
    const arr = Array.isArray(assetRes.json) ? assetRes.json : [];
    const mp4 = (arr.find((u) => /~medium\.mp4$/i.test(u)) || arr.find((u) => /\.mp4$/i.test(u)) || "").replace(/^http:/i, "https:");
    return {
      metaOk: true,
      totalCount: res.json.collection?.metadata?.total_hits || items.length,
      ms: res.ms,
      sampleTitle: item.data?.[0]?.title || "NASA Video",
      videoUrl: mp4,
      error: mp4 ? null : "No MP4 asset",
    };
  }

  return { metaOk: false, totalCount: 0, ms: 0, error: `Unsupported sourceType: ${entry.sourceType}` };
}

async function testOne(entry) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const sample = await resolveSample(entry);
      if (!sample.videoUrl) {
        if (attempt === 1) continue;
        return { value: entry.value, category: entry.type, sourceHost: new URL(entry.baseUrl).hostname, status: "FAILED_OR_DEAD", decodeVerified: false, totalCount: sample.totalCount || 0, latencyMs: sample.ms || 0, error: sample.error || "No video URL" };
      }
      const probe = await verifyVideoDecode(sample.videoUrl);
      if (probe.ok) {
        return {
          value: entry.value,
          category: entry.type,
          sourceHost: new URL(entry.baseUrl).hostname,
          status: "ACTIVE_PLAYBACK_VERIFIED",
          decodeVerified: true,
          codec: probe.codec,
          resolution: probe.resolution,
          durationSec: probe.durationSec,
          totalCount: sample.totalCount || 0,
          sampleTitle: sample.sampleTitle || "",
          latencyMs: sample.ms || 0,
          error: null,
        };
      }
      if (attempt === 2) {
        return {
          value: entry.value,
          category: entry.type,
          sourceHost: new URL(entry.baseUrl).hostname,
          status: "FAILED_OR_DEAD",
          decodeVerified: false,
          totalCount: sample.totalCount || 0,
          sampleTitle: sample.sampleTitle || "",
          latencyMs: sample.ms || 0,
          error: probe.error,
        };
      }
    } catch (e) {
      if (attempt === 2) {
        return { value: entry.value, category: entry.type, sourceHost: new URL(entry.baseUrl).hostname, status: "FAILED_OR_DEAD", decodeVerified: false, totalCount: 0, latencyMs: 0, error: e.message };
      }
    }
  }
}

(async () => {
  try {
    await execFileAsync("ffprobe", ["-version"], 5000);
    await execFileAsync("ffmpeg", ["-version"], 5000);
  } catch {
    console.error("ERROR: ffmpeg/ffprobe not installed");
    process.exit(2);
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const active = manifest.filter((e) => !e.disabled && e.role === "playable_stream");
  const hiddenCount = manifest.length - active.length;
  console.log(`Testing ${active.length} active playable providers (${hiddenCount} metadata/legacy hidden), concurrency=${CONCURRENCY}...`);

  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < active.length) {
      const i = idx++;
      const r = await testOne(active[i]);
      results[i] = r;
      console.log(`${r.status === "ACTIVE_PLAYBACK_VERIFIED" ? "PASS" : "FAIL"} [${r.category}] ${r.value} (${r.totalCount}) | ${r.codec ? `${r.codec} ${r.resolution} ${r.durationSec}s` : r.error}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, active.length) }, worker));

  const verified = results.filter((r) => r.status === "ACTIVE_PLAYBACK_VERIFIED");
  const hosts = [...new Set(verified.map((r) => r.sourceHost))];
  const report = {
    checkedAt: new Date().toISOString(),
    verificationMethod: "ffprobe + ffmpeg 1-frame video decode (2 attempts)",
    totals: {
      activePlayable: active.length,
      decodeVerified: verified.length,
      failed: results.length - verified.length,
      hiddenOrDisabled: hiddenCount,
      distinctVideoHosts: hosts,
      byCategory: {
        anime: verified.filter((r) => r.category === "anime").length,
        film: verified.filter((r) => r.category === "film").length,
        tokusatsu: verified.filter((r) => r.category === "tokusatsu").length,
      },
    },
    providers: results,
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + "\n");
  console.log("\n=== SUMMARY ===", JSON.stringify(report.totals));
})();
