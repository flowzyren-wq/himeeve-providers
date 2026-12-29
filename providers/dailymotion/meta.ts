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
    const posters = d.posters || {};
    const img = posters["720"] || posters["480"] || posters["240"] || "";
    return {
      title: String(d.title || "Dailymotion Stream").trim(),
      synopsis: String(d.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
      image: img,
      imdbId: "",
      type: "movie",
      linkList: [
        {
          title: "Stream HLS",
          directLinks: [{ title: "Play HLS", link, type: "movie" }],
        },
      ],
    };
  } catch (err) {
    throwProviderError("dailymotion", "getMeta", err);
  }
};
