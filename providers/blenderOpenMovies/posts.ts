import { Post, ProviderContext } from "../types";

const BASE = "https://video.blender.org";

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
    const start = Math.max(0, (page - 1) * 20);
    const sort = filter === "-publishedAt" ? "-publishedAt" : "-views";
    const url = `${BASE}/api/v1/videos?count=20&start=${start}&sort=${encodeURIComponent(sort)}`;
    const res = await providerContext.axios.get(url, { signal });
    const list = res.data?.data || [];
    return list.map((v: any) => ({
      title: String(v.name || "Untitled"),
      link: `blender:${v.uuid}`,
      image: v.thumbnailPath ? `${BASE}${v.thumbnailPath}` : "",
    }));
  } catch (err) {
    console.error("[blenderOpenMovies.getPosts]", err instanceof Error ? err.message : err);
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
    const start = Math.max(0, (page - 1) * 15);
    const url = `${BASE}/api/v1/search/videos?search=${encodeURIComponent(searchQuery)}&count=15&start=${start}`;
    const res = await providerContext.axios.get(url, { signal });
    const list = res.data?.data || [];
    return list.map((v: any) => ({
      title: String(v.name || "Untitled"),
      link: `blender:${v.uuid}`,
      image: v.thumbnailPath ? `${BASE}${v.thumbnailPath}` : "",
    }));
  } catch (err) {
    console.error("[blenderOpenMovies.getSearchPosts]", err instanceof Error ? err.message : err);
    return [];
  }
}
