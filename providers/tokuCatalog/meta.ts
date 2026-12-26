import { Info, ProviderContext } from "../types";

const BASE = "https://api.tvmaze.com";

export async function getMeta({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const id = String(link).replace("toku:", "");
  const res = await providerContext.axios.get(`${BASE}/shows/${id}?embed[]=episodes`, { timeout: 10000 });
  const s = res.data;
  if (!s) throw new Error(`Tokusatsu show not found for ${link}`);

  const episodes = (s._embedded?.episodes || []).slice(0, 60).map((ep: any) => ({
    title: `S${ep.season}E${ep.number} - ${ep.name || "Episode"}`,
    link: ep.url || `toku-ep:${id}:${ep.id}`,
    description: (ep.summary || "").replace(/<[^>]+>/g, "").trim(),
    image: ep.image?.medium || "",
  }));

  return {
    title: s.name || "Untitled",
    image: s.image?.original || s.image?.medium || "",
    poster: s.image?.original || "",
    synopsis: (s.summary || "").replace(/<[^>]+>/g, "").trim(),
    imdbId: s.externals?.imdb || "",
    type: "series",
    tags: ["Tokusatsu", ...(s.genres || []), s.premiered ? s.premiered.slice(0, 4) : ""].filter(Boolean),
    rating: s.rating?.average ? String(s.rating.average) : undefined,
    webUrl: s.url,
    linkList: episodes.length > 0 ? [{ title: "Episodes", directLinks: episodes }] : [],
  };
}
