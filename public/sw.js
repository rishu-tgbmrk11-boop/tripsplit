/*
 * TripSplit service worker: lets the installed app open with no network.
 *
 * - Pages: network first (always fresh when online); offline, the copy saved the last time this
 *   phone opened that page. The trip's data comes from the app's own copy on the phone
 *   (localStorage), and changes made offline wait in its outbox until the network is back.
 * - Built JS/CSS/fonts (/_next/static, content-hashed, never change): cache first.
 * - Never cached: the API (live data and the real-time stream), Next.js router payloads,
 *   other websites (maps, place search).
 */
const CACHE = "tripsplit-v1";
const OFFLINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TripSplit · offline</title>
<style>body{font-family:system-ui,sans-serif;background:#f6f6fb;color:#18181b;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center}a{color:#4b45e0;font-weight:600}</style></head>
<body><div><p style="font-size:20px;font-weight:700">You're offline</p><p style="color:#52525b">This page isn't saved on this phone yet.<br>Trips you have opened before still work offline.</p><p><a href="/">Go to your trips</a></p></div></body></html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(["/", "/trip", "/icon-192.png"]))
      .catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

/** The page sends what it loaded before this worker was running, so a first visit works offline too. */
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "cache" || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      for (const u of data.urls.slice(0, 200)) {
        try {
          const url = new URL(u, self.location.origin);
          if (url.origin !== self.location.origin) continue;
          const isPage = !url.pathname.startsWith("/_next/") && !url.pathname.startsWith("/api/") && !/\.\w+$/.test(url.pathname);
          const isStatic = url.pathname.startsWith("/_next/static/");
          if (!isPage && !isStatic) continue;
          const key = isPage ? url.pathname : url.href;
          if (isStatic && (await cache.match(key))) continue;
          const res = await fetch(isPage ? url.pathname : url.href, { credentials: "same-origin" });
          if (res.ok && res.type === "basic") await cache.put(key, res);
        } catch {
          /* offline or gone: skip */
        }
      }
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  if (req.headers.get("RSC") || url.searchParams.has("_rsc")) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok && res.type === "basic") cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          const res = await fetch(req);
          if (res.ok && res.type === "basic") cache.put(url.pathname, res.clone());
          return res;
        } catch {
          // Every /t/<id> is the same static page (the id is read in the browser), so any trip
          // whose data is saved on this phone opens from the cached copy of /trip.
          return (
            (await cache.match(url.pathname)) ??
            (url.pathname.startsWith("/t/") ? await cache.match("/trip") : undefined) ??
            new Response(OFFLINE_HTML, { status: 503, headers: { "content-type": "text/html; charset=utf-8" } })
          );
        }
      })(),
    );
    return;
  }

  // Icons and other public files: cached copy if offline.
  if (/\.(png|svg|ico|webmanifest)$/.test(url.pathname) || url.pathname === "/manifest.webmanifest") {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        try {
          const res = await fetch(req);
          if (res.ok) cache.put(req, res.clone());
          return res;
        } catch {
          const hit = await cache.match(req);
          if (hit) return hit;
          throw new Error("offline");
        }
      }),
    );
  }
});
