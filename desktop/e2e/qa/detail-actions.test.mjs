// The detail panel's sticky header (#218, #615), at 1280x800 in the dark and
// the light theme:
// - one row of actions: up to four labelled buttons (Ask AI the last when an
//   AI CLI is found), then More with the rest of the row menu's groups, the
//   destructive ones last; no two buttons with the same icon, nothing
//   destructive on the bar
// - a pod: Logs, Shell, Edit YAML; Shell and Logs open dock tabs; Edit YAML
//   opens the YAML tab; the tooltip and the arrow keys work from the
//   keyboard; Force delete is in More by its name
// - a crashing pod (demo/crashed) and a Deployment: the same Overview / YAML
//   tabs, the title in 15 px after its kind, the usage source in one uncut
//   line with Details
// - a Node: Shell, Edit YAML, Cordon; Uncordon and Drain in More
// - a view-only ServiceAccount (made here): Logs offered; Shell, Edit YAML
//   and More's Delete... greyed with "Not allowed: you can't ..." and inert
// - the limited user (limited-user.sh, `edit` in team-a): nothing greyed
//   in team-a but Debug where `edit` lacks pods/ephemeralcontainers. Skipped without NAUVI_LIMITED_KUBECONFIG.
// Everything it changes lives in a temp namespace.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { By, Key } from "selenium-webdriver";
import { CONTEXT } from "../lib/app.mjs";
import { deleteNamespace, kubectl, podNames, tempNamespace, waitPodReady } from "../lib/cluster.mjs";
import { pane } from "../lib/dock.mjs";
import { closePanel, closePanelMore, openClusterDetail, openPanelMore, setTheme } from "../lib/panels.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { resizeWindow } from "../lib/window.mjs";

const T = { timeout: 180_000 };
const PANEL = '[data-testid="detail-panel"]';
const BAR = `${PANEL} [role="toolbar"][aria-label="Actions"]`;
const MENU = '[data-testid="context-menu"]';
/** Shown only when an AI CLI is on PATH: left out of the label lists. */
const AI = ["Ask AI about this…", "Add to Ask AI"];
const WORKER = (() => {
  try {
    return kubectl(["get", "nodes", "-l", "!node-role.kubernetes.io/control-plane", "-o", "jsonpath={.items[0].metadata.name}"]);
  } catch {
    return "nauvi-test-worker";
  }
})();

const fixtures = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: qa-act
spec:
  replicas: 1
  selector:
    matchLabels: { app: qa-act }
  template:
    metadata:
      labels: { app: qa-act }
    spec:
      terminationGracePeriodSeconds: 0
      containers:
        - name: app
          image: busybox:1.36
          imagePullPolicy: IfNotPresent
          command: ["sh", "-c", "while true; do echo tick; sleep 2; done"]
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: qa-viewer
`;

/** The bar's buttons: name, greyed by RBAC (and why), disabled, icon, place. */
function bar(app) {
  return app.js(`
    return Array.from(document.querySelectorAll('${BAR} button'), (b) => {
      const svg = b.querySelector('svg');
      const r = b.getBoundingClientRect();
      const why = b.getAttribute('aria-describedby');
      return {
        label: b.getAttribute('aria-label') || b.textContent.trim(),
        word: b.textContent.trim(),
        denied: b.getAttribute('aria-disabled') === 'true',
        reason: why ? document.getElementById(why)?.textContent ?? '' : '',
        disabled: b.disabled,
        icon: svg ? svg.innerHTML : '',
        iconSize: svg ? Math.round(svg.getBoundingClientRect().width) : 0,
        top: Math.round(r.top),
        right: r.right,
      };
    });`);
}

/** More's items: name, greyed (and why), destructive, and the rules between groups. */
async function moreItems(app) {
  await openPanelMore(app);
  const items = await app.js(`
    const m = document.querySelector('${MENU}');
    const out = [];
    for (const el of m.querySelectorAll('[role="menuitem"], [role="separator"]')) {
      if (el.getAttribute('role') === 'separator') { out.push({ label: '—' }); continue; }
      const why = el.getAttribute('aria-describedby');
      out.push({
        label: el.textContent.trim(),
        denied: el.disabled && !!why,
        reason: why ? document.getElementById(why)?.textContent ?? '' : '',
        danger: el.classList.contains('danger'),
      });
    }
    return out;`);
  return items;
}

const labels = (list) => list.map((x) => x.label).filter((l) => !AI.includes(l));

/** Wait until the bar shows `want` (Ask AI aside), then check it is one row. */
async function waitBar(app, want) {
  const b = await app.waitFor(
    async () => {
      const list = await bar(app);
      return JSON.stringify(labels(list)) === JSON.stringify(want) ? list : null;
    },
    { message: `the action bar ${JSON.stringify(want)}` },
  );
  await oneRow(app, b);
  return b;
}

/** Every button shares one top, fits the panel, and has its own icon. */
async function oneRow(app, b) {
  const right = await app.js(`return document.querySelector('${PANEL}').getBoundingClientRect().right`);
  assert.equal(new Set(b.map((x) => x.top)).size, 1, `one row: ${JSON.stringify(b.map((x) => [x.label, x.top]))}`);
  for (const x of b) assert.ok(x.right <= right + 0.5, `${x.label} inside the panel`);
  assert.equal(new Set(b.map((x) => x.icon)).size, b.length, "no two buttons share an icon");
  assert.ok(!b.some((x) => /delete|evict|drain/i.test(x.label)), "nothing destructive on the bar");
}

/** The tooltip's text, or null. */
function tipText(app) {
  return app.js(`return document.querySelector('[data-testid="action-tip"]')?.innerText.trim() ?? null`);
}

async function barButton(app, label) {
  return app.find(By.xpath(`//*[@data-testid='detail-panel']//*[@role='toolbar']//button[normalize-space()='${label}']`));
}

/** Focus a bar button the way Tab would (the tooltip follows the focus). */
function focusButton(app, label) {
  return app.js(
    `Array.from(document.querySelectorAll('${BAR} button')).find((b) => b.textContent.trim() === arguments[0]).focus()`,
    label,
  );
}

/** The header: title and kind sizes, the tabs, the usage source line. */
function header(app) {
  return app.js(`
    const p = document.querySelector('${PANEL}');
    const size = (el) => el ? getComputedStyle(el).fontSize : '';
    const line = p.querySelector('[data-testid="usage-source"] .line');
    return {
      title: p.querySelector('h2.name')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
      titleSize: size(p.querySelector('h2.name .title')),
      titleWeight: p.querySelector('h2.name .title') ? getComputedStyle(p.querySelector('h2.name .title')).fontWeight : '',
      kindSize: size(p.querySelector('h2.name .kind')),
      tabs: Array.from(p.querySelectorAll('[role="tablist"] [role="tab"]'), (t) => t.textContent.trim()),
      source: line?.textContent.trim() ?? '',
      sourceHeight: line ? Math.round(line.getBoundingClientRect().height) : 0,
      sourceCut: line ? line.scrollWidth > line.clientWidth + 1 : false,
      details: !!p.querySelector('[data-testid="usage-source"] button'),
      empty: p.querySelector('[data-testid="usage-empty"]')?.textContent.trim() ?? '',
    };`);
}

function checkHeader(h, kind) {
  assert.ok(h.title.startsWith(`${kind} `), `the title leads with the kind: ${h.title}`);
  assert.equal(h.titleSize, "15px", "the title is 15 px");
  assert.equal(h.titleWeight, "600", "the title is semibold");
  assert.equal(h.kindSize, "12px", "the kind is 12 px");
  assert.deepEqual(h.tabs.slice(0, 2), ["Overview", "YAML"], `${kind}: the Overview / YAML tabs`);
}

async function bothThemes(app, label, again = async () => {}) {
  for (const theme of ["dark", "light"]) {
    await setTheme(app, theme);
    await again();
    await app.js("return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
    await app.shot(`${label}-${theme}`);
  }
  await setTheme(app, null);
}

// The bar, then More: the row menu's groups, the destructive ones last.
const POD_BAR = ["Logs", "Shell", "Edit YAML"];
const POD_MORE = ["Attach", "Debug…", "—", "Port forward…", "—", "Copy link", "—", "Evict", "Delete", "Force delete…"];

let ns = "";
let pod = "";
before(() => {
  ns = tempNamespace("qa-actions", fixtures);
  kubectl(["-n", ns, "rollout", "status", "deploy/qa-act", "--timeout=180s"]);
  pod = podNames(ns, "app=qa-act")[0];
  waitPodReady(ns, pod);
  kubectl(["-n", ns, "create", "rolebinding", "qa-viewer", "--clusterrole=view", `--serviceaccount=${ns}:qa-viewer`]);
});
after(() => deleteNamespace(ns));

describe("detail panel header (admin)", { timeout: 15 * 60_000 }, () => {
  const s = appSession("detail-actions");

  it("pod: one row with More; nothing greyed; More grouped, destructive last; dark and light", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    await waitLive(app);
    await app.openDetail("Pods", ns, pod);
    await app.find(By.xpath("//*[@data-testid='detail-panel']//h3[normalize-space()='Containers']"), { timeout: 30_000 });
    // Without an AI CLI, Port forward… may take Ask AI's place when it fits.
    const b = await app.waitFor(
      async () => {
        const list = await bar(app);
        const l = labels(list);
        return l.at(-1) === "More" && POD_BAR.every((x, i) => l[i] === x) ? list : null;
      },
      { message: "the pod's action bar" },
    );
    console.log(`pod bar: ${JSON.stringify(b.map((x) => [x.label, x.top, Math.round(x.right)]))}`);
    await oneRow(app, b);
    assert.ok(b.every((x) => x.iconSize === 14), "every button shows a 14px icon");
    assert.ok(b.every((x) => !x.denied && !x.disabled), "nothing greyed for the admin");
    checkHeader(await header(app), "Pod");
    await bothThemes(app, "pod-bar");

    const more = await moreItems(app);
    console.log(`pod More: ${JSON.stringify(more.map((x) => x.label))}`);
    const names = labels(more).filter((l) => !labels(b).includes(l));
    const want = POD_MORE.filter((l) => !labels(b).includes(l));
    assert.deepEqual(names.filter((l) => l !== "—"), want.filter((l) => l !== "—"));
    assert.ok(more.filter((x) => x.label !== "—").slice(-3).every((x) => x.danger), "the destructive ones last");
    assert.ok(more.every((x) => !x.denied), "nothing greyed in More for the admin");
    await bothThemes(app, "pod-more", () => openPanelMore(app));
    await closePanelMore(app);
  });

  it("pod: the tooltip follows the keyboard; arrows move along the bar; More opens from it", T, async () => {
    const { app } = s;
    // The pointer left on More (from the last test) keeps its hover tooltip: move it off.
    await app.driver.actions().move({ x: 2, y: 400 }).perform();
    await app.js("document.activeElement?.blur()");
    await app.waitFor(async () => (await tipText(app)) === null, { message: "no tooltip" });
    await focusButton(app, "Logs");
    await app.waitFor(async () => (await tipText(app)) === "Logs", { message: 'the "Logs" tooltip' });
    await app.driver.actions().sendKeys(Key.ARROW_RIGHT).perform();
    await app.waitFor(async () => (await tipText(app)) === "Shell", { message: 'the "Shell" tooltip after ArrowRight' });
    assert.equal(await app.js("return document.activeElement?.textContent.trim()"), "Shell");
    await app.driver.actions().sendKeys(Key.ARROW_LEFT, Key.ARROW_LEFT).perform();
    await app.waitFor(async () => (await tipText(app)) === "More actions", { message: "More's tooltip" });
    // The last button's tooltip stays inside the panel.
    const fits = await app.js(`
      const p = document.querySelector('${PANEL}').getBoundingClientRect();
      const t = document.querySelector('[data-testid="action-tip"]').getBoundingClientRect();
      return t.left >= p.left && t.right <= p.right;`);
    assert.ok(fits, "the tooltip fits in the panel");
    await app.driver.actions().sendKeys(Key.ENTER).perform();
    await app.waitFor(
      () => app.js(`return document.activeElement?.closest('${MENU}') ? document.activeElement.textContent.trim() : null`),
      { message: "the keyboard in More" },
    );
    await bothThemes(app, "pod-more-keyboard", () => openPanelMore(app));
    await closePanelMore(app);
    await app.js("document.activeElement?.blur()");
  });

  it("pod: Shell and Logs open dock tabs", T, async () => {
    const { app } = s;
    await (await barButton(app, "Shell")).click();
    await app.find(By.css(pane(`shell:${ns}/${pod}`)), { timeout: 30_000 });
    await (await barButton(app, "Logs")).click();
    await app.find(By.css(pane(`logs:${ns}/${pod}`)), { timeout: 30_000 });
    await app.waitFor(
      async () => (await app.js(`return document.querySelector('[data-testid="dock"]')?.innerText ?? ""`)).includes("tick"),
      { timeout: 30_000, message: '"tick" in the log tab' },
    );
  });

  it("pod: Edit YAML opens the YAML tab with the keyboard in the editor; Overview comes back", T, async () => {
    const { app } = s;
    await (await barButton(app, "Edit YAML")).click();
    await app.waitFor(
      () => app.js(`return document.activeElement?.classList.contains('cm-content') && !!document.activeElement.closest('${PANEL}')`),
      { timeout: 20_000, message: "the YAML editor focused" },
    );
    const selected = await app.js(`return document.querySelector('${PANEL} [role="tab"][aria-selected="true"]')?.textContent.trim()`);
    assert.equal(selected, "YAML");
    await bothThemes(app, "pod-yaml-tab");
    await (await app.find(By.xpath("//*[@data-testid='detail-panel']//*[@role='tab'][normalize-space()='Overview']"))).click();
    await app.find(By.xpath("//*[@data-testid='detail-panel']//h3[normalize-space()='Containers']"), { timeout: 20_000 });
  });

  it("a crashing pod (demo/crashed): one row, the tabs, its problem under them", T, async () => {
    const { app } = s;
    await closePanel(app);
    await app.openDetail("Pods", "demo", "crashed");
    const b = await app.waitFor(
      async () => {
        const list = await bar(app);
        return labels(list).at(-1) === "More" ? list : null;
      },
      { message: "the crashing pod's bar" },
    );
    await oneRow(app, b);
    const h = await header(app);
    console.log(`crashed header: ${JSON.stringify(h)}`);
    checkHeader(h, "Pod");
    if (h.source) {
      assert.ok(h.sourceHeight < 20 && !h.sourceCut, `the usage source is one uncut line: ${h.source}`);
    }
    await bothThemes(app, "crashed-pod");
  });

  it("Deployment: Logs, Edit YAML, Scale…; More; the usage source in one line; Edit YAML opens the YAML tab", T, async () => {
    const { app } = s;
    await closePanel(app);
    await app.openDetail("Deployments", ns, "qa-act");
    const b = await app.waitFor(
      async () => {
        const list = await bar(app);
        const l = labels(list);
        return l.at(-1) === "More" && l[0] === "Logs" && l[1] === "Edit YAML" ? list : null;
      },
      { message: "the Deployment's action bar" },
    );
    console.log(`deployment bar: ${JSON.stringify(b.map((x) => x.label))}`);
    await oneRow(app, b);
    const all = [...labels(b), ...labels(await moreItems(app))].filter((l) => l !== "—" && l !== "More");
    await closePanelMore(app);
    for (const l of ["Logs", "Edit YAML", "Scale…", "Rollout restart", "Port forward…", "Copy link", "Delete"]) {
      assert.ok(all.includes(l), `the Deployment offers ${l}`);
    }
    const h = await app.waitFor(
      async () => {
        const x = await header(app);
        return x.source || x.empty ? x : null;
      },
      { timeout: 60_000, message: "the usage section" },
    );
    console.log(`deployment header: ${JSON.stringify(h)}`);
    checkHeader(h, "Deployment");
    if (h.source) {
      assert.ok(h.sourceHeight < 20 && !h.sourceCut, `the usage source is one uncut line: ${h.source}`);
      assert.match(h.source, /^From (metrics-server since \d\d:\d\d|Prometheus \()/);
    }
    await bothThemes(app, "deployment-panel");
    if (h.details) {
      await (await app.find(By.css(`${PANEL} [data-testid="usage-source"] button`))).click();
      await bothThemes(app, "deployment-usage-details");
    }
    await (await barButton(app, "Edit YAML")).click();
    await app.find(By.css(`${PANEL} .cm-content`), { timeout: 20_000 });
    const selected = await app.js(`return document.querySelector('${PANEL} [role="tab"][aria-selected="true"]')?.textContent.trim()`);
    assert.equal(selected, "YAML");
  });

  it("Node: Shell, Edit YAML, Cordon; Uncordon and Drain in More", T, async () => {
    const { app } = s;
    await closePanel(app);
    await openClusterDetail(app, "Nodes", WORKER);
    const b = await waitBar(app, ["Shell", "Edit YAML", "Cordon", "More"]);
    assert.ok(b.every((x) => !x.denied));
    checkHeader(await header(app), "Node");
    const more = labels(await moreItems(app)).filter((l) => l !== "—");
    assert.deepEqual(more, ["Uncordon", "Copy link", "Drain…", "Delete"]);
    await bothThemes(app, "node-more", () => openPanelMore(app));
    await closePanelMore(app);
  });
});

/** A kubeconfig for `sa` in `namespace` on the test cluster, with a short-lived token. */
function serviceAccountKubeconfig(namespace, sa) {
  const token = kubectl(["-n", namespace, "create", "token", sa, "--duration=1h"]);
  const server = kubectl(["config", "view", "--raw", "--minify", "-o", "jsonpath={.clusters[0].cluster.server}"]);
  const ca = kubectl(["config", "view", "--raw", "--minify", "-o", "jsonpath={.clusters[0].cluster.certificate-authority-data}"]);
  const dir = mkdtempSync(join(tmpdir(), "nauvi-qa-viewer-"));
  const path = join(dir, "kubeconfig");
  const yaml = `apiVersion: v1
kind: Config
current-context: qa-viewer
clusters:
  - name: ${CONTEXT}
    cluster:
      server: ${server}
      certificate-authority-data: ${ca}
users:
  - name: qa-viewer
    user:
      token: ${token}
contexts:
  - name: qa-viewer
    context:
      cluster: ${CONTEXT}
      user: qa-viewer
      namespace: ${namespace}
`;
  writeFileSync(path, yaml, { mode: 0o600 });
  return path;
}

describe("detail panel header (view-only user)", { timeout: 10 * 60_000 }, () => {
  const s = appSession("detail-actions-viewer", () => ({ kubeconfig: serviceAccountKubeconfig(ns, "qa-viewer") }));

  it("pod: Logs offered; Shell, Edit YAML and More's actions greyed with the reason", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    await waitLive(app);
    await app.openDetail("Pods", ns, pod);
    const b = await app.waitFor(
      async () => {
        const list = await bar(app);
        return list.some((x) => x.denied) ? list : null;
      },
      { timeout: 30_000, message: "greyed actions" },
    );
    console.log(`viewer bar: ${JSON.stringify(b)}`);
    const by = Object.fromEntries(b.map((x) => [x.label, x]));
    assert.equal(by.Logs.denied, false, "view may read logs");
    for (const l of ["Shell", "Edit YAML"]) {
      assert.equal(by[l].denied, true, `${l} greyed`);
      assert.match(by[l].reason, /^Not allowed: you can't /, `${l} says why`);
    }
    assert.equal(by.Shell.reason, `Not allowed: you can't create pods/exec in namespace ${ns}`);
    await focusButton(app, "Shell");
    await app.waitFor(async () => (await tipText(app))?.includes("pods/exec"), { message: "the reason in the tooltip" });
    await bothThemes(app, "viewer-pod-greyed");
    await app.js("document.activeElement?.blur()");

    const more = Object.fromEntries((await moreItems(app)).map((x) => [x.label, x]));
    for (const l of ["Attach", "Debug…", "Evict", "Delete", "Force delete…"]) {
      assert.equal(more[l]?.denied, true, `${l} greyed in More`);
      assert.match(more[l].reason, /^Not allowed: you can't /, `${l} says why`);
    }
    assert.equal(more["Copy link"]?.denied, false, "Copy link is never greyed");
    await bothThemes(app, "viewer-pod-more", () => openPanelMore(app));
  });

  it("a greyed Shell and Delete do nothing", T, async () => {
    const { app } = s;
    await app.js(`document.querySelector('${MENU} [data-action="delete"]')?.click()`);
    await closePanelMore(app);
    await app.js(`Array.from(document.querySelectorAll('${BAR} button')).filter((b) => b.textContent.trim() === 'Shell').forEach((b) => b.click())`);
    await new Promise((r) => setTimeout(r, 1000));
    const opened = await app.js(
      `return { shell: !!document.querySelector(arguments[0]), dialog: !!document.querySelector('[data-testid="action-dialog"]') }`,
      pane(`shell:${ns}/${pod}`),
    );
    assert.deepEqual(opened, { shell: false, dialog: false });
  });

  it("Deployment: Logs offered; Scale and Rollout restart greyed", T, async () => {
    const { app } = s;
    await app.openDetail("Deployments", ns, "qa-act");
    const b = await app.waitFor(
      async () => {
        const list = await bar(app);
        return list.some((x) => x.denied) ? list : null;
      },
      { timeout: 30_000, message: "greyed actions" },
    );
    const by = Object.fromEntries(b.map((x) => [x.label, x]));
    assert.equal(by.Logs.denied, false);
    assert.equal(by["Scale…"].reason, `Not allowed: you can't patch deployments/scale.apps in namespace ${ns}`);
    const more = Object.fromEntries((await moreItems(app)).map((x) => [x.label, x]));
    assert.equal(more["Rollout restart"]?.denied, true);
    await bothThemes(app, "viewer-deployment-greyed", () => openPanelMore(app));
    await closePanelMore(app);
  });
});

const limited = process.env.NAUVI_LIMITED_KUBECONFIG;
const skipLimited =
  limited && existsSync(limited) ? false : "set NAUVI_LIMITED_KUBECONFIG (limited-user.sh)";

describe("detail panel header (limited user, edit in team-a)", { timeout: 10 * 60_000, skip: skipLimited }, () => {
  const s = appSession("detail-actions-limited", { kubeconfig: limited });

  it("team-a/hello's pod: every action offered", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    await waitLive(app);
    await app.nav("Pods");
    const name = await app.waitFor(
      async () => (await app.rows()).find((r) => r.includes("team-a") && r.some((c) => c.startsWith("hello-")))?.find((c) => c.startsWith("hello-")),
      { timeout: 30_000, message: "a hello pod in team-a" },
    );
    await app.openDetail("Pods", "team-a", name);
    await app.waitFor(async () => labels(await bar(app)).at(-1) === "More", { message: "the bar" });
    // The answers arrive after the first render: give them a moment.
    await new Promise((r) => setTimeout(r, 1500));
    const all = [...(await bar(app)), ...(await moreItems(app)).filter((x) => x.label !== "—")];
    await closePanelMore(app);
    console.log(`limited actions: ${JSON.stringify(all.map((x) => [x.label, x.denied]))}`);
    // `edit` covers every pod action, except Debug on clusters whose `edit`
    // role has no pods/ephemeralcontainers (kind v1.37 in CI): that one is
    // greyed with its reason.
    for (const x of all) {
      if (x.label === "Debug…" && x.denied) assert.match(x.reason, /pods\/ephemeralcontainers in namespace team-a/);
      else assert.ok(!x.denied, `${x.label} offered to edit in team-a`);
    }
    await bothThemes(app, "limited-pod");
  });
});
