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
    const html = typeof res.data === "string" ? res.data : "";
    const streams: Stream[] = [];

    const dmMatches = [...html.matchAll(/dailymotion\.com\/(?:embed\/video\/|player\/[^"'\s]+\?video=)([a-z0-9]+)/gi)];
    for (const m of dmMatches) {
      try {
        const meta = await axios.get(`https://www.dailymotion.com/player/metadata/video/${m[1]}`, {
          headers: commonHeaders,
          signal,
          timeout: 8000,
        });
        const m3u = meta.data?.qualities?.auto?.[0]?.url;
        if (m3u && !meta.data?.protected_delivery) {
          streams.push({ server: "Donghub Dailymotion", link: m3u, type: "m3u8", quality: "720p" });
        }
      } catch {}
    }

    const okMatches = [...html.matchAll(/ok\.ru\/videoembed\/(\d+)/gi)];
    for (const m of okMatches) {
      try {
        const okRes = await axios.get(`https://ok.ru/videoembed/${m[1]}`, {
          headers: { ...commonHeaders, Referer: "https://donghive.vip/" },
          signal,
          timeout: 8000,
        });
        const dec = String(okRes.data || "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\\\//g, "/").replace(/\\u0026/g, "&");
        const hls = (dec.match(/"hlsManifestUrl"\s*:\s*"(https:\/\/[^"]+vkuser\.net[^"]+)"/) || [])[1];
        if (hls) streams.push({ server: "Donghub OK.ru", link: hls, type: "m3u8", quality: "1080p" });
      } catch {}
    }
    return streams;
  } catch (err) {
    throwProviderError("donghub_kompi", "getStream", err);
  }
};
