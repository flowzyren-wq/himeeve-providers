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

    // 1. Extract Pixeldrain direct MP4/MKV links from download list
    for (const fmt of d.download?.formats || d.downloadUrl?.formats || []) {
      for (const q of fmt.qualities || []) {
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
    }

    // 2. Try Blogger server from server list
    const qualities = d.server?.qualities || d.server || [];
    for (const q of qualities) {
      for (const srv of q.serverList || []) {
        if (String(srv.title || "").toLowerCase().includes("blogspot") && srv.serverId) {
          try {
            const sr = await axios.get(`${BASE_API}/anime/samehadaku/server/${srv.serverId}`, {
              headers: commonHeaders,
              signal,
              timeout: 10000,
            });
            const embedUrl = sr.data?.data?.url;
            if (embedUrl && embedUrl.includes("blogger.com")) {
              const htmlRes = await axios.get(embedUrl, { headers: commonHeaders, signal, timeout: 10000 });
              const body = typeof htmlRes.data === "string" ? htmlRes.data : JSON.stringify(htmlRes.data);
              const gvMatch = body.match(/https:\/\/[^"'\s\\]*googlevideo\.com\/videoplayback[^"'\s\\]*/);
              if (gvMatch) {
                streams.push({
                  server: "Samehadaku Blogger",
                  link: gvMatch[0].replace(/\\u0026/g, "&"),
                  type: "mp4",
                  quality: "360p",
                });
              }
            }
          } catch {}
        }
      }
    }

    return streams;
  } catch (err) {
    throwProviderError("samehadaku", "getStream", err);
  }
};
