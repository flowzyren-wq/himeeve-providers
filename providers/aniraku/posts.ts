import { Post, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";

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
    const url = `${BASE_API}/anime/search/${encodeURIComponent(searchQuery)}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    const list = res.data?.data?.animeList || [];
    return mapAnimeList(list, providerValue);
  } catch (err) {
    throwProviderError("aniraku", "getSearchPosts", err);
  }
};
