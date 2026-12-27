import { Info, ProviderContext } from "../types";

const BASE = "https://video.blender.org";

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
    tags: ["Animation", "Open Movie"],
    linkList: [],
  };
  try {
    const uuid = link.replace("blender:", "").trim();
    if (!uuid) return empty;
    const res = await providerContext.axios.get(`${BASE}/api/v1/videos/${encodeURIComponent(uuid)}`, { signal });
    const d = res.data;
    if (!d) return empty;

    const directLinks: { title: string; link: string; type: "movie" }[] = [];
    for (const f of d.files || []) {
      if (f?.fileUrl) {
        directLinks.push({
          title: f.resolution?.label ? `MP4 ${f.resolution.label}` : "Direct MP4",
          link: String(f.fileUrl),
          type: "movie",
        });
      }
    }
    for (const p of d.streamingPlaylists || []) {
      if (p?.playlistUrl) {
        directLinks.push({
          title: "HLS Adaptive Stream",
          link: String(p.playlistUrl),
          type: "movie",
        });
      }
    }

    return {
      title: String(d.name || "Untitled"),
      imdbId: "",
      synopsis: String(d.description || "").trim(),
      image: d.thumbnailPath ? `${BASE}${d.thumbnailPath}` : "",
      type: "movie",
      tags: ["Animation", "Open Movie", "CC"],
      linkList: directLinks.length > 0 ? [{ title: "Direct Streams (CC-Licensed)", directLinks }] : [],
    };
  } catch (err) {
    console.error("[blenderOpenMovies.getMeta]", err instanceof Error ? err.message : err);
    return empty;
  }
}
