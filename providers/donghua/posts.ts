import { Post, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";

function cleanDonghuaSlug(rawSlug: string): string {
  return String(rawSlug || "")
    .replace(/-episode-\d+.*$/i, "")
    .replace(/-subtitle-indonesia.*$/i, "")
    .replace(/\/+$/, "");
}

function mapItems(list: any[], providerValue: string): Post[] {
  const seen = new Set<string>();
  const out: Post[] = [];
  for (const item of list || []) {
    if (!item || !item.title) continue;
    const rawSlug = String(item.slug || "").trim();
    const seriesSlug = cleanDonghuaSlug(rawSlug);
    if (!seriesSlug || seen.has(seriesSlug)) continue;
    seen.add(seriesSlug);
    out.push({
      title: String(item.title || "Donghua")
        .replace(/\s*Episode\s+\d+.*$/i, "")
        .replace(/\s*Subtitle Indonesia.*$/i, "")
        .trim(),
      link: `${BASE_API}/anime/donghua/detail/${seriesSlug}`,
      image: item.poster || "",
      provider: providerValue || "donghua",
    });
  }
  return out;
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
    const path = filter || "/anime/donghua/home";
    const res = await axios.get(`${BASE_API}${path}`, { headers: commonHeaders, signal, timeout: 12000 });
    const list =
      res.data?.latest_release ||
      res.data?.ongoing_donghua ||
      res.data?.completed_donghua ||
      res.data?.data ||
      [];
    return mapItems(list, providerValue);
  } catch (err) {
    throwProviderError("donghua", "getPosts", err);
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
    const url = `${BASE_API}/anime/donghua/search/${encodeURIComponent(searchQuery)}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    return mapItems(res.data?.data || [], providerValue);
  } catch (err) {
    throwProviderError("donghua", "getSearchPosts", err);
  }
};
