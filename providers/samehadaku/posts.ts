import { Post, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";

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
    const url = `${BASE_API}/anime/samehadaku/search?q=${encodeURIComponent(searchQuery)}&page=${page || 1}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    const list = res.data?.data?.animeList || [];
    return mapAnimeList(list, providerValue);
  } catch (err) {
    throwProviderError("samehadaku", "getSearchPosts", err);
  }
};
