/* Inside the cabin (T184, D142).
   sky.js loads this the first time the night cabin door is clicked or pointed at; nothing here runs before that.
   - The painting zooms toward the door, warm light fills the screen and the room fades in.
   - The fire's flicker, the embers, the firelight on the room, the stars in the window and the fire's crackle are made here in code.
   - Music: "A Kind Of Hope" by Scott Buckley, released under CC BY 4.0, credited in the room.
     Two players overlap at the end of the track, so it loops without a long quiet stretch.
   - The room follows the calendar (seasons and holidays). Each room is a painting in /assets/img/cabin/.
   - For checking: ?cabin=base, ?cabin=christmas or any room name below shows that room.
   - Leave with Step outside, the Esc key or the phone's back button.
   Nothing is stored and nothing is sent anywhere. Plain JavaScript, no libraries. */
(function () {
  var root = document.documentElement;
  var MUSIC = "/assets/audio/a-kind-of-hope.m4a";
  var IMG = "/assets/img/cabin/";
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* Rooms. Positions are fractions of the painting's width and height.
     fire: centre and size of the fire's glow; box: the firebox opening, where embers rise;
     panes: the window glass, where stars show; cas: Cassiopeia in the window (centre x, centre y, width);
     radio: the old radio, which turns the music off and on (left, top, width, height); dial: its glowing dial (centre x, centre y, width, height);
     focus: the point a still view centres on; ready: false keeps a room out until its painting is in place.
     A room painted as an edit of the base room borrows its positions with like: "base". */
  var ROOMS = {
    base: { ready: true, fire: [0.5293, 0.5739, 0.1675, 0.2976], box: [0.4545, 0.4251, 0.1495, 0.255],
            panes: [[0.1106, 0.1764, 0.0437, 0.1807], [0.1639, 0.1913, 0.0873, 0.0638], [0.1639, 0.255, 0.0467, 0.0829]],
            cas: [0.2063, 0.2221, 0.0658], radio: [0.8206, 0.3316, 0.1734, 0.3401], dial: [0.89, 0.5611, 0.0574, 0.0808], focus: [0.5, 0.55] },
    christmas: { ready: true, like: "base" },
    spring: { ready: false, like: "base" },
    summer: { ready: false, like: "base" },
    fall: { ready: false, like: "base" },
    halloween: { ready: false, like: "base" },
    thanksgiving: { ready: false, like: "base" }
  };
  var CHAIN = { christmas: ["christmas", "base"], thanksgiving: ["thanksgiving", "fall", "base"], halloween: ["halloween", "fall", "base"],
                fall: ["fall", "base"], summer: ["summer", "base"], spring: ["spring", "base"], winter: ["base"] };

  /* Thanksgiving: the fourth Thursday of November */
  function thanksgiving(y) { var dow = new Date(y, 10, 1).getDay(); return 1 + (4 - dow + 7) % 7 + 21; }
  function season(now) {
    var m = now.getMonth(), d = now.getDate();
    if ((m === 10 && d > thanksgiving(now.getFullYear())) || m === 11 || (m === 0 && d <= 6)) return "christmas";
    if (m === 10) return "thanksgiving";
    if (m === 9 && d >= 15) return "halloween";
    if (m === 8 || m === 9) return "fall";
    if (m >= 5 && m <= 7) return "summer";
    if (m >= 2 && m <= 4) return "spring";
    return "winter";
  }
  function pickRoom() {
    var forced = null;
    try { forced = new URLSearchParams(location.search).get("cabin"); } catch (e) {}
    if (forced && ROOMS[forced]) return forced;
    var list = CHAIN[season(new Date())] || ["base"];
    for (var i = 0; i < list.length; i++) if (ROOMS[list[i]] && ROOMS[list[i]].ready) return list[i];
    return "base";
  }
  function spot(key) { var r = ROOMS[key]; return r.like ? Object.assign({}, ROOMS[r.like], r) : r; }

  /* ---------- the room's markup, built once ---------- */
  var radioBtn, dialEl, radioOn = true, box, glow, shade, stage, canvas, img, fireEl, lightEl, embersEl, panesEl = [], ui, outBtn, muteBtn, vol, roomKey = null, room = null;
  function build() {
    if (box) return;
    box = document.createElement("div");
    box.id = "cabin"; box.hidden = true;
    box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-label", "Inside the cabin");
    box.innerHTML =
      '<div class="cb-glow"></div>' +
      '<div class="cb-room"><div class="cb-canvas"><img alt="" draggable="false"><div class="cb-light"></div><div class="cb-fire"></div><canvas class="cb-embers"></canvas><div class="cb-vign"></div>' +
      '<button class="cb-radio" type="button" aria-label="Radio" aria-pressed="true"></button><div class="cb-dial"></div><div class="cb-dial cb-dark"></div></div></div>' +
      '<div class="cb-shade"></div>' +
      '<div class="cb-ui"><button class="cb-out" type="button">Step outside</button>' +
      '<p class="cb-credit">&lsquo;A Kind Of Hope&rsquo; by Scott Buckley - released under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC-BY 4.0</a>. <a href="https://www.scottbuckley.com.au" target="_blank" rel="noopener">www.scottbuckley.com.au</a></p>' +
      '<div class="cb-vol"><button class="cb-mute" type="button" aria-label="Mute" aria-pressed="false">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/>' +
      '<path class="w" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/><path class="x" d="M16 9.5l5 5M21 9.5l-5 5"/></svg></button>' +
      '<input type="range" min="0" max="100" value="70" aria-label="Volume"></div></div>';
    document.body.appendChild(box);
    glow = box.querySelector(".cb-glow"); shade = box.querySelector(".cb-shade");
    stage = box.querySelector(".cb-room"); canvas = box.querySelector(".cb-canvas"); img = canvas.querySelector("img");
    fireEl = box.querySelector(".cb-fire"); lightEl = box.querySelector(".cb-light"); embersEl = box.querySelector(".cb-embers");
    radioBtn = box.querySelector(".cb-radio"); dialEl = box.querySelectorAll(".cb-dial");
    ui = box.querySelector(".cb-ui"); outBtn = box.querySelector(".cb-out"); muteBtn = box.querySelector(".cb-mute"); vol = box.querySelector(".cb-vol input");

    outBtn.addEventListener("click", function () { exit(false); });
    muteBtn.addEventListener("click", function () { setMuted(!muted); wake(); });
    radioBtn.addEventListener("click", function () { setRadio(!radioOn); wake(); });
    vol.addEventListener("input", function () { level = vol.value / 100; if (muted && level > 0) setMuted(false); else applyVolume(0.15); });
    ["pointermove", "pointerdown", "keydown", "touchstart"].forEach(function (ev) { box.addEventListener(ev, wake, { passive: true }); });
  }
  function placeRoom() {
    room = spot(roomKey);
    var r = room, i, j;
    fireEl.style.left = (r.fire[0] * 100) + "%"; fireEl.style.top = (r.fire[1] * 100) + "%";
    fireEl.style.width = (r.fire[2] * 100) + "%"; fireEl.style.height = (r.fire[3] * 100) + "%";
    lightEl.style.setProperty("--lx", (r.fire[0] * 100) + "%"); lightEl.style.setProperty("--ly", (r.fire[1] * 100) + "%");
    embersEl.style.left = (r.box[0] * 100) + "%"; embersEl.style.top = (r.box[1] * 100) + "%";
    embersEl.style.width = (r.box[2] * 100) + "%"; embersEl.style.height = (r.box[3] * 100) + "%";
    if (r.radio) {
      radioBtn.hidden = false;
      radioBtn.style.left = (r.radio[0] * 100) + "%"; radioBtn.style.top = (r.radio[1] * 100) + "%";
      radioBtn.style.width = (r.radio[2] * 100) + "%"; radioBtn.style.height = (r.radio[3] * 100) + "%";
      Array.prototype.forEach.call(dialEl, function (d) {
        d.hidden = false;
        d.style.left = (r.dial[0] * 100) + "%"; d.style.top = (r.dial[1] * 100) + "%";
        d.style.width = (r.dial[2] * 100) + "%"; d.style.height = (r.dial[3] * 100) + "%";
      });
    } else { radioBtn.hidden = true; Array.prototype.forEach.call(dialEl, function (d) { d.hidden = true; }); }
    panesEl.forEach(function (p) { p.remove(); }); panesEl = [];
    for (i = 0; i < r.panes.length; i++) {
      var pr = r.panes[i], p = document.createElement("div");
      p.className = "cb-pane";
      p.style.left = (pr[0] * 100) + "%"; p.style.top = (pr[1] * 100) + "%"; p.style.width = (pr[2] * 100) + "%"; p.style.height = (pr[3] * 100) + "%";
      var n = Math.min(22, Math.max(5, Math.round(pr[2] * pr[3] * 1600)));
      for (j = 0; j < n; j++) {
        var s = document.createElement("i");
        s.style.left = (4 + Math.random() * 92) + "%"; s.style.top = (4 + Math.random() * 92) + "%";
        s.style.setProperty("--sz", (1 + Math.pow(Math.random(), 3) * 1.6).toFixed(2) + "px");
        s.style.setProperty("--d", (2.6 + Math.random() * 4).toFixed(2) + "s");
        s.style.setProperty("--dl", (-Math.random() * 6).toFixed(2) + "s");
        p.appendChild(s);
      }
      canvas.insertBefore(p, fireEl);
      panesEl.push(p);
    }
    /* Cassiopeia, the W on Jared's cards, drawn in the window like the night sky outside */
    if (r.cas) {
      var W = [[0, 0], [0.25, 0.6], [0.52, 0.17], [0.74, 1], [1, 0]];
      var cw = r.cas[2], ch = cw * 0.42;
      /* The W can span panes; each pane draws the part of it that falls inside its glass, and the frame hides the rest */
      for (i = 0; i < panesEl.length; i++) {
        var pq = r.panes[i], pts = [], svgPts = [];
        for (j = 0; j < W.length; j++) {
          var gx = r.cas[0] - cw / 2 + W[j][0] * cw, gy = r.cas[1] - ch / 2 + W[j][1] * ch;
          var lx = (gx - pq[0]) / pq[2] * 100, ly = (gy - pq[1]) / pq[3] * 100;
          svgPts.push(lx + "," + ly);
          if (lx >= 0 && lx <= 100 && ly >= 0 && ly <= 100) pts.push([lx, ly]);
        }
        var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 100 100"); svg.setAttribute("preserveAspectRatio", "none");
        svg.style.left = 0; svg.style.top = 0; svg.style.width = "100%"; svg.style.height = "100%";
        var pl = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
        pl.setAttribute("points", svgPts.join(" ")); pl.setAttribute("vector-effect", "non-scaling-stroke");
        svg.appendChild(pl); panesEl[i].appendChild(svg);
        for (j = 0; j < pts.length; j++) {
          var c = document.createElement("i"); c.className = "cas";
          c.style.left = pts[j][0] + "%"; c.style.top = pts[j][1] + "%";
          c.style.setProperty("--sz", "2.4px"); c.style.setProperty("--d", (4 + j * 0.7) + "s"); c.style.setProperty("--dl", (-j * 1.3) + "s");
          panesEl[i].appendChild(c);
        }
      }
    }
  }

  /* ---------- fitting the painting to the screen, and the slow look around ---------- */
  var ZOOM = 1.04, iw = 1536, ih = 1024, bw = 0, bh = 0, rx = 0, ry = 0, px0 = 0.5, py0 = 0.5, perX = 50, perY = 65, t0 = 0;
  function fit() {
    if (!box || box.hidden) return;
    var w = box.clientWidth, h = box.clientHeight;
    iw = img.naturalWidth || iw; ih = img.naturalHeight || ih;
    var s = Math.max(w / iw, h / ih) * ZOOM;
    bw = iw * s; bh = ih * s; rx = Math.max(0, bw - w); ry = Math.max(0, bh - h);
    canvas.style.width = bw + "px"; canvas.style.height = bh + "px";
    var f = room.focus || [0.5, 0.5];
    px0 = rx ? Math.min(1, Math.max(0, (f[0] * bw - w / 2) / rx)) : 0.5;
    py0 = ry ? Math.min(1, Math.max(0, (f[1] * bh - h / 2) / ry)) : 0.5;
    /* At most about 18 pixels a second: a phone slowly sweeps the whole room, a wide screen barely drifts */
    perX = Math.max(60, rx * Math.PI / 18); perY = Math.max(60, ry * Math.PI / 18) * 1.3;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    embersEl.width = Math.round(room.box[2] * bw * dpr); embersEl.height = Math.round(room.box[3] * bh * dpr);
    eScale = dpr * Math.max(0.6, s);
    move(0);
  }
  function phase(p0, t, per) { var a = Math.acos(1 - 2 * p0); return 0.5 - 0.5 * Math.cos(a + 2 * Math.PI * t / per); }
  function move(t) {
    /* Settle on the fire first, then ease into the slow look around over the first 12 seconds */
    var k = reduce ? 0 : Math.min(1, t / 12); k = k * k * (3 - 2 * k);
    var x = px0 + k * (phase(px0, t, perX) - px0), y = py0 + k * (phase(py0, t, perY) - py0);
    canvas.style.transform = "translate(" + (-rx * x).toFixed(1) + "px," + (-ry * y).toFixed(1) + "px)";
  }

  /* ---------- fire flicker and embers, one animation loop ---------- */
  var raf = 0, last = 0, fFast = 0.8, fSlow = 0.8, tFast = 0.8, tSlow = 0.8, nextFast = 0, nextSlow = 0, sparks = [], eScale = 1, ectx = null;
  function loop(now) {
    raf = requestAnimationFrame(loop);
    if (!t0) t0 = now;
    var dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
    var t = (now - t0) / 1000;
    if (now > nextFast) { tFast = 0.55 + Math.random() * 0.45; nextFast = now + 70 + Math.random() * 160; }
    if (now > nextSlow) { tSlow = 0.65 + Math.random() * 0.35; nextSlow = now + 600 + Math.random() * 1400; }
    fFast += (tFast - fFast) * Math.min(1, dt * 14); fSlow += (tSlow - fSlow) * Math.min(1, dt * 2);
    var f = reduce ? 0.8 : Math.max(0, Math.min(1, fFast * 0.55 + fSlow * 0.45));
    canvas.style.setProperty("--f", f.toFixed(3));
    if (!reduce) move(t);
    drawEmbers(dt, f);
  }
  function drawEmbers(dt, f) {
    if (!ectx) ectx = embersEl.getContext("2d");
    if (!ectx) return;
    var W = embersEl.width, H = embersEl.height;
    ectx.clearRect(0, 0, W, H);
    var want = reduce ? 0 : 16;
    if (sparks.length < want && Math.random() < dt * 9 * (0.6 + f)) {
      sparks.push({ x: W * (0.25 + Math.random() * 0.5), y: H * (0.78 + Math.random() * 0.15), vx: (Math.random() - 0.5) * 8, vy: -(18 + Math.random() * 34),
                    life: 0, max: 1 + Math.random() * 1.8, r: 0.6 + Math.random() * 1.1, w: Math.random() * 6.28 });
    }
    for (var i = sparks.length - 1; i >= 0; i--) {
      var p = sparks[i];
      p.life += dt;
      if (p.life > p.max) { sparks.splice(i, 1); continue; }
      p.w += dt * 3; p.x += (p.vx + Math.sin(p.w) * 6) * dt * eScale; p.y += p.vy * dt * eScale;
      var k = p.life / p.max, a = (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85);
      if (p.y < H * 0.02) continue;
      var rr = p.r * eScale;
      ectx.fillStyle = "rgba(255,140,50," + (a * 0.25).toFixed(3) + ")";
      ectx.beginPath(); ectx.arc(p.x, p.y, rr * 3, 0, 6.283); ectx.fill();
      ectx.fillStyle = "rgba(255,214,150," + (a * 0.95).toFixed(3) + ")";
      ectx.beginPath(); ectx.arc(p.x, p.y, rr, 0, 6.283); ectx.fill();
    }
  }

  /* ---------- sound ---------- */
  var A = null, level = 0.7, muted = false, OVERLAP = 14, FIRE = 0.55;
  function setupSound(sound) {
    if (A) return A;
    sound = sound || {};
    A = { ctx: sound.ctx || null, els: sound.els && sound.els.length === 2 ? sound.els : [new Audio(), new Audio()], i: 0, on: false };
    var ctx = A.ctx;
    if (ctx) {
      try {
        A.master = ctx.createGain(); A.master.gain.value = 0; A.master.connect(ctx.destination);
        A.music = ctx.createGain(); A.music.gain.value = 0; A.music.connect(A.master);
        A.els.forEach(function (el) { ctx.createMediaElementSource(el).connect(A.music); });
        A.fire = ctx.createGain(); A.fire.gain.value = 0; A.fire.connect(A.master);
      } catch (e) { A.ctx = null; }
    }
    A.els.forEach(function (el, k) {
      el.addEventListener("timeupdate", function () {
        if (A.on && k === A.i && el.duration && isFinite(el.duration) && el.currentTime > el.duration - OVERLAP) { A.i = 1 - k; startTrack(); }
      });
    });
    return A;
  }
  function startTrack() {
    var el = A.els[A.i];
    if (el.getAttribute("data-m") !== "1") { el.setAttribute("data-m", "1"); el.preload = "auto"; el.src = MUSIC; }
    try { el.currentTime = 0; } catch (e) {}
    if (!A.ctx) el.volume = muted ? 0 : level;
    try { var p = el.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
  }
  function ramp(param, to, secs) {
    if (!A || !A.ctx || !param) return;
    var now = A.ctx.currentTime;
    try { param.cancelScheduledValues(now); param.setValueAtTime(param.value, now); param.linearRampToValueAtTime(to, now + secs); } catch (e) { param.value = to; }
  }
  function applyVolume(secs) {
    var v = muted ? 0 : level * level;   // a gentler curve than linear
    if (A && A.ctx) ramp(A.master.gain, v, secs);
    else if (A) A.els.forEach(function (el) { el.volume = muted ? 0 : level; });
  }
  function setMuted(m) {
    muted = m;
    box.classList.toggle("cb-muted", m);
    muteBtn.setAttribute("aria-pressed", m ? "true" : "false");
    applyVolume(0.3);
  }
  /* The radio plays the music: its dial glows while it is on, and a click turns it off or back on. The fire keeps crackling. */
  function setRadio(on) {
    radioOn = on;
    box.classList.toggle("cb-radio-on", on);
    radioBtn.setAttribute("aria-pressed", on ? "true" : "false");
    if (!A) return;
    if (A.ctx) ramp(A.music.gain, on ? 1 : 0, on ? 1.5 : 0.6);
    else A.els.forEach(function (el) { el.muted = !on; });
  }
  function startFire() {
    if (!A.ctx) return;
    if (!A.fireBuf) A.fireBuf = crackle(A.ctx);
    var s = A.ctx.createBufferSource(); s.buffer = A.fireBuf; s.loop = true; s.connect(A.fire);
    try { s.start(); } catch (e) {}
    A.fireSrc = s;
    ramp(A.fire.gain, FIRE, 2.5);
  }
  function startMusic() {
    A.on = true; A.i = 0;
    startTrack();
    radioOn = true; box.classList.add("cb-radio-on"); radioBtn.setAttribute("aria-pressed", "true");
    A.els.forEach(function (el) { el.muted = false; });
    if (A.ctx) ramp(A.music.gain, 1, 4);
  }
  function stopSound(secs) {
    if (!A) return;
    A.on = false;
    if (A.ctx) {
      ramp(A.master.gain, 0, secs);
      setTimeout(function () {
        A.els.forEach(function (el) { try { el.pause(); } catch (e) {} });
        try { A.fireSrc && A.fireSrc.stop(); } catch (e) {}
        A.fireSrc = null; A.fire.gain.value = 0; A.music.gain.value = 0;
      }, secs * 1000 + 80);
    } else {
      A.els.forEach(function (el) { try { el.pause(); } catch (e) {} });
    }
  }
  /* The fire's sound: a low, breathing roar with ticks and the odd pop, 14 seconds joined end to start.
     Levels set by Jared on 2026-12-09: the roar at a quarter of its first level, the crackle at half. */
  var ROAR = 0.25, CRACK = 0.5, LEVEL = 1.34;   // LEVEL keeps both at the same loudness the first version had
  function crackle(ctx) {
    var sr = ctx.sampleRate, L = Math.floor(sr * 14), F = Math.floor(sr * 1), n = L + F, c, i, k;
    var buf = ctx.createBuffer(2, L, sr), tmp = [new Float32Array(n), new Float32Array(n)];
    for (c = 0; c < 2; c++) {
      var d = tmp[c], br = 0;
      for (i = 0; i < n; i++) {
        br = (br + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        d[i] = br * 1.6 * LEVEL * ROAR * (0.7 + 0.3 * Math.sin(2 * Math.PI * i / (sr * 3.7) + c * 1.3));
      }
    }
    var t = 0;
    while (true) {
      t += Math.floor(-Math.log(1 - Math.random()) * sr / 11);
      if (t >= n) break;
      var big = Math.random() < 0.07;
      var amp = (big ? 0.3 + Math.random() * 0.4 : 0.02 + Math.pow(Math.random(), 2.4) * 0.3) * LEVEL * CRACK;
      var len = Math.floor(sr * (big ? 0.015 + Math.random() * 0.035 : 0.0008 + Math.random() * 0.005));
      var dec = len / 4, pan = Math.random(), prev = 0, keep = big ? 0.25 : 0.92;
      for (k = 0; k < len && t + k < n; k++) {
        var v = Math.random() * 2 - 1, s = (v - prev * keep) * Math.exp(-k / dec) * amp; prev = v;
        tmp[0][t + k] += s * (1 - pan * 0.6); tmp[1][t + k] += s * (0.4 + pan * 0.6);
      }
    }
    for (c = 0; c < 2; c++) {
      var out = buf.getChannelData(c), src = tmp[c];
      for (i = 0; i < L; i++) out[i] = src[i];
      for (i = 0; i < F; i++) { var g = i / F; out[i] = src[i] * g + src[L + i] * (1 - g); }
    }
    return buf;
  }

  /* ---------- quiet controls ---------- */
  var idleTimer = 0;
  function wake() {
    box.classList.remove("cb-idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () { if (open) box.classList.add("cb-idle"); }, 4500);
  }

  /* ---------- in and out ---------- */
  var open = false, leaving = false, door = null, hero = null, pushed = false, inerted = [], revealTimer = 0;
  function zoomParts() { return [hero.querySelector(".sky-art"), hero.querySelector(".sky-map")]; }
  function aimZoom() {
    var dr = door.getBoundingClientRect(), hr = hero.getBoundingClientRect();
    var x = dr.left + dr.width / 2 - hr.left, y = dr.top + dr.height / 2 - hr.top;
    var parts = zoomParts();
    if (parts[0]) parts[0].style.transformOrigin = x + "px " + y + "px";
    if (parts[1]) parts[1].style.transformOrigin = (x - parts[1].offsetLeft) + "px " + (y - parts[1].offsetTop) + "px";
    return { x: dr.left + dr.width / 2, y: dr.top + dr.height / 2 };
  }
  function enter(d, sound) {
    if (open) return;
    root.classList.remove("cabin-wait");
    door = d; hero = d.closest(".hero");
    if (!hero || hero.classList.contains("gone")) return;
    open = true; leaving = false;
    build();
    setupSound(sound);
    roomKey = pickRoom();
    placeRoom();
    var ready = false, shown = false;
    img.onload = function () { ready = true; if (shown) reveal(); };
    img.onerror = function () { ready = true; if (shown) reveal(); };
    img.src = IMG + "room-" + roomKey + ".jpg";
    if (img.complete && img.naturalWidth) ready = true;

    var at = aimZoom();
    glow.style.left = at.x + "px"; glow.style.top = at.y + "px";
    var far = Math.hypot(Math.max(at.x, innerWidth - at.x), Math.max(at.y, innerHeight - at.y));
    box.style.setProperty("--gs", Math.ceil(far / 3.5));
    box.className = muted ? "cb-muted" : ""; box.hidden = false;
    void box.offsetWidth;
    root.classList.add("in-cabin");
    if (!reduce) { hero.classList.remove("cb-back", "cb-snap"); hero.style.setProperty("--cbz", 8); hero.classList.add("cb-zoom"); }
    box.classList.add("cb-entering");
    /* Lock the page behind the room */
    inerted = [];
    Array.prototype.forEach.call(document.body.children, function (el) {
      if (el !== box && !el.hasAttribute("inert") && el.tagName !== "SCRIPT") { el.setAttribute("inert", ""); inerted.push(el); }
    });
    try { history.pushState({ cabin: 1 }, ""); pushed = true; } catch (e) { pushed = false; }
    if (A) { applyVolume(0.01); startFire(); }

    revealTimer = setTimeout(function () { shown = true; if (ready) reveal(); else setTimeout(reveal, 6000); }, reduce ? 500 : 1700);
  }
  function reveal() {
    if (!open || leaving || box.classList.contains("cb-in")) return;
    fit();
    box.classList.add("cb-in");
    t0 = 0; last = 0;
    cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
    startMusic();
    wake();
    setTimeout(function () { if (open && !leaving) outBtn.focus({ preventScroll: true }); }, 400);
  }
  function exit(fromHistory) {
    if (!open || leaving) return;
    leaving = true;
    clearTimeout(revealTimer);
    stopSound(1.4);
    box.classList.add("cb-leaving");
    shade.style.opacity = 1;
    setTimeout(function () {
      cancelAnimationFrame(raf); raf = 0; sparks = [];
      /* Step back out: the painting starts close on the door and pulls back as the room fades */
      if (!reduce && hero) {
        hero.classList.add("cb-snap"); hero.classList.add("cb-zoom");
        aimZoom(); void hero.offsetWidth;
        hero.classList.remove("cb-snap"); hero.classList.add("cb-back"); hero.classList.remove("cb-zoom");
      }
      box.style.transition = "opacity 1.2s ease"; box.style.opacity = 0;
      setTimeout(done, 1300);
    }, 900);
    if (!fromHistory && pushed) { pushed = false; try { history.back(); } catch (e) {} }
  }
  function done() {
    box.hidden = true; box.className = ""; box.style.transition = ""; box.style.opacity = ""; shade.style.opacity = "";
    inerted.forEach(function (el) { el.removeAttribute("inert"); }); inerted = [];
    root.classList.remove("in-cabin");
    if (hero) hero.classList.remove("cb-back", "cb-zoom", "cb-snap");
    open = false; leaving = false;
    /* Let the phone's audio rest until the next visit; the door's click wakes it again */
    if (A && A.ctx) try { A.ctx.suspend(); } catch (e) {}
    if (door && door.offsetParent) door.focus({ preventScroll: true });
  }
  window.addEventListener("popstate", function () { if (open && !leaving) { pushed = false; exit(true); } });
  document.addEventListener("keydown", function (e) { if (open && (e.key === "Escape" || e.key === "Esc")) { e.preventDefault(); exit(false); } });
  window.addEventListener("resize", function () { if (open && box.classList.contains("cb-in")) fit(); });

  /* For checking from the console: which room, and whether the sound is running */
  function state() {
    return { open: open, room: roomKey, radio: radioOn, music: A && A.ctx ? +A.music.gain.value.toFixed(2) : null, sound: A ? (A.ctx ? A.ctx.state : "plain") : "none",
             playing: A ? A.els.map(function (el) { return !el.paused && el.getAttribute("data-m") === "1"; }) : [], at: A ? A.els.map(function (el) { return Math.round(el.currentTime); }) : [] };
  }
  window.WCCabin = { enter: enter, exit: function () { exit(false); }, room: pickRoom, state: state };
})();
