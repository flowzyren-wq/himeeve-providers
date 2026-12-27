const fs = require("fs");
const path = require("path");

const MANIFEST_PATH = path.join(__dirname, "..", "manifest.json");
const REPORT_PATH = path.join(__dirname, "..", "health-report.json");

const UA = "HimeEveHealthCheck/1.0 (https://github.com/flowzyren-wq/himeeve-providers)";
const TIMEOUT_MS = 10000;

async function fetchJson(url, opts = {}) {
  const t0 = Date.now();
  const res = await fetch(url, {
    ...opts,
    headers: { "User-Agent": UA, Accept: "application/json", ...(opts.headers || {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { ok: res.ok, status: res.status, ms: Date.now() - t0, ct: res.headers.get("content-type") || "", text, json };
}

async function testRangePlayback(url) {
  if (!url || !/^https?:\/\//i.test(url)) return { tested: false, ok: false, status: 0, ct: "", range: null, note: "invalid url" };
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { "User-Agent": UA, Range: "bytes=0-1023" },
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const ct = res.headers.get("content-type") || "";
    const range = res.headers.get("content-range") || null;
    const isMedia = /video\/|mpegurl|dash\+xml|octet-stream/i.test(ct) || /\.(mp4|m3u8|mpd|webm)(\?|$)/i.test(url);
    const ok = (res.status === 200 || res.status === 206) && isMedia;
    // Cancel body quickly
    try { await res.body?.cancel(); } catch {}
    return { tested: true, ok, status: res.status, ct, range, note: ok ? "playable" : `http ${res.status} (${ct})` };
  } catch (e) {
    return { tested: true, ok: false, status: 0, ct: "", range: null, note: e.message };
  }
}

async function probeArchiveCollection(baseUrl, queryOverride) {
  const q = queryOverride || null;
  const searchUrl = q
    ? `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=year&rows=5&output=json`
    : null;
  const res = await fetchJson(searchUrl);
  if (!res.ok || !res.json?.response?.docs?.length) {
    return { metaOk: false, itemCount: 0, episodes: 0, videoFound: false, videoPlayable: false, videoUrl: "", sampleTitle: "", ms: res.ms, error: res.ok ? "Empty docs" : `HTTP ${res.status}` };
  }
  const docs = res.json.response.docs;
  // Check up to 3 docs to find a real MP4 file from /metadata/{id}/files
  for (const doc of docs.slice(0, 3)) {
    const id = doc.identifier;
    if (!id) continue;
    try {
      const mRes = await fetchJson(`https://archive.org/metadata/${encodeURIComponent(id)}/files`);
      const files = mRes.json?.result || [];
      const mp4s = files
        .filter((f) => f?.name && /\.mp4$/i.test(f.name) && Number(f.size || 0) > 100000)
        .sort((a, b) => Number(a.size || 0) - Number(b.size || 0)); // test smallest valid mp4 first for speed
      if (mp4s.length > 0) {
        const picked = mp4s[0];
        const encodedFile = picked.name.split("/").map(encodeURIComponent).join("/");
        const url = `https://archive.org/download/${encodeURIComponent(id)}/${encodedFile}`;
        const play = await testRangePlayback(url);
        if (play.ok) {
          return {
            metaOk: true,
            itemCount: docs.length,
            episodes: 0,
            videoFound: true,
            videoPlayable: true,
            videoUrl: url,
            contentType: play.ct,
            httpRangeStatus: play.status,
            sampleTitle: Array.isArray(doc.title) ? doc.title[0] : String(doc.title || id),
            ms: res.ms,
            error: null,
          };
        }
      }
    } catch {}
  }
  return {
    metaOk: true,
    itemCount: docs.length,
    episodes: 0,
    videoFound: false,
    videoPlayable: false,
    videoUrl: "",
    sampleTitle: Array.isArray(docs[0]?.title) ? docs[0].title[0] : String(docs[0]?.title || ""),
    ms: res.ms,
    error: "No playable MP4 verified in first 3 items",
  };
}

async function probePeerTube(origin) {
  const res = await fetchJson(`${origin}/api/v1/videos?count=5&sort=-views`);
  if (!res.ok || !res.json?.data?.length) {
    return { metaOk: false, itemCount: 0, episodes: 0, videoFound: false, videoPlayable: false, videoUrl: "", sampleTitle: "", ms: res.ms, error: res.ok ? "Empty data" : `HTTP ${res.status}` };
  }
  for (const v of res.json.data.slice(0, 3)) {
    const det = await fetchJson(`${origin}/api/v1/videos/${encodeURIComponent(v.uuid)}`);
    if (!det.ok || !det.json) continue;
    const candidates = [];
    // Prefer HLS playlistUrl, then fileUrl, then fileDownloadUrl
    for (const pl of det.json.streamingPlaylists || []) {
      if (pl?.playlistUrl) candidates.push(pl.playlistUrl);
      for (const f of pl?.files || []) {
        if (f?.fileUrl) candidates.push(f.fileUrl);
        if (f?.fileDownloadUrl) candidates.push(f.fileDownloadUrl);
      }
    }
    for (const f of det.json.files || []) {
      if (f?.fileUrl) candidates.push(f.fileUrl);
      if (f?.fileDownloadUrl) candidates.push(f.fileDownloadUrl);
    }
    for (const url of candidates.slice(0, 4)) {
      const play = await testRangePlayback(url);
      if (play.ok) {
        return {
          metaOk: true,
          itemCount: res.json.data.length,
          episodes: 0,
          videoFound: true,
          videoPlayable: true,
          videoUrl: url,
          contentType: play.ct,
          httpRangeStatus: play.status,
          sampleTitle: v.name || v.uuid,
          ms: res.ms,
          error: null,
        };
      }
    }
  }
  return {
    metaOk: true,
    itemCount: res.json.data.length,
    episodes: 0,
    videoFound: true,
    videoPlayable: false,
    videoUrl: "",
    sampleTitle: res.json.data[0]?.name || "",
    ms: res.ms,
    error: "Stream URLs returned non-playable status (403/timeout/non-media)",
  };
}

async function probeNasaVideo() {
  const res = await fetchJson("https://images-api.nasa.gov/search?q=earth&media_type=video&page_size=5");
  const items = res.json?.collection?.items || [];
  if (!res.ok || !items.length) {
    return { metaOk: false, itemCount: 0, episodes: 0, videoFound: false, videoPlayable: false, videoUrl: "", sampleTitle: "", ms: res.ms, error: `HTTP ${res.status}` };
  }
  for (const it of items.slice(0, 3)) {
    const manifestUrl = it.href;
    if (!manifestUrl) continue;
    const assets = await fetchJson(manifestUrl);
    const arr = Array.isArray(assets.json) ? assets.json : [];
    const mp4 = arr.find((u) => typeof u === "string" && u.endsWith(".mp4") && u.includes("~medium")) ||
      arr.find((u) => typeof u === "string" && u.endsWith(".mp4"));
    if (mp4) {
      const httpsUrl = mp4.replace(/^http:\/\//i, "https://");
      const play = await testRangePlayback(httpsUrl);
      if (play.ok) {
        return {
          metaOk: true,
          itemCount: items.length,
          episodes: 0,
          videoFound: true,
          videoPlayable: true,
          videoUrl: httpsUrl,
          contentType: play.ct,
          httpRangeStatus: play.status,
          sampleTitle: it.data?.[0]?.title || "",
          ms: res.ms,
          error: null,
        };
      }
    }
  }
  return { metaOk: true, itemCount: items.length, episodes: 0, videoFound: false, videoPlayable: false, videoUrl: "", sampleTitle: items[0]?.data?.[0]?.title || "", ms: res.ms, error: "No playable MP4 verified" };
}

const ARCHIVE_QUERIES = {
  archivePublicFilm: "mediatype:movies AND collection:feature_films AND downloads:[50000 TO *]",
  archiveTokusatsu: "mediatype:movies AND (title:gamera OR title:godzilla) AND collection:feature_films",
  archiveClassicCartoons: "mediatype:movies AND collection:classic_cartoons AND downloads:[5000 TO *]",
  archiveAnimation: "mediatype:movies AND collection:animationandcartoons AND downloads:[5000 TO *]",
  archiveSciFiHorror: "mediatype:movies AND collection:SciFi_Horror AND downloads:[5000 TO *]",
  archiveFilmNoir: "mediatype:movies AND collection:Film_Noir AND downloads:[5000 TO *]",
  archiveSilentFilms: "mediatype:movies AND collection:silent_films AND downloads:[5000 TO *]",
  archiveComedyFilms: "mediatype:movies AND collection:feature_films AND subject:comedy",
  archiveShortFilms: "mediatype:movies AND collection:short_films AND downloads:[5000 TO *]",
  archiveClassicTv: "mediatype:movies AND collection:classic_tv AND downloads:[5000 TO *]",
  archivePrelinger: "mediatype:movies AND collection:prelinger AND downloads:[5000 TO *]",
  archiveDocumentaries: "mediatype:movies AND collection:feature_films AND subject:documentary",
  archiveMystery: "mediatype:movies AND collection:feature_films AND subject:mystery",
  archiveWesterns: "mediatype:movies AND collection:feature_films AND subject:western",
  archiveHorror: "mediatype:movies AND collection:feature_films AND subject:horror",
  archiveKaiju: "mediatype:movies AND title:kaiju",
  archiveGodzilla: "mediatype:movies AND title:godzilla",
  archiveGamera: "mediatype:movies AND title:gamera",
  archiveUltraman: "mediatype:movies AND title:ultraman",
  blenderArchive: "mediatype:movies AND creator:\"Blender Foundation\"",
  archiveJapaneseAnim: "mediatype:movies AND subject:\"japanese animation\" AND downloads:[500 TO *]",
};

const FANDOM_TERMS = {
  tokuFandomWiki: "Kamen Rider Zero-One",
  ultraFandom: "Ultraman",
  powerRangersFandom: "Super Sentai",
  godzillaFandom: "Godzilla",
  garoFandom: "Garo",
  metalHeroFandom: "Space Sheriff Gavan",
  gameraFandom: "Gamera",
  gridmanFandom: "Gridman",
  onePieceFandom: "Luffy",
  narutoFandom: "Naruto",
  bleachFandom: "Ichigo",
  jjkFandom: "Gojo",
  mhaFandom: "Midoriya",
  demonSlayerFandom: "Tanjiro",
  aotFandom: "Eren",
  hunterFandom: "Gon",
  frierenFandom: "Frieren",
  csmFandom: "Denji",
  saoFandom: "Kirito",
  gundamFandom: "Gundam",
  evangelionFandom: "Shinji",
  jojoFandom: "Jotaro",
  conanFandom: "Conan",
  doraemonFandom: "Doraemon",
  blueLockFandom: "Isagi",
};

const PEERTUBE_ORIGINS = {
  blenderOpenMovies: "https://video.blender.org",
  peertubeTilvids: "https://tilvids.com",
  peertubeFramatube: "https://framatube.org",
  peertubeDiodeZone: "https://diode.zone",
  peertubeMakertube: "https://makertube.net",
  peertubeTv: "https://peertube.tv",
};

async function testProvider(entry) {
  const v = entry.value;
  try {
    // 1. Direct Video Candidates
    if (ARCHIVE_QUERIES[v]) return await probeArchiveCollection(entry.baseUrl, ARCHIVE_QUERIES[v]);
    if (PEERTUBE_ORIGINS[v]) return await probePeerTube(PEERTUBE_ORIGINS[v]);
    if (v === "nasaVideoApi") return await probeNasaVideo();
    if (v === "openHlsMovies") {
      const url = "https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8";
      const play = await testRangePlayback(url);
      return { metaOk: true, itemCount: 2, episodes: 0, videoFound: true, videoPlayable: play.ok, videoUrl: url, contentType: play.ct, httpRangeStatus: play.status, sampleTitle: "Tears of Steel (Open Movie HLS)", ms: 0, error: play.ok ? null : play.note };
    }
    if (v === "publicDomainIndex") {
      const r = await fetchJson("https://raw.githubusercontent.com/petterreinholdtsen/public-domain-free-imdb/master/free-movies-publicdomainmovies-net.json");
      const count = r.json && typeof r.json === "object" ? Object.keys(r.json).length : 0;
      return { metaOk: r.ok && count > 0, itemCount: count, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: `${count} public-domain films indexed`, ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }

    // 2. Core Metadata + Episode Providers
    if (v === "anilistAnime") {
      const r = await fetchJson("https://graphql.anilist.co", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "query{Page(perPage:5){media(type:ANIME,sort:TRENDING_DESC,isAdult:false){id title{english romaji} episodes}}}" }),
      });
      const list = r.json?.data?.Page?.media || [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: list[0]?.episodes || 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.title?.english || list[0]?.title?.romaji || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "kitsuAnime") {
      const kitsuHeaders = { Accept: "application/vnd.api+json" };
      const r = await fetchJson("https://kitsu.io/api/edge/anime?page[limit]=5&sort=popularityRank", { headers: kitsuHeaders });
      const list = r.json?.data || [];
      const epRes = list[0]?.id ? await fetchJson(`https://kitsu.io/api/edge/anime/${list[0].id}/episodes?page[limit]=5`, { headers: kitsuHeaders }) : null;
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: epRes?.json?.data?.length || 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.attributes?.canonicalTitle || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "shikimoriAnime") {
      const r = await fetchJson("https://shikimori.one/api/animes?limit=5&order=popularity");
      const list = Array.isArray(r.json) ? r.json : [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: list[0]?.episodes || 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.name || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "ghibliAnime") {
      const r = await fetchJson("https://ghibliapi.vercel.app/films?limit=5");
      const list = Array.isArray(r.json) ? r.json : [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.title || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "aniZipMappings") {
      const r = await fetchJson("https://api.ani.zip/mappings?anilist_id=154587");
      const eps = r.json?.episodes ? Object.keys(r.json.episodes).length : 0;
      return { metaOk: r.ok && Boolean(r.json?.titles), itemCount: r.json ? 1 : 0, episodes: eps, videoFound: false, videoPlayable: false, sampleTitle: r.json?.titles?.en || r.json?.titles?.["x-jat"] || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "cinemetaFilm") {
      const r = await fetchJson("https://v3-cinemeta.strem.io/catalog/movie/top.json");
      const list = r.json?.metas || [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.name || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "tvmazeSeries" || v === "tokuCatalog") {
      const q = v === "tokuCatalog" ? "kamen rider" : "breaking bad";
      const r = await fetchJson(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`);
      const list = Array.isArray(r.json) ? r.json : [];
      const epRes = list[0]?.show?.id ? await fetchJson(`https://api.tvmaze.com/shows/${list[0].show.id}/episodes`) : null;
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: Array.isArray(epRes?.json) ? epRes.json.length : 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.show?.name || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "studioMovieSample") {
      const r = await fetchJson("https://api.tvmaze.com/schedule?country=US");
      const list = Array.isArray(r.json) ? r.json : [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: list.length, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.show?.name || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "imdbSuggestion") {
      const r = await fetchJson("https://v3.sg.media-imdb.com/suggestion/i/interstellar.json");
      const list = r.json?.d || [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.l || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "wikipediaFilmSummary") {
      const r = await fetchJson("https://en.wikipedia.org/api/rest_v1/page/summary/Inception");
      return { metaOk: r.ok && Boolean(r.json?.title), itemCount: r.json ? 1 : 0, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: r.json?.title || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "wikidataSearch") {
      const r = await fetchJson("https://www.wikidata.org/w/api.php?action=wbsearchentities&search=Interstellar&language=en&format=json&limit=3");
      const list = r.json?.search || [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.label || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "dragonballApi") {
      const r = await fetchJson("https://dragonball-api.com/api/characters?limit=5");
      const list = r.json?.items || [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.name || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "dattebayoApi") {
      const r = await fetchJson("https://dattebayo-api.onrender.com/characters?limit=5");
      const list = r.json?.characters || [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.name || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "pokeApi") {
      const r = await fetchJson("https://pokeapi.co/api/v2/pokemon?limit=5");
      const list = r.json?.results || [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.name || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "digimonApi") {
      const r = await fetchJson("https://digi-api.com/api/v1/digimon?pageSize=5");
      const list = r.json?.content || [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.name || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "yugiohApi") {
      const r = await fetchJson("https://db.ygoprodeck.com/api/v7/cardinfo.php?num=5&offset=0");
      const list = r.json?.data || [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.name || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "animechanApi") {
      const r = await fetchJson("https://api.animechan.io/v1/quotes/random");
      return { metaOk: r.ok && Boolean(r.json?.data?.content), itemCount: r.json?.data ? 1 : 0, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: r.json?.data?.anime?.name || "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }
    if (v === "traceMoeApi") {
      const r = await fetchJson("https://api.trace.moe/me");
      return { metaOk: r.ok && r.json?.quota !== undefined, itemCount: r.ok ? 1 : 0, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: `quota=${r.json?.quota}`, ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
    }

    // 3. Fandom / MediaWiki endpoints
    if (entry.baseUrl.includes("api.php")) {
      const term = FANDOM_TERMS[v] || v.replace(/Fandom|Wiki/gi, "") || "anime";
      const r = await fetchJson(`${entry.baseUrl}?action=query&list=search&srsearch=${encodeURIComponent(term)}&format=json&srlimit=3`, {
        headers: { "User-Agent": "HimeEve/1.0" },
      });
      const list = r.json?.query?.search || [];
      return { metaOk: r.ok && list.length > 0, itemCount: list.length, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: list[0]?.title || "", ms: r.ms, error: !r.ok ? `HTTP ${r.status}` : list.length === 0 ? `Empty search for '${term}'` : null };
    }

    // Fallback generic probe
    const r = await fetchJson(entry.baseUrl);
    return { metaOk: r.ok, itemCount: r.ok ? 1 : 0, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: "", ms: r.ms, error: r.ok ? null : `HTTP ${r.status}` };
  } catch (e) {
    return { metaOk: false, itemCount: 0, episodes: 0, videoFound: false, videoPlayable: false, sampleTitle: "", ms: 0, error: e.message };
  }
}

function classify(r) {
  if (r.videoPlayable) return "ACTIVE_VIDEO_VERIFIED";
  if (r.metaOk && r.episodes > 0) return "ACTIVE_EPISODES_METADATA";
  if (r.metaOk && r.videoFound && !r.videoPlayable) return "ACTIVE_METADATA_VIDEO_FAILED";
  if (r.metaOk) return "ACTIVE_METADATA_ONLY";
  return "FAILED_OR_DEAD";
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const active = manifest.filter((m) => !m.disabled);
  console.log(`Testing ${active.length} active providers one-by-one...`);

  const results = [];
  const batchSize = 6;
  for (let i = 0; i < active.length; i += batchSize) {
    const batch = active.slice(i, i + batchSize);
    const out = await Promise.all(batch.map(async (entry) => {
      const r = await testProvider(entry);
      const status = classify(r);
      return {
        value: entry.value,
        display_name: entry.display_name,
        category: entry.type,
        status,
        metaOk: r.metaOk,
        itemCount: r.itemCount,
        episodes: r.episodes,
        videoFound: r.videoFound,
        videoPlayable: r.videoPlayable,
        contentType: r.contentType || null,
        httpRangeStatus: r.httpRangeStatus || null,
        sampleTitle: r.sampleTitle || "",
        latencyMs: r.ms || 0,
        error: r.error || null,
      };
    }));
    results.push(...out);
  }

  const byCategory = (cat) => results.filter((r) => r.category === cat);
  const countBy = (arr, st) => arr.filter((r) => r.status === st).length;

  const summary = {
    checkedAt: new Date().toISOString(),
    totalActiveTested: results.length,
    totalDisabledLegacy: manifest.length - active.length,
    overall: {
      ACTIVE_VIDEO_VERIFIED: countBy(results, "ACTIVE_VIDEO_VERIFIED"),
      ACTIVE_EPISODES_METADATA: countBy(results, "ACTIVE_EPISODES_METADATA"),
      ACTIVE_METADATA_ONLY: countBy(results, "ACTIVE_METADATA_ONLY"),
      ACTIVE_METADATA_VIDEO_FAILED: countBy(results, "ACTIVE_METADATA_VIDEO_FAILED"),
      FAILED_OR_DEAD: countBy(results, "FAILED_OR_DEAD"),
    },
    categories: ["anime", "film", "tokusatsu"].reduce((acc, cat) => {
      const arr = byCategory(cat);
      acc[cat] = {
        total: arr.length,
        videoVerified: countBy(arr, "ACTIVE_VIDEO_VERIFIED"),
        episodesMetadata: countBy(arr, "ACTIVE_EPISODES_METADATA"),
        metadataOnly: countBy(arr, "ACTIVE_METADATA_ONLY"),
        videoFailed: countBy(arr, "ACTIVE_METADATA_VIDEO_FAILED"),
        failedOrDead: countBy(arr, "FAILED_OR_DEAD"),
      };
      return acc;
    }, {}),
    providers: results,
  };

  fs.writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2) + "\n");
  console.log("=== HEALTH CHECK SUMMARY ===");
  console.log(JSON.stringify({ overall: summary.overall, categories: summary.categories }, null, 2));
  console.log("\n=== VIDEO VERIFIED ===");
  for (const p of results.filter((x) => x.status === "ACTIVE_VIDEO_VERIFIED")) {
    console.log(`  [VIDEO OK] ${p.category}:${p.value} -> ${p.sampleTitle} (${p.httpRangeStatus} ${p.contentType}, ${p.latencyMs}ms)`);
  }
  console.log("\n=== VIDEO FAILED / DEAD / ERRORS ===");
  for (const p of results.filter((x) => x.status === "FAILED_OR_DEAD" || x.status === "ACTIVE_METADATA_VIDEO_FAILED")) {
    console.log(`  [${p.status}] ${p.category}:${p.value} -> ${p.error}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
