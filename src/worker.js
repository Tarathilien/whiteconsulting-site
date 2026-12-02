// whiteconsulting.org site Worker.
// Static files are served from ./public. The Worker runs first only for
// /sample and /sample/* (see run_worker_first in wrangler.jsonc).
//
// /sample: count the visit by source, check that the walkthrough app is up,
// then send a temporary redirect to it. If the app is down, slow, or not
// showing the walkthrough, serve /sample.pdf instead and count that.
// Counts are anonymous daily totals in Workers KV: no IP address, no identifier.

const APP_ORIGIN = "https://sample-client-walkthrough-657c097e.base44.app";
const MARKER = "wc-sample-walkthrough";
const SOURCES = new Set(["email", "services", "call"]);
const CHECK_MS = 2000;

const COMMON_HEADERS = {
  "X-Robots-Tag": "noindex",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/sample" || url.pathname.startsWith("/sample/")) {
      return sample(request, env, ctx, url);
    }
    return env.ASSETS.fetch(request);
  },
};

async function sample(request, env, ctx, url) {
  const counting = request.method === "GET";
  const day = centralDate();
  if (counting) {
    const tag = (url.searchParams.get("s") || "").toLowerCase();
    const source = SOURCES.has(tag) ? tag : "other";
    ctx.waitUntil(bump(env, `visits:${day}:${source}`));
  }

  // /sample -> app "/", /sample/nonprofit/plan -> app "/nonprofit/plan"
  const appPath = url.pathname.slice("/sample".length) || "/";
  const target = APP_ORIGIN + appPath;

  if (await appIsUp(target)) {
    return new Response(null, {
      status: 302,
      headers: { ...COMMON_HEADERS, Location: target },
    });
  }

  if (counting) ctx.waitUntil(bump(env, `pdf:${day}`));
  const pdf = await env.ASSETS.fetch(new Request(new URL("/sample.pdf", url.origin)));
  return new Response(request.method === "HEAD" ? null : pdf.body, {
    status: 200,
    headers: {
      ...COMMON_HEADERS,
      "Content-Type": "application/pdf",
      "Content-Disposition": 'inline; filename="sample-health-check.pdf"',
    },
  });
}

// Up means HTTP 200 within 2 seconds and the marker in the server HTML.
async function appIsUp(target) {
  try {
    const res = await fetch(target, {
      redirect: "manual",
      signal: AbortSignal.timeout(CHECK_MS),
      headers: { "User-Agent": "whiteconsulting-sample-check" },
    });
    if (res.status !== 200) return false;
    const html = await res.text();
    return html.includes(MARKER);
  } catch {
    return false;
  }
}

async function bump(env, key) {
  try {
    const now = parseInt((await env.COUNTS.get(key)) || "0", 10) || 0;
    await env.COUNTS.put(key, String(now + 1));
  } catch {
    // A lost count never blocks the visit.
  }
}

// Calendar day in Arkansas time, as YYYY-MM-DD.
function centralDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
