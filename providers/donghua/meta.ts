import { Info, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  try {
    const { axios, commonHeaders } = providerContext;
    const url = link.startsWith("http") ? link : `${BASE_API}${link}`;
    const res = await axios.get(url, { headers: commonHeaders, timeout: 12000 });
    const d = res.data || {};
    const episodes = Array.isArray(d.episodes_list) ? d.episodes_list : [];

    return {
      title: String(d.title || "Donghua Series").trim(),
      synopsis: String(d.synopsis || "").trim(),
      image: d.poster || "",
      imdbId: "",
      type: episodes.length <= 1 ? "movie" : "series",
      linkList: [
        {
          title: "Episodes (Donghua Sub Indo)",
          directLinks: episodes
            .slice()
            .reverse()
            .map((ep: any) => ({
              title: String(ep.episode || "Episode").trim(),
              link: `${BASE_API}/anime/donghua/episode/${String(ep.slug || "").replace(/^\/+/, "")}`,
              type: episodes.length <= 1 ? ("movie" as const) : ("series" as const),
            })),
        },
      ],
    };
  } catch (err) {
    throwProviderError("donghua", "getMeta", err);
  }
};
