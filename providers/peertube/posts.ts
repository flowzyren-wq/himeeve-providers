import { Post, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const SEPIA_API = "https://sepiasearch.org/api/v1/search/videos";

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
    const [rawQ, durStr] = String(filter || "kamen rider|600").split("|");
    const minDur = Number(durStr) || 600;
    const start = ((page || 1) - 1) * 15;
    const url = `${SEPIA_API}?search=${encodeURIComponent(rawQ)}&durationMin=${minDur}&count=15&start=${start}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    return (res.data?.data || [])
      .filter((v: any) => v?.uuid && (v?.account?.host || v?.url))
      .map((v: any) => {
        const host = v.account?.host || new URL(v.url).host;
        const thumbPath = v.thumbnailPath || v.previewPath || "";
        const img = thumbPath ? `https://${host}${thumbPath}` : "";
        return {
          title: String(v.name || "PeerTube Video").trim(),
          link: `https://${host}/api/v1/videos/${v.uuid}`,
          image: img,
          provider: providerValue || "peertubeFederated",
        };
      });
  } catch (err) {
    throwProviderError("peertube", "getPosts", err);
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
  return getPosts({ filter: `${searchQuery}|300`, page, providerValue, signal, providerContext });
};
