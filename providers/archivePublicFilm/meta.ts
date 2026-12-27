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
    tags: ["Film", "Public Domain"],
    linkList: [],
  };
  try {
    const id = link.replace("archive:", "").trim();
    if (!id) return empty;
    const res = await providerContext.axios.get(
      `https://archive.org/metadata/${encodeURIComponent(id)}`,
      { signal }
    );
    const meta = res.data?.metadata || {};
    const files: any[] = res.data?.files || [];
    const mp4Files = files
      .filter((f) => f?.name && /\.mp4$/i.test(f.name))
      .sort((a, b) => Number(b.size || 0) - Number(a.size || 0));

    const directLinks = mp4Files.slice(0, 3).map((f) => ({
      title: f.height ? `MP4 ${f.height}p` : String(f.name),
      link: `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(f.name)}`,
      type: "movie" as const,
    }));

    return {
      title: Array.isArray(meta.title) ? meta.title[0] : String(meta.title || id),
      imdbId: "",
      synopsis: (Array.isArray(meta.description) ? meta.description[0] : String(meta.description || ""))
        .replace(/<[^>]+>/g, "")
        .trim(),
      image: `https://archive.org/services/img/${encodeURIComponent(id)}`,
      type: "movie",
      tags: ["Film", "Public Domain"],
      linkList: directLinks.length > 0 ? [{ title: "Direct MP4 (Public Domain)", directLinks }] : [],
    };
  } catch (err) {
    console.error("[archivePublicFilm.getMeta]", err instanceof Error ? err.message : err);
    return empty;
  }
}
