import { Post, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";

function cleanTitle(raw: string): string {
  return String(raw || "Nimegami Anime")
    .replace(/-/g, " ")
    .replace(/\bsub indo\b/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function mapList(list: any[], providerValue: string): Post[] {
  return (list || [])
    .filter((item) => item && (item.slug || item.title))
    .map((item) => ({
      title: cleanTitle(item.title || item.slug),
      link: `${BASE_API}/anime/nimegami/detail/${String(item.slug || "").replace(/^\/+/, "")}`,
      image: item.poster || "",
      provider: providerValue || "nimegami",
    }));
}

export const getPosts = async function ({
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
    const { axios, commonHeaders } = providerContext;
    const path = filter || "/anime/nimegami/home";
    const res = await axios.get(`${BASE_API}${path}`, { headers: commonHeaders, signal, timeout: 12000 });
    return mapList(res.data?.anime_list || [], providerValue);
  } catch (err) {
    throwProviderError("nimegami", "getPosts", err);
  }
};

export const getSearchPosts = async function ({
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
    const { axios, commonHeaders } = providerContext;
    const res = await axios.get(`${BASE_API}/anime/nimegami/search/${encodeURIComponent(searchQuery)}`, {
      headers: commonHeaders,
      signal,
      timeout: 12000,
    });
    return mapList(res.data?.anime_list || [], providerValue);
  } catch (err) {
    throwProviderError("nimegami", "getSearchPosts", err);
  }
};
