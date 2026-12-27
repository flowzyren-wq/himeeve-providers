import { ProviderContext, Stream } from "../types";

export async function getStream({
  link,
}: {
  link: string;
  type: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Stream[]> {
  if (/^https:\/\/archive\.org\/download\/.+\.(mp4|webm|m3u8)(\?.*)?$/i.test(link)) {
    return [{ server: "Internet Archive Direct MP4", link, type: "mp4" }];
  }
  return [];
}
