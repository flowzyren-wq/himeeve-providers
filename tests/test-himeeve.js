const fs = require("fs");
const path = require("path");
const axios = require("axios");
const cheerio = require("cheerio");
const esbuild = require("esbuild");

const ROOT = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf-8"));

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const res = esbuild.buildSync({
    entryPoints: [fullPath],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    write: false,
  });
  const mod = { exports: {} };
  const fn = new Function("require", "module", "exports", res.outputFiles[0].text);
  fn(require, mod, mod.exports);
  return mod.exports;
}

const providerContext = {
  axios,
  Aes: {},
  commonHeaders: { "User-Agent": "HimeEve-Android/1.0" },
  cheerio,
  openWebView: async () => {
    throw new Error("WebView not available in CLI test runner");
  },
};

const TESTS = [
  { value: "anilistAnime", category: "anime", filter: "TRENDING_DESC", query: "Frieren" },
  { value: "kitsuAnime", category: "anime", filter: "trending", query: "Frieren" },
  { value: "jikanAnime", category: "anime", filter: "/top/anime", query: "Frieren" },
  { value: "cinemetaFilm", category: "film", filter: "movie/top", query: "Interstellar" },
  { value: "tvmazeSeries", category: "film", filter: "popular", query: "Breaking Bad" },
  { value: "tokuCatalog", category: "tokusatsu", filter: "kamen rider", query: "Ultraman" },
];

async function testOne(cfg) {
  const start = Date.now();
  const report = {
    provider: cfg.value,
    category: cfg.category,
    catalog: "skip",
    search: "skip",
    meta: "skip",
    episodes: 0,
    stream: "skip",
    latencyMs: 0,
    sampleTitle: "",
    error: null,
  };

  try {
    const postsMod = loadTsModule(`providers/${cfg.value}/posts.ts`);
    const metaMod = loadTsModule(`providers/${cfg.value}/meta.ts`);
    const streamMod = loadTsModule(`providers/${cfg.value}/stream.ts`);
    const ac = new AbortController();

    // 1. Catalog
    const posts = await postsMod.getPosts({
      filter: cfg.filter,
      page: 1,
      providerValue: cfg.value,
      signal: ac.signal,
      providerContext,
    });
    report.catalog = posts.length > 0 ? `OK (${posts.length})` : "EMPTY";

    // 2. Search
    const search = await postsMod.getSearchPosts({
      searchQuery: cfg.query,
      page: 1,
      providerValue: cfg.value,
      signal: ac.signal,
      providerContext,
    });
    report.search = search.length > 0 ? `OK (${search.length})` : "EMPTY";

    const first = search[0] || posts[0];
    if (!first) {
      report.error = "No items returned from catalog or search";
    } else {
      report.sampleTitle = first.title;
      // 3. Meta + Episodes
      const meta = await metaMod.getMeta({
        link: first.link,
        provider: cfg.value,
        providerContext,
      });
      report.meta = meta?.title ? "OK" : "EMPTY";
      const epGroup = (meta?.linkList || []).find((g) => (g.directLinks || []).length > 0);
      report.episodes = epGroup ? epGroup.directLinks.length : 0;

      // 4. Stream / official trailer check
      if (epGroup && epGroup.directLinks[0]) {
        const streams = await streamMod.getStream({
          link: epGroup.directLinks[0].link,
          type: meta.type || "series",
          signal: ac.signal,
          providerContext,
        });
        report.stream = streams.length > 0 ? `OK (${streams[0].type})` : "METADATA_ONLY";
      } else {
        report.stream = "METADATA_ONLY";
      }
    }
  } catch (err) {
    report.error = err.message;
  }

  report.latencyMs = Date.now() - start;
  return report;
}

async function testFallback() {
  const { HimeEveProviderRegistry } = loadTsModule("providers/registry.ts");
  const reg = new HimeEveProviderRegistry([
    { display_name: "Dead Primary", value: "deadAnime", version: "1.0", type: "anime", priority: 1, disabled: false },
    { display_name: "Kitsu Backup", value: "kitsuAnime", version: "1.0", type: "anime", priority: 2, disabled: false },
  ]);

  reg.registerAdapter("deadAnime", {
    getPosts: async () => { throw new Error("Simulated timeout"); },
    getSearchPosts: async () => { throw new Error("Simulated 503"); },
    getMeta: async () => { throw new Error("Simulated down"); },
  });
  const kitsuPosts = loadTsModule("providers/kitsuAnime/posts.ts");
  const kitsuMeta = loadTsModule("providers/kitsuAnime/meta.ts");
  reg.registerAdapter("kitsuAnime", {
    getPosts: kitsuPosts.getPosts,
    getSearchPosts: kitsuPosts.getSearchPosts,
    getMeta: kitsuMeta.getMeta,
  });

  const ac = new AbortController();
  const res = await reg.fetchWithFallback("anime", (adapter, entry) =>
    adapter.getSearchPosts({
      searchQuery: "Frieren",
      page: 1,
      providerValue: entry.value,
      signal: ac.signal,
      providerContext,
    }),
  );

  return {
    passed: res.provider === "kitsuAnime" && res.data.length > 0 && res.attempted.includes("deadAnime"),
    selectedProvider: res.provider,
    attempted: res.attempted,
    errors: res.errors,
    resultCount: res.data.length,
  };
}

(async () => {
  console.log("=== HimeEve Live Provider Integration Test ===");
  const results = [];
  for (const cfg of TESTS) {
    const r = await testOne(cfg);
    results.push(r);
    console.log(JSON.stringify(r));
  }

  console.log("\n=== Automatic Fallback Test (deadAnime -> kitsuAnime) ===");
  const fb = await testFallback();
  console.log(JSON.stringify(fb, null, 2));

  console.log("\n=== Manifest Summary ===");
  const active = manifest.filter((m) => !m.disabled).length;
  console.log(`Total: ${manifest.length}, Active: ${active}, Disabled/Legacy: ${manifest.length - active}`);

  if (!fb.passed) process.exit(1);
})();
