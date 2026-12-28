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
    const m = res.data?.meta || {};
    const type = m.type === "series" ? "series" : "movie";
    const videos = Array.isArray(m.videos) ? m.videos : [];
    const linkList =
      type === "series" && videos.length > 0
        ? [
            {
              title: "Episodes",
              directLinks: videos.slice(0, 50).map((v: any) => ({
                title: `S${v.season || 1}E${v.episode || 1} ${v.title || ""}`.trim(),
                link: v.id || link,
                type: "series",
              })),
            },
          ]
        : [
            {
              title: "Movie",
              directLinks: [{ title: m.name || "Movie", link: m.id || link, type: "movie" }],
            },
          ];

    return {
      title: String(m.name || "Untitled").trim(),
      synopsis: String(m.description || "").trim(),
      image: m.poster || "",
      imdbId: m.imdb_id || m.id || "",
      type,
      linkList,
    };
  } catch (err) {
    throwProviderError("streamxMeta", "getMeta", err);
  }
};
