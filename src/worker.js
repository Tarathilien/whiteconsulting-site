// whiteconsulting.org site Worker.
// Static files are served from ./public. The Worker runs first only for
// /sample, /sample/*, /geo.js, /plan and /email (see run_worker_first in wrangler.jsonc).
//
// /plan: the weekly progress email's gap pages (T114). The Worker reads and
// saves through the T114 Apps Script web app, server to server, with the shared
// secret env.T114_SECRET (a Worker secret). Visitors never open a Google
// address, so their Google sign-ins never matter. Opening a page only reads;
// only pressing Save changes anything, so email scanners change nothing.
//
// /email: the assessment's unsubscribe, reply and scope pages (D107), read
// from the assessment web app the same way. The button on each page posts
// back here; a GET never completes an action.
//
// /geo.js: tells the page roughly where the visitor is (Cloudflare's estimate
// from the connection, rounded to about 7 miles) so the site can work out local
// sunrise and sunset for its day and night look (T087, D050). Nothing is stored
// or logged; the answer is never cached.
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
    if (url.pathname === "/geo.js") {
      return geo(request);
    }
    if (url.pathname === "/plan") {
      return plan(request, env, url);
    }
    if (url.pathname === "/email") {
      return emailPage(request, url);
    }
    return env.ASSETS.fetch(request);
  },
};

function geo(request) {
  const cf = request.cf || {};
  const lat = Number.parseFloat(cf.latitude);
  const lon = Number.parseFloat(cf.longitude);
  const ok = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const value = ok ? JSON.stringify({ lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10 }) : "null";
  return new Response(`window.WC_GEO=${value};\n`, {
    status: 200,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    },
  });
}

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

/* ------------------------- /plan and /email (T114, D107) ------------------------- */

const T114_EXEC = "https://script.google.com/macros/s/AKfycbwTes_7tiHvRumxjcCJXo5SBUA5BGIN4Nz8XhTZ-ZxbCOOZHsAEqNhrLzyg_miDvfNM/exec";
const ASSESS_EXEC = "https://script.google.com/macros/s/AKfycbzaZ44SzpouYKMK28GGCdJa9tf0J8aNCZeUnI0OTJi4JcX6I582SA43B_ARC6wdyFLE/exec";
const SCRIPT_TIMEOUT_MS = 25000;
const MAX_FORM_BYTES = 2000;
const STATUSES = ["Not started", "In progress", "Done"];
const LINK_KINDS = new Set(["unsub", "reply", "scope"]);

const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

const validToken = (t) => typeof t === "string" && /^[A-Za-z0-9_-]{20,100}$/.test(t);
const validFix = (g) => typeof g === "string" && /^[A-Za-z0-9-]{1,20}$/.test(g);

async function callScript(execUrl, payload) {
  try {
    const res = await fetch(execUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
      redirect: "follow",
      signal: AbortSignal.timeout(SCRIPT_TIMEOUT_MS),
    });
    const text = await res.text();
    const data = JSON.parse(text);
    return data && typeof data === "object" ? data : { ok: false, error: "server" };
  } catch {
    return { ok: false, error: "server" };
  }
}

// A per-caller key for the backend's limit on wrong links: a hash of the address, never the address itself.
async function callerKey(request, secret) {
  const ip = request.headers.get("CF-Connecting-IP") || "none";
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip + "|" + secret));
  return Array.from(new Uint8Array(bytes).slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function readForm(request) {
  const len = parseInt(request.headers.get("Content-Length") || "0", 10);
  if (len > MAX_FORM_BYTES) return null;
  const text = await request.text();
  if (text.length > MAX_FORM_BYTES) return null;
  return new URLSearchParams(text);
}

function htmlResponse(html, status = 200) {
  return new Response(html, { status, headers: PAGE_HEADERS });
}

/* ---------------------------------- /plan ---------------------------------- */

// Layer 1 pages: plain and working. Layer 2 replaces the look and wording after Jared approves the mockups.
function planShell(title, inner) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title>
<style>
body{margin:0;background:#F7F3EA;color:#0F1B2D;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:17px;line-height:1.5}
main{max-width:560px;margin:0 auto;padding:24px 18px 48px}
.brand{font-family:Georgia,"Times New Roman",serif;font-size:20px;border-bottom:2px solid #D4A857;padding-bottom:8px;margin-bottom:20px}
h1{font-family:Georgia,"Times New Roman",serif;font-size:24px;font-weight:normal;margin:0 0 12px}
.card{background:#fff;border-radius:8px;padding:16px 18px;margin:0 0 12px;border:1px solid #e6dfcf}
.muted{color:#55606e;font-size:15px}
a{color:#0F1B2D}
a.row{display:block;text-decoration:none;min-height:44px}
fieldset{border:0;margin:0 0 16px;padding:0}
label{display:flex;align-items:center;gap:12px;min-height:44px;cursor:pointer}
input[type=radio]{width:22px;height:22px;margin:0}
button{background:#D4A857;color:#0F1B2D;font-weight:bold;font-size:17px;border:0;border-radius:6px;min-height:48px;padding:0 28px;cursor:pointer}
</style></head><body><main><div class="brand">Jared White Consulting</div>${inner}</main></body></html>`;
}

function planMessage(title, text, status = 200) {
  return htmlResponse(planShell(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`), status);
}

function planError(error) {
  if (error === "notfound") return planMessage("Link not valid", "This link is not valid or has been replaced. Reply to my last email and I will send you a new one.", 404);
  if (error === "slow") return planMessage("Please wait", "Too many links were tried from here. Please wait ten minutes and try again.", 429);
  if (error === "readonly") return planMessage("Plan ended", "This plan has ended, so it can no longer be changed.", 200);
  if (error === "closed") return planMessage("Not open yet", "This plan is not open for updates yet.", 200);
  if (error === "forbidden") return planMessage("Not on your list", "That item is not on your list, so nothing was changed.", 403);
  return planMessage("Something went wrong", "Something went wrong. Please try again in a few minutes, or reply to my last email.", 502);
}

function statusLine(g) {
  if (g.jared) return "I'm doing this one.";
  if (g.confirmed) return "Done.";
  if (g.reportedDone) return "You marked this done. I'll confirm it at our next check-in.";
  return g.status;
}

function planList(t, data) {
  const ended = data.state === "ended" || data.state === "notyet";
  if (ended) {
    return htmlResponse(planShell("Your plan", `<h1>${data.state === "notyet" ? "Not open yet" : "This plan has ended"}</h1><p>${data.state === "notyet" ? "This plan is not open for updates yet." : "This plan has ended."}</p>`));
  }
  const readonly = data.state === "readonly";
  const items = data.gaps.map((g) => {
    const owner = g.owner && !g.jared ? `<div class="muted">${esc(g.owner)}</div>` : "";
    const size = g.timeLabel ? ` <span class="muted">(${esc(g.timeLabel)}, estimate)</span>` : "";
    const head = `<strong>${esc(g.title)}</strong>${size}${owner}<div class="muted">${esc(statusLine(g))}</div>`;
    return g.canEdit && !readonly
      ? `<div class="card"><a class="row" href="/plan?t=${encodeURIComponent(t)}&amp;g=${encodeURIComponent(g.fix)}">${head}<div>Update</div></a></div>`
      : `<div class="card">${head}</div>`;
  });
  const top = readonly ? "<p>This plan has ended. Here is where each item stands.</p>" : "";
  return htmlResponse(planShell("Your plan", `<h1>${esc(data.org || "Your plan")}</h1>${top}${items.join("") || "<p>Nothing on your list right now.</p>"}`));
}

function planGap(t, g, preselect) {
  const current = STATUSES.includes(preselect) ? preselect : g.status;
  const choices = STATUSES.map((s) => `<label><input type="radio" name="status" value="${esc(s)}"${s === current ? " checked" : ""}> ${esc(s)}</label>`).join("");
  const size = g.timeLabel ? `<p class="muted">About how long: ${esc(g.timeLabel)} (estimate)</p>` : "";
  return htmlResponse(planShell(g.title, `<h1>${esc(g.title)}</h1>${size}<p class="muted">Now: ${esc(statusLine(g))}</p>
<form method="post" action="/plan"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="g" value="${esc(g.fix)}">
<fieldset><legend class="muted">Pick one, then press Save. Nothing changes until you do.</legend>${choices}</fieldset>
<button type="submit">Save</button></form>
<p><a href="/plan?t=${encodeURIComponent(t)}">Back to your list</a></p>`));
}

async function plan(request, env, url) {
  const secret = env.T114_SECRET;
  if (!secret) return planError("server");
  const key = await callerKey(request, secret);

  if (request.method === "GET" || request.method === "HEAD") {
    const t = url.searchParams.get("t");
    const g = url.searchParams.get("g");
    if (!validToken(t)) return planError("notfound");
    const data = await callScript(T114_EXEC, { secret, action: "read", token: t, ipKey: key });
    if (!data.ok) return planError(data.error);
    if (g === null) return planList(t, data);
    const gap = validFix(g) ? (data.gaps || []).find((x) => x.fix === g) : null;
    if (!gap) return planError("forbidden");
    if (!gap.canEdit) return planList(t, data);
    return planGap(t, gap, url.searchParams.get("s"));
  }

  if (request.method === "POST") {
    const form = await readForm(request);
    if (!form) return planError("server");
    const t = form.get("t"), g = form.get("g"), status = form.get("status");
    if (!validToken(t)) return planError("notfound");
    if (!validFix(g) || !STATUSES.includes(status)) return planError("forbidden");
    const res = await callScript(T114_EXEC, { secret, action: "save", token: t, gap: g, status, ipKey: key });
    if (!res.ok) return planError(res.error);
    return htmlResponse(planShell("Saved", `<h1>Saved</h1><p><strong>${esc(res.gap.title)}</strong></p><p>${esc(statusLine(res.gap))}</p>
<p><a href="/plan?t=${encodeURIComponent(t)}">Back to your list</a></p>`));
  }

  return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD, POST", "Cache-Control": "no-store" } });
}

/* ---------------------------------- /email ---------------------------------- */

// Same look as the assessment web app's own pages (Report.gs colors).
function emailShell(title, inner) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title></head>
<body style="margin:0;background:#EEF0F4;font-family:Arial,Helvetica,sans-serif;color:#222222;">
<div style="max-width:520px;margin:40px auto;background:#ffffff;border-radius:8px;padding:28px 30px;">
<div style="font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#14213D;border-bottom:2px solid #D4A95A;padding-bottom:10px;margin-bottom:18px;">Jared White Consulting</div>
${inner}</div></body></html>`;
}

function emailMessage(title, text, status = 200) {
  return htmlResponse(emailShell(title, `<p>${esc(text)}</p>`), status);
}

async function emailPage(request, url) {
  let a, cid, t, confirm;
  if (request.method === "GET" || request.method === "HEAD") {
    a = url.searchParams.get("a"); cid = url.searchParams.get("cid"); t = url.searchParams.get("t");
    confirm = false; // a GET never completes an action, even with confirm=1 in an older link
  } else if (request.method === "POST") {
    const form = await readForm(request);
    if (!form) return emailMessage("Something went wrong", "Something went wrong. Please try again in a few minutes, or reply to the email you received.", 400);
    a = form.get("a"); cid = form.get("cid"); t = form.get("t");
    confirm = true;
  } else {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD, POST", "Cache-Control": "no-store" } });
  }
  const ok = LINK_KINDS.has(a) && typeof cid === "string" && /^C-[A-Za-z0-9]{4,20}$/.test(cid) && typeof t === "string" && /^[A-Za-z0-9_-]{10,100}$/.test(t);
  if (!ok) return emailMessage("Link not valid", "This link is not valid. Please reply to the email you received and Jared will help.", 404);
  const res = await callScript(ASSESS_EXEC, { action: "page", kind: a, cid, t, confirm });
  if (!res.ok || typeof res.body !== "string") return emailMessage("Something went wrong", "Something went wrong. Please try again in a few minutes, or reply to the email you received.", 502);
  // res.body is HTML built and escaped by the assessment script.
  const button = res.confirmLabel && !confirm
    ? `<form method="post" action="/email" style="margin:0 0 8px 0;"><input type="hidden" name="a" value="${esc(a)}"><input type="hidden" name="cid" value="${esc(cid)}"><input type="hidden" name="t" value="${esc(t)}"><button type="submit" style="background:#D4A95A;color:#14213D;font-weight:bold;font-size:16px;border:0;border-radius:6px;min-height:44px;padding:12px 26px;cursor:pointer;">${esc(res.confirmLabel)}</button></form>`
    : "";
  return htmlResponse(emailShell(res.title || "Jared White Consulting", res.body + button));
}
