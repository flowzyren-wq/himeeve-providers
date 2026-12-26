import { Post, ProviderContext } from "../types";

const ENDPOINT = "https://graphql.anilist.co";

const MEDIA_FIELDS = `
  id
  title { romaji english }
  coverImage { large medium }
`;

async function queryAniList(
  query: string,
  variables: Record<string, any>,
  providerContext: ProviderContext,
  signal?: AbortSignal,
) {
  const res = await providerContext.axios.post(
    ENDPOINT,
    { query, variables },
    {
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      timeout: 10000,
      signal,
    },
  );
  return res.data?.data?.Page?.media || [];
}

function mapPost(m: any, providerValue: string): Post {
  return {
    title: m.title?.english || m.title?.romaji || "Untitled",
    link: `anilist:${m.id}`,
    image: m.coverImage?.large || m.coverImage?.medium || "",
    provider: providerValue,
  };
}

export async function getPosts({
  filter,
  page,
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
    const isStatus = filter === "RELEASING";
    const isGenre =
      !isStatus &&
      !["TRENDING_DESC", "POPULARITY_DESC", "SCORE_DESC"].includes(filter);
    const query = `
      query ($page: Int, $sort: [MediaSort], $status: MediaStatus, $genre: String) {
        Page(page: $page, perPage: 20) {
          media(type: ANIME, sort: $sort, status: $status, genre: $genre, isAdult: false) {
            ${MEDIA_FIELDS}
          }
        }
      }
    `;
    const variables: Record<string, any> = {
      page: page || 1,
      sort: [isStatus || isGenre ? "POPULARITY_DESC" : filter || "TRENDING_DESC"],
    };
    if (isStatus) variables.status = "RELEASING";
    if (isGenre && filter) variables.genre = filter;
    const list = await queryAniList(query, variables, providerContext, signal);
    return list.map((m: any) => mapPost(m, providerValue));
  } catch (err) {
    console.error("[anilistAnime.getPosts]", (err as Error).message);
    return [];
  }
}

export async function getSearchPosts({
  searchQuery,
  page,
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
    const query = `
      query ($page: Int, $search: String) {
        Page(page: $page, perPage: 20) {
          media(type: ANIME, search: $search, sort: SEARCH_MATCH, isAdult: false) {
            ${MEDIA_FIELDS}
          }
        }
      }
    `;
    const list = await queryAniList(
      query,
      { page: page || 1, search: searchQuery },
      providerContext,
      signal,
    );
    return list.map((m: any) => mapPost(m, providerValue));
  } catch (err) {
    console.error("[anilistAnime.getSearchPosts]", (err as Error).message);
    return [];
  }
}
