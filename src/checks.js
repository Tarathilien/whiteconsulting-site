// Monthly Tech Checkup engine (T127, D072, D110, D111, D113). Checks one client's domain, email security and
// website, using only public lookups, and reports what needs attention against Jared's thresholds:
//   - domain: registration expires in 14 days or less, or the registry shows it lapsed (redemption or pending
//     delete) or on hold (client or server hold, often an unpaid renewal), or the domain is not locked against
//     transfers (only for TLDs that use the lock). 15 to 59 days left is only a notice (DOMAIN_RENEWS_SOON), because
//     the public record cannot show auto-renew (D113 item 2).
//   - email: SPF or DMARC missing (or more than one SPF record); DKIM missing when the provider is known. A domain
//     that receives no email gets notices instead of problems (D113 item 3). Other or Not sure at sign-up falls
//     back to the mail-record lookup; if the provider is still unknown, DKIM_SELECTOR_NEEDED (D113 item 4). When the
//     mail records clearly name the other big provider, they win (PROVIDER_MISMATCH tells Jared).
//   - website: down (layer 3 confirms with a second check an hour later), security certificate invalid,
//     or the newest certificate expires in 10 days or less (D113 item 1: 64-day certificates renew with about
//     3 weeks left, so a 30-day warning would flag almost every site). A bare domain that fails is tried again at
//     www before anything is reported. Short-lived certificates (under 20 days) never warn: they renew constantly.
// A lookup that fails is reported as "unknown", never as a problem, so a bad day at a lookup service
// cannot send a client a false alarm. Problems need action; notices are calm lines in the email.
//
// Sources (all public, no keys): RDAP for the domain (registry servers for .com, .net and .org, rdap.org
// for the rest), Google's DNS-over-HTTPS JSON API for DNS records, the client's website itself, and
// Cert Spotter's public certificate transparency API for the certificate expiry date.
//
// The Worker runs this for the T114 Apps Script at /checks/run (shared secret) and for the public free check at
// /checks/free (the /checks/test route was removed after launch, 12-09-2026). cleanEntry turns what a client
// typed in "Website to check" into the site and the domain to check,
// and flags entries that are a social page, a site builder address or an email address (D113 item 5).
// Known limit: a Worker cannot fetch a website on its own Cloudflare zone (whiteconsulting.org answers 522
// from here), so the website check says nothing about whiteconsulting.org (C_SELF_HOST); client domains are on
// other zones.

import { registrarFromRdap, nameserversFromRdap, dnsHostName, mailHostName, runProfile } from "./profile.js";

export const C_DOMAIN_DAYS = 15;          // fewer days left than this (14 or less) is a problem
export const C_DOMAIN_NOTICE_DAYS = 60;   // fewer than this (but not a problem) is a notice
export const C_CERT_DAYS = 10;            // this many days left or fewer is a problem
const C_SHORT_CERT_DAYS = 20;             // certificates valid for less than this renew constantly: no warning
// TLDs whose registries use the transfer lock: every generic TLD (three letters or more) and these country codes.
const C_LOCK_CC = new Set(["us", "co", "io", "ai", "me", "tv", "cc", "ws", "bz"]);
const C_TIMEOUT_MS = 10000;
const C_SELF_HOST = /(^|\.)whiteconsulting\.org$/i;   // this Worker's own zone
// The certificate log lists every certificate issued for a name, not the one the site serves: 20 of 80 dates in the
// second accuracy run (12-09-2026) were later than the served certificate's. The date used is the latest of any valid
// certificate, which the served one can't be later than, so the warning says "expires by" (approved 12-09-2026, D133
// item 4). Set to false to switch the warning off; opts.certWarn turns it on regardless (tests).
const C_CERT_WARN = true;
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
const C_BUILDER = new Set(["wixsite.com", "wixstudio.io", "wixstudio.com", "squarespace.com", "godaddysites.com", "weebly.com", "weeblysite.com",
  "wordpress.com", "square.site", "carrd.co", "webflow.io", "business.site", "myshopify.com", "jimdosite.com",
  "mailchimpsites.com", "blogspot.com", "framer.website", "netlify.app", "vercel.app", "github.io", "pages.dev", "canva.site",
  "jimdo.com", "jimdofree.com", "editorx.io"]);   // older Jimdo and Editor X sites live under these (Jared, 12-09-2026)
// The builder's name for the notice and the emails (D134 item 12), by registered domain.
export const C_BUILDER_NAMES = { "wixsite.com": "Wix", "wixstudio.io": "Wix", "wixstudio.com": "Wix", "squarespace.com": "Squarespace", "godaddysites.com": "GoDaddy",
  "weebly.com": "Weebly", "weeblysite.com": "Weebly", "wordpress.com": "WordPress.com", "square.site": "Square", "carrd.co": "Carrd",
  "webflow.io": "Webflow", "business.site": "Google", "myshopify.com": "Shopify", "jimdosite.com": "Jimdo", "mailchimpsites.com": "Mailchimp",
  "blogspot.com": "Blogger", "framer.website": "Framer", "netlify.app": "Netlify", "vercel.app": "Vercel", "github.io": "GitHub Pages",
  "pages.dev": "Cloudflare Pages", "canva.site": "Canva", "google.com": "Google Sites", "jimdo.com": "Jimdo", "jimdofree.com": "Jimdo", "editorx.io": "Wix" };
// Domains a builder also sends visitors to (its own sign-in or "site not found" pages): landing there says nothing
// about the subscriber's site.
const C_BUILDER_OWN = new Set(["wix.com", "wixsite.com", "wixstudio.io", "wixstudio.com", "editorx.io", "squarespace.com", "godaddy.com", "godaddysites.com",
  "weebly.com", "weeblysite.com", "square.site", "squareup.com", "wordpress.com", "carrd.co", "webflow.io", "webflow.com", "business.site",
  "myshopify.com", "shopify.com", "jimdosite.com", "jimdo.com", "mailchimpsites.com", "mailchimp.com", "blogspot.com", "blogger.com",
  "framer.website", "framer.com", "netlify.app", "netlify.com", "vercel.app", "vercel.com", "github.io", "github.com", "pages.dev",
  "cloudflare.com", "canva.site", "canva.com", "google.com"]);
// Builder companies' own domains where no customer sites live, with the name the free check gives (Jared, 12-09-2026).
const C_BUILDER_HOME_NAMES = { "wix.com": "Wix", "godaddy.com": "GoDaddy", "squareup.com": "Square", "webflow.com": "Webflow",
  "shopify.com": "Shopify", "mailchimp.com": "Mailchimp", "blogger.com": "Blogger", "framer.com": "Framer",
  "netlify.com": "Netlify", "vercel.com": "Vercel", "github.com": "GitHub", "cloudflare.com": "Cloudflare", "canva.com": "Canva" };
const C_BUILDER_SERVICE = /(^|\.)(login|logon|signin|signup|sso|auth|id|account|accounts|my|app|apps|admin|dashboard|manage|support|help|docs|status|api|public-api|subscribe|en|blog|store|shop|secure|wordpress)$/;
// A builder address keeps its path (sites.google.com/view/yourorg, yourorg.wixsite.com/home): without it the check
// would look at the builder's own site (go-live review 12-09-2026).
const C_PATH_RE = /^\/[A-Za-z0-9._~%\/-]{1,99}$/;
function entryPath(raw) {
  const m = String(raw).replace(/^[a-z]+:\/\//i, "").match(/^[^\/?#]*(\/[^?#]*)?/);
  const p = ((m && m[1]) || "").replace(/[.,;:!]+$/, "").replace(/\/+$/, "");   // a sentence's own period isn't part of the address (second review 14)
  return C_PATH_RE.test(p) ? p : "";
}
export function builderName(host) {
  const h = String(host || "").toLowerCase().replace(/\/.*$/, "");
  if (h === "sites.google.com") return "Google Sites";
  const b = baseDomain(h.replace(/^www\./, ""));
  return b === "google.com" ? "" : C_BUILDER_NAMES[b] || "";
}

const C_MAILBOX = new Set(["gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "live.com", "aol.com",
  "icloud.com", "me.com", "msn.com", "att.net", "sbcglobal.net", "comcast.net", "proton.me", "protonmail.com"]);

/**
 * What a client typed in "Website to check" -> { website, domain, flag }.
 * website: the host to load (keeps www if typed); domain: the registered domain for the domain and email checks.
 * flag: "" | "invalid" | "email" (they typed an email address or a mailbox provider) | "social" | "builder" |
 * "builderhome" (the builder's own website, never a customer's).
 * A flagged entry is held for Jared to confirm the right site with the client (D113 item 5).
 */
export function cleanEntry(v) {
  let raw = String(v == null ? "" : v).trim();
  let flag = "";
  if (raw.includes("@") && !/^[a-z]+:\/\//i.test(raw)) { raw = raw.split("@").pop(); flag = "email"; }
  if (/^sites\.google\.com(\/|$)/i.test(raw.replace(/^[a-z]+:\/\//i, ""))) {
    const p = entryPath(raw);
    if (p) return { website: "sites.google.com" + p, domain: "google.com", flag: "builder", builder: "Google Sites" };
    // Nothing after the address is Google Sites' own page; a path that can't be used is a mistyped address.
    const typed = String(raw).replace(/^[a-z]+:\/\//i, "").replace(/[?#].*$/, "").replace(/^[^\/]*/, "").replace(/[\/.,;:!]+$/, "");
    return typed ? { website: "", domain: "", flag: "invalid" } : { website: "sites.google.com", domain: "google.com", flag: "builderhome", builder: "Google Sites" };
  }
  const host = cleanHost(raw);
  if (!host) return { website: "", domain: "", flag: "invalid" };
  const domain = baseDomain(host.startsWith("www.") ? host.slice(4) : host);
  if (!flag && C_MAILBOX.has(domain)) flag = "email";
  else if (!flag && C_SOCIAL.has(domain)) flag = "social";
  // The builder's own website (squarespace.com, www.wordpress.com/pricing) is never anyone's site: a customer's site is a
  // name under it (second review 14, Jared 12-09-2026).
  else if (!flag && C_BUILDER.has(domain) && (host === domain || host === "www." + domain)) return { website: host, domain, flag: "builderhome", builder: C_BUILDER_NAMES[domain] || "" };
  // A builder company's own domain (wix.com, godaddy.com): its home page and its service pages (help, sign-in) are the
  // company's; any other address under it (an old Square store page, an old Wix address) is treated as a builder
  // address, so a real customer site is never turned away (Jared, 12-09-2026).
  else if (!flag && C_BUILDER_HOME_NAMES[domain]) {
    const sub = host.startsWith("www.") ? host.slice(4) : host, label = sub === domain ? "" : sub.slice(0, -domain.length - 1), p = entryPath(raw);
    if ((!label && !p) || (label && C_BUILDER_SERVICE.test(label))) return { website: host, domain, flag: "builderhome", builder: C_BUILDER_HOME_NAMES[domain] };
    return { website: host + p, domain, flag: "builder", builder: C_BUILDER_HOME_NAMES[domain] };
  }
  else if (!flag && C_BUILDER.has(domain)) return { website: host + entryPath(raw), domain, flag: "builder", builder: builderName(host) };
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
  // A registry that publishes no status, or a TLD that has no transfer lock, says nothing about the lock: unknown.
  const lockable = tld.length >= 3 || C_LOCK_CC.has(tld);
  const prohibited = status.some((s) => s.includes("transfer prohibited"));
  const locked = prohibited ? true : status.length && lockable ? false : null;
  const expires = ev ? dayOf(ev.eventDate) : "";
  const left = ev ? daysLeft(ev.eventDate, now) : null;
  // Redemption or pending delete: the registration lapsed and the domain is about to be lost.
  const lapsed = status.some((s) => s.includes("redemption") || s.includes("pending delete"));
  // Client or server hold: the registrar or registry stopped the domain (unpaid renewal, unconfirmed email).
  const onHold = status.some((s) => /(client|server) ?hold/.test(s));
  const problems = [], notices = [];
  if (lapsed) problems.push("DOMAIN_LAPSED");
  else if (onHold) problems.push("DOMAIN_ON_HOLD");
  else if (left !== null && left < C_DOMAIN_DAYS) problems.push("DOMAIN_EXPIRING");
  else if (left !== null && left < C_DOMAIN_NOTICE_DAYS) notices.push("DOMAIN_RENEWS_SOON");
  if (locked === false) problems.push("DOMAIN_UNLOCKED");
  // For the profile (T176): who the domain is registered with and its nameservers, from the same reply.
  return { status: problems.length ? "fix" : expires ? "ok" : "unknown", expires, daysLeft: left, locked, problems, notices,
    registrar: registrarFromRdap(r.data), nameservers: nameserversFromRdap(r.data), dnsHost: dnsHostName(nameserversFromRdap(r.data)) };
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
  // An MX of "localhost" says the same thing (second accuracy run, 12-09-2026).
  const hosts = mx.map((m) => m.toLowerCase().replace(/\.$/, "")).filter((h) => h && h !== "." && h !== "localhost");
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
    out.spfRecord = spf.length === 1 ? spf[0] : spf.length === 0 ? "" : null;   // for the profile (T176)
    // An SPF record that names any sender (include, a, mx, ip4, ip6, exists, redirect) means mail is sent for the domain.
    if (spf.length === 1) out.spfSends = spf[0].split(/\s+/).slice(1).some((m) => !/^[-~?+]?all$/i.test(m) && m !== "");
    if (out.spf === "missing") out.problems.push("SPF_MISSING");
    if (out.spf === "multiple") out.problems.push("SPF_MULTIPLE");
  }

  if (dmarcQ.error) out.dmarc = "unknown";
  else {
    const dm = dmarcQ.records.filter((t) => /^v=DMARC1(\s*;|$)/i.test(t));
    out.dmarc = dm.length ? "ok" : "missing";
    if (dm.length) out.dmarcPolicy = ((dm[0].match(/;\s*p\s*=\s*([a-z]+)/i) || [])[1] || "").toLowerCase();
    // A DMARC record on the domain itself instead of _dmarc is ignored by email systems; saying "no DMARC record"
    // would read as wrong to an owner who sees one (Jared, 12-09-2026). When the domain's own records couldn't be read,
    // which of the two it is can't be told, so DMARC is unknown that time.
    else if (spfQ.error) out.dmarc = "unknown";
    else if (spfQ.records.some((t) => /^v=DMARC1(\s*;|$)/i.test(t))) {
      out.dmarc = "misplaced";
      out.problems.push("DMARC_MISPLACED");
    } else out.problems.push("DMARC_MISSING");
  }

  // A domain whose mail records say it takes no email: missing SPF or DMARC only lets others fake mail from it,
  // so it is a one-time notice, not a monthly problem (D113 item 3). A failed MX lookup proves nothing.
  // Sorted by preference, then name, so the order DNS answers in never reads as a change (go-live review 12-09-2026).
  const mxSorted = mxQ.error ? null : mxQ.records.map((m) => m.trim().split(/\s+/)).map((p) => ({ pr: p.length > 1 ? Number(p[0]) || 0 : 0, h: p[p.length - 1] }))
    .sort((a, b) => a.pr - b.pr || (a.h < b.h ? -1 : a.h > b.h ? 1 : 0));
  const mxHosts = mxSorted ? mxSorted.map((x) => x.h).filter((h) => h && h !== "." && !/^localhost\.?$/i.test(h)) : null;
  out.mxHosts = mxHosts;   // for the profile (T176)
  out.mailHost = mailHostName(mxSorted ? mxSorted.map((x) => x.pr + " " + x.h) : null);   // the daily change watch compares this (T176)
  const detected = mxQ.error ? "" : providerFromMx(mxQ.records.map((m) => m.split(/\s+/).pop()));
  if (detected === "none") {
    out.mail = false;
    out.provider = "none";
    out.dkim = "skipped";
    const weak = out.problems.length > 0;
    out.problems = [];
    // The welcome email names only the missing record; a domain that sends mail through a service is left to Jared.
    if (weak) out.notices.push(out.spf === "multiple" || out.spfSends ? "NO_EMAIL_SENDER" : "NO_EMAIL_UNPROTECTED");
    out.status = out.spf === "unknown" || out.dmarc === "unknown" ? "unknown" : "notused";
    return out;
  }
  out.mail = mxQ.error ? null : true;

  // The provider comes from the sign-up record when it names Google or Microsoft (D111 item 6). Other, Not sure
  // or nothing falls back to the mail-record lookup (D113 item 4).
  const recorded = C_DKIM_SELECTORS[opts.provider] ? opts.provider : "";
  const known = C_DKIM_SELECTORS[detected] ? detected : "";
  if (recorded && known && recorded !== known) out.notices.push("PROVIDER_MISMATCH");   // the mail records win
  out.provider = known || recorded || detected || "unknown";
  if (recorded && known && recorded !== known) out.recordedProvider = recorded;
  // A recorded provider the mail records don't confirm (a filtering service in front, say): try both big providers.
  let selectors = opts.dkimSelector ? [opts.dkimSelector] : C_DKIM_SELECTORS[out.provider] || [];
  if (!opts.dkimSelector && recorded && !known) selectors = selectors.concat(...Object.keys(C_DKIM_SELECTORS).filter((k) => k !== recorded).map((k) => C_DKIM_SELECTORS[k]));
  if (!selectors.length) {
    out.dkim = "skipped";
    if (out.mail) out.notices.push("DKIM_SELECTOR_NEEDED");
  } else {
    const qs = await Promise.all(selectors.map((s) => dns(fetcher, s + "._domainkey." + domain, "TXT")));
    if (qs.some((q) => !q.error && q.records.some((t) => /(^|;)\s*p=[A-Za-z0-9+\/]/.test(t)))) out.dkim = "ok";
    else if (qs.some((q) => q.error)) out.dkim = "unknown";   // one failed lookup proves nothing (go-live review 12-09-2026)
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

// key: the Cert Spotter account key (Worker secret CERTSPOTTER_KEY), sent as a Bearer token. Keyless queries are for
// personal or evaluation use and get a small hourly allowance, so the client checks use the key (D114 item 1). A key that
// Cert Spotter refuses is reported as keyRejected and the query is tried once without it.
export async function certExpiry(host, fetcher, now, key) {
  const url = "https://api.certspotter.com/v1/issuances?domain=" + encodeURIComponent(host) + "&match_wildcards=true&expand=dns_names";
  let r = await getJson(fetcher, url, key ? { authorization: "Bearer " + key } : null);
  let keyRejected = false;
  if (key && /^http 40[13]$/.test(r.error || "")) { keyRejected = true; r = await getJson(fetcher, url); }
  const out = certPick(r, host, now);
  if (keyRejected) out.keyRejected = true;
  return out;
}

function certPick(r, host, now) {
  if (!Array.isArray(r.data)) return { error: r.error || "no data" };
  let best = null, bestFrom = null;
  for (const c of r.data) {
    if (c.revoked || !covers(c.dns_names || [], host)) continue;
    const from = Date.parse(c.not_before), to = Date.parse(c.not_after);
    if (isNaN(from) || isNaN(to) || from > now || to <= now) continue;
    if (!best || to > best) { best = to; bestFrom = from; }
  }
  return best ? { expires: new Date(best).toISOString(), shortLived: best - bestFrom < C_SHORT_CERT_DAYS * 86400000 } : { none: true };
}

/**
 * A builder address (D134 item 12): a page the builder says isn't there (404, 410) is down; a refusal (401, 403) or a
 * landing on the builder's own pages (a sign-in or "site not found" page elsewhere) can't be described, so nothing is
 * said; a landing on another domain is the subscriber's own domain (forwardsTo) and the site loads there.
 */
function builderLanding(out, res, url, host) {
  if (res.status === 404 || res.status === 410) { out.up = false; out.builderGone = res.status; return; }
  if (res.status === 401 || res.status === 403) { out.up = null; out.refused = res.status; return; }
  let lands = "";
  try { lands = new URL(res.url || url).hostname.toLowerCase(); } catch {}
  if (!lands || lands === host || !out.up) return;
  const base = baseDomain(lands.replace(/^www\./, ""));
  // Moved to another site on a builder (madquick9.wixsite.com/church to simplehyped.wixstudio.com/church, builder
  // accuracy run 12-09-2026): it loads there, and that is still the builder's address, not a domain of their own.
  // A builder's own service names (sign-in, account, help pages) are the builder's pages, not a customer's site (second review 10).
  if (C_BUILDER.has(base) && lands !== base && !lands.startsWith("www.") && !C_BUILDER_SERVICE.test(lands.slice(0, -base.length - 1))) return;
  if (C_BUILDER_OWN.has(base)) { out.up = null; out.elsewhere = lands; return; }
  out.forwardsTo = lands.replace(/^www\./, "");
}

export async function checkWebsite(domain, fetcher, now, opts) {
  opts = opts || {};
  let url = String(opts.website || "").trim() || "https://" + domain + "/";
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  if (!/^https?:\/\/[^\/]+\//i.test(url)) url += "/";
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return { status: "unknown", reason: "bad url" }; }
  const out = { url, problems: [], notices: [] };
  // This Worker serves whiteconsulting.org and can't fetch its own zone: the live free check said
  // "whiteconsulting.org didn't load just now" while it was loading (go-live smoke test 12-09-2026). Nothing is said.
  if (C_SELF_HOST.test(host)) { out.up = null; out.self = true; out.status = "unknown"; return out; }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), C_TIMEOUT_MS);
  try {
    const res = await fetcher(url, { redirect: "follow", signal: ctl.signal, headers: { "user-agent": "WhiteConsultingMonthlyCheck/1.0 (+https://www.whiteconsulting.org)" } });
    out.httpStatus = res.status;
    if (res.status === 525 || res.status === 526) { out.up = true; out.problems.push("CERT_INVALID"); }
    else out.up = res.status < 500;
    if (opts.builder) builderLanding(out, res, url, host);
    try { if (opts.builder && res.body && typeof res.body.cancel === "function") res.body.cancel(); } catch {}
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/certificate|ssl|tls/i.test(msg)) { out.up = true; out.problems.push("CERT_INVALID"); }
    else { out.up = false; out.error = msg; out.timedOut = ctl.signal.aborted; }
  } finally {
    clearTimeout(timer);
  }
  // https doesn't answer at all, but the plain address loads: browsers warn before opening it (Chrome 154, October
  // 2026, asks before any public site without HTTPS), so it is the security warning, not a site that is down
  // (accuracy run 12-08-2026).
  // A builder address always answers on https, so a failed secure fetch is never retried on plain http, where the
  // builder rules would be skipped (second review 9).
  if (out.up === false && out.httpStatus === undefined && /^https:/i.test(url) && !opts.builder) {
    const ctl2 = new AbortController();
    const t2 = setTimeout(() => ctl2.abort(), C_TIMEOUT_MS);
    try {
      const plain = await fetcher(url.replace(/^https:/i, "http:"), { redirect: "follow", signal: ctl2.signal, headers: { "user-agent": "WhiteConsultingMonthlyCheck/1.0 (+https://www.whiteconsulting.org)" } });
      // Only when the plain address stays on this site. One that goes elsewhere (a registrar's suspension page, a
      // new name) can't be described truthfully either way, so nothing is said (second accuracy run, 12-09-2026).
      let lands = "";
      try { lands = new URL(plain.url || url.replace(/^https:/i, "http:")).hostname.toLowerCase(); } catch {}
      const bare = (h) => h.replace(/^www\./, "");
      const same = lands && (bare(lands) === bare(host) || bare(lands).endsWith("." + bare(host)) || bare(host).endsWith("." + bare(lands)));
      // Forwarded on to a working https page: the secure address answered this time, so it is up (go-live review).
      let endsHttps = false;
      try { endsHttps = new URL(plain.url || "").protocol === "https:"; } catch {}
      if (plain.status < 500 && same && endsHttps) { out.up = true; out.retried = true; }
      else if (plain.status < 500 && same) { out.up = true; out.httpOnly = true; out.problems.push("CERT_INVALID"); }
      else if (plain.status < 500) { out.up = null; out.elsewhere = bare(lands); }
      else out.timedOut = false;   // the server answered with an error page: that is down, not slow
      try { if (plain.body && typeof plain.body.cancel === "function") plain.body.cancel(); } catch {}
    } catch {
      if (!ctl2.signal.aborted) out.timedOut = false;
    } finally { clearTimeout(t2); }
  }
  // No answer at all within the wait is a slow site as often as a down one (second accuracy run, 12-09-2026: a site
  // that loads in 21 seconds was called down), so nothing is said. Down needs an answer: an error page, a refused
  // connection or a name that doesn't resolve.
  if (out.up === false && out.timedOut) { out.up = null; out.slow = true; }
  if (out.up === false) out.problems.push("SITE_DOWN");

  // A builder address's certificate is the builder's to renew: nothing is said about it.
  if (/^https:/i.test(url) && !out.httpOnly && out.up !== null && !opts.builder) {
    const c = await certExpiry(host, fetcher, now, opts.certKey);
    if (c.keyRejected) out.certKey = "rejected";
    if (c.expires) {
      out.certExpires = dayOf(c.expires);
      out.certDaysLeft = daysLeft(c.expires, now);
      if ((C_CERT_WARN || opts.certWarn === true) && out.certDaysLeft <= C_CERT_DAYS && !c.shortLived && !out.problems.includes("CERT_INVALID")) out.problems.push("CERT_EXPIRING");
    } else out.certExpires = "";   // unknown: the email then says only that the secure connection works
  }

  out.status = out.up === null ? "unknown" : out.problems.includes("SITE_DOWN") ? "down" : out.problems.length ? "fix" : "ok";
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
export async function runChecks(sub, fetcher, nowMs, opts) {
  sub = sub || {};
  const certKey = String((opts && opts.certKey) || "");
  const now = nowMs || Date.now();
  const f = fetcher || ((u, o) => fetch(u, o));
  const entry = cleanEntry(sub.domain);
  if (entry.flag === "invalid") return { error: "invalid domain" };
  // A social page or a site builder's address is never checked as the subscriber's site: its domain and email are
  // the platform's, and the email would say "I checked google.com" (go-live review 12-09-2026, D134 item 4).
  // Confirmed still releases an email-address entry, whose domain is the organization's own.
  // D134 item 12 (12-09-2026): a builder address the subscriber ticked "covers my website only" for is checked as a
  // website only, at its full address, and named by that address, never by the builder's domain.
  if (entry.flag && (!sub.confirmed || entry.flag === "social" || entry.flag === "builderhome")) return { hold: entry.flag, entry: entry.website };
  const builder = entry.flag === "builder";
  const domain = builder ? entry.website : entry.domain;
  const website = builder ? entry.website : String(sub.website || "").trim() || entry.website;
  const platform = builder;
  const na = { status: "na", problems: [], notices: [] };
  let [d, e, w] = await Promise.all([
    platform ? na : checkDomain(domain, f, now),
    platform ? na : checkEmail(domain, f, sub),
    checkWebsite(domain, f, now, Object.assign({}, sub, { website, certKey, certWarn: !!(opts && opts.certWarn), builder })),
  ]);
  // A bare domain that doesn't load or shows a certificate error is tried at www before anything is reported:
  // many sites only answer there (registrar forwarding without HTTPS on the bare name).
  let site = website;
  const bad = (x) => !!x.elsewhere || !!x.slow || (x.problems || []).some((c) => c === "SITE_DOWN" || c === "CERT_INVALID");
  if (!platform && !sub.website && site === domain && bad(w)) {
    const w2 = await checkWebsite(domain, f, now, Object.assign({}, sub, { website: "www." + domain, certKey, certWarn: !!(opts && opts.certWarn) }));
    if (!bad(w2)) { w = w2; site = "www." + domain; }
  }
  const items = { domain: d, email: e, website: w };
  const problems = [], notices = [];
  for (const k of Object.keys(items)) {
    for (const code of items[k].problems || []) problems.push({ item: k, code });
    for (const code of items[k].notices || []) notices.push({ item: k, code });
  }
  const unknown = Object.keys(items).filter((k) => items[k].status === "unknown");
  const out = { domain, website: site, checkedAt: new Date(now).toISOString(), items, problems, notices, unknown, allClear: problems.length === 0 };
  if (builder) { out.builder = entry.builder || builderName(entry.website) || ""; if (w.forwardsTo) out.forwardsTo = w.forwardsTo; }
  // The profile (T176, D132): calm lines for the welcome and monthly emails, asked for with opts.profile. It never adds
  // a problem or a notice, so it cannot change what is held, alerted or counted.
  // The subscriber's email address is at another domain of theirs (T176): check that domain's email records too.
  const also = opts && opts.profile && opts.emailDomain ? cleanDomain(opts.emailDomain) : "";
  if (also && also !== domain && !platform) {
    try { out.emailAlso = Object.assign({ domain: also }, await checkEmail(also, f, {})); } catch { out.emailAlso = { domain: also, status: "unknown" }; }
  }
  if (opts && opts.profile && !platform) {
    try {
      out.profile = await runProfile({ domain, website: site, registrar: d.registrar, nameservers: d.nameservers,
        mx: e.mxHosts, spfRecord: e.spfRecord, dmarcPolicy: e.dmarcPolicy, wpLatest: opts.wpLatest }, f,
        Number(new Date(now).toISOString().slice(0, 4)));
    } catch (err) {
      out.profile = { error: String((err && err.message) || err) };
    }
  }
  return out;
}
