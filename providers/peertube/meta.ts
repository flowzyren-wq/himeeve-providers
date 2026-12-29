import { Info, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  try {
    const { axios, commonHeaders } = providerContext;
    const res = await axios.get(link, { headers: commonHeaders, timeout: 12000 });
    const d = res.data || {};
    const host = new URL(link).host;
    const thumbPath = d.thumbnailPath || d.previewPath || "";
    return {
      title: String(d.name || "PeerTube Video").trim(),
      synopsis: String(d.description || d.truncatedDescription || "").trim(),
      image: thumbPath ? `https://${host}${thumbPath}` : "",
      imdbId: "",
      type: "movie",
      linkList: [
        {
          title: "Origin Stream",
          directLinks: [{ title: "Play Direct", link, type: "movie" }],
        },
      ],
    };
  } catch (err) {
    throwProviderError("peertube", "getMeta", err);
  }
};
