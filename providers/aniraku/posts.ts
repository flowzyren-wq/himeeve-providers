import { Post, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";
const ANIMEGG_BASE = "https://www.animegg.org";

function mapAnimeList(list: any[], providerValue: string): Post[] {
  return (list || [])
    .filter((item) => item && (item.title || item.animeId))
    .map((item) => ({
      title: String(item.title || "Untitled").trim(),
      link: item.animeId
        ? `${BASE_API}/anime/anime/${item.animeId}`
        : `${BASE_API}${item.href || ""}`,
      image: item.poster || "",
      provider: providerValue || "aniraku",
    }));
}

async function searchAnimeGG(query: string, axios: any, commonHeaders: any, signal: AbortSignal): Promise<Post[]> {
  try {
    const res = await axios.get(`${ANIMEGG_BASE}/search/?q=${encodeURIComponent(query)}`, {
      headers: { ...commonHeaders, Referer: `${ANIMEGG_BASE}/` },
      signal,
      timeout: 10000,
    });
    const html = typeof res.data === "string" ? res.data : "";
    const out: Post[] = [];
    const seen = new Set<string>();
    const re = /href="(\/series\/[^"]+)"[^>]*>(?:[^<]|<(?!\/a>))*?(?:src="([^"]+)"[^>]*>)?/gi;
    for (const m of html.matchAll(/<a[^>]+href="(\/series\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const path = m[1];
      if (seen.has(path)) continue;
      seen.add(path);
      const inner = m[2];
      const title = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || path.replace("/series/", "").replace(/-/g, " ");
      if (!title || title.length < 2) continue;
      const imgMatch = inner.match(/src="(https?:\/\/[^"]+)"/i);
      out.push({
        title,
        link: `${ANIMEGG_BASE}${path}`,
        image: imgMatch ? imgMatch[1] : "",
        provider: "aniraku",
      });
      if (out.length >= 10) break;
    }
    void re;
    return out;
  } catch {
    return [];
  }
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
    const path = filter || "/anime/ongoing-anime";
    const sep = path.includes("?") ? "&" : "?";
    const url = `${BASE_API}${path}${sep}page=${page || 1}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    const list =
      res.data?.data?.animeList ||
      res.data?.data?.ongoing?.animeList ||
      res.data?.data?.completed?.animeList ||
      [];
    return mapAnimeList(list, providerValue);
  } catch (err) {
    throwProviderError("aniraku", "getPosts", err);
  }
};

export const getSearchPosts = async function ({
  searchQuery,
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
    const [otakuRes, eggList] = await Promise.all([
      axios
        .get(`${BASE_API}/anime/search/${encodeURIComponent(searchQuery)}`, {
          headers: commonHeaders,
          signal,
          timeout: 12000,
        })
        .catch(() => null),
      searchAnimeGG(searchQuery, axios, commonHeaders, signal),
    ]);
    const list = otakuRes?.data?.data?.animeList || [];
    return [...mapAnimeList(list, providerValue), ...eggList];
  } catch (err) {
    throwProviderError("aniraku", "getSearchPosts", err);
  }
};
