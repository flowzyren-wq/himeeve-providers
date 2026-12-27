import { Post, ProviderContext } from "../types";

const BASE = "https://ghibliapi.vercel.app/films";

export async function getPosts({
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
    const res = await providerContext.axios.get(BASE, { signal });
    const arr = Array.isArray(res.data) ? res.data : [];
    return arr.map((f: any) => ({
      title: String(f.title || "Untitled"),
      link: `ghibli:${f.id}`,
      image: String(f.image || f.movie_banner || ""),
    }));
  } catch (err) {
    console.error("[ghibliAnime.getPosts]", err instanceof Error ? err.message : err);
    return [];
  }
}

export async function getSearchPosts({
  searchQuery,
  signal,
  providerContext,
}: {
  searchQuery: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const all = await getPosts({ filter: "all", page: 1, providerValue: "ghibliAnime", signal, providerContext });
  const q = searchQuery.trim().toLowerCase();
  return all.filter((item) => item.title.toLowerCase().includes(q));
}
