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
    ADMIN_TOKEN: "test-secret-cf-token",
    ALLOW_PRIVATE_HTTP_FOR_TESTS: "1",
  };
  const authHeaders = {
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
    await check("GET /health reports cloudflare-worker, zero archive.org, KV bound", async () => {
      const r = await worker.fetch(new Request("https://api.test/health"), env);
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert.strictEqual(j.runtime, "cloudflare-worker");
      assert.strictEqual(j.kvBound, true);
      assert.strictEqual(j.archiveOrgExcluded, true);
      assert.ok(j.summary.total >= 13);
    });

    await check("GET /admin serves Pure Light HTML without YouTube RSS", async () => {
      const r = await worker.fetch(new Request("https://api.test/admin"), env);
      assert.strictEqual(r.status, 200);
      const html = await r.text();
      assert.ok(html.includes("HimeEve"));
      assert.ok(!html.toLowerCase().includes("youtube_rss"));
      assert.ok(!html.toLowerCase().includes("official_youtube"));
    });

    await check("GET /manifest.json seeds cleanly with zero youtube_rss & zero archive.org", async () => {
      const r = await worker.fetch(new Request("https://api.test/manifest.json"), env);
      const raw = await r.text();
      assert.strictEqual(r.status, 200);
      assert.ok(!raw.includes("archive.org"));
      assert.ok(!raw.includes("youtube_rss"));
      assert.ok(Array.isArray(JSON.parse(raw)));
    });

    await check("POST /api/providers without Bearer token returns 401", async () => {
      const r = await worker.fetch(
        new Request("https://api.test/api/providers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ baseUrl: "https://example.com/a.json" }),
        }),
        env
      );
      assert.strictEqual(r.status, 401);
    });

    await check("POST /api/providers rejects archive.org with 400", async () => {
      const r = await worker.fetch(
        new Request("https://api.test/api/providers", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ baseUrl: "https://archive.org/services/test.json" }),
        }),
        env
      );
      assert.strictEqual(r.status, 400);
    });

    await check("POST /api/providers/preview auto-detects custom_json and #EXTM3U", async () => {
      const r1 = await worker.fetch(
        new Request("https://api.test/api/providers/preview", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ input: `${baseFixture}/catalog.json` }),
        }),
        env
      );
      const j1 = await r1.json();
      assert.strictEqual(r1.status, 200);
      assert.strictEqual(j1.detectedFormat, "custom_json");
      assert.strictEqual(j1.itemCount, 1);

      const r2 = await worker.fetch(
        new Request("https://api.test/api/providers/preview", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ input: `${baseFixture}/list.m3u`, type: "film" }),
        }),
        env
      );
      const j2 = await r2.json();
      assert.strictEqual(r2.status, 200);
      assert.strictEqual(j2.detectedFormat, "m3u_playlist");
      assert.strictEqual(j2.itemCount, 1);
    });

    await check("CRUD lifecycle persists in PROVIDERS_KV and reflects immediately in /manifest.json", async () => {
      const createRes = await worker.fetch(
        new Request("https://api.test/api/providers", {
          method: "POST",
          headers: authHeaders,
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
          headers: authHeaders,
          body: JSON.stringify({ disabled: true }),
        }),
        env
      );
      assert.strictEqual(updRes.status, 200);

      m = await (await worker.fetch(new Request("https://api.test/manifest.json"), env)).json();
      assert.strictEqual(m.find((p) => p.value === "cf_test_anime").disabled, true);

      const delRes = await worker.fetch(
        new Request("https://api.test/api/providers/cf_test_anime", {
          method: "DELETE",
          headers: authHeaders,
        }),
        env
      );
      assert.strictEqual(delRes.status, 200);

      m = await (await worker.fetch(new Request("https://api.test/manifest.json"), env)).json();
      assert.ok(!m.some((p) => p.value === "cf_test_anime"));
    });

    console.log(`\nALL ${passed}/${passed} CLOUDFLARE WORKER TESTS PASSED`);
  } finally {
    server.close();
  }
})();
