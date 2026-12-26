import { Post, ProviderContext } from "../types";

const BASE = "https://api.tvmaze.com";

function mapShow(show: any, providerValue: string): Post {
  return {
    title: show.name || "Untitled",
    link: `tvmaze:${show.id}`,
    image: show.image?.original || show.image?.medium || "",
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
    if (!filter || filter === "popular") {
      const res = await providerContext.axios.get(`${BASE}/shows?page=${Math.max(0, (page || 1) - 1)}`, { timeout: 10000, signal });
      return (res.data || []).slice(0, 24).map((s: any) => mapShow(s, providerValue));
    }
    const res = await providerContext.axios.get(`${BASE}/search/shows?q=${encodeURIComponent(filter)}`, { timeout: 10000, signal });
    return (res.data || []).map((r: any) => mapShow(r.show, providerValue));
  } catch (err) {
    console.error("[tvmazeSeries.getPosts]", (err as Error).message);
    return [];
  }
}

export async function getSearchPosts({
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
    const res = await providerContext.axios.get(`${BASE}/search/shows?q=${encodeURIComponent(searchQuery)}`, { timeout: 10000, signal });
    return (res.data || []).map((r: any) => mapShow(r.show, providerValue));
  } catch (err) {
    console.error("[tvmazeSeries.getSearchPosts]", (err as Error).message);
    return [];
  }
}
