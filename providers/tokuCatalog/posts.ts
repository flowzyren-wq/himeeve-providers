import { Post, ProviderContext } from "../types";

const BASE = "https://api.tvmaze.com";

function mapShow(show: any, providerValue: string): Post {
  return {
    title: show.name || "Untitled",
    link: `toku:${show.id}`,
    image: show.image?.original || show.image?.medium || "",
    provider: providerValue,
  };
}

export async function getPosts({
  filter,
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
    const q = filter || "kamen rider";
    const res = await providerContext.axios.get(`${BASE}/search/shows?q=${encodeURIComponent(q)}`, {
      timeout: 10000,
      signal,
    });
    return (res.data || []).map((r: any) => mapShow(r.show, providerValue));
  } catch (err) {
    console.error("[tokuCatalog.getPosts]", (err as Error).message);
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
    const res = await providerContext.axios.get(`${BASE}/search/shows?q=${encodeURIComponent(searchQuery)}`, {
      timeout: 10000,
      signal,
    });
    return (res.data || []).map((r: any) => mapShow(r.show, providerValue));
  } catch (err) {
    console.error("[tokuCatalog.getSearchPosts]", (err as Error).message);
    return [];
  }
}
