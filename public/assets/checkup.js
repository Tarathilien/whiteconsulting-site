// /checkup (T176, D132): the free check. Wording from the approved mockup (Checkup page mockup.html, 12-08-2026);
// states the mockup didn't show use the approved checkup email rows. Nothing typed here is stored.
(function () {
  "use strict";
  var SITEKEY = "0x4AAAAAAGYZRKn5LQROWo-6";
  var TS_JS = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  var form = document.getElementById("fc-form"), out = document.getElementById("fc-out");
  var input = document.getElementById("site"), go = document.getElementById("fc-go"), tsBox = document.getElementById("fc-ts");
  if (!form || !out || !input) return;
  var token = "", widget = null, busy = false;
  // Where the visitor came from (web, card, day90, decline, assess, services, footer), passed on to Stripe for the sign-up alert.
  var SOURCE = (function () { try { var v = new URLSearchParams(location.search).get("s") || ""; return /^(card|day90|decline|assess|services|footer)$/.test(v) ? v : ""; } catch (e) { return ""; } })();

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function mdy(iso) { var d = String(iso || "").slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(5, 7) + "-" + d.slice(8, 10) + "-" + d.slice(0, 4) : ""; }

  function loadTs(cb) {
    if (window.turnstile) { cb(); return; }
    var s = document.createElement("script");
    s.src = TS_JS; s.async = true; s.onload = cb;
    document.head.appendChild(s);
  }
  function renderTs() {
    loadTs(function () {
      if (!window.turnstile || !tsBox) return;
      if (widget !== null) { try { window.turnstile.remove(widget); } catch (e) {} widget = null; }
      token = "";
      widget = window.turnstile.render(tsBox, {
        sitekey: SITEKEY, size: "flexible", action: "checkup",
        theme: document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark",
        callback: function (t) { token = t; }, "expired-callback": function () { token = ""; }, "error-callback": function () { token = ""; }
      });
    });
  }
  input.addEventListener("focus", function () { if (widget === null) renderTs(); }, { once: true });

  // T183: the sample month beside the form is open in the page (so it shows without script) and folded on phones.
  // Widening a narrow window (a tablet turned sideways) opens it again, because wide screens hide its toggle
  // (Fable review 12-09-2026).
  var sample = document.getElementById("fc-sample");
  if (sample && window.matchMedia) {
    var wide = window.matchMedia("(min-width: 901px)");
    if (!wide.matches) sample.open = false;
    var reopen = function (e) { if (e.matches) sample.open = true; };
    if (wide.addEventListener) wide.addEventListener("change", reopen); else if (wide.addListener) wide.addListener(reopen);
  }

  // T183 (D139 item 3): every result also points to the free assessment, which sees what a public check can't.
  var ASSESS = "/?src=checkup#journey-section";
  var BRIDGE_NOT_READY = ' Not ready for that? My <a href="' + ASSESS + '">free 8-minute assessment</a> shows where else you stand.';
  function bridge() {
    return '<p class="fine fc-bridge">This check only sees what\'s public. For backups, accounts and AI use, take my <a href="' + ASSESS + '">free 8-minute assessment</a>.</p>';
  }

  // ok: true (OK), false (Look at this) or "unk" (Not checked, as in the checkup emails): a part that couldn't be
  // finished is never labeled OK (second review follow-up 12-09-2026).
  function row(name, ok, text) {
    var cls = ok === "unk" ? "info" : ok ? "ok" : "look", label = ok === "unk" ? "Not checked" : ok ? "OK" : "Look at this";
    return '<div class="ck"><div class="nm">' + esc(name) + '</div><div><span class="st ' + cls + '">' + label + "</span><br>" + esc(text) + "</div></div>";
  }
  var DOMAIN_ROWS = {
    DOMAIN_LAPSED: "Your domain registration has lapsed.",
    DOMAIN_ON_HOLD: "Your domain is on hold at the company where it's registered, so your website and email may stop working.",
    DOMAIN_UNLOCKED: "Your domain isn't locked against transfers."
  };
  var EMAIL_ROWS = {
    SPF_MISSING: "Your domain has no SPF record, the list of services allowed to send email as you.",
    SPF_MULTIPLE: "Your domain has two SPF records.",
    DMARC_MISSING: "No DMARC record. Without it, scammers can more easily send email that looks like it came from you.",
    DMARC_MISPLACED: "Your domain has a DMARC record, but it's in the wrong place, so other email systems ignore it. Anyone can still send email that looks like it came from you.",
    DKIM_MISSING: "Your email isn't signed with your own domain, so other email systems can't confirm your messages really came from you."
  };
  function domainRow(it) {
    if (!it || it.status === "unknown") return { ok: true, unk: true, html: row("Domain", "unk", "I couldn't finish this part of the check today.") };
    var probs = it.problems || [];
    var soon = it.daysLeft !== null && it.daysLeft !== undefined && it.daysLeft >= 0 && it.daysLeft < 60;
    if (probs.indexOf("DOMAIN_EXPIRING") >= 0 || (soon && it.expires)) {
      var other = probs.filter(function (c) { return c !== "DOMAIN_EXPIRING" && DOMAIN_ROWS[c]; }).map(function (c) { return DOMAIN_ROWS[c]; });
      return { ok: false, html: row("Domain", false, ["Renews " + mdy(it.expires) + ", in " + it.daysLeft + (it.daysLeft === 1 ? " day" : " days") + ". If it lapses, your website and email stop working. Check that auto-renew is on and the card on file is current."].concat(other).join(" ")) };
    }
    var texts = probs.map(function (c) { return DOMAIN_ROWS[c]; }).filter(Boolean);
    if (texts.length) return { ok: false, html: row("Domain", false, texts.join(" ")) };
    // "Locked" only when the registry said so (go-live review 12-09-2026: unknown locks were stated as locked).
    if (!it.expires) return { ok: true, unk: true, html: row("Domain", "unk", "I couldn't finish this part of the check today.") };
    return { ok: true, html: row("Domain", true, "Renews " + mdy(it.expires) + (it.locked === true ? " and is locked, so no one can move it without you." : ".")) };
  }
  function emailRow(it, domain) {
    if (!it || it.status === "unknown") return { ok: true, unk: true, html: row("Email security", "unk", "I couldn't finish this part of the check today.") };
    if (it.status === "notused") return { ok: true, html: row("Email security", true, domain + " doesn't receive email, so there's nothing to check here.") };
    var texts = (it.problems || []).map(function (c) { return EMAIL_ROWS[c]; }).filter(Boolean);
    if (texts.length) return { ok: false, html: row("Email security", false, texts.join(" ")) };
    return { ok: true, html: row("Email security", true, (it.dkim === "ok" ? "SPF, DMARC and DKIM are" : "SPF and DMARC are") +
      " in place. These records make it harder for scammers to send email that looks like it came from you.") };
  }
  function siteRow(it, site) {
    if (!it || it.status === "unknown") return { ok: true, unk: true, html: row("Website", "unk", "I couldn't finish this part of the check today.") };
    var p = it.problems || [];
    if (p.indexOf("SITE_DOWN") >= 0) return { ok: false, html: row("Website", false, site + " didn't load just now.") };
    if (p.indexOf("CERT_INVALID") >= 0) return { ok: false, html: row("Website", false, "Browsers are showing visitors a security warning on your website.") };
    return { ok: true, html: row("Website", true, "It loads, and its secure connection works.") };
  }
  function startBtn(site, builder) {
    var href = "/pay/checkup?w=" + encodeURIComponent(site) + (builder ? "&amp;b=1" : "") + (SOURCE ? "&amp;s=" + SOURCE : "");
    return '<div class="btns"><a class="btn" id="fc-start" ' + (builder ? 'data-href="' + href + '" aria-disabled="true"' : 'href="' + href + '"') +
      ">Keep an eye on " + (builder ? "it" : esc(site)) + " for $20 a month</a></div>";
  }

  function show(r) {
    // D134 item 12 (approved mockup 12-09-2026): a site-builder address gets the notice and the tick.
    if (r.kind === "builder") {
      var who = r.builder || "your website builder";
      var sr = siteRow(r.items && r.items.website, r.website);
      out.innerHTML = '<div class="res"><h3>This is your website builder\'s address</h3>' +
        "<p>" + esc(r.website) + " belongs to " + esc(who) + ", not to your organization. Your checkup can still watch your website: whether it loads and whether its secure connection works. " +
        "The domain, email security and look-alike checks need a domain your organization owns, such as yourorg.org, so they won't be part of your checkup.</p>" + sr.html +
        '<div class="flag"><p style="margin:0"><b>Want a domain of your own?</b> It stays yours if you ever change website builders, it lets you use email addresses at your own name, and your checkup could then cover all of its checks. ' +
        'Most website builders let you connect one, sometimes only on a paid plan. If you\'d like help, email me at <a href="mailto:jared@whiteconsulting.org">jared@whiteconsulting.org</a>.</p></div>' +
        (r.canStart === false
          // Second review 7 and 11 (wording pending Jared's OK): no sign-up from here for this address.
          ? '<p style="margin-top:16px">I can\'t start a checkup for this address from here. Email me at <a href="mailto:jared@whiteconsulting.org">jared@whiteconsulting.org</a> and I\'ll take a look.</p>'
          : '<label style="display:flex;gap:10px;align-items:flex-start;font-weight:400;margin:16px 0 0"><input type="checkbox" id="fc-only" style="width:auto;margin-top:5px"> I understand my checkup will cover my website only.</label>' +
            startBtn(r.website, true)) + bridge() + "</div>";
      var only = document.getElementById("fc-only"), start = document.getElementById("fc-start");
      // The link has no address until the box is ticked, so it can't be followed by keyboard either (second review 8).
      if (only && start) only.addEventListener("change", function () {
        if (only.checked) { start.setAttribute("href", start.getAttribute("data-href")); start.removeAttribute("aria-disabled"); }
        else { start.removeAttribute("href"); start.setAttribute("aria-disabled", "true"); }
      });
      return;
    }
    if (r.kind === "social" || r.kind === "email" || r.kind === "invalid" || r.kind === "builderhome") {
      var first = r.kind === "social" ? esc(r.website) + " is a social media page, not a website of your own."
        : r.kind === "builderhome" ? esc(r.website) + " belongs to " + (r.builder ? esc(r.builder) : "a website builder") + ", not to your organization."
        : r.kind === "email" ? "That looks like an email address, not a website." : "That isn't a website address.";
      out.innerHTML = '<div class="flag"><p style="margin:0"><b>' + first + "</b> Type your organization's own website address, such as yourorg.org.</p></div>";
      return;
    }
    var rows = [domainRow(r.items.domain), emailRow(r.items.email, r.domain), siteRow(r.items.website, r.website)];
    var n = rows.filter(function (x) { return !x.ok; }).length;
    // D134 item 9 (12-09-2026): a part that couldn't be finished means the heading never says "all clear".
    var partial = rows.some(function (x) { return x.unk; });
    var head = n ? esc(r.website) + ": " + n + (n === 1 ? " thing" : " things") + " to look at"
      : esc(r.website) + (partial ? ": nothing needs your attention" : ": all clear today");
    var fine = n ? "The Monthly Tech Checkup reminds you before a renewal and tells you when a fix shows up. Want help fixing these? My <a href=\"/services/\">Business Health Check</a> covers them." + BRIDGE_NOT_READY
      : "The Monthly Tech Checkup also watches for look-alike addresses, out-of-date website software and broken links, and tells you when anything changes.";
    // A builder address that forwards to the organization's own domain: that domain was checked (pending Jared's OK).
    var from = r.from ? "<p>" + esc(r.from) + " forwards to " + esc(r.website) + ", so I checked " + esc(r.website) + ".</p>" : "";
    out.innerHTML = '<div class="res"><h3>' + head + "</h3>" + from + rows.map(function (x) { return x.html; }).join("") + '<p class="fine">' + fine + "</p>" + startBtn(r.website, false) + (n ? "" : bridge()) + "</div>";
  }
  function fail(msg) { out.innerHTML = '<div class="flag"><p style="margin:0">' + esc(msg) + "</p></div>"; }

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (busy) return;
    var site = input.value.trim();
    if (!site) { input.focus(); return; }
    if (!token) { renderTs(); fail("Please finish the quick robot check first."); return; }
    busy = true; go.setAttribute("aria-busy", "true"); go.textContent = "Checking...";
    out.innerHTML = "";
    fetch("/checks/free", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ website: site, token: token, source: SOURCE || "web" }) })
      .then(function (res) { return res.json().catch(function () { return { error: "server" }; }); })
      .then(function (r) {
        if (r && r.kind) show(r);
        else if (r && r.error === "limit") fail("You've run today's free checks. Please try again tomorrow.");
        else if (r && r.error === "busy") fail("The free check is busy right now. Please try again tomorrow.");
        else if (r && r.error === "robot") fail("Please finish the quick robot check first.");
        else fail("Something went wrong. Please try again.");
      })
      .catch(function () { fail("Something went wrong. Please try again."); })
      .then(function () { busy = false; go.removeAttribute("aria-busy"); go.textContent = "Check my website"; renderTs(); });
  });
})();
