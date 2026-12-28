import { ProviderContext, Stream } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";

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
    const url = link.startsWith("http") ? link : `${BASE_API}${link}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    const d = res.data?.data || res.data || {};
    const streams: Stream[] = [];

    for (const q of d.downloadUrl?.qualities || []) {
      for (const u of q.urls || []) {
        const href = String(u.url || "");
        const pdMatch = href.match(/pixeldrain\.com\/u\/([a-zA-Z0-9]+)/i);
        if (pdMatch) {
          streams.push({
            server: `Pixeldrain ${q.title || ""}`.trim(),
            link: `https://pixeldrain.com/api/file/${pdMatch[1]}`,
            type: "mp4",
            quality: q.title || "720p",
          });
        }
      }
    }

    if (d.defaultStreamingUrl && /\.(m3u8|mp4)(\?.*)?$/i.test(d.defaultStreamingUrl)) {
      streams.push({
        server: "Aniraku Default",
        link: d.defaultStreamingUrl,
        type: d.defaultStreamingUrl.includes(".m3u8") ? "m3u8" : "mp4",
        quality: "HD",
      });
    }

    return streams;
  } catch (err) {
    throwProviderError("aniraku", "getStream", err);
  }
};
