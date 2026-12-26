import { Info, ProviderContext } from "../types";

const BASE = "https://kitsu.io/api/edge";

export async function getMeta({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const id = String(link).replace("kitsu:", "");
  const res = await providerContext.axios.get(`${BASE}/anime/${id}`, {
    headers: { Accept: "application/vnd.api+json" },
    timeout: 10000,
  });
  const item = res.data?.data;
  if (!item) throw new Error(`Kitsu anime not found for ${link}`);
  const attr = item.attributes || {};

  let epLinks: any[] = [];
  try {
    const epRes = await providerContext.axios.get(
      `${BASE}/anime/${id}/episodes?page[limit]=20&sort=number`,
      { headers: { Accept: "application/vnd.api+json" }, timeout: 10000 },
    );
    epLinks = (epRes.data?.data || []).map((ep: any) => {
      const ea = ep.attributes || {};
      return {
        title: `Episode ${ea.number || ""}${ea.canonicalTitle ? " - " + ea.canonicalTitle : ""}`.trim(),
        link: attr.youtubeVideoId
          ? `https://www.youtube.com/watch?v=${attr.youtubeVideoId}`
          : `kitsu-ep:${id}:${ep.id}`,
        description: ea.synopsis || "",
        image: ea.thumbnail?.original || "",
      };
    });
  } catch {
    epLinks = [];
  }

  return {
    title: attr.titles?.en || attr.titles?.en_jp || attr.canonicalTitle || "Untitled",
    image: attr.posterImage?.large || attr.posterImage?.medium || "",
    poster: attr.coverImage?.large || attr.posterImage?.large || "",
    synopsis: attr.synopsis || attr.description || "",
    imdbId: "",
    type: attr.subtype === "movie" ? "movie" : "series",
    tags: [attr.status, attr.subtype, attr.ageRating].filter(Boolean),
    rating: attr.averageRating ? (Number(attr.averageRating) / 10).toFixed(1) : undefined,
    webUrl: `https://kitsu.io/anime/${attr.slug || id}`,
    linkList: epLinks.length > 0 ? [{ title: "Episodes", directLinks: epLinks }] : [],
  };
}
