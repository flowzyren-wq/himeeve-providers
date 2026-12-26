import { Info, ProviderContext } from "../types";

const BASE = "https://v3-cinemeta.strem.io";

export async function getMeta({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parts = String(link).split(":");
  const type = parts[1] === "series" ? "series" : "movie";
  const id = parts[2] || parts[0];

  const res = await providerContext.axios.get(`${BASE}/meta/${type}/${id}.json`, { timeout: 10000 });
  const m = res.data?.meta;
  if (!m) throw new Error(`Cinemeta item not found for ${link}`);

  const videos = (m.videos || []).slice(0, 50).map((v: any) => ({
    title: `S${v.season || 1}E${v.episode || v.number || 1} - ${v.name || v.title || "Episode"}`,
    link: `cinemeta-vid:${id}:${v.season || 1}:${v.episode || v.number || 1}`,
    description: v.overview || "",
    image: v.thumbnail || "",
  }));

  const trailers = (m.trailers || []).map((t: any, i: number) => ({
    title: `Trailer ${i + 1}`,
    link: t.source ? `https://www.youtube.com/watch?v=${t.source}` : "",
  })).filter((t: any) => t.link);

  const linkList = [];
  if (videos.length > 0) linkList.push({ title: "Episodes", directLinks: videos });
  if (trailers.length > 0) linkList.push({ title: "Official Trailers", directLinks: trailers });

  return {
    title: m.name || "Untitled",
    image: m.poster || "",
    poster: m.background || m.poster || "",
    logo: m.logo || "",
    synopsis: m.description || "",
    imdbId: m.imdb_id || id,
    type,
    tags: [...(m.genres || []), m.releaseInfo || ""].filter(Boolean),
    cast: m.cast || [],
    rating: m.imdbRating ? String(m.imdbRating) : undefined,
    linkList,
  };
}
