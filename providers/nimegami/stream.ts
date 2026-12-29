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
    if (!link.startsWith("http")) return [];
    const res = await axios.get(link, {
      headers: { ...commonHeaders, Referer: "https://nimegami.id/" },
      signal,
      timeout: 12000,
    });
    const body = typeof res.data === "string" ? res.data : JSON.stringify(res.data || "");
    const matches = Array.from(body.matchAll(/https?:\/\/direct-stor\.berkasdrive\.com[^\s"'<>\\]+\.mp4[^\s"'<>\\]*/gi));
    const seen = new Set<string>();
    const streams: Stream[] = [];
    for (const m of matches) {
      const mp4 = m[0];
      if (seen.has(mp4)) continue;
      seen.add(mp4);
      streams.push({
        server: "Nimegami Berkasdrive",
        link: mp4,
        type: "mp4",
        quality: mp4.includes("1080p") ? "1080p" : mp4.includes("720p") ? "720p" : "480p",
      });
    }
    return streams;
  } catch (err) {
    throwProviderError("nimegami", "getStream", err);
  }
};
