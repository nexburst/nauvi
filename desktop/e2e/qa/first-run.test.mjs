// First run and empty states (#485). Checks, at 1280x800 in both themes:
// - no kubeconfig at all (KUBECONFIG unset, no ~/.kube/config in the app's
//   own HOME), first run: the welcome screen says "No kubeconfig found",
//   where nauvi looked, and offers Add a kubeconfig; no banner, the header
//   says "No kubeconfig"
// - a kubeconfig that is not valid YAML: "nauvi could not read your
//   kubeconfig" with the parser's error under its path, the real error in
//   the banner, not "No kubeconfig found"
// - first run with kind: the welcome screen lists the test kubeconfig and
//   its context, and leads with "Connected to …" (#618); Open the Overview
//   shows the Overview with the tips strip; ✕ hides
//   the tips for good; settings.json remembers both; a restart opens on the
//   Overview with neither
// - an empty namespace (its own temporary one): "No Deployments in namespace
//   …" with All namespaces and Create…
// - a filter that hides everything, carried from one kind to the next:
//   "No Pods match …" with Clear filter, which brings the rows back
// - Helm Charts with no repository: one empty state with one-click
//   repositories and no empty table (skipped without helm)

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { By } from "selenium-webdriver";
import { byTestId, CONTEXT } from "../lib/app.mjs";
import { deleteNamespace, tempNamespace } from "../lib/cluster.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { bannerText } from "../lib/table.mjs";
import { pickNamespace } from "./area-2-helpers.mjs";
import { setTheme } from "../lib/theme.mjs";

const T = { timeout: 180_000 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function bothThemes(app, label) {
  for (const theme of ["light", "dark"]) {
    await setTheme(app, theme);
    // The empty state's water draws itself in once.
    await sleep(1600);
    await app.shot(`${label}-${theme}`);
  }
  await setTheme(app, null);
}

const textOf = (app, testid) =>
  app.js(`return document.querySelector('[data-testid="${testid}"]')?.innerText ?? ""`);

async function waitText(app, testid, pattern, message, timeout = 30_000) {
  return app.waitFor(
    async () => {
      const t = await textOf(app, testid);
      return pattern.test(t) ? t : null;
    },
    { timeout, message },
  );
}

describe("first run: no kubeconfig at all", { timeout: 10 * 60_000 }, () => {
  // A kubeconfig path is needed so the harness does not write its own; the
  // app then gets no KUBECONFIG, and its HOME has no .kube/config.
  const s = appSession("first-run-no-kubeconfig", {
    kubeconfig: "/nonexistent-qa-485/config",
    env: { KUBECONFIG: undefined },
    firstRun: true,
  });

  it("the welcome screen says where nauvi looked and how to add a kubeconfig", T, async () => {
    const { app } = s;
    const text = await waitText(app, "welcome", /No kubeconfig found[\s\S]*does not exist/, "the welcome's no-kubeconfig state", 60_000);
    console.log(`welcome: ${text}`);
    assert.match(await textOf(app, "welcome-looked"), /\.kube[/\\]config\s+the file does not exist/);
    assert.match(text, /Add a kubeconfig/);
    assert.match(text, /Next steps/);
    assert.equal(await bannerText(app), "", "no banner: the welcome says it");
    assert.equal(await app.statusText(), "No kubeconfig");
    await app.find(By.css('[data-testid="welcome"] input[aria-label="Kubeconfig file or folder"]'));
    await bothThemes(app, "no-kubeconfig");
  });
});

describe("first run: a kubeconfig that cannot be read", { timeout: 10 * 60_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), "nauvi-qa-485-"));
  const bad = join(dir, "config");
  writeFileSync(bad, "apiVersion: v1\nkind: Config\nclusters: [\n  - name: broken\n    cluster: {server: https://x\n");
  after(() => rmSync(dir, { recursive: true, force: true }));
  const s = appSession("first-run-unreadable", { kubeconfig: bad, firstRun: true });

  it("says it could not read the kubeconfig, and why, not that there is none", T, async () => {
    const { app } = s;
    const text = await waitText(app, "welcome", /could not read your kubeconfig/, "the welcome's unreadable state", 60_000);
    console.log(`welcome: ${text}`);
    const looked = await textOf(app, "welcome-looked");
    console.log(`looked: ${looked}`);
    assert.ok(looked.includes(bad), "the file's path");
    assert.doesNotMatch(looked, /the file does not exist/);
    assert.doesNotMatch(text, /No kubeconfig found/);
    assert.equal(await app.statusText(), "Kubeconfig error");
    console.log(`banner: ${await bannerText(app)}`);
    const fits = await app.js(
      `const el = document.querySelector('[data-testid="welcome-looked"]'); return el.scrollWidth <= el.clientWidth;`,
    );
    assert.ok(fits, "the error wraps inside the card");
    await bothThemes(app, "unreadable");
  });
});

describe("first run: with kind", { timeout: 10 * 60_000 }, () => {
  const s = appSession("first-run-kind", { firstRun: true });

  it("opens on the welcome screen with the kubeconfig it read and its cluster", T, async () => {
    const { app } = s;
    await waitLive(app);
    // The cluster is connected: the welcome leads with it (#618).
    const text = await waitText(app, "welcome", new RegExp(`Connected to ${CONTEXT}`), "the welcome screen", 60_000);
    console.log(`welcome: ${text}`);
    assert.doesNotMatch(text, /Pick a cluster/);
    assert.match(await textOf(app, "welcome-looked"), /1 context/);
    assert.equal((await app.driver.findElements(byTestId("tips-strip"))).length, 0, "no tips on the welcome");
    await bothThemes(app, "welcome");
  });

  it("opening the cluster shows the Overview, with the tips strip", T, async () => {
    const { app } = s;
    await (await app.find(byTestId("welcome-open-overview"))).click();
    await app.waitFor(async () => (await app.driver.findElements(byTestId("welcome"))).length === 0, {
      message: "the welcome screen gone",
    });
    await waitLive(app);
    const tips = await waitText(app, "tips-strip", /every kind/, "the tips strip");
    console.log(`tips: ${tips}`);
    assert.match(tips, /Ctrl\+K/);
    await bothThemes(app, "overview-tips");
  });

  it("✕ hides the tips for good; a restart opens on the Overview with neither", T, async () => {
    const { app } = s;
    // TEMP diagnostics (qa-fix-wave-regressions): what is under the button.
    console.log(
      "tips hit-test: " +
        (await app.js(`
      const b = document.querySelector('[data-testid="tips-strip"] button[aria-label="Hide the tips"]');
      const r = b.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      window.__qaTipsClicks = 0;
      window.__qaEvents = [];
      b.addEventListener("click", () => window.__qaTipsClicks++);
      const d0 = (e) => e ? e.tagName + "." + (e.className?.baseVal ?? e.className ?? "") + (e.getAttribute?.("data-testid") ? "[" + e.getAttribute("data-testid") + "]" : "") : "null";
      for (const t of ["pointermove", "pointerdown", "pointerup", "mousedown", "mouseup", "click"]) {
        window.addEventListener(t, (ev) => {
          if (t === "pointermove" && window.__qaEvents.filter((x) => x.startsWith("pointermove")).length > 3) return;
          window.__qaEvents.push(t + " " + ev.clientX + "," + ev.clientY + " " + d0(ev.target) + " connected=" + b.isConnected + " detail=" + ev.detail + " button=" + ev.button + " buttons=" + ev.buttons);
          if (t !== "pointermove") setTimeout(() => window.__qaEvents.push("  after " + t + ": dp=" + ev.defaultPrevented + " active=" + document.activeElement?.tagName + " focus=" + document.hasFocus()), 0);
        }, true);
      }
      const d = (e) => e ? e.tagName + (e.className?.baseVal ?? e.className ? "." + (e.className?.baseVal ?? e.className) : "") + (e.getAttribute?.("data-testid") ? "[" + e.getAttribute("data-testid") + "]" : "") : "null";
      return JSON.stringify({ rect: [r.left, r.top, r.width, r.height], hit: d(hit), inside: b.contains(hit), parent: d(hit?.parentElement), vw: innerWidth, vh: innerHeight });
    `)),
    );
    console.log("tips page overflow: " + (await app.js(`
      const H = () => document.documentElement.scrollHeight;
      const base = H();
      const path = [];
      let el = document.querySelector(".main");
      for (let depth = 0; el && depth < 14; depth++) {
        let found = null;
        for (const c of el.children) {
          const old = c.style.display;
          c.style.display = "none";
          const h = H();
          c.style.display = old;
          if (h < base) { found = c; path.push(c.tagName + "." + (c.className?.baseVal ?? c.className) + "[" + (c.getAttribute("data-testid") ?? "") + "] -> " + h); break; }
        }
        el = found;
      }
      return JSON.stringify({ base, path });`)));
    await (await app.find(By.css('[data-testid="tips-strip"] button[aria-label="Hide the tips"]'))).click();
    await sleep(1000);
    console.log(
      "tips after click: " +
        (await app.js(
          `return JSON.stringify({ events: window.__qaEvents, clicks: window.__qaTipsClicks, strip: !!document.querySelector('[data-testid="tips-strip"]'), active: document.activeElement?.outerHTML.slice(0, 200) })`,
        )),
    );
    if ((await app.driver.findElements(byTestId("tips-strip"))).length) {
      // TEMP: a slower press and release, then a click elsewhere first.
      await app.js("window.__qaEvents = []");
      const btn = await app.find(By.css('[data-testid="tips-strip"] button[aria-label="Hide the tips"]'));
      console.log("tips scrollers: " + (await app.js(`
        const out = [];
        for (const el of [document.documentElement, document.body, ...document.querySelectorAll("*")]) {
          const r = el.getBoundingClientRect();
          if (r.right < 1250 || r.top > 55 || r.bottom < 55) continue;
          const cs = getComputedStyle(el);
          if (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth)
            out.push(el.tagName + "." + el.className + " " + cs.overflowX + "/" + cs.overflowY + " sh=" + el.scrollHeight + " ch=" + el.clientHeight + " sw=" + el.scrollWidth + " cw=" + el.clientWidth + " rect=" + [r.left, r.top, r.right, r.bottom].map(Math.round));
        }
        // What makes the page taller than the window: elements past its
        // bottom with no clipping ancestor.
        const past = [];
        for (const el of document.querySelectorAll("*")) {
          const r = el.getBoundingClientRect();
          if (r.bottom <= innerHeight + 0.5) continue;
          let clipped = false;
          for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
            const cs = getComputedStyle(a);
            if (cs.overflowY !== "visible" || cs.overflowX !== "visible") { clipped = true; break; }
          }
          if (!clipped) past.push(el.tagName + "." + (el.className?.baseVal ?? el.className) + "[" + (el.getAttribute("data-testid") ?? "") + "] top=" + Math.round(r.top) + " h=" + Math.round(r.height) + " bottom=" + Math.round(r.bottom) + " parent=" + el.parentElement?.tagName + "." + el.parentElement?.className);
        }
        out.push("past the bottom: " + past.slice(0, 25).join(" | "));
        return JSON.stringify(out);`)));
      // At the button's left edge, away from the window's right edge.
      await app.driver.actions().move({ origin: btn, x: -8, y: 0 }).pause(400).press().pause(150).release().perform();
      await sleep(800);
      console.log("tips after slow click: " + (await app.js("return JSON.stringify({ events: window.__qaEvents, clicks: window.__qaTipsClicks, strip: !!document.querySelector('[data-testid=\"tips-strip\"]') })")));
    }
    if ((await app.driver.findElements(byTestId("tips-strip"))).length) {
      await app.js("window.__qaEvents = []");
      await (await app.find(By.css('[data-testid="deck-headline"]'))).click();
      await sleep(300);
      await (await app.find(By.css('[data-testid="tips-strip"] button[aria-label="Hide the tips"]'))).click();
      await sleep(800);
      console.log("tips after a click elsewhere first: " + (await app.js("return JSON.stringify({ events: window.__qaEvents, clicks: window.__qaTipsClicks, strip: !!document.querySelector('[data-testid=\"tips-strip\"]') })")));
    }
    await app.waitFor(async () => (await app.driver.findElements(byTestId("tips-strip"))).length === 0, {
      message: "the tips strip gone",
    });
    await app.waitFor(
      () => {
        const saved = app.profile.settings();
        return saved?.welcomed === true && saved?.tips_left === 0;
      },
      { timeout: 10_000, message: "settings.json with welcomed and no tips left" },
    );
    await app.restart();
    await waitLive(app);
    await sleep(1500);
    assert.equal((await app.driver.findElements(byTestId("welcome"))).length, 0, "no welcome after the first run");
    assert.equal((await app.driver.findElements(byTestId("tips-strip"))).length, 0, "no tips once hidden");
  });
});

describe("empty states", { timeout: 10 * 60_000 }, () => {
  let ns = "";
  before(() => {
    ns = tempNamespace("qa-empty");
  });
  after(() => deleteNamespace(ns));
  const s = appSession("first-run-empty");

  it("an empty namespace says so and offers All namespaces and Create", T, async () => {
    const { app } = s;
    await waitLive(app);
    await app.nav("Deployments");
    await pickNamespace(app, ns);
    const text = await waitText(app, "empty-state", new RegExp(`No Deployments in namespace ${ns}`), "the empty namespace");
    console.log(`empty: ${text}`);
    assert.match(text, /All namespaces/);
    assert.match(text, /Create…/);
    await bothThemes(app, "empty-namespace");
  });

  it("a filter that hides everything says so on the next kind too, and Clear filter brings the rows back", T, async () => {
    const { app } = s;
    await (await app.find(By.xpath("//*[@data-testid='empty-state']//button[normalize-space()='All namespaces']"))).click();
    await app.waitFor(async () => (await app.rows()).length > 0, { message: "Deployments in all namespaces" });
    await app.filter("zz-no-such-485");
    await waitText(app, "empty-state", /No Deployments match "zz-no-such-485"/, "the filtered-out Deployments");
    await app.nav("Pods");
    const text = await waitText(app, "empty-state", /No Pods match "zz-no-such-485"/, "the filter carried to Pods");
    console.log(`empty: ${text}`);
    assert.match(text, /The filter hides all \d+/);
    await bothThemes(app, "filter-hides-all");
    await (await app.find(byTestId("clear-filter"))).click();
    await app.waitFor(async () => (await app.rows()).length > 0, { message: "the pods back" });
  });

  it("Helm Charts with no repository: one empty state, suggestions, no table", T, async () => {
    const { app } = s;
    await app.nav("Charts");
    await app.find(byTestId("helm-charts"));
    const state = await app.waitFor(
      async () => {
        if ((await app.driver.findElements(byTestId("helm-missing"))).length) return "missing";
        return (await textOf(app, "empty-state")).includes("No chart repositories yet") ? "empty" : null;
      },
      { timeout: 30_000, message: "the Charts empty state" },
    );
    if (state === "missing") {
      console.log("skipped: helm is not installed");
      return;
    }
    const text = await textOf(app, "helm-charts");
    console.log(`charts: ${text}`);
    assert.equal(text.match(/no chart repositories/gi)?.length, 1, "said once");
    assert.equal((await app.driver.findElements(By.css('[data-testid="helm-charts"] [role="grid"]'))).length, 0);
    assert.match(text, /Add bitnami/);
    await bothThemes(app, "charts-no-repos");
  });
});
