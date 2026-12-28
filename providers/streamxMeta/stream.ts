import { ProviderContext, Stream } from "../types";

export const getStream = async function ({
  providerContext,
}: {
  link: string;
  type: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Stream[]> {
  void providerContext;
  return [];
};
