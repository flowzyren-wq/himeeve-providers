import { Post, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE = "https://api.streamx.qzz.io";

function mapMetas(metas: any[], providerValue: string): Post[] {
  return (metas || [])
    .filter((m) => m && m.id && (m.name || m.title))
    .map((m) => ({
      title: String(m.name || m.title).trim(),
      link: `${BASE}/meta/${m.type || "movie"}/${m.id}`,
      image: m.poster || "",
      provider: providerValue || "streamxMeta",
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
    const path = filter || "/catalog/movie/top";
    const res = await axios.get(`${BASE}${path}`, { headers: commonHeaders, signal, timeout: 12000 });
    return mapMetas(res.data?.metas || [], providerValue);
  } catch (err) {
    throwProviderError("streamxMeta", "getPosts", err);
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
    const url = `${BASE}/catalog/movie/top/search=${encodeURIComponent(searchQuery)}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    return mapMetas(res.data?.metas || [], providerValue);
  } catch (err) {
    throwProviderError("streamxMeta", "getSearchPosts", err);
  }
};
