import { ProviderContext, Stream } from "../types";

export async function getStream({
  link,
}: {
  link: string;
  type: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Stream[]> {
  if (link.startsWith("https://video.blender.org/")) {
    const isHls = /\.m3u8(\?.*)?$/i.test(link);
    return [
      {
        server: isHls ? "Blender PeerTube HLS" : "Blender PeerTube MP4",
        link,
        type: isHls ? "m3u8" : "mp4",
      },
    ];
  }
  return [];
}
