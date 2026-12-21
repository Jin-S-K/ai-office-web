/* AI 비서실 service worker — minimal, network-first, no stale API.
 *
 * Rules:
 *  - Never cache /api/ requests or any cross-origin request (Render relay, Google auth).
 *  - HTML/JS/CSS/manifest/icons: network-first (revalidate with the server, fall back
 *    to cache only when offline) so GitHub Pages updates show up immediately.
 *  - Old caches of this app are deleted on activate.
 */
"use strict";

const CACHE_PREFIX = "ai-office-web-";
const CACHE_NAME = CACHE_PREFIX + "shell-v2";

const PRECACHE_PATHS = [
  "./",
  "./styles.css",
  "./app.js",
  "./config.js",
  "./manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(
        PRECACHE_PATHS.map(async (path) => {
          const res = await fetch(new Request(path, { cache: "no-cache" }));
          if (res && res.ok) await cache.put(path, res);
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_err) {
    return;
  }

  // Cross-origin (relay API, accounts.google.com, gstatic) — leave untouched.
  if (url.origin !== self.location.origin) return;

  // API routes — never cached, always straight to the network.
  if (url.pathname.indexOf("/api/") !== -1) return;

  // Stay inside this app's scope (GitHub Pages project subpath) only.
  let scopePath = "/";
  try {
    scopePath = new URL(self.registration.scope).pathname;
  } catch (_err) {
    scopePath = "/";
  }
  if (url.pathname.indexOf(scopePath) !== 0) return;

  const isNavigation = req.mode === "navigate" || req.destination === "document";
  const isShell =
    isNavigation ||
    ["script", "style", "worker", "manifest", "image", "font"].includes(req.destination) ||
    /\.(?:html|js|css|webmanifest|png|svg|ico)$/i.test(url.pathname);
  if (!isShell) return;

  event.respondWith(networkFirst(req, isNavigation));
});

async function networkFirst(req, isNavigation) {
  const cache = await caches.open(CACHE_NAME);
  try {
    // Revalidate with the server (304 when unchanged), bypassing stale HTTP cache.
    const fresh = await fetch(req, { cache: "no-cache" });
    if (fresh && fresh.ok) {
      cache.put(req, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch (_err) {
    const cached = await cache.match(req);
    if (cached) return cached;
    if (isNavigation) {
      const shell = (await cache.match("./")) || (await cache.match("./index.html"));
      if (shell) return shell;
    }
    return new Response("오프라인 상태입니다. 인터넷 연결을 확인해 주세요.", {
      status: 503,
      statusText: "Offline",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
