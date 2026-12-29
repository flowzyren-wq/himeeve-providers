import { Info, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";
const ANIMEGG_BASE = "https://www.animegg.org";

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  try {
    const { axios, commonHeaders } = providerContext;
    if (link.includes("animegg.org")) {
      const res = await axios.get(link, { headers: { ...commonHeaders, Referer: `${ANIMEGG_BASE}/` }, timeout: 12000 });
      const html = typeof res.data === "string" ? res.data : "";
      const titleMatch = html.match(/<h1[^>]*>(.*?)<\/h1>/is);
      const title = (titleMatch ? titleMatch[1].replace(/<[^>]+>/g, "").trim() : "") || "AnimeGG Series";
      const synMatch = html.match(/<p[^>]*class="[^"]*ptext[^"]*"[^>]*>(.*?)<\/p>/is);
      const synopsis = synMatch ? synMatch[1].replace(/<[^>]+>/g, "").trim() : "";
      const imgMatch = html.match(/<img[^>]+src="(https?:\/\/[^"]+animegg[^"]+|https?:\/\/[^"]+\.(?:jpg|jpeg|png|webp))"/i);
      const epSlugMatches = Array.from(html.matchAll(/href="(\/[a-z0-9-]+-episode-\d+[^"#]*)"/gi));
      const seen = new Set<string>();
      const directLinks = epSlugMatches
        .filter((m) => {
          if (seen.has(m[1])) return false;
          seen.add(m[1]);
          return true;
        })
        .slice(0, 60)
        .map((m, idx) => ({
          title: `Episode ${idx + 1}`,
          link: `${ANIMEGG_BASE}${m[1]}`,
          type: epSlugMatches.length <= 1 ? ("movie" as const) : ("series" as const),
        }));
      return {
        title,
        synopsis,
        image: imgMatch ? imgMatch[1] : "",
        imdbId: "",
        type: directLinks.length <= 1 ? "movie" : "series",
        linkList: [{ title: "Episodes (AnimeGG)", directLinks }],
      };
    }

    const url = link.startsWith("http") ? link : `${BASE_API}${link}`;
    const res = await axios.get(url, { headers: commonHeaders, timeout: 12000 });
    const d = res.data?.data || {};
    const episodes = Array.isArray(d.episodeList) ? d.episodeList : [];

    return {
      title: String(d.title || d.japanese || "Aniraku Anime").trim(),
      synopsis: Array.isArray(d.synopsis?.paragraphs)
        ? d.synopsis.paragraphs.join("\n\n")
        : String(d.synopsis || "").trim(),
      image: d.poster || "",
      imdbId: "",
      type: episodes.length <= 1 ? "movie" : "series",
      linkList: [
        {
          title: "Episodes (Sub Indo)",
          directLinks: episodes
            .slice()
            .reverse()
            .map((ep: any) => ({
              title: String(ep.title || "Episode").trim(),
              link: ep.episodeId
                ? `${BASE_API}/anime/episode/${ep.episodeId}`
                : `${BASE_API}${ep.href || ""}`,
              type: episodes.length <= 1 ? "movie" : "series",
            })),
        },
      ],
    };
  } catch (err) {
    throwProviderError("aniraku", "getMeta", err);
  }
};
