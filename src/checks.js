// Monthly check engine (T127, D072, D110, D111). Checks one client's domain, email security and website,
// using only public lookups, and reports what needs attention against Jared's thresholds:
//   - domain: registration expires within 60 days, or the domain is not locked against transfers
//   - email: SPF or DMARC missing (or more than one SPF record); DKIM missing when the email provider is known
//   - website: down (layer 3 confirms with a second check an hour later), security certificate invalid,
//     or the newest certificate expires within 30 days
// A lookup that fails is reported as "unknown", never as a problem, so a bad day at a lookup service
// cannot send a client a false alarm.
//
// Sources (all public, no keys): RDAP for the domain (registry servers for .com, .net and .org, rdap.org
// for the rest), Google's DNS-over-HTTPS JSON API for DNS records, the client's website itself, and
// Cert Spotter's public certificate transparency API for the certificate expiry date.
//
// No Worker route calls this for arbitrary domains yet; /checks/test runs it for an allowlist of test domains.
// Known limit: a Worker cannot fetch a website on its own Cloudflare zone (whiteconsulting.org answers 522
// from here), so Jared's own domain shows as down in a test run; client domains are on other zones.

export const C_DOMAIN_DAYS = 60;
export const C_CERT_DAYS = 30;
const C_TIMEOUT_MS = 10000;
const C_RDAP = {
  com: "https://rdap.verisign.com/com/v1/domain/",
  net: "https://rdap.verisign.com/net/v1/domain/",
  org: "https://rdap.publicinterestregistry.org/rdap/domain/",
};
const C_DKIM_SELECTORS = { google: ["google"], microsoft: ["selector1", "selector2"] };

/** Lowercase host name without scheme, path, port or trailing dot; "" if it does not look like a domain. */
export function cleanDomain(v) {
  let d = String(v == null ? "" : v).trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, "").replace(/[\/?#].*$/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  if (d.startsWith("www.")) d = d.slice(4);
  return /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d) ? d : "";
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
  const problems = [];
  if (left !== null && left < C_DOMAIN_DAYS) problems.push("DOMAIN_EXPIRING");
  if (locked === false) problems.push("DOMAIN_UNLOCKED");
  return { status: problems.length ? "fix" : expires ? "ok" : "unknown", expires, daysLeft: left, locked, problems };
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
  const out = { problems: [] };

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

  // The provider comes from the sign-up record (D111 item 6); the MX lookup is only a fallback.
  const detected = mxQ.error ? "" : providerFromMx(mxQ.records.map((m) => m.split(/\s+/).pop()));
  out.provider = opts.provider || detected || "unknown";
  const selectors = opts.dkimSelector ? [opts.dkimSelector] : C_DKIM_SELECTORS[out.provider] || [];
  if (!selectors.length) out.dkim = "skipped";
  else {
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
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return { status: "unknown", reason: "bad url" }; }
  const out = { url, problems: [] };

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
 * sub: { domain, website?, provider?: "google"|"microsoft"|"other", dkimSelector? }
 * Returns { domain, checkedAt, items: { domain, email, website }, problems: [{ item, code }], allClear }.
 */
export async function runChecks(sub, fetcher, nowMs) {
  const now = nowMs || Date.now();
  const f = fetcher || ((u, o) => fetch(u, o));
  const domain = cleanDomain(sub && sub.domain);
  if (!domain) return { error: "invalid domain" };
  const [d, e, w] = await Promise.all([
    checkDomain(domain, f, now),
    checkEmail(domain, f, sub),
    checkWebsite(domain, f, now, sub),
  ]);
  const items = { domain: d, email: e, website: w };
  const problems = [];
  for (const k of Object.keys(items)) for (const code of items[k].problems || []) problems.push({ item: k, code });
  const unknown = Object.keys(items).filter((k) => items[k].status === "unknown");
  return { domain, checkedAt: new Date(now).toISOString(), items, problems, unknown, allClear: problems.length === 0 };
}
