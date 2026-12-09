/* Unified assessment (T071), layer 5: the constellation front end.
   Questions and branching come from /assets/assessment-engine.js, which is generated from the Apps Script backend,
   so the page always asks exactly what the backend expects.
   Plain JavaScript, no libraries. Progress stays in this browser tab only until the visitor sends the form. */

(function () {
"use strict";

var CFG = {
  API: "https://script.google.com/macros/s/AKfycbzaZ44SzpouYKMK28GGCdJa9tf0J8aNCZeUnI0OTJi4JcX6I582SA43B_ARC6wdyFLE/exec",
  SITEKEY: "0x4AAAAAAGYZRKn5LQROWo-6",
  TURNSTILE_JS: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
  BOOK: "https://calendar.app.google/QzWCcHwZWCmaJaad9",
  PHONE: "870-215-2008",
  EMAIL: "jared@whiteconsulting.org",
  SUBMIT_TIMEOUT_MS: 90000,
  // Consent wording version 1.0 (companion document). The backend stamps the version with each record.
  CONSENT: "I agree to receive my report and up to two follow-up check-in emails from Jared White Consulting at the address I entered. I can unsubscribe at any time. My answers and contact details are stored by Jared White Consulting to prepare for a possible meeting, and are deleted after 12 months unless I become a client. An AI tool writes parts of my report from my answers only. It does not receive my name, email or organization name."
};
/* Results-page and journey wording (approved 2026-11-29, items 1 to 5). Facts are the three cited on the home page. */
var WORDS = {
  cta: "Book my free 20-minute call",
  care: { "Getting started": "This is a starting point, not a grade. Each gap below comes with a first fix.", "Building": "You have a base to build on. Each gap below comes with a first fix." },
  careShort: { "Getting started": "A starting point, not a grade.", "Building": "A base to build on." },
  meeting: ["20 minutes on Google Meet, at a time you pick.", "I go through your top gaps with you, and you leave with a clear first step.", "No obligation. If a package would help, I will tell you what it covers and what it costs."],
  /* Client results, shown under "Recent work" only with written permission from each client. Empty until permission is in hand. */
  proof: [],
  locked: "Reviewed in the Business Health Check",
  launch: "Charting your constellation. First stop: the IT basics. AI comes next.",
  itDone: "IT foundations charted. Next: how your team uses AI.",
  itFact: "78% of workers who use AI at work bring their own tools (Microsoft and LinkedIn, 2024 Work Trend Index).",
  aiDoneNonprofit: "AI use charted. Next: what funders and auditors expect.",
  aiFactNonprofit: "In a survey of 346 nonprofits, 92% were using AI and 47% had no AI policy (Virtuous, 2026).",
  aiDoneBusiness: "AI use charted. Next: how you protect customer data.",
  aiFactBusiness: "About 40% of workplace AI interactions involved sensitive data (Cyberhaven, 2026).",
  noAiNonprofit: "No staff AI use reported. Next: what funders and auditors expect.",
  noAiBusiness: "No staff AI use reported. Next: how you protect customer data.",
  addons: "Last stretch: the sensitive information you handle.",
  complete: "Your constellation is complete."
};
var SOURCES = ["site", "nfc", "outreach", "inperson", "checkup"];   // checkup: the free check's link (T183)
var INTAKE_IDS = ["I1", "I2", "I3", "I4", "I5"];

var E = window.JWCA;
var stage = document.getElementById("journey");
if (!E || !stage) return;

/* ---------------------------------------------------------------- helpers */
function esc(t) { return String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function $(id) { return document.getElementById(id); }
function each(list, fn) { Array.prototype.forEach.call(list, fn); }

var params = {};
(location.search || "").replace(/^\?/, "").split("&").forEach(function (kv) { if (!kv) return; var p = kv.split("="); params[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ""); });
var source = SOURCES.indexOf(params.src) >= 0 ? params.src : "site";
var inPerson = params.inperson === "1" || source === "inperson";

/* ---------------------------------------------------------------- state */
var intake = { org: null, size: null, data: [], it: null, priority: null };
var answers = {};
var history = [];          // completed steps, each {t:"i", i} or {t:"q", id}
var cur = { t: "intro" };  // current step: intro, i (intake index), q (question id), contact, sending, done, error
var prevPick = null;       // answer to highlight after Back
var multiPick = [];        // working selection on a multi-select step
var form = { name: "", email: "", org: "", consent: false };
var formErr = {}, formMsg = "";
var tsToken = "", tsAt = 0, tsWidget = null, tsState = "idle";
var resendToken = "", resendUsed = false;
var result = null;
var caption = null;      // {line, fact} shown above the next question
var revealT0 = 0, labelA = 0;

/* ---------------------------------------------------------------- DOM */
var reduceMotion = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
var plain = reduceMotion;
/** Why the plain view is on ("rm" = the device asks for reduced motion, "auto" = the device was too slow), and how many cards still show the note. */
var plainWhy = reduceMotion ? "rm" : "", noteLeft = reduceMotion ? 2 : 0;
var c = document.createElement("canvas"); c.className = "j-sky"; c.setAttribute("aria-hidden", "true"); stage.appendChild(c);
var live = document.createElement("div"); live.className = "sr-only"; live.setAttribute("aria-live", "polite"); live.setAttribute("role", "status"); stage.appendChild(live);
var cap = document.createElement("div"); cap.className = "j-cap"; cap.setAttribute("aria-hidden", "true"); stage.appendChild(cap);
var card = document.createElement("div"); card.className = "j-card"; card.setAttribute("role", "region"); card.setAttribute("aria-label", "Assessment"); stage.appendChild(card);
var g = c.getContext("2d"), W = 600, H = 600, dpr = Math.min(window.devicePixelRatio || 1, 1.5), inView = true;
if (plain) stage.classList.add("j-plain");

function announce(t) { live.textContent = ""; setTimeout(function () { live.textContent = t; }, 60); }

/* ---------------------------------------------------------------- counts (anonymous) */
var countQ = [], reached = {};
function count(metric, qid) {
  if (metric === "reach") { if (reached[qid]) return; reached[qid] = 1; }
  countQ.push(metric === "reach" ? { metric: "reach", qid: qid } : { metric: metric });
  if (countQ.length >= 10) flushCounts(false);
}
function flushCounts(leaving) {
  if (!countQ.length) return;
  var body = JSON.stringify({ action: "count", source: source, events: countQ.splice(0, 40) });
  try {
    if (leaving && navigator.sendBeacon) { navigator.sendBeacon(CFG.API, new Blob([body], { type: "text/plain;charset=utf-8" })); return; }
    fetch(CFG.API, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: body, keepalive: true }).catch(function () {});
  } catch (e) { /* counts are best effort */ }
}
addEventListener("pagehide", function () { flushCounts(true); });
document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") flushCounts(true); });

/* ---------------------------------------------------------------- plan and progress */
function intakeDone() { return E.INTAKE_ORDER.every(function (k) { return k === "data" ? intake.data.length > 0 : !!intake[k]; }); }
function plan() { return E.planQuestions(intake, answers); }
function estimateTotal() {
  if (!intakeDone()) return 25;
  var p = plan();
  if (E.validAnswer("A1", answers.A1)) return p.total;
  var guess = {}; for (var k in answers) guess[k] = answers[k];
  guess.A1 = "Y"; guess.A1b = ["Other"];
  return E.planQuestions(intake, guess).total;
}
function stepNumber() { return history.length + 1; }

/* ---------------------------------------------------------------- the sky (canvas): a constellation atlas
   One constellation per section (IT, AI, compliance, sensitive data), each a zigzag of stars with short spurs.
   Stars stay a neutral white while the visitor answers; colors are revealed only at the end. */
var S = [], par = [], M = [], lines = [], starIds = [], starAns = [], starGroup = [];
var cam = { x: 0, y: 0, z: 1.25 }, anim = null, layers = [], seed = 11, px = 0, py = 0, slow = 0, t0 = 0, last = 0;
var neb = null, idleSkip = 0, shoot = null;
function shootStar() { if (!plain) shoot = { t: 0, x: W * (.12 + Math.random() * .5), y: H * (.06 + Math.random() * .14) }; }                                    // pre-drawn nebula and distant galaxies
var GROUPS = ["it", "ai", "comp", "addon"];
var ANCHOR = { it: [0, 0], ai: [720, -70], comp: [70, 560], addon: [780, 510] };
var GROUP_R = 230, STAR_Z = 2.6;
function groupLabel(gk) {
  if (gk === "it") return "IT foundations";
  if (gk === "ai") return "AI use";
  if (gk === "comp") return intake.org === "business" ? "Customer data" : "Funders and audits";
  return "Sensitive information";
}
function groupOf(id) { var m = E.q(id).module; return m === "nonprofit" || m === "business" ? "comp" : m; }
function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
var FLOWQ = "(max-width: 620px)";
function flow() { return !plain && !!(window.matchMedia && window.matchMedia(FLOWQ).matches); }
function ayf() { return flow() ? .5 : .34; }
var lastDims = "";
function size() { var nw = stage.clientWidth || 600, nh = (flow() ? c.offsetHeight : stage.clientHeight) || 600, key = nw + "x" + nh + (flow() ? "f" : ""); if (key === lastDims) return; lastDims = key; W = nw; H = nh; c.width = W * dpr; c.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0); buildNebula(); if (cur && cur.t === "done" && revealT0 && !plain) { var a = doneArgs(); fly(fitTo(a[0], a[1], a[2], a[3], .9), .01, 0, null, null); } else if (cur && cur.t === "contact" && !plain) contactFit(.5, null); }
function buildSky() { var n = [230, 170, 120], d = [.15, .4, .7], r = [.7, 1.1, 1.7]; for (var l = 0; l < 3; l++) { var a = []; for (var i = 0; i < n[l]; i++) a.push({ x: (rnd() - .5) * 5000, y: (rnd() - .5) * 3200, r: r[l] * (.6 + rnd() * .9), p: rnd() * 6.28 }); layers.push({ d: d[l], s: a }); } }
/** Draws the nebula glow and a few distant galaxies once, on an offscreen canvas 1.6 times the stage. */
function buildNebula() {
  var nw = Math.round(W * 1.6), nh = Math.round(H * 1.6);
  if (!nw || !nh) return;
  var oc = document.createElement("canvas"); oc.width = nw; oc.height = nh;
  var o = oc.getContext("2d"), s0 = 97;
  function r() { s0 = (s0 * 16807) % 2147483647; return s0 / 2147483647; }
  var cols = ["70,90,170", "120,70,150", "40,110,150", "150,110,60"];
  for (var i = 0; i < 9; i++) {
    var x = r() * nw, y = r() * nh, rad = (.18 + r() * .3) * Math.max(nw, nh), col = cols[i % cols.length];
    var gr = o.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, "rgba(" + col + "," + (.10 + r() * .06) + ")"); gr.addColorStop(.5, "rgba(" + col + ",.04)"); gr.addColorStop(1, "rgba(" + col + ",0)");
    o.fillStyle = gr; o.fillRect(0, 0, nw, nh);
  }
  for (var k = 0; k < 4; k++) {
    var gx = r() * nw, gy = r() * nh, gw = 26 + r() * 40;
    o.save(); o.translate(gx, gy); o.rotate(r() * 3.14); o.scale(1, .32 + r() * .2);
    var gg = o.createRadialGradient(0, 0, 0, 0, 0, gw);
    gg.addColorStop(0, "rgba(255,240,215,.55)"); gg.addColorStop(.25, "rgba(220,210,255,.18)"); gg.addColorStop(1, "rgba(200,200,255,0)");
    o.fillStyle = gg; o.beginPath(); o.arc(0, 0, gw, 0, 6.283); o.fill(); o.restore();
  }
  neb = oc;
}
function ease(k) { return k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; }
function fly(to, dur, dip, seg, cb) {
  if (plain) { cam.x = to.x; cam.y = to.y; cam.z = to.z; if (seg != null) lines[seg] = 1; anim = null; if (cb) cb(); return; }
  anim = { a: { x: cam.x, y: cam.y, z: cam.z }, b: to, t: 0, dur: dur, dip: dip, seg: seg, cb: cb };
}
function focusOn(i) { return { x: S[i][0], y: S[i][1], z: STAR_Z }; }
function good(code, id) { return code === "Y" || code === "P" || Array.isArray(code) || (id === "A1" && code === "N"); }
function goodAt(i) { return good(starAns[i], starIds[i]); }
/**
 * Geometry of a constellation: a zigzag spine with a one-star spur off every second spine star, starting at the second.
 * Every line is straight and every star is a sharp bend. The answer given at a star sets the size of the bend
 * to the next star (Yes 72, Partly 98, No 124, Not sure 58 degrees, or 85 for a multi-select), so changing an
 * answer with Back reshapes everything after it. Forks never depend on how an answer scores, only on position.
 * Order inside a group: spine, spine, spur, spine, spine, spur, spine, spine, spur, ... so a group of 4 or more always forks.
 */
var LENS = [96, 84, 100, 88, 94, 86], MAG_BY = { Y: 72, P: 98, N: 124 };
var START_H = { it: -20, ai: -16, comp: -24, addon: -30 }, MIN_D = 44;
var hd = [], role = [];
function turnMag(code) { return Array.isArray(code) ? 85 : (MAG_BY[code] || 58); }
function normDeg(d) { return ((d % 360) + 540) % 360 - 180; }
function segDist(q, a, b) {
  var dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(q[0] - (a[0] + t * dx), q[1] - (a[1] + t * dy));
}
function segCross(p1, p2, p3, p4) {
  function o(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
  return o(p1, p2, p3) * o(p1, p2, p4) < 0 && o(p3, p4, p1) * o(p3, p4, p2) < 0;
}
/** Tries headings around the wanted one until a star fits: clear of every star and line, and at least 38 degrees from the parent's other lines. */
function tryPlace(parent, heading, L, mags) {
  var P = S[parent];
  for (var m = 0; m < mags.length; m++) {
    var hh = heading + mags[m], q = [P[0] + L * Math.cos(hh * Math.PI / 180), P[1] + L * Math.sin(hh * Math.PI / 180)], ok = true;
    for (var j = 0; j < S.length && ok; j++) if (j !== parent && (Math.hypot(S[j][0] - q[0], S[j][1] - q[1]) < MIN_D || segDist(S[j], P, q) < MIN_D * .7)) ok = false;
    for (var e = 1; e < S.length && ok; e++) {
      var a = par[e]; if (a == null) continue;
      if (a === parent || e === parent) {
        var o = a === parent ? e : a, oa = Math.atan2(S[o][1] - P[1], S[o][0] - P[0]) * 180 / Math.PI;
        if (Math.abs(normDeg(oa - hh)) < 38) ok = false;
      } else if (segCross(P, q, S[a], S[e]) || segDist(q, S[a], S[e]) < MIN_D * .7) ok = false;
    }
    if (ok) return { pos: [Math.round(q[0]), Math.round(q[1])], hd: normDeg(hh) };
  }
  return null;
}
/** Last resort so a star is always placed: the direction that leaves the most room. */
function roomiest(parent, L) {
  var P = S[parent], best = null, bd = -1;
  for (var d = -180; d < 180; d += 15) {
    var q = [P[0] + L * Math.cos(d * Math.PI / 180), P[1] + L * Math.sin(d * Math.PI / 180)], md = 1e9;
    for (var j = 0; j < S.length; j++) if (j !== parent) md = Math.min(md, Math.hypot(S[j][0] - q[0], S[j][1] - q[1]));
    if (md > bd) { bd = md; best = { pos: [Math.round(q[0]), Math.round(q[1])], hd: d }; }
  }
  return best;
}
/** Where the next star of a group goes, which star it joins, its heading and whether it is on the spine or a spur. */
function placeStar(gk) {
  var a = ANCHOR[gk], mine = [];
  for (var j = 0; j < starIds.length; j++) if (starGroup[j] === gk) mine.push(j);
  if (!mine.length) return { pos: [a[0], a[1]], parent: null, hd: START_H[gk], role: "s" };
  var n = mine.length, mag = turnMag(starAns[mine[n - 1]]), sp = mine[0], spines = 0;
  mine.forEach(function (m) { if (role[m] === "s") { sp = m; spines++; } });
  var spur = n >= 2 && (n - 2) % 3 === 0, sign = spines % 2 ? 1 : -1, turn, L;
  if (spur) { turn = -sign * (60 + (mag - 58) / 3); L = 78; }
  else if (spines === 1) { turn = (mag - 80) / 2; L = LENS[0]; }
  else { turn = sign * mag; L = LENS[(spines - 1) % LENS.length]; }
  var base = hd[sp] + turn;
  var r = tryPlace(sp, base, L, [0, -12, 12, -24, 24, -36, 36, -48, 48]) ||
          tryPlace(sp, base, L * 1.2, [0, -15, 15, -30, 30, -45, 45, -60, 60, -75, 75, -90, 90]) ||
          roomiest(sp, L);
  return { pos: r.pos, parent: sp, hd: r.hd, role: spur ? "u" : "s" };
}
/** Shows the star for question id, adding it if needed, and flies to it. */
function showStar(id, cb) {
  var i = starIds.indexOf(id);
  if (i < 0) {
    var gk = groupOf(id), spot = placeStar(gk);
    i = starIds.length;
    S.push(spot.pos); par.push(spot.parent); hd.push(spot.hd); role.push(spot.role); M.push(.5 + rnd() * .5);
    starIds.push(id); starGroup.push(gk);
    var newGroup = spot.parent === null;
    if (i === 0) { fly(focusOn(0), 2.2, .5, null, cb); return; }
    fly(focusOn(i), newGroup ? 2.2 : 0.9, newGroup ? .8 : .15, i - 1, cb);
    return;
  }
  fly(focusOn(i), .8, .1, null, cb);
}
/** Removes stars from index keep on (used by Back). */
function trimStars(keep) {
  starIds.length = keep; starAns.length = keep; starGroup.length = keep; S.length = keep; par.length = keep; hd.length = keep; role.length = keep; M.length = keep;
  lines.length = Math.max(0, keep - 1);
}
function bbox() {
  var b = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 };
  S.forEach(function (p) { b.x0 = Math.min(b.x0, p[0]); b.x1 = Math.max(b.x1, p[0]); b.y0 = Math.min(b.y0, p[1]); b.y1 = Math.max(b.y1, p[1]); });
  return b;
}
/** Camera target that puts the whole map at centerFrac of the height and centerX of the width, zmul times the fitted zoom. */
function fitTo(centerFrac, heightFrac, widthFrac, centerX, zmul) {
  var b = bbox(), hw = (b.x1 - b.x0) / 2 + 110, hh = (b.y1 - b.y0) / 2 + 80;
  var z = Math.min(W * (widthFrac || .46) / hw, H * heightFrac / 2 / hh, 2.2) * (zmul || 1);
  return { x: (b.x0 + b.x1) / 2 + (W / 2 - W * (centerX || .5)) / z, y: (b.y0 + b.y1) / 2 + (H * ayf() - H * centerFrac) / z, z: z };
}
function fitView(centerFrac, heightFrac, dur, cb, widthFrac, centerX) {
  if (!S.length) { if (cb) cb(); return; }
  fly(fitTo(centerFrac, heightFrac, widthFrac, centerX, 1), dur, 0, null, cb);
}
/** On wide landscape screens the finished map sits on the left and the results card on the right. Phones and tablets in portrait keep the stack. */
var SIDE_Q = "(min-width: 900px) and (min-aspect-ratio: 6/5)";
function sideLayout() { return !!(window.matchMedia && window.matchMedia(SIDE_Q).matches); }
function doneArgs() { return sideLayout() ? [.5, .64, .27, .3] : flow() ? [.5, .84, .9, .5] : [.28, .42, .44, .5]; }
function contactFit(dur, cb) {
  if (flow()) { fitView(.5, .66, dur, cb); return; }
  if (stage.classList.contains("j-long")) { fitView(56 / H, 84 / H, dur, cb); return; }
  fitView(.15, .26, dur, cb);
}
function doneFit(dur, cb) { var a = doneArgs(); fitView(a[0], a[1], dur, cb, a[2], a[3]); }
function glow(x, y, r, col, a) { var gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, col.replace("A", a)); gr.addColorStop(1, col.replace("A", 0)); g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill(); }
/** The color a star shows. Neutral until the reveal reaches it. */
function starStyle(n, now) {
  var code = starAns[n];
  if (code === undefined) return "open";
  if (!revealT0 || now - revealT0 - n * .09 < 0) return "neutral";
  if (good(code, starIds[n])) return code === "P" ? "ring" : "gold";
  return "amber";
}
function frame(ts) {
  requestAnimationFrame(frame);
  if (plain || document.hidden || !inView || stage.hasAttribute("inert")) { last = ts; if (anim && (document.hidden || !inView)) { var pa = anim; anim = null; cam.x = pa.b.x; cam.y = pa.b.y; cam.z = pa.b.z; if (pa.seg != null) lines[pa.seg] = 1; if (pa.cb) pa.cb(); } return; }
  if (!anim && !shoot && !(revealT0 && ts / 1000 - revealT0 < 4)) { idleSkip ^= 1; if (idleSkip) return; }
  var raw = (ts - last) / 1000 || 0;
  if (anim) { if (raw > .06) { slow++; if (slow > 25) { setPlain(true, true); return; } } else if (slow > 0) slow -= .25; }
  var dt = Math.min(.05, raw); last = ts; var t = (ts - t0) / 1000, now = ts / 1000;
  if (anim) {
    anim.t += dt / anim.dur; var k = Math.min(1, anim.t), e = ease(k);
    cam.x = anim.a.x + (anim.b.x - anim.a.x) * e; cam.y = anim.a.y + (anim.b.y - anim.a.y) * e;
    cam.z = anim.a.z + (anim.b.z - anim.a.z) * e - anim.dip * Math.sin(Math.PI * k) * Math.min(1, anim.a.z);
    if (anim.seg != null) lines[anim.seg] = e;
    if (k >= 1) { if (anim.seg != null) lines[anim.seg] = 1; var cb = anim.cb; anim = null; if (cb) cb(); }
  }
  var ay = H * ayf(), ax = W / 2;
  var gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, "#050a17"); gr.addColorStop(1, "#0f1c38"); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  if (neb) { var nx = -W * .3 - ((cam.x * .04) % (W * .3)), ny = -H * .3 - ((cam.y * .04) % (H * .3)); g.drawImage(neb, nx, ny, W * 1.6, H * 1.6); }
  var warp = anim && anim.warp ? Math.sin(Math.PI * Math.min(1, anim.t)) : 0;
  for (var l = 0; l < 3; l++) {
    var Ly = layers[l], sc = Math.max(.25, 1 + (cam.z - 1) * Ly.d); g.fillStyle = "#fff";
    if (warp > 0) { g.strokeStyle = "#fff"; g.lineWidth = 1 + l * .4; }
    for (var i = 0; i < Ly.s.length; i++) {
      var s = Ly.s[i], x = ax + (s.x - (cam.x + px) * Ly.d) * sc, y = ay + (s.y - (cam.y + py) * Ly.d) * sc;
      if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue;
      g.globalAlpha = (.35 + l * .25) * (.7 + .3 * Math.sin(t * 1.3 + s.p));
      if (warp > 0) { var f = warp * .12 * (l + 1); g.beginPath(); g.moveTo(x, y); g.lineTo(x + (x - ax) * f, y + (y - ay) * f); g.stroke(); }
      g.beginPath(); g.arc(x, y, s.r * (.8 + .2 * sc), 0, 6.283); g.fill();
    }
  }
  g.globalAlpha = 1; var z = cam.z;
  if (shoot) { shoot.t += dt / .7; if (shoot.t >= 1) shoot = null; else { var sk = shoot.t, sx = shoot.x + sk * W * .22, sy = shoot.y + sk * H * .12, tl = 70 * Math.sin(Math.PI * sk), sg = g.createLinearGradient(sx - tl, sy - tl * .55, sx, sy); sg.addColorStop(0, "rgba(255,255,255,0)"); sg.addColorStop(1, "rgba(255,255,255,.9)"); g.strokeStyle = sg; g.lineWidth = 1.6; g.beginPath(); g.moveTo(sx - tl, sy - tl * .55); g.lineTo(sx, sy); g.stroke(); g.lineWidth = 1; } }
  function P(i) { return [ax + (S[i][0] - cam.x) * z, ay + (S[i][1] - cam.y) * z]; }
  // lines inside each constellation
  g.lineWidth = 1.4;
  for (var j = 1; j < S.length; j++) {
    var p = lines[j - 1] || 0; if (p <= 0 || par[j] == null) continue;
    var a = P(par[j]), b = P(j);
    g.strokeStyle = revealT0 ? "rgba(226,188,104,.8)" : "rgba(225,232,245,.55)";
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p); g.stroke();
  }
  g.lineWidth = 1;
  // stars
  var curStar = cur.t === "q" ? starIds.indexOf(cur.id) : -1;
  for (var n = 0; n < S.length; n++) {
    var q = P(n), r = Math.max(2.2, Math.min(8, 2.2 * z)) * (.75 + .5 * (M[n] || .8)), vis = n === 0 ? 1 : (lines[n - 1] || 0);
    if (vis <= 0) continue; g.globalAlpha = vis;
    var st = starStyle(n, now);
    if (revealT0) { var rk = now - revealT0 - n * .09; if (rk > 0 && rk < 1) r *= 1 + (st === "amber" ? .5 : 1.4) * Math.sin(Math.PI * rk); }
    if (st === "open") { g.fillStyle = "#fff"; g.beginPath(); g.arc(q[0], q[1], r, 0, 6.283); g.fill(); if (n === curStar) glow(q[0], q[1], r * (7 + Math.sin(t * 3) * 1.2), "rgba(226,188,104,A)", .55); }
    else if (st === "neutral") { glow(q[0], q[1], r * 4.5, "rgba(235,238,250,A)", .35); g.fillStyle = "#f4f1e6"; g.beginPath(); g.arc(q[0], q[1], r, 0, 6.283); g.fill(); }
    else if (st === "gold") { glow(q[0], q[1], r * 6 * (.9 + .1 * Math.sin(t * 1.6 + n)), "rgba(226,188,104,A)", .6); g.fillStyle = "#f1cd7c"; g.beginPath(); g.arc(q[0], q[1], r * 1.15, 0, 6.283); g.fill(); }
    else if (st === "ring") { glow(q[0], q[1], r * 4.5, "rgba(226,188,104,A)", .45); g.strokeStyle = "#f1cd7c"; g.lineWidth = 1.6; g.beginPath(); g.arc(q[0], q[1], r * 1.6, 0, 6.283); g.stroke(); g.fillStyle = "#f1cd7c"; g.beginPath(); g.arc(q[0], q[1], r * .8, 0, 6.283); g.fill(); g.lineWidth = 1; }
    else { glow(q[0], q[1], r * 4, "rgba(224,140,58,A)", .28); g.strokeStyle = "#f0a24a"; g.lineWidth = 1.8; g.beginPath(); g.arc(q[0], q[1], r * 1.7, 0, 6.283); g.stroke(); g.lineWidth = 1; }
    g.globalAlpha = 1;
  }
  // labels at the reveal
  if (revealT0) {
    labelA = Math.min(1, labelA + dt / 2.2);
    g.textAlign = "center"; g.fillStyle = "#EAEEF5"; g.globalAlpha = labelA;
    var fs = Math.round(Math.max(12, Math.min(16, W / 50)));
    g.font = "600 " + fs + "px Inter, sans-serif";
    GROUPS.forEach(function (gk) {
      var idx = []; for (var m = 0; m < S.length; m++) if (starGroup[m] === gk) idx.push(m);
      if (!idx.length) return;
      var x0 = 1e9, x1 = -1e9, y1 = -1e9; idx.forEach(function (m) { x0 = Math.min(x0, S[m][0]); x1 = Math.max(x1, S[m][0]); y1 = Math.max(y1, S[m][1]); });
      g.fillText(groupLabel(gk), ax + ((x0 + x1) / 2 - cam.x) * z, ay + (y1 - cam.y) * z + fs + 14);
    });
    if (form.org && !flow()) {
      var bb = bbox();
      g.fillStyle = "#E2BC68"; g.font = "600 " + (fs + 3) + "px Fraunces, Georgia, serif";
      g.fillText("Charted for " + form.org, ax + ((bb.x0 + bb.x1) / 2 - cam.x) * z, ay + (bb.y1 - cam.y) * z + fs * 2 + 34);
    }
    g.globalAlpha = 1;
  }
}

/** Switches between the animated sky and the plain question-by-question view. */
function setPlain(on, auto) {
  plain = on;
  stage.classList.toggle("j-plain", on);
  var pending = anim && anim.cb;
  if (anim) { cam.x = anim.b.x; cam.y = anim.b.y; cam.z = anim.b.z; if (anim.seg != null) lines[anim.seg] = 1; anim = null; }
  if (on) { lines = lines.map(function () { return 1; }); }
  else {
    size();
    if (cur.t === "q") { var i = starIds.indexOf(cur.id); if (i >= 0) { cam.x = S[i][0]; cam.y = S[i][1]; cam.z = 3.1; } }
    else if (cur.t === "contact") contactFit(.01, null);
    else if (cur.t === "done") doneFit(.01, null);
  }
  if (pending) pending(); else render(true);
  if (auto) { plainWhy = "auto"; noteLeft = 1; announce("Switched to the plain view to keep things quick on this device."); }
}

/* ---------------------------------------------------------------- rendering */
function topBar() {
  var h = '<div class="j-top"><span class="j-qn">';
  if (cur.t === "i" || cur.t === "q") h += "Question " + stepNumber() + " of about " + estimateTotal();
  else if (cur.t === "contact") h += "Last step";
  else h += "Free assessment";
  h += "</span><span class=\"j-tools\">";
  if (history.length && (cur.t === "i" || cur.t === "q" || cur.t === "contact")) h += '<button type="button" class="j-link" id="j-back">Back</button>';
  if (cur.t !== "sending") h += '<button type="button" class="j-link" id="j-motion">' + (plain ? "Show the stars" : "Skip the animation") + "</button>";
  h += "</span></div>";
  if (plain && noteLeft > 0 && plainWhy) { noteLeft--; h += '<p class="j-note">' + (plainWhy === "rm" ? "The star map is off because this device is set to reduce motion. Choose Show the stars to turn it on." : "The star map was switched off to keep things quick on this device. Choose Show the stars to turn it back on.") + "</p>"; }
  return h;
}
function bindTop() {
  var b = $("j-back"); if (b) b.onclick = goBack;
  var m = $("j-motion"); if (m) m.onclick = function () { noteLeft = 0; if (plain && reduceMotion) stage.classList.add("j-optin"); setPlain(!plain, false); };
}
function setCard(html, cls) {
  card.className = "j-card" + (cls ? " " + cls : "");
  card.innerHTML = html;
  bindTop();
  stage.classList.remove("j-long");
  if (!plain && !flow() && cur.t !== "done" && (cur.t === "contact" || card.scrollHeight > card.clientHeight + 1)) stage.classList.add("j-long");
  if (window.matchMedia && window.matchMedia(FLOWQ).matches) { var r = stage.getBoundingClientRect(); if (r.top < 0 && !stage.hasAttribute("inert")) window.scrollTo({ top: window.pageYOffset + r.top - 56, behavior: reduceMotion || r.bottom <= 0 ? "auto" : "smooth" }); }
}
function focusHeading() { var h = card.querySelector("[data-focus]"); if (h) { try { h.focus({ preventScroll: true }); } catch (e) { h.focus(); } } }

function render(keepFocus) {
  var st = cur.t;
  if (st === "intro") return renderIntro();
  if (st === "i") return renderIntake(keepFocus);
  if (st === "q") return renderQuestion(keepFocus);
  if (st === "contact") return renderContact(keepFocus);
  if (st === "sending") return renderSending();
  if (st === "done") return renderDoneCard();
  if (st === "error") return renderError();
}

function renderIntro() {
  setCard(topBar() + '<h2 class="j-qt" tabindex="-1" data-focus>Where does your organization stand on technology and AI?</h2>' +
    '<p class="j-sub">About 25 short questions on your accounts, data and AI use. About 8 minutes. After five quick questions about your organization, each answer lights a star. Your report is emailed to you at the end.</p>' +
    '<div class="j-row"><button type="button" class="j-solid" id="j-go">Begin</button></div>' +
    '<p class="j-fine">Your answers stay in this browser tab until you send them at the end. If you leave early, nothing is saved.</p>');
  $("j-go").onclick = begin;
}

function begin() {
  count("start");
  cur = { t: "i", i: 0 };
  if (plain) { render(); focusHeading(); return; }
  hideCard();
  fly({ x: 0, y: 0, z: 2.0 }, 1.1, 0, null, function () { render(); });
  if (anim) anim.warp = true;
}

var INTAKE_FIELD = { 0: "org", 1: "size", 2: "data", 3: "it", 4: "priority" };
function renderIntake(keepFocus) {
  var i = cur.i, q = E.CONTENT.intake[i], key = INTAKE_FIELD[i], keys = E.INTAKE_KEYS[key];
  count("reach", INTAKE_IDS[i]);
  var h = topBar() + '<h2 class="j-qt" tabindex="-1" data-focus>' + esc(q.question) + "</h2>";
  if (q.multi) {
    h += '<div class="j-opts" role="group" aria-label="' + esc(q.question) + '">';
    keys.forEach(function (k, n) { var on = multiPick.indexOf(k) >= 0; h += '<button type="button" class="j-opt" data-k="' + k + '" aria-pressed="' + on + '">' + esc(q.choices[n]) + "</button>"; });
    h += '</div><div class="j-row"><button type="button" class="j-solid" id="j-next"' + (multiPick.length ? "" : " disabled") + ">Continue</button></div>";
  } else {
    h += '<div class="j-opts">';
    keys.forEach(function (k, n) { h += '<button type="button" class="j-opt" data-k="' + k + '"' + (prevPick === k ? ' aria-current="true"' : "") + ">" + esc(q.choices[n]) + "</button>"; });
    h += "</div>";
  }
  setCard(h, "tall");
  if (q.multi) {
    each(card.querySelectorAll(".j-opt"), function (b) {
      b.onclick = function () {
        var k = b.getAttribute("data-k");
        if (k === "none") multiPick = multiPick.indexOf("none") >= 0 ? [] : ["none"];
        else { multiPick = multiPick.filter(function (x) { return x !== "none"; }); var at = multiPick.indexOf(k); if (at >= 0) multiPick.splice(at, 1); else multiPick.push(k); }
        each(card.querySelectorAll(".j-opt"), function (o) { o.setAttribute("aria-pressed", multiPick.indexOf(o.getAttribute("data-k")) >= 0 ? "true" : "false"); });
        $("j-next").disabled = !multiPick.length;
      };
    });
    $("j-next").onclick = function () { intake.data = keys.filter(function (k) { return multiPick.indexOf(k) >= 0; }); advance(); };
  } else {
    each(card.querySelectorAll(".j-opt"), function (b) { b.onclick = function () { intake[key] = b.getAttribute("data-k"); advance(); }; });
  }
  if (!keepFocus) { focusHeading(); announce("Question " + stepNumber() + " of about " + estimateTotal() + "."); }
}

var CODES = [["Y", "Yes"], ["P", "Partly"], ["N", "No"], ["S", "Not sure"]];
function renderQuestion(keepFocus) {
  var id = cur.id, q = E.q(id);
  count("reach", id);
  var h = topBar() + (caption ? '<p class="j-mile">' + esc(caption.line) + (caption.fact ? ' <span>' + esc(caption.fact) + "</span>" : "") + "</p>" : "") + '<h2 class="j-qt" tabindex="-1" data-focus>' + esc(q.question) + "</h2>";
  if (id === "A1b") {
    h += '<div class="j-opts j-two" role="group" aria-label="' + esc(q.question) + '">';
    q.choices.forEach(function (ch) { h += '<button type="button" class="j-opt" data-k="' + esc(ch) + '" aria-pressed="' + (multiPick.indexOf(ch) >= 0) + '">' + esc(ch) + "</button>"; });
    h += '</div><div class="j-row"><button type="button" class="j-solid" id="j-next"' + (multiPick.length ? "" : " disabled") + ">Continue</button></div>";
  } else {
    var codes = id === "A1" ? [["Y", "Yes"], ["N", "No"], ["S", "Not sure"]] : CODES;
    h += '<div class="j-row j-ans" role="group" aria-label="Your answer">';
    codes.forEach(function (cd) { h += '<button type="button" data-v="' + cd[0] + '"' + (prevPick === cd[0] ? ' aria-current="true"' : "") + ">" + cd[1] + "</button>"; });
    h += "</div>";
  }
  setCard(h, id === "A1b" ? "tall" : "");
  if (id === "A1b") {
    each(card.querySelectorAll(".j-opt"), function (b) {
      b.onclick = function () {
        var k = b.getAttribute("data-k"), at = multiPick.indexOf(k);
        if (at >= 0) multiPick.splice(at, 1); else multiPick.push(k);
        b.setAttribute("aria-pressed", at < 0 ? "true" : "false");
        $("j-next").disabled = !multiPick.length;
      };
    });
    $("j-next").onclick = function () { answerQ(q.choices.filter(function (ch) { return multiPick.indexOf(ch) >= 0; })); };
  } else {
    each(card.querySelectorAll(".j-ans button"), function (b) { b.onclick = function () { answerQ(b.getAttribute("data-v")); }; });
  }
  if (!keepFocus) { focusHeading(); announce((caption ? caption.line + " " : "") + "Question " + stepNumber() + " of about " + estimateTotal() + "."); }
}

function hideCard() { card.className = "j-card off"; }

/** Moves to whatever comes after the current step. */
function advance() {
  if (cur.t === "i") { clearCaption(); shootStar(); }
  history.push(cur.t === "i" ? { t: "i", i: cur.i } : { t: "q", id: cur.id });
  prevPick = null; multiPick = [];
  if (cur.t === "i" && cur.i < 4) {
    cur = { t: "i", i: cur.i + 1 };
    if (cur.i === 2) multiPick = intake.data.slice();
    render(); return;
  }
  var p = plan();
  caption = milestone(history[history.length - 1], p.next);
  showCaption();
  if (p.next) { goQuestion(p.next); return; }
  goContact();
}
function moduleOf(id) { return E.q(id).module; }
/** The milestone line for moving from the step just finished to the next question (or the contact step). */
function milestone(prev, nextId) {
  var biz = intake.org === "business";
  if (prev.t === "i") return nextId ? { line: WORDS.launch } : null;
  var pm = moduleOf(prev.id), nm = nextId ? moduleOf(nextId) : "contact";
  if (nm === "contact") return { line: WORDS.complete };
  if (pm === "it" && nextId === "A1") return { line: WORDS.itDone, fact: WORDS.itFact };
  if (pm === "ai" && (nm === "nonprofit" || nm === "business")) {
    if (answers.A1 === "N") return { line: biz ? WORDS.noAiBusiness : WORDS.noAiNonprofit };
    return biz ? { line: WORDS.aiDoneBusiness, fact: WORDS.aiFactBusiness } : { line: WORDS.aiDoneNonprofit, fact: WORDS.aiFactNonprofit };
  }
  if ((pm === "nonprofit" || pm === "business") && nm === "addon") return { line: WORDS.addons };
  return null;
}
function showCaption() {
  if (plain || !caption) { cap.className = "j-cap"; return; }
  cap.innerHTML = '<span class="j-cap-line">' + esc(caption.line) + "</span>" + (caption.fact ? '<span class="j-cap-fact">' + esc(caption.fact) + "</span>" : "");
  cap.className = "j-cap on";
}
function clearCaption() { caption = null; cap.className = "j-cap"; }
function goQuestion(id) {
  cur = { t: "q", id: id };
  if (id === "A1b" && Array.isArray(answers.A1b)) multiPick = answers.A1b.slice();
  if (plain) { showStar(id, null); render(); return; }
  hideCard();
  showStar(id, function () { render(); });
}
function answerQ(v) {
  clearCaption();
  answers[cur.id] = v;
  var i = starIds.indexOf(cur.id); if (i >= 0) starAns[i] = v;
  advance();
}
function goContact() {
  cur = { t: "contact" };
  flushCounts(false);
  if (plain) { render(); return; }
  hideCard();
  contactFit(3.0, function () { render(); });
}

function goBack() {
  if (!history.length) return;
  clearCaption();
  if (cur.t === "q") { var i = starIds.indexOf(cur.id); if (i >= 0) trimStars(i); }
  var prev = history.pop();
  multiPick = [];
  if (prev.t === "i") {
    var key = INTAKE_FIELD[prev.i];
    prevPick = key === "data" ? null : intake[key];
    if (key === "data") multiPick = intake.data.slice();
    if (key === "data") intake.data = []; else intake[key] = null;
    cur = { t: "i", i: prev.i };
    if (!plain && S.length === 0) fly({ x: 0, y: 0, z: 1.25 }, 1.2, 0, null, null);
    render(); return;
  }
  var v = answers[prev.id];
  delete answers[prev.id];
  var si = starIds.indexOf(prev.id); if (si >= 0) starAns.length = si;
  prevPick = Array.isArray(v) ? null : v;
  if (Array.isArray(v)) multiPick = v.slice();
  cur = { t: "q", id: prev.id };
  if (plain) { render(); return; }
  hideCard();
  showStar(prev.id, function () { render(); });
}

/* ---------------------------------------------------------------- contact, consent and the bot check */
function field(id, label, type, val, auto) {
  var err = formErr[id];
  return '<div class="j-field"><label for="j-' + id + '">' + label + '</label><input id="j-' + id + '" type="' + type + '" value="' + esc(val) + '" autocomplete="' + auto + '"' + (type === "email" ? ' inputmode="email" autocapitalize="off" spellcheck="false"' : "") +
    (err ? ' aria-invalid="true" aria-describedby="j-' + id + '-err"' : "") + ' required>' + (err ? '<div class="j-err" id="j-' + id + '-err">' + esc(err) + "</div>" : "") + "</div>";
}
function renderContact(keepFocus) {
  var h = topBar() + (caption ? '<p class="j-mile">' + esc(caption.line) + "</p>" : "") + '<h2 class="j-qt" tabindex="-1" data-focus>Where should I send your report?</h2>' +
    '<form id="j-form" novalidate>' +
    '<div class="j-two-col">' + field("name", "Your name", "text", form.name, "name") +
    field("email", "Email", "email", form.email, "email") + "</div>" +
    field("org", "Organization name", "text", form.org, "organization") +
    '<div class="hp" aria-hidden="true"><label for="j-website">Website</label><input id="j-website" type="text" tabindex="-1" autocomplete="off"></div>' +
    '<label class="chk j-consent"><input type="checkbox" id="j-consent"' + (form.consent ? " checked" : "") + (formErr.consent ? ' aria-invalid="true" aria-describedby="j-consent-err"' : "") + "><span>" + esc(CFG.CONSENT) +
    ' See the <a href="/privacy/" target="_blank" rel="noopener">privacy page<span class="sr-only"> (opens in a new tab)</span></a>.</span></label>' +
    (formErr.consent ? '<div class="j-err" id="j-consent-err">' + esc(formErr.consent) + "</div>" : "") +
    '<div id="j-ts" class="j-ts"></div>' +
    (formMsg ? '<div class="j-err j-formmsg" role="alert">' + formMsg + "</div>" : "") +
    '<div class="j-row"><button type="submit" class="j-solid" id="j-send">Send my report</button></div>' +
    '<p class="j-fine">Your report appears on this page and arrives by email with a PDF copy.</p></form>';
  setCard(h, "tall j-contact");
  cap.className = "j-cap";
  function clearErr(k, el) { if (!formErr[k]) return; delete formErr[k]; el.removeAttribute("aria-invalid"); el.removeAttribute("aria-describedby"); var m = $("j-" + k + "-err"); if (m) m.parentNode.removeChild(m); }
  ["name", "email", "org"].forEach(function (k) { $("j-" + k).oninput = function () { form[k] = this.value; clearErr(k, this); }; });
  $("j-consent").onchange = function () { form.consent = this.checked; if (this.checked) clearErr("consent", this); };
  $("j-form").onsubmit = function (ev) { ev.preventDefault(); submit(); };
  mountTurnstile();
  if (!keepFocus) { focusHeading(); announce("Last step: your contact details."); }
}
function loadTurnstile(cb) {
  if (window.turnstile) { cb(); return; }
  if (tsState === "loading") { setTimeout(function () { loadTurnstile(cb); }, 200); return; }
  tsState = "loading";
  var s = document.createElement("script"); s.src = CFG.TURNSTILE_JS; s.async = true;
  s.onload = function () { tsState = "ready"; cb(); };
  s.onerror = function () { tsState = "failed"; };
  document.head.appendChild(s);
}
function tokenFresh() { return !!tsToken && Date.now() - tsAt < 270000; }
function mountTurnstile() {
  if (tokenFresh()) { var done = $("j-ts"); if (done) done.innerHTML = '<p class="j-fine">Security check complete.</p>'; return; }
  loadTurnstile(function () {
    var box = $("j-ts"); if (!box || !window.turnstile) return;
    if (tsWidget !== null) { try { window.turnstile.remove(tsWidget); } catch (e) {} tsWidget = null; }
    tsToken = "";
    tsWidget = window.turnstile.render(box, {
      sitekey: CFG.SITEKEY, theme: "dark", size: "flexible", action: "assessment",
      callback: function (t) { tsToken = t; tsAt = Date.now(); },
      "expired-callback": function () { tsToken = ""; },
      "error-callback": function () { tsToken = ""; }
    });
  });
}
function validEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e); }
function submit() {
  form.name = $("j-name").value.trim(); form.email = $("j-email").value.trim(); form.org = $("j-org").value.trim(); form.consent = $("j-consent").checked;
  formErr = {}; formMsg = "";
  if (!form.name) formErr.name = "Please enter your name.";
  if (!validEmail(form.email)) formErr.email = "Please enter a valid email address.";
  if (!form.org) formErr.org = "Please enter your organization name.";
  if (!form.consent) formErr.consent = "Please tick the box to receive your report.";
  if (Object.keys(formErr).length) {
    renderContact(true);
    var first = card.querySelector("[aria-invalid=true]"); if (first) first.focus();
    announce("Please fix the marked fields.");
    return;
  }
  if (!tokenFresh() && tsState !== "failed") {
    if (tsToken) { tsToken = ""; }
    formMsg = "Please wait for the security check above the button to finish, then send again.";
    renderContact(true); announce(formMsg); return;
  }
  var body = {
    action: "submit", botToken: tsToken,
    payload: { intake: intake, answers: answers, contact: { name: form.name, email: form.email, organization: form.org }, consent: true, source: source, inPerson: inPerson, hp: ($("j-website") || {}).value || "" }
  };
  cur = { t: "sending" };
  render();
  post(body).then(onResult, function () { showError("network"); });
}
function post(body) {
  var ctl = window.AbortController ? new AbortController() : null;
  var timer = setTimeout(function () { if (ctl) ctl.abort(); }, CFG.SUBMIT_TIMEOUT_MS);
  return fetch(CFG.API, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined })
    .then(function (r) { clearTimeout(timer); return r.json(); }, function (e) { clearTimeout(timer); throw e; });
}
function onResult(r) {
  if (!r || typeof r !== "object") { showError("network"); return; }
  if (r.ok) { result = r; resendToken = r.resendToken || ""; showDone(); return; }
  tsToken = "";
  if (r.error === "contact" || r.error === "consent" || r.error === "botcheck" || r.error === "limit") {
    formErr = {}; formMsg = esc(r.message || "Please check the form and try again.");
    if (r.error === "limit") formMsg += ' Or <a href="' + CFG.BOOK + '">book a free call</a>.';
    cur = { t: "contact" }; renderContact(true);
    var m = card.querySelector(".j-formmsg"); if (m) m.setAttribute("tabindex", "-1"), m.focus();
    return;
  }
  showError(r.error || "server", r.message);
}

/* ---------------------------------------------------------------- sending, errors and results */
var sendTimer = null;
function renderSending() {
  clearCaption();
  var steps = ["Scoring your answers", "Writing your report", "Building your PDF copy", "Sending your email"], k = 0;
  var list = steps.map(function (t, n) { return '<li class="' + (n ? "" : "now") + '">' + t + "</li>"; }).join("");
  setCard('<div class="j-top"><span class="j-qn">Preparing your report</span></div>' + waitArt() + '<h2 class="j-qt" tabindex="-1" data-focus>Putting your report together</h2><p class="j-sub">This usually takes 10 to 30 seconds. Please keep this page open.</p><ol class="j-steps" id="j-steps" aria-label="Progress">' + list + "</ol>");
  focusHeading(); announce("Preparing your report. This usually takes 10 to 30 seconds.");
  clearInterval(sendTimer);
  sendTimer = setInterval(function () { if (cur.t !== "sending") { clearInterval(sendTimer); return; } k = Math.min(k + 1, steps.length - 1); var li = card.querySelectorAll("#j-steps li"); for (var n = 0; n < li.length; n++) li[n].className = n < k ? "done" : n === k ? "now" : ""; }, 5000);
}
/** A small constellation that draws itself on a loop while the report is prepared. Decorative only. */
function waitArt() {
  var P = [[18, 62], [56, 30], [94, 58], [132, 22], [170, 52], [208, 28], [226, 76]], h = '<div class="j-wait" aria-hidden="true"><svg viewBox="0 0 244 96" focusable="false">';
  for (var i = 0; i < P.length - 1; i++) h += '<line pathLength="1" x1="' + P[i][0] + '" y1="' + P[i][1] + '" x2="' + P[i + 1][0] + '" y2="' + P[i + 1][1] + '" style="animation-delay:' + (i * .45).toFixed(2) + 's"/>';
  for (var j = 0; j < P.length; j++) h += '<circle cx="' + P[j][0] + '" cy="' + P[j][1] + '" r="4" style="animation-delay:' + (j ? (j - 1) * .45 + .6 : 0).toFixed(2) + 's"/>';
  return h + "</svg></div>";
}
var errInfo = { kind: "", msg: "" };
function showError(kind, msg) { clearInterval(sendTimer); tsToken = ""; errInfo = { kind: kind, msg: msg || "" }; cur = { t: "error" }; render(); }
function renderError() {
  setCard('<div class="j-top"><span class="j-qn">Something went wrong</span></div><h2 class="j-qt" tabindex="-1" data-focus>Your report could not be prepared right now.</h2>' +
    '<p class="j-sub">' + esc(errInfo.msg || "The connection dropped or the service is busy.") + " Your answers are still here, so you can try again. If it keeps failing, call " + CFG.PHONE + ' or email <a href="mailto:' + CFG.EMAIL + '">' + CFG.EMAIL + "</a>.</p>" +
    '<div class="j-row"><button type="button" class="j-solid" id="j-retry">Try again</button><a href="tel:+18702152008">Call ' + CFG.PHONE + "</a></div>", "tall");
  $("j-retry").onclick = function () { cur = { t: "contact" }; formMsg = ""; render(); };
  focusHeading(); announce("Your report could not be prepared. You can try again.");
}
function showDone() {
  clearInterval(sendTimer);
  cur = { t: "done" };
  renderResults();
  if (plain) { renderDoneCard(); return; }
  stage.classList.add("j-done");
  hideCard();
  doneFit(2.4, function () {
    revealT0 = performance.now() / 1000; labelA = 0;
    renderDoneCard();
    var a = doneArgs();
    fly(fitTo(a[0], a[1], a[2], a[3], .9), 5, 0, null, null);
  });
}
function lit() { var n = 0; for (var i = 0; i < starAns.length; i++) if (goodAt(i)) n++; return n; }
/** The key and the per-constellation tally shown with the finished map. Shapes differ as well as colors. */
function mapKey() {
  var rows = "", tot = 0, ok = 0;
  GROUPS.forEach(function (gk) {
    var t = 0, o = 0; for (var m = 0; m < starIds.length; m++) if (starGroup[m] === gk) { t++; if (goodAt(m)) o++; }
    if (!t) return; tot += t; ok += o;
    rows += "<li><span>" + esc(groupLabel(gk)) + "</span><b>" + o + " of " + t + "</b></li>";
  });
  return '<ul class="j-key" aria-label="How to read the map"><li><i class="k-gold"></i>In place</li><li><i class="k-ring"></i>Partly in place</li><li><i class="k-amber"></i>Not yet in place</li></ul>' +
    '<ul class="j-tally" aria-label="Stars lit in each constellation">' + rows + '<li class="j-all"><span>Stars lit so far</span><b>' + ok + " of " + tot + "</b></li></ul>";
}
function renderDoneCard() {
  var rep = result.report;
  var html = '<div class="j-top"><span class="j-qn">Charted for ' + esc(form.org) + '</span></div><h2 class="j-qt" tabindex="-1" data-focus>Your level: ' + esc(rep.level) + "</h2>" +
    '<p class="j-sub">' + esc(rep.levelLine) + "</p>" + (WORDS.careShort[rep.level] ? '<p class="j-care">' + WORDS.careShort[rep.level] + "</p>" : "") + mapKey() +
    '<div class="j-row j-fin"><a class="j-solid" href="#results-section" id="j-read">Read your results</a><a href="' + esc(rep.bookingUrl || CFG.BOOK) + '">Book a free 20-minute call</a></div>';
  setCard(html);
  c.setAttribute("aria-hidden", "false"); c.setAttribute("role", "img");
  c.setAttribute("aria-label", "Your constellation map, " + starIds.length + " stars. " + GROUPS.filter(function (gk) { return starGroup.indexOf(gk) >= 0; }).map(function (gk) {
    var tot = 0, ok = 0; for (var m = 0; m < starIds.length; m++) if (starGroup[m] === gk) { tot++; if (goodAt(m)) ok++; }
    return groupLabel(gk) + ": " + ok + " of " + tot + " lit";
  }).join(". ") + ". Your level is " + rep.level + ".");
  $("j-read").onclick = function (e) { e.preventDefault(); var h = $("results-heading"); var sec = $("results-section"); if (sec) sec.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" }); if (h) setTimeout(function () { h.focus({ preventScroll: true }); }, reduceMotion ? 0 : 500); };
  focusHeading();
  announce("Your results are ready. Your level is " + rep.level + ".");
}
function emailLine() {
  var r = result, to = esc(form.email);
  if (r.queued || r.emailStatus === "queued") return "Today's reports are full, so yours is queued and will be emailed to " + to + " tomorrow morning.";
  if (r.emailStatus === "failed") return "The email to " + to + " could not be sent. Check the address below, or call " + CFG.PHONE + ".";
  return "This report and a PDF copy were emailed to " + to + ". If it is not in your inbox in a few minutes, check your spam folder.";
}
function renderResults() {
  var rep = result.report;
  var sec = $("results-section");
  if (!sec) {
    sec = document.createElement("section"); sec.id = "results-section"; sec.className = "res-sec";
    var js = $("journey-section"); js.parentNode.insertBefore(sec, js.nextSibling);
  }
  var h = '<div class="wrap"><div class="eyebrow">Your results</div><h2 id="results-heading" tabindex="-1">Your level: ' + esc(rep.level) + '</h2><p class="lede">' + esc(rep.levelLine) + "</p>";
  if (WORDS.care[rep.level] && rep.gaps && rep.gaps.length) h += '<p class="res-care">' + WORDS.care[rep.level] + "</p>";
  h += '<p class="res-email" id="res-email">' + emailLine() + "</p>";
  if (resendToken && !resendUsed) h += '<details class="res-fix"' + (result.emailStatus === "failed" ? " open" : "") + '><summary>Wrong email address? Correct it</summary><form id="res-form" novalidate><label for="res-addr">Correct email address</label><input id="res-addr" type="email" autocomplete="email" value="' + esc(form.email) + '"><div class="j-err" id="res-err" role="alert"></div><button type="submit" class="btn">Send it there instead</button></form></details>';
  h += '<div class="grid g2 res-lines"><div class="card"><span class="tag">IT</span><h3>' + esc(rep.it.level) + "</h3><p class=\"muted\">" + esc(rep.it.line) + '</p></div><div class="card"><span class="tag">AI</span><h3>' + esc(rep.ai.level || "Not scored") + '</h3><p class="muted">' + esc(rep.ai.line) + "</p></div></div>";
  if (rep.doingWell && rep.doingWell.length) { h += '<h3 class="res-h">What you are doing well</h3><ul class="bel">'; rep.doingWell.forEach(function (d) { h += "<li>" + esc(d) + "</li>"; }); h += "</ul>"; }
  if (rep.gaps && rep.gaps.length) {
    h += '<h3 class="res-h">Your top ' + (rep.gaps.length === 1 ? "gap" : rep.gaps.length + " gaps") + " to close first</h3>";
    rep.gaps.forEach(function (gp, n) { h += '<div class="card gold res-gap"><span class="tag">Gap ' + (n + 1) + "</span><h4>" + esc(gp.label.charAt(0).toUpperCase() + gp.label.slice(1)) + "</h4><p>" + esc(gp.plain) + '</p><p class="muted"><b>Why it matters:</b> ' + esc(gp.matters) + "</p><p><b>First fix:</b> " + esc(gp.fix) + "</p></div>"; });
  } else if (rep.noGaps) h += "<p>" + esc(rep.noGaps) + "</p>";
  var more = rep.remainingLine ? Number((rep.remainingLine.match(/found (\d+) more/) || [])[1] || 0) : 0;
  if (more > 0) {
    h += '<h3 class="res-h">' + more + " more " + (more === 1 ? "item" : "items") + ' for later</h3><div class="res-rest" aria-hidden="true">';
    for (var k = 0; k < Math.min(more, 24); k++) h += "<i></i>";
    h += "</div>";
  }
  if (rep.remainingLine) h += '<p class="res-more">' + esc(rep.remainingLine) + "</p>";
  if (rep.roiLine) h += "<p>" + esc(rep.roiLine) + "</p>";
  var top = rep.gaps && rep.gaps.length ? rep.gaps[0].label : "";
  h += '<div class="card gold res-cta"><h3>' + esc(rep.nextStep) + "</h3>" + (top ? '<p class="res-first">I will start with ' + esc(top) + ".</p>" : "") + '<div class="btns"><a class="btn" id="res-book" href="' + esc(rep.bookingUrl || CFG.BOOK) + '">' + WORDS.cta + "</a></div>";
  h += '<ul class="res-meet">' + WORDS.meeting.map(function (m) { return "<li>" + esc(m) + "</li>"; }).join("") + "</ul>";
  if (WORDS.proof.length) h += '<div class="res-proof"><span class="tag">Recent work</span>' + WORDS.proof.map(function (m) { return "<p>" + esc(m) + "</p>"; }).join("") + "</div>";
  h += '<p class="small">' + esc(rep.recordingNotice) + "</p></div>";
  h += '<p class="small">' + esc(rep.aiStatement) + " " + esc(rep.disclaimer) + "</p></div>";
  sec.innerHTML = h;
  var f = $("res-form");
  if (f) f.onsubmit = function (ev) {
    ev.preventDefault();
    var addr = $("res-addr").value.trim(), err = $("res-err");
    if (!validEmail(addr)) { err.textContent = "Please enter a valid email address."; return; }
    var btn = f.querySelector("button"); btn.disabled = true; btn.textContent = "Sending...";
    post({ action: "resend", token: resendToken, email: addr }).then(function (r) {
      resendUsed = true;
      if (r && r.ok) { form.email = addr; result.emailStatus = r.emailStatus; result.queued = r.queued; renderResults(); var el = $("res-email"); if (el) { el.setAttribute("tabindex", "-1"); el.focus(); } announce("Sent. " + el.textContent); }
      else { btn.disabled = false; btn.textContent = "Send it there instead"; err.textContent = (r && r.message) || "That did not work. Please reply to the email from Jared, or call " + CFG.PHONE + "."; }
    }, function () { btn.disabled = false; btn.textContent = "Send it there instead"; err.textContent = "The connection dropped. Please try again."; });
  };
}

/* ---------------------------------------------------------------- start */
if (window.ResizeObserver) new ResizeObserver(size).observe(stage); else addEventListener("resize", size);
if (window.IntersectionObserver) new IntersectionObserver(function (e) { inView = e[0].isIntersecting; }).observe(stage);
stage.addEventListener("pointermove", function (e) { var r = stage.getBoundingClientRect(); px = ((e.clientX - r.left) / W - .5) * 70; py = ((e.clientY - r.top) / H - .5) * 40; });
buildSky(); size(); render();
requestAnimationFrame(function (ts) { t0 = ts; last = ts; frame(ts); });

/* test hook for the local test runner only */
if (window.__JWCA_TEST) window.__JWCA_TEST.api = {
  state: function () { return { starAns: starAns, cur: cur, intake: intake, answers: answers, history: history, starIds: starIds, starGroup: starGroup, S: S, par: par, plain: plain, result: result, inView: inView, anim: !!anim, H: H, W: W, flow: flow() }; },
  styles: function () { var now = performance.now() / 1000; return starIds.map(function (id, n) { return starStyle(n, now); }); }
};
})();

/* Hero: "Take the assessment" fades the hero and opens the stage. */
(function () {
  var t = document.getElementById("take"), h = document.getElementById("jhero"), st = document.getElementById("journey");
  if (!t || !h || !st) return;
  var calm = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  function go() {
    if (h.classList.contains("gone")) return;
    h.classList.add("gone"); st.removeAttribute("inert"); h.setAttribute("aria-hidden", "true");
    var sec = document.getElementById("journey-section"); if (sec) sec.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    setTimeout(function () { h.style.display = "none"; var b = document.getElementById("j-go"); if (b) b.focus({ preventScroll: true }); }, 900);
  }
  t.addEventListener("click", go);
  var links = document.querySelectorAll('a[href="#journey-section"]');
  for (var i = 0; i < links.length; i++) links[i].addEventListener("click", function (e) { e.preventDefault(); var sec = document.getElementById("journey-section"); if (h.classList.contains("gone")) { if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" }); } else go(); });
  if (location.hash === "#journey-section") setTimeout(go, 150);
  addEventListener("hashchange", function () { if (location.hash === "#journey-section") go(); });
})();
