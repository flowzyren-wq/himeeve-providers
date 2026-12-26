import { Post, ProviderContext } from "../types";

const BASE = "https://kitsu.io/api/edge";

function mapPost(item: any, providerValue: string): Post {
  const attr = item.attributes || {};
  return {
    title: attr.titles?.en || attr.titles?.en_jp || attr.canonicalTitle || "Untitled",
    link: `kitsu:${item.id}`,
    image: attr.posterImage?.large || attr.posterImage?.medium || "",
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
    const offset = Math.max(0, ((page || 1) - 1) * 20);
    let url = `${BASE}/anime?page[limit]=20&page[offset]=${offset}`;
    if (filter === "trending") {
      url = `${BASE}/trending/anime?limit=20`;
    } else if (filter === "popularityRank" || filter === "-averageRating") {
      url += `&sort=${encodeURIComponent(filter)}`;
    } else if (filter) {
      url += `&filter[categories]=${encodeURIComponent(filter)}`;
    }
    const res = await providerContext.axios.get(url, {
      headers: { Accept: "application/vnd.api+json" },
      timeout: 10000,
      signal,
    });
    return (res.data?.data || []).map((it: any) => mapPost(it, providerValue));
  } catch (err) {
    console.error("[kitsuAnime.getPosts]", (err as Error).message);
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
    const offset = Math.max(0, ((page || 1) - 1) * 20);
    const url = `${BASE}/anime?filter[text]=${encodeURIComponent(searchQuery)}&page[limit]=20&page[offset]=${offset}`;
    const res = await providerContext.axios.get(url, {
      headers: { Accept: "application/vnd.api+json" },
      timeout: 10000,
      signal,
    });
    return (res.data?.data || []).map((it: any) => mapPost(it, providerValue));
  } catch (err) {
    console.error("[kitsuAnime.getSearchPosts]", (err as Error).message);
    return [];
  }
}
