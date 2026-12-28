const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const ROOT = path.join(__dirname, "..");
const MANIFEST_PATH = path.join(ROOT, "manifest.json");
const CURATED_PATH = path.join(ROOT, "curated-catalog.json");
const UA = "HimeEveCatalogBuilder/2.0 (https://github.com/flowzyren-wq/himeeve-providers)";
const TIMEOUT_MS = 12000;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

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
    } catch (e) {
      if (i === retries) return null;
      await sleep(300 * (i + 1));
    }
  }
  return null;
}

async function checkImageUrl(url) {
  if (!url || !url.startsWith("https://")) return false;
  if (/services\/img|__ia_thumb|\.webm\.jpg|\.ogv\.jpg|startup_screen/i.test(url)) return false;
  try {
    const res = await fetch(url, {
      method: "HEAD",
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return false;
    const ct = res.headers.get("content-type") || "";
    const len = Number(res.headers.get("content-length") || 0);
    return ct.startsWith("image/") && (len === 0 || len > 4000);
  } catch {
    return false;
  }
}

async function verifyVideoDecode(url) {
  if (!url || !url.startsWith("https://")) return { ok: false, error: "Invalid URL" };
  try {
    const out = await execFileAsync(
      "ffprobe",
      [
        "-v", "error",
        "-user_agent", UA,
        "-select_streams", "v:0",
        "-show_entries", "stream=codec_name,width,height",
        "-show_entries", "format=duration",
        "-of", "json",
        "-rw_timeout", "18000000",
        url,
      ],
      28000
    );
    const meta = JSON.parse(out);
    const stream = meta.streams && meta.streams[0];
    if (!stream || !stream.codec_name) return { ok: false, error: "No video stream" };
    await execFileAsync(
      "ffmpeg",
      ["-v", "error", "-user_agent", UA, "-rw_timeout", "18000000", "-i", url, "-frames:v", "1", "-f", "null", "-"],
      28000
    );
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

function normalizeTitle(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function parseYear(raw) {
  const m = String(raw || "").match(/\b(18|19|20)\d{2}\b/);
  return m ? Number(m[0]) : 0;
}

async function findArchiveItem(spec) {
  const candidates = spec.archiveIds || [];
  for (const id of candidates) {
    const meta = await fetchJson(`https://archive.org/metadata/${encodeURIComponent(id)}`);
    if (!meta || !meta.files || !Array.isArray(meta.files)) continue;
    const mp4s = meta.files
      .filter((f) => f && f.name && f.name.toLowerCase().endsWith(".mp4") && Number(f.size || 0) > 2_000_000)
      .filter((f) => !/trailer|preview|sample|promo/i.test(f.name))
      .sort((a, b) => Number(b.size || 0) - Number(a.size || 0));
    const chosen = mp4s[0];
    if (!chosen) continue;
    const encName = chosen.name.split("/").map(encodeURIComponent).join("/");
    const url = `https://archive.org/download/${encodeURIComponent(id)}/${encName}`;
    const descRaw = Array.isArray(meta.metadata?.description) ? meta.metadata.description[0] : meta.metadata?.description;
    const desc = String(descRaw || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 420);
    return { sourceId: id, streamUrl: url, streamType: "mp4", quality: chosen.height ? `${chosen.height}p MP4` : "MP4", desc, backend: "archive.org" };
  }
  // Search fallback on archive.org
  const q = `mediatype:movies AND (collection:feature_films OR collection:Film_Noir OR collection:SciFi_Horror OR collection:classic_cartoons OR collection:animationandcartoons OR collection:silent_films OR collection:classic_tv) AND title:"${spec.title}"`;
  const s = await fetchJson(`https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=year&fl[]=downloads&sort[]=downloads+desc&rows=8&output=json`);
  const docs = s?.response?.docs || [];
  const want = normalizeTitle(spec.title);
  const scored = docs
    .map((d) => {
      const t = normalizeTitle(Array.isArray(d.title) ? d.title[0] : d.title);
      const y = parseYear(Array.isArray(d.year) ? d.year[0] : d.year);
      let score = 0;
      if (t === want) score += 10;
      else if (t.includes(want)) score += 5;
      else return null;
      if (spec.year && y && Math.abs(y - spec.year) <= 2) score += 8;
      if (/trailer|review|rifftrax|mst3k|commentary|clip|excerpt/i.test(String(d.title))) score -= 12;
      if (score <= 0) return null;
      return { id: d.identifier, score, downloads: Number(d.downloads || 0) };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || b.downloads - a.downloads);

  for (const cand of scored.slice(0, 3)) {
    const meta = await fetchJson(`https://archive.org/metadata/${encodeURIComponent(cand.id)}`);
    if (!meta || !Array.isArray(meta.files)) continue;
    const mp4s = meta.files
      .filter((f) => f && f.name && f.name.toLowerCase().endsWith(".mp4") && Number(f.size || 0) > 2_000_000)
      .filter((f) => !/trailer|preview|sample|promo/i.test(f.name))
      .sort((a, b) => Number(b.size || 0) - Number(a.size || 0));
    const chosen = mp4s[0];
    if (!chosen) continue;
    const encName = chosen.name.split("/").map(encodeURIComponent).join("/");
    const url = `https://archive.org/download/${encodeURIComponent(cand.id)}/${encName}`;
    const descRaw = Array.isArray(meta.metadata?.description) ? meta.metadata.description[0] : meta.metadata?.description;
    const desc = String(descRaw || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 420);
    return { sourceId: cand.id, streamUrl: url, streamType: "mp4", quality: chosen.height ? `${chosen.height}p MP4` : "MP4", desc, backend: "archive.org" };
  }
  return null;
}

async function resolveArtwork(spec) {
  const result = { poster: "", background: "", imdbRating: 0, description: "" };

  // 1. Direct IMDb ID via Cinemeta (most accurate official poster + background + rating)
  if (spec.imdbId) {
    const kind = spec.type === "serie" ? "series" : "movie";
    const data = await fetchJson(`https://v3-cinemeta.strem.io/meta/${kind}/${spec.imdbId}.json`);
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

  // 2. Kitsu for anime if no poster yet
  if (!result.poster && spec.category === "anime" && spec.kitsuQuery !== false) {
    const q = spec.kitsuQuery || spec.title;
    const data = await fetchJson(`https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(q)}&page[limit]=5`);
    const items = data?.data || [];
    const want = normalizeTitle(q);
    const match = items.find((it) => {
      const a = it.attributes || {};
      const y = parseYear(a.startDate);
      const t1 = normalizeTitle(a.canonicalTitle);
      const t2 = normalizeTitle(a.titles?.en);
      const t3 = normalizeTitle(a.titles?.en_jp);
      const titleHit = t1.includes(want) || want.includes(t1) || t2.includes(want) || t3.includes(want);
      const yearHit = !spec.year || !y || Math.abs(y - spec.year) <= 3;
      return titleHit && yearHit;
    });
    const img = match?.attributes?.posterImage?.large || match?.attributes?.posterImage?.medium || "";
    if (img && (await checkImageUrl(img))) {
      result.poster = img;
      if (!result.description && match?.attributes?.synopsis) {
        result.description = String(match.attributes.synopsis).replace(/\s+/g, " ").trim().slice(0, 420);
      }
      if (!result.imdbRating && match?.attributes?.averageRating) {
        result.imdbRating = Math.round((Number(match.attributes.averageRating) / 10) * 10) / 10;
      }
    }
  }

  // 3. TVmaze for classic series / tokusatsu serials
  if (!result.poster && (spec.type === "serie" || spec.category === "tokusatsu")) {
    const data = await fetchJson(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(spec.title)}`);
    const arr = Array.isArray(data) ? data : [];
    const want = normalizeTitle(spec.title);
    const match = arr.find((entry) => {
      const sh = entry.show || {};
      const y = parseYear(sh.premiered);
      return normalizeTitle(sh.name) === want && (!spec.year || !y || Math.abs(y - spec.year) <= 3);
    });
    const img = match?.show?.image?.original || match?.show?.image?.medium || "";
    if (img && (await checkImageUrl(img))) {
      result.poster = img;
      if (!result.description && match?.show?.summary) {
        result.description = String(match.show.summary).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 420);
      }
    }
  }

  // 4. Wikipedia REST summary official poster (rejecting video-frame thumbs)
  if (!result.poster && spec.wiki) {
    const data = await fetchJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(spec.wiki)}`);
    const img = data?.thumbnail?.source || data?.originalimage?.source || "";
    if (img && (await checkImageUrl(img))) {
      result.poster = img;
      if (!result.description && data?.extract) {
        result.description = String(data.extract).trim().slice(0, 420);
      }
    }
  }

  // 5. Fallback strict Cinemeta search (exact title + year within ±2)
  if (!result.poster) {
    const data = await fetchJson(`https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(spec.title)}.json`);
    const want = normalizeTitle(spec.title);
    const match = (data?.metas || []).find((m) => {
      const t = normalizeTitle(m.name);
      const y = parseYear(m.releaseInfo);
      return t === want && (!spec.year || !y || Math.abs(y - spec.year) <= 2);
    });
    if (match?.poster) {
      const med = match.poster.replace("/small/", "/medium/");
      if (await checkImageUrl(med)) result.poster = med;
      else if (await checkImageUrl(match.poster)) result.poster = match.poster;
      if (!result.background && match.background && (await checkImageUrl(match.background))) result.background = match.background;
      if (!result.imdbRating && match.imdbRating) result.imdbRating = Number(match.imdbRating) || 0;
    }
  }

  // Fallback backdrop for Featured Hero cards: if no landscape background, leave empty so UI uses blurred poster backdrop
  if (!result.background && spec.blenderThumb && (await checkImageUrl(spec.blenderThumb))) {
    result.background = spec.blenderThumb;
  }

  return result;
}

// =========================================================================
// FLAGSHIP CURATED PLAYABLE TITLES (100% Legal PD / CC-Licensed)
// =========================================================================
const CURATED_SPECS = [
  // -------------------- ANIME & ANIMASI --------------------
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
  { id: 900113, category: "anime", title: "Gulliver's Travels", year: 1939, imdbId: "tt0031397", wiki: "Gulliver's_Travels_(1939_film)", genres: ["Anime", "Petualangan", "Animasi"], archiveIds: ["GulliversTravels1939", "gullivers_travels1939"] },
  { id: 900114, category: "anime", title: "Hoppity Goes to Town", year: 1941, imdbId: "tt0033925", wiki: "Mr._Bug_Goes_to_Town", genres: ["Anime", "Komedi", "Animasi"], archiveIds: ["MrBugGoesToTown", "mr_bug_goes_to_town_1941"] },
  { id: 900115, category: "anime", title: "Popeye the Sailor Meets Sindbad the Sailor", year: 1936, imdbId: "tt0028123", wiki: "Popeye_the_Sailor_Meets_Sindbad_the_Sailor", genres: ["Anime", "Petualangan", "Animasi"], archiveIds: ["popeye_the_sailor_meets_sindbad_the_sailor", "PopeyeMeetsSinbadTheSailor"] },
  { id: 900116, category: "anime", title: "Popeye Meets Ali Baba's Forty Thieves", year: 1937, imdbId: "tt0029425", wiki: "Popeye_the_Sailor_Meets_Ali_Baba's_Forty_Thieves", genres: ["Anime", "Petualangan", "Animasi"], archiveIds: ["Popeye_Meets_Ali_Babas_Forty_Thieves", "popeye_ali_baba"] },
  { id: 900117, category: "anime", title: "Superman", year: 1941, imdbId: "tt0034247", wiki: "Superman_(1941_film)", genres: ["Anime", "Sci-Fi", "Aksi"], archiveIds: ["superman_1941", "Superman_TheMadScientist"] },
  { id: 900118, category: "anime", title: "Momotaro: Sacred Sailors", year: 1945, imdbId: "tt0037923", kitsuQuery: "Momotarou: Umi no Shinpei", wiki: "Momotaro:_Sacred_Sailors", genres: ["Anime", "Klasik Jepang", "Sejarah"], wikimediaFile: "File:Momotaro_Sacred_Sailors_(1945,_2016_digital_restoration).webm" },
  { id: 900119, category: "anime", title: "The Mechanical Monsters", year: 1941, imdbId: "tt0033895", wiki: "The_Mechanical_Monsters", genres: ["Anime", "Sci-Fi", "Aksi"], archiveIds: ["Superman_TheMechanicalMonsters", "the_mechanical_monsters"] },
  { id: 900120, category: "anime", title: "Somewhere in Dreamland", year: 1936, imdbId: "tt0028286", wiki: "Somewhere_in_Dreamland", genres: ["Anime", "Fantasi", "Animasi"], archiveIds: ["SomewhereInDreamland1936"] },
  { id: 900121, category: "anime", title: "Minnie the Moocher", year: 1932, imdbId: "tt0023225", wiki: "Minnie_the_Moocher_(film)", genres: ["Anime", "Musikal", "Animasi"], archiveIds: ["bb_minnie_the_moocher", "MinnieTheMoocher"] },
  { id: 900122, category: "anime", title: "Snow-White (Betty Boop)", year: 1933, imdbId: "tt0024594", wiki: "Snow-White_(1933_film)", genres: ["Anime", "Fantasi", "Musikal"], archiveIds: ["bb_snow_white", "BettyBoopSnowWhite"] },
  { id: 900123, category: "anime", title: "The Mad Doctor", year: 1933, imdbId: "tt0024288", wiki: "The_Mad_Doctor_(1933_film)", genres: ["Anime", "Horor", "Animasi"], archiveIds: ["TheMadDoctor1933"] },
  { id: 900124, category: "anime", title: "Caminandes: Llamigos", year: 2016, imdbId: "tt5672410", genres: ["Anime", "Komedi", "Animasi"], blenderSlug: "llamigos" },
  { id: 900125, category: "anime", title: "Singularity", year: 2026, genres: ["Anime", "Sci-Fi", "Animasi"], blenderSlug: "singularity" },

  // -------------------- FILM --------------------
  { id: 900201, category: "film", title: "Night of the Living Dead", year: 1968, imdbId: "tt0063350", wiki: "Night_of_the_Living_Dead", genres: ["Film", "Horor", "Klasik"], archiveIds: ["night_of_the_living_dead", "NightOfTheLivingDead1968"] },
  { id: 900202, category: "film", title: "Nosferatu", year: 1922, imdbId: "tt0013442", wiki: "Nosferatu", genres: ["Film", "Horor", "Klasik Bisu"], archiveIds: ["nosferatu_1922", "Nosferatu"] },
  { id: 900203, category: "film", title: "Charade", year: 1963, imdbId: "tt0056923", wiki: "Charade_(1963_film)", genres: ["Film", "Misteri", "Komedi"], archiveIds: ["Charade_201511", "Charade1963", "charade_1963"] },
  { id: 900204, category: "film", title: "His Girl Friday", year: 1940, imdbId: "tt0032599", wiki: "His_Girl_Friday", genres: ["Film", "Komedi", "Romantis"], archiveIds: ["his_girl_friday", "HisGirlFriday"] },
  { id: 900205, category: "film", title: "House on Haunted Hill", year: 1959, imdbId: "tt0051744", wiki: "House_on_Haunted_Hill", genres: ["Film", "Horor", "Misteri"], archiveIds: ["house_on_haunted_hill", "HouseOnHauntedHill"] },
  { id: 900206, category: "film", title: "The Last Man on Earth", year: 1964, imdbId: "tt0058700", wiki: "The_Last_Man_on_Earth_(1964_film)", genres: ["Film", "Sci-Fi", "Horor"], archiveIds: ["the_last_man_on_earth_1964", "TheLastManOnEarth1964"] },
  { id: 900207, category: "film", title: "Carnival of Souls", year: 1962, imdbId: "tt0055830", wiki: "Carnival_of_Souls", genres: ["Film", "Horor", "Misteri"], archiveIds: ["CarnivalOfSouls", "carnival_of_souls"] },
  { id: 900208, category: "film", title: "The General", year: 1926, imdbId: "tt0017925", wiki: "The_General_(1926_film)", genres: ["Film", "Komedi", "Klasik Bisu"], archiveIds: ["TheGeneral", "the_general_1926"] },
  { id: 900209, category: "film", title: "The Cabinet of Dr. Caligari", year: 1920, imdbId: "tt0010323", wiki: "The_Cabinet_of_Dr._Caligari", genres: ["Film", "Horor", "Klasik Bisu"], archiveIds: ["TheCabinetOfDrCaligari", "das_cabinet_des_dr._caligari"] },
  { id: 900210, category: "film", title: "Metropolis", year: 1927, imdbId: "tt0017136", wiki: "Metropolis_(1927_film)", genres: ["Film", "Sci-Fi", "Klasik Bisu"], archiveIds: ["Metropolis1927", "metropolis_1927"] },
  { id: 900211, category: "film", title: "Detour", year: 1945, imdbId: "tt0037638", wiki: "Detour_(1945_film)", genres: ["Film", "Film Noir", "Kriminal"], archiveIds: ["Detour", "detour_1945"] },
  { id: 900212, category: "film", title: "D.O.A.", year: 1950, imdbId: "tt0042369", wiki: "D.O.A._(1949_film)", genres: ["Film", "Film Noir", "Misteri"], archiveIds: ["doa_1949", "DOA_1950"] },
  { id: 900213, category: "film", title: "Scarlet Street", year: 1945, imdbId: "tt0038057", wiki: "Scarlet_Street", genres: ["Film", "Film Noir", "Drama"], archiveIds: ["ScarletStreet", "scarlet_street_1945"] },
  { id: 900214, category: "film", title: "The Stranger", year: 1946, imdbId: "tt0038991", wiki: "The_Stranger_(1946_film)", genres: ["Film", "Film Noir", "Thriller"], archiveIds: ["TheStranger_0", "the_stranger_1946"] },
  { id: 900215, category: "film", title: "The Hitch-Hiker", year: 1953, imdbId: "tt0045877", wiki: "The_Hitch-Hiker", genres: ["Film", "Film Noir", "Thriller"], archiveIds: ["TheHitch-Hiker", "the_hitch-hiker_1953"] },
  { id: 900216, category: "film", title: "The Little Shop of Horrors", year: 1960, imdbId: "tt0054033", wiki: "The_Little_Shop_of_Horrors", genres: ["Film", "Komedi", "Horor"], archiveIds: ["TheLittleShopOfHorrors", "little_shop_of_horrors"] },
  { id: 900217, category: "film", title: "Plan 9 from Outer Space", year: 1957, imdbId: "tt0052077", wiki: "Plan_9_from_Outer_Space", genres: ["Film", "Sci-Fi", "Horor"], archiveIds: ["Plan9FromOuterSpace", "plan_9_from_outer_space"] },
  { id: 900218, category: "film", title: "Sherlock Jr.", year: 1924, imdbId: "tt0015324", wiki: "Sherlock_Jr.", genres: ["Film", "Komedi", "Klasik Bisu"], archiveIds: ["SherlockJr", "sherlock_jr_1924"] },
  { id: 900219, category: "film", title: "The Phantom of the Opera", year: 1925, imdbId: "tt0016220", wiki: "The_Phantom_of_the_Opera_(1925_film)", genres: ["Film", "Horor", "Klasik Bisu"], archiveIds: ["ThePhantomOfTheOpera1925", "the_phantom_of_the_opera"] },
  { id: 900220, category: "film", title: "The Kid", year: 1921, imdbId: "tt0012349", wiki: "The_Kid_(1921_film)", genres: ["Film", "Komedi", "Drama"], archiveIds: ["TheKid1921", "charlie_chaplin_the_kid"] },
  { id: 900221, category: "film", title: "Steamboat Bill, Jr.", year: 1928, imdbId: "tt0019421", wiki: "Steamboat_Bill,_Jr.", genres: ["Film", "Komedi", "Klasik Bisu"], archiveIds: ["SteamboatBillJr", "steamboat_bill_jr"] },
  { id: 900222, category: "film", title: "McLintock!", year: 1963, imdbId: "tt0057298", wiki: "McLintock!", genres: ["Film", "Western", "Komedi"], archiveIds: ["McLintock", "mclintock_1963"] },
  { id: 900223, category: "film", title: "My Man Godfrey", year: 1936, imdbId: "tt0028010", wiki: "My_Man_Godfrey", genres: ["Film", "Komedi", "Romantis"], archiveIds: ["MyManGodfrey", "my_man_godfrey_1936"] },
  { id: 900224, category: "film", title: "A Star Is Born", year: 1937, imdbId: "tt0029606", wiki: "A_Star_Is_Born_(1937_film)", genres: ["Film", "Drama", "Romantis"], archiveIds: ["AStarIsBorn1937", "a_star_is_born_1937"] },
  { id: 900225, category: "film", title: "Suddenly", year: 1954, imdbId: "tt0047542", wiki: "Suddenly_(1954_film)", genres: ["Film", "Film Noir", "Thriller"], archiveIds: ["Suddenly1954", "suddenly_1954"] },
  { id: 900226, category: "film", title: "The Red House", year: 1947, imdbId: "tt0039757", wiki: "The_Red_House_(1947_film)", genres: ["Film", "Film Noir", "Misteri"], archiveIds: ["TheRedHouse", "the_red_house_1947"] },
  { id: 900227, category: "film", title: "Kansas City Confidential", year: 1952, imdbId: "tt0044789", wiki: "Kansas_City_Confidential", genres: ["Film", "Film Noir", "Kriminal"], archiveIds: ["KansasCityConfidential", "kansas_city_confidential"] },
  { id: 900228, category: "film", title: "Cyrano de Bergerac", year: 1950, imdbId: "tt0042367", wiki: "Cyrano_de_Bergerac_(1950_film)", genres: ["Film", "Drama", "Romantis"], archiveIds: ["CyranoDeBergerac1950", "cyrano_de_bergerac"] },
  { id: 900229, category: "film", title: "Man with a Movie Camera", year: 1929, imdbId: "tt0019760", wiki: "Man_with_a_Movie_Camera", genres: ["Film", "Dokumenter", "Klasik Bisu"], archiveIds: ["ManWithAMovieCamera", "man_with_a_movie_camera_1929"] },
  { id: 900230, category: "film", title: "The Passion of Joan of Arc", year: 1928, imdbId: "tt0019254", wiki: "The_Passion_of_Joan_of_Arc", genres: ["Film", "Drama", "Klasik Bisu"], archiveIds: ["ThePassionOfJoanOfArc", "passion_of_joan_of_arc"] },
  { id: 900231, category: "film", title: "Tears of Steel", year: 2012, imdbId: "tt2285752", wiki: "Tears_of_Steel", genres: ["Film", "Sci-Fi", "Aksi"], blenderSlug: "tears of steel" },
  { id: 900232, category: "film", title: "White Zombie", year: 1932, imdbId: "tt0023694", wiki: "White_Zombie_(film)", genres: ["Film", "Horor", "Klasik"], archiveIds: ["WhiteZombie", "white_zombie_1932"] },
  { id: 900233, category: "film", title: "The 39 Steps", year: 1935, imdbId: "tt0026029", wiki: "The_39_Steps_(1935_film)", genres: ["Film", "Thriller", "Misteri"], archiveIds: ["The39Steps", "the_39_steps_1935"] },
  { id: 900234, category: "film", title: "The Lady Vanishes", year: 1938, imdbId: "tt0030341", wiki: "The_Lady_Vanishes_(1938_film)", genres: ["Film", "Misteri", "Thriller"], archiveIds: ["TheLadyVanishes1938", "the_lady_vanishes"] },
  { id: 900235, category: "film", title: "Dementia 13", year: 1963, imdbId: "tt0056983", wiki: "Dementia_13", genres: ["Film", "Horor", "Thriller"], archiveIds: ["Dementia13", "dementia_13"] },
  { id: 900236, category: "film", title: "M", year: 1931, imdbId: "tt0022100", wiki: "M_(1931_film)", genres: ["Film", "Kriminal", "Thriller"], archiveIds: ["M_1931", "M1931"] },

  // -------------------- TOKUSATSU / KAIJU / SCI-FI HERO --------------------
  { id: 900301, category: "tokusatsu", title: "Gorgo", year: 1961, imdbId: "tt0054938", wiki: "Gorgo_(film)", genres: ["Tokusatsu", "Kaiju", "Sci-Fi"], archiveIds: ["Gorgo1961", "gorgo_1961"] },
  { id: 900302, category: "tokusatsu", title: "Reptilicus", year: 1961, imdbId: "tt0056405", wiki: "Reptilicus", genres: ["Tokusatsu", "Kaiju", "Sci-Fi"], archiveIds: ["Reptilicus", "reptilicus_1961"] },
  { id: 900303, category: "tokusatsu", title: "The Giant Gila Monster", year: 1959, imdbId: "tt0052846", wiki: "The_Giant_Gila_Monster", genres: ["Tokusatsu", "Kaiju", "Horor"], archiveIds: ["TheGiantGilaMonster", "giant_gila_monster"] },
  { id: 900304, category: "tokusatsu", title: "The Killer Shrews", year: 1959, imdbId: "tt0052969", wiki: "The_Killer_Shrews", genres: ["Tokusatsu", "Kaiju", "Sci-Fi"], archiveIds: ["TheKillerShrews", "killer_shrews"] },
  { id: 900305, category: "tokusatsu", title: "The Lost World", year: 1925, imdbId: "tt0016039", wiki: "The_Lost_World_(1925_film)", genres: ["Tokusatsu", "Kaiju", "Petualangan"], archiveIds: ["TheLostWorld1925", "the_lost_world_1925"] },
  { id: 900306, category: "tokusatsu", title: "Flash Gordon", year: 1936, imdbId: "tt0027623", wiki: "Flash_Gordon_(serial)", genres: ["Tokusatsu", "Sci-Fi", "Aksi"], archiveIds: ["FlashGordon_1936", "flash_gordon_serial"] },
  { id: 900307, category: "tokusatsu", title: "The Phantom Planet", year: 1961, imdbId: "tt0055294", wiki: "The_Phantom_Planet", genres: ["Tokusatsu", "Sci-Fi", "Monster"], archiveIds: ["the-phantom-planet-full-movie-public-domain-1", "ThePhantomPlanet"] },
  { id: 900308, category: "tokusatsu", title: "Teenagers from Outer Space", year: 1959, imdbId: "tt0053337", wiki: "Teenagers_from_Outer_Space", genres: ["Tokusatsu", "Sci-Fi", "Kaiju"], archiveIds: ["TeenagersFromOuterSpace", "teenagers_from_outer_space"] },
  { id: 900309, category: "tokusatsu", title: "First Spaceship on Venus", year: 1960, imdbId: "tt0053250", wiki: "First_Spaceship_on_Venus", genres: ["Tokusatsu", "Sci-Fi", "Petualangan"], archiveIds: ["FirstSpaceshipOnVenus", "first_spaceship_on_venus"] },
  { id: 900310, category: "tokusatsu", title: "Attack of the Giant Leeches", year: 1959, imdbId: "tt0052587", wiki: "Attack_of_the_Giant_Leeches", genres: ["Tokusatsu", "Kaiju", "Horor"], archiveIds: ["AttackOfTheGiantLeeches", "attack_of_the_giant_leeches"] },
  { id: 900311, category: "tokusatsu", title: "The Wasp Woman", year: 1959, imdbId: "tt0054462", wiki: "The_Wasp_Woman", genres: ["Tokusatsu", "Monster", "Sci-Fi"], archiveIds: ["TheWaspWoman", "wasp_woman"] },
  { id: 900312, category: "tokusatsu", title: "The Hideous Sun Demon", year: 1958, imdbId: "tt0052888", wiki: "The_Hideous_Sun_Demon", genres: ["Tokusatsu", "Monster", "Sci-Fi"], archiveIds: ["TheHideousSunDemon", "hideous_sun_demon"] },
  { id: 900313, category: "tokusatsu", title: "The Incredible Petrified World", year: 1957, imdbId: "tt0050540", wiki: "The_Incredible_Petrified_World", genres: ["Tokusatsu", "Sci-Fi", "Petualangan"], archiveIds: ["TheIncrediblePetrifiedWorld", "incredible_petrified_world"] },
  { id: 900314, category: "tokusatsu", title: "Radar Men from the Moon", year: 1952, imdbId: "tt0045066", wiki: "Radar_Men_from_the_Moon", genres: ["Tokusatsu", "Hero", "Sci-Fi"], archiveIds: ["RadarMenFromTheMoon", "radar_men_from_the_moon"] },
  { id: 900315, category: "tokusatsu", title: "King of the Rocket Men", year: 1949, imdbId: "tt0041551", wiki: "King_of_the_Rocket_Men", genres: ["Tokusatsu", "Hero", "Sci-Fi"], archiveIds: ["KingOfTheRocketMen", "king_of_the_rocket_men"] },
  { id: 900316, category: "tokusatsu", title: "The Monster Maker", year: 1944, imdbId: "tt0037095", wiki: "The_Monster_Maker", genres: ["Tokusatsu", "Monster", "Horor"], archiveIds: ["TheMonsterMaker", "the_monster_maker"] },
  { id: 900317, category: "tokusatsu", title: "The Devil Bat", year: 1940, imdbId: "tt0032390", wiki: "The_Devil_Bat", genres: ["Tokusatsu", "Monster", "Horor"], archiveIds: ["TheDevilBat", "the_devil_bat"] },
  { id: 900318, category: "tokusatsu", title: "The Giant Claw", year: 1957, imdbId: "tt0050432", wiki: "The_Giant_Claw", genres: ["Tokusatsu", "Kaiju", "Sci-Fi"], archiveIds: ["TheGiantClaw", "the_giant_claw"] },
  { id: 900319, category: "tokusatsu", title: "Assignment Outer Space", year: 1960, imdbId: "tt0053611", wiki: "Assignment:_Outer_Space", genres: ["Tokusatsu", "Sci-Fi", "Aksi"], archiveIds: ["AssignmentOuterSpace", "assignment_outer_space"] },
  { id: 900320, category: "tokusatsu", title: "The Brain That Wouldn't Die", year: 1962, imdbId: "tt0052646", wiki: "The_Brain_That_Wouldn't_Die", genres: ["Tokusatsu", "Sci-Fi", "Horor"], archiveIds: ["TheBrainThatWouldntDie", "the_brain_that_wouldnt_die"] },
];

async function findWikimediaFile(fileTitle) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(fileTitle)}&prop=imageinfo&iiprop=url|mime|dimensions&format=json`;
  const data = await fetchJson(url);
  const pages = Object.values(data?.query?.pages || {});
  const info = pages[0]?.imageinfo?.[0];
  if (!info || !info.url || !String(info.mime || "").startsWith("video/")) return null;
  const cleanUrl = String(info.url).split("?")[0];
  return {
    sourceId: fileTitle,
    streamUrl: cleanUrl,
    streamType: "webm",
    quality: info.height ? `${info.height}p WebM` : "WebM",
    desc: "",
    backend: "commons.wikimedia.org",
  };
}

async function buildCuratedCatalog() {
  const blenderListRes = await fetchJson("https://video.blender.org/api/v1/video-channels/blender_open_movies/videos?count=50&sort=-views");
  const blenderVideos = blenderListRes?.data || [];

  const out = [];
  let passed = 0;
  let dropped = 0;
  let cursor = 0;
  const CONCURRENCY = 6;

  async function processOne(spec) {
    let streamInfo = null;
    if (spec.wikimediaFile) {
      streamInfo = await findWikimediaFile(spec.wikimediaFile);
    } else if (spec.blenderSlug) {
      const slug = normalizeTitle(spec.blenderSlug);
      const match = blenderVideos.find((v) => {
        const n = normalizeTitle(v.name);
        return n.includes(slug) && Number(v.duration || 0) >= 60 && !/trailer|teaser|breakdown|making|production/i.test(v.name);
      });
      if (match) {
        const det = await fetchJson(`https://video.blender.org/api/v1/videos/${encodeURIComponent(match.uuid)}`);
        const hls = det?.streamingPlaylists?.[0]?.playlistUrl || "";
        const mp4 = det?.files?.[0]?.fileDownloadUrl || det?.files?.[0]?.fileUrl || "";
        const thumbPath = match.thumbnailPath || "";
        const thumb = thumbPath.startsWith("/") ? `https://video.blender.org${thumbPath}` : thumbPath;
        if (hls || mp4) {
          streamInfo = {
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
    } else {
      streamInfo = await findArchiveItem(spec);
    }

    if (!streamInfo) {
      console.log(`SKIP (no source): ${spec.title}`);
      dropped++;
      return;
    }

    const probe = await verifyVideoDecode(streamInfo.streamUrl);
    if (!probe.ok) {
      console.log(`SKIP (decode fail: ${probe.error}): ${spec.title}`);
      dropped++;
      return;
    }

    const art = await resolveArtwork({ ...spec, blenderThumb: streamInfo.blenderThumb || "" });
    const durationStr = probe.durationSec >= 60 ? `${Math.round(probe.durationSec / 60)} min` : (streamInfo.durationMin ? `${streamInfo.durationMin} min` : "");

    out.push({
      id: spec.id,
      type: spec.type || "movie",
      category: spec.category,
      title: spec.title,
      year: spec.year,
      imdb: art.imdbRating || 0,
      duration: durationStr,
      description: art.description || streamInfo.desc || `${spec.title} (${spec.year})`,
      image: art.poster,
      cover: art.background || art.poster,
      genres: spec.genres,
      backend: streamInfo.backend,
      sourceId: streamInfo.sourceId,
      streamUrl: streamInfo.streamUrl,
      streamType: streamInfo.streamType,
      quality: streamInfo.quality,
      resolution: `${probe.width}x${probe.height}`,
      codec: probe.codec,
      decodeVerified: true,
    });
    passed++;
    console.log(`OK [${spec.category}] ${spec.title} (${spec.year}) | ${streamInfo.backend} ${probe.codec} ${probe.width}x${probe.height} | poster=${art.poster ? "OFFICIAL" : "FALLBACK"}`);
  }

  async function worker() {
    while (cursor < CURATED_SPECS.length) {
      const spec = CURATED_SPECS[cursor++];
      await processOne(spec);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  out.sort((a, b) => a.id - b.id);
  return { items: out, passed, dropped };
}

function buildModularManifest() {
  const mk = (obj) => ({ version: "2.0.0", disabled: false, supportsSearch: true, supportsStream: true, role: "playable_stream", ...obj });

  return [
    // ==================== FLAGSHIP CURATED (INSTANT + OFFICIAL POSTERS) ====================
    mk({
      value: "curatedAnime",
      display_name: "HimeEve Kurasi · Anime & Animasi (Official Posters)",
      type: "anime",
      sourceType: "curated_catalog",
      source: "himeeve_curated",
      baseUrl: "https://raw.githubusercontent.com/flowzyren-wq/himeeve-providers/main/curated-catalog.json",
      priority: 1,
      supportsEpisodes: false,
      notes: "Flagship Anime & Animasi terkurasi dengan poster resmi & stream terverifikasi ffprobe/ffmpeg.",
    }),
    mk({
      value: "curatedFilm",
      display_name: "HimeEve Kurasi · Film Klasik Dunia (Official Posters)",
      type: "film",
      sourceType: "curated_catalog",
      source: "himeeve_curated",
      baseUrl: "https://raw.githubusercontent.com/flowzyren-wq/himeeve-providers/main/curated-catalog.json",
      priority: 1,
      supportsEpisodes: false,
      notes: "Flagship Film klasik global terkurasi dengan poster resmi & stream terverifikasi ffprobe/ffmpeg.",
    }),
    mk({
      value: "curatedTokusatsu",
      display_name: "HimeEve Kurasi · Tokusatsu & Kaiju (Official Posters)",
      type: "tokusatsu",
      sourceType: "curated_catalog",
      source: "himeeve_curated",
      baseUrl: "https://raw.githubusercontent.com/flowzyren-wq/himeeve-providers/main/curated-catalog.json",
      priority: 1,
      supportsEpisodes: false,
      notes: "Flagship Kaiju, monster raksasa & sci-fi hero serial terkurasi dengan poster resmi.",
    }),

    // ==================== BACKEND 1: BLENDER OPEN MOVIES (HD/4K HLS) ====================
    mk({
      value: "blenderOpenMovies",
      display_name: "Blender Open Movies (HD/4K HLS)",
      type: "anime",
      sourceType: "peertube_channel",
      origin: "https://video.blender.org",
      channel: "blender_open_movies",
      source: "verified_open",
      baseUrl: "https://video.blender.org/api/v1/video-channels/blender_open_movies/videos",
      priority: 2,
      supportsEpisodes: false,
      notes: "Film animasi CC-licensed HD/4K dengan adaptive HLS.",
    }),
    mk({
      value: "blenderStudioChannel",
      display_name: "Blender Studio Shorts (HLS)",
      type: "anime",
      sourceType: "peertube_channel",
      origin: "https://video.blender.org",
      channel: "blender_studio",
      source: "verified_open",
      baseUrl: "https://video.blender.org/api/v1/video-channels/blender_studio/videos",
      priority: 3,
      supportsEpisodes: false,
      notes: "Koleksi film pendek dan produksi resmi Blender Studio.",
    }),

    // ==================== BACKEND 2: LIBRARY OF CONGRESS (HD MP4) ====================
    mk({
      value: "locScreeningRoom",
      display_name: "Library of Congress · National Screening Room",
      type: "film",
      sourceType: "loc_screening_room",
      query: "",
      source: "verified_open",
      baseUrl: "https://www.loc.gov/collections/national-screening-room/?fo=json&c=20",
      priority: 2,
      supportsEpisodes: false,
      notes: "1.295+ film bersejarah & dokumenter resmi Library of Congress (MP4 H.264 HD).",
    }),
    mk({
      value: "locAnimation",
      display_name: "Library of Congress · Animasi & Kartun Arsip",
      type: "anime",
      sourceType: "loc_screening_room",
      query: "animation OR cartoon",
      source: "verified_open",
      baseUrl: "https://www.loc.gov/collections/national-screening-room/?fo=json&q=cartoon&c=20",
      priority: 4,
      supportsEpisodes: false,
      notes: "Koleksi animasi dan kartun bersejarah Library of Congress.",
    }),

    // ==================== BACKEND 3: WIKIMEDIA COMMONS (WebM VP9/VP8) ====================
    mk({
      value: "wikimediaPdFilms",
      display_name: "Wikimedia Commons · Film Domain Publik (WebM)",
      type: "film",
      sourceType: "wikimedia_commons",
      query: "Category:Videos_of_films_in_the_public_domain",
      source: "verified_open",
      baseUrl: "https://commons.wikimedia.org/w/api.php?action=query&generator=categorymembers&gcmtitle=Category:Videos_of_films_in_the_public_domain&gcmtype=file&gcmlimit=25&prop=imageinfo&iiprop=url|mime|size|dimensions&format=json",
      priority: 3,
      supportsEpisodes: false,
      notes: "Film domain publik global dari Wikimedia Commons (WebM VP9/VP8).",
    }),
    mk({
      value: "wikimediaSilentFilms",
      display_name: "Wikimedia Commons · Film Bisu & Klasik (WebM)",
      type: "film",
      sourceType: "wikimedia_commons",
      query: "Category:Silent_films",
      source: "verified_open",
      baseUrl: "https://commons.wikimedia.org/w/api.php?action=query&generator=categorymembers&gcmtitle=Category:Silent_films&gcmtype=file&gcmlimit=25&prop=imageinfo&iiprop=url|mime|size|dimensions&format=json",
      priority: 5,
      supportsEpisodes: false,
      notes: "Arsip film bisu bersejarah Wikimedia Commons.",
    }),

    // ==================== BACKEND 4: NASA VIDEO LIBRARY (HD MP4) ====================
    mk({
      value: "nasaIssVideo",
      display_name: "NASA Video Library · ISS & Bumi (HD)",
      type: "film",
      sourceType: "nasa_video",
      query: "international space station earth",
      source: "verified_open",
      baseUrl: "https://images-api.nasa.gov/search?q=international+space+station+earth&media_type=video&page_size=20",
      priority: 4,
      supportsEpisodes: false,
      notes: "Dokumenter & rekaman HD luar angkasa resmi NASA.",
    }),
    mk({
      value: "nasaMarsVideo",
      display_name: "NASA Video Library · Mars & Exoplanet",
      type: "film",
      sourceType: "nasa_video",
      query: "mars rover landing",
      source: "verified_open",
      baseUrl: "https://images-api.nasa.gov/search?q=mars+rover+landing&media_type=video&page_size=20",
      priority: 6,
      supportsEpisodes: false,
      notes: "Misi rover Mars resmi NASA dalam HD MP4.",
    }),

    // ==================== BACKEND 5: INTERNET ARCHIVE (CURATED, NON-SPAM) ====================
    mk({
      value: "archiveJapaneseAnime",
      display_name: "Internet Archive · Anime Jepang Awal (Pre-1946)",
      type: "anime",
      sourceType: "archive_org",
      query: 'mediatype:movies AND year:[1915 TO 1946] AND (subject:"japanese animation" OR subject:"anime" OR title:Momotaro OR title:Namakura)',
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 5,
      supportsEpisodes: false,
      notes: "Anime Jepang klasik domain publik.",
    }),
    mk({
      value: "archiveClassicCartoons",
      display_name: "Internet Archive · Kartun Klasik (Fleischer/PD)",
      type: "anime",
      sourceType: "archive_org",
      query: "mediatype:movies AND collection:classic_cartoons AND downloads:[5000 TO *]",
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 6,
      supportsEpisodes: false,
      notes: "Koleksi kartun klasik domain publik.",
    }),
    mk({
      value: "archiveAnimatedFeatures",
      display_name: "Internet Archive · Animasi Panjang & Anthology",
      type: "anime",
      sourceType: "archive_org",
      query: "mediatype:movies AND (collection:feature_films OR collection:animationandcartoons) AND subject:(animation OR cartoon) AND downloads:[5000 TO *]",
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 7,
      supportsEpisodes: false,
      notes: "Film animasi panjang & antologi klasik.",
    }),
    mk({
      value: "archiveStopMotion",
      display_name: "Internet Archive · Stop-Motion & Clay",
      type: "anime",
      sourceType: "archive_org",
      query: 'mediatype:movies AND (subject:"stop motion" OR title:Gumby) AND downloads:[500 TO *]',
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 8,
      supportsEpisodes: false,
      notes: "Animasi stop-motion dan clay klasik.",
    }),

    mk({
      value: "archiveFeatureFilms",
      display_name: "Internet Archive · Feature Films Populer",
      type: "film",
      sourceType: "archive_org",
      query: "mediatype:movies AND collection:feature_films AND downloads:[100000 TO *]",
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 7,
      supportsEpisodes: false,
      notes: "Film layar lebar domain publik terpopuler.",
    }),
    mk({
      value: "archiveFilmNoir",
      display_name: "Internet Archive · Film Noir Klasik",
      type: "film",
      sourceType: "archive_org",
      query: "mediatype:movies AND collection:Film_Noir AND downloads:[10000 TO *]",
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 8,
      supportsEpisodes: false,
      notes: "Film noir kriminal & detektif klasik.",
    }),
    mk({
      value: "archiveSciFiHorror",
      display_name: "Internet Archive · Sci-Fi & Horor",
      type: "film",
      sourceType: "archive_org",
      query: "mediatype:movies AND collection:SciFi_Horror AND downloads:[10000 TO *]",
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 9,
      supportsEpisodes: false,
      notes: "Film Sci-Fi & horor domain publik.",
    }),
    mk({
      value: "archiveComedy",
      display_name: "Internet Archive · Komedi Klasik",
      type: "film",
      sourceType: "archive_org",
      query: "mediatype:movies AND collection:feature_films AND subject:comedy AND downloads:[10000 TO *]",
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 10,
      supportsEpisodes: false,
      notes: "Film komedi klasik lintas dekade.",
    }),
    mk({
      value: "archiveDrama",
      display_name: "Internet Archive · Drama Klasik",
      type: "film",
      sourceType: "archive_org",
      query: "mediatype:movies AND collection:feature_films AND subject:drama AND downloads:[10000 TO *]",
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 11,
      supportsEpisodes: false,
      notes: "Film drama klasik lintas negara.",
    }),
    mk({
      value: "archiveWestern",
      display_name: "Internet Archive · Western Klasik",
      type: "film",
      sourceType: "archive_org",
      query: "mediatype:movies AND collection:feature_films AND subject:western AND downloads:[10000 TO *]",
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 12,
      supportsEpisodes: false,
      notes: "Film koboi & western klasik.",
    }),
    mk({
      value: "archiveDocumentary",
      display_name: "Internet Archive · Dokumenter Dunia",
      type: "film",
      sourceType: "archive_org",
      query: "mediatype:movies AND collection:feature_films AND subject:documentary AND downloads:[3000 TO *]",
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 13,
      supportsEpisodes: false,
      notes: "Film dokumenter bersejarah dan budaya dunia.",
    }),

    mk({
      value: "archivePdKaiju",
      display_name: "Internet Archive · Kaiju & Monster Klasik",
      type: "tokusatsu",
      sourceType: "archive_org",
      query: "mediatype:movies AND collection:(feature_films OR SciFi_Horror) AND (title:monster OR title:shrews OR title:gila OR title:reptilicus OR title:gorgo) AND downloads:[2000 TO *]",
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 2,
      supportsEpisodes: false,
      notes: "Film kaiju dan monster raksasa domain publik.",
    }),
    mk({
      value: "archiveSciFiSerials",
      display_name: "Internet Archive · Serial Sci-Fi & Hero",
      type: "tokusatsu",
      sourceType: "archive_org",
      query: 'mediatype:movies AND (title:"Flash Gordon" OR title:"Commando Cody" OR title:"Purple Monster" OR title:"Radar Men" OR title:"Rocket Men") AND downloads:[2000 TO *]',
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 3,
      supportsEpisodes: true,
      notes: "Serial pahlawan sci-fi retro klasik.",
    }),
    mk({
      value: "archiveCliffhangers",
      display_name: "Internet Archive · Serial Aksi & Cliffhanger",
      type: "tokusatsu",
      sourceType: "archive_org",
      query: 'mediatype:movies AND collection:classic_tv AND (subject:"science fiction" OR title:"Space Patrol" OR title:"Captain Video" OR title:"Rocky Jones") AND downloads:[500 TO *]',
      source: "verified_open",
      baseUrl: "https://archive.org/advancedsearch.php",
      priority: 5,
      supportsEpisodes: true,
      notes: "Serial aksi & sci-fi klasik televisi.",
    }),

    // ==================== PLUGGABLE TEMPLATE (DISABLED UNTIL USER ADDS ENDPOINT) ====================
    {
      display_name: "Template Provider Kustom (JSON / Stremio-style)",
      value: "customExternalTemplate",
      version: "2.0.0",
      icon: "",
      type: "film",
      role: "custom_plugin",
      sourceType: "custom_json",
      source: "user_plugin",
      baseUrl: "",
      disabled: true,
      supportsSearch: true,
      supportsEpisodes: true,
      supportsStream: true,
      notes: "Duplikasi entri ini di manifest.json untuk menambah provider JSON atau endpoint katalog/stream milik sendiri tanpa build ulang APK.",
    },
  ];
}

(async () => {
  console.log("=== Building HimeEve v2.0.0 Curated Catalog (real ffprobe+ffmpeg decode + official portrait posters) ===");
  const { items, passed, dropped } = await buildCuratedCatalog();

  const summary = {
    version: "2.0.0",
    generatedAt: new Date().toISOString(),
    totals: {
      total: items.length,
      passed,
      dropped,
      byCategory: {
        anime: items.filter((i) => i.category === "anime").length,
        film: items.filter((i) => i.category === "film").length,
        tokusatsu: items.filter((i) => i.category === "tokusatsu").length,
      },
      withOfficialPoster: items.filter((i) => i.image && i.image.startsWith("https://")).length,
      fallbackPoster: items.filter((i) => !i.image).length,
      backends: [...new Set(items.map((i) => i.backend))],
    },
    items,
  };

  fs.writeFileSync(CURATED_PATH, JSON.stringify(summary, null, 2));
  const manifest = buildModularManifest();
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));

  console.log("\n=== SUMMARY ===");
  console.log(JSON.stringify(summary.totals, null, 2));
  console.log(`Manifest written: ${manifest.filter((m) => !m.disabled).length} active modular providers across 6 provider types.`);
})();
