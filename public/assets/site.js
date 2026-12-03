/* Jared White Consulting - site behavior. Plain JavaScript, no build step, no libraries.
   Edit the CONFIG block for links and backend addresses. */
var CONFIG = {
  BOOK_URL: "https://calendar.app.google/QzWCcHwZWCmaJaad9"
};
/* The assessment lives in /assets/journey.js. The old tech check and AI readiness quiz were removed in layer 5 of T071. */

(function () {
  function $(id) { return document.getElementById(id); }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }

  /* ---------- nav ---------- */
  var burger = $("burger"), menu = $("menu");
  if (burger && menu) {
    burger.onclick = function () {
      var open = menu.className.indexOf("open") < 0;
      menu.className = open ? "menu open" : "menu";
      burger.setAttribute("aria-expanded", open ? "true" : "false");
    };
  }

  /* ---------- reveal on scroll (only for content that starts below the fold) ---------- */
  if (window.IntersectionObserver && !(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches)) {
    document.documentElement.className += " js";
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.className += " rv-in"; io.unobserve(e.target); } });
    }, { rootMargin: "0px 0px -8% 0px", threshold: .08 });
    each(document.querySelectorAll("main section .head, main section .grid > *, main section .path > *, .about > *, .bridge"), function (el) {
      if (el.getBoundingClientRect().top < window.innerHeight) return;
      var i = Array.prototype.indexOf.call(el.parentNode.children, el);
      el.className += " rv"; el.style.setProperty("--d", Math.min(i, 5) * 70 + "ms"); io.observe(el);
    });
  }

  /* ---------- flip cards ---------- */
  each(document.querySelectorAll(".flip"), function (b) {
    b.addEventListener("click", function () {
      var on = b.className.indexOf(" on") < 0;
      b.className = on ? b.className + " on" : b.className.replace(" on", "");
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  });

})();
