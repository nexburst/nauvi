// Interactive components for the nauvi landing page:
// 1) nav scroll-spy (rAF-throttled) & mobile sheet (Escape + outside click)
// 2) theme-aware workspace 260ms directional clip-wipe switcher + live demo/crashed HUD
// 3) visibility-gated causal Kubernetes watch console with keyboard-accessible row triggers
// 4) user-driven 6-provider Cluster Guard Matrix (accessible tablist + context rows)
// 5) Ask AI docked diagnostic trace (plays once on scroll arrival / agent switch / Replay, then holds)
// 6) interactive CLI terminal (instant on keyboard nav, Home/End support, play-once-and-settle on click/Replay)
// 7) OS install tabs + truthful Copy -> Copied confirmation
(function () {
  "use strict";
  document.documentElement.classList.add("js");

  var reduceQ = window.matchMedia("(prefers-reduced-motion: reduce)");
  var lightQ = window.matchMedia("(prefers-color-scheme: light)");
  var isReduced = function () { return reduceQ.matches; };
  // The theme is the system's unless the visitor picked one with the theme
  // button: html.light or html.navy (the class names tokens.css already uses).
  var root = document.documentElement;
  var isLight = function () {
    return root.classList.contains("light") || (!root.classList.contains("navy") && lightQ.matches);
  };
  var themeSuffix = function () { return isLight() ? "-light.png" : "-dark.png"; };
  var themeBtn = document.querySelector("[data-theme-toggle]");
  var themeSource = document.querySelector("[data-theme-source]");
  var syncTheme = function () {
    if (themeBtn) themeBtn.setAttribute("aria-label", isLight() ? "Switch to dark theme" : "Switch to light theme");
    // <source media> only knows the system theme; point it at the chosen one.
    if (themeSource) themeSource.media = isLight() ? "all" : "not all";
  };
  syncTheme();
  lightQ.addEventListener("change", syncTheme);
  if (themeBtn) themeBtn.addEventListener("click", function () {
    var next = isLight() ? "navy" : "light";
    root.classList.remove("light", "navy");
    root.classList.add(next);
    try { localStorage.setItem("nauvi-theme", next); } catch (e) { /* private mode: theme lasts for this page */ }
    syncTheme();
    window.dispatchEvent(new Event("nauvi-theme"));
  });

  // ---- 1. Nav mobile toggle & rAF-throttled active section scroll-spy ----
  var header = document.querySelector("header.nav");
  var toggle = header && header.querySelector(".nav__toggle");
  if (toggle && header) {
    var closeMenu = function (refocus) {
      if (!header.classList.contains("is-open")) return;
      header.classList.remove("is-open");
      toggle.setAttribute("aria-expanded", "false");
      if (refocus) toggle.focus();
    };
    toggle.addEventListener("click", function () {
      var open = header.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        var firstLink = header.querySelector(".nav__link");
        if (firstLink) firstLink.focus();
      }
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeMenu(true); });
    document.addEventListener("click", function (e) {
      if (header.classList.contains("is-open") && !header.contains(e.target)) closeMenu(false);
    });
    header.addEventListener("focusout", function (e) {
      if (e.relatedTarget && !header.contains(e.relatedTarget)) closeMenu(false);
    });
    header.querySelectorAll(".nav__link").forEach(function (a) {
      a.addEventListener("click", function () { closeMenu(false); });
    });
  }

  var navLinks = Array.prototype.slice.call(document.querySelectorAll('.nav__link[href^="#"]'));
  var tracked = navLinks.map(function (a) {
    return { link: a, el: document.querySelector(a.getAttribute("href")), top: 0 };
  }).filter(function (x) { return !!x.el; });
  var installSec = document.getElementById("install");
  var installTop = 0;

  if (tracked.length) {
    var measureNav = function () {
      tracked.forEach(function (t) { t.top = t.el.offsetTop; });
      installTop = installSec ? installSec.offsetTop : Infinity;
    };
    var navRaf = 0;
    var setActiveNav = function () {
      navRaf = 0;
      var y = window.scrollY + window.innerHeight * 0.35;
      var cur = null;
      if (y < installTop) {
        for (var k = 0; k < tracked.length; k++) {
          if (tracked[k].top <= y) cur = tracked[k];
        }
      }
      tracked.forEach(function (t) {
        var on = t === cur;
        t.link.classList.toggle("is-active", on);
        if (on) t.link.setAttribute("aria-current", "location");
        else t.link.removeAttribute("aria-current");
      });
    };
    var onScrollNav = function () {
      if (!navRaf) navRaf = requestAnimationFrame(setActiveNav);
    };
    measureNav();
    window.addEventListener("resize", function () { measureNav(); onScrollNav(); }, { passive: true });
    window.addEventListener("scroll", onScrollNav, { passive: true });
    setActiveNav();
  }

  // ---- 2. Theme-aware Workspace 260ms directional clip-wipe + live HUD ----
  var views = Array.prototype.slice.call(document.querySelectorAll(".views [role='tab']"));
  var viewPanel = document.getElementById("view-panel");
  var viewStage = viewPanel && viewPanel.querySelector(".app-stage");
  var currImg = viewPanel && viewPanel.querySelector("img.app-curr");
  var currSource = viewPanel && viewPanel.querySelector(".app-pic source");
  var viewLabel = viewPanel && viewPanel.querySelector("[data-view-label]");
  var hudPill = viewPanel && viewPanel.querySelector("[data-hud-pill]");
  var hudDetail = viewPanel && viewPanel.querySelector("[data-hud-detail]");
  var prevImg = null;
  var viewBases = {
    "v-overview": "img/overview",
    "v-pods": "img/pods",
    "v-logs": "img/logs",
    "v-env": "img/pod-env",
    "v-term": "img/terminal",
  };
  var srcFor = function (id) { return (viewBases[id] || "img/overview") + themeSuffix(); };

  if (views.length && currImg && viewStage) {
    var ensurePrev = function () {
      if (prevImg) return prevImg;
      prevImg = document.createElement("img");
      prevImg.className = "app-prev";
      prevImg.width = 1280;
      prevImg.height = 800;
      prevImg.alt = "";
      prevImg.setAttribute("aria-hidden", "true");
      prevImg.decoding = "async";
      viewStage.prepend(prevImg);
      return prevImg;
    };

    var syncCurrPicture = function (id, alt) {
      var base = viewBases[id] || "img/overview";
      var nextLight = base + "-light.png";
      var nextDark = base + "-dark.png";
      if (currSource && currSource.getAttribute("srcset") !== nextLight) currSource.srcset = nextLight;
      if (currImg.getAttribute("src") !== nextDark) currImg.src = nextDark;
      if (alt) currImg.alt = alt;
    };

    var preloadViews = function () {
      var suf = themeSuffix();
      views.forEach(function (v) {
        var img = new Image();
        img.src = (viewBases[v.id] || "img/overview") + suf;
      });
    };
    if ("IntersectionObserver" in window) {
      var pio = new IntersectionObserver(function (e) {
        if (e[0].isIntersecting) { pio.disconnect(); preloadViews(); }
      }, { rootMargin: "600px 0px" });
      pio.observe(viewPanel);
    } else preloadViews();

    var curIdx = 0;

    var retheme = function () {
      var active = views[curIdx] || views[0];
      if (prevImg) prevImg.src = srcFor(active.id);
      preloadViews();
    };
    lightQ.addEventListener("change", retheme);
    window.addEventListener("nauvi-theme", retheme);

    var pickView = function (tab, focus) {
      var nextIdx = views.indexOf(tab);
      if (nextIdx < 0) return;
      var dir = nextIdx >= curIdx ? "wipe-fwd" : "wipe-bwd";
      var oldSrc = currImg.currentSrc || srcFor((views[curIdx] || views[0]).id);
      curIdx = nextIdx;
      views.forEach(function (v) {
        var on = v === tab;
        v.setAttribute("aria-selected", on ? "true" : "false");
        v.tabIndex = on ? 0 : -1;
      });
      viewPanel.setAttribute("aria-labelledby", tab.id);
      if (viewLabel) viewLabel.textContent = tab.getAttribute("data-label") || "";
      if (hudPill) {
        hudPill.textContent = tab.getAttribute("data-hud-state") || "";
        hudPill.className = "hud-pill " + (tab.getAttribute("data-hud-cls") || "hud-ok");
      }
      if (hudDetail) hudDetail.textContent = tab.getAttribute("data-hud-detail") || "";

      var alt = tab.getAttribute("data-alt");
      if (isReduced()) {
        if (prevImg) prevImg.src = srcFor(tab.id);
        syncCurrPicture(tab.id, alt);
      } else {
        var p = ensurePrev();
        p.src = oldSrc;
        currImg.classList.remove("wipe-fwd", "wipe-bwd");
        syncCurrPicture(tab.id, alt);
        requestAnimationFrame(function () { currImg.classList.add(dir); });
      }
      if (focus) tab.focus();
    };
    views.forEach(function (v, i) {
      v.addEventListener("click", function () { pickView(v, false); });
      v.addEventListener("keydown", function (e) {
        var n = null;
        if (e.key === "ArrowRight") n = views[(i + 1) % views.length];
        else if (e.key === "ArrowLeft") n = views[(i - 1 + views.length) % views.length];
        else if (e.key === "Home") n = views[0];
        else if (e.key === "End") n = views[views.length - 1];
        if (n) { e.preventDefault(); pickView(n, true); }
      });
    });
  }

  // ---- 3. Visibility-gated causal Kubernetes watch console ----
  var watchBox = document.querySelector(".watch-console");
  if (watchBox) {
    var row = function (n) { return watchBox.querySelector('[data-row="' + n + '"]'); };
    var feed = watchBox.querySelector("[data-watch-feed]");
    var watchStatus = watchBox.querySelector("[data-watch-status]");
    var restarts = 4;
    var deliverT = null, arriveT = null;

    var updateRow = function (r, stCls, stText, sqCls, sqLabel, flashCls) {
      if (!r) return;
      var s = r.querySelector(".st");
      s.className = "st " + stCls;
      s.textContent = stText;
      var sq = r.querySelector(".csq");
      if (sq && sqCls) {
        sq.className = "csq " + sqCls;
        var sp = sq.querySelector("span");
        if (sp && sqLabel) sp.textContent = sqLabel;
        if (sqLabel) {
          var parts = sqLabel.split("/");
          if (parts.length === 2) sq.setAttribute("aria-label", parts[0] + " of " + parts[1] + " ready");
        }
      }
      r.classList.remove("flash", "flash-warn", "flash-bad");
      if (!isReduced()) {
        requestAnimationFrame(function () { r.classList.add(flashCls || "flash"); });
      }
    };

    var pushFeed = function (kindText, kindCls, msg, announce) {
      if (feed) {
        feed.querySelectorAll("li").forEach(function (li, idx) {
          li.classList.remove("is-latest");
          var ageEl = li.querySelector(".tc-age");
          if (ageEl) ageEl.textContent = ((idx + 1) * 3) + "s";
        });
        var li = document.createElement("li");
        li.className = "tc-event is-latest";
        var spKind = document.createElement("span");
        spKind.className = "tc-kind " + (kindCls || "");
        spKind.textContent = kindText;
        var spMsg = document.createElement("span");
        spMsg.className = "tc-msg";
        spMsg.textContent = msg;
        var spAge = document.createElement("span");
        spAge.className = "tc-age";
        spAge.textContent = "0s";
        li.append(spKind, spMsg, spAge);
        feed.prepend(li);
        while (feed.children.length > 3) feed.lastElementChild.remove();
      }
      if (announce && watchStatus) {
        watchStatus.textContent = kindText + ": " + msg;
      }
    };

    var cancelDelivery = function () {
      clearTimeout(deliverT); deliverT = null;
      clearTimeout(arriveT); arriveT = null;
      watchBox.classList.remove("is-pulse", "is-arrived");
    };

    var dispatchWatch = function (applyFn) {
      cancelDelivery();
      if (isReduced()) { applyFn(); return; }
      requestAnimationFrame(function () {
        watchBox.classList.add("is-pulse");
        deliverT = setTimeout(function () {
          watchBox.classList.remove("is-pulse");
          watchBox.classList.add("is-arrived");
          applyFn();
          arriveT = setTimeout(function () { watchBox.classList.remove("is-arrived"); }, 560);
        }, 420);
      });
    };

    var watchSteps = [
      function (announce) {
        dispatchWatch(function () {
          updateRow(row("crashed"), "st-ok", "Running", "csq-ok", "1/1", "flash");
          pushFeed("MODIFIED", "is-ok", "pod/crashed: Started container app on worker-3", announce);
        });
      },
      function (announce) {
        dispatchWatch(function () {
          restarts++;
          updateRow(row("crashed"), "st-bad", "Error", "csq-bad", "0/1", "flash-bad");
          row("crashed").querySelector("[data-restarts]").textContent = restarts;
          pushFeed("MODIFIED", "is-bad", "pod/crashed: container app exited with code 1", announce);
        });
      },
      function (announce) {
        dispatchWatch(function () {
          updateRow(row("crashed"), "st-bad", "CrashLoopBackOff", "csq-bad", "0/1", "flash-bad");
          pushFeed("MODIFIED", "is-bad", "pod/crashed: Back-off restarting failed container app", announce);
        });
      },
      function (announce) {
        dispatchWatch(function () {
          updateRow(row("hungry"), "st-wait", "Pending", "csq-wait", "0/1", "flash-warn");
          pushFeed("WARNING", "", "pod/hungry: 0/2 nodes available: 1 Insufficient cpu on worker-2", announce);
        });
      },
      function (announce) {
        dispatchWatch(function () {
          updateRow(row("web"), "st-ok", "Running", "csq-ok", "1/1", "flash");
          pushFeed("MODIFIED", "is-ok", "pod/web-7d4b9c8f6-8rlzn: Readiness probe succeeded", announce);
        });
      },
    ];

    var wi = 0, wTimer = null, wVisible = false, wPaused = false;
    var runWatch = function () { if (!isReduced() && wVisible) { watchSteps[wi % watchSteps.length](false); wi++; } };
    var startWatch = function () { if (!wTimer && !isReduced() && wVisible && !wPaused) wTimer = setInterval(runWatch, 3200); };
    var stopWatch = function () { clearInterval(wTimer); wTimer = null; cancelDelivery(); };

    watchBox.querySelectorAll("tbody tr").forEach(function (tr) {
      var trigger = function () {
        var idx = parseInt(tr.getAttribute("data-step") || "0", 10);
        watchSteps[idx % watchSteps.length](true);
      };
      var btn = tr.querySelector(".tc-row-btn");
      if (btn) {
        btn.addEventListener("click", function (e) { e.stopPropagation(); trigger(); });
      }
      tr.addEventListener("click", trigger);
    });

    // The watch replays every 3.2 s; Pause stops it (WCAG 2.2.2).
    var wToggle = watchBox.querySelector("[data-watch-toggle]");
    var wState = watchBox.querySelector("[data-watch-state]");
    if (wToggle) {
      wToggle.hidden = isReduced();
      wToggle.addEventListener("click", function () {
        wPaused = !wPaused;
        wToggle.textContent = wPaused ? "Resume" : "Pause";
        if (wState) wState.textContent = wPaused ? "Paused" : "Watching";
        if (wPaused) stopWatch(); else startWatch();
      });
    }

    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        wVisible = entries[0].isIntersecting;
        if (wVisible && !isReduced()) startWatch();
        else stopWatch();
      }, { threshold: 0.25 }).observe(watchBox);
    }
    reduceQ.addEventListener("change", function () {
      if (wToggle) wToggle.hidden = isReduced();
      if (isReduced()) stopWatch();
      else if (wVisible) startWatch();
    });
  }

  // ---- 4. User-driven 6-provider Cluster Guard Matrix (.fleet) ----
  var ctxBox = document.querySelector(".ctx");
  if (ctxBox) {
    var ctxData = {
      eks: { badge: "Read-only enforced", cls: "ctx-badge--ro", title: "Delete pod/api in eks-prod-eu-west?", body: "Refused by the backend: eks-prod-eu-west is marked read-only. Auth runs aws eks get-token only after approval." },
      gke: { badge: "Confirmation required", cls: "ctx-badge--warn", title: "Scale deploy/web in gke-staging?", body: "gke-staging is protected: nauvi asks for the cluster name before every write. Auth runs gke-gcloud-auth-plugin only after approval." },
      aks: { badge: "Exec plugin approved", cls: "ctx-badge--ok", title: "Connected via kubelogin", body: "aks-payments-us authenticates through Azure kubelogin with explicit user approval and standard RBAC gating." },
      kubeadm: { badge: "Client certificate", cls: "ctx-badge--ok", title: "Direct API server TLS", body: "baremetal-dc1 connects straight from your kubeconfig client cert with zero external binaries." },
      kind: { badge: "Live watch connected", cls: "ctx-badge--ok", title: "Streaming kind-nauvi-test", body: "9 namespaces · 21 pods · 2 nodes ready · live watch stream active at under 5 MB RSS." },
      k3s: { badge: "Auto-disconnected", cls: "ctx-badge--idle", title: "k3s-edge is idle", body: "Disconnected after the idle timeout: 0 MB backend memory until you select it again." },
    };
    var ctxRows = Array.prototype.slice.call(ctxBox.querySelectorAll(".ctx-row"));
    var flBtns = Array.prototype.slice.call(document.querySelectorAll("[data-ctx-pick]"));
    var ctxCard = ctxBox.querySelector("[data-ctx-card]");
    var ctxBadge = ctxBox.querySelector("[data-ctx-badge]");
    var ctxTitle = ctxBox.querySelector("[data-ctx-title]");
    var ctxBody = ctxBox.querySelector("[data-ctx-body]");
    var cSwapT = null;

    var selectCtx = function (id, focusTab) {
      var d = ctxData[id];
      if (!d) return;
      clearTimeout(cSwapT);
      ctxRows.forEach(function (r) {
        var on = r.getAttribute("data-ctx") === id;
        r.classList.toggle("ctx-on", on);
        r.setAttribute("aria-pressed", on ? "true" : "false");
      });
      var activeTabId = "";
      flBtns.forEach(function (b) {
        var on = b.getAttribute("data-ctx-pick") === id;
        b.classList.toggle("is-lit", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
        if (on) {
          activeTabId = b.id;
          if (focusTab) b.focus();
        }
      });
      if (ctxCard && activeTabId) ctxCard.setAttribute("aria-labelledby", activeTabId);
      var apply = function () {
        ctxBadge.textContent = d.badge;
        ctxBadge.className = "ctx-badge " + d.cls;
        ctxTitle.textContent = d.title;
        ctxBody.textContent = d.body;
        ctxCard.classList.remove("is-swap");
      };
      if (!isReduced()) {
        ctxCard.classList.add("is-swap");
        cSwapT = setTimeout(apply, 110);
      } else apply();
    };

    ctxRows.forEach(function (r) {
      r.addEventListener("click", function () { selectCtx(r.getAttribute("data-ctx"), false); });
    });
    flBtns.forEach(function (b, i) {
      b.addEventListener("click", function () { selectCtx(b.getAttribute("data-ctx-pick"), false); });
      b.addEventListener("keydown", function (e) {
        var n = null;
        if (e.key === "ArrowRight") n = flBtns[(i + 1) % flBtns.length];
        else if (e.key === "ArrowLeft") n = flBtns[(i - 1 + flBtns.length) % flBtns.length];
        else if (e.key === "Home") n = flBtns[0];
        else if (e.key === "End") n = flBtns[flBtns.length - 1];
        if (n) { e.preventDefault(); selectCtx(n.getAttribute("data-ctx-pick"), true); }
      });
    });
  }

  // ---- 5. Ask AI docked diagnostic trace ----
  var askSection = document.getElementById("agents");
  if (askSection) {
    var askPanel = document.getElementById("ask-panel");
    var agentTabs = Array.prototype.slice.call(askSection.querySelectorAll(".ask-agents [role='tab']"));
    var agentPrompt = askSection.querySelector("[data-agent-prompt]");
    var agentBin = askSection.querySelector("[data-agent-bin]");
    var agentSteps = Array.prototype.slice.call(askSection.querySelectorAll("[data-agent-steps] li"));
    var agentStepLbl = askSection.querySelector("[data-agent-step-lbl]");
    var agentVerdict = askSection.querySelector("[data-agent-verdict]");
    var replayBtn = askSection.querySelector("[data-ask-replay]");

    var agentInfo = {
      claude: {
        bin: "claude --skill nauvi",
        prompt: "Pod demo/crashed in namespace demo on kind-nauvi-test is in CrashLoopBackOff. Find out why and propose the fix. Ask before changing anything.",
      },
      codex: {
        bin: "codex --skill nauvi",
        prompt: "Inspect demo/crashed on kind-nauvi-test with nauvi problems, describe, and previous logs. Report the exit reason and wait for approval.",
      },
      gemini: {
        bin: "gemini --skill nauvi",
        prompt: "Diagnose CrashLoopBackOff on demo/crashed in kind-nauvi-test using the nauvi skill. Show the failing container log before suggesting a patch.",
      },
    };

    var aTimers = [], aPromptT = null, askPlayed = false;
    var clearAskTimers = function () { aTimers.forEach(clearTimeout); aTimers = []; };

    var setAskStage = function (stage) {
      agentSteps.forEach(function (li, idx) {
        li.classList.remove("is-wait", "is-run", "is-done");
        if (stage >= 3 || idx < stage) li.classList.add("is-done");
        else if (idx === stage) li.classList.add("is-run");
        else li.classList.add("is-wait");
      });
      if (agentStepLbl) agentStepLbl.textContent = stage >= 3 ? "3 of 3 checks complete" : "Running check " + (stage + 1) + " of 3…";
      if (agentVerdict) agentVerdict.classList.toggle("is-on", stage >= 3);
    };

    var playAskOnce = function () {
      clearAskTimers();
      askPlayed = true;
      if (isReduced()) { setAskStage(3); return; }
      setAskStage(0);
      aTimers.push(setTimeout(function () { setAskStage(1); }, 720));
      aTimers.push(setTimeout(function () { setAskStage(2); }, 1440));
      aTimers.push(setTimeout(function () { setAskStage(3); }, 2160));
    };

    if (replayBtn) replayBtn.addEventListener("click", playAskOnce);

    var pickAgent = function (tab, focus) {
      var id = tab.getAttribute("data-agent");
      var info = agentInfo[id];
      clearTimeout(aPromptT);
      agentTabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute("aria-selected", on ? "true" : "false");
        t.tabIndex = on ? 0 : -1;
      });
      if (askPanel) askPanel.setAttribute("aria-labelledby", tab.id);
      if (info) {
        if (agentBin) agentBin.textContent = info.bin;
        if (agentPrompt) {
          if (isReduced() || focus) agentPrompt.textContent = info.prompt;
          else {
            agentPrompt.classList.add("is-swap");
            aPromptT = setTimeout(function () { agentPrompt.textContent = info.prompt; agentPrompt.classList.remove("is-swap"); }, 110);
          }
        }
      }
      if (focus) { clearAskTimers(); setAskStage(3); tab.focus(); }
      else playAskOnce();
    };
    agentTabs.forEach(function (t, i) {
      t.addEventListener("click", function () { pickAgent(t, false); });
      t.addEventListener("keydown", function (e) {
        var n = null;
        if (e.key === "ArrowRight") n = agentTabs[(i + 1) % agentTabs.length];
        else if (e.key === "ArrowLeft") n = agentTabs[(i - 1 + agentTabs.length) % agentTabs.length];
        else if (e.key === "Home") n = agentTabs[0];
        else if (e.key === "End") n = agentTabs[agentTabs.length - 1];
        if (n) { e.preventDefault(); pickAgent(n, true); }
      });
    });

    reduceQ.addEventListener("change", function () {
      if (isReduced()) { clearAskTimers(); setAskStage(3); }
    });

    if ("IntersectionObserver" in window) {
      var userScrolled = false;
      window.addEventListener("wheel", function () { userScrolled = true; }, { once: true, passive: true });
      window.addEventListener("touchmove", function () { userScrolled = true; }, { once: true, passive: true });
      new IntersectionObserver(function (entries, obs) {
        if (entries[0].isIntersecting && userScrolled && !askPlayed && !isReduced()) {
          playAskOnce();
          obs.disconnect();
        }
      }, { threshold: 0.45 }).observe(askSection);
    }
  }

  // ---- 6. Interactive CLI terminal ----
  var cliSection = document.getElementById("cli");
  if (cliSection) {
    var cliPanel = document.getElementById("cli-panel");
    var cliTabs = Array.prototype.slice.call(cliSection.querySelectorAll(".cli-rail [role='tab']"));
    var cliComment = cliSection.querySelector("[data-cli-comment]");
    var cliCmd = cliSection.querySelector("[data-cli-cmd]");
    var cliCaret = cliSection.querySelector("[data-cli-caret]");
    var cliLinesBox = cliSection.querySelector("[data-cli-lines]");
    var cliReplayBtn = cliSection.querySelector("[data-cli-replay]");

    var cliData = {
      problems: {
        comment: "# only what is wrong, and why",
        cmd: "nauvi problems -n demo",
        lines: [
          { cls: "o-head", text: "NAME     NS       STATUS            RESTARTS  REASON" },
          { cls: "o-bad", text: "crashed  demo     CrashLoopBackOff  4         Exit 1: missing DB_URL" },
          { cls: "o-warn", text: "hungry   default  Pending           0         Insufficient cpu (0/2)" },
          { cls: "o-head", text: " " },
          { cls: "o-dim", text: "WARNING  4x  pod/crashed  Back-off restarting container app" },
          { cls: "o-dim", text: "WARNING  2x  pod/hungry   FailedScheduling: Insufficient cpu" },
          { cls: "o-ok", text: "2 problems in kind-nauvi-test · 38 ms (cached API discovery)" },
        ],
      },
      logs: {
        comment: "# merge logs from every pod of a Deployment",
        cmd: "nauvi logs deploy/web -f",
        lines: [
          { cls: "o-head", text: "POD        TIME      LINE" },
          { cls: "o-ok", text: "web-8rlzn  08:14:02  GET /healthz 200 1.2ms" },
          { cls: "o-ok", text: "web-4kp2m  08:14:02  POST /cart/checkout 201 18.4ms" },
          { cls: "o-warn", text: "web-8rlzn  08:14:03  cache miss product:sku-904 (rebuilt)" },
          { cls: "o-ok", text: "web-4kp2m  08:14:04  GET /api/orders/8412 200 4.1ms" },
          { cls: "o-dim", text: "streaming 2 pods in deploy/web · Ctrl-C to stop" },
        ],
      },
      crds: {
        comment: "# any kind, CRDs included, with server columns",
        cmd: "nauvi get certificates.cert-manager.io -A",
        lines: [
          { cls: "o-head", text: "NAMESPACE  NAME          READY  ISSUER            AGE" },
          { cls: "o-ok", text: "ingress    api-tls       True   letsencrypt-prod  42d" },
          { cls: "o-ok", text: "shop       checkout-tls  True   letsencrypt-prod  19d" },
          { cls: "o-ok", text: "internal   webhook-tls   True   selfsigned-ca     88d" },
          { cls: "o-dim", text: "discovered via cert-manager.io/v1 · server columns · 29 ms" },
        ],
      },
      watch: {
        comment: "# stream live Kubernetes API events",
        cmd: "nauvi watch pods -n demo",
        lines: [
          { cls: "o-head", text: "EVENT     OBJECT         READY  STATUS            DETAIL" },
          { cls: "o-ok", text: "MODIFIED  pod/web-8rlzn  1/1    Running           probe ok" },
          { cls: "o-bad", text: "MODIFIED  pod/crashed    0/1    Error             exit code 1" },
          { cls: "o-bad", text: "MODIFIED  pod/crashed    0/1    CrashLoopBackOff  back-off 40s" },
          { cls: "o-warn", text: "WARNING   pod/hungry     0/1    Pending           Insufficient cpu" },
          { cls: "o-dim", text: "watching pods in demo (resourceVersion 48291)" },
        ],
      },
      mcp: {
        comment: "# register the read-only MCP server with Claude Code",
        cmd: "claude mcp add nauvi -- nauvi mcp",
        lines: [
          { cls: "o-ok", text: "Added stdio MCP server nauvi" },
          { cls: "o-head", text: "READ TOOLS (8 enabled by default)" },
          { cls: "o-dim", text: "  contexts · get · describe · problems · logs · events · yaml" },
          { cls: "o-head", text: "WRITE GUARD" },
          { cls: "o-warn", text: "  scale, restart, delete stay off until --allow-writes" },
        ],
      },
    };

    var curKey = "problems", cliTimers = [], cliPlayed = false;
    var clearCli = function () { cliTimers.forEach(clearTimeout); cliTimers = []; };

    var renderFinished = function (key) {
      clearCli();
      var d = cliData[key];
      if (!d) return;
      cliComment.textContent = d.comment;
      cliCmd.textContent = d.cmd;
      if (cliCaret) cliCaret.classList.add("is-settled");
      cliLinesBox.textContent = "";
      d.lines.forEach(function (l) {
        var div = document.createElement("div");
        div.className = "cli-ln " + l.cls + " is-in";
        div.textContent = l.text;
        cliLinesBox.appendChild(div);
      });
    };

    var playCommandOnce = function (key) {
      clearCli();
      cliPlayed = true;
      var d = cliData[key];
      if (!d) return;
      if (isReduced()) { renderFinished(key); return; }
      cliComment.textContent = d.comment;
      cliCmd.textContent = "";
      if (cliCaret) cliCaret.classList.remove("is-settled");
      cliLinesBox.textContent = "";
      var lineEls = d.lines.map(function (l) {
        var div = document.createElement("div");
        div.className = "cli-ln " + l.cls;
        div.textContent = l.text;
        cliLinesBox.appendChild(div);
        return div;
      });
      var cmd = d.cmd;
      var perChar = Math.max(24, Math.min(40, Math.round(640 / Math.max(1, cmd.length))));
      for (var c = 1; c <= cmd.length; c++) {
        (function (n) {
          cliTimers.push(setTimeout(function () { cliCmd.textContent = cmd.slice(0, n); }, n * perChar));
        })(c);
      }
      var afterCmd = cmd.length * perChar + 100;
      lineEls.forEach(function (el, idx) {
        cliTimers.push(setTimeout(function () { el.classList.add("is-in"); }, afterCmd + idx * 80));
      });
      var doneAt = afterCmd + lineEls.length * 80 + 240;
      cliTimers.push(setTimeout(function () {
        if (cliCaret) cliCaret.classList.add("is-settled");
      }, doneAt));
    };

    if (cliReplayBtn) cliReplayBtn.addEventListener("click", function () { playCommandOnce(curKey); });

    var pickCli = function (tab, isKeyboard) {
      var key = tab.getAttribute("data-cli");
      curKey = key;
      cliTabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute("aria-selected", on ? "true" : "false");
        t.tabIndex = on ? 0 : -1;
      });
      if (cliPanel) cliPanel.setAttribute("aria-labelledby", tab.id);
      if (isKeyboard) {
        renderFinished(key);
        tab.focus();
      } else {
        playCommandOnce(key);
      }
    };
    cliTabs.forEach(function (t, i) {
      t.addEventListener("click", function () { pickCli(t, false); });
      t.addEventListener("keydown", function (e) {
        var n = null;
        if (e.key === "ArrowDown" || e.key === "ArrowRight") n = cliTabs[(i + 1) % cliTabs.length];
        else if (e.key === "ArrowUp" || e.key === "ArrowLeft") n = cliTabs[(i - 1 + cliTabs.length) % cliTabs.length];
        else if (e.key === "Home") n = cliTabs[0];
        else if (e.key === "End") n = cliTabs[cliTabs.length - 1];
        if (n) { e.preventDefault(); pickCli(n, true); }
      });
    });

    reduceQ.addEventListener("change", function () {
      if (isReduced()) renderFinished(curKey);
    });

    if ("IntersectionObserver" in window) {
      var cliUserScrolled = false;
      window.addEventListener("wheel", function () { cliUserScrolled = true; }, { once: true, passive: true });
      window.addEventListener("touchmove", function () { cliUserScrolled = true; }, { once: true, passive: true });
      new IntersectionObserver(function (entries, obs) {
        if (entries[0].isIntersecting && cliUserScrolled && !cliPlayed && !isReduced()) {
          playCommandOnce(curKey);
          obs.disconnect();
        }
      }, { threshold: 0.45 }).observe(cliSection);
    }
  }

  // ---- 7. OS install tabs + truthful Copy -> Copied confirmation ----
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
      t.addEventListener("click", function () { select(t, false); });
      t.addEventListener("keydown", function (e) {
        var next = null;
        if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
        else if (e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
        else if (e.key === "Home") next = tabs[0];
        else if (e.key === "End") next = tabs[tabs.length - 1];
        if (next) { e.preventDefault(); select(next, true); }
      });
    });
  }

  var copyStatus = document.createElement("p");
  copyStatus.setAttribute("role", "status");
  copyStatus.className = "sr-only";
  (document.querySelector(".install-box") || document.body).appendChild(copyStatus);
  Array.prototype.forEach.call(document.querySelectorAll(".cmd button"), function (b) {
    b.addEventListener("click", function () {
      var wrap = b.parentNode;
      var text = wrap.querySelector("pre").textContent;
      var lbl = b.querySelector(".cmd-copy-lbl");
      var setLabel = function (txt, ok) {
        copyStatus.textContent = ok ? "Copied to clipboard" : "Could not copy. The command is selected: copy it with your keyboard.";
        if (!ok) {
          var r = document.createRange(); r.selectNodeContents(wrap.querySelector("pre"));
          var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
        }
        if (lbl) lbl.textContent = txt;
        else b.textContent = txt;
        b.classList.toggle("is-copied", !!ok);
        wrap.classList.toggle("is-copied", !!ok);
        clearTimeout(b.__t);
        b.__t = setTimeout(function () {
          if (lbl) lbl.textContent = "Copy";
          else b.textContent = "Copy";
          b.classList.remove("is-copied");
          wrap.classList.remove("is-copied");
        }, 1700);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          function () { setLabel("Copied", true); },
          function () { setLabel("Select", false); },
        );
      } else {
        setLabel("Select", false);
      }
    });
  });

  // ---- 8. Scroll reveal: blocks below the fold settle in once; budget bars fill ----
  // Only blocks that start off screen are hidden, so nothing visible ever flashes,
  // and headless screenshots (like motion.js) and reduced motion get the page as is.
  if ("IntersectionObserver" in window && !isReduced() && !/HeadlessChrome/.test(navigator.userAgent)) {
    var below = function (el) { return el.getBoundingClientRect().top > window.innerHeight; };
    var land = function (el, delay) {
      setTimeout(function () {
        el.classList.add("rv-in");
        el.classList.remove("rv", "is-armed");
        setTimeout(function () { el.classList.remove("rv-in"); }, 600);
      }, delay);
    };
    var rio = new IntersectionObserver(function (entries, obs) {
      var n = 0;
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        obs.unobserve(e.target);
        land(e.target, 70 * n++);
      });
    }, { rootMargin: "0px 0px -8% 0px" });
    document.querySelectorAll("main > section:not(.hero) > .wrap > *, .closing-wrap > *, .br-bar").forEach(function (el) {
      if (!below(el)) return;
      el.classList.add(el.classList.contains("br-bar") ? "is-armed" : "rv");
      rio.observe(el);
    });
  }
})();
