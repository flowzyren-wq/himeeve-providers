import { Info, ProviderContext } from "../types";

const BASE = "https://api.jikan.moe/v4";

export async function getMeta({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const id = String(link).replace("jikan:", "");
  const res = await providerContext.axios.get(`${BASE}/anime/${id}/full`, { timeout: 8000 });
  const a = res.data?.data;
  if (!a) throw new Error(`Jikan anime not found for ${link}`);

  let epLinks: any[] = [];
  try {
    const epRes = await providerContext.axios.get(`${BASE}/anime/${id}/episodes?page=1`, { timeout: 8000 });
    epLinks = (epRes.data?.data || []).map((ep: any) => ({
      title: `Episode ${ep.mal_id}${ep.title ? " - " + ep.title : ""}`,
      link: ep.url || a.trailer?.url || `jikan-ep:${id}:${ep.mal_id}`,
    }));
  } catch {
    epLinks = [];
  }

  return {
    title: a.title_english || a.title || "Untitled",
    image: a.images?.webp?.large_image_url || a.images?.jpg?.large_image_url || "",
    synopsis: a.synopsis || "",
    imdbId: "",
    type: a.type === "Movie" ? "movie" : "series",
    tags: (a.genres || []).map((g: any) => g.name),
    rating: a.score ? String(a.score) : undefined,
    webUrl: a.url,
    linkList: epLinks.length > 0 ? [{ title: "Episodes", directLinks: epLinks }] : [],
  };
}
