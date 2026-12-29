/**
 * Zero-dependency unit tests for the Cloudflare Worker backend (runs on Node 22).
 * Uses an in-memory mock for env.PROVIDERS_KV and a local test HTTP server for preview/fetch.
 */
"use strict";

const assert = require("assert");
const http = require("http");
const path = require("path");
const { pathToFileURL } = require("url");

function createMockKv() {
  const store = new Map();
  return {
    async get(key, type) {
      const val = store.get(key);
      if (val === undefined) return null;
      return type === "json" ? JSON.parse(val) : val;
    },
    async put(key, value) {
      store.set(key, String(value));
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

function startFixtureServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === "/catalog.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({
          items: [
            { title: "Test Anime", year: 2026, category: "anime", streamUrl: "https://cdn.example.com/a.m3u8" },
          ],
        }));
      }
      if (req.url === "/list.m3u") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        return res.end("#EXTM3U\n#EXTINF:-1,Channel Satu\nhttps://cdn.example.com/live.m3u8\n");
      }
      res.writeHead(404);
      res.end();
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

(async () => {
  const workerUrl = pathToFileURL(path.join(__dirname, "..", "backend", "cloudflare", "src", "worker.js")).href;
  const worker = (await import(workerUrl)).default;
  const { server, port } = await startFixtureServer();
  const baseFixture = `http://127.0.0.1:${port}`;
  const env = {
    PROVIDERS_KV: createMockKv(),
    ADMIN_USER: "himeadmin",
    ADMIN_PASS: "SuperSecretPass!2026",
    ADMIN_TOKEN: "test-secret-cf-token",
    ALLOW_PRIVATE_HTTP_FOR_TESTS: "1",
  };
  const tokenHeaders = {
    Authorization: "Bearer test-secret-cf-token",
    "Content-Type": "application/json",
  };

  let passed = 0;
  async function check(name, fn) {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  }

  try {
    await check("GET /health reports cloudflare-worker v1.2.0, loginConfigured, KV bound", async () => {
      const r = await worker.fetch(new Request("https://api.test/health"), env);
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert.strictEqual(j.runtime, "cloudflare-worker");
      assert.strictEqual(j.version, "1.2.0");
      assert.strictEqual(j.kvBound, true);
      assert.strictEqual(j.loginConfigured, true);
      assert.strictEqual(j.archiveOrgExcluded, true);
    });

    await check("GET /admin serves login screen + ingest UI without YouTube RSS", async () => {
      const r = await worker.fetch(new Request("https://api.test/admin"), env);
      assert.strictEqual(r.status, 200);
      const html = await r.text();
      assert.ok(html.includes("loginView"));
      assert.ok(html.includes("/api/auth/login"));
      assert.ok(html.includes("/api/providers/ingest"));
      assert.ok(!html.toLowerCase().includes("youtube_rss"));
      assert.ok(!html.toLowerCase().includes("official_youtube"));
    });

    await check("GET /api/format exposes AI-readable schema with zero youtube_rss", async () => {
      const r = await worker.fetch(new Request("https://api.test/api/format"), env);
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert.strictEqual(j.policy.archiveOrgForbidden, true);
      assert.strictEqual(j.policy.youtubeRssIncluded, false);
      assert.ok(j.endpoints.ingestScrapedJson.includes("/api/providers/ingest"));
      assert.ok(j.auth.loginEndpoint.includes("/api/auth/login"));
    });

    await check("POST /api/auth/login rejects wrong creds and issues valid 24h Bearer token", async () => {
      const bad = await worker.fetch(
        new Request("https://api.test/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: "himeadmin", password: "wrong" }),
        }),
        env
      );
      assert.strictEqual(bad.status, 401);

      const good = await worker.fetch(
        new Request("https://api.test/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: "himeadmin", password: "SuperSecretPass!2026" }),
        }),
        env
      );
      assert.strictEqual(good.status, 200);
      const sess = await good.json();
      assert.ok(sess.token.startsWith("hs."));
      assert.strictEqual(sess.username, "himeadmin");

      const me = await worker.fetch(
        new Request("https://api.test/api/auth/me", {
          headers: { Authorization: `Bearer ${sess.token}` },
        }),
        env
      );
      assert.strictEqual(me.status, 200);
      const mej = await me.json();
      assert.strictEqual(mej.authenticated, true);
      assert.strictEqual(mej.username, "himeadmin");
    });

    await check("POST /api/providers/ingest hosts scraped JSON, skips archive.org, updates manifest, and cleans up on DELETE", async () => {
      const login = await (
        await worker.fetch(
          new Request("https://api.test/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: "himeadmin", password: "SuperSecretPass!2026" }),
          }),
          env
        )
      ).json();
      const sessHeaders = {
        Authorization: `Bearer ${login.token}`,
        "Content-Type": "application/json",
      };

      const ingestRes = await worker.fetch(
        new Request("https://api.test/api/providers/ingest", {
          method: "POST",
          headers: sessHeaders,
          body: JSON.stringify({
            value: "scraper_ai_test",
            display_name: "AI Scraped Anime",
            type: "anime",
            priority: 4,
            items: [
              { title: "Valid Anime", year: 2026, streamUrl: "https://cdn.example.com/ep1/master.m3u8", quality: "1080p HLS" },
              { title: "Blocked Archive", year: 2020, streamUrl: "https://archive.org/download/bad.mp4" },
            ],
          }),
        }),
        env
      );
      assert.strictEqual(ingestRes.status, 201);
      const ij = await ingestRes.json();
      assert.strictEqual(ij.itemCount, 1);
      assert.strictEqual(ij.skippedCount, 1);
      assert.strictEqual(ij.catalogUrl, "https://api.test/api/scraped/scraper_ai_test.json");

      const served = await worker.fetch(new Request(ij.catalogUrl), env);
      assert.strictEqual(served.status, 200);
      const sj = await served.json();
      assert.strictEqual(sj.items.length, 1);
      assert.strictEqual(sj.items[0].title, "Valid Anime");

      const m = await (await worker.fetch(new Request("https://api.test/manifest.json"), env)).json();
      assert.ok(m.some((p) => p.value === "scraper_ai_test" && p.baseUrl === ij.catalogUrl));

      const cat = await (await worker.fetch(new Request("https://api.test/api/catalog?category=anime"), env)).json();
      assert.ok(cat.items.some((x) => x.title === "Valid Anime"));

      const del = await worker.fetch(
        new Request("https://api.test/api/providers/scraper_ai_test", {
          method: "DELETE",
          headers: sessHeaders,
        }),
        env
      );
      assert.strictEqual(del.status, 200);

      const afterDel = await worker.fetch(new Request(ij.catalogUrl), env);
      assert.strictEqual(afterDel.status, 404);
    });

    await check("GET /manifest.json seeds cleanly with zero youtube_rss & zero archive.org", async () => {
      const r = await worker.fetch(new Request("https://api.test/manifest.json"), env);
      const raw = await r.text();
      assert.strictEqual(r.status, 200);
      assert.ok(!raw.includes("archive.org"));
      assert.ok(!raw.includes("youtube_rss"));
      assert.ok(Array.isArray(JSON.parse(raw)));
    });

    await check("POST /api/providers without auth returns 401 and rejects archive.org with 400", async () => {
      const unauth = await worker.fetch(
        new Request("https://api.test/api/providers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ baseUrl: "https://example.com/a.json" }),
        }),
        env
      );
      assert.strictEqual(unauth.status, 401);

      const bad = await worker.fetch(
        new Request("https://api.test/api/providers", {
          method: "POST",
          headers: tokenHeaders,
          body: JSON.stringify({ baseUrl: "https://archive.org/services/test.json" }),
        }),
        env
      );
      assert.strictEqual(bad.status, 400);
    });

    await check("POST /api/providers/preview auto-detects custom_json and #EXTM3U", async () => {
      const r1 = await worker.fetch(
        new Request("https://api.test/api/providers/preview", {
          method: "POST",
          headers: tokenHeaders,
          body: JSON.stringify({ input: `${baseFixture}/catalog.json` }),
        }),
        env
      );
      const j1 = await r1.json();
      assert.strictEqual(r1.status, 200);
      assert.strictEqual(j1.detectedFormat, "custom_json");

      const r2 = await worker.fetch(
        new Request("https://api.test/api/providers/preview", {
          method: "POST",
          headers: tokenHeaders,
          body: JSON.stringify({ input: `${baseFixture}/list.m3u`, type: "film" }),
        }),
        env
      );
      const j2 = await r2.json();
      assert.strictEqual(r2.status, 200);
      assert.strictEqual(j2.detectedFormat, "m3u_playlist");
    });

    await check("CRUD lifecycle persists in PROVIDERS_KV and reflects immediately in /manifest.json", async () => {
      const createRes = await worker.fetch(
        new Request("https://api.test/api/providers", {
          method: "POST",
          headers: tokenHeaders,
          body: JSON.stringify({
            value: "cf_test_anime",
            display_name: "CF Test Anime",
            type: "anime",
            baseUrl: `${baseFixture}/catalog.json`,
            priority: 5,
          }),
        }),
        env
      );
      assert.strictEqual(createRes.status, 201);

      let m = await (await worker.fetch(new Request("https://api.test/manifest.json"), env)).json();
      assert.ok(m.some((p) => p.value === "cf_test_anime" && p.priority === 5 && !p.disabled));

      const updRes = await worker.fetch(
        new Request("https://api.test/api/providers/cf_test_anime", {
          method: "PUT",
          headers: tokenHeaders,
          body: JSON.stringify({ disabled: true }),
        }),
        env
      );
      assert.strictEqual(updRes.status, 200);

      const delRes = await worker.fetch(
        new Request("https://api.test/api/providers/cf_test_anime", {
          method: "DELETE",
          headers: tokenHeaders,
        }),
        env
      );
      assert.strictEqual(delRes.status, 200);
    });

    await check("GET /api/catalog filters search query before limit slice and requires streamUrl", async () => {
      const ingestRes = await worker.fetch(
        new Request("https://api.test/api/providers/ingest", {
          method: "POST",
          headers: tokenHeaders,
          body: JSON.stringify({
            value: "search_order_test",
            display_name: "Search Order Test",
            type: "tokusatsu",
            priority: 1,
            items: [
              { title: "First Item Alpha", streamUrl: "https://cdn.example.com/1.m3u8" },
              { title: "Second Target Garo", streamUrl: "https://cdn.example.com/2.m3u8" },
            ],
          }),
        }),
        env
      );
      assert.strictEqual(ingestRes.status, 201);
      const res = await worker.fetch(new Request("https://api.test/api/catalog?category=tokusatsu&q=garo&limit=1"), env);
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.ok(data.items.some((x) => x.title === "Second Target Garo"), "Expected Garo item beyond limit=1 slice");
      assert.ok(data.items.every((x) => x.streamUrl && x.streamUrl.startsWith("https://")), "Every catalog item must have HTTPS streamUrl");
      await worker.fetch(new Request("https://api.test/api/providers/search_order_test", { method: "DELETE", headers: tokenHeaders }), env);
    });

    console.log(`\nALL ${passed}/${passed} CLOUDFLARE WORKER TESTS PASSED`);
  } finally {
    server.close();
  }
})();
