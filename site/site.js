// The landing page's script (#468): install tabs (the visitor's OS first),
// copy buttons, the app-view tabs and the live pods table. Without it, every
// install panel shows and the first view stays. The 3D hero is hero.js.
(function () {
  "use strict";
  document.documentElement.classList.add("js");

  function os() {
    var p = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "").toLowerCase();
    var ua = navigator.userAgent.toLowerCase();
    if (p.indexOf("win") === 0 || ua.indexOf("windows") >= 0) return "windows";
    if (p.indexOf("mac") === 0 || ua.indexOf("mac os") >= 0) return "mac";
    if (p.indexOf("linux") >= 0 || ua.indexOf("linux") >= 0) return "linux";
    return "";
  }

  var list = document.querySelector(".tablist");
  if (list) {
    var tabs = Array.prototype.slice.call(list.querySelectorAll('[role="tab"]'));
    var select = function (tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute("aria-selected", on ? "true" : "false");
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
      });
      if (focus) tab.focus();
    };
    var mine = os();
    var first =
      tabs.filter(function (t) {
        return mine && (t.getAttribute("data-os") || "").split(" ").indexOf(mine) >= 0;
      })[0] || tabs[0];
    select(first, false);
    tabs.forEach(function (t, i) {
      t.addEventListener("click", function () {
        select(t, false);
      });
      t.addEventListener("keydown", function (e) {
        var next = null;
        if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
        else if (e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
        else if (e.key === "Home") next = tabs[0];
        else if (e.key === "End") next = tabs[tabs.length - 1];
        if (next) {
          e.preventDefault();
          select(next, true);
        }
      });
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll(".cmd button"), function (b) {
    b.addEventListener("click", function () {
      var text = b.parentNode.querySelector("pre").textContent;
      var done = function (label) {
        b.textContent = label;
        setTimeout(function () {
          b.textContent = "Copy";
        }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          function () {
            done("Copied");
          },
          function () {
            done("Select and copy");
          },
        );
      } else {
        done("Select and copy");
      }
    });
  });
  // The app views: tabs over the real screenshots.
  var views = Array.prototype.slice.call(document.querySelectorAll(".views [role='tab']"));
  var shot = document.querySelector("#view-panel img");
  // The screenshot of each tab, kept here rather than read from the markup.
  var srcs = { "v-overview": "img/overview-dark.png", "v-pods": "img/pods-dark.png", "v-logs": "img/logs-dark.png", "v-env": "img/pod-env-dark.png", "v-term": "img/terminal-dark.png" };
  if (views.length && shot) {
    views.forEach(function (v) {
      var img = new Image();
      img.src = srcs[v.id];
    });
    var pick = function (tab, focus) {
      views.forEach(function (v) {
        var on = v === tab;
        v.setAttribute("aria-selected", on ? "true" : "false");
        v.tabIndex = on ? 0 : -1;
      });
      document.getElementById("view-panel").setAttribute("aria-labelledby", tab.id);
      shot.classList.add("swap");
      setTimeout(function () {
        shot.src = srcs[tab.id];
        shot.alt = tab.getAttribute("data-alt");
        shot.classList.remove("swap");
      }, 140);
      if (focus) tab.focus();
    };
    views.forEach(function (v, i) {
      v.addEventListener("click", function () { pick(v, false); });
      v.addEventListener("keydown", function (e) {
        var n = null;
        if (e.key === "ArrowRight") n = views[(i + 1) % views.length];
        else if (e.key === "ArrowLeft") n = views[(i - 1 + views.length) % views.length];
        if (n) { e.preventDefault(); pick(n, true); }
      });
    });
  }

  // The live pods table: the watch events of the demo namespace, on a loop.
  var card = document.querySelector(".table-card");
  if (card) {
    var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var row = function (n) { return card.querySelector('[data-row="' + n + '"]'); };
    var ev = card.querySelector("[data-event]");
    var kind = card.querySelector(".tc-kind");
    var restarts = 4;
    var setStatus = function (r, cls, text) {
      var s = r.querySelector(".st");
      s.className = "st " + cls;
      s.textContent = text;
      r.classList.remove("flash");
      void r.offsetWidth;
      r.classList.add("flash");
    };
    var steps = [
      function () { setStatus(row("crashed"), "st-ok", "Running"); row("crashed").children[1].textContent = "1/1"; kind.textContent = "MODIFIED"; ev.textContent = "pod/crashed: Started container app"; },
      function () { restarts++; setStatus(row("crashed"), "st-bad", "Error"); row("crashed").children[1].textContent = "0/1"; row("crashed").querySelector("[data-restarts]").textContent = restarts; ev.textContent = "pod/crashed: container app exited with code 1"; },
      function () { setStatus(row("crashed"), "st-bad", "CrashLoopBackOff"); ev.textContent = "pod/crashed: Back-off restarting failed container app"; },
      function () { setStatus(row("hungry"), "st-wait", "Pending"); kind.textContent = "WARNING"; ev.textContent = "pod/hungry: 0/2 nodes are available: 1 Insufficient cpu"; },
      function () { setStatus(row("web"), "st-ok", "Running"); kind.textContent = "MODIFIED"; ev.textContent = "pod/web-7d4b9c8f6-8rlzn: Readiness probe succeeded"; }
    ];
    var i = 0, timerId = null, paused = reduce;
    var run = function () { if (!paused) { steps[i % steps.length](); i++; } };
    var startLoop = function () { if (!timerId) timerId = setInterval(run, 2800); };
    var stopLoop = function () { clearInterval(timerId); timerId = null; };
    var pause = card.querySelector(".tc-pause");
    pause.setAttribute("aria-pressed", paused ? "true" : "false");
    pause.textContent = paused ? "Play" : "Pause";
    pause.addEventListener("click", function () {
      paused = !paused;
      pause.setAttribute("aria-pressed", paused ? "true" : "false");
      pause.textContent = paused ? "Play" : "Pause";
      if (!paused) run();
    });
    card.addEventListener("mouseenter", function () { if (!paused) { stopLoop(); run(); startLoop(); } });
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (es) { es[0].isIntersecting ? startLoop() : stopLoop(); }).observe(card);
    } else startLoop();
  }
})();
