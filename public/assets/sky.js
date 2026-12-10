/* Day and night look (T087, D050).
   Loaded in <head> on every page, right after /geo.js, so the right look is chosen before anything is drawn.
   - The look follows the visitor's local sunrise and sunset: dawn, day, dusk, night.
     Dawn and day use the ivory palette; dusk and night use the navy palette.
   - Location: /geo.js sets window.WC_GEO from Cloudflare's approximate location (rounded, never stored).
     If it is missing, the device's light or dark setting decides.
   - Tapping the sun or moon in the home painting switches the look until the next sunrise or sunset.
     That choice is the only thing kept in the browser (localStorage key "wc-sky").
   - For checking: add ?sky=dawn, ?sky=day, ?sky=dusk or ?sky=night to any address.
   Plain JavaScript, no libraries. Sun position math: standard NOAA / Meeus approximations. */
(function () {
  var root = document.documentElement;
  var PHASES = { dawn: "light", day: "light", dusk: "dark", night: "dark" };
  var EDGE = 40 * 60000;   // dawn and dusk run 40 minutes either side of sunrise and sunset
  var KEY = "wc-sky";

  /* ---------- sun times ---------- */
  var RAD = Math.PI / 180, DAY = 864e5, J1970 = 2440588, J2000 = 2451545, OBL = RAD * 23.4397, J0 = 0.0009;
  function toDays(ms) { return ms / DAY - 0.5 + J1970 - J2000; }
  function fromJulian(j) { return (j + 0.5 - J1970) * DAY; }
  function sunTimes(ms, lat, lon) {
    var lw = RAD * -lon, phi = RAD * lat, d = toDays(ms);
    var n = Math.round(d - J0 - lw / (2 * Math.PI));
    var ds = J0 + lw / (2 * Math.PI) + n;
    var M = RAD * (357.5291 + 0.98560028 * ds);
    var C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
    var L = M + C + RAD * 102.9372 + Math.PI;
    var dec = Math.asin(Math.sin(OBL) * Math.sin(L));
    var noon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
    var cosW = (Math.sin(RAD * -0.833) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
    if (cosW > 1) return { polar: "night" };
    if (cosW < -1) return { polar: "day" };
    var w = Math.acos(cosW);
    var set = J2000 + (J0 + (w + lw) / (2 * Math.PI) + n) + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
    var rise = noon - (set - noon);
    return { rise: fromJulian(rise), set: fromJulian(set) };
  }


  var geo = window.WC_GEO;
  if (!geo || typeof geo.lat !== "number" || typeof geo.lon !== "number" || !isFinite(geo.lat) || !isFinite(geo.lon)) geo = null;

  /* Sunrises and sunsets around now, worked out from the visitor's location, not the device's calendar day,
     so a device clock set to another time zone (a VPN, travel) still gets the right look. */
  function events(now) {
    var list = [], polar = null;
    for (var k = -1; k <= 2; k++) {
      var t = sunTimes(now + k * DAY, geo.lat, geo.lon);
      if (t.polar) { if (k === 0) polar = t.polar; continue; }
      list.push({ t: t.rise, up: true }, { t: t.set, up: false });
    }
    list.sort(function (a, b) { return a.t - b.t; });
    var out = [];
    for (var i = 0; i < list.length; i++) if (!out.length || Math.abs(list[i].t - out[out.length - 1].t) > 3600000) out.push(list[i]);
    return { list: out, polar: polar };
  }
  function phaseAt(now) {
    if (!geo) return null;
    var e = events(now), last = null, i;
    for (i = 0; i < e.list.length; i++) if (Math.abs(now - e.list[i].t) < EDGE) return e.list[i].up ? "dawn" : "dusk";
    for (i = 0; i < e.list.length; i++) if (e.list[i].t <= now) last = e.list[i];
    if (!last || now - last.t > DAY) return e.polar || (last && last.up ? "day" : "night");
    return last.up ? "day" : "night";
  }
  /* The next sunrise or sunset after now. Without a location, the next 7 AM or 7 PM on the device clock. */
  function nextTurn(now) {
    var list = [];
    if (geo) { var e = events(now); for (var q = 0; q < e.list.length; q++) list.push(e.list[q].t); }
    if (!list.length) {
      for (var j = 0; j <= 1; j++) {
        var a = new Date(now); a.setDate(a.getDate() + j); a.setHours(7, 0, 0, 0); list.push(a.getTime());
        var b = new Date(now); b.setDate(b.getDate() + j); b.setHours(19, 0, 0, 0); list.push(b.getTime());
      }
    }
    list.sort(function (x, y) { return x - y; });
    for (var i = 0; i < list.length; i++) if (list[i] > now + EDGE) return list[i];
    return now + 12 * 3600000;
  }

  /* ---------- the visitor's own choice ---------- */
  function readChoice(now) {
    try {
      var c = JSON.parse(localStorage.getItem(KEY) || "null");
      if (c && PHASES[c.p] && c.until > now) return c.p;
      if (c) localStorage.removeItem(KEY);
    } catch (e) {}
    return null;
  }
  function saveChoice(p, until) {
    try { localStorage.setItem(KEY, JSON.stringify({ p: p, until: until })); } catch (e) {}
  }

  /* ?sky=dawn|day|dusk|night previews a phase. It stays in force on every page for the rest of the tab's visit;
     ?sky=auto goes back to following the sun. */
  var CHECK = "wc-sky-check";
  var forced = null;
  try {
    var m = /[?&]sky=(dawn|day|dusk|night|auto)\b/.exec(location.search);
    if (m && m[1] === "auto") sessionStorage.removeItem(CHECK);
    else if (m) sessionStorage.setItem(CHECK, m[1]);
  } catch (e) {}
  try { var ck = sessionStorage.getItem(CHECK); if (PHASES[ck]) forced = ck; } catch (e) {}
  if (!forced) try { var m2 = /[?&]sky=(dawn|day|dusk|night)\b/.exec(location.search); if (m2) forced = m2[1]; } catch (e) {}

  var mq = window.matchMedia ? matchMedia("(prefers-color-scheme: light)") : null;
  function devicePhase() { return mq && mq.matches ? "day" : "night"; }

  function decide(now) {
    if (forced) return { phase: forced, why: "forced" };
    var c = readChoice(now);
    if (c) return { phase: c, why: "choice" };
    var p = phaseAt(now);
    if (p) return { phase: p, why: "sun" };
    return { phase: devicePhase(), why: "device" };
  }

  var state = decide(Date.now());
  var listeners = [];
  function apply(s, animate) {
    var changed = root.getAttribute("data-sky") !== s.phase;
    if (animate && changed) {
      root.classList.add("sky-anim");
      clearTimeout(apply.t); apply.t = setTimeout(function () { root.classList.remove("sky-anim"); }, 2600);
    }
    root.setAttribute("data-sky", s.phase);
    root.setAttribute("data-theme", PHASES[s.phase]);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", PHASES[s.phase] === "light" ? "#FBF7EC" : "#0B1426");
    state = s;
    if (changed) for (var i = 0; i < listeners.length; i++) try { listeners[i](s.phase, animate); } catch (e) {}
  }
  apply(state, false);

  /* Recheck every minute: the sun keeps moving while the page is open, and a choice expires at the next turn. */
  setInterval(function () { var s = decide(Date.now()); if (s.phase !== state.phase) apply(s, true); else state = s; }, 60000);
  window.addEventListener("storage", function (ev) { if (ev.key === KEY) { var s = decide(Date.now()); if (s.phase !== state.phase) apply(s, true); } });
  if (mq && mq.addEventListener) mq.addEventListener("change", function () { var s = decide(Date.now()); if (s.why === "device") apply(s, true); });

  window.WCSky = {
    phase: function () { return state.phase; },
    theme: function () { return PHASES[state.phase]; },
    onChange: function (fn) { listeners.push(fn); },
    /* Tap: from a light look go to night, from a dark look go to day, until the next sunrise or sunset. */
    toggle: function () {
      var now = Date.now();
      var target = PHASES[state.phase] === "light" ? "night" : "day";
      if (forced) { forced = target; try { sessionStorage.setItem(CHECK, target); } catch (e) {} apply({ phase: target, why: "forced" }, true); return target; }
      var sun = phaseAt(now) || devicePhase();
      /* Only drop the choice when the sun's own phase is exactly the one tapped to. At dusk, day then night must reach
         night, not fall back to dusk (which has the same dark look but no cabin door). */
      if (sun === target) { try { localStorage.removeItem(KEY); } catch (e) {} apply({ phase: sun, why: geo ? "sun" : "device" }, true); return sun; }
      saveChoice(target, nextTurn(now));
      apply({ phase: target, why: "choice" }, true);
      return target;
    }
  };
})();

/* ---------- home painting: the four paintings, cabin lights, chimney smoke and the sun or moon to tap ---------- */
(function () {
  if (!window.WCSky) return;
  var IMG_W = 1672, IMG_H = 941;
  /* Where things sit in the 1672 by 941 paintings */
  var BODY = { day: [1391, 120, 46], night: [1386, 121, 48], dawn: [1385, 303, 15], dusk: [1376, 306, 15] };

  function ready(fn) { if (document.readyState !== "loading") fn(); else document.addEventListener("DOMContentLoaded", fn); }
  ready(function () {
    var art = document.getElementById("sky-art");
    if (!art) return;
    var hero = art.parentNode;
    var map = hero.querySelector(".sky-map");
    var tap = hero.querySelector(".sky-tap");
    if (!map || !tap) return;
    var imgs = {};
    Array.prototype.forEach.call(art.querySelectorAll("img[data-p]"), function (im) { imgs[im.getAttribute("data-p")] = im; });
    var small = window.matchMedia && matchMedia("(max-width: 899px)").matches;
    var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

    function load(p, cb) {
      var im = imgs[p]; if (!im) return;
      var src = im.getAttribute(small ? "data-sm" : "data-src");
      if (im.getAttribute("src") === src) { if (cb) { if (im.complete) cb(); else im.addEventListener("load", cb, { once: true }); } return; }
      if (cb) { im.addEventListener("load", cb, { once: true }); im.addEventListener("error", cb, { once: true }); }
      im.setAttribute("src", src);
    }
    function show(p) {
      Object.keys(imgs).forEach(function (k) { imgs[k].classList.toggle("on", k === p); });
    }

    /* Keep the overlay layer exactly on top of the painting, which is cropped like background-size: cover */
    var posX = 0.5, posY = 0.12;
    function layout() {
      var w = hero.clientWidth, h = hero.clientHeight;
      if (!w || !h) return;
      var cs = getComputedStyle(art);
      posX = parseFloat(cs.getPropertyValue("--sky-x")) || 0.5;
      posY = parseFloat(cs.getPropertyValue("--sky-y")) || 0.12;
      var s = Math.max(w / IMG_W, h / IMG_H);
      var bw = IMG_W * s, bh = IMG_H * s;
      var ox = (w - bw) * posX, oy = (h - bh) * posY;
      /* On wide screens the painting is cropped top and bottom. Keep the cabin clear of the bottom fade
         (windows end at 74.5% of the painting's height), then keep as much sky as that allows. */
      if (bh > h) {
        var cabinMax = 0.86 * h - 0.745 * bh;   // oy may not be higher than this, or the cabin drops into the fade
        var skyMin = 12 - 0.067 * bh;           // oy below this starts to crop the moon
        oy = Math.min(Math.max(oy, skyMin), cabinMax);
        oy = Math.min(0, Math.max(h - bh, oy));
        posY = oy / (h - bh);
      }
      map.style.width = bw + "px"; map.style.height = bh + "px";
      map.style.left = ox + "px"; map.style.top = oy + "px";
      map.style.setProperty("--s", s);
      Object.keys(imgs).forEach(function (k) { imgs[k].style.objectPosition = (posX * 100) + "% " + (posY * 100) + "%"; });
      placeTap(s, ox, oy, w, h);
      placeDoor(s, ox, oy, w, h);
    }

    /* ---------- The cabin door (T184) ----------
       At night the glowing door is a hidden button. Nothing for the room loads until it is first clicked
       (or, on a computer, pointed at): then /assets/cabin.css and /assets/cabin.js take over. */
    var DOOR_X = 1097.5, DOOR_Y = 695.5, DOOR_W = 13, DOOR_H = 25;   // the door in the 1672 by 941 paintings
    var door = null;
    if (hero.id === "jhero") {
      door = document.createElement("button");
      door.type = "button";
      door.className = "cabin-door";
      door.setAttribute("aria-label", "Step inside the cabin");
      hero.appendChild(door);
    }
    function placeDoor(s, ox, oy, w, h) {
      if (!door) return;
      var cx = ox + DOOR_X * s, cy = oy + DOOR_Y * s;
      var bw = Math.max(44, DOOR_W * s * 2.4), bh = Math.max(44, DOOR_H * s * 1.6);
      var box = { l: cx - bw / 2, t: cy - bh / 2, r: cx + bw / 2, b: cy + bh / 2 };
      /* Never on top of the headline, text or buttons: shrink to the painted door, or step aside if that still overlaps */
      var hr = hero.getBoundingClientRect(), parts = hero.querySelectorAll(".wrap h1, .wrap .lede, .wrap .btns, .wrap .trust, .wrap .eyebrow");
      function hits(b) {
        for (var i = 0; i < parts.length; i++) {
          var r = parts[i].getBoundingClientRect();
          if (!r.width) continue;
          if (b.l < r.right - hr.left && b.r > r.left - hr.left && b.t < r.bottom - hr.top && b.b > r.top - hr.top) return true;
        }
        return false;
      }
      if (hits(box)) { bw = Math.max(20, DOOR_W * s + 6); bh = Math.max(28, DOOR_H * s + 6); box = { l: cx - bw / 2, t: cy - bh / 2, r: cx + bw / 2, b: cy + bh / 2 }; }
      var off = cx < 0 || cx > w || cy < 0 || cy > h || hits(box);
      door.classList.toggle("off", off);
      door.style.width = bw + "px"; door.style.height = bh + "px";
      door.style.left = box.l + "px"; door.style.top = box.t + "px";
    }
    if (door) {
      var cabinLoading = false;
      var prefetch = function () {
        if (cabinLoading || window.WCCabin) return;
        cabinLoading = true;
        var l = document.createElement("link"); l.rel = "stylesheet"; l.href = "/assets/cabin.css?v=2"; document.head.appendChild(l);
        var sc = document.createElement("script"); sc.src = "/assets/cabin.js?v=4"; sc.async = true;
        sc.onload = function () { if (window.WCCabin && door.pending) { var a = door.pending; door.pending = null; window.WCCabin.enter(door, a); } };
        document.head.appendChild(sc);
      };
      door.addEventListener("pointerenter", function () { hero.classList.add("door-near"); prefetch(); });
      door.addEventListener("pointerleave", function () { hero.classList.remove("door-near"); });
      door.addEventListener("focus", function () { hero.classList.add("door-near"); });
      door.addEventListener("blur", function () { hero.classList.remove("door-near"); });
      door.addEventListener("click", function () {
        if (WCSky.phase() !== "night" || hero.classList.contains("gone") || document.documentElement.classList.contains("in-cabin")) return;
        /* Sound has to be switched on inside the click itself, or phones keep it muted */
        var a = unlockSound();
        if (window.WCCabin) { window.WCCabin.enter(door, a); return; }
        door.pending = a;
        document.documentElement.classList.add("cabin-wait");
        prefetch();
      });
    }
    var SOUND = null, HUSH = "data:audio/wav;base64,UklGRuwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YcgAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
    function unlockSound() {
      try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}
      if (!SOUND) {
        SOUND = { ctx: null, els: [] };
        var AC = window.AudioContext || window.webkitAudioContext;
        try { if (AC) SOUND.ctx = new AC(); } catch (e) { SOUND.ctx = null; }
        for (var i = 0; i < 2; i++) {
          var el = new Audio(); el.preload = "none"; el.setAttribute("playsinline", ""); el.src = HUSH;
          try { var p = el.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
          SOUND.els.push(el);
        }
      }
      try { if (SOUND.ctx && SOUND.ctx.state !== "running") SOUND.ctx.resume(); } catch (e) {}
      return SOUND;
    }
    function placeTap(s, ox, oy, w, h) {
      var p = WCSky.phase(), b = BODY[p];
      var cx = ox + b[0] * s, cy = oy + b[1] * s, r = b[2] * s, size = Math.max(56, r * 2.3);
      /* Phones: the painted disc must be fully on screen, or the drawn one takes over beside the headline.
         Larger screens: the painted disc is the switch whenever at least a tenth of it shows (the hero clips the rest),
         so a partly cropped moon never has a second, drawn moon beside it. */
      var inView;
      if (w <= 620) inView = cx - r > 4 && cx + r < w - 4 && cy - r * 0.5 > 0 && cy + r < h - 4;
      else {
        var vx = Math.max(0, Math.min(cx + r, w) - Math.max(cx - r, 0)) / (2 * r);
        var vy = Math.max(0, Math.min(cy + r, h) - Math.max(cy - r, 0)) / (2 * r);
        inView = vx * vy > 0.1;
      }
      tap.classList.toggle("drawn", !inView);
      tap.classList.remove("inline");
      if (inView) { tap.style.width = tap.style.height = size + "px"; tap.style.left = (cx - size / 2) + "px"; tap.style.top = (cy - size / 2) + "px"; return; }
      /* The painted sun or moon is cropped off. On phones a small drawn one sits at the end of "Put AI to work." */
      var d = 48, line = firstLine();
      if (line && w <= 620) {
        var hr = hero.getBoundingClientRect();
        var left = w - d - 14;
        if (line.right - hr.left + 10 <= left) {
          tap.classList.add("inline");
          tap.style.width = tap.style.height = d + "px";
          tap.style.left = left + "px";
          tap.style.top = (line.top - hr.top + (line.height - d) / 2) + "px";
          return;
        }
      }
      if (w <= 620) { tap.style.width = tap.style.height = "44px"; tap.style.left = (w - 56) + "px"; tap.style.top = "12px"; return; }
      tap.style.width = tap.style.height = "56px"; tap.style.left = (w - 70) + "px"; tap.style.top = "14px";
    }
    /* The box of the first line of the headline ("Put AI to work.") */
    function firstLine() {
      var h1 = hero.querySelector("h1");
      if (!h1 || !h1.firstChild || !document.createRange) return null;
      var r = document.createRange();
      r.selectNodeContents(h1.firstChild);
      var rects = r.getClientRects();
      return rects.length ? rects[0] : null;
    }
    function words() {
      tap.setAttribute("aria-label", WCSky.theme() === "light" ? "Switch the site to its night look" : "Switch the site to its daytime look");
    }

    /* First paint: show the current painting straight away, with a short fade only once it has arrived */
    var first = WCSky.phase();
    art.classList.add("first");
    load(first, function () { setTimeout(function () { art.classList.remove("first"); }, 400); });
    show(first); words();
    hero.classList.add("has-sky");
    layout();
    hero.classList.add("sky-ready");
    if (window.ResizeObserver) new ResizeObserver(layout).observe(hero); else window.addEventListener("resize", layout);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);

    /* After the page has loaded, fetch the painting a tap would show, so the switch is instant */
    window.addEventListener("load", function () {
      setTimeout(function () { load(WCSky.theme() === "light" ? "night" : "day"); }, 1200);
    });

    WCSky.onChange(function (p) {
      load(p, function () { show(p); });
      words(); layout();
      setTimeout(function () { load(WCSky.theme() === "light" ? "night" : "day"); }, 2500);
    });

    tap.addEventListener("click", function () {
      hero.classList.add("tapped");
      WCSky.toggle();
    });

    /* Show the hint for a few seconds on arrival, then only on hover or focus */
    if (!reduce) { hero.classList.add("hint"); setTimeout(function () { hero.classList.remove("hint"); }, 6500); }
  });
})();
