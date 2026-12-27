import { Info, ProviderContext } from "../types";

export async function getMeta({
  link,
  signal,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
  signal?: AbortSignal;
}): Promise<Info> {
  const empty: Info = {
    title: "",
    imdbId: "",
    synopsis: "",
    image: "",
    type: "movie",
    tags: ["Anime", "Studio Ghibli"],
    linkList: [],
  };
  try {
    const id = link.replace("ghibli:", "").trim();
    if (!id) return empty;
    const res = await providerContext.axios.get(`https://ghibliapi.vercel.app/films/${encodeURIComponent(id)}`, { signal });
    const f = res.data;
    if (!f) return empty;
    return {
      title: String(f.title || "Untitled"),
      imdbId: "",
      synopsis: String(f.description || "").trim(),
      image: String(f.image || f.movie_banner || ""),
      type: "movie",
      rating: f.rt_score ? String((Number(f.rt_score) / 10).toFixed(1)) : undefined,
      tags: ["Anime", "Studio Ghibli"],
      linkList: [],
    };
  } catch (err) {
    console.error("[ghibliAnime.getMeta]", err instanceof Error ? err.message : err);
    return empty;
  }
}
