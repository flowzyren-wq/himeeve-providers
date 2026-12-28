/**
 * End-to-end integration tests for HimeEve Centralized Provider Backend (YouTube-free).
 * Boots backend/server.js against a temporary copy of manifest.json (never mutates prod manifest!).
 */

"use strict";

const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.join(__dirname, "..");
const PROD_MANIFEST = path.join(ROOT, "manifest.json");
const TOKEN = "test-secret-token-himeeve-123";

function startMockSources() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (req.url === "/good-catalog.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({
          items: [
            {
              title: "Film Test Backend",
              year: 2026,
              category: "film",
              streamUrl: "https://video.blender.org/download/web-videos/test-1080.mp4",
              streamType: "mp4",
              quality: "1080p",
            },
          ],
        }));
      }
      if (req.url === "/sample.m3u8") {
        res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
        return res.end(
          "#EXTM3U\n" +
          '#EXTINF:-1 tvg-logo="https://example.com/logo.png",Kanal Film Test\n' +
          "https://video.blender.org/static/streaming-playlists/hls/test/master.m3u8\n"
        );
      }
      if (req.url === "/dead-catalog.json") {
        res.writeHead(500);
        return res.end("boom");
      }
      res.writeHead(404);
      res.end("not found");
    });
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      resolve({ srv, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function waitForHealth(baseUrl, timeoutMs = 8000) {
  const start = Date.now();
  return new Promise(async (resolve, reject) => {
    while (Date.now() - start < timeoutMs) {
      try {
        const r = await fetch(`${baseUrl}/health`);
        if (r.ok) return resolve();
      } catch {}
      await new Promise((r) => setTimeout(r, 120));
    }
    reject(new Error("Backend did not become healthy in time"));
  });
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "himeeve-backend-test-"));
  const tmpManifest = path.join(tmpDir, "manifest.json");
  fs.copyFileSync(PROD_MANIFEST, tmpManifest);

  const mock = await startMockSources();
  const backendPort = 18787 + Math.floor(Math.random() * 500);
  const baseUrl = `http://127.0.0.1:${backendPort}`;

  const child = spawn(process.execPath, [path.join(ROOT, "backend", "server.js")], {
    env: {
      ...process.env,
      PORT: String(backendPort),
      HOST: "127.0.0.1",
      MANIFEST_FILE: tmpManifest,
      ADMIN_TOKEN: TOKEN,
      ALLOW_PRIVATE_HTTP_FOR_TESTS: "1",
      CATALOG_CACHE_TTL_MS: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let passed = 0;
  async function check(name, fn) {
    await fn();
    passed++;
    console.log(`PASS | ${name}`);
  }

  try {
    await waitForHealth(baseUrl);

    await check("GET /health returns valid summary & zero YouTube / archive.org", async () => {
      const r = await fetch(`${baseUrl}/health`);
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert.strictEqual(j.ok, true);
      assert.strictEqual(j.archiveOrgExcluded, true);
      assert.strictEqual(j.summary.directPlayable, 13);
    });

    await check("GET /admin serves Pure Light HTML dashboard without YouTube clutter", async () => {
      const r = await fetch(`${baseUrl}/admin`);
      assert.strictEqual(r.status, 200);
      const html = await r.text();
      assert.ok(html.includes("HimeEve · Pusat Kelola Provider"));
      assert.ok(!/youtube/i.test(html));
    });

    await check("GET /manifest.json returns live array with no-store, zero youtube_rss & zero archive.org", async () => {
      const r = await fetch(`${baseUrl}/manifest.json`);
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.headers.get("cache-control"), "no-store");
      const list = await r.json();
      const raw = JSON.stringify(list).toLowerCase();
      assert.strictEqual(list.length, 15);
      assert.ok(!raw.includes("archive.org"));
      assert.ok(!raw.includes("youtube_rss"));
    });

    await check("POST /api/providers rejects missing ADMIN_TOKEN with 401", async () => {
      const r = await fetch(`${baseUrl}/api/providers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: `${mock.url}/good-catalog.json`, type: "film" }),
      });
      assert.strictEqual(r.status, 401);
    });

    await check("POST /api/providers rejects archive.org & plain external HTTP with 400", async () => {
      for (const bad of ["https://archive.org/services/test.json", "http://example.com/feed.json"]) {
        const r = await fetch(`${baseUrl}/api/providers`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
          body: JSON.stringify({ input: bad, type: "film" }),
        });
        assert.strictEqual(r.status, 400);
      }
    });

    let addedId = "";
    await check("POST /api/providers?verify=1 adds & live-probes custom_json provider", async () => {
      const r = await fetch(`${baseUrl}/api/providers?verify=1`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
          input: `${mock.url}/good-catalog.json`,
          display_name: "Mock Good Film",
          type: "film",
          priority: 1,
        }),
      });
      assert.strictEqual(r.status, 201);
      const j = await r.json();
      assert.strictEqual(j.probe.ok, true);
      assert.strictEqual(j.probe.sampleTitle, "Film Test Backend");
      addedId = j.provider.value;
    });

    await check("POST /api/providers rejects dead provider when verify=1 (422)", async () => {
      const r = await fetch(`${baseUrl}/api/providers?verify=1`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ input: `${mock.url}/dead-catalog.json`, display_name: "Dead Feed", type: "film" }),
      });
      assert.strictEqual(r.status, 422);
    });

    let deadId = "";
    await check("POST /api/providers saves dead provider for fault-isolation test", async () => {
      const r = await fetch(`${baseUrl}/api/providers`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ input: `${mock.url}/dead-catalog.json`, display_name: "Dead Feed", type: "film", priority: 2 }),
      });
      assert.strictEqual(r.status, 201);
      deadId = (await r.json()).provider.value;
    });

    await check("GET /api/catalog aggregates healthy providers even when one fails", async () => {
      const r = await fetch(`${baseUrl}/api/catalog?category=film&q=Film+Test+Backend`);
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert.ok(j.items.some((i) => i.title === "Film Test Backend"));
      assert.ok(j.errors.some((e) => e.provider === deadId));
    });

    await check("POST /api/providers/preview auto-detects custom_json format & metadata", async () => {
      const r = await fetch(`${baseUrl}/api/providers/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ input: `${mock.url}/good-catalog.json` }),
      });
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert.strictEqual(j.detectedFormat, "custom_json");
      assert.strictEqual(j.samples[0].title, "Film Test Backend");
    });

    await check("POST /api/providers/preview auto-detects #EXTM3U HLS playlist", async () => {
      const r = await fetch(`${baseUrl}/api/providers/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ input: `${mock.url}/sample.m3u8`, type: "film" }),
      });
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert.strictEqual(j.detectedFormat, "m3u_playlist");
      assert.strictEqual(j.itemCount, 1);
      assert.strictEqual(j.samples[0].title, "Kanal Film Test");
    });

    await check("PUT /api/providers/:value toggles disabled state and persists to manifest.json", async () => {
      const r = await fetch(`${baseUrl}/api/providers/${encodeURIComponent(addedId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ disabled: true, priority: 99 }),
      });
      assert.strictEqual(r.status, 200);
      const disk = JSON.parse(fs.readFileSync(tmpManifest, "utf8"));
      const hit = disk.find((p) => p.value === addedId);
      assert.strictEqual(hit.disabled, true);
      assert.strictEqual(hit.priority, 99);
    });

    await check("DELETE /api/providers/:value removes provider cleanly", async () => {
      const r = await fetch(`${baseUrl}/api/providers/${encodeURIComponent(deadId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${TOKEN}` },
      });
      assert.strictEqual(r.status, 200);
      const disk = JSON.parse(fs.readFileSync(tmpManifest, "utf8"));
      assert.ok(!disk.some((p) => p.value === deadId));
    });

    await check("GET /template-catalog.json returns valid Anime/Film/Tokusatsu template", async () => {
      const r = await fetch(`${baseUrl}/template-catalog.json`);
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert.strictEqual(j.items.length, 3);
    });

    console.log(`\nALL ${passed}/${passed} BACKEND INTEGRATION TESTS PASSED.`);
  } finally {
    child.kill("SIGTERM");
    mock.srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
