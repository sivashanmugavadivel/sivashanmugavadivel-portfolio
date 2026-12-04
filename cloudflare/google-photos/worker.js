/*
 * Google Photos shared albums → JSON, for the website's ride and vlog pages.
 * Platform: Cloudflare Workers. No bindings, no secrets.
 *
 * Deployed by hand, like cloudflare/siva-ai/worker.js:
 *   Cloudflare dashboard → Workers & Pages → Create → Worker → name it
 *   "siva-photos" → Deploy → Edit code → paste this file → Deploy.
 * Its URL is then https://siva-photos.<account>.workers.dev/ — the site's
 * client (src/data/googlePhotos.js) points there. Another name works too;
 * set VITE_GOOGLE_PHOTOS_URL to the URL when building.
 *
 * Under `pnpm dev` the site does not call the deployed Worker: Vite runs this
 * same file locally at /api/google-photos (see vite.config.js).
 *
 * ── THE REQUEST ─────────────────────────────────────────────────────────
 *   GET /?album=<share link>[&pick=N]
 *
 *   album  a Google Photos SHARE link — https://photos.app.goo.gl/… (what
 *          Share → Create link gives) or https://photos.google.com/share/…?key=…
 *          Nothing else is fetched, so this cannot be used as an open proxy.
 *   pick   optional; return only N photos, spread evenly through the album
 *          (first and last included). Without it, every photo on the page.
 *
 *   → { album, title, count, videos, more, photos: [{ id, url, width, height, taken }] }
 *
 *   `url` is the bare image address. Append a size to use it:
 *   url + "=w1600-h1600" (fit inside), url + "=w400-h400-c" (crop square).
 *
 * ── HOW IT WORKS, AND WHY IT IS FRAGILE ─────────────────────────────────
 *   Google's Photos API cannot read albums the app did not create, since
 *   March 2025. So this reads the album's public share page the way a browser
 *   would, and pulls the photo list out of the data block the page boots from
 *   (AF_initDataCallback, key 'ds:1'). That block is not a documented API:
 *   if Google changes the page, the parse fails and every album answers 502
 *   until this file is updated. The site shows nothing for an album then —
 *   it never breaks the page.
 *
 *   The share page only carries the album's first 300 items. The rest come from
 *   the call Google's own page makes as you scroll (batchexecute, rpc
 *   'snAcKc'), one batch per call, until its page token runs out — up to
 *   MAX_PAGES batches. That call is undocumented too, so it is best-effort: if
 *   one fails, the photos read so far are kept and `more` is set, rather than
 *   the album failing outright.
 *
 *   Videos are left out of `photos` (their stills would show as photos) and
 *   counted in `videos`.
 */

// ==========================================
// CONFIGURATION
// ==========================================

const ALLOWED_ORIGINS = [
  "https://sivashanmugavadivel.in",
  "https://www.sivashanmugavadivel.in"
];

// `pnpm dev` / `pnpm preview` on this machine
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

// How long one read of an album is reused at Cloudflare's edge before Google
// is asked again. A photo added to the album shows up within this long.
const EDGE_CACHE_SECONDS = 60 * 60;

// How long a visitor's browser keeps the answer.
const BROWSER_CACHE_SECONDS = 10 * 60;

const FETCH_TIMEOUT_MS = 15000;

// Batches read after the share page's first 300 items, at roughly 300 each —
// so albums of up to ~2,000 items are read whole.
const MAX_PAGES = 6;

const MAX_PICK = 200;

// Google serves the full page to browsers; a bare fetch can get a stripped one.
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0 Safari/537.36";

// ==========================================
// ALBUM LINKS
// ==========================================

/**
 * The canonical form of a share link, or null for anything that is not one.
 * Tracking parameters (?si=…) are dropped, so the same album shares one cache
 * entry however its link was copied.
 */
function albumUrlOf(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { return null; }
  if (u.protocol !== "https:") return null;

  if (u.hostname === "photos.app.goo.gl") {
    const m = u.pathname.match(/^\/([\w-]+)\/?$/);
    return m ? `https://photos.app.goo.gl/${m[1]}` : null;
  }
  if (u.hostname === "photos.google.com") {
    const m = u.pathname.match(/^\/share\/([\w-]+)\/?$/);
    const key = u.searchParams.get("key");
    return m && key && /^[\w-]+$/.test(key)
      ? `https://photos.google.com/share/${m[1]}?key=${key}`
      : null;
  }
  return null;
}

// ==========================================
// PARSING THE SHARE PAGE
// ==========================================

/**
 * The `data:` array of one AF_initDataCallback block, cut out by matching
 * brackets. The block itself is a JS object literal with unquoted keys, so it
 * is not JSON — but its data array is, and JSON.parse takes it as it stands.
 */
function bootData(html, key) {
  const start = html.indexOf(`AF_initDataCallback({key: '${key}'`);
  if (start < 0) return null;
  const at = html.indexOf("data:", start);
  if (at < 0) return null;
  const from = html.indexOf("[", at);
  if (from < 0) return null;

  let depth = 0;
  let inString = false;
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) {
      try { return JSON.parse(html.slice(from, i + 1)); } catch { return null; }
    }
  }
  return null;
}

/**
 * One album item → a photo, or null.
 *
 *   [ id, [url, width, height, …], takenMs, hash, 0, addedMs, …, {meta} ]
 *
 * A video carries a "76647426" entry (its playback info) in the trailing
 * metadata object; photos do not.
 */
function itemOf(e) {
  if (!Array.isArray(e) || typeof e[0] !== "string") return null;
  const d = e[1];
  if (!Array.isArray(d) || typeof d[0] !== "string") return null;
  if (!d[0].startsWith("https://lh3.googleusercontent.com/")) return null;
  if (!Number.isFinite(d[1]) || !Number.isFinite(d[2])) return null;

  const meta = e[e.length - 1];
  const video = !!meta && typeof meta === "object" && !Array.isArray(meta) && "76647426" in meta;

  return {
    id: e[0],
    url: d[0],
    width: d[1],
    height: d[2],
    taken: typeof e[2] === "number" ? e[2] : null,
    video
  };
}

/** A page token, or "" once the album has run out. */
const pageTokenOf = t => (typeof t === "string" && t ? t : "");

/** The share page → the album's title, its first batch, and the next page's token. */
function parseSharePage(html) {
  const data = bootData(html, "ds:1");
  if (!Array.isArray(data) || !Array.isArray(data[1])) return null;
  const info = Array.isArray(data[3]) ? data[3] : [];
  return {
    title: typeof info[1] === "string" ? info[1].trim() : "",
    items: data[1].map(itemOf).filter(Boolean),
    token: pageTokenOf(data[2])
  };
}

/** A value from the share page's boot config — its build label, its session id. */
function bootValue(html, name) {
  const m = html.match(new RegExp(`"${name}":"([^"]+)"`));
  return m ? m[1] : "";
}

/**
 * The batch after `token`, by the call Google's page makes as you scroll.
 *
 * The answer is a ")]}'"-guarded stream of chunks; the one for this call is
 * a line starting [["wrb.fr","snAcKc", whose third element is a JSON string
 * holding the same [null, items, nextToken, …] shape as the share page's own.
 */
async function nextPage(share, token) {
  const qs = new URLSearchParams({ rpcids: "snAcKc", "source-path": share.path, hl: "en", rt: "c" });
  if (share.bl) qs.set("bl", share.bl);
  if (share.sid) qs.set("f.sid", share.sid);
  const body = new URLSearchParams({
    "f.req": JSON.stringify([[["snAcKc", JSON.stringify([share.id, token, null, share.key]), null, "generic"]]])
  });

  const res = await fetchWithTimeout(`https://photos.google.com/_/PhotosUi/data/batchexecute?${qs}`, {
    method: "POST",
    headers: {
      "User-Agent": BROWSER_UA,
      "Accept-Language": "en",
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8"
    },
    body
  });
  if (!res.ok) throw new Error(`paging answered ${res.status}`);

  const line = (await res.text()).split("\n").find(l => l.startsWith('[["wrb.fr","snAcKc"'));
  if (!line) throw new Error("paging answer had no album batch");
  const payload = JSON.parse(JSON.parse(line)[0][2]);
  if (!Array.isArray(payload) || !Array.isArray(payload[1])) throw new Error("paging batch unreadable");

  return { items: payload[1].map(itemOf).filter(Boolean), token: pageTokenOf(payload[2]) };
}

/** N items spread evenly from first to last. */
function pickEvenly(list, n) {
  if (!(n > 0) || n >= list.length) return list;
  if (n === 1) return [list[0]];
  const step = (list.length - 1) / (n - 1);
  return Array.from({ length: n }, (_, i) => list[Math.round(i * step)]);
}

// ==========================================
// FETCHING (with the edge cache in front)
// ==========================================

class AlbumError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function fetchWithTimeout(url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readAlbum(albumUrl, ctx) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(`https://google-photos.cache/album?u=${encodeURIComponent(albumUrl)}`);

  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit.json();
  }

  let res;
  try {
    res = await fetchWithTimeout(albumUrl, {
      headers: { "User-Agent": BROWSER_UA, "Accept-Language": "en" },
      redirect: "follow"
    });
  } catch {
    throw new AlbumError(504, "Couldn't reach Google Photos (timed out or refused).");
  }

  // A link that isn't shared (or was unshared) lands on a sign-in page or 404s.
  const landed = new URL(res.url || albumUrl);
  if (res.status === 404 || landed.hostname !== "photos.google.com" || !landed.pathname.startsWith("/share/")) {
    throw new AlbumError(404, "That album isn't shared publicly, or the link is wrong.");
  }
  if (!res.ok) throw new AlbumError(502, `Google Photos answered ${res.status}.`);

  const html = await res.text();
  const first = parseSharePage(html);
  if (!first) throw new AlbumError(502, "Couldn't read the album page — Google may have changed it.");

  /* the rest of the album, batch by batch; a failed batch keeps what was read */
  const share = {
    id: landed.pathname.split("/")[2],
    key: landed.searchParams.get("key") || "",
    path: landed.pathname,
    bl: bootValue(html, "cfb2h"),
    sid: bootValue(html, "FdrFJe")
  };
  const items = [...first.items];
  let token = share.key ? first.token : "";
  for (let page = 0; token && page < MAX_PAGES; page++) {
    try {
      const next = await nextPage(share, token);
      items.push(...next.items);
      token = next.token;
    } catch {
      break;
    }
  }

  /* a batch boundary can repeat an item; keep the first of each */
  const seen = new Set();
  const unique = items.filter(p => !seen.has(p.id) && seen.add(p.id));

  const album = {
    title: first.title,
    photos: unique
      .filter(p => !p.video)
      .map(p => ({ id: p.id, url: p.url, width: p.width, height: p.height, taken: p.taken })),
    videos: unique.filter(p => p.video).length,
    // a token still in hand means the album goes on past what was read
    more: !!token
  };

  if (cache) {
    const put = cache.put(cacheKey, new Response(JSON.stringify(album), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": `public, max-age=${EDGE_CACHE_SECONDS}`
      }
    }));
    if (ctx && ctx.waitUntil) ctx.waitUntil(put); else await put;
  }
  return album;
}

// ==========================================
// THE WORKER
// ==========================================

export default {

  async fetch(request, env, ctx) {

    const origin = request.headers.get("Origin") || "";
    const allowed = ALLOWED_ORIGINS.includes(origin) || LOCAL_ORIGIN.test(origin);

    const corsHeaders = {
      ...(allowed ? { "Access-Control-Allow-Origin": origin } : {}),
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    };

    const json = (data, status = 200, cacheControl = "no-store") =>
      new Response(JSON.stringify(data), {
        status,
        headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": cacheControl }
      });

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (request.method !== "GET") {
      return json({ error: "Only GET is supported." }, 405);
    }

    const params = new URL(request.url).searchParams;
    const albumUrl = albumUrlOf(params.get("album"));
    if (!albumUrl) {
      return json({ error: "Pass ?album= a Google Photos share link (photos.app.goo.gl/… or photos.google.com/share/…)." }, 400);
    }
    const pick = Math.min(MAX_PICK, Math.max(0, parseInt(params.get("pick"), 10) || 0));

    try {
      const album = await readAlbum(albumUrl, ctx);
      const photos = pickEvenly(album.photos, pick);
      return json({
        album: albumUrl,
        title: album.title,
        count: album.photos.length,
        videos: album.videos,
        more: album.more,
        photos
      }, 200, `public, max-age=${BROWSER_CACHE_SECONDS}`);
    } catch (err) {
      const status = err instanceof AlbumError ? err.status : 500;
      return json({ error: err.message || "Something went wrong." }, status);
    }
  }
};
