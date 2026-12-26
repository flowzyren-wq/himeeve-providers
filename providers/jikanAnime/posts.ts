import { Post, ProviderContext } from "../types";

const BASE = "https://api.jikan.moe/v4";

function mapPost(item: any, providerValue: string): Post {
  return {
    title: item.title_english || item.title || "Untitled",
    link: `jikan:${item.mal_id}`,
    image: item.images?.webp?.large_image_url || item.images?.jpg?.large_image_url || "",
    provider: providerValue,
  };
}

export async function getPosts({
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
    const isPath = filter.startsWith("/");
    const url = isPath
      ? `${BASE}${filter}?page=${page || 1}&limit=20`
      : `${BASE}/anime?genres=${encodeURIComponent(filter)}&order_by=score&sort=desc&page=${page || 1}&limit=20`;
    const res = await providerContext.axios.get(url, { timeout: 8000, signal });
    return (res.data?.data || []).map((it: any) => mapPost(it, providerValue));
  } catch (err) {
    console.error("[jikanAnime.getPosts]", (err as Error).message);
    return [];
  }
}

export async function getSearchPosts({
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
    const url = `${BASE}/anime?q=${encodeURIComponent(searchQuery)}&page=${page || 1}&limit=20`;
    const res = await providerContext.axios.get(url, { timeout: 8000, signal });
    return (res.data?.data || []).map((it: any) => mapPost(it, providerValue));
  } catch (err) {
    console.error("[jikanAnime.getSearchPosts]", (err as Error).message);
    return [];
  }
}
