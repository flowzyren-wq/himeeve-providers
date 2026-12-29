import { Info, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const BASE_API = "https://www.sankavollerei.web.id";

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  try {
    const { axios, commonHeaders } = providerContext;
    const url = link.startsWith("http") ? link : `${BASE_API}${link}`;
    const res = await axios.get(url, { headers: commonHeaders, timeout: 12000 });
    const d = res.data?.detail || {};
    const streamsByEp = res.data?.streams_by_episode || {};
    const directLinks = Object.entries(streamsByEp).map(([epLabel, list]) => {
      const candidates = Array.isArray(list) ? list : [];
      const berkas = candidates.find((s: any) => String(s?.name || "").toLowerCase().includes("berkasdrive") && s?.url);
      const chosen = berkas || candidates[0] || {};
      return {
        title: String(epLabel || "Episode 1").trim(),
        link: String(chosen.url || ""),
        type: Object.keys(streamsByEp).length <= 1 ? ("movie" as const) : ("series" as const),
      };
    }).filter((x) => x.link.startsWith("http"));

    return {
      title: String(d.info?.judul || d.title || "Nimegami").replace(/^Nonton\s+/i, "").trim(),
      synopsis: String(d.synopsis || "").trim(),
      image: d.poster || "",
      imdbId: "",
      type: directLinks.length <= 1 ? "movie" : "series",
      linkList: [{ title: "Episodes (Berkasdrive Sub Indo)", directLinks }],
    };
  } catch (err) {
    throwProviderError("nimegami", "getMeta", err);
  }
};
