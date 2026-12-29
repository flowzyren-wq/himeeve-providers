import { ProviderContext, Stream } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";

function decodeOkHtml(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\\\//g, "/")
    .replace(/\\u0026/g, "&");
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
    const url = link.startsWith("http") ? link : `${BASE_API}${link}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    const d = res.data || {};
    const streams: Stream[] = [];

    const candidateEmbeds: string[] = [];
    if (d.streaming?.main_url?.url) candidateEmbeds.push(String(d.streaming.main_url.url));
    for (const s of d.streaming?.servers || []) {
      if (s?.url) candidateEmbeds.push(String(s.url));
    }

    for (const embed of candidateEmbeds) {
      if (!embed.includes("ok.ru")) continue;
      try {
        const okRes = await axios.get(embed, {
          headers: { ...commonHeaders, Referer: "https://anichin.moe/" },
          signal,
          timeout: 12000,
        });
        const decoded = decodeOkHtml(typeof okRes.data === "string" ? okRes.data : JSON.stringify(okRes.data || ""));
        const hlsMatch = decoded.match(/"hlsManifestUrl"\s*:\s*"(https:\/\/[^"]+vkuser\.net[^"]+)"/);
        if (hlsMatch) {
          streams.push({
            server: "OK.ru HLS",
            link: hlsMatch[1],
            type: "m3u8",
            quality: "1080p",
          });
        }
        const mp4Re = /"name"\s*:\s*"(full|hd|sd)"[^}]*"url"\s*:\s*"(https:\/\/[^"]+vkuser\.net[^"]+)"/g;
        for (const m of decoded.matchAll(mp4Re)) {
          streams.push({
            server: `OK.ru MP4 (${m[1].toUpperCase()})`,
            link: m[2],
            type: "mp4",
            quality: m[1] === "full" ? "1080p" : m[1] === "hd" ? "720p" : "480p",
          });
        }
      } catch {}
    }

    return streams;
  } catch (err) {
    throwProviderError("donghua", "getStream", err);
  }
};
