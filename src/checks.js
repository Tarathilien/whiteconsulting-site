// Monthly Tech Checkup engine (T127, D072, D110, D111, D113). Checks one client's domain, email security and
// website, using only public lookups, and reports what needs attention against Jared's thresholds:
//   - domain: registration expires in 14 days or less, or the registry shows it lapsed (redemption or pending
//     delete), or the domain is not locked against transfers. 15 to 59 days left is only a notice
//     (DOMAIN_RENEWS_SOON), because the public record cannot show auto-renew (D113 item 2).
//   - email: SPF or DMARC missing (or more than one SPF record); DKIM missing when the provider is known. A domain
//     that receives no email gets notices instead of problems (D113 item 3). Other or Not sure at sign-up falls
//     back to the mail-record lookup; if the provider is still unknown, DKIM_SELECTOR_NEEDED (D113 item 4).
//   - website: down (layer 3 confirms with a second check an hour later), security certificate invalid,
//     or the newest certificate expires within 10 days (D113 item 1: 64-day certificates renew with about
//     3 weeks left, so a 30-day warning would flag almost every site)
// A lookup that fails is reported as "unknown", never as a problem, so a bad day at a lookup service
// cannot send a client a false alarm. Problems need action; notices are calm lines in the email.
//
// Sources (all public, no keys): RDAP for the domain (registry servers for .com, .net and .org, rdap.org
// for the rest), Google's DNS-over-HTTPS JSON API for DNS records, the client's website itself, and
// Cert Spotter's public certificate transparency API for the certificate expiry date.
//
// The Worker runs this for the T114 Apps Script at /checks/run (shared secret) and for an allowlist of test domains
// at /checks/test. cleanEntry turns what a client typed in "Website to check" into the site and the domain to check,
// and flags entries that are a social page, a site builder address or an email address (D113 item 5).
// Known limit: a Worker cannot fetch a website on its own Cloudflare zone (whiteconsulting.org answers 522
// from here), so Jared's own domain shows as down in a test run; client domains are on other zones.

export const C_DOMAIN_DAYS = 15;          // fewer days left than this is a problem
export const C_DOMAIN_NOTICE_DAYS = 60;   // fewer than this (but not a problem) is a notice
export const C_CERT_DAYS = 10;
const C_TIMEOUT_MS = 10000;
const C_RDAP = {
  com: "https://rdap.verisign.com/com/v1/domain/",
  net: "https://rdap.verisign.com/net/v1/domain/",
  org: "https://rdap.publicinterestregistry.org/rdap/domain/",
};
const C_DKIM_SELECTORS = { google: ["google"], microsoft: ["selector1", "selector2"] };

const C_HOST_RE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function cleanHost(v) {
  let d = String(v == null ? "" : v).trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, "").replace(/[\/?#].*$/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  return C_HOST_RE.test(d) ? d : "";
}

/** Lowercase host name without scheme, path, port, trailing dot or www; "" if it does not look like a domain. */
export function cleanDomain(v) {
  let d = cleanHost(v);
  if (d.startsWith("www.")) d = d.slice(4);
  return C_HOST_RE.test(d) ? d : "";
}

// Second-level labels under a country code that are not themselves registrable (yourorg.co.uk, not co.uk).
const C_SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "edu", "ac", "ltd", "plc", "nom", "sch"]);

/** The registered domain a host belongs to: blog.yourorg.org -> yourorg.org. US locality names stay whole. */
export function baseDomain(host) {
  const labels = String(host || "").split(".");
  if (labels.length <= 2 || labels[labels.length - 1] === "us") return labels.join(".");
  const n = labels[labels.length - 1].length === 2 && C_SECOND_LEVEL.has(labels[labels.length - 2]) ? 3 : 2;
  return labels.slice(-n).join(".");
}

const C_SOCIAL = new Set(["facebook.com", "fb.com", "instagram.com", "linkedin.com", "x.com", "twitter.com", "youtube.com",
  "tiktok.com", "linktr.ee", "nextdoor.com", "yelp.com", "google.com", "goo.gl", "g.page"]);
const C_BUILDER = new Set(["wixsite.com", "wixstudio.io", "squarespace.com", "godaddysites.com", "weebly.com", "weeblysite.com",
  "wordpress.com", "square.site", "carrd.co", "webflow.io", "business.site", "myshopify.com", "jimdosite.com",
  "mailchimpsites.com", "blogspot.com", "framer.website", "netlify.app", "vercel.app", "github.io", "pages.dev", "canva.site"]);
const C_MAILBOX = new Set(["gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "live.com", "aol.com",
  "icloud.com", "me.com", "msn.com", "att.net", "sbcglobal.net", "comcast.net", "proton.me", "protonmail.com"]);

/**
 * What a client typed in "Website to check" -> { website, domain, flag }.
 * website: the host to load (keeps www if typed); domain: the registered domain for the domain and email checks.
 * flag: "" | "invalid" | "email" (they typed an email address or a mailbox provider) | "social" | "builder".
 * A flagged entry is held for Jared to confirm the right site with the client (D113 item 5).
 */
export function cleanEntry(v) {
  let raw = String(v == null ? "" : v).trim();
  let flag = "";
  if (raw.includes("@") && !/^[a-z]+:\/\//i.test(raw)) { raw = raw.split("@").pop(); flag = "email"; }
  if (/^sites\.google\.com(\/|$)/i.test(raw.replace(/^[a-z]+:\/\//i, ""))) return { website: "sites.google.com", domain: "google.com", flag: "builder" };
  const host = cleanHost(raw);
  if (!host) return { website: "", domain: "", flag: "invalid" };
  const domain = baseDomain(host.startsWith("www.") ? host.slice(4) : host);
  if (!flag && C_MAILBOX.has(domain)) flag = "email";
  else if (!flag && C_SOCIAL.has(domain)) flag = "social";
  else if (!flag && C_BUILDER.has(domain)) flag = "builder";
  return { website: host, domain, flag };
}

async function getJson(fetcher, url, headers) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), C_TIMEOUT_MS);
  try {
    const res = await fetcher(url, { headers: Object.assign({ accept: "application/json" }, headers || {}), signal: ctl.signal });
    if (res.status === 404) return { notFound: true };
    if (!res.ok) return { error: "http " + res.status };
    return { data: await res.json() };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
  }
}

function dayOf(iso) {
  const t = Date.parse(iso);
  return isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10);
}

function daysLeft(iso, now) {
  const t = Date.parse(iso);
  return isNaN(t) ? null : Math.floor((t - now) / 86400000);
}

// ---------- domain ----------

export async function checkDomain(domain, fetcher, now) {
  const tld = domain.split(".").pop();
  const url = (C_RDAP[tld] || "https://rdap.org/domain/") + encodeURIComponent(domain);
  const r = await getJson(fetcher, url, { accept: "application/rdap+json, application/json" });
  if (!r.data) return { status: "unknown", reason: r.notFound ? "not found" : r.error };
  const ev = (r.data.events || []).find((e) => /expir/i.test(String(e.eventAction || "")));
  const status = (r.data.status || []).map((s) => String(s).toLowerCase());
  // A registry that publishes no status at all says nothing about the lock: unknown, not a problem.
  const locked = status.length ? status.some((s) => s.includes("transfer prohibited")) : null;
  const expires = ev ? dayOf(ev.eventDate) : "";
  const left = ev ? daysLeft(ev.eventDate, now) : null;
  // Redemption or pending delete: the registration lapsed and the domain is about to be lost.
  const lapsed = status.some((s) => s.includes("redemption") || s.includes("pending delete"));
  const problems = [], notices = [];
  if (lapsed) problems.push("DOMAIN_LAPSED");
  else if (left !== null && left < C_DOMAIN_DAYS) problems.push("DOMAIN_EXPIRING");
  else if (left !== null && left < C_DOMAIN_NOTICE_DAYS) notices.push("DOMAIN_RENEWS_SOON");
  if (locked === false) problems.push("DOMAIN_UNLOCKED");
  return { status: problems.length ? "fix" : expires || lapsed ? "ok" : "unknown", expires, daysLeft: left, locked, problems, notices };
}

// ---------- email ----------

async function dns(fetcher, name, type) {
  const r = await getJson(fetcher, "https://dns.google/resolve?name=" + encodeURIComponent(name) + "&type=" + type);
  if (!r.data) return { error: r.error || "lookup failed" };
  if (r.data.Status === 3) return { records: [] };            // NXDOMAIN: the name does not exist
  if (r.data.Status !== 0) return { error: "dns status " + r.data.Status };
  const want = { TXT: 16, MX: 15 }[type];
  const records = (r.data.Answer || []).filter((a) => a.type === want).map((a) => txt(String(a.data || "")));
  return { records };
}

// Google's API returns a long TXT record as one string, sometimes still split into quoted pieces.
function txt(s) {
  s = s.trim();
  if (s.startsWith('"')) s = s.replace(/^"|"$/g, "").split(/"\s*"/).join("");
  return s;
}

export function providerFromMx(mx) {
  // A "null MX" (0 .) says the domain takes no email at all.
  const hosts = mx.map((m) => m.toLowerCase()).filter((h) => h && h !== ".");
  if (hosts.some((h) => /(^|\s|\.)(google\.com|googlemail\.com)\.?$/.test(h))) return "google";
  if (hosts.some((h) => /mail\.protection\.outlook\.com\.?$/.test(h))) return "microsoft";
  return hosts.length ? "other" : "none";
}

export async function checkEmail(domain, fetcher, opts) {
  opts = opts || {};
  const [spfQ, dmarcQ, mxQ] = await Promise.all([
    dns(fetcher, domain, "TXT"),
    dns(fetcher, "_dmarc." + domain, "TXT"),
    dns(fetcher, domain, "MX"),
  ]);
  const out = { problems: [], notices: [] };

  if (spfQ.error) out.spf = "unknown";
  else {
    const spf = spfQ.records.filter((t) => /^v=spf1(\s|$)/i.test(t));
    out.spf = spf.length === 1 ? "ok" : spf.length === 0 ? "missing" : "multiple";
    if (out.spf === "missing") out.problems.push("SPF_MISSING");
    if (out.spf === "multiple") out.problems.push("SPF_MULTIPLE");
  }

  if (dmarcQ.error) out.dmarc = "unknown";
  else {
    const dm = dmarcQ.records.filter((t) => /^v=DMARC1(\s*;|$)/i.test(t));
    out.dmarc = dm.length ? "ok" : "missing";
    if (dm.length) out.dmarcPolicy = ((dm[0].match(/;\s*p\s*=\s*([a-z]+)/i) || [])[1] || "").toLowerCase();
    else out.problems.push("DMARC_MISSING");
  }

  // A domain whose mail records say it takes no email: missing SPF or DMARC only lets others fake mail from it,
  // so it is a one-time notice, not a monthly problem (D113 item 3). A failed MX lookup proves nothing.
  const detected = mxQ.error ? "" : providerFromMx(mxQ.records.map((m) => m.split(/\s+/).pop()));
  if (detected === "none") {
    out.mail = false;
    out.provider = "none";
    out.dkim = "skipped";
    const weak = out.problems.length > 0;
    out.problems = [];
    if (weak) out.notices.push("NO_EMAIL_UNPROTECTED");
    out.status = out.spf === "unknown" || out.dmarc === "unknown" ? "unknown" : "notused";
    return out;
  }
  out.mail = mxQ.error ? null : true;

  // The provider comes from the sign-up record when it names Google or Microsoft (D111 item 6). Other, Not sure
  // or nothing falls back to the mail-record lookup (D113 item 4).
  const recorded = C_DKIM_SELECTORS[opts.provider] ? opts.provider : "";
  out.provider = recorded || detected || "unknown";
  const selectors = opts.dkimSelector ? [opts.dkimSelector] : C_DKIM_SELECTORS[out.provider] || [];
  if (!selectors.length) {
    out.dkim = "skipped";
    if (out.mail) out.notices.push("DKIM_SELECTOR_NEEDED");
  } else {
    const qs = await Promise.all(selectors.map((s) => dns(fetcher, s + "._domainkey." + domain, "TXT")));
    if (qs.some((q) => !q.error && q.records.some((t) => /(^|;)\s*p=[A-Za-z0-9+\/]/.test(t)))) out.dkim = "ok";
    else if (qs.every((q) => q.error)) out.dkim = "unknown";
    else { out.dkim = "missing"; out.problems.push("DKIM_MISSING"); }
  }

  const parts = [out.spf, out.dmarc, out.dkim === "skipped" ? "ok" : out.dkim];
  out.status = out.problems.length ? "fix" : parts.includes("unknown") ? "unknown" : "ok";
  return out;
}

// ---------- website ----------

function covers(names, host) {
  const parent = host.split(".").slice(1).join(".");
  return names.some((n) => {
    n = String(n).toLowerCase();
    return n === host || (parent.includes(".") && n === "*." + parent);
  });
}

export async function certExpiry(host, fetcher, now) {
  const r = await getJson(fetcher, "https://api.certspotter.com/v1/issuances?domain=" + encodeURIComponent(host) + "&expand=dns_names");
  if (!Array.isArray(r.data)) return { error: r.error || "no data" };
  let best = null;
  for (const c of r.data) {
    if (c.revoked || !covers(c.dns_names || [], host)) continue;
    const from = Date.parse(c.not_before), to = Date.parse(c.not_after);
    if (isNaN(from) || isNaN(to) || from > now || to <= now) continue;
    if (!best || to > best) best = to;
  }
  return best ? { expires: new Date(best).toISOString() } : { none: true };
}

export async function checkWebsite(domain, fetcher, now, opts) {
  opts = opts || {};
  let url = String(opts.website || "").trim() || "https://" + domain + "/";
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  if (!/^https?:\/\/[^\/]+\//i.test(url)) url += "/";
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return { status: "unknown", reason: "bad url" }; }
  const out = { url, problems: [], notices: [] };

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), C_TIMEOUT_MS);
  try {
    const res = await fetcher(url, { redirect: "follow", signal: ctl.signal, headers: { "user-agent": "WhiteConsultingMonthlyCheck/1.0 (+https://www.whiteconsulting.org)" } });
    out.httpStatus = res.status;
    if (res.status === 525 || res.status === 526) { out.up = true; out.problems.push("CERT_INVALID"); }
    else out.up = res.status < 500;
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/certificate|ssl|tls/i.test(msg)) { out.up = true; out.problems.push("CERT_INVALID"); }
    else { out.up = false; out.error = msg; }
  } finally {
    clearTimeout(timer);
  }
  if (out.up === false) out.problems.push("SITE_DOWN");

  if (/^https:/i.test(url)) {
    const c = await certExpiry(host, fetcher, now);
    if (c.expires) {
      out.certExpires = dayOf(c.expires);
      out.certDaysLeft = daysLeft(c.expires, now);
      if (out.certDaysLeft < C_CERT_DAYS && !out.problems.includes("CERT_INVALID")) out.problems.push("CERT_EXPIRING");
    } else out.certExpires = "";   // unknown: the email then says only that the secure connection works
  }

  out.status = out.problems.includes("SITE_DOWN") ? "down" : out.problems.length ? "fix" : "ok";
  return out;
}

// ---------- all three ----------

/**
 * sub: { domain (what the client typed, or a clean domain), website?, provider?: "google"|"microsoft"|"other"|"notsure",
 *        dkimSelector?, confirmed?: true once Jared has confirmed a flagged entry }
 * Returns { domain, website, checkedAt, items: { domain, email, website }, problems: [{ item, code }],
 *           notices: [{ item, code }], unknown, allClear }, or { hold: flag, entry } for a flagged entry that Jared
 * has not confirmed, or { error } when nothing usable was typed.
 * A confirmed social or builder page has only the website checked: its domain and email belong to the platform.
 */
export async function runChecks(sub, fetcher, nowMs) {
  sub = sub || {};
  const now = nowMs || Date.now();
  const f = fetcher || ((u, o) => fetch(u, o));
  const entry = cleanEntry(sub.domain);
  if (entry.flag === "invalid") return { error: "invalid domain" };
  if (entry.flag && !sub.confirmed) return { hold: entry.flag, entry: entry.website };
  const domain = entry.domain;
  const website = String(sub.website || "").trim() || entry.website;
  const platform = entry.flag === "social" || entry.flag === "builder";
  const na = { status: "na", problems: [], notices: [] };
  const [d, e, w] = await Promise.all([
    platform ? na : checkDomain(domain, f, now),
    platform ? na : checkEmail(domain, f, sub),
    checkWebsite(domain, f, now, Object.assign({}, sub, { website })),
  ]);
  const items = { domain: d, email: e, website: w };
  const problems = [], notices = [];
  for (const k of Object.keys(items)) {
    for (const code of items[k].problems || []) problems.push({ item: k, code });
    for (const code of items[k].notices || []) notices.push({ item: k, code });
  }
  const unknown = Object.keys(items).filter((k) => items[k].status === "unknown");
  return { domain, website, checkedAt: new Date(now).toISOString(), items, problems, notices, unknown, allClear: problems.length === 0 };
}
