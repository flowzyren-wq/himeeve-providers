import { ProviderContext, Stream } from "../types";

export async function getStream({}: {
  link: string;
  type: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Stream[]> {
  return [];
}
