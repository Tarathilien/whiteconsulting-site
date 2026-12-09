// Monthly Tech Checkup profile (T176, D132): the calm lines under "More from this month's checks".
// Nothing here is a problem or an alert. It answers, from public sources only:
//   - where the organization's tech lives: who the domain is registered with, who runs its DNS, who handles its email,
//     and what the website is built on (the T114 script compares this month with last month for the change watch);
//   - whether a WordPress site runs an old version (two or more major releases behind WordPress's own current version);
//   - home page basics: hidden from Google, the plain http address not forwarding to https, an old copyright year,
//     no privacy policy link, whether AI companies' crawlers are allowed, and up to 15 same-site links for /checks/links;
//   - SPF set to allow any sender (+all), or needing more than 10 DNS lookups (receivers then ignore it).
// Each lookup that fails gives null ("couldn't confirm"), never a finding, the same rule as checks.js.
// Subrequests: the page, the http address, robots.txt, at most one NS lookup, at most 10 SPF lookups, and for
// WordPress at most the feed and WordPress's version service: about 16 worst case, on top of checks.js's 10 to 14,
// so one call stays under the free plan's 50.

const P_TIMEOUT_MS = 10000;
const P_MAX_BODY = 1572864;         // read at most 1.5 MB of the home page (site builders put the footer past 300 KB; accuracy run 12-08-2026)
const P_MAX_LINKS = 15;
const P_SPF_LOOKUP_LIMIT = 10;      // RFC 7208: more than 10 DNS-querying terms makes SPF fail (permerror)
const P_UA = "WhiteConsultingMonthlyCheck/1.0 (+https://www.whiteconsulting.org)";
export const P_AI_AGENTS = ["gptbot", "claudebot", "anthropic-ai", "ccbot", "google-extended", "perplexitybot", "bytespider", "applebot-extended"];

const DNS_HOSTS = [
  [/\.ns\.cloudflare\.com$/, "Cloudflare"], [/\.bdm\.microsoftonline\.com$/, "Microsoft 365"], [/\.dnsowl\.com$/, "NameSilo"], [/\.domaincontrol\.com$/, "GoDaddy"], [/\.registrar-servers\.com$/, "Namecheap"],
  [/\.googledomains\.com$/, "Squarespace Domains"], [/squarespacedns\.com$|\.squarespace\.com$/, "Squarespace"],
  [/\.awsdns-\d+\./, "Amazon Route 53"], [/\.azure-dns\./, "Microsoft Azure"], [/\.wixdns\.net$/, "Wix"],
  [/\.nsone\.net$/, "NS1"], [/\.dnsimple\.com$/, "DNSimple"], [/\.bluehost\.com$/, "Bluehost"], [/\.hostgator\.com$/, "HostGator"],
  [/\.siteground\.net$/, "SiteGround"], [/\.dreamhost\.com$/, "DreamHost"], [/\.name-services\.com$/, "Enom"],
  [/\.worldnic\.com$|\.networksolutions\.com$/, "Network Solutions"], [/\.ui-dns\.(com|org|biz|de)$|\.ionos\./, "IONOS"],
  [/\.hover\.com$/, "Hover"], [/\.digitalocean\.com$/, "DigitalOcean"], [/\.vercel-dns\.com$/, "Vercel"],
  [/\.dnsmadeeasy\.com$/, "DNS Made Easy"], [/\.hostinger\.com$|\.dns-parking\.com$/, "Hostinger"], [/\.inmotionhosting\.com$/, "InMotion Hosting"],
  [/\.a2hosting\.com$/, "A2 Hosting"], [/\.squarespace-dns\.com$/, "Squarespace"], [/\.porkbun\.com$/, "Porkbun"],
  [/\.nexcess\.net$/, "Nexcess"], [/\.afternic\.com$/, "Afternic"], [/\.wpengine\.com$/, "WP Engine"], [/\.kinsta\.cloud$/, "Kinsta"],
];
const MAIL_HOSTS = [
  [/(^|\.)(google\.com|googlemail\.com)$/, "Google Workspace"], [/mail\.protection\.outlook\.com$/, "Microsoft 365"],
  [/\.zoho\.(com|eu|in)$/, "Zoho Mail"], [/\.protonmail\.ch$/, "Proton Mail"], [/\.secureserver\.net$/, "GoDaddy email"],
  [/\.privateemail\.com$/, "Namecheap email"], [/\.mimecast\.com$/, "Mimecast"], [/\.pphosted\.com$/, "Proofpoint"],
  [/\.barracudanetworks\.com$/, "Barracuda"], [/\.messagingengine\.com$/, "Fastmail"], [/\.icloud\.com$/, "iCloud Mail"],
  [/\.yahoodns\.net$/, "Yahoo Mail"], [/\.ionos\.(com|de)$|\.1and1\./, "IONOS email"], [/\.hostedemail\.com$/, "Tucows email"],
  [/\.arsmtp\.com$/, "AppRiver email filtering"], [/\.emailsrvr\.com$/, "Rackspace email"],
  [/^eforward\d*\.registrar-servers\.com$/, "Namecheap email forwarding"], [/\.ppe-hosted\.com$/, "Proofpoint Essentials"], [/\.iphmx\.com$/, "Cisco Secure Email"], [/\.reflexion\.net$/, "Sophos email filtering"],
];
// Hosted builders keep their own software updated: the software line says so instead of naming a version.
const BUILDERS = new Set(["Wix", "Squarespace", "Shopify", "Webflow", "GoDaddy Website Builder", "Weebly", "Duda", "Google Sites"]);

function hostOnly(h) { return String(h || "").toLowerCase().replace(/\.$/, ""); }
function baseDomain(h) {
  const parts = hostOnly(h).split(".").filter(Boolean);
  const n = parts.length > 2 && /^(co|com|org|net|gov|ac)$/.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2 ? 3 : 2;
  return parts.slice(-n).join(".") || null;
}

/** Who runs the DNS, by nameserver: a familiar name, else the nameservers' own domain. null when unknown. */
export function dnsHostName(ns) {
  const list = (ns || []).map(hostOnly).filter(Boolean).sort();   // a stable order (go-live review 12-09-2026)
  return list.length ? nameFrom(DNS_HOSTS, list) || baseDomain(list[0]) : null;
}

/** Who handles the email, by MX host: a familiar name, else the mail servers' own domain; "none" with no MX; null unknown. */
export function mailHostName(mx) {
  if (mx === null || mx === undefined) return null;
  // "localhost" or a null MX is a parked domain's way of saying it takes no email (second accuracy run, 12-09-2026).
  // The preferred server (lowest number), then alphabetical, so the order DNS answers in never reads as a change.
  const list = mx.map((h) => String(h || "").trim().split(/\s+/)).map((p) => ({ pr: p.length > 1 ? Number(p[0]) || 0 : 0, h: hostOnly(p[p.length - 1]) }))
    .filter((x) => x.h && x.h !== "localhost" && x.h !== ".").sort((a, b) => a.pr - b.pr || (a.h < b.h ? -1 : a.h > b.h ? 1 : 0)).map((x) => x.h);
  if (!list.length) return "none";
  return nameFrom(MAIL_HOSTS, list) || baseDomain(list[0]);
}

export function nameFrom(table, hosts) {
  for (const h of (hosts || []).map(hostOnly)) {
    for (const [re, name] of table) if (re.test(h)) return name;
  }
  return null;
}

/** The registrar's name from an RDAP reply: the entity with the registrar role, its vCard "fn". */
export function registrarFromRdap(rdap) {
  const ents = (rdap && rdap.entities) || [];
  for (const e of ents) {
    if (!(e.roles || []).map((r) => String(r).toLowerCase()).includes("registrar")) continue;
    const card = (e.vcardArray && e.vcardArray[1]) || [];
    const fn = card.find((x) => Array.isArray(x) && x[0] === "fn");
    if (fn && fn[3]) return cleanRegistrar(String(fn[3]));
    if (e.handle) return null;
  }
  return null;
}

// Registrars publish legal names ("GoDaddy.com, LLC"); the email shows the familiar one.
function cleanRegistrar(n) {
  const known = [[/godaddy/i, "GoDaddy"], [/namecheap/i, "Namecheap"], [/squarespace/i, "Squarespace"], [/google/i, "Google"],
    [/network solutions/i, "Network Solutions"], [/tucows/i, "Tucows"], [/enom/i, "Enom"], [/cloudflare/i, "Cloudflare"],
    [/wix/i, "Wix"], [/ionos|1&1/i, "IONOS"], [/hostinger/i, "Hostinger"], [/porkbun/i, "Porkbun"], [/name\.com/i, "Name.com"],
    [/dynadot/i, "Dynadot"], [/hover/i, "Hover"], [/register\.com/i, "Register.com"], [/amazon/i, "Amazon"], [/bluehost|fastdomain/i, "Bluehost"]];
  for (const [re, name] of known) if (re.test(n)) return name;
  // Some registrars add an account number ("Sav.com, LLC - 31"); it is dropped first.
  return n.replace(/\s+-\s+\d+$/, "").replace(/,?\s*(llc|inc\.?|ltd\.?|corp\.?|corporation|limited)\.?$/i, "").trim() || null;
}

export function nameserversFromRdap(rdap) {
  return ((rdap && rdap.nameservers) || []).map((n) => hostOnly(n.ldhName || n.unicodeName)).filter(Boolean);
}

/** What the website is built on, from the response headers and the page itself. */
export function platformFrom(headers, html) {
  html = String(html || "").slice(0, 300000);   // the signs are in the page head; a long page would only cost time
  const h = (k) => String((headers && headers[k]) || "").toLowerCase();
  const gen = generator(html).toLowerCase();
  const has = (s) => html.includes(s);
  if (gen.includes("wordpress") || has("/wp-content/") || has("/wp-includes/")) return "WordPress";
  if (h("x-wix-request-id") || gen.includes("wix.com") || has("static.wixstatic.com")) return "Wix";
  if (has("static1.squarespace.com") || has("squarespace-cdn.com") || gen.includes("squarespace")) return "Squarespace";
  if (h("x-shopify-stage") || h("x-shopid") || has("cdn.shopify.com")) return "Shopify";
  if (has("data-wf-site") || gen.includes("webflow")) return "Webflow";
  if (gen.includes("go daddy") || gen.includes("godaddy") || has("img1.wsimg.com")) return "GoDaddy Website Builder";
  if (has("editmysite.com") || gen.includes("weebly")) return "Weebly";
  if (has("multiscreensite.com") || has("dudaone")) return "Duda";
  if (gen.includes("drupal") || h("x-generator").includes("drupal")) return "Drupal";
  if (gen.includes("joomla")) return "Joomla";
  if (gen.includes("ghost")) return "Ghost";
  if (has("sites.google.com") || gen.includes("google sites")) return "Google Sites";
  return null;
}

export function generator(html) {
  const m = String(html || "").match(/<meta\b[^>]*\bname\s*=\s*["']generator["'][^>]*>/i);
  if (!m) return "";
  const c = m[0].match(/\bcontent\s*=\s*["']([^"']*)["']/i);
  return c ? c[1] : "";
}

/** WordPress version from the generator tag ("WordPress 6.4.3") or a feed's <generator>...?v=6.4.3</generator>. */
export function wpVersionFrom(text) {
  const g = generator(text).match(/wordpress\s*([0-9]+(?:\.[0-9]+){1,2})/i);
  if (g) return g[1];
  const f = String(text || "").match(/<generator>\s*https?:\/\/wordpress\.org\/\?v=([0-9]+(?:\.[0-9]+){1,2})\s*<\/generator>/i);
  return f ? f[1] : null;
}

/** Major releases between a version and the current one: 6.4 to 7.2 is 8 (WordPress majors are x.y, y from 0 to 9). */
export function wpMajorsBehind(version, latest) {
  const p = (v) => String(v || "").split(".").map(Number);
  const [a, b] = p(version), [c, d] = p(latest);
  if (![a, b, c, d].every(Number.isFinite)) return null;
  return Math.max(0, (c * 10 + d) - (a * 10 + b));
}

/** Home page basics from the headers and the page. links: up to 15 same-site page links for /checks/links. */
export function homeBasics(headers, html, pageUrl, year) {
  html = withoutScripts(html);
  // Only a rule for every crawler or for Google counts (go-live review 12-09-2026: another crawler's header, or a
  // commented-out tag, was read as "tells Google not to list it").
  const noindex = robotsHeaderNoindex((headers && headers["x-robots-tag"]) || "") ||
    (String(html).match(/<meta\b[^>]*\bname\s*=\s*["'](?:robots|googlebot)["'][^>]*>/gi) || []).some((t) => /content\s*=\s*["'][^"']*\b(noindex|none)\b/i.test(t));
  let copyrightYear = null;
  const re = /(?:©|&copy;|&#169;|&#xa9;|copyright)[^<]{0,60}?((?:19|20)\d{2})(?:\s*(?:-|–|&ndash;|to)\s*((?:19|20)\d{2}))?/gi;
  let m;
  while ((m = re.exec(html))) {
    const y = Number(m[2] || m[1]);
    if (y <= year + 1 && (copyrightYear === null || y > copyrightYear)) copyrightYear = y;
  }
  const privacyLink = /<a\b[^>]*\bhref\s*=\s*["'][^"']*privacy[^"']*["']/i.test(html) || /<a\b[^>]*>[^<]{0,80}privacy/i.test(html);
  const links = sameSiteLinks(html, pageUrl);
  // A page that is an empty shell filled in by script, or a parking lander, has nothing to judge: no privacy or
  // copyright line is drawn from it (accuracy run 12-08-2026: 3 of 20 sites).
  const thinText = () => html.replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim().length < 200;
  if (!links.length && thinText()) return { noindex, copyrightYear: null, copyrightOld: false, privacyLink: null, links, thin: true };
  return { noindex, copyrightYear, copyrightOld: copyrightYear !== null && copyrightYear <= year - 2, privacyLink, links };
}

/** The page without <script>, <style>, <noscript> and <template> blocks: site builders put most of a page in scripts. */
const P_ROBOTS_DIRECTIVES = new Set(["all", "noindex", "nofollow", "none", "noarchive", "nosnippet", "notranslate", "noimageindex",
  "unavailable_after", "max-snippet", "max-image-preview", "max-video-preview", "indexifembedded", "nocache", "noodp", "noydir"]);
/** true when an X-Robots-Tag header says noindex (or none) for every crawler or for googlebot. */
export function robotsHeaderNoindex(value) {
  let bot = null, hit = false;
  for (const raw of String(value || "").toLowerCase().split(",")) {
    let t = raw.trim();
    const m = t.match(/^([a-z0-9_-]+)\s*:\s*(.*)$/);
    if (m && !P_ROBOTS_DIRECTIVES.has(m[1])) { bot = m[1]; t = m[2]; }
    if (/\b(noindex|none)\b/.test(t) && (bot === null || bot === "googlebot")) hit = true;
  }
  return hit;
}

export function withoutScripts(html) {
  html = String(html || "");
  const open = /<(script|style|noscript|template)\b/gi;
  const closers = { script: /<\/script\s*>/gi, style: /<\/style\s*>/gi, noscript: /<\/noscript\s*>/gi, template: /<\/template\s*>/gi };
  const parts = [];
  let i = 0, m;
  while ((m = open.exec(html))) {
    parts.push(html.slice(i, m.index));
    const close = closers[m[1].toLowerCase()];
    close.lastIndex = open.lastIndex;
    const c = close.exec(html);
    if (!c) { i = html.length; break; }
    i = open.lastIndex = c.index + c[0].length;
  }
  if (i < html.length) parts.push(html.slice(i));
  // HTML comments too: a commented-out tag is not on the page (go-live review 12-09-2026).
  return parts.join("").replace(/<!--[\s\S]*?-->/g, "");
}

export function sameSiteLinks(html, pageUrl) {
  let base;
  try { base = new URL(pageUrl); } catch { return []; }
  const bare = (h) => h.replace(/^www\./, "");
  const out = [], seen = new Set([base.pathname + base.search]);
  const re = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) && out.length < P_MAX_LINKS) {
    const raw = m[1].trim();
    if (raw.length > 300) continue;   // keeps the stored first look small (go-live review 12-09-2026)
    if (!raw || raw.startsWith("#") || /^(mailto|tel|javascript|sms|data):/i.test(raw)) continue;
    // A link built by script ("+slink+", "{{href}}", "${url}") is not a real address (accuracy run 12-08-2026).
    if (/\{\{|\}\}|\$\{|%7b%7b|%7d%7d|^\+|\+$|["']\s*\+|\+\s*["']/i.test(raw)) continue;
    // Cloudflare's email protection rewrites mailto links to /cdn-cgi/l/email-protection, which only works with script.
    if (/\/cdn-cgi\//i.test(raw)) continue;
    let u;
    try { u = new URL(raw.replace(/&amp;/g, "&"), base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || bare(u.hostname.toLowerCase()) !== bare(base.hostname.toLowerCase())) continue;
    if (/\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|pptx?|mp4|mp3)$/i.test(u.pathname)) continue;
    const key = u.pathname + u.search;
    if (seen.has(key)) continue;
    seen.add(key);
    u.hash = "";
    out.push(u.toString());
  }
  return out;
}

/** true when at least one AI company's crawler may read the site; robots.txt rules group by user agent. */
// true when every AI crawler on the list may read the site, false when none may, null when some may: the email's line
// ("allows AI companies' crawlers") would mislead a site that already blocks some (second accuracy run, 12-09-2026).
export function aiCrawlersAllowed(robots) {
  const blocked = P_AI_AGENTS.filter((a) => robotsBlocks(robots, a)).length;
  return blocked === 0 ? true : blocked === P_AI_AGENTS.length ? false : null;
}

/** true when robots.txt keeps this crawler off the whole site. */
export function robotsBlocks(robots, agent) {
  const groups = [];
  let cur = null, lastWasAgent = false;
  for (const line of String(robots || "").split(/\r?\n/)) {
    const m = line.replace(/#.*$/, "").trim().match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === "user-agent") {
      if (!lastWasAgent) { cur = { agents: [], disallowAll: false }; groups.push(cur); }
      cur.agents.push(v.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && k === "disallow" && v === "/") cur.disallowAll = true;
    }
  }
  // An agent with its own group follows only that group; otherwise the * group applies.
  const own = groups.filter((g) => g.agents.includes(agent));
  if (own.length) return own.some((g) => g.disallowAll);
  return groups.some((g) => g.agents.includes("*") && g.disallowAll);
}

// ---------- fetching ----------

async function timed(fetcher, url, init) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), P_TIMEOUT_MS);
  try { return await fetcher(url, Object.assign({ signal: ctl.signal }, init || {})); }
  finally { clearTimeout(t); }
}

async function readText(res) {
  if (!res) return "";
  try {
    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader(), dec = new TextDecoder();
      let s = "";
      while (s.length < P_MAX_BODY) {
        const { done, value } = await reader.read();
        if (done) break;
        s += dec.decode(value, { stream: true });
      }
      try { reader.cancel(); } catch {}
      return s.slice(0, P_MAX_BODY);
    }
    if (typeof res.text === "function") return String(await res.text()).slice(0, P_MAX_BODY);
  } catch {}
  return "";
}

function headerObj(res) {
  const o = {};
  if (res && res.headers && typeof res.headers.forEach === "function") res.headers.forEach((v, k) => { o[String(k).toLowerCase()] = v; });
  else if (res && res.headers && typeof res.headers === "object") for (const k of Object.keys(res.headers)) o[k.toLowerCase()] = res.headers[k];
  return o;
}

async function dnsTxt(fetcher, name, type) {
  try {
    const res = await timed(fetcher, "https://dns.google/resolve?name=" + encodeURIComponent(name) + "&type=" + type, { headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const j = await res.json();
    if (j.Status === 3) return [];
    if (j.Status !== 0) return null;
    const want = { TXT: 16, NS: 2 }[type];
    return (j.Answer || []).filter((a) => a.type === want).map((a) => {
      let s = String(a.data || "").trim();
      if (s.startsWith('"')) s = s.replace(/^"|"$/g, "").split(/"\s*"/).join("");
      return s;
    });
  } catch { return null; }
}

/** SPF: +all (any server may send as you) and the number of DNS-querying terms, following include and redirect. */
export async function spfDetails(record, fetcher) {
  const plusAll = /(^|\s)\+?all(\s|$)/i.test(String(record).replace(/^v=spf1/i, ""));
  let lookups = 0, queries = 0, unknown = false;
  const seen = new Set();
  async function walk(rec, depth) {
    for (const t of String(rec).split(/\s+/).slice(1)) {
      const term = t.replace(/^[-~?+]/, "").toLowerCase();
      const inc = term.match(/^include:(.+)$/) || term.match(/^redirect=(.+)$/);
      if (/^(a|mx|ptr)(:|\/|$)/.test(term) || /^exists:/.test(term)) lookups++;
      if (!inc) continue;
      lookups++;
      if (lookups > P_SPF_LOOKUP_LIMIT || depth > 5 || seen.has(inc[1])) continue;
      seen.add(inc[1]);
      if (queries >= P_SPF_LOOKUP_LIMIT) { unknown = true; continue; }
      queries++;
      const recs = await dnsTxt(fetcher, inc[1], "TXT");
      if (recs === null) { unknown = true; continue; }
      const next = recs.find((r) => /^v=spf1(\s|$)/i.test(r));
      if (next) await walk(next, depth + 1);
    }
  }
  if (record) await walk(record, 0);
  const tooMany = lookups > P_SPF_LOOKUP_LIMIT;
  return { plusAll, lookups, tooMany, complete: !unknown || tooMany };
}

/**
 * The profile for one subscriber. Inputs from checks.js: domain, website host, rdap { registrar, nameservers },
 * mx host list, the SPF record (or ""), and the DMARC policy. year: the current year (Central time is close enough).
 * wpLatest: WordPress's current version if the caller already has it (the run fetches it once otherwise).
 */
export async function runProfile(input, fetcher, year) {
  const f = fetcher || ((u, o) => fetch(u, o));
  const site = String(input.website || input.domain);
  const pageUrl = "https://" + site + "/";
  const out = {
    registrar: input.registrar || null,
    dnsHost: null, nameservers: input.nameservers || [],
    mailHost: mailHostName(input.mx),
    platform: null, builder: false, behindCloudflare: null,
    wp: null, home: null, httpsForward: null, aiAllowed: null, spf: null,
  };

  // DNS host: from the RDAP nameservers, or one NS lookup when the registry didn't list them.
  let ns = out.nameservers;
  if (!ns.length && input.domain) { const q = await dnsTxt(f, input.domain, "NS"); ns = q ? q.map(hostOnly) : []; out.nameservers = ns; }
  out.dnsHost = dnsHostName(ns);

  const [page, plain, robots] = await Promise.all([
    timed(f, pageUrl, { redirect: "follow", headers: { "user-agent": P_UA } }).catch(() => null),
    timed(f, "http://" + site + "/", { redirect: "manual", headers: { "user-agent": P_UA } }).catch(() => null),
    timed(f, "https://" + site + "/robots.txt", { redirect: "follow", headers: { "user-agent": P_UA } }).catch(() => null),
  ]);

  // The home page has to be the subscriber's own: a page that ends on another domain (a redirect to a new name, a
  // lapsed name serving someone else's site) or a parking page is not described at all (second accuracy run,
  // 12-09-2026: 4 of 63 sites ended elsewhere and 4 were parking pages).
  const finalHost = hostOnly(String((page && page.url) || pageUrl).replace(/^https?:\/\//i, "").split(/[\/?#]/)[0]);
  const bare = (h) => String(h || "").toLowerCase().replace(/^www\./, "");
  const own = (h) => bare(h) === bare(site) || bare(h).endsWith("." + bare(site)) || bare(site).endsWith("." + bare(h));
  if (page && page.status < 400 && finalHost && !own(finalHost)) { out.offSite = bare(finalHost); try { page.body && page.body.cancel && page.body.cancel(); } catch {} }
  else if (page && page.status < 400) {
    const headers = headerObj(page), html = await readText(page);
    if (html && parkedPage(html)) out.parked = true;
    else if (html) {
      out.platform = platformFrom(headers, html);
      out.builder = BUILDERS.has(out.platform);
      out.behindCloudflare = String(headers.server || "").toLowerCase() === "cloudflare";
      out.home = homeBasics(headers, html, page.url || pageUrl, year);
      if (out.platform === "WordPress") {
        let version = wpVersionFrom(html);
        if (!version) {
          const feed = await timed(f, "https://" + site + "/feed/", { redirect: "follow", headers: { "user-agent": P_UA } }).catch(() => null);
          if (feed && feed.ok) version = wpVersionFrom(await readText(feed));
        }
        let latest = input.wpLatest || null;
        if (version && !latest) latest = await wpCurrent(f);
        const behind = version && latest ? wpMajorsBehind(version, latest) : null;
        out.wp = { version: version || null, latest, behind, outdated: behind !== null && behind >= 2 };
      }
    }
  }

  // Where the plain address ends up: http://example.org may first go to http://www.example.org, which then goes to
  // https (accuracy run 12-08-2026: 2 of 20 sites were wrongly flagged when only the first step was read).
  if (plain && !out.offSite && !out.parked) out.httpsForward = await endsSecure(f, plain, "http://" + site + "/");
  if (robots && !out.offSite && !out.parked) {
    if (robots.status === 404) { out.aiAllowed = true; out.robotsRead = true; out.googleBlocked = false; }
    else if (robots.ok) {
      const txt = await readText(robots);
      out.aiAllowed = aiCrawlersAllowed(txt);
      // The calm home page line says Google can find the site, so it needs robots.txt read and Google allowed.
      out.robotsRead = true;
      out.googleBlocked = robotsBlocks(txt, "googlebot");
    }
  }
  if (input.spfRecord) out.spf = await spfDetails(input.spfRecord, f);
  else if (input.spfRecord === "") out.spf = { plusAll: false, lookups: 0, tooMany: false, complete: true, missing: true };
  out.dmarcPolicy = input.dmarcPolicy || null;
  return out;
}

/** A registrar or marketplace parking page, or the script-only lander they use. */
export function parkedPage(html) {
  const h = String(html || "").slice(0, 200000).toLowerCase();
  return /this domain (is|has been|may be) (parked|registered|for sale)|domain (is|may be) for sale|buy this domain|parked free of charge|is parked (free|with)|sedoparking\.com|parkingcrew|bodis\.com|above\.com\/marketplace|dan\.com\/buy|afternic\.com\/forsale|window\.location\.href\s*=\s*["']\/lander/.test(h);
}

/** true when a plain-address answer, followed through up to 5 redirects, ends on https; false when it ends on an http page. */
async function endsSecure(f, res, url) {
  const start = url;
  for (let hop = 0; hop < 6 && res; hop++) {
    const loc = String((res.headers && (typeof res.headers.get === "function" ? res.headers.get("location") : res.headers.location)) || "");
    if (res.status >= 300 && res.status < 400) {
      if (!loc) return null;
      let next;
      try { next = new URL(loc, url).toString(); } catch { return null; }
      if (/^https:\/\//i.test(next)) return true;
      url = next;
      res = await timed(f, url, { redirect: "manual", headers: { "user-agent": P_UA } }).catch(() => null);
      continue;
    }
    if (res.status >= 300) return null;
    // Ending on another domain's plain page (a registrar's suspension page, a parking lander) says nothing about this
    // site's forwarding (second accuracy run, 12-09-2026).
    let first = "", last = "";
    try { first = new URL(start).hostname.toLowerCase().replace(/^www\./, ""); last = new URL(res.url || url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
    return last === first || last.endsWith("." + first) || first.endsWith("." + last) ? false : null;
  }
  return null;
}

export async function wpCurrent(fetcher) {
  try {
    const res = await timed(fetcher || ((u, o) => fetch(u, o)), "https://api.wordpress.org/core/version-check/1.7/", { headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const j = await res.json();
    const o = (j.offers || [])[0];
    return o ? String(o.current || o.version || "") || null : null;
  } catch { return null; }
}

/** /checks/links: which of up to 15 same-site links answer 404 or 410. A block, timeout or other error is never "broken". */
export async function brokenLinks(links, fetcher) {
  const f = fetcher || ((u, o) => fetch(u, o));
  const list = (links || []).slice(0, P_MAX_LINKS);
  const broken = [];
  let i = 0, unsure = 0;
  async function worker() {
    while (i < list.length) {
      const u = list[i++];
      try {
        const res = await timed(f, u, { redirect: "follow", headers: { "user-agent": P_UA } });
        if (res.status === 404 || res.status === 410) broken.push(u);
        else if (res.status >= 400) unsure++;   // refused or erroring: neither broken nor known to work
        try { if (res.body && typeof res.body.cancel === "function") res.body.cancel(); } catch {}
      } catch { unsure++; }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker(), worker()]);
  // "The links I checked all work" needs every link to have loaded (go-live review 12-09-2026).
  return { checked: list.length, broken: list.filter((u) => broken.includes(u)), unsure };
}
