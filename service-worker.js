const CACHE_NAME = "filelab-offline-v2";

self.addEventListener("install", (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
            const resp = await fetch("/precache-manifest.json", { cache: "no-store" });
            if (resp.ok) {
                const urls = await resp.json();
                const batchSize = 24;
                for (let i = 0; i < urls.length; i += batchSize) {
                    const batch = urls.slice(i, i + batchSize);
                    await Promise.allSettled(
                        batch.map(async (u) => {
                            const r = await fetch(u, { cache: "no-store" });
                            if (r.ok) await cache.put(u, r);
                        })
                    );
                }
            }
        } catch (err) {
            console.warn("Precache manifest fetch failed:", err);
        }
        await self.skipWaiting();
    })());
});

self.addEventListener("activate", (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
        await self.clients.claim();
    })());
});

function isImmutableAsset(pathname) {
    return pathname.startsWith("/vendor/") || pathname.startsWith("/assets/");
}

self.addEventListener("fetch", (event) => {
    const req = event.request;
    if (req.method !== "GET") return;
    const url = new URL(req.url);

    // Strictly refuse external origins to enforce local-only offline security
    if (url.origin !== self.location.origin) {
        return;
    }

    // Immutable local vendor/asset bundles: Cache-first for instant offline load
    if (isImmutableAsset(url.pathname)) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE_NAME);
            const cached = await cache.match(url.pathname);
            if (cached) return cached;
            const netResp = await fetch(req);
            if (netResp && netResp.ok) {
                await cache.put(url.pathname, netResp.clone());
            }
            return netResp;
        })());
        return;
    }

    // App modules, HTML, and tests: Network-first with immediate Cache Storage fallback offline
    event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
            const netResp = await fetch(req, { cache: "no-store" });
            if (netResp && netResp.ok) {
                await cache.put(url.pathname, netResp.clone());
            }
            return netResp;
        } catch {
            const cached = await cache.match(req) || await cache.match(url.pathname);
            if (cached) return cached;
            if (req.mode === "navigate" && !url.pathname.startsWith("/tests/")) {
                const indexFallback = await cache.match("/index.html") || await cache.match("/");
                if (indexFallback) return indexFallback;
            }
            throw new Error(`Offline and uncached: ${url.pathname}`);
        }
    })());
});
