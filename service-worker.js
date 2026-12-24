const CACHE_PREFIX = "filelab-";
const CACHE_NAME = "filelab-offline-v4";
const PRECACHE_STATUS_URL = "/__filelab_precache_status__";
const NETWORK_FALLBACK_TIMEOUT_MS = 400;
const OFFLINE_COOLDOWN_MS = 5000;

let offlineCooldownUntil = 0;

function normalizeManifest(raw) {
    if (Array.isArray(raw)) {
        return { required: raw, optional: [] };
    }
    if (raw && typeof raw === "object") {
        return {
            required: Array.isArray(raw.required) ? raw.required : [],
            optional: Array.isArray(raw.optional) ? raw.optional : []
        };
    }
    return { required: [], optional: [] };
}

function synthesizeRangeResponse(fullResponse, rangeHeader) {
    return fullResponse.arrayBuffer().then((buf) => {
        const total = buf.byteLength;
        const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!m || total === 0) {
            return new Response(buf, {
                status: 200,
                headers: fullResponse.headers
            });
        }

        const startStr = m[1];
        const endStr = m[2];
        let start = startStr !== "" ? Number(startStr) : 0;
        let end = endStr !== "" ? Number(endStr) : total - 1;

        if (startStr === "" && endStr !== "") {
            const suffix = Number(endStr);
            start = Math.max(0, total - suffix);
            end = total - 1;
        }

        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || start > end) {
            return new Response(null, {
                status: 416,
                statusText: "Range Not Satisfiable",
                headers: {
                    "Content-Range": `bytes */${total}`
                }
            });
        }

        end = Math.min(end, total - 1);
        const sliced = buf.slice(start, end + 1);
        const headers = new Headers(fullResponse.headers);
        headers.set("Content-Range", `bytes ${start}-${end}/${total}`);
        headers.set("Content-Length", String(sliced.byteLength));
        headers.set("Accept-Ranges", "bytes");

        return new Response(sliced, {
            status: 206,
            statusText: "Partial Content",
            headers
        });
    });
}

async function fetchWithDeadline(req, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(req, { cache: "no-store", signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

self.addEventListener("install", (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_NAME);
        const resp = await fetch("/precache-manifest.json", { cache: "no-store" });
        if (!resp.ok) {
            throw new Error(`Failed to fetch /precache-manifest.json (${resp.status})`);
        }

        const manifest = normalizeManifest(await resp.json());
        const batchSize = 20;
        let requiredCached = 0;

        // Required core assets MUST all cache cleanly or install fails
        for (let i = 0; i < manifest.required.length; i += batchSize) {
            const batch = manifest.required.slice(i, i + batchSize);
            await Promise.all(
                batch.map(async (u) => {
                    const r = await fetch(u, { cache: "no-store" });
                    if (!r.ok || r.status !== 200) {
                        throw new Error(`Required offline asset failed (${r.status}): ${u}`);
                    }
                    await cache.put(u, r);
                    requiredCached++;
                })
            );
        }

        // Optional assets cache best-effort and report telemetry
        let optionalCached = 0;
        const failedOptional = [];
        for (let i = 0; i < manifest.optional.length; i += batchSize) {
            const batch = manifest.optional.slice(i, i + batchSize);
            const settled = await Promise.allSettled(
                batch.map(async (u) => {
                    const r = await fetch(u, { cache: "no-store" });
                    if (!r.ok || r.status !== 200) {
                        throw new Error(`HTTP ${r.status}`);
                    }
                    await cache.put(u, r);
                    return u;
                })
            );
            for (let j = 0; j < settled.length; j++) {
                if (settled[j].status === "fulfilled") {
                    optionalCached++;
                } else {
                    failedOptional.push(batch[j]);
                }
            }
        }

        const statusPayload = {
            cacheName: CACHE_NAME,
            complete: requiredCached === manifest.required.length,
            requiredTotal: manifest.required.length,
            requiredCached,
            optionalTotal: manifest.optional.length,
            optionalCached,
            failedOptional,
            installedAt: new Date().toISOString()
        };

        await cache.put(
            PRECACHE_STATUS_URL,
            new Response(JSON.stringify(statusPayload), {
                status: 200,
                headers: { "Content-Type": "application/json; charset=utf-8" }
            })
        );

        await self.skipWaiting();
    })());
});

self.addEventListener("activate", (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        // Scoped deletion: preserve unrelated caches on the same origin
        await Promise.all(
            keys
                .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
                .map((k) => caches.delete(k))
        );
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

    const rangeHeader = req.headers.get("range");

    // HTTP Range requests: never cache 206 Partial Content; synthesize 206 from cached 200 when offline
    if (rangeHeader) {
        event.respondWith((async () => {
            if (navigator.onLine && Date.now() >= offlineCooldownUntil) {
                try {
                    return await fetch(req);
                } catch {
                    offlineCooldownUntil = Date.now() + OFFLINE_COOLDOWN_MS;
                }
            }
            const cache = await caches.open(CACHE_NAME);
            const cachedFull = await cache.match(url.pathname);
            if (cachedFull && cachedFull.status === 200) {
                return synthesizeRangeResponse(cachedFull, rangeHeader);
            }
            return new Response("Offline and uncached range target", { status: 503 });
        })());
        return;
    }

    // Serve precache install status directly from active cache
    if (url.pathname === PRECACHE_STATUS_URL) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE_NAME);
            const cached = await cache.match(PRECACHE_STATUS_URL);
            return cached || new Response(JSON.stringify({ complete: false, requiredCached: 0 }), {
                status: 200,
                headers: { "Content-Type": "application/json; charset=utf-8" }
            });
        })());
        return;
    }

    // Immutable local vendor/asset bundles: Cache-first for instant offline load
    if (isImmutableAsset(url.pathname)) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE_NAME);
            const cached = await cache.match(url.pathname);
            if (cached) return cached;
            const netResp = await fetch(req);
            if (netResp && netResp.status === 200 && netResp.type === "basic") {
                await cache.put(url.pathname, netResp.clone());
            }
            return netResp;
        })());
        return;
    }

    // App modules, HTML, and tests: Fast network probe with short-circuit offline Cache Storage fallback
    event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(req) || await cache.match(url.pathname);

        if (cached && (!navigator.onLine || Date.now() < offlineCooldownUntil)) {
            return cached;
        }

        try {
            const netResp = cached
                ? await fetchWithDeadline(req, NETWORK_FALLBACK_TIMEOUT_MS)
                : await fetch(req, { cache: "no-store" });
            offlineCooldownUntil = 0;
            if (netResp && netResp.status === 200 && netResp.type === "basic") {
                await cache.put(url.pathname, netResp.clone());
            }
            return netResp;
        } catch {
            offlineCooldownUntil = Date.now() + OFFLINE_COOLDOWN_MS;
            if (cached) return cached;
            if (req.mode === "navigate" && !url.pathname.startsWith("/tests/")) {
                const indexFallback = await cache.match("/index.html") || await cache.match("/");
                if (indexFallback) return indexFallback;
            }
            throw new Error(`Offline and uncached: ${url.pathname}`);
        }
    })());
});
