import { ProviderContext, Stream } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";
const ANIMEGG_BASE = "https://www.animegg.org";

async function resolvePixeldrainId(href: string, axios: any, commonHeaders: any, signal: AbortSignal): Promise<string | null> {
  const direct = href.match(/pixeldrain\.com\/(?:u|api\/file)\/([a-zA-Z0-9]+)/i);
  if (direct) return direct[1];
  if (/desustream\.|safelink|nakama|pdrain/i.test(href)) {
    try {
      const res = await axios.get(href, { headers: commonHeaders, signal, timeout: 10000, maxRedirects: 5 });
      const finalUrl = res?.request?.res?.responseUrl || res?.config?.url || "";
      const m1 = String(finalUrl).match(/pixeldrain\.com\/(?:u|api\/file)\/([a-zA-Z0-9]+)/i);
      if (m1) return m1[1];
      const body = typeof res.data === "string" ? res.data : JSON.stringify(res.data || "");
      const m2 = body.match(/pixeldrain\.com\/(?:u|api\/file)\/([a-zA-Z0-9]+)/i);
      if (m2) return m2[1];
    } catch {}
  }
  return null;
}

async function resolveAnimeGGStreams(epUrl: string, axios: any, commonHeaders: any, signal: AbortSignal): Promise<Stream[]> {
  const streams: Stream[] = [];
  try {
    const epRes = await axios.get(epUrl, { headers: { ...commonHeaders, Referer: `${ANIMEGG_BASE}/` }, signal, timeout: 12000 });
    const html = typeof epRes.data === "string" ? epRes.data : "";
    const embeds = Array.from(html.matchAll(/\/embed\/(\d+)/g)).map((m) => `${ANIMEGG_BASE}/embed/${m[1]}`);
    for (const embedUrl of embeds.slice(0, 2)) {
      try {
        const embRes = await axios.get(embedUrl, { headers: { ...commonHeaders, Referer: epUrl }, signal, timeout: 10000 });
        const embHtml = typeof embRes.data === "string" ? embRes.data : "";
        const plays = Array.from(embHtml.matchAll(/\/play\/\d+\/video\.mp4[^"'\s<>]*/g)).map((m) => `${ANIMEGG_BASE}${m[0]}`);
        for (const playUrl of plays.slice(-2)) {
          try {
            const pRes = await axios.get(playUrl, {
              headers: { ...commonHeaders, Referer: `${ANIMEGG_BASE}/`, Range: "bytes=0-1023" },
              signal,
              timeout: 10000,
              maxRedirects: 5,
            });
            const finalMp4 = pRes?.request?.res?.responseUrl || playUrl;
            if (pRes.status === 200 || pRes.status === 206) {
              streams.push({
                server: "Aniraku AnimeGG",
                link: finalMp4,
                type: "mp4",
                quality: "720p",
              });
            }
          } catch {}
        }
      } catch {}
    }
  } catch {}
  return streams;
}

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
    if (link.includes("animegg.org")) {
      return await resolveAnimeGGStreams(link, axios, commonHeaders, signal);
    }

    const url = link.startsWith("http") ? link : `${BASE_API}${link}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    const d = res.data?.data || res.data || {};
    const streams: Stream[] = [];

    for (const q of d.downloadUrl?.qualities || []) {
      for (const u of q.urls || []) {
        const href = String(u.url || "");
        const titleLower = String(u.title || "").toLowerCase();
        if (titleLower.includes("pdrain") || titleLower.includes("pixeldrain") || href.includes("pixeldrain")) {
          const id = await resolvePixeldrainId(href, axios, commonHeaders, signal);
          if (id) {
            streams.push({
              server: `Pixeldrain ${q.title || ""}`.trim(),
              link: `https://pixeldrain.com/api/file/${id}`,
              type: "mp4",
              quality: q.title || "720p",
            });
          }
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
