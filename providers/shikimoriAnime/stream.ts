import { ProviderContext, Stream } from "../types";

export async function getStream({
  link,
}: {
  link: string;
  type: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Stream[]> {
  if (link.startsWith("https://")) {
    return [{ server: "Shikimori Info", link, type: "external" }];
  }
  return [];
}
