const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const ROOT = path.join(__dirname, "..");
const MANIFEST_PATH = path.join(ROOT, "manifest.json");
const CURATED_PATH = path.join(ROOT, "curated-catalog.json");
const UA = "HimeEveCatalogBuilder/3.0 (https://github.com/flowzyren-wq/himeeve-providers)";
const TIMEOUT_MS = 12000;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function execFileAsync(bin, args, timeout = 25000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message || err).split("\n")[0]));
      resolve(String(stdout || ""));
    });
  });
}

async function fetchJson(url, retries = 2) {
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch {
      if (i === retries) return null;
      await sleep(300 * (i + 1));
    }
  }
  return null;
}

async function checkImageUrl(url) {
  if (!url || !url.startsWith("https://")) return false;
  if (/archive\.org|__ia_thumb|\.webm\.jpg|\.ogv\.jpg|startup_screen|\.gif$/i.test(url)) return false;
  try {
    const res = await fetch(url, { method: "HEAD", headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return false;
    const ct = res.headers.get("content-type") || "";
    const len = Number(res.headers.get("content-length") || 0);
    return ct.startsWith("image/") && (len === 0 || len > 4000);
  } catch {
    return false;
  }
}

async function verifyVideoDecode(url) {
  if (!url || !url.startsWith("https://") || /archive\.org/i.test(url)) {
    return { ok: false, error: "Blocked/invalid URL" };
  }
  try {
    const out = await execFileAsync("ffprobe", [
      "-v", "error", "-user_agent", UA, "-select_streams", "v:0",
      "-show_entries", "stream=codec_name,width,height", "-show_entries", "format=duration",
      "-of", "json", "-rw_timeout", "18000000", url,
    ], 28000);
    const meta = JSON.parse(out);
    const stream = meta.streams && meta.streams[0];
    if (!stream || !stream.codec_name) return { ok: false, error: "No video stream" };
    await execFileAsync("ffmpeg", [
      "-v", "error", "-user_agent", UA, "-rw_timeout", "18000000",
      "-i", url, "-frames:v", "1", "-f", "null", "-",
    ], 28000);
    return {
      ok: true,
      codec: stream.codec_name,
      width: Number(stream.width || 0),
      height: Number(stream.height || 0),
      durationSec: Math.round(Number(meta.format?.duration || 0)),
    };
  } catch (e) {
    return { ok: false, error: e.message.slice(0, 120) };
  }
}

function norm(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function parseYear(raw) { const m = String(raw || "").match(/\b(18|19|20)\d{2}\b/); return m ? Number(m[0]) : 0; }

async function resolveArtwork(spec) {
  const result = { poster: "", background: "", imdbRating: 0, description: "" };
  if (spec.imdbId) {
    const data = await fetchJson(`https://v3-cinemeta.strem.io/meta/movie/${spec.imdbId}.json`);
    const m = data?.meta;
    if (m) {
      const med = m.poster ? m.poster.replace("/small/", "/medium/") : "";
      if (med && (await checkImageUrl(med))) result.poster = med;
      else if (m.poster && (await checkImageUrl(m.poster))) result.poster = m.poster;
      if (m.background && (await checkImageUrl(m.background))) result.background = m.background;
      result.imdbRating = Number(m.imdbRating || 0) || 0;
      if (m.description) result.description = String(m.description).trim();
    }
  }
  if (!result.poster && spec.category === "anime" && spec.kitsuQuery) {
    const data = await fetchJson(`https://kitsu.app/api/edge/anime?filter[text]=${encodeURIComponent(spec.kitsuQuery)}&page[limit]=5`);
    const match = (data?.data || []).find((it) => {
      const a = it.attributes || {};
      const y = parseYear(a.startDate);
      return (!spec.year || !y || Math.abs(y - spec.year) <= 3);
    });
    const img = match?.attributes?.posterImage?.large || match?.attributes?.posterImage?.medium || "";
    if (img && (await checkImageUrl(img))) result.poster = img;
    if (!result.description && match?.attributes?.synopsis) result.description = String(match.attributes.synopsis).slice(0, 420);
  }
  if (!result.poster && spec.wiki) {
    const data = await fetchJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(spec.wiki)}`);
    const img = data?.thumbnail?.source || data?.originalimage?.source || "";
    if (img && (await checkImageUrl(img))) result.poster = img;
    if (!result.description && data?.extract) result.description = String(data.extract).slice(0, 420);
  }
  if (!result.background && spec.blenderThumb && (await checkImageUrl(spec.blenderThumb))) {
    result.background = spec.blenderThumb;
  }
  return result;
}

// =========================================================================
// STRICTLY ZERO ARCHIVE.ORG — 100% NON-ARCHIVE DIRECT-PLAYABLE SOURCES
// Backends: video.blender.org (HLS), commons.wikimedia.org (WebM), www.loc.gov (MP4)
// =========================================================================
const CURATED_SPECS = [
  // ANIME & ANIMASI (Blender Open Movies + Wikimedia Commons PD Anime)
  { id: 900101, category: "anime", title: "Sintel", year: 2010, imdbId: "tt1727587", wiki: "Sintel", genres: ["Anime", "Fantasi", "Animasi"], blenderSlug: "sintel" },
  { id: 900102, category: "anime", title: "Big Buck Bunny", year: 2008, imdbId: "tt1254207", wiki: "Big_Buck_Bunny", genres: ["Anime", "Komedi", "Animasi"], blenderSlug: "big buck bunny" },
  { id: 900103, category: "anime", title: "Elephants Dream", year: 2006, imdbId: "tt0807840", wiki: "Elephants_Dream", genres: ["Anime", "Sci-Fi", "Animasi"], blenderSlug: "elephants dream" },
  { id: 900104, category: "anime", title: "Cosmos Laundromat", year: 2015, imdbId: "tt4286240", wiki: "Cosmos_Laundromat", genres: ["Anime", "Sci-Fi", "Animasi"], blenderSlug: "cosmos laundromat" },
  { id: 900105, category: "anime", title: "Spring", year: 2019, imdbId: "tt10126434", wiki: "Spring_(2019_film)", genres: ["Anime", "Fantasi", "Animasi"], blenderSlug: "spring" },
  { id: 900106, category: "anime", title: "Sprite Fright", year: 2021, imdbId: "tt15794138", wiki: "Sprite_Fright", genres: ["Anime", "Horor", "Komedi"], blenderSlug: "sprite fright" },
  { id: 900107, category: "anime", title: "Charge", year: 2022, imdbId: "tt24587320", genres: ["Anime", "Sci-Fi", "Aksi"], blenderSlug: "charge" },
  { id: 900108, category: "anime", title: "Wing It!", year: 2023, imdbId: "tt29457913", genres: ["Anime", "Komedi", "Animasi"], blenderSlug: "wing it" },
  { id: 900109, category: "anime", title: "Coffee Run", year: 2020, imdbId: "tt12408998", genres: ["Anime", "Drama", "Animasi"], blenderSlug: "coffee run" },
  { id: 900110, category: "anime", title: "Hero", year: 2018, imdbId: "tt8278942", genres: ["Anime", "Fantasi", "Animasi"], blenderSlug: "hero" },
  { id: 900111, category: "anime", title: "Glass Half", year: 2015, imdbId: "tt5119204", genres: ["Anime", "Komedi", "Animasi"], blenderSlug: "glass half" },
  { id: 900112, category: "anime", title: "Agent 327: Operation Barbershop", year: 2017, imdbId: "tt6922110", genres: ["Anime", "Aksi", "Komedi"], blenderSlug: "agent 327" },
  { id: 900113, category: "anime", title: "Caminandes: Llamigos", year: 2016, imdbId: "tt5672410", genres: ["Anime", "Komedi", "Animasi"], blenderSlug: "llamigos" },
  { id: 900114, category: "anime", title: "Singularity", year: 2026, genres: ["Anime", "Sci-Fi", "Animasi"], blenderSlug: "singularity" },
  { id: 900118, category: "anime", title: "Momotaro: Sacred Sailors", year: 1945, imdbId: "tt0037923", kitsuQuery: "Momotarou: Umi no Shinpei", wiki: "Momotaro:_Sacred_Sailors", genres: ["Anime", "Klasik Jepang", "Sejarah"], wikimediaFile: "File:Momotaro_Sacred_Sailors_(1945,_2016_digital_restoration).webm" },
  { id: 900119, category: "anime", title: "Popeye the Sailor Meets Sindbad the Sailor", year: 1936, imdbId: "tt0028123", wiki: "Popeye_the_Sailor_Meets_Sindbad_the_Sailor", genres: ["Anime", "Petualangan", "Animasi"], wikimediaSearch: "Popeye Sindbad" },

  // FILM (Blender Live-Action + Wikimedia Commons PD Global Films + Library of Congress)
  { id: 900201, category: "film", title: "Tears of Steel", year: 2012, imdbId: "tt2285752", wiki: "Tears_of_Steel", genres: ["Film", "Sci-Fi", "Aksi"], blenderSlug: "tears of steel" },
  { id: 900202, category: "film", title: "Night of the Living Dead", year: 1968, imdbId: "tt0063350", wiki: "Night_of_the_Living_Dead", genres: ["Film", "Horor", "Klasik"], wikimediaFile: "File:Night_of_the_Living_Dead_(1968).webm" },
  { id: 900203, category: "film", title: "Nosferatu", year: 1922, imdbId: "tt0013442", wiki: "Nosferatu", genres: ["Film", "Horor", "Klasik Bisu"], wikimediaFile: "File:Nosferatu_(1922).webm" },
  { id: 900204, category: "film", title: "The Great Train Robbery", year: 1903, imdbId: "tt0000439", wiki: "The_Great_Train_Robbery_(1903_film)", genres: ["Film", "Western", "Klasik Bisu"], wikimediaSearch: "Great Train Robbery 1903" },
  { id: 900205, category: "film", title: "The Kid", year: 1921, imdbId: "tt0012349", wiki: "The_Kid_(1921_film)", genres: ["Film", "Komedi", "Drama"], wikimediaSearch: "The Kid 1921 Chaplin" },
  { id: 900206, category: "film", title: "The Cabinet of Dr. Caligari", year: 1920, imdbId: "tt0010323", wiki: "The_Cabinet_of_Dr._Caligari", genres: ["Film", "Horor", "Klasik Bisu"], wikimediaSearch: "Cabinet of Dr. Caligari" },
  { id: 900207, category: "film", title: "The General", year: 1926, imdbId: "tt0017925", wiki: "The_General_(1926_film)", genres: ["Film", "Komedi", "Klasik Bisu"], wikimediaSearch: "The General 1926 Keaton" },
  { id: 900208, category: "film", title: "Metropolis", year: 1927, imdbId: "tt0017136", wiki: "Metropolis_(1927_film)", genres: ["Film", "Sci-Fi", "Klasik Bisu"], wikimediaSearch: "Metropolis 1927" },
  { id: 900209, category: "film", title: "A Trip to the Moon", year: 1902, imdbId: "tt0000417", wiki: "A_Trip_to_the_Moon", genres: ["Film", "Sci-Fi", "Klasik Bisu"], wikimediaSearch: "Le Voyage dans la Lune 1902" },
  { id: 900210, category: "film", title: "The Phantom of the Opera", year: 1925, imdbId: "tt0016220", wiki: "The_Phantom_of_the_Opera_(1925_film)", genres: ["Film", "Horor", "Klasik Bisu"], wikimediaSearch: "Phantom of the Opera 1925" },
  { id: 900211, category: "film", title: "Charade", year: 1963, imdbId: "tt0056923", wiki: "Charade_(1963_film)", genres: ["Film", "Misteri", "Komedi"], wikimediaSearch: "Charade 1963" },
  { id: 900212, category: "film", title: "His Girl Friday", year: 1940, imdbId: "tt0032599", wiki: "His_Girl_Friday", genres: ["Film", "Komedi", "Romantis"], wikimediaSearch: "His Girl Friday 1940" },
];

async function findWikimediaByTitle(fileTitle) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(fileTitle)}&prop=imageinfo&iiprop=url|mime|dimensions&format=json`;
  const data = await fetchJson(url);
  const info = Object.values(data?.query?.pages || {})[0]?.imageinfo?.[0];
  if (!info?.url || !String(info.mime || "").startsWith("video/")) return null;
  return {
    sourceId: fileTitle,
    streamUrl: String(info.url).split("?")[0],
    streamType: "webm",
    quality: info.height ? `${info.height}p WebM` : "WebM",
    desc: "",
    backend: "commons.wikimedia.org",
  };
}

async function findWikimediaBySearch(query) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(`filetype:video ${query}`)}&gsrlimit=6&prop=imageinfo&iiprop=url|mime|size|dimensions&format=json`;
  const data = await fetchJson(url);
  const pages = Object.values(data?.query?.pages || {})
    .filter((p) => {
      const i = p.imageinfo?.[0];
      return i?.url && String(i.mime || "").startsWith("video/") && Number(i.size || 0) > 5_000_000;
    })
    .sort((a, b) => Number(b.imageinfo[0].size || 0) - Number(a.imageinfo[0].size || 0));
  const hit = pages[0];
  if (!hit) return null;
  const info = hit.imageinfo[0];
  return {
    sourceId: hit.title,
    streamUrl: String(info.url).split("?")[0],
    streamType: info.mime.includes("mp4") ? "mp4" : "webm",
    quality: info.height ? `${info.height}p WebM` : "WebM",
    desc: "",
    backend: "commons.wikimedia.org",
  };
}

async function buildCurated() {
  const blenderList = (await fetchJson("https://video.blender.org/api/v1/video-channels/blender_open_movies/videos?count=50&sort=-views"))?.data || [];
  const items = [];
  let dropped = 0;

  async function processOne(spec) {
    let s = null;
    if (spec.wikimediaFile) s = await findWikimediaByTitle(spec.wikimediaFile);
    else if (spec.wikimediaSearch) s = await findWikimediaBySearch(spec.wikimediaSearch);
    else if (spec.blenderSlug) {
      const slug = norm(spec.blenderSlug);
      const match = blenderList.find((v) => norm(v.name).includes(slug) && Number(v.duration || 0) >= 60 && !/trailer|teaser|breakdown|making|production/i.test(v.name));
      if (match) {
        const det = await fetchJson(`https://video.blender.org/api/v1/videos/${encodeURIComponent(match.uuid)}`);
        const hls = det?.streamingPlaylists?.[0]?.playlistUrl || "";
        const mp4 = det?.files?.[0]?.fileDownloadUrl || det?.files?.[0]?.fileUrl || "";
        const thumb = match.thumbnailPath?.startsWith("/") ? `https://video.blender.org${match.thumbnailPath}` : (match.thumbnailPath || "");
        if (hls || mp4) {
          s = {
            sourceId: match.uuid,
            streamUrl: hls || mp4,
            streamType: hls ? "m3u8" : "mp4",
            quality: hls ? "HLS Adaptif HD" : "HD MP4",
            desc: String(match.description || "").replace(/\s+/g, " ").trim().slice(0, 420),
            backend: "video.blender.org",
            durationMin: Math.round(Number(match.duration || 0) / 60),
            blenderThumb: thumb,
          };
        }
      }
    }
    if (!s) { console.log(`SKIP (no source): ${spec.title}`); dropped++; return; }
    const probe = await verifyVideoDecode(s.streamUrl);
    if (!probe.ok) { console.log(`SKIP (decode fail: ${probe.error}): ${spec.title}`); dropped++; return; }
    const art = await resolveArtwork({ ...spec, blenderThumb: s.blenderThumb || "" });
    items.push({
      id: spec.id,
      type: "movie",
      category: spec.category,
      title: spec.title,
      year: spec.year,
      imdb: art.imdbRating || 0,
      duration: probe.durationSec >= 60 ? `${Math.round(probe.durationSec / 60)} min` : (s.durationMin ? `${s.durationMin} min` : ""),
      description: art.description || s.desc || `${spec.title} (${spec.year})`,
      image: art.poster,
      cover: art.background || art.poster,
      genres: spec.genres,
      backend: s.backend,
      sourceId: s.sourceId,
      streamUrl: s.streamUrl,
      streamType: s.streamType,
      quality: s.quality,
      resolution: `${probe.width}x${probe.height}`,
      codec: probe.codec,
      decodeVerified: true,
    });
    console.log(`OK [${spec.category}] ${spec.title} (${spec.year}) | ${s.backend} ${probe.codec} ${probe.width}x${probe.height} | poster=${art.poster ? "OFFICIAL" : "FALLBACK"}`);
  }

  let i = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (i < CURATED_SPECS.length) await processOne(CURATED_SPECS[i++]);
  }));
  items.sort((a, b) => a.id - b.id);
  return { items, dropped };
}

function buildManifest() {
  const mk = (o) => ({ version: "3.0.0", disabled: false, supportsSearch: true, supportsStream: true, role: "playable_stream", ...o });
  return [
    // CURATED (NON-ARCHIVE)
    mk({ value: "curatedAnime", display_name: "HimeEve Kurasi · Anime & Animasi", type: "anime", sourceType: "curated_catalog", source: "himeeve_curated", baseUrl: "https://raw.githubusercontent.com/flowzyren-wq/himeeve-providers/main/curated-catalog.json", priority: 1, supportsEpisodes: false, notes: "Blender Open Movies (4K/HD HLS) & anime domain publik Wikimedia Commons." }),
    mk({ value: "curatedFilm", display_name: "HimeEve Kurasi · Film Publik & Klasik", type: "film", sourceType: "curated_catalog", source: "himeeve_curated", baseUrl: "https://raw.githubusercontent.com/flowzyren-wq/himeeve-providers/main/curated-catalog.json", priority: 1, supportsEpisodes: false, notes: "Film CC/domain publik dari Blender & Wikimedia Commons dengan poster resmi." }),

    // BLENDER (PeerTube HLS)
    mk({ value: "blenderOpenMovies", display_name: "Blender Open Movies (HD/4K HLS)", type: "anime", sourceType: "peertube_channel", origin: "https://video.blender.org", channel: "blender_open_movies", source: "verified_open", baseUrl: "https://video.blender.org/api/v1/video-channels/blender_open_movies/videos", priority: 2, supportsEpisodes: false, notes: "Film animasi CC-licensed HD/4K adaptive HLS." }),
    mk({ value: "blenderStudioChannel", display_name: "Blender Studio Shorts (HLS)", type: "anime", sourceType: "peertube_channel", origin: "https://video.blender.org", channel: "blender_studio", source: "verified_open", baseUrl: "https://video.blender.org/api/v1/video-channels/blender_studio/videos", priority: 3, supportsEpisodes: false, notes: "Film pendek resmi Blender Studio." }),

    // LIBRARY OF CONGRESS (HD H.264 MP4)
    mk({ value: "locScreeningRoom", display_name: "Library of Congress · National Screening Room", type: "film", sourceType: "loc_screening_room", query: "", source: "verified_open", baseUrl: "https://www.loc.gov/collections/national-screening-room/?fo=json&c=20", priority: 2, supportsEpisodes: false, notes: "1.295+ film arsip bersejarah resmi (MP4 H.264 HD)." }),
    mk({ value: "locAnimation", display_name: "Library of Congress · Animasi Arsip", type: "anime", sourceType: "loc_screening_room", query: "cartoon", source: "verified_open", baseUrl: "https://www.loc.gov/collections/national-screening-room/?fo=json&q=cartoon&c=20", priority: 4, supportsEpisodes: false, notes: "Arsip animasi bersejarah Library of Congress." }),

    // WIKIMEDIA COMMONS (WebM VP8/VP9/AV1)
    mk({ value: "wikimediaPdFilms", display_name: "Wikimedia Commons · Film Domain Publik", type: "film", sourceType: "wikimedia_commons", query: "Category:Videos_of_films_in_the_public_domain", source: "verified_open", baseUrl: "https://commons.wikimedia.org/w/api.php?action=query&generator=categorymembers&gcmtitle=Category:Videos_of_films_in_the_public_domain&gcmtype=file&gcmlimit=25&prop=imageinfo&iiprop=url|mime|size|dimensions&format=json", priority: 3, supportsEpisodes: false, notes: "Film domain publik global format WebM." }),
    mk({ value: "wikimediaSilentFilms", display_name: "Wikimedia Commons · Film Bisu Klasik", type: "film", sourceType: "wikimedia_commons", query: "Category:Silent_films", source: "verified_open", baseUrl: "https://commons.wikimedia.org/w/api.php?action=query&generator=categorymembers&gcmtitle=Category:Silent_films&gcmtype=file&gcmlimit=25&prop=imageinfo&iiprop=url|mime|size|dimensions&format=json", priority: 4, supportsEpisodes: false, notes: "Film bisu bersejarah Wikimedia Commons." }),

    // NASA VIDEO LIBRARY (HD MP4)
    mk({ value: "nasaIssVideo", display_name: "NASA Video · ISS & Bumi (HD)", type: "film", sourceType: "nasa_video", query: "international space station earth", source: "verified_open", baseUrl: "https://images-api.nasa.gov/search?q=international+space+station+earth&media_type=video&page_size=20", priority: 5, supportsEpisodes: false, notes: "Dokumenter & rekaman luar angkasa resmi NASA." }),
    mk({ value: "nasaMarsVideo", display_name: "NASA Video · Misi Mars (HD)", type: "film", sourceType: "nasa_video", query: "mars rover landing", source: "verified_open", baseUrl: "https://images-api.nasa.gov/search?q=mars+rover+landing&media_type=video&page_size=20", priority: 6, supportsEpisodes: false, notes: "Misi rover Mars resmi NASA." }),

    // IPTV-ORG FREE-TO-AIR LIVE TV (HTTPS .m3u8)
    mk({ value: "iptvMoviesLive", display_name: "IPTV-org · Kanal Film Live (Free-to-Air)", type: "film", sourceType: "iptv_org", origin: "", source: "verified_open", baseUrl: "https://iptv-org.github.io/api/streams.json", priority: 7, supportsEpisodes: false, notes: "Direktori siaran TV film free-to-air global (HLS LIVE)." }),
    mk({ value: "iptvAnimationLive", display_name: "IPTV-org · Kanal Animasi Live (Free-to-Air)", type: "anime", sourceType: "iptv_org", origin: "", source: "verified_open", baseUrl: "https://iptv-org.github.io/api/streams.json", priority: 7, supportsEpisodes: false, notes: "Direktori siaran TV animasi free-to-air global (HLS LIVE)." }),
    mk({ value: "iptvIndonesiaLive", display_name: "IPTV-org · Kanal Indonesia Live (Free-to-Air)", type: "film", sourceType: "iptv_org", origin: "ID", source: "verified_open", baseUrl: "https://iptv-org.github.io/api/streams.json", priority: 8, supportsEpisodes: false, notes: "Siaran TV publik free-to-air Indonesia (HLS LIVE)." }),

    // KEYLESS SUBTITLE PROVIDER (REFERENCE ENTRY)
    {
      display_name: "OpenSubtitles v3 (Keyless · ind/eng)",
      value: "openSubtitlesV3",
      version: "3.0.0",
      icon: "",
      type: "global",
      role: "subtitle_provider",
      sourceType: "stremio_subtitles",
      source: "verified_open",
      baseUrl: "https://opensubtitles-v3.strem.io",
      priority: 1,
      disabled: false,
      supportsSearch: false,
      supportsEpisodes: false,
      supportsStream: false,
      notes: "Provider subtitle UTF-8 tanpa API key (mendukung Bahasa Indonesia `ind`).",
    },

    // PLUGGABLE CUSTOM JSON TEMPLATE
    {
      display_name: "Template Provider Kustom (JSON)",
      value: "customExternalTemplate",
      version: "3.0.0",
      icon: "",
      type: "film",
      role: "playable_stream",
      sourceType: "custom_json",
      source: "user_plugin",
      baseUrl: "",
      priority: 50,
      disabled: true,
      supportsSearch: true,
      supportsEpisodes: true,
      supportsStream: true,
      notes: "Isi baseUrl HTTPS JSON dan ubah disabled=false untuk menambah provider tanpa build ulang APK.",
    },
  ];
}

(async () => {
  console.log("=== Building HimeEve v3.0.0 ZERO-ARCHIVE.ORG Catalog ===");
  const { items, dropped } = await buildCurated();
  const payload = {
    version: "3.0.0",
    archiveOrgExcluded: true,
    generatedAt: new Date().toISOString(),
    totals: {
      total: items.length,
      dropped,
      byCategory: {
        anime: items.filter((i) => i.category === "anime").length,
        film: items.filter((i) => i.category === "film").length,
        tokusatsu: items.filter((i) => i.category === "tokusatsu").length,
      },
      withOfficialPoster: items.filter((i) => i.image && i.image.startsWith("https://")).length,
      backends: [...new Set(items.map((i) => i.backend))],
    },
    items,
  };
  fs.writeFileSync(CURATED_PATH, JSON.stringify(payload, null, 2));
  const manifest = buildManifest();
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  console.log("\n=== SUMMARY ===");
  console.log(JSON.stringify(payload.totals, null, 2));
  console.log(`Manifest active playable: ${manifest.filter((m) => !m.disabled && m.role === "playable_stream").length}`);
})();
