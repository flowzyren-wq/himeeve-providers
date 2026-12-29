import { ProviderContext, Stream } from "../types";
import { throwProviderError } from "../providerErrors";

export const getStream = async function ({
  link,
  signal,
  providerContext,
}: {
  link: string;
  type: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Stream[]> {
  try {
    const { axios, commonHeaders } = providerContext;
    const res = await axios.get(link, { headers: commonHeaders, signal, timeout: 12000 });
    const d = res.data || {};
    if (d.protected_delivery || d.error) return [];
    const autoList = d.qualities?.auto || [];
    const streams: Stream[] = [];
    for (const q of autoList) {
      if (q?.url && String(q.url).includes(".m3u8")) {
        streams.push({
          server: "Dailymotion HLS",
          link: q.url,
          type: "m3u8",
          quality: "HD HLS",
        });
      }
    }
    return streams;
  } catch (err) {
    throwProviderError("dailymotion", "getStream", err);
  }
};
