import { Post, ProviderContext } from "../types";

const SEARCH_URL = "https://archive.org/advancedsearch.php";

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
    const col = filter || "feature_films";
    const q = `mediatype:movies AND collection:${col} AND downloads:[10000 TO *]`;
    const url = `${SEARCH_URL}?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=year&rows=20&page=${page}&output=json`;
    const res = await providerContext.axios.get(url, { signal });
    const docs = res.data?.response?.docs || [];
    return docs.map((d: any) => ({
      title: String(d.title || d.identifier || "Untitled"),
      link: `archive:${d.identifier}`,
      image: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
    }));
  } catch (err) {
    console.error("[archivePublicFilm.getPosts]", err instanceof Error ? err.message : err);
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
    const q = `mediatype:movies AND collection:feature_films AND title:(${searchQuery})`;
    const url = `${SEARCH_URL}?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=year&rows=15&page=${page}&output=json`;
    const res = await providerContext.axios.get(url, { signal });
    const docs = res.data?.response?.docs || [];
    return docs.map((d: any) => ({
      title: String(d.title || d.identifier || "Untitled"),
      link: `archive:${d.identifier}`,
      image: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
    }));
  } catch (err) {
    console.error("[archivePublicFilm.getSearchPosts]", err instanceof Error ? err.message : err);
    return [];
  }
}
