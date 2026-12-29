import { Post, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const DM_API = "https://api.dailymotion.com/videos";

export const getPosts = async function ({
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
    const { axios, commonHeaders } = providerContext;
    const [rawQ, minStr] = String(filter || "kamen rider episode|12").split("|");
    const minMinutes = Number(minStr) || 12;
    const url = `${DM_API}?search=${encodeURIComponent(rawQ)}&longer_than=${minMinutes}&flags=no_live&fields=id,title,duration,thumbnail_720_url&page=${page || 1}&limit=18`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    return (res.data?.list || []).map((v: any) => ({
      title: String(v.title || "Video").trim(),
      link: `https://www.dailymotion.com/player/metadata/video/${v.id}`,
      image: v.thumbnail_720_url || "",
      provider: providerValue || "dailymotion",
    }));
  } catch (err) {
    throwProviderError("dailymotion", "getPosts", err);
  }
};

export const getSearchPosts = async function ({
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
    const { axios, commonHeaders } = providerContext;
    const url = `${DM_API}?search=${encodeURIComponent(searchQuery)}&longer_than=12&flags=no_live&fields=id,title,duration,thumbnail_720_url&page=${page || 1}&limit=15`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    return (res.data?.list || []).map((v: any) => ({
      title: String(v.title || "Video").trim(),
      link: `https://www.dailymotion.com/player/metadata/video/${v.id}`,
      image: v.thumbnail_720_url || "",
      provider: providerValue || "dailymotion",
    }));
  } catch (err) {
    throwProviderError("dailymotion", "getSearchPosts", err);
  }
};
