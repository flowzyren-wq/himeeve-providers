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
    const d = res.data?.data || {};
    const episodes = Array.isArray(d.episodeList) ? d.episodeList : [];

    return {
      title: String(d.title || d.japanese || "Samehadaku Anime").trim(),
      synopsis: Array.isArray(d.synopsis?.paragraphs)
        ? d.synopsis.paragraphs.join("\n\n")
        : String(d.synopsis || "").trim(),
      image: d.poster || "",
      imdbId: "",
      type: episodes.length <= 1 ? "movie" : "series",
      linkList: [
        {
          title: "Episodes (Sub Indo)",
          directLinks: episodes
            .slice()
            .reverse()
            .map((ep: any) => ({
              title: `Episode ${ep.title ?? ""}`.trim(),
              link: ep.episodeId
                ? `${BASE_API}/anime/samehadaku/episode/${ep.episodeId}`
                : `${BASE_API}${ep.href || ""}`,
              type: episodes.length <= 1 ? "movie" : "series",
            })),
        },
      ],
    };
  } catch (err) {
    throwProviderError("samehadaku", "getMeta", err);
  }
};
