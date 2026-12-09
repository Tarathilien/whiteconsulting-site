// whiteconsulting.org site Worker.
// Static files are served from ./public. The Worker runs first only for
// /sample, /sample/*, /geo.js, /plan, /email, /pay, /pay/*, /stripe/webhook, /checks/run, /checks/links, /checks/counts, /manage and /restart
// (see run_worker_first in wrangler.jsonc).
//
// /plan: the weekly progress email's pages (T114): the client's list, each gap
// page, stuck reasons, hand it off, not mine, stop the emails, the read-only
// list after day 90, and Jared's private confirm page (?c=). The Worker reads and
// saves through the T114 Apps Script web app, server to server, with the shared
// secret env.T114_SECRET (a Worker secret). Visitors never open a Google
// address, so their Google sign-ins never matter. Opening a page only reads;
// only a button press (a form POST) changes anything, so email scanners change nothing.
//
// /email: the assessment's unsubscribe, reply and scope pages (D107), read
// from the assessment web app the same way. The button on each page posts
// back here; a GET never completes an action.
//
// /pay/<code>?i=<invoice number>: the card link on an invoice (D088, T154). Sends the client on to the
// matching Stripe payment link with the invoice number as client_reference_id, so a paid invoice can be
// found again. The Stripe links live here only, so a change of processor changes this list, not invoices.
//
// /stripe/webhook: Stripe's events (checkout.session.completed). The Worker checks Stripe's signature with
// env.STRIPE_WEBHOOK_SECRET (a Worker secret; a comma-separated list is accepted while a secret is rolled),
// turns a paid session into a processor-neutral event and posts it to the T114 web app (Payments.gs), which
// writes it into the Invoice Log. A failure answers 500, so Stripe tries again for up to 3 days.
// env.STRIPE_WEBHOOK_SECRET_TEST (optional) holds a Stripe sandbox's signing secret for end-to-end tests;
// an event signed with it must be a test-mode event, and Payments.gs lets test events touch JWC-TEST rows only.
// Invoice numbers are trimmed and uppercased, so "jwc-2026-002 " still finds JWC-2026-002.
//
// Monthly check subscriptions (T127, D072, D111): the same webhook also takes the $20 subscription's events
// (checkout.session.completed in subscription mode, invoice.paid, invoice.payment_failed,
// customer.subscription.updated and .deleted) for objects marked offer=monthly_check, turns each into a
// processor-neutral event (subscribed, sub_paid, sub_failed, sub_status, sub_cancelled) and posts it to the T114
// web app (Subscriptions.gs), which keeps the Monthly check tab of the records sheet.
//
// /manage: the "manage or cancel" link in every monthly email. Sends the client to Stripe's customer portal
// login page (Stripe emails them a one-time code), so the link stays the same if the processor changes.
//
// /restart?s=<subscription>&m=<l|t>&d=<domain>&k=<signature>: the "Restart my checkup" link in the paused email
// (T127, D128). The T114 script signs the link with env.T114_SECRET, so only a link it made opens the page. Opening
// the page only reads the subscription; the button (a form POST) sets the subscription to keep the card it is paid
// with, finalizes the newest bill, marks older unpaid bills uncollectible (months missed while paused are not
// charged) and sends the subscriber to Stripe's payment page for that bill. Paying it restarts the subscription,
// and the webhook above records it. It calls Stripe with a restricted key: env.STRIPE_RESTART_KEY (live) or
// env.STRIPE_RESTART_KEY_TEST (sandbox, for links the script makes for test rows).
//
// /checks/run (POST, server to server): the T114 Apps Script sends { secret, domain, website?, provider?,
// dkimSelector?, confirmed? } with the shared T114_SECRET and gets the engine's JSON back. Client checks run
// only this way; a wrong or missing secret gets 404 so the route reveals nothing. The certificate lookup uses the
// Cert Spotter account key in the Worker secret CERTSPOTTER_KEY when it is set (D114 item 1); without it the lookup
// runs keyless, which Cert Spotter allows only for personal or evaluation use.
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

import { runChecks, cleanEntry } from "./checks.js";
import { brokenLinks } from "./profile.js";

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
    if (url.pathname === "/pay/checkup") {
      return payCheckup(request, env, url);
    }
    if (url.pathname === "/pay" || url.pathname.startsWith("/pay/")) {
      return pay(request, env, url);
    }
    if (url.pathname === "/checks/free") {
      return checksFree(request, env);
    }
    if (url.pathname === "/checks/counts") {
      return checksCounts(request, env);   // T183
    }
    if (url.pathname === "/checkup/fix") {
      return checkupFix(request, env, url);
    }
    if (url.pathname === "/stripe/webhook") {
      return stripeWebhook(request, env);
    }
    if (url.pathname === "/checks/run") {
      return checksRun(request, env);
    }
    if (url.pathname === "/checks/links") {
      return checksLinks(request, env);
    }
    if (url.pathname === "/checkup/record") {
      return checkupRecord(request, env, url);
    }
    if (url.pathname === "/checkup/renew.ics") {
      return renewCalendar(url);
    }
    if (url.pathname === "/manage") {
      return manage(request, url);
    }
    if (url.pathname === "/restart") {
      return restart(request, env, url);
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

async function bump(env, key, ttl) {
  try {
    const now = parseInt((await env.COUNTS.get(key)) || "0", 10) || 0;
    await env.COUNTS.put(key, String(now + 1), ttl ? { expirationTtl: ttl } : undefined);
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
const LINK_KINDS = new Set(["unsub", "reply", "scope", "decline"]);   // decline: T183, D139 item 2

const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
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

// Layer 2: the branded pages, built to the mockups Jared approved on 2026-12-06. Wording is draft until layer 5.
// Every page is a plain HTML form with no script. Opening any link only reads; each change needs a button press (POST).

const ANSWERS = ["Done", "In progress", "Not started", "Stuck", "No change"];
const S_KEYS = { done: "Done", progress: "In progress", notstarted: "Not started", nochange: "No change" };
const REASONS = [
  ["start", "I don't know where to start"],
  ["waiting", "I'm waiting on someone else"],
  ["access", "I don't have the login or access"],
  ["money", "It needs money approved"],
  ["time", "No time yet"],
];
const REASON_LABEL = Object.fromEntries(REASONS);
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const validContact = (x) => typeof x === "string" && /^[A-Za-z0-9-]{1,30}$/.test(x);

function mmdd(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  return m ? `${m[2]}-${m[3]}-${m[1]}` : "";
}

function dayName(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  return m ? DAYS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()] : "";
}

function whenText(iso) {
  return iso ? `${dayName(iso)} ${mmdd(iso)}` : "";
}

// Keeps an MM-DD-YYYY date on one line in already-escaped text.
const nb = (html) => String(html).replace(/(\d{2}-\d{2}-\d{4})/g, '<span class="nw">$1</span>');

function sizeText(g) {
  if (g.timeLabel) return `About ${String(g.timeLabel).replace(/^about\s+/i, "")} (estimate)`;
  return g.handsOn ? "Hands-on" : "";
}

const planHref = (t, extra = "") => `/plan?t=${encodeURIComponent(t)}${extra}`;
const gapHref = (t, g, extra = "") => planHref(t, `&amp;g=${encodeURIComponent(g.fix)}${extra}`);

function planShell(title, inner) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title>
<style>
@font-face{font-family:"Fraunces";font-style:normal;font-weight:100 900;font-display:swap;src:url(/assets/fonts/fraunces-latin-opsz.woff2) format("woff2")}
@font-face{font-family:"Inter";font-style:normal;font-weight:100 900;font-display:swap;src:url(/assets/fonts/inter-latin-wght.woff2) format("woff2")}
*{box-sizing:border-box}
body{margin:0;background:#F7F3EA;color:#0F1B2D;font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:16px;line-height:1.5}
main{max-width:560px;margin:0 auto;padding:22px 20px 48px}
.brand{font-family:Fraunces,Georgia,serif;font-size:18px;border-bottom:2px solid #D4A857;padding-bottom:8px;margin-bottom:18px}
h1{font-family:Fraunces,Georgia,serif;font-weight:600;font-size:24px;line-height:1.25;margin:4px 0 0}
h2{font-family:Fraunces,Georgia,serif;font-weight:600;font-size:20px;margin:22px 0 10px}
p{margin:0 0 12px}
a{color:#0F1B2D}
.org{font-size:13px;color:#4A5566}
.meta{font-size:14px;color:#4A5566;margin-top:4px}
.card{background:#fff;border:1px solid #E6DFCF;border-radius:8px;padding:14px 16px;margin:0 0 10px}
.card b{display:block}
.label{font-size:13px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:#6b5114}
.note{background:#fff;border:1px solid #D4A857;border-radius:8px;padding:12px 14px;margin:14px 0 0;font-size:15px}
.link{display:flex;align-items:center;min-height:44px}
.link.strong{font-weight:600}
fieldset{border:0;margin:16px 0 0;padding:0}
legend{font-size:14px;color:#4A5566;margin-bottom:8px;padding:0}
.opt{display:flex;align-items:center;gap:12px;min-height:48px;padding:0 14px;background:#fff;border:1px solid #E6DFCF;border-radius:8px;font-size:16px;cursor:pointer;margin:0 0 8px}
.opt input{width:22px;height:22px;margin:0;accent-color:#0F1B2D;flex:none}
.save{display:flex;align-items:center;justify-content:center;width:100%;min-height:52px;background:#D4A857;color:#0F1B2D;border:0;border-radius:8px;font:600 17px Inter,system-ui,sans-serif;cursor:pointer;margin-top:8px}
.hint{font-size:13px;color:#4A5566;text-align:center;margin:8px 0 0}
.bar{height:10px;background:#E6DFCF;border-radius:5px;margin-top:10px;overflow:hidden}
.bar span{display:block;height:10px;background:#0F1B2D}
.tally{background:#0F1B2D;color:#F7F3EA;border-radius:8px;padding:16px 18px;margin:14px 0}
.tally b{font-family:Fraunces,Georgia,serif;font-size:30px;color:#D4A857;font-weight:600;display:block}
.row2{display:flex;gap:8px;margin-top:10px}
.row2 form{flex:1}
.btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;border-radius:8px;font:600 16px Inter,system-ui,sans-serif;cursor:pointer;border:1.5px solid #0F1B2D;background:#fff;color:#0F1B2D}
.btn.gold{background:#D4A857;border-color:#D4A857}
.done{display:flex;align-items:center;gap:12px}
.done h1{font-size:28px;margin:0}
.foot{margin-top:26px;font-size:13px;color:#4A5566}
.nw{white-space:nowrap}
</style></head><body><main><div class="brand">Jared White Consulting</div>${inner}</main></body></html>`;
}

function planMessage(title, text, status = 200) {
  return htmlResponse(planShell(title, `<h1>${esc(title)}</h1><p style="margin-top:12px">${esc(text)}</p>`), status);
}

function planError(error) {
  if (error === "notfound") return planMessage("Link not valid", "This link is not valid or has been replaced. Reply to my last email and I will send you a new one.", 404);
  if (error === "slow") return planMessage("Please wait", "Too many links were tried from here. Please wait ten minutes and try again.", 429);
  if (error === "readonly") return planMessage("This plan has ended", "This plan has ended, so it can no longer be changed.", 200);
  if (error === "closed") return planMessage("Not open yet", "This plan is not open for updates yet.", 200);
  if (error === "forbidden") return planMessage("Not on your list", "That item is not on your list, so nothing was changed.", 403);
  if (error === "invalid") return planMessage("Nothing was changed", "Something about that choice was not right, so nothing was changed. Please go back and try again.", 400);
  return planMessage("Something went wrong", "Something went wrong. Please try again in a few minutes, or reply to my last email.", 502);
}

function statusLine(g) {
  if (g.jared) return "I'm doing this one.";
  if (g.confirmed) return "Done";
  if (g.reportedDone) return `${doneNote(g)} I'll confirm it at our next check-in.`;
  return g.status;
}

// Who marked an item done, as the reader sees it (approved 12-07-2026).
function doneNote(g) {
  return g.reportedByMe ? "You marked this done." : g.reportedBy ? `${g.reportedBy} marked this done.` : "Marked done.";
}

function stuckLine(g) {
  if (!g.stuck) return "";
  if (g.stuckReason === "waiting" && g.waitingSince) return `Waiting on someone since ${mmdd(g.waitingSince)}`;
  return `Stuck: ${REASON_LABEL[g.stuckReason] || "I'm stuck"}`;
}

function nudgeLink(g) {
  const subject = `Checking in: ${g.title}`;
  const body = `Hi,\n\nChecking in on this one: ${g.title}. Where does it stand?\n\nThanks`;
  return `<a class="link strong" href="mailto:?subject=${esc(encodeURIComponent(subject))}&amp;body=${esc(encodeURIComponent(body))}">Nudge them</a>`;
}

function checkInSentence(iso) {
  return iso ? `before our next check-in on ${whenText(iso)}` : "before our next check-in";
}

function gapCard(t, g, data) {
  const parts = [];
  if (data.role === "main" && g.owner && !g.jared) parts.push(g.mine ? "You" : g.owner);
  const size = sizeText(g);
  if (size) parts.push(size);
  parts.push(g.stuck ? stuckLine(g) : statusLine(g));
  const meta = nb(parts.map(esc).join(" · "));
  const update = g.canEdit ? `<a class="link strong" href="${gapHref(t, g)}">Update</a>` : "";
  return `<div class="card"><b>${esc(g.title)}</b><div class="meta">${meta}</div>${update}</div>`;
}

function sortGaps(list) {
  return list.slice().sort((a, b) => (a.startHere !== b.startHere ? (a.startHere ? -1 : 1) : a.windowNo - b.windowNo || (parseInt(a.planGap, 10) || 999) - (parseInt(b.planGap, 10) || 999)));
}

function progress(data) {
  const c = data.counts || { total: 0, done: 0, inProgress: 0, notStarted: 0 };
  const pct = c.total ? Math.round((c.done / c.total) * 100) : 0;
  return `<div style="margin-top:16px"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap"><h2 style="margin:0">${c.done} of ${c.total} done</h2><span class="meta" style="margin:0">${c.inProgress} in progress, ${c.notStarted} not started</span></div>
<div class="bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
${data.nextCheckIn ? `<p class="meta" style="margin-top:10px">Our next check-in is ${esc(whenText(data.nextCheckIn))}.</p>` : ""}</div>`;
}

function planList(t, data) {
  if (data.state === "ended" || data.state === "notyet") {
    const notyet = data.state === "notyet";
    return htmlResponse(planShell("Your plan", `${data.org ? `<div class="org">${esc(data.org)}</div>` : ""}<h1>${notyet ? "Not open yet" : "This plan has ended"}</h1><p style="margin-top:12px">${notyet ? "This plan is not open for updates yet." : "This plan has ended, and this list is no longer available."}</p>`));
  }
  if (data.state === "readonly") return readOnlyPage(data);
  const open = data.gaps.filter((g) => !g.confirmed);
  // After the last window's check-in there is no new window: the last one stays "for now".
  const curW = Math.min(data.window || 1, Math.max(1, ...data.gaps.map((g) => g.windowNo || 1)));
  const now = sortGaps(open.filter((g) => g.windowNo === curW));
  const earlier = sortGaps(open.filter((g) => g.windowNo < curW));
  const later = open.filter((g) => g.windowNo > curW).length;
  const confirmed = data.gaps.filter((g) => g.confirmed).length;
  const section = (title, list) => (list.length ? `<h2>${title}</h2>${list.map((g) => gapCard(t, g, data)).join("")}` : "");
  let body = section("Your items for now", now) + section("Still open from earlier", earlier);
  if (!now.length && !earlier.length) body += `<p style="margin-top:16px">Nothing is open on your list right now.</p>`;
  const notes = [];
  if (later) notes.push(`${later} more ${later === 1 ? "item opens" : "items open"} up after our next check-in.`);
  if (confirmed) notes.push(`${confirmed} ${confirmed === 1 ? "item is" : "items are"} done and confirmed.`);
  const stopped = data.stopped ? `<p class="note">You stopped my weekly emails. Reply to any of my emails to start them again.</p>` : "";
  return htmlResponse(planShell("Your plan", `<div class="org">${esc(data.org)}</div><h1>Your plan</h1>${progress(data)}${stopped}${body}
${notes.map((n) => `<p class="meta">${esc(n)}</p>`).join("")}
<div class="foot">${data.stopped ? "" : `<a class="link" href="${planHref(t, "&amp;a=stop")}">Stop these weekly emails</a>`}</div>`));
}

function readOnlyPage(data) {
  const c = data.counts || { total: 0, done: 0 };
  const open = data.gaps.filter((g) => !g.confirmed).sort((a, b) => a.windowNo - b.windowNo || (parseInt(a.planGap, 10) || 999) - (parseInt(b.planGap, 10) || 999));
  const tallyText = data.lastCheckIn ? `done at our final check-in on ${whenText(data.lastCheckIn)}` : "done";
  const list = open.length
    ? `<p>Still open, in the order I would take them. Each one is in your final report with what needs doing and why.</p>${open.map((g, i) => `<div class="card"><b>${i + 1}. ${esc(g.title)}</b>${g.planGap ? `<div class="meta">Gap ${esc(g.planGap)} in your final report</div>` : ""}</div>`).join("")}`
    : `<p>Everything on your list is done.</p>`;
  const dates = data.day90 ? `<p class="meta" style="margin-top:14px">Email questions ended on ${mmdd(data.day90)}. This list stays here until ${mmdd(data.readonlyUntil)}.</p>` : "";
  return htmlResponse(planShell("This plan has ended", `<div class="org">${esc(data.org)}</div><h1>This plan has ended</h1>
<div class="tally"><b>${c.done} of ${c.total}</b>${esc(tallyText)}</div>${list}${dates}`));
}

function gapHead(data, g) {
  const parts = [];
  const size = sizeText(g);
  if (size) parts.push(size);
  if (data.role === "main" && g.owner && !g.jared) parts.push(g.mine ? "You" : g.owner);
  return `<div class="org">${esc(data.org)}</div><h1>${esc(g.title)}</h1>${parts.length ? `<div class="meta">${parts.map(esc).join(" · ")}</div>` : ""}`;
}

function radio(name, value, label, checked, required = false) {
  return `<label class="opt"><input type="radio" name="${name}" value="${esc(value)}"${checked ? " checked" : ""}${required ? " required" : ""}> ${esc(label)}</label>`;
}

function gapPage(t, data, g, pick) {
  const current = ANSWERS.includes(pick) ? pick : g.reportedDone ? "Done" : g.status;
  const choices = [["Done", "Done"], ["In progress", "In progress"], ["Not started", "Not started"], ["Stuck", "I'm stuck"], ["No change", "No change this week"]]
    .map(([v, l]) => radio("status", v, l, v === current)).join("");
  const stuck = g.stuck ? `<div class="note">${nb(esc(stuckLine(g)))}${g.stuckReason === "waiting" ? nudgeLink(g) : ""}</div>` : "";
  // The plan pointer shows only when the gap has a number in the plan (spec: plan pointer on Hands-on gaps; Fable review 12-07-2026).
  const pointer = g.handsOn && g.planGap
    ? `<div class="card" style="margin-top:16px"><b>This one is hands-on</b><div class="meta">Gap ${esc(g.planGap)} in your plan says what needs doing, why it matters and by when. Hand that page to whoever helps you with it.</div></div>`
    : "";
  const links = [];
  if (data.role === "main" && (data.contacts || []).length) links.push(`<a class="link strong" href="${gapHref(t, g, "&amp;a=give")}">Give this to someone else</a>`);
  if (data.role === "owner" && g.mine) links.push(`<a class="link strong" href="${gapHref(t, g, "&amp;a=notmine")}">This isn't mine</a>`);
  links.push(`<a class="link" href="${planHref(t)}">Back to your list</a>`);
  return htmlResponse(planShell(g.title, `${gapHead(data, g)}<div style="font-size:14px;margin-top:4px">Now: <strong>${esc(statusLine(g))}</strong></div>${stuck}
<form method="post" action="/plan"><input type="hidden" name="do" value="save"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="g" value="${esc(g.fix)}">
<fieldset><legend>Where does it stand? Pick one, then press Save.</legend>${choices}</fieldset>
<button class="save" type="submit">Save</button><p class="hint">Nothing changes until you press Save.</p></form>${pointer}
<div style="margin-top:10px">${links.join("")}</div>`));
}

function stuckPage(t, data, g, note = "") {
  const choices = REASONS.map(([k, l], i) => radio("reason", k, l, g.stuck && g.stuckReason === k, i === 0)).join("");
  return htmlResponse(planShell("What's in the way?", `<div class="org">${esc(g.title)}</div><h1>What's in the way?</h1>${note ? `<p class="note">${esc(note)}</p>` : ""}
<form method="post" action="/plan"><input type="hidden" name="do" value="stuck"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="g" value="${esc(g.fix)}">
<fieldset><legend>Pick the closest one, then press Save.</legend>${choices}</fieldset>
<button class="save" type="submit">Save</button></form>
<p class="meta" style="margin-top:14px">I'll see this ${esc(checkInSentence(data.nextCheckIn))}.</p>
<a class="link" href="${gapHref(t, g)}">Back</a>`));
}

function givePage(t, data, g) {
  const choices = data.contacts.map((c, i) => radio("to", c.id, c.name, false, i === 0)).join("");
  return htmlResponse(planShell("Give this to someone else", `<div class="org">${esc(g.title)}</div><h1>Give this to someone else</h1>
<p style="margin-top:12px">Pick who should take it. I'll email them this item right away, and you will still see their progress.</p>
<form method="post" action="/plan"><input type="hidden" name="do" value="give"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="g" value="${esc(g.fix)}">
<fieldset><legend>Who should take it?</legend>${choices}</fieldset>
<button class="save" type="submit">Send it to them</button></form>
<p class="meta" style="margin-top:14px">Someone new? Reply to my last email with their name and work email, and I will add them.</p>
<a class="link" href="${gapHref(t, g)}">Back</a>`));
}

function notMinePage(t, data, g) {
  return htmlResponse(planShell("This isn't mine", `<div class="org">${esc(g.title)}</div><h1>This isn't mine</h1>
<p style="margin-top:12px">Press the button and I'll send this item back to the person who set up the plan with me, so they can find the right person.</p>
<form method="post" action="/plan"><input type="hidden" name="do" value="notmine"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="g" value="${esc(g.fix)}">
<button class="save" type="submit">Send it back</button></form>
<a class="link" href="${gapHref(t, g)}">Back</a>`));
}

function stopPage(t, data) {
  if (data.stopped) return planMessage("Already stopped", "My weekly emails to you are already stopped. To start them again, reply to any of my emails.");
  return htmlResponse(planShell("Stop the weekly emails?", `${data.org ? `<div class="org">${esc(data.org)}</div>` : ""}<h1>Stop the weekly emails?</h1>
<p style="margin-top:12px">You will stop getting my weekly emails about your plan, including items someone passes to you. Our check-ins and email questions continue.</p>
<form method="post" action="/plan"><input type="hidden" name="do" value="stop"><input type="hidden" name="t" value="${esc(t)}">
<button class="save" type="submit">Stop the weekly emails</button></form>
${data.state === "active" ? `<a class="link" href="${planHref(t)}">Back to your list</a>` : ""}`));
}

const CHECK_SVG = `<svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="17" fill="#0F1B2D"/><path d="M11 18.5l5 5 9-10" fill="none" stroke="#D4A857" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function savedPage(t, res, answer) {
  const g = res.gap;
  let msg;
  if (answer === "No change") msg = "Thanks. No change this week.";
  else if (answer === "Stuck") msg = `Thanks. I'll see this ${checkInSentence(res.nextCheckIn)}.`;
  else if (g.reportedDone) msg = `You marked this done. I'll confirm it at our next check-in${res.nextCheckIn ? ` on ${whenText(res.nextCheckIn)}` : ""}.`;
  else msg = `Now: ${g.status}.`;
  const waiting = answer === "Stuck" && g.stuckReason === "waiting" ? `<div class="meta">${nb(esc(stuckLine(g)))}</div>${nudgeLink(g)}` : "";
  const next = res.next
    ? `<div class="card"><div class="label">Next on your list</div><b style="margin-top:4px">${esc(res.next.title)}</b>${sizeText(res.next) ? `<div class="meta">${esc(sizeText(res.next))}</div>` : ""}<a class="link strong" href="${gapHref(t, res.next)}">Update this one</a></div>`
    : "";
  return htmlResponse(planShell("Saved", `<div class="done">${CHECK_SVG}<h1>Saved</h1></div>
<div class="card" style="margin-top:18px"><b>${esc(g.title)}</b><p style="margin:6px 0 0">${esc(msg)}</p>${waiting}</div>${next}
<a class="link" href="${planHref(t)}">Back to your list</a>`));
}

function confirmPage(c, data, note = "") {
  if (!data.open) return planMessage("This plan has ended", "This plan has ended, so nothing can be confirmed now.");
  const item = (x) => `<div class="card"><b>${esc(x.title)}</b><div class="meta">${esc([x.owner, x.on ? `marked done ${mmdd(x.on)}` : ""].filter(Boolean).join(" · "))}</div>
<div class="row2">${[["confirm", "Confirm", " gold"], ["notyet", "Not yet", ""]].map(([v, l, cls]) => `<form method="post" action="/plan"><input type="hidden" name="do" value="confirm"><input type="hidden" name="c" value="${esc(c)}"><input type="hidden" name="g" value="${esc(x.fix)}"><input type="hidden" name="verdict" value="${v}"><button class="btn${cls}" type="submit">${l}</button></form>`).join("")}</div></div>`;
  const list = data.reported.length ? data.reported.map(item).join("") : `<p style="margin-top:14px">Nothing is waiting for confirmation.</p>`;
  const done = data.confirmed.length
    ? `<h2>Already confirmed</h2>${data.confirmed.map((x) => `<div class="card"><b>${esc(x.title)}</b><div class="meta">Confirmed ${esc(mmdd(x.on))}</div></div>`).join("")}`
    : "";
  const items = data.items || [];
  const prefill = items.length
    ? `<h2>${data.finalReport ? "For the final report" : "For the check-in summary"}</h2><p class="meta">${data.finalReport ? "Confirmed items are Done; everything else is Open." : "Marked done stays In progress until you confirm it."} Email questions used: ${esc(data.questions || 0)} of 12.</p>` +
      items.map((x) => `<div class="card"><b>${x.gap ? `${esc(x.gap)}. ` : ""}${esc(x.title)}</b><div class="meta">${esc([x.status, x.owner, x.notes].filter(Boolean).join(" · "))}</div></div>`).join("")
    : "";
  return htmlResponse(planShell("Confirm at the check-in", `<div class="org">${esc(data.org)}</div><h1>Confirm at the check-in</h1>
${data.nextCheckIn ? `<p class="meta">Next check-in ${esc(whenText(data.nextCheckIn))}. Confirm moves an item to done for good. Not yet puts it back to In progress.</p>` : `<p class="meta">Confirm moves an item to done for good. Not yet puts it back to In progress.</p>`}
${note ? `<p class="note">${esc(note)}</p>` : ""}${list}${done}${prefill}`));
}

const validMsg = (r) => typeof r === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(r);

function countPage(c, data, r, pick) {
  const btn = (v, label) => `<form method="post" action="/plan"><input type="hidden" name="do" value="count"><input type="hidden" name="c" value="${esc(c)}"><input type="hidden" name="r" value="${esc(r)}"><input type="hidden" name="v" value="${v}"><button class="btn${v === pick ? " gold" : ""}" type="submit">${label}</button></form>`;
  return htmlResponse(planShell("Count this reply?", `<div class="org">${esc(data.org)}</div><h1>Count this reply?</h1>
<p style="margin-top:12px">Count it adds one to this client's email questions (${esc(data.questions || 0)} of 12 used so far). Not a question leaves the count as it is.</p>
<div class="row2">${btn("yes", "Count it")}${btn("no", "Not a question")}</div>`));
}

// Layer 3: the pages behind the weekly email's links. Each asks first; only the button press changes anything.
const LINK_PAGES = {
  // Skip this week means no time this week (Jared, 12-07-2026): nothing changes and the next email comes as usual.
  skip: { title: "No time this week?", text: (d) => (d.nextEmail ? `That's fine. Nothing on your list changes, and my next email comes on ${whenText(d.nextEmail)} as usual.` : "That's fine. Nothing on your list changes."), button: "Skip this week",
    done: (r) => ["Skipped", r.nextEmail ? `My next email comes on ${whenText(r.nextEmail)}.` : "Nothing on your list changed."] },
  busy: { title: "Still working, just busy?", text: () => "Thanks for letting me know. Press the button and the normal weekly email comes back.", button: "Still working, just busy",
    done: () => ["Thanks", "The normal weekly email comes back next Tuesday."] },
  hold: { title: "Hold my emails until our next check-in?", text: (d) => `I won't send the weekly email until after our check-in on ${whenText(d.nextCheckIn)}. We'll pick it up from there.`, button: "Hold my emails",
    done: (r) => ["Held", `No weekly emails until after our check-in on ${whenText(r.until)}.`] },
  next: { title: "Show me the next part of the plan?", text: () => "You finished this part of the plan early. Press the button and the next part opens on your list and in my next email.", button: "Show me the next part of the plan",
    done: () => ["The next part is open", "The next part of your plan is on your list now."] },
};

function linkPage(t, data, a) {
  const p = LINK_PAGES[a];
  if (a === "hold" && !data.nextCheckIn) return planMessage("No check-in on the calendar", "There is no check-in on the calendar yet, so there is nothing to hold until. Reply to my last email instead.");
  return htmlResponse(planShell(p.title, `${data.org ? `<div class="org">${esc(data.org)}</div>` : ""}<h1>${esc(p.title)}</h1>
<p style="margin-top:12px">${esc(p.text(data))}</p>
<form method="post" action="/plan"><input type="hidden" name="do" value="${a}"><input type="hidden" name="t" value="${esc(t)}">
<button class="save" type="submit">${esc(p.button)}</button></form>
<a class="link" href="${planHref(t)}">Back to your list</a>`));
}

function pacePage(t, data, pick) {
  const btn = (v, label) => `<form method="post" action="/plan"><input type="hidden" name="do" value="pace"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="v" value="${v}"><button class="btn${v === pick ? " gold" : ""}" type="submit">${label}</button></form>`;
  return htmlResponse(planShell("Is the pace right?", `${data.org ? `<div class="org">${esc(data.org)}</div>` : ""}<h1>Is the pace right?</h1>
<p style="margin-top:12px">We are halfway through your 90 days. Press the answer that fits.</p>
<div class="row2">${btn("yes", "Yes")}${btn("toomuch", "It&#39;s too much")}</div>
<a class="link" href="${planHref(t)}">Back to your list</a>`));
}

function talkPage(t, data, g) {
  return htmlResponse(planShell("Let's talk about this one", `<div class="org">${esc(g.title)}</div><h1>Let's talk about this one?</h1>
<p style="margin-top:12px">I'll put this at the top of our next check-in${data.nextCheckIn ? ` on ${esc(whenText(data.nextCheckIn))}` : ""}.</p>
<form method="post" action="/plan"><input type="hidden" name="do" value="talk"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="g" value="${esc(g.fix)}">
<button class="save" type="submit">Let's talk about this one</button></form>
<a class="link" href="${gapHref(t, g)}">Back</a>`));
}

function doneMessage(t, title, text) {
  return htmlResponse(planShell(title, `<div class="done">${CHECK_SVG}<h1>${esc(title)}</h1></div><p style="margin-top:16px">${esc(text)}</p><a class="link" href="${planHref(t)}">Back to your list</a>`));
}

async function plan(request, env, url) {
  const secret = env.T114_SECRET;
  if (!secret) return planError("server");
  const key = await callerKey(request, secret);
  const read = (t) => callScript(T114_EXEC, { secret, action: "read", token: t, ipKey: key });

  if (request.method === "GET" || request.method === "HEAD") {
    const c = url.searchParams.get("c");
    if (c !== null) {
      if (!validToken(c)) return planError("notfound");
      const data = await callScript(T114_EXEC, { secret, action: "confirmread", token: c, ipKey: key });
      if (!data.ok) return planError(data.error);
      if (url.searchParams.get("a") === "count") {
        const r = url.searchParams.get("r");
        if (!validMsg(r)) return planError("invalid");
        return countPage(c, data, r, url.searchParams.get("v"));
      }
      return confirmPage(c, data);
    }
    const t = url.searchParams.get("t");
    const g = url.searchParams.get("g");
    const a = url.searchParams.get("a");
    if (!validToken(t)) return planError("notfound");
    const data = await read(t);
    if (!data.ok) return planError(data.error);
    if (a === "stop" && g === null) return stopPage(t, data);
    if (g === null && LINK_PAGES[a]) return data.state === "active" ? linkPage(t, data, a) : planList(t, data);
    if (g === null && a === "pace") return data.state === "active" ? pacePage(t, data, url.searchParams.get("v")) : planList(t, data);
    if (g === null) return planList(t, data);
    const gap = validFix(g) ? (data.gaps || []).find((x) => x.fix === g) : null;
    if (!gap) return planError("forbidden");
    if (!gap.canEdit) return planList(t, data);
    if (a === "give" && data.role === "main" && (data.contacts || []).length) return givePage(t, data, gap);
    if (a === "notmine" && data.role === "owner" && gap.mine) return notMinePage(t, data, gap);
    if (a === "talk") return talkPage(t, data, gap);
    const s = url.searchParams.get("s");
    if (s === "stuck") return stuckPage(t, data, gap);
    return gapPage(t, data, gap, S_KEYS[s] || (STATUSES.includes(s) ? s : null));
  }

  if (request.method === "POST") {
    const form = await readForm(request);
    if (!form) return planError("server");
    const act = form.get("do") || "save";

    if (act === "count") {
      const c = form.get("c"), r = form.get("r"), v = form.get("v");
      if (!validToken(c)) return planError("notfound");
      if (!validMsg(r) || (v !== "yes" && v !== "no")) return planError("invalid");
      const res = await callScript(T114_EXEC, { secret, action: "count", token: c, msg: r, verdict: v, ipKey: key });
      if (!res.ok) return planError(res.error);
      const text = res.already ? `This reply was already handled. ${res.total} of 12 email questions used.` : res.counted ? `Counted. ${res.total} of 12 email questions used.` : `Not counted. ${res.total} of 12 email questions used.`;
      return htmlResponse(planShell("Done", `<div class="done">${CHECK_SVG}<h1>${res.counted && !res.already ? "Counted" : "Done"}</h1></div><p style="margin-top:16px">${esc(text)}</p><a class="link" href="/plan?c=${encodeURIComponent(c)}">Open the confirm page</a>`));
    }

    if (act === "confirm") {
      const c = form.get("c"), g = form.get("g"), verdict = form.get("verdict");
      if (!validToken(c)) return planError("notfound");
      if (!validFix(g) || (verdict !== "confirm" && verdict !== "notyet")) return planError("invalid");
      const res = await callScript(T114_EXEC, { secret, action: "confirm", token: c, gap: g, verdict, ipKey: key });
      if (!res.ok && res.error !== "forbidden") return planError(res.error);
      const data = await callScript(T114_EXEC, { secret, action: "confirmread", token: c, ipKey: key });
      if (!data.ok) return planError(data.error);
      const note = !res.ok ? "That item was already handled, so nothing changed." : verdict === "confirm" ? `Confirmed: ${res.title}.` : `Not yet: ${res.title} is back to In progress.`;
      return confirmPage(c, data, note);
    }

    const t = form.get("t");
    if (!validToken(t)) return planError("notfound");

    if (act === "stop") {
      const res = await callScript(T114_EXEC, { secret, action: "stop", token: t, ipKey: key });
      if (!res.ok) return planError(res.error);
      return res.already
        ? planMessage("Already stopped", "My weekly emails to you are already stopped. To start them again, reply to any of my emails.")
        : planMessage("Stopped", "You won't get any more weekly emails from me about this plan. Our check-ins and email questions continue. To start the emails again, reply to any of my emails.");
    }

    if (LINK_PAGES[act]) {
      const res = await callScript(T114_EXEC, { secret, action: act, token: t, ipKey: key });
      if (!res.ok) return planError(res.error);
      const [title, text] = LINK_PAGES[act].done(res);
      return doneMessage(t, title, text);
    }
    if (act === "pace") {
      const v = form.get("v");
      if (v !== "yes" && v !== "toomuch") return planError("invalid");
      const res = await callScript(T114_EXEC, { secret, action: "pace", token: t, answer: v, ipKey: key });
      if (!res.ok) return planError(res.error);
      return doneMessage(t, "Thanks", v === "yes" ? "We'll keep the same pace." : "At our next check-in we'll trim the list to what matters most.");
    }

    const g = form.get("g");
    if (!validFix(g)) return planError("forbidden");

    if (act === "talk") {
      const res = await callScript(T114_EXEC, { secret, action: "talk", token: t, gap: g, ipKey: key });
      if (!res.ok) return planError(res.error);
      return doneMessage(t, "Added", `I'll start our check-in with: ${res.title}.`);
    }

    if (act === "give") {
      const to = form.get("to");
      if (!validContact(to)) return planError("invalid");
      const res = await callScript(T114_EXEC, { secret, action: "handoff", token: t, gap: g, to, ipKey: key });
      if (!res.ok) return planError(res.error);
      const text = res.emailed ? `${res.to} has this one now. I emailed it to them just now.` : `${res.to} has this one now. It will be in my next email to them.`;
      return htmlResponse(planShell("Handed off", `<div class="done">${CHECK_SVG}<h1>Handed off</h1></div><p style="margin-top:16px">${esc(text)}</p><a class="link" href="${planHref(t)}">Back to your list</a>`));
    }

    if (act === "notmine") {
      const res = await callScript(T114_EXEC, { secret, action: "notmine", token: t, gap: g, ipKey: key });
      if (!res.ok) return planError(res.error);
      return htmlResponse(planShell("Sent back", `<div class="done">${CHECK_SVG}<h1>Sent back</h1></div><p style="margin-top:16px">${esc(`${res.to} has ${res.title} again and will find the right person.`)}</p><a class="link" href="${planHref(t)}">Back to your list</a>`));
    }

    if (act === "stuck") {
      const reason = form.get("reason");
      if (!REASON_LABEL[reason]) {
        const data = await read(t);
        if (!data.ok) return planError(data.error);
        const gap = (data.gaps || []).find((x) => x.fix === g);
        if (!gap || !gap.canEdit) return planError("forbidden");
        return stuckPage(t, data, gap, "Pick one reason, then press Save.");
      }
      const res = await callScript(T114_EXEC, { secret, action: "save", token: t, gap: g, status: "Stuck", reason, ipKey: key });
      if (!res.ok) return planError(res.error);
      return savedPage(t, res, "Stuck");
    }

    if (act !== "save") return planError("invalid");
    const status = form.get("status");
    if (!ANSWERS.includes(status)) return planError("forbidden");
    if (status === "Stuck") {
      // I'm stuck picked on the gap page: ask for the reason first. Nothing is saved yet.
      const data = await read(t);
      if (!data.ok) return planError(data.error);
      const gap = (data.gaps || []).find((x) => x.fix === g);
      if (!gap || !gap.canEdit) return planError(data.state === "readonly" ? "readonly" : "forbidden");
      return stuckPage(t, data, gap);
    }
    const res = await callScript(T114_EXEC, { secret, action: "save", token: t, gap: g, status, ipKey: key });
    if (!res.ok) return planError(res.error);
    return savedPage(t, res, status);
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
  if (!ok) return emailMessage("Link not valid", "This link is not valid. Please reply to the email you received and I will help.", 404);
  const res = await callScript(ASSESS_EXEC, { action: "page", kind: a, cid, t, confirm });
  if (!res.ok || typeof res.body !== "string") return emailMessage("Something went wrong", "Something went wrong. Please try again in a few minutes, or reply to the email you received.", 502);
  // res.body is HTML built and escaped by the assessment script.
  const button = res.confirmLabel && !confirm
    ? `<form method="post" action="/email" style="margin:0 0 8px 0;"><input type="hidden" name="a" value="${esc(a)}"><input type="hidden" name="cid" value="${esc(cid)}"><input type="hidden" name="t" value="${esc(t)}"><button type="submit" style="background:#D4A95A;color:#14213D;font-weight:bold;font-size:16px;border:0;border-radius:6px;min-height:44px;padding:12px 26px;cursor:pointer;">${esc(res.confirmLabel)}</button></form>`
    : "";
  return htmlResponse(emailShell(res.title || "Jared White Consulting", res.body + button));
}

/* ------------------------- /pay and /stripe/webhook (D088, T154) ------------------------- */

// One Stripe payment link per Health Check invoice shape. Upgrades are paid by check or ACH only.
const PAY_LINKS = {
  "hc": "https://buy.stripe.com/8x24gBb3jgZWgyegCc1VK00",        // Business Health Check
  "hc-ai": "https://buy.stripe.com/9B65kF7R7dNKgyeadO1VK01",     // plus AI assessment add-on
  "hc-np": "https://buy.stripe.com/28EeVfefvdNKa9Q3Pq1VK02",     // nonprofit price
  "hc-ai-np": "https://buy.stripe.com/3cI5kF6N34daa9Q71C1VK03",  // nonprofit price, plus add-on
};
const validInvoice = (s) => typeof s === "string" && /^JWC-(\d{4}|TEST)-\d{3}$/.test(s);
const validPayEmail = (s) => typeof s === "string" && s.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[A-Za-z]{2,}$/.test(s);
const STRIPE_TOLERANCE_S = 300;
const MAX_WEBHOOK_BYTES = 262144;
const WEBHOOK_SCRIPT_TIMEOUT_MS = 15000;

async function pay(request, env, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
  }
  const code = url.pathname.replace(/^\/pay\/?/, "").replace(/\/$/, "").toLowerCase();
  const target = Object.prototype.hasOwnProperty.call(PAY_LINKS, code) ? PAY_LINKS[code] : null;
  if (!target) {
    const page = await env.ASSETS.fetch(new Request(new URL("/404.html", url.origin)));
    return new Response(page.body, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", ...COMMON_HEADERS } });
  }
  const dest = new URL(target);
  const inv = normInvoice(url.searchParams.get("i"));
  if (validInvoice(inv)) dest.searchParams.set("client_reference_id", inv);
  const em = url.searchParams.get("e");
  if (validPayEmail(em)) dest.searchParams.set("prefilled_email", em);
  return new Response(null, { status: 302, headers: { Location: dest.toString(), ...COMMON_HEADERS } });
}

function hexOf(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

function sameHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Stripe's v1 scheme: HMAC-SHA256 of "<t>.<raw body>" with the endpoint secret, within 5 minutes of t.
async function verifyStripe(body, header, secrets, nowSec) {
  if (!header || !secrets.length) return false;
  let t = null;
  const sigs = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1") sigs.push(v.toLowerCase());
  }
  if (!t || !/^\d{1,12}$/.test(t) || !sigs.length) return false;
  if (Math.abs(nowSec - Number(t)) > STRIPE_TOLERANCE_S) return false;
  const enc = new TextEncoder();
  for (const secret of secrets) {
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = hexOf(await crypto.subtle.sign("HMAC", key, enc.encode(t + "." + body)));
    if (sigs.some((s) => sameHex(mac, s))) return true;
  }
  return false;
}

// A paid Checkout session as a processor-neutral event, or null for anything else.
function normInvoice(v) {
  return String(v == null ? "" : v).trim().toUpperCase();
}

function paidEvent(event) {
  if (!event || event.type !== "checkout.session.completed") return null;
  const s = event.data && event.data.object;
  if (!s || s.object !== "checkout.session" || s.mode !== "payment" || s.payment_status !== "paid") return null;
  const cd = s.customer_details || {};
  const md = s.metadata || {};
  return {
    kind: "paid",
    ref: validInvoice(normInvoice(s.client_reference_id)) ? normInvoice(s.client_reference_id) : "",
    amount: Math.round(Number(s.amount_total) || 0) / 100,
    currency: String(s.currency || ""),
    paidAt: new Date((Number(event.created) || Date.now() / 1000) * 1000).toISOString(),
    processorRef: String(s.id || ""),
    email: String(cd.email || "").slice(0, 254),
    name: String(cd.name || "").slice(0, 120),
    offer: String(md.offer || ""), pricing: String(md.pricing || ""), addon: String(md.addon || ""),
    livemode: event.livemode === true,
  };
}

// ---------- Monthly check subscriptions (T127) ----------

const MONTHLY_OFFER = "monthly_check";
const PORTAL_LOGIN = "https://billing.stripe.com/p/login/8x24gBb3jgZWgyegCc1VK00";

// Stripe sends times in UTC; the records sheet keeps Central dates, so an evening sign-up or cancel lands on
// the day it happened in Arkansas, not the next UTC day.
const CENTRAL_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" });
function isoDay(sec) {
  if (!(Number(sec) > 0)) return "";
  const p = {};
  for (const part of CENTRAL_DAY.formatToParts(new Date(Number(sec) * 1000))) p[part.type] = part.value;
  return p.year + "-" + p.month + "-" + p.day;
}
const idOf = (v) => String(v && typeof v === "object" ? v.id || "" : v || "");
const clip = (v, n) => String(v == null ? "" : v).slice(0, n);

function fieldValue(fields, key) {
  const f = (fields || []).find((x) => x && x.key === key);
  if (!f) return "";
  return String((f.text && f.text.value) || (f.dropdown && f.dropdown.value) || (f.numeric && f.numeric.value) || "");
}

// Newer Stripe API versions keep an invoice's subscription under parent.subscription_details.
function invoiceSub(inv) {
  const d = (inv.parent && inv.parent.subscription_details) || inv.subscription_details || {};
  return { id: idOf(d.subscription || inv.subscription), metadata: d.metadata || {} };
}

// ...and a subscription's period end on its items.
function periodEnd(sub) {
  const item = sub.items && sub.items.data && sub.items.data[0];
  return Number((item && item.current_period_end) || sub.current_period_end || 0);
}

export function subEvent(event) {
  if (!event || !event.data || !event.data.object) return null;
  const o = event.data.object;
  const base = { livemode: event.livemode === true, eventRef: clip(event.id, 120), at: new Date((Number(event.created) || Date.now() / 1000) * 1000).toISOString() };
  if (event.type === "checkout.session.completed") {
    if (o.mode !== "subscription" || (o.metadata || {}).offer !== MONTHLY_OFFER) return null;
    const cd = o.customer_details || {};
    const ci = o.collected_information || {};
    return Object.assign(base, {
      kind: "subscribed",
      subscriptionRef: idOf(o.subscription), customerRef: idOf(o.customer), processorRef: clip(o.id, 200),
      email: clip(cd.email, 254), name: clip(cd.name, 120), business: clip(ci.business_name || cd.business_name, 120),
      domain: (parseCheckupRef(o.client_reference_id) || {}).website || clip(fieldValue(o.custom_fields, "domain"), 253),
      provider: clip(fieldValue(o.custom_fields, "provider"), 20),
      sendTo: clip(fieldValue(o.custom_fields, "sendto"), 254),
      // T176 and T175 C4: where the sign-up came from, a ticked site-builder address, the card country, terms accepted.
      source: (parseCheckupRef(o.client_reference_id) || {}).source || "", confirmed: !!(parseCheckupRef(o.client_reference_id) || {}).builder,
      country: clip((cd.address && cd.address.country) || "", 2), terms: ((o.consent || {}).terms_of_service || "") === "accepted",
      amount: Math.round(Number(o.amount_total) || 0) / 100, currency: clip(o.currency, 10),
    });
  }
  if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
    const s = invoiceSub(o);
    if (!s.id || s.metadata.offer !== MONTHLY_OFFER) return null;
    const line = o.lines && o.lines.data && o.lines.data[0];
    return Object.assign(base, {
      kind: event.type === "invoice.paid" ? "sub_paid" : "sub_failed",
      subscriptionRef: s.id, customerRef: idOf(o.customer), processorRef: clip(o.id, 200),
      amount: Math.round(Number(event.type === "invoice.paid" ? o.amount_paid : o.amount_due) || 0) / 100, currency: clip(o.currency, 10),
      paidThrough: isoDay(line && line.period && line.period.end), attempt: Number(o.attempt_count) || 0,
      nextAttempt: isoDay(o.next_payment_attempt), reason: clip(o.billing_reason, 40),
    });
  }
  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    if ((o.metadata || {}).offer !== MONTHLY_OFFER) return null;
    const cx = o.cancellation_details || {};
    return Object.assign(base, {
      kind: event.type === "customer.subscription.deleted" ? "sub_cancelled" : "sub_status",
      subscriptionRef: idOf(o.id), customerRef: idOf(o.customer), processorRef: clip(event.id, 200),
      status: clip(o.status, 30), cancelAtPeriodEnd: o.cancel_at_period_end === true || Number(o.cancel_at) > 0,
      paidThrough: isoDay(periodEnd(o)), endsOn: isoDay(o.cancel_at || o.ended_at),
      feedback: clip(cx.feedback, 40), comment: clip(cx.comment, 500),
    });
  }
  return null;
}

function manage(request, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: COMMON_HEADERS });
  const dest = new URL(PORTAL_LOGIN);
  const e = String(url.searchParams.get("e") || "").trim();
  if (validPayEmail(e)) dest.searchParams.set("prefilled_email", e);
  return new Response(null, { status: 302, headers: Object.assign({}, COMMON_HEADERS, { Location: dest.toString() }) });
}

async function stripeWebhook(request, env) {
  const plain = (text, status) => new Response(text, { status, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
  const list = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean);
  const secrets = list(env.STRIPE_WEBHOOK_SECRET);
  const testSecrets = list(env.STRIPE_WEBHOOK_SECRET_TEST);
  if (!secrets.length || !env.T114_SECRET) return plain("Not configured", 503);
  const len = parseInt(request.headers.get("Content-Length") || "0", 10);
  if (len > MAX_WEBHOOK_BYTES) return plain("Too large", 413);
  const body = await request.text();
  if (body.length > MAX_WEBHOOK_BYTES) return plain("Too large", 413);
  const sigHeader = request.headers.get("Stripe-Signature");
  const nowSec = Math.floor(Date.now() / 1000);
  let sandbox = false;
  if (!(await verifyStripe(body, sigHeader, secrets, nowSec))) {
    if (!testSecrets.length || !(await verifyStripe(body, sigHeader, testSecrets, nowSec))) return plain("Bad signature", 400);
    sandbox = true;
  }
  let event;
  try { event = JSON.parse(body); } catch { return plain("Bad body", 400); }
  if (sandbox && (!event || event.livemode !== false)) return plain("Bad signature", 400);
  const paid = paidEvent(event);
  const sub = paid ? null : subEvent(event);
  if (!paid && !sub) return plain("Ignored", 200);
  if (paid && !paid.processorRef) return plain("Bad body", 400);
  if (sub && !sub.subscriptionRef) return plain("Bad body", 400);
  const payload = paid ? { secret: env.T114_SECRET, action: "payment", ...paid } : { secret: env.T114_SECRET, action: "subscription", ...sub };
  let res;
  try {
    const r = await fetch(T114_EXEC, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
      redirect: "follow",
      signal: AbortSignal.timeout(WEBHOOK_SCRIPT_TIMEOUT_MS),
    });
    res = JSON.parse(await r.text());
  } catch {
    res = null;
  }
  if (!res || res.ok !== true) return plain("Try again", 500);
  return plain("Logged", 200);
}

// ---------- Restart a paused Monthly Tech Checkup (T127, D128) ----------

const STRIPE_API = "https://api.stripe.com/v1";
const RESTART_TIMEOUT_MS = 8000;
// The Domain cell as the records sheet keeps it (cleaned, host lowercase); a builder address keeps its path (second review 3).
const RESTART_DOMAIN_RE = /^[a-z0-9][a-z0-9.-]{0,252}(\/[A-Za-z0-9._~%\/-]{1,99})?$/;

async function hmacHex(secret, text) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(String(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The link's fields, or null when they are malformed or not signed by the T114 script. */
async function restartLink(params, env) {
  const s = String(params.get("s") || ""), m = String(params.get("m") || ""), d = String(params.get("d") || ""), k = String(params.get("k") || "");
  if (!/^sub_[A-Za-z0-9_]{6,200}$/.test(s) || (m !== "l" && m !== "t") || !RESTART_DOMAIN_RE.test(d) || d.length > 360 || !/^[0-9a-f]{32}$/.test(k)) return null;
  if (!env.T114_SECRET) return null;
  const want = (await hmacHex(env.T114_SECRET, `restart|${s}|${m}|${d}`)).slice(0, 32);
  return (await sameSecret(k, want)) ? { s, m, d, k } : null;
}

async function stripeCall(key, method, path, form) {
  const init = { method, headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(RESTART_TIMEOUT_MS) };
  if (form) {
    init.headers["Content-Type"] = "application/x-www-form-urlencoded";
    init.body = new URLSearchParams(form).toString();
  }
  const r = await fetch(STRIPE_API + path, init);
  let j = null;
  try { j = await r.json(); } catch { j = null; }
  if (!r.ok || !j || j.error) throw Object.assign(new Error(`stripe ${method} ${path.split("?")[0]} ${r.status}`), { status: r.status });
  return j;
}

function restartPage(title, inner, status = 200) {
  return htmlResponse(planShell(title, `<div class="label">Monthly Tech Checkup</div>${inner}`), status);
}
const restartEnded = () => restartPage("This link no longer works",
  `<h1>This link no longer works</h1><p style="margin-top:16px">This checkup has ended or the link is incomplete, so there's nothing to pay.</p>`, 404);
const restartRunning = (link) => restartPage("Your checkup is running",
  `<h1>Your checkup is running</h1><p class="meta">${esc(link.d)}</p>` +
  `<p style="margin-top:16px">There's nothing to pay. Your checkups continue each month, usually the first Tuesday.</p>` +
  `<p><a class="link" href="/manage">Manage or cancel your checkup</a></p>`);
const restartTrouble = () => restartPage("Please try again",
  `<h1>Please try again in a few minutes</h1><p style="margin-top:16px">Something went wrong on my end, and nothing was charged. Please try this link again in a few minutes.</p>`, 503);

async function restart(request, env, url) {
  if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: COMMON_HEADERS });
  }
  let params = url.searchParams;
  if (request.method === "POST") {
    const text = await request.text();
    if (text.length > 2000) return restartEnded();
    params = new URLSearchParams(text);
  }
  const link = await restartLink(params, env);
  if (!link) return restartEnded();
  const key = link.m === "t" ? env.STRIPE_RESTART_KEY_TEST : env.STRIPE_RESTART_KEY;
  if (!key) return restartTrouble();
  const sid = encodeURIComponent(link.s);
  try {
    const sub = await stripeCall(key, "GET", `/subscriptions/${sid}`);
    if ((sub.metadata || {}).offer !== MONTHLY_OFFER || sub.livemode !== (link.m === "l")) return restartEnded();
    if (sub.status === "active" || sub.status === "trialing") return restartRunning(link);
    if (sub.status !== "unpaid" && sub.status !== "past_due") return restartEnded();

    if (request.method !== "POST") {
      const hidden = ["s", "m", "d", "k"].map((f) => `<input type="hidden" name="${f}" value="${esc(link[f])}">`).join("");
      return restartPage("Restart your checkup",
        `<h1>Restart your checkup</h1><p class="meta">${esc(link.d)}</p>` +
        `<p style="margin-top:16px">Your checkup is paused because this month's $20 wasn't collected. While it's paused, I'm not checking your website.</p>` +
        `<p>To restart, pay this month's $20. The months it was paused are not charged.</p>` +
        `<form method="post" action="/restart">${hidden}<button class="save" type="submit">Click here to restart</button></form>` +
        `<p class="hint">You'll pay on Stripe's secure page. Your checkups start again as soon as the payment goes through.</p>`);
    }

    // The button. Bills still owed, newest first.
    const list = await stripeCall(key, "GET", `/invoices?subscription=${sid}&limit=24`);
    const owed = (list.data || []).filter((i) => i.status === "draft" || i.status === "open").sort((a, b) => (b.created || 0) - (a.created || 0));
    if (!owed.length) return restartTrouble();
    // The card they pay with becomes the subscription's card, so next month's charge uses it.
    if (((sub.payment_settings || {}).save_default_payment_method) !== "on_subscription") {
      await stripeCall(key, "POST", `/subscriptions/${sid}`, { "payment_settings[save_default_payment_method]": "on_subscription" });
    }
    let newest = owed[0];
    if (newest.status === "draft") newest = await stripeCall(key, "POST", `/invoices/${encodeURIComponent(newest.id)}/finalize`, { auto_advance: "false" });
    // Months missed while paused are forgiven (D128): no checks ran.
    for (const old of owed.slice(1)) {
      const id = encodeURIComponent(old.id);
      if (old.status === "draft") await stripeCall(key, "POST", `/invoices/${id}/finalize`, { auto_advance: "false" });
      await stripeCall(key, "POST", `/invoices/${id}/mark_uncollectible`, {});
    }
    const pay = String(newest.hosted_invoice_url || "");
    if (!/^https:\/\/invoice\.stripe\.com\//.test(pay)) return restartTrouble();
    return new Response(null, { status: 303, headers: Object.assign({}, COMMON_HEADERS, { Location: pay }) });
  } catch (e) {
    // A subscription Stripe doesn't know (deleted, or a sandbox that was reset) has ended; anything else may pass.
    return e && e.status === 404 && /\/subscriptions\//.test(String(e.message)) ? restartEnded() : restartTrouble();
  }
}

// ---------- Monthly check engine routes (T127) ----------

const MAX_CHECK_BODY = 2000;

async function sameSecret(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(String(a))), crypto.subtle.digest("SHA-256", enc.encode(String(b)))]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= u[i] ^ v[i];
  return diff === 0;
}

async function checksRun(request, env) {
  const jsonOut = (obj, status) => new Response(JSON.stringify(obj), { status, headers: Object.assign({}, COMMON_HEADERS, { "content-type": "application/json; charset=utf-8" }) });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: COMMON_HEADERS });
  if (!env.T114_SECRET) return new Response("Not available", { status: 404, headers: COMMON_HEADERS });
  const text = await request.text();
  if (text.length > MAX_CHECK_BODY) return new Response("Not available", { status: 404, headers: COMMON_HEADERS });
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!body || typeof body !== "object" || !(await sameSecret(body.secret || "", env.T114_SECRET))) {
    return new Response("Not available", { status: 404, headers: COMMON_HEADERS });
  }
  const sub = {
    domain: String(body.domain || "").slice(0, 300),
    website: String(body.website || "").slice(0, 300),
    provider: String(body.provider || "").slice(0, 20),
    dkimSelector: /^[A-Za-z0-9._-]{1,63}$/.test(String(body.dkimSelector || "")) ? String(body.dkimSelector) : "",
    confirmed: body.confirmed === true,
  };
  // profile: true asks for the T176 profile lines (welcome and monthly runs only, to keep daily runs light).
  // emailDomain (T176): the domain of the subscriber's own address when it differs, checked for email records too.
  const result = await runChecks(sub, undefined, undefined, { certKey: env.CERTSPOTTER_KEY, profile: body.profile === true,
    emailDomain: body.profile === true && typeof body.emailDomain === "string" ? body.emailDomain.slice(0, 253) : "" });
  return jsonOut(result, 200);
}

// ---------- T176: the free check on /checkup, the confirmed-website pay redirect, and the fix page ----------

// The Monthly Tech Checkup Payment Link. T175 replaces it with the new link that requires the terms checkbox and
// stops at 25 sign-ups (D131); /checkup is not linked anywhere until then.
const CHECKUP_LINK = "https://buy.stripe.com/6oUaEZ3AR9xua9Q1Hi1VK06";   // plink_1UkldsPLMOXVqpEFIRKpF1ef: terms checkbox, cap of 25 (T175, 12-09-2026)
const CHECKUP_SOURCES = new Set(["web", "card", "day90", "decline", "assess", "services", "footer"]);   // T183 added the last three
const FREE_PER_VISITOR = 5, FREE_PER_DAY = 300;
const FREE_COUNT_TTL = 172800;   // seconds: each visitor's daily count (a code, never the address) is kept two days
const FREE_SOURCE_TTL = 864000;  // seconds: the per-source totals (numbers only, T183) are kept ten days for the weekly digest

// The confirmed website travels to Stripe as client_reference_id (letters, digits, dashes and underscores only, at
// most 200): "<source>__<host with dots as underscores>", then "__p<the path as hex>" for a site-builder address with a
// path (D134 item 12), then "__b" when a site-builder address was ticked "covers my website only".
export function checkupRef(source, website, builder) {
  const src = CHECKUP_SOURCES.has(source) ? source : "web";
  const i = String(website || "").indexOf("/");
  const host = i < 0 ? String(website || "") : website.slice(0, i), path = i < 0 ? "" : website.slice(i);
  if (!/^[a-z0-9][a-z0-9.-]{0,180}\.[a-z]{2,63}$/.test(host)) return "";
  if (path && (!builder || !/^\/[A-Za-z0-9._~%\/-]{1,99}$/.test(path))) return "";
  const hex = Array.from(new TextEncoder().encode(path)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const ref = src + "__" + host.replace(/\./g, "_") + (hex ? "__p" + hex : "") + (builder ? "__b" : "");
  return ref.length <= 200 ? ref : "";
}
export function parseCheckupRef(ref) {
  // A host never has two dots in a row, so "__" only separates the parts.
  const m = String(ref || "").match(/^(web|card|day90|decline|assess|services|footer)__([a-z0-9-]+(?:_[a-z0-9-]+)*)(?:__p((?:[0-9a-f]{2}){1,99}))?(__b)?$/);
  if (!m || m[2].length > 253) return null;
  let path = "";
  if (m[3]) {
    path = m[3].match(/../g).map((h) => String.fromCharCode(parseInt(h, 16))).join("");
    if (!m[4] || !/^\/[A-Za-z0-9._~%\/-]{1,99}$/.test(path)) return null;
  }
  return { source: m[1], website: m[2].replace(/_/g, ".") + path, builder: !!m[4] };
}

/** /pay/checkup?w=<website>[&b=1][&s=<source>]: the free check's Start button. Only a usable website goes on to Stripe. */
async function payCheckup(request, env, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: COMMON_HEADERS });
  const back = new URL("/checkup/#check", url.origin).toString();
  const e = cleanEntry(url.searchParams.get("w") || "");
  // A site-builder address goes on only with its tick (D134 item 12); any other flagged entry goes back to the free check.
  const builder = e.flag === "builder" && url.searchParams.get("b") === "1";
  if (!e.website || (e.flag && !builder)) return new Response(null, { status: 302, headers: Object.assign({ Location: back }, COMMON_HEADERS) });
  const ref = checkupRef(String(url.searchParams.get("s") || "web"), e.website, builder);
  if (!ref) return new Response(null, { status: 302, headers: Object.assign({ Location: back }, COMMON_HEADERS) });
  const dest = new URL(CHECKUP_LINK);
  dest.searchParams.set("client_reference_id", ref);
  return new Response(null, { status: 302, headers: Object.assign({ Location: dest.toString() }, COMMON_HEADERS) });
}

async function turnstileOk(env, token, ip) {
  if (!env.TURNSTILE_SECRET || !token || String(token).length > 2048) return false;
  try {
    const form = new FormData();
    form.append("secret", env.TURNSTILE_SECRET);
    form.append("response", String(token));
    if (ip) form.append("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form, signal: AbortSignal.timeout(8000) });
    const j = await res.json();
    return j && j.success === true && (!j.action || j.action === "checkup");
  } catch { return false; }
}

/** The day's free-check totals by source, { source: n } (an unreadable value counts as none). */
async function sourceTally(env, day) {
  try { const o = JSON.parse((await env.COUNTS.get("freesrc:" + day)) || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; }
}

/** Adds 1 to today's count for one source in a single JSON key per day (a lost count never blocks a check). */
async function bumpSource(env, day, source, tally) {
  try {
    const o = Object.assign({}, tally || (await sourceTally(env, day)));
    o[source] = (parseInt(o[source], 10) || 0) + 1;
    await env.COUNTS.put("freesrc:" + day, JSON.stringify(o), { expirationTtl: FREE_SOURCE_TTL });
  } catch { /* nothing */ }
}

/**
 * /checks/counts (POST, the shared T114_SECRET; T183): { secret, days } returns { counts: { "YYYY-MM-DD": { source: n } } }
 * for up to the last 9 days, read by the T114 script for the Wednesday digest. Totals only; nothing about a visitor.
 */
async function checksCounts(request, env) {
  const out = (obj, status) => new Response(JSON.stringify(obj), { status, headers: Object.assign({}, COMMON_HEADERS, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }) });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: COMMON_HEADERS });
  const text = await request.text();
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!body || !env.T114_SECRET || typeof body.secret !== "string" || !(await sameSecret(body.secret, env.T114_SECRET))) return out({ error: "forbidden" }, 403);
  const n = Math.max(1, Math.min(9, parseInt(body.days, 10) || 7));
  const counts = {};
  const today = centralDate();
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.parse(today + "T12:00:00Z") - i * 86400000).toISOString().slice(0, 10);
    try { counts[d] = JSON.parse((await env.COUNTS.get("freesrc:" + d)) || "{}") || {}; } catch { counts[d] = {}; }
  }
  return out({ counts }, 200);
}

async function counted(env, key) {
  try { return parseInt((await env.COUNTS.get(key)) || "0", 10) || 0; } catch { return 0; }
}

/**
 * /checks/free (POST, the /checkup page): { website, token }. A Turnstile check, then 5 checks per visitor and 300 in
 * all per day (counts in COUNTS, keyed by a hash of the address and the day; nothing else is kept). Runs the engine
 * without the Cert Spotter key (D131 C1), so free checks never use up subscribers' certificate lookups.
 * Answers { kind: ok | email | social | invalid | builder, website, domain, items } or { error: busy | robot | limit }.
 */
async function checksFree(request, env) {
  const out = (obj, status) => new Response(JSON.stringify(obj), { status, headers: Object.assign({}, COMMON_HEADERS, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }) });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: COMMON_HEADERS });
  const text = await request.text();
  if (text.length > 4096) return out({ error: "invalid" }, 400);
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!body || typeof body.website !== "string") return out({ error: "invalid" }, 400);
  const ip = request.headers.get("cf-connecting-ip") || "";
  if (!(await turnstileOk(env, body.token, ip))) return out({ error: "robot" }, 403);
  const day = centralDate();
  const who = "free:" + day + ":" + (await hmacHex(env.TURNSTILE_SECRET, ip + "|" + day)).slice(0, 24);
  // T183: the day's totals by source (where the visitor came from), numbers only; their sum is the day's total for
  // the 300-a-day cap, so each check writes two keys (the free Workers plan allows 1,000 writes a day).
  const tally = await sourceTally(env, day);
  if (Object.values(tally).reduce((a, n) => a + (parseInt(n, 10) || 0), 0) >= FREE_PER_DAY) return out({ error: "busy" }, 429);
  if ((await counted(env, who)) >= FREE_PER_VISITOR) return out({ error: "limit" }, 429);
  // The visitor's count (a code made from the internet address and day) is deleted after two days, the totals after ten.
  await bump(env, who, FREE_COUNT_TTL);
  await bumpSource(env, day, CHECKUP_SOURCES.has(body.source) ? body.source : "web", tally);
  const e = cleanEntry(body.website.slice(0, 300));
  if (e.flag === "invalid" || !e.website) return out({ kind: "invalid" }, 200);
  if (e.flag === "email" || e.flag === "social") return out({ kind: e.flag, website: e.website }, 200);
  if (e.flag === "builderhome") return out({ kind: "builderhome", website: e.website, builder: e.builder || "" }, 200);
  let r = await runChecks({ domain: e.website, confirmed: e.flag === "builder" }, undefined, undefined, {});
  if (!r || r.error || r.hold) return out({ kind: "invalid" }, 200);
  // A builder address that forwards to a domain of the organization's own: that domain is what gets checked.
  let from = "";
  if (r.forwardsTo) {
    const f = cleanEntry(r.forwardsTo);
    if (f.website && !f.flag) {
      const r2 = await runChecks({ domain: f.website }, undefined, undefined, {});
      if (r2 && !r2.error && !r2.hold) { from = e.website; r = r2; }
    }
  }
  const pick = (it) => it ? { status: it.status, problems: it.problems || [], expires: it.expires || "", daysLeft: it.daysLeft === undefined ? null : it.daysLeft,
    locked: it.locked === undefined ? null : it.locked, dkim: it.dkim || "" } : null;
  const isBuilder = !from && e.flag === "builder";
  // A builder address whose website couldn't be checked would never get an email, and one too long for the sign-up
  // reference can't reach Stripe: no Start button for either (second review 7 and 11).
  const canStart = !isBuilder || (r.items.website && r.items.website.status !== "unknown" && !!checkupRef("web", e.website, true));
  return out(Object.assign({ kind: isBuilder ? "builder" : "ok", website: r.website || e.website, domain: r.domain,
    items: { domain: pick(r.items.domain), email: pick(r.items.email), website: pick(r.items.website) } },
    isBuilder ? { builder: r.builder || e.builder || "", canStart } : {}, from ? { from } : {}), 200);
}

/**
 * /checkup/fix?s=<subscriber>&k=<HMAC of "fix|<subscriber>">: the link in the "I need the right website" email
 * (wording v2 item 6). GET shows a form; POST takes the website, and only a usable one goes to the T114 web app
 * (action fixsite), which sets the subscriber's website so the next run sends the first checkup.
 */
async function checkupFix(request, env, url) {
  const out = (html, status) => new Response(html, { status, headers: Object.assign({}, PAGE_HEADERS, {
    "Content-Security-Policy": "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" }) });
  const s = String(url.searchParams.get("s") || ""), k = String(url.searchParams.get("k") || "");
  const page = (msg, form) => recordShell("Your Monthly Tech Checkup", `<section><div class="wrap narrow"><h1 style="font-size:32px">Which website should I check?</h1>${msg}` +
    (form ? `<form method="post" action="/checkup/fix?s=${encodeURIComponent(s)}&amp;k=${encodeURIComponent(k)}" style="margin-top:18px"><label for="w" style="display:block;font-weight:600;margin-bottom:8px">Your organization's website</label>` +
      `<input id="w" name="website" type="text" required maxlength="200" placeholder="yourorg.org" autocomplete="url" style="width:100%"><div class="btns" style="margin-top:14px"><button class="btn" type="submit">Use this website</button></div></form>` : "") +
    `</div></section>`);
  if (!env.T114_SECRET || !RECORD_ID_RE.test(s) || !/^[0-9a-f]{32}$/.test(k)) return out(page(`<p>This link isn't working. Email <a href="mailto:jared@whiteconsulting.org">jared@whiteconsulting.org</a>.</p>`, false), 404);
  const want = (await hmacHex(env.T114_SECRET, `fix|${s}`)).slice(0, 32);
  if (!(await sameSecret(k, want))) return out(page(`<p>This link isn't working. Email <a href="mailto:jared@whiteconsulting.org">jared@whiteconsulting.org</a>.</p>`, false), 404);
  if (request.method === "GET" || request.method === "HEAD") return out(page(`<p>Enter your organization's website address, such as yourorg.org.</p>`, true), 200);
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: COMMON_HEADERS });
  const form = await readForm(request);
  const e = cleanEntry(String((form && form.get("website")) || "").slice(0, 200));
  if (!e.website || (e.flag && e.flag !== "builder")) {
    return out(page(`<p>That doesn't look like your organization's own website. Enter an address such as yourorg.org.</p>`, true), 200);
  }
  const res = await callScript(T114_EXEC, { secret: env.T114_SECRET, action: "fixsite", id: s, website: e.website, builder: e.flag === "builder" });
  if (!res || !res.ok) return out(page(`<p>Please try again in a minute.</p>`, true), 503);
  return out(recordShell("Your Monthly Tech Checkup", `<section><div class="wrap narrow"><h1 style="font-size:32px">Thank you.</h1><p>I'll check ${esc(e.website)}, and your first checkup will follow within two business days.</p></div></section>`), 200);
}

// /checkup/renew.ics (GET, T176): a calendar file for a domain renewal, linked from the monthly email's board box.
// d = the domain, t = yyyy-MM-dd. One all-day event, "Renew <domain>", with a reminder 30 days before. Nothing is stored.
const RENEW_DOMAIN_RE = /^[a-z0-9][a-z0-9.-]{0,252}\.[a-z]{2,63}$/;
function renewCalendar(url) {
  const d = String(url.searchParams.get("d") || "").toLowerCase();
  const t = String(url.searchParams.get("t") || "");
  if (!RENEW_DOMAIN_RE.test(d) || !/^\d{4}-\d{2}-\d{2}$/.test(t) || isNaN(Date.parse(t + "T00:00:00Z"))) {
    return new Response("Not available", { status: 404, headers: COMMON_HEADERS });
  }
  const day = t.replace(/-/g, "");
  const next = new Date(Date.parse(t + "T00:00:00Z") + 86400000).toISOString().slice(0, 10).replace(/-/g, "");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Jared White Consulting//Monthly Tech Checkup//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT", "UID:renew-" + d + "-" + day + "@whiteconsulting.org", "DTSTAMP:" + stamp, "DTSTART;VALUE=DATE:" + day, "DTEND;VALUE=DATE:" + next,
    "SUMMARY:Renew " + d,
    "DESCRIPTION:Your domain " + d + " is registered through this date. Check that auto-renew is on and the card on file is current.",
    "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Renew " + d + " in 30 days", "TRIGGER:-P30D", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  return new Response(ics, { status: 200, headers: Object.assign({}, COMMON_HEADERS, {
    "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="renew-' + d + '.ics"', "cache-control": "no-store" }) });
}

// /checkup/record (GET, T176): a subscriber's printable 12-month record, linked from the monthly email's board box.
// s = the subscriber ID, k = the first 32 hex characters of HMAC-SHA256(T114_SECRET, "record|" + s), made by the T114 script
// (CheckupMore.gs c4RecordUrl_). The data comes from the T114 web app (action "record"); the page is hidden from search engines.
const RECORD_ID_RE = /^MC-(TEST-)?\d{3,}$/;
function recordShell(title, inner) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<script src="/geo.js"></script><script src="/assets/sky.js?v=5"></script><title>${esc(title)} | Jared White Consulting</title>
<link rel="icon" type="image/png" href="/assets/img/favicon.png"><link rel="stylesheet" href="/assets/site.css?v=47">
<style>.rec{width:100%;border-collapse:collapse;font-size:15px}.rec th,.rec td{text-align:left;padding:9px 8px;border-bottom:1px solid var(--line)}.rec th{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}@media print{.nav,footer,.noprint,.skip{display:none}}</style>
</head><body><a class="skip" href="#main">Skip to content</a>
<header class="nav"><div class="wrap"><a class="brand" href="/"><img src="/assets/img/logo.png" alt="" width="34" height="27"><span>Jared White Consulting</span></a></div></header>
<main id="main">${inner}</main>
<footer><div class="wrap"><div><b style="color:#EAEEF5">Jared White Consulting</b><br>Northeast Arkansas<br>&copy; 2026 Jared White Consulting</div>
<div><a href="mailto:jared@whiteconsulting.org">jared@whiteconsulting.org</a></div><div><a href="/privacy/">Privacy</a></div></div></footer>
<script src="/assets/site.js?v=5"></script><script src="/assets/record.js?v=1"></script></body></html>`;
}
function recordPageHtml(data) {
  const rows = (list, cols) => list.map((r) => "<tr>" + cols.map((c) => "<td>" + esc(String(r[c] === undefined ? "" : r[c])) + "</td>").join("") + "</tr>").join("");
  return recordShell("Monthly Tech Checkup record",
    `<div class="page-hero"><div class="wrap"><div class="eyebrow">Monthly Tech Checkup record</div><h1 style="font-size:clamp(30px,5vw,48px)">${esc(data.org)}</h1>` +
    `<p class="lede">${esc(data.domain)} &middot; checked daily since ${esc(data.since)} &middot; record as of ${esc(data.asOf)}</p>` +
    `<div class="btns noprint" style="margin-top:18px"><button type="button" class="btn" data-print>Print this record</button></div></div></div>` +
    `<section><div class="wrap narrow"><h2 style="font-size:26px">Checks by month</h2><table class="rec"><tr><th>Month</th><th>Checks</th><th>Problems found</th><th>Fixed</th></tr>` +
    rows(data.months || [], ["month", "checks", "found", "fixed"]) + `</table>` +
    ((data.events || []).length ? `<h2 style="font-size:26px;margin-top:40px">What happened</h2><table class="rec"><tr><th>Date</th><th>Event</th></tr>` + rows(data.events, ["date", "text"]) + `</table>` : "") +
    `<p class="fine" style="margin-top:22px">Prepared by Jared White Consulting from automated checks of public records about ${esc(data.domain)}. It shows what the Monthly Tech Checkup found and sent. It is not a security audit or a compliance review.</p>` +
    `</div></section>`);
}
async function checkupRecord(request, env, url) {
  // The site's own stylesheet, fonts and scripts (same origin); nothing else.
  const out = (html, status) => new Response(html, { status, headers: Object.assign({}, PAGE_HEADERS, {
    "Content-Security-Policy": "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" }) });
  const gone = () => out(recordShell("Record not available", `<section><div class="wrap narrow"><h1 style="font-size:32px">This link isn't working.</h1><p>Use the link in your latest monthly checkup email, or email <a href="mailto:jared@whiteconsulting.org">jared@whiteconsulting.org</a>.</p></div></section>`), 404);
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: COMMON_HEADERS });
  const s = String(url.searchParams.get("s") || ""), k = String(url.searchParams.get("k") || "");
  if (!env.T114_SECRET || !RECORD_ID_RE.test(s) || !/^[0-9a-f]{32}$/.test(k)) return gone();
  const want = (await hmacHex(env.T114_SECRET, `record|${s}`)).slice(0, 32);
  if (!(await sameSecret(k, want))) return gone();
  let data;
  try { data = await callScript(T114_EXEC, { secret: env.T114_SECRET, action: "record", id: s }); } catch { data = null; }
  if (!data || !data.ok) return out(recordShell("Record not available", `<section><div class="wrap narrow"><h1 style="font-size:32px">Please try again in a minute.</h1><p>Your record couldn't be loaded just now.</p></div></section>`), 503);
  return out(recordPageHtml(data), 200);
}

// /checks/links (POST, server to server, T176): the T114 script sends { secret, links: [up to 15 same-site page links
// from the profile] } once a month and gets back { checked, broken }. Only a 404 or 410 counts as broken. Its own
// route keeps these fetches out of the run call's subrequest budget.
async function checksLinks(request, env) {
  const jsonOut = (obj, status) => new Response(JSON.stringify(obj), { status, headers: Object.assign({}, COMMON_HEADERS, { "content-type": "application/json; charset=utf-8" }) });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: COMMON_HEADERS });
  if (!env.T114_SECRET) return new Response("Not available", { status: 404, headers: COMMON_HEADERS });
  const text = await request.text();
  if (text.length > MAX_CHECK_BODY * 8) return new Response("Not available", { status: 404, headers: COMMON_HEADERS });
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!body || typeof body !== "object" || !(await sameSecret(body.secret || "", env.T114_SECRET))) {
    return new Response("Not available", { status: 404, headers: COMMON_HEADERS });
  }
  const links = (Array.isArray(body.links) ? body.links : []).map((u) => String(u).slice(0, 500)).filter((u) => /^https?:\/\/[^\s]+$/i.test(u)).slice(0, 15);
  // Every link must be on one site: the first link's host, with or without www.
  const bare = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
  const host = links.length ? bare(links[0]) : "";
  const same = links.filter((u) => host && bare(u) === host);
  return jsonOut(await brokenLinks(same), 200);
}
