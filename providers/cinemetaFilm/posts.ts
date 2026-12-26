import { Post, ProviderContext } from "../types";

const BASE = "https://v3-cinemeta.strem.io";

function mapMeta(item: any, providerValue: string): Post {
  const type = item.type === "series" ? "series" : "movie";
  return {
    title: item.name || "Untitled",
    link: `cinemeta:${type}:${item.id}`,
    image: item.poster || item.background || "",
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
    const skip = Math.max(0, ((page || 1) - 1) * 20);
    const clean = filter || "movie/top";
    const url = clean.includes("genre=")
      ? `${BASE}/catalog/${clean}.json`
      : `${BASE}/catalog/${clean}/skip=${skip}.json`;
    const res = await providerContext.axios.get(url, { timeout: 10000, signal });
    return (res.data?.metas || []).slice(0, 24).map((m: any) => mapMeta(m, providerValue));
  } catch (err) {
    console.error("[cinemetaFilm.getPosts]", (err as Error).message);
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
    const q = encodeURIComponent(searchQuery);
    const [moviesRes, seriesRes] = await Promise.allSettled([
      providerContext.axios.get(`${BASE}/catalog/movie/top/search=${q}.json`, { timeout: 10000, signal }),
      providerContext.axios.get(`${BASE}/catalog/series/top/search=${q}.json`, { timeout: 10000, signal }),
    ]);
    const movies = moviesRes.status === "fulfilled" ? moviesRes.value.data?.metas || [] : [];
    const series = seriesRes.status === "fulfilled" ? seriesRes.value.data?.metas || [] : [];
    return [...movies.slice(0, 12), ...series.slice(0, 12)].map((m: any) => mapMeta(m, providerValue));
  } catch (err) {
    console.error("[cinemetaFilm.getSearchPosts]", (err as Error).message);
    return [];
  }
}
