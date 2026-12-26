import { Info, ProviderContext } from "../types";

const ENDPOINT = "https://graphql.anilist.co";

export async function getMeta({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const id = Number(String(link).replace("anilist:", ""));
  const query = `
    query ($id: Int) {
      Media(id: $id, type: ANIME) {
        id
        title { romaji english native }
        description(asHtml: false)
        coverImage { extraLarge large }
        bannerImage
        genres
        averageScore
        episodes
        format
        status
        seasonYear
        trailer { id site }
        streamingEpisodes { title url thumbnail }
        characters(perPage: 8, sort: ROLE) {
          nodes { name { full } }
        }
        siteUrl
      }
    }
  `;
  const res = await providerContext.axios.post(
    ENDPOINT,
    { query, variables: { id } },
    { headers: { "Content-Type": "application/json" }, timeout: 10000 },
  );
  const m = res.data?.data?.Media;
  if (!m) throw new Error(`AniList media not found for ${link}`);

  const epLinks = (m.streamingEpisodes || []).map((ep: any, idx: number) => ({
    title: ep.title || `Episode ${idx + 1}`,
    link: ep.url || `anilist-ep:${m.id}:${idx + 1}`,
    image: ep.thumbnail || "",
  }));

  if (epLinks.length === 0 && m.episodes && m.episodes > 0) {
    const cap = Math.min(m.episodes, 50);
    for (let i = 1; i <= cap; i++) {
      epLinks.push({
        title: `Episode ${i}`,
        link: m.trailer?.site === "youtube"
          ? `https://www.youtube.com/watch?v=${m.trailer.id}`
          : `anilist-ep:${m.id}:${i}`,
      });
    }
  }

  return {
    title: m.title?.english || m.title?.romaji || "Untitled",
    image: m.coverImage?.extraLarge || m.coverImage?.large || "",
    poster: m.bannerImage || m.coverImage?.extraLarge || "",
    synopsis: (m.description || "").replace(/<[^>]+>/g, "").trim(),
    imdbId: "",
    type: m.format === "MOVIE" ? "movie" : "series",
    tags: [...(m.genres || []), m.status, m.seasonYear ? String(m.seasonYear) : ""].filter(Boolean),
    cast: (m.characters?.nodes || []).map((n: any) => n?.name?.full).filter(Boolean),
    rating: m.averageScore ? (m.averageScore / 10).toFixed(1) : undefined,
    webUrl: m.siteUrl,
    linkList: epLinks.length > 0
      ? [{ title: "Episodes (Official / Metadata)", directLinks: epLinks }]
      : [],
  };
}
