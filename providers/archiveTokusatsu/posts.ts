import { Post, ProviderContext } from "../types";

const SEARCH_URL = "https://archive.org/advancedsearch.php";

function queryFor(filter: string): string {
  switch (filter) {
    case "gamera":
      return "mediatype:movies AND title:gamera AND collection:feature_films";
    case "godzilla":
      return "mediatype:movies AND title:godzilla AND collection:feature_films";
    case "ultraman":
      return "mediatype:movies AND title:ultraman";
    default:
      return "mediatype:movies AND (title:gamera OR title:godzilla OR title:tokusatsu) AND collection:feature_films";
  }
}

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
    const q = queryFor(filter);
    const url = `${SEARCH_URL}?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=year&rows=20&page=${page}&output=json`;
    const res = await providerContext.axios.get(url, { signal });
    const docs = res.data?.response?.docs || [];
    return docs.map((d: any) => ({
      title: String(d.title || d.identifier || "Untitled"),
      link: `archive:${d.identifier}`,
      image: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
    }));
  } catch (err) {
    console.error("[archiveTokusatsu.getPosts]", err instanceof Error ? err.message : err);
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
    const q = `mediatype:movies AND (title:gamera OR title:godzilla OR title:ultraman OR title:tokusatsu) AND title:(${searchQuery})`;
    const url = `${SEARCH_URL}?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=year&rows=15&page=${page}&output=json`;
    const res = await providerContext.axios.get(url, { signal });
    const docs = res.data?.response?.docs || [];
    return docs.map((d: any) => ({
      title: String(d.title || d.identifier || "Untitled"),
      link: `archive:${d.identifier}`,
      image: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
    }));
  } catch (err) {
    console.error("[archiveTokusatsu.getSearchPosts]", err instanceof Error ? err.message : err);
    return [];
  }
}
