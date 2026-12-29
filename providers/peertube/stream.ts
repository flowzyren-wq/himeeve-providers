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
    const streams: Stream[] = [];
    for (const pl of d.streamingPlaylists || []) {
      if (pl?.playlistUrl) {
        streams.push({
          server: "PeerTube HLS",
          link: pl.playlistUrl,
          type: "m3u8",
          quality: "HD HLS",
        });
      }
      for (const f of pl.files || []) {
        if (f?.fileUrl) {
          streams.push({
            server: `PeerTube HLS File ${f.resolution?.label || ""}`.trim(),
            link: f.fileUrl,
            type: "mp4",
            quality: f.resolution?.label || "720p",
          });
        }
      }
    }
    for (const f of d.files || []) {
      if (f?.fileUrl) {
        streams.push({
          server: `PeerTube MP4 ${f.resolution?.label || ""}`.trim(),
          link: f.fileUrl,
          type: "mp4",
          quality: f.resolution?.label || "720p",
        });
      }
    }
    return streams;
  } catch (err) {
    throwProviderError("peertube", "getStream", err);
  }
};
