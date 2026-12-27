import { Post, ProviderContext } from "../types";

const BASE = "https://shikimori.one";

export async function getPosts({
  filter,
  page = 1,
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
    const order = ["popularity", "ranked", "aired_on"].includes(filter) ? filter : "popularity";
    const url = `${BASE}/api/animes?limit=20&page=${page}&order=${encodeURIComponent(order)}`;
    const res = await providerContext.axios.get(url, {
      signal,
      headers: { "User-Agent": "HimeEve/1.0" },
    });
    const list = Array.isArray(res.data) ? res.data : [];
    return list.map((item: any) => ({
      title: item.name || item.russian || "Untitled",
      link: `shikimori:${item.id}`,
      image: item.image?.original ? `${BASE}${item.image.original}` : "",
    }));
  } catch (err) {
    console.error("[shikimoriAnime.getPosts]", err instanceof Error ? err.message : err);
    return [];
  }
}

export async function getSearchPosts({
  searchQuery,
  page = 1,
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
    const url = `${BASE}/api/animes?limit=15&page=${page}&search=${encodeURIComponent(searchQuery)}`;
    const res = await providerContext.axios.get(url, {
      signal,
      headers: { "User-Agent": "HimeEve/1.0" },
    });
    const list = Array.isArray(res.data) ? res.data : [];
    return list.map((item: any) => ({
      title: item.name || item.russian || "Untitled",
      link: `shikimori:${item.id}`,
      image: item.image?.original ? `${BASE}${item.image.original}` : "",
    }));
  } catch (err) {
    console.error("[shikimoriAnime.getSearchPosts]", err instanceof Error ? err.message : err);
    return [];
  }
}
