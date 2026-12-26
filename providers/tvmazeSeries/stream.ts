import { ProviderContext, Stream } from "../types";

export async function getStream({
  link,
}: {
  link: string;
  type: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Stream[]> {
  if (link.startsWith("http://") || link.startsWith("https://")) {
    return [{ server: "Official Info / TVMaze", link, type: "external" }];
  }
  return [];
}
