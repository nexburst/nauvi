// Tables after the UI/UX audit (#614), in WebKitGTK at 1280x800, light and
// dark:
// - one header style everywhere: sentence case in the UI font, 12 px, no
//   capitals or letter-spacing (Pods, Deployments, Helm releases);
// - with the pod panel open no number (Ready, Restarts, Age) is cut, the
//   table does not scroll sideways, and the row's quick actions sit in their
//   own column, after the last cell;
// - a problem row has a 3 px stripe in its status colour and no tint at
//   rest: a Deployment that is Scaling is amber, a pod that cannot pull its
//   image red;
// - a running pod, a running Deployment and a deployed Helm release show
//   the same glyph;
// - a filter that matches nothing keeps the header widths (the empty
//   state), and the widths come back as they were.
//
// Objects it creates live in a temporary qa-polish-* namespace. The Helm
// part skips without helm.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { By } from "selenium-webdriver";
import { CONTEXT, REPO, xq } from "../lib/app.mjs";
import { deleteNamespace, tempNamespace } from "../lib/cluster.mjs";
import { closePanel } from "../lib/panels.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { pickNamespaces } from "../lib/table.mjs";
import { setTheme } from "../lib/theme.mjs";
import { resizeWindow } from "../lib/window.mjs";

const T = { timeout: 300_000 };
const CHART = `${REPO}/scripts/test-cluster/charts/demo-chart`;
let noHelm = false;
try {
  execFileSync("helm", ["version", "--short"], { stdio: "ignore" });
} catch {
  noHelm = "helm is not on PATH";
}

const yaml = `
apiVersion: v1
kind: Pod
metadata: { name: polish-ok }
spec:
  terminationGracePeriodSeconds: 0
  containers: [{ name: pause, image: registry.k8s.io/pause:3.10 }]
---
apiVersion: v1
kind: Pod
metadata: { name: polish-broken }
spec:
  terminationGracePeriodSeconds: 0
  containers: [{ name: app, image: registry.invalid/nauvi-qa/does-not-exist:1 }]
---
apiVersion: apps/v1
kind: Deployment
metadata: { name: polish-scaling }
spec:
  replicas: 2
  selector: { matchLabels: { app: polish-scaling } }
  template:
    metadata: { labels: { app: polish-scaling } }
    spec:
      terminationGracePeriodSeconds: 0
      containers:
        - name: app
          image: busybox:1.36
          imagePullPolicy: IfNotPresent
          command: ["sh", "-c", "sleep 3600"]
          readinessProbe:
            exec: { command: ["false"] }
            periodSeconds: 5
---
apiVersion: apps/v1
kind: Deployment
metadata: { name: polish-steady }
spec:
  replicas: 1
  selector: { matchLabels: { app: polish-steady } }
  template:
    metadata: { labels: { app: polish-steady } }
    spec:
      terminationGracePeriodSeconds: 0
      containers: [{ name: pause, image: registry.k8s.io/pause:3.10 }]
`;

/** How a grid's first header is drawn. */
const headStyle = (app, grid) =>
  app.js(`
    const h = document.querySelector(${JSON.stringify(grid)}).querySelector('[role="columnheader"]:not(.check)');
    const s = getComputedStyle(h);
    return { text: h.textContent.trim(), transform: s.textTransform, spacing: s.letterSpacing, size: s.fontSize,
             weight: s.fontWeight, family: s.fontFamily };`);

const RT = '[data-testid="resource-table"] [role="grid"]';

/** Each row of the resource table: its stripe, its look at rest, its glyph. */
const rowLooks = (app) =>
  app.js(`
    const probe = document.createElement("div");
    document.body.append(probe);
    const colour = (v) => { probe.style.color = v; return getComputedStyle(probe).color; };
    const amber = colour("var(--amber)"), red = colour("var(--red)");
    probe.remove();
    const out = {};
    for (const r of document.querySelectorAll('[data-testid="resource-row"]')) {
      const name = r.querySelector('[data-col="name"]')?.getAttribute("aria-label") ?? r.querySelector('[data-col="name"]')?.textContent.trim();
      const s = getComputedStyle(r);
      const g = r.querySelector('[data-testid="state-glyph"]');
      out[name] = { stripe: r.dataset.stripe ?? "", shadow: s.boxShadow, background: s.backgroundColor,
                    amber: s.boxShadow.includes(amber), red: s.boxShadow.includes(red),
                    state: g?.dataset.state ?? "", icon: g?.querySelector("svg")?.dataset.icon ?? "" };
    }
    return out;`);

/** The pod table's layout with a row hovered: cut numbers, the actions' place. */
const layout = (app) =>
  app.js(`
    const g = document.querySelector(${JSON.stringify(RT)});
    const box = g.getBoundingClientRect();
    const sc = g.querySelector(".scroller");
    const rows = Array.from(g.querySelectorAll('[data-testid="resource-row"]'), (r) => {
      const cells = Array.from(r.querySelectorAll('.td[data-col]'));
      const nums = cells.filter((c) => ["ready", "restarts", "age"].includes(c.dataset.col));
      const quick = r.querySelector('[data-testid="row-quick"]')?.getBoundingClientRect();
      return {
        cut: nums.filter((c) => c.scrollWidth > c.clientWidth || c.getBoundingClientRect().right > box.right).map((c) => c.dataset.col),
        nums: nums.length,
        lastCell: Math.max(...cells.map((c) => c.getBoundingClientRect().right)),
        quickLeft: quick ? quick.left : null,
        menuRight: r.querySelector('[data-testid="row-menu"]').getBoundingClientRect().right,
      };
    });
    return { rows, gridRight: box.right, sideways: sc.scrollWidth - sc.clientWidth,
             hidden: g.querySelector('[data-testid="cols-hidden"]')?.title ?? "" };`);

/** Width of every labelled header of the resource table. */
const headWidths = (app) =>
  app.js(`return Array.from(document.querySelectorAll(${JSON.stringify(RT)} + ' .head .th .label'),
                            (l) => Math.round(l.parentElement.getBoundingClientRect().width));`);

describe("tables: headers, numbers, stripes and glyphs (#614)", { timeout: 20 * 60_000 }, () => {
  let ns;
  before(() => {
    ns = tempNamespace("qa-polish", yaml);
    if (!noHelm) {
      execFileSync("helm", ["--kube-context", CONTEXT, "-n", ns, "install", "polish-release", CHART, "--set", "replicas=0"], {
        stdio: "pipe",
      });
    }
  });
  after(() => deleteNamespace(ns));
  const s = appSession("table-polish");

  for (const theme of ["light", "dark"]) {
    it(`Pods: sentence-case headers; with the panel open no number is cut (${theme})`, T, async () => {
      const { app } = s;
      await resizeWindow(app, 1280, 800);
      await setTheme(app, theme);
      await waitLive(app);
      if ((await app.driver.findElements(By.css('[data-testid="detail-panel"]'))).length) await closePanel(app);
      await app.nav("Pods");
      await pickNamespaces(app, [ns]);
      await app.filter("");
      await app.find(app.row("polish-ok"), { timeout: 120_000 });
      await app.waitFor(async () => (await rowLooks(app))["polish-ok"]?.state === "ok", { timeout: 120_000, message: "polish-ok Running" });
      await app.waitFor(async () => (await rowLooks(app))["polish-broken"]?.stripe === "bad", {
        timeout: 120_000,
        message: "polish-broken has a red stripe",
      });

      const head = await headStyle(app, RT);
      console.log(`pods header ${theme}: ${JSON.stringify(head)}`);
      assert.equal(head.text, "Name");
      assert.equal(head.transform, "none");
      assert.equal(head.spacing, "normal");
      assert.equal(head.size, "12px");
      assert.doesNotMatch(head.family, /Mono|monospace/);

      const looks = await rowLooks(app);
      assert.ok(looks["polish-broken"].red && !looks["polish-broken"].amber, `broken stripe: ${looks["polish-broken"].shadow}`);
      assert.equal(looks["polish-ok"].stripe, "");
      await app.shot(`pods-${theme}`);

      await app.clickRow("polish-ok", ns);
      await app.find(By.css('[data-testid="detail-panel"]'));
      // The clicked row has the keyboard: its quick actions show (#507).
      await app.waitFor(async () => (await layout(app)).rows.some((r) => r.quickLeft !== null), {
        message: "quick actions on the focused row",
      });
      const l = await layout(app);
      console.log(`pods panel ${theme}: ${JSON.stringify(l)}`);
      assert.ok(l.sideways <= 0, `the table scrolls ${l.sideways} px sideways`);
      for (const r of l.rows) {
        assert.equal(r.nums, 3, "Ready, Restarts and Age are shown");
        assert.deepEqual(r.cut, [], "no number is cut");
        assert.ok(r.menuRight <= l.gridRight + 0.5, "the ⋮ is on screen");
        if (r.quickLeft !== null) assert.ok(r.quickLeft >= r.lastCell - 0.5, `quick actions at ${r.quickLeft}, last cell ends ${r.lastCell}`);
      }
      await app.shot(`pods-panel-${theme}`);
      if (theme === "light") {
        // ErrImagePull and ImagePullBackOff take turns in polish-broken's
        // Status, a wider word each time: a column it hides does not come
        // back when the word turns back (#614, no blinking Node).
        const seen = [];
        const words = new Set();
        for (let i = 0; i < 60; i++) {
          const now = await app.js(`
            const r = Array.from(document.querySelectorAll('[data-testid="resource-row"]'))
              .find((r) => r.querySelector('[data-col="name"]')?.textContent.includes("polish-broken"));
            return { hidden: document.querySelector('[data-testid="cols-hidden"]')?.title ?? "",
                     word: r?.querySelector('[data-col="status"]')?.textContent.trim() ?? "" };`);
          if (seen.at(-1) !== now.hidden) seen.push(now.hidden);
          words.add(now.word);
          await new Promise((res) => setTimeout(res, 500));
        }
        console.log(`hidden while Status was ${JSON.stringify([...words])}: ${JSON.stringify(seen)}`);
        assert.equal(new Set(seen).size, seen.length, `the hidden columns went back and forth: ${JSON.stringify(seen)}`);
        assert.ok(seen.length <= 2, `the hidden columns changed more than once: ${JSON.stringify(seen)}`);
        await app.shot("pods-panel-after-status-flips");
      }
      await closePanel(app);
    });
  }

  it("Deployments: Scaling has an amber stripe, no red, no tint; the same glyph as a pod", T, async () => {
    const { app } = s;
    await app.nav("Deployments");
    await pickNamespaces(app, [ns]);
    await app.find(app.row("polish-scaling"), { timeout: 60_000 });
    await app.waitFor(async () => (await rowLooks(app))["polish-scaling"]?.stripe === "warn", {
      timeout: 120_000,
      message: "polish-scaling has an amber stripe",
    });
    await app.waitFor(async () => (await rowLooks(app))["polish-steady"]?.state === "ok", { timeout: 120_000, message: "polish-steady Running" });
    // Away from the rows: hover tints a row.
    await app.driver.actions().move({ x: 5, y: 5 }).perform();
    for (const theme of ["light", "dark"]) {
      await setTheme(app, theme);
      const looks = await rowLooks(app);
      console.log(`deployments ${theme}: ${JSON.stringify(looks)}`);
      const sc = looks["polish-scaling"];
      assert.ok(sc.amber && !sc.red, `scaling stripe: ${sc.shadow}`);
      assert.match(sc.shadow, /3px/);
      assert.equal(sc.background, "rgba(0, 0, 0, 0)", "no tint at rest");
      assert.equal(sc.state, "pending");
      assert.equal(looks["polish-steady"].icon, "ok", "Running: the pods' ok glyph");
      const head = await headStyle(app, RT);
      assert.equal(head.transform, "none");
      await app.shot(`deployments-${theme}`);
    }
  });

  it("filtering to nothing keeps the header widths", T, async () => {
    const { app } = s;
    await app.nav("Pods");
    // From a table with nothing hidden for room.
    await resizeWindow(app, 1600, 800);
    await app.find(app.row("polish-ok"), { timeout: 60_000 });
    await app.waitFor(async () => (await app.driver.findElements(By.css('[data-testid="cols-hidden"]'))).length === 0, {
      message: "no column hidden at 1600 px",
    });
    // The widths fit the rows' text, and polish-broken's Status takes turns
    // between ErrImagePull and the wider ImagePullBackOff. Measure both times
    // while it reads ImagePullBackOff, where it stays the longest, and once
    // the columns have re-fitted (at most every 300 ms, FIT_MS): the widths
    // unchanged for 800 ms with that word shown all along.
    const fitAtBackOff = () => {
      let last = "";
      let since = 0;
      return app.waitFor(
        async () => {
          const word = await app.js(`return Array.from(document.querySelectorAll('[data-testid="resource-row"]'))
            .find((r) => r.querySelector('[data-col="name"]')?.textContent.includes("polish-broken"))
            ?.querySelector('[data-col="status"]')?.textContent.trim() ?? ""`);
          const w = await headWidths(app);
          const now = word === "ImagePullBackOff" ? JSON.stringify(w) : "";
          if (!now || now !== last) [last, since] = [now, Date.now()];
          return now && Date.now() - since >= 800 ? w : null;
        },
        { timeout: 60_000, interval: 200, message: "the widths to settle while polish-broken reads ImagePullBackOff" },
      );
    };
    const before = await fitAtBackOff();
    await app.filter("no-such-pod-anywhere");
    await app.find(By.css('[data-testid="clear-filter"]'));
    await app.frames(10);
    const empty = await headWidths(app);
    console.log(`widths ${JSON.stringify(before)} -> ${JSON.stringify(empty)}`);
    assert.deepEqual(empty, before);
    await app.shot("pods-filtered-empty-dark");
    await setTheme(app, "light");
    await app.shot("pods-filtered-empty-light");
    await app.filter("");
    await app.find(app.row("polish-ok"));
    assert.deepEqual(await fitAtBackOff(), before);
    await resizeWindow(app, 1280, 800);
  });

  it("Helm releases: the same header and the same glyph", { ...T, skip: noHelm }, async () => {
    const { app } = s;
    await app.nav("Releases");
    await pickNamespaces(app, [ns]);
    const row = By.xpath(`//*[@data-testid='helm-row'][*[@role='gridcell'][1][normalize-space()=${xq("polish-release")}]]`);
    await app.find(row, { timeout: 60_000 });
    for (const theme of ["light", "dark"]) {
      await setTheme(app, theme);
      const head = await headStyle(app, '[data-testid="helm-releases"] [role="grid"]');
      console.log(`helm header ${theme}: ${JSON.stringify(head)}`);
      assert.equal(head.text, "Name");
      assert.equal(head.transform, "none");
      assert.equal(head.size, "12px");
      const glyph = await app.js(`
        const g = document.querySelector('[data-testid="helm-row"] [data-testid="state-glyph"]');
        return g ? { state: g.dataset.state, icon: g.querySelector("svg").dataset.icon } : null;`);
      assert.deepEqual(glyph, { state: "ok", icon: "ok" }, "deployed: the pods' Running glyph");
      await app.shot(`helm-${theme}`);
    }
  });
});
