import { Post, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";

const ALIAS_MAP: Record<string, string[]> = {
  "attack on titan": ["shingeki no kyojin", "shingeki"],
  "your name": ["kimi no na wa"],
  "demon slayer": ["kimetsu no yaiba", "kimetsu"],
  "my hero academia": ["boku no hero academia", "hero academia"],
  "spirited away": ["sen to chihiro"],
  "fullmetal alchemist": ["hagane no renkinjutsushi", "fullmetal"],
  "a silent voice": ["koe no katachi"],
  "weathering with you": ["tenki no ko"],
  "suzume": ["suzume no tojimari"],
  "jujutsu": ["jujutsu kaisen"],
};

function mapAnimeList(list: any[], providerValue: string): Post[] {
  return (list || [])
    .filter((item) => item && (item.title || item.animeId))
    .map((item) => ({
      title: String(item.title || "Untitled").trim(),
      link: item.animeId
        ? `${BASE_API}/anime/samehadaku/anime/${item.animeId}`
        : `${BASE_API}${item.href || ""}`,
      image: item.poster || "",
      provider: providerValue || "samehadaku",
    }));
}

export const getPosts = async function ({
  filter,
  page,
  providerValue,
  signal,
  providerContext,
}: {
  filter: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  try {
    const { axios, commonHeaders } = providerContext;
    const path = filter || "/anime/samehadaku/recent";
    const sep = path.includes("?") ? "&" : "?";
    const url = `${BASE_API}${path}${sep}page=${page || 1}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    const list = res.data?.data?.animeList || res.data?.data?.recent?.animeList || [];
    return mapAnimeList(list, providerValue);
  } catch (err) {
    throwProviderError("samehadaku", "getPosts", err);
  }
};

export const getSearchPosts = async function ({
  searchQuery,
  page,
  providerValue,
  signal,
  providerContext,
}: {
  searchQuery: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  try {
    const { axios, commonHeaders } = providerContext;
    const clean = searchQuery.trim();
    const candidates = [clean];
    const lowered = clean.toLowerCase();
    for (const [k, aliases] of Object.entries(ALIAS_MAP)) {
      if (lowered.includes(k)) candidates.push(...aliases);
    }

    for (const q of candidates) {
      try {
        const url = `${BASE_API}/anime/samehadaku/search?q=${encodeURIComponent(q)}&page=${page || 1}`;
        const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 10000 });
        const list = res.data?.data?.animeList || [];
        if (list.length > 0) return mapAnimeList(list, providerValue);
      } catch {}
    }

    // Fallback: search full /anime/samehadaku/list index (~800 titles) when search?q throws 500 or misses
    const listRes = await axios.get(`${BASE_API}/anime/samehadaku/list`, {
      headers: commonHeaders,
      signal,
      timeout: 12000,
    });
    const sections = listRes.data?.data?.list || [];
    const tokens = candidates
      .flatMap((c) => c.toLowerCase().split(/\s+/))
      .filter((t) => t.length >= 2);
    const matched: Post[] = [];
    for (const sec of sections) {
      for (const item of sec.animeList || []) {
        const hay = `${item.title || ""} ${item.animeId || ""}`.toLowerCase();
        if (tokens.some((t) => hay.includes(t))) {
          matched.push({
            title: String(item.title || "Untitled").trim(),
            link: `${BASE_API}/anime/samehadaku/anime/${item.animeId}`,
            image: item.poster || "",
            provider: providerValue || "samehadaku",
          });
        }
        if (matched.length >= 20) break;
      }
      if (matched.length >= 20) break;
    }
    return matched;
  } catch (err) {
    throwProviderError("samehadaku", "getSearchPosts", err);
  }
};
