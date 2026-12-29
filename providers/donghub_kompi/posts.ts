import { Post, ProviderContext } from "../types";
import { throwProviderError } from "../providerErrors";

const DONGHIVE_BASE = "https://donghive.vip";

function extractArticles(html: string, providerValue: string): Post[] {
  const seen = new Set<string>();
  const out: Post[] = [];
  const re = /<article[^>]*>([\s\S]*?)<\/article>/gi;
  for (const m of html.matchAll(re)) {
    const block = m[1];
    const href = (block.match(/href="(https:\/\/donghive\.vip\/[^"?#]+\/)"/i) || [])[1];
    if (!href || href === `${DONGHIVE_BASE}/` || seen.has(href)) continue;
    seen.add(href);
    const titleRaw = (block.match(/title="([^"]+)"/i) || [])[1] ||
      ((block.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i) || [])[1] || "").replace(/<[^>]+>/g, "");
    const title = titleRaw.replace(/\s+Subtitle Indonesia.*/i, "").trim();
    const img = (block.match(/(?:data-src|src)="(https?:\/\/[^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i) || [])[1] || "";
    if (!title) continue;
    out.push({ title, link: href, image: img, provider: providerValue || "donghubKompi" });
  }
  return out;
}

export const getPosts = async function ({
  filter,
  providerValue,
  signal,
  providerContext,
}: {
  filter: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  try {
    const { axios, commonHeaders } = providerContext;
    const url = filter && filter.startsWith("http") ? filter : `${DONGHIVE_BASE}${filter || "/"}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    return extractArticles(typeof res.data === "string" ? res.data : "", providerValue);
  } catch (err) {
    throwProviderError("donghub_kompi", "getPosts", err);
  }
};

export const getSearchPosts = async function ({
  searchQuery,
  providerValue,
  signal,
  providerContext,
}: {
  searchQuery: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  try {
    const { axios, commonHeaders } = providerContext;
    const url = `${DONGHIVE_BASE}/?s=${encodeURIComponent(searchQuery)}`;
    const res = await axios.get(url, { headers: commonHeaders, signal, timeout: 12000 });
    return extractArticles(typeof res.data === "string" ? res.data : "", providerValue);
  } catch (err) {
    throwProviderError("donghub_kompi", "getSearchPosts", err);
  }
};
