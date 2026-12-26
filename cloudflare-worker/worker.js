/**
 * HimeEve API Gateway (Cloudflare Worker)
 * Lightweight single endpoint combining public metadata APIs (Anime, Film, Tokusatsu)
 * with automatic fallback and remote manifest delivery.
 *
 * Endpoints:
 *   GET /manifest.json              -> Dynamic provider manifest
 *   GET /catalog?category=anime     -> Trending/top catalog with automatic fallback
 *   GET /search?category=anime&q=.. -> Search with automatic fallback
 *   GET /health                     -> Quick health check
 */

const ANILIST_URL = "https://graphql.anilist.co";
const KITSU_URL = "https://kitsu.io/api/edge";
const CINEMETA_URL = "https://v3-cinemeta.strem.io";
const TVMAZE_URL = "https://api.tvmaze.com";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const DEFAULT_MANIFEST = [
  { display_name: "AniList (Anime)", value: "anilistAnime", version: "1.0.0", type: "anime", priority: 1, disabled: false },
  { display_name: "Kitsu (Anime)", value: "kitsuAnime", version: "1.0.0", type: "anime", priority: 2, disabled: false },
  { display_name: "Cinemeta (Film & Series)", value: "cinemetaFilm", version: "1.0.0", type: "film", priority: 1, disabled: false },
  { display_name: "TVMaze (Series)", value: "tvmazeSeries", version: "1.0.0", type: "film", priority: 2, disabled: false },
  { display_name: "Tokusatsu Catalog", value: "tokuCatalog", version: "1.0.0", type: "tokusatsu", priority: 1, disabled: false },
];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
  });
}

async function fetchAniList(q) {
  const query = q
    ? `query($s:String){Page(perPage:20){media(type:ANIME,search:$s,sort:SEARCH_MATCH,isAdult:false){id title{english romaji} coverImage{large}}}}`
    : `query{Page(perPage:20){media(type:ANIME,sort:TRENDING_DESC,isAdult:false){id title{english romaji} coverImage{large}}}}`;
  const res = await fetch(ANILIST_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: q ? { s: q } : {} }),
  });
  if (!res.ok) throw new Error(`AniList HTTP ${res.status}`);
  const data = await res.json();
  return (data?.data?.Page?.media || []).map((m) => ({
    title: m.title?.english || m.title?.romaji || "Untitled",
    link: `anilist:${m.id}`,
    image: m.coverImage?.large || "",
    provider: "anilistAnime",
  }));
}

async function fetchKitsu(q) {
  const url = q
    ? `${KITSU_URL}/anime?filter[text]=${encodeURIComponent(q)}&page[limit]=20`
    : `${KITSU_URL}/trending/anime?limit=20`;
  const res = await fetch(url, { headers: { Accept: "application/vnd.api+json" } });
  if (!res.ok) throw new Error(`Kitsu HTTP ${res.status}`);
  const data = await res.json();
  return (data?.data || []).map((it) => ({
    title: it.attributes?.titles?.en || it.attributes?.canonicalTitle || "Untitled",
    link: `kitsu:${it.id}`,
    image: it.attributes?.posterImage?.large || "",
    provider: "kitsuAnime",
  }));
}

async function fetchCinemeta(q) {
  const url = q
    ? `${CINEMETA_URL}/catalog/movie/top/search=${encodeURIComponent(q)}.json`
    : `${CINEMETA_URL}/catalog/movie/top.json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Cinemeta HTTP ${res.status}`);
  const data = await res.json();
  return (data?.metas || []).slice(0, 24).map((m) => ({
    title: m.name || "Untitled",
    link: `cinemeta:${m.type || "movie"}:${m.id}`,
    image: m.poster || "",
    provider: "cinemetaFilm",
  }));
}

async function fetchTvmaze(q, defaultQuery = "kamen rider") {
  const query = q || defaultQuery;
  const res = await fetch(`${TVMAZE_URL}/search/shows?q=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error(`TVMaze HTTP ${res.status}`);
  const data = await res.json();
  return (data || []).map((r) => ({
    title: r.show?.name || "Untitled",
    link: `tvmaze:${r.show?.id}`,
    image: r.show?.image?.original || r.show?.image?.medium || "",
    provider: defaultQuery === "kamen rider" && !q ? "tokuCatalog" : "tvmazeSeries",
  }));
}

async function withFallback(fns) {
  const errors = [];
  for (const [name, fn] of fns) {
    try {
      const items = await fn();
      if (Array.isArray(items) && items.length > 0) return { provider: name, items, errors };
      errors.push(`${name}: empty`);
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
    }
  }
  return { provider: null, items: [], errors };
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });
    const url = new URL(request.url);
    const category = (url.searchParams.get("category") || "anime").toLowerCase();
    const q = url.searchParams.get("q") || "";

    if (url.pathname === "/health") {
      return json({ status: "ok", service: "himeeve-gateway" });
    }
    if (url.pathname === "/manifest.json") {
      return json(DEFAULT_MANIFEST);
    }
    if (url.pathname === "/catalog" || url.pathname === "/search") {
      let chain;
      if (category === "anime") {
        chain = [
          ["anilistAnime", () => fetchAniList(q)],
          ["kitsuAnime", () => fetchKitsu(q)],
        ];
      } else if (category === "tokusatsu") {
        chain = [["tokuCatalog", () => fetchTvmaze(q, "kamen rider")]];
      } else {
        chain = [
          ["cinemetaFilm", () => fetchCinemeta(q)],
          ["tvmazeSeries", () => fetchTvmaze(q, "action")],
        ];
      }
      const result = await withFallback(chain);
      return json({ category, query: q || null, ...result }, result.items.length ? 200 : 502);
    }

    return json({ error: "Not found", endpoints: ["/health", "/manifest.json", "/catalog", "/search"] }, 404);
  },
};
