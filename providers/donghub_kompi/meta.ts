import { Info, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  try {
    const { axios, commonHeaders } = providerContext;
    const res = await axios.get(link, { headers: commonHeaders, timeout: 12000 });
    const html = typeof res.data === "string" ? res.data : "";
    const title = ((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || "Donghub")
      .replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    const image = (html.match(/property="og:image"\s+content="([^"]+)"/i) || [])[1] || "";
    const epUrls = [...new Set([...html.matchAll(/href="(https:\/\/donghive\.vip\/[^"]*episode[^"]*)"/gi)].map((m) => m[1]))];
    const links = epUrls.length > 0 ? epUrls : [link];

    return {
      title,
      synopsis: "Donghua & Anime Sub Indo (Donghub).",
      image,
      imdbId: "",
      type: links.length <= 1 ? "movie" : "series",
      linkList: [
        {
          title: "Episodes (Donghub Sub Indo)",
          directLinks: links.slice(0, 24).map((u, idx) => ({
            title: `Episode ${idx + 1}`,
            link: u,
            type: links.length <= 1 ? ("movie" as const) : ("series" as const),
          })),
        },
      ],
    };
  } catch (err) {
    throwProviderError("donghub_kompi", "getMeta", err);
  }
};
