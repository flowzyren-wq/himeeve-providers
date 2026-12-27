import { Info, ProviderContext } from "../types";

const BASE = "https://shikimori.one";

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
    type: "series",
    tags: ["Anime"],
    linkList: [],
  };
  try {
    const id = link.replace("shikimori:", "").trim();
    if (!id) return empty;
    const res = await providerContext.axios.get(`${BASE}/api/animes/${encodeURIComponent(id)}`, {
      signal,
      headers: { "User-Agent": "HimeEve/1.0" },
    });
    const d = res.data;
    if (!d) return empty;
    const epCount = Math.min(Number(d.episodes || d.episodes_aired || 0), 100);
    const directLinks = [];
    for (let i = 1; i <= epCount; i++) {
      directLinks.push({
        title: `Episode ${i}`,
        link: `${BASE}/animes/${id}`,
        type: "series" as const,
      });
    }
    return {
      title: d.english?.[0] || d.name || "Untitled",
      imdbId: "",
      synopsis: (d.description || "").replace(/\[[^\]]+\]/g, "").trim(),
      image: d.image?.original ? `${BASE}${d.image.original}` : "",
      type: d.kind === "movie" ? "movie" : "series",
      rating: d.score ? String(d.score) : undefined,
      tags: ["Anime", ...(Array.isArray(d.genres) ? d.genres.map((g: any) => g.name).filter(Boolean) : [])],
      linkList: [
        {
          title: "Episodes (Info)",
          directLinks,
        },
      ],
    };
  } catch (err) {
    console.error("[shikimoriAnime.getMeta]", err instanceof Error ? err.message : err);
    return empty;
  }
}
