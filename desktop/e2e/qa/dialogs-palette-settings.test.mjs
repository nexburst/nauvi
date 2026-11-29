// #617: the dialogs, the palette and Settings, in WebKitGTK against kind,
// at 1280x800 in the dark and the light theme. A temp namespace with a
// Deployment (its pod is owned by a ReplicaSet) and a bare pod:
// - the delete of the owned pod names its ReplicaSet and never says
//   "permanently"; the bare pod's says it is deleted permanently. Delete is
//   filled red with text at 4.5:1 or more, and the keyboard starts on Cancel
// - a delete of a pod that is already gone shows the reason in the dialog
//   (the error state)
// - scale, port-forward and create each have exactly one filled primary
// - from the Overview, Ctrl+K "coredns" Enter opens Pods in all namespaces
//   filtered to coredns; a query with no match says so (the empty state)
// - Settings: no uppercase headings, Theme in three segments, the section
//   in view marked in the list, a search with no match
// - the shortcut sheet: no description past two lines, a fade while more
//   is below (in a lower window)
// Nothing outside the temp namespace is changed.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { By, Key } from "selenium-webdriver";
import { byTestId } from "../lib/app.mjs";
import { deleteNamespace, kubectl, tempNamespace, waitPodReady } from "../lib/cluster.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { setTheme } from "../lib/theme.mjs";
import { resizeWindow } from "../lib/window.mjs";
import { actionDialogText, contextMenu, menuItem, openKind, waitActionDialogClosed } from "./area-2-helpers.mjs";

const T = { timeout: 180_000 };
const BARE = "qa-617-bare";
let ns = "";

const YAML = `apiVersion: apps/v1
kind: Deployment
metadata: { name: qa-617-web }
spec:
  replicas: 1
  selector: { matchLabels: { app: qa-617-web } }
  template:
    metadata: { labels: { app: qa-617-web } }
    spec:
      terminationGracePeriodSeconds: 0
      containers: [{ name: main, image: "busybox:1.36", imagePullPolicy: IfNotPresent, command: ["sh", "-c", "sleep 3600"] }]
---
apiVersion: v1
kind: Pod
metadata: { name: ${BARE} }
spec:
  terminationGracePeriodSeconds: 0
  containers: [{ name: main, image: "busybox:1.36", imagePullPolicy: IfNotPresent, command: ["sh", "-c", "sleep 3600"] }]
`;

const press = (app, ...keys) => app.driver.actions().sendKeys(...keys).perform();
const ctrl = (app, key) => app.driver.actions().keyDown(Key.CONTROL).sendKeys(key).keyUp(Key.CONTROL).perform();
const focused = (app) =>
  app.js(`const a = document.activeElement;
    return a?.getAttribute("data-testid") || (a ? a.tagName.toLowerCase() + ":" + (a.textContent ?? "").trim() : "");`);
const frames = (app) => app.js("return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");

async function bothThemes(app, label) {
  for (const theme of ["dark", "light"]) {
    await setTheme(app, theme);
    await frames(app);
    await app.shot(`${label}-${theme}`);
  }
  await setTheme(app, null);
}

/** The labels of the visible buttons in `css` with an opaque fill. */
function filledButtons(app, css) {
  return app.js(
    `const root = document.querySelector(arguments[0]);
     if (!root) return null;
     return Array.from(root.querySelectorAll("button"))
       .filter((b) => b.getClientRects().length > 0)
       .filter((b) => {
         const bg = getComputedStyle(b).backgroundColor;
         const slash = /\\/\\s*([\\d.]+)\\s*\\)$/.exec(bg);
         const comma = /^rgba\\(.*,\\s*([\\d.]+)\\)$/.exec(bg);
         return Number(slash?.[1] ?? comma?.[1] ?? 1) === 1;
       })
       .map((b) => b.textContent.trim());`,
    css,
  );
}

/** WCAG contrast of the text of `css` on its own background. */
function contrastOf(app, css) {
  return app.js(
    `const b = document.querySelector(arguments[0]);
     const rgb = (s) => {
       const srgb = /^color\\(srgb ([\\d.]+) ([\\d.]+) ([\\d.]+)/.exec(s);
       if (srgb) return srgb.slice(1, 4).map((v) => Number(v) * 255);
       return (/rgba?\\(([^)]+)\\)/.exec(s)?.[1] ?? "0,0,0").split(",").slice(0, 3).map(Number);
     };
     const lum = (c) => {
       const [r, g, bl] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
       return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
     };
     const cs = getComputedStyle(b);
     const [x, y] = [lum(rgb(cs.color)), lum(rgb(cs.backgroundColor))];
     return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);`,
    css,
  );
}

async function podsTable(app) {
  await openKind(app, "Pods", ns);
  await app.waitFor(async () => (await app.rows()).length >= 1, { message: "the pods" });
}

function ownedPod() {
  return kubectl(["-n", ns, "get", "pod", "-l", "app=qa-617-web", "-o", "jsonpath={.items[0].metadata.name}"]).trim();
}

describe("dialogs, palette and Settings (#617)", { timeout: 20 * 60_000 }, () => {
  before(() => {
    ns = tempNamespace("qa-617", YAML);
    waitPodReady(ns, BARE);
    kubectl(["-n", ns, "rollout", "status", "deployment/qa-617-web", "--timeout=180s"]);
  });
  after(() => deleteNamespace(ns));
  const s = appSession("dialogs-palette-settings");

  it("the delete of an owned pod names its owner; Delete is filled red; Cancel has the keyboard", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    await waitLive(app);
    await podsTable(app);
    const pod = ownedPod();
    const rs = kubectl(["-n", ns, "get", "pod", pod, "-o", "jsonpath={.metadata.ownerReferences[0].name}"]).trim();
    await contextMenu(app, pod, ns);
    await menuItem(app, "Delete");
    const text = await app.waitFor(
      async () => {
        const t = (await actionDialogText(app)) ?? "";
        return t.includes("creates a replacement") ? t : null;
      },
      { message: "the owner line" },
    );
    console.log(`dialog: ${text}`);
    assert.ok(text.includes(`Delete pod ${pod}?`), text);
    assert.ok(text.includes(`Its ReplicaSet ${rs} creates a replacement.`), text);
    assert.ok(text.includes(`namespace ${ns}`), text);
    assert.ok(!/permanently/i.test(text), "no 'permanently' for an owned pod");
    assert.deepEqual(await filledButtons(app, '[data-testid="action-dialog"]'), ["Delete"]);
    await app.waitFor(async () => (await focused(app)) === "button:Cancel", { message: "Cancel focused" });
    for (const theme of ["dark", "light"]) {
      await setTheme(app, theme);
      await frames(app);
      // Wait out the theme's colour transition before measuring.
      let c = 0;
      await app.waitFor(async () => (c = await contrastOf(app, '[data-testid="action-confirm"]')) >= 4.5, {
        timeout: 3000,
        message: `Delete contrast ≥ 4.5 in ${theme}`,
      }).catch(() => {});
      console.log(`Delete contrast (${theme}): ${c.toFixed(2)}:1`);
      assert.ok(c >= 4.5, `Delete text contrast ${c} in ${theme}`);
      await app.shot(`delete-owned-${theme}`);
    }
    await setTheme(app, null);
    // → to Delete: its ring is red.
    await press(app, Key.ARROW_RIGHT);
    assert.equal(await focused(app), "action-confirm");
    await bothThemes(app, "delete-owned-focus-delete");
    await press(app, Key.ESCAPE);
    await waitActionDialogClosed(app);
  });

  it("a bare pod is deleted permanently; a pod already gone shows why in the dialog", T, async () => {
    const { app } = s;
    await contextMenu(app, BARE, ns);
    await menuItem(app, "Delete");
    const text = await app.waitFor(
      async () => {
        const t = (await actionDialogText(app)) ?? "";
        return t.includes("permanently") ? t : null;
      },
      { message: "the permanently line" },
    );
    console.log(`dialog: ${text}`);
    assert.ok(text.includes("Nothing owns this pod, so it is deleted permanently."), text);
    // Gone behind the dialog's back: the error state.
    kubectl(["-n", ns, "delete", "pod", BARE, "--wait=true"]);
    await press(app, Key.ARROW_RIGHT);
    await press(app, Key.ENTER);
    const err = await app.waitFor(
      () => app.js(`return document.querySelector('[data-testid="action-dialog"] [role="alert"]')?.textContent.trim() ?? null`),
      { message: "the error in the dialog" },
    );
    console.log(`error: ${err}`);
    await bothThemes(app, "delete-error");
    await press(app, Key.ESCAPE);
    await waitActionDialogClosed(app);
  });

  it("scale, port-forward and create each have one filled primary", T, async () => {
    const { app } = s;
    await openKind(app, "Deployments", ns);
    await contextMenu(app, "qa-617-web", ns);
    await menuItem(app, "Scale…");
    await app.find(byTestId("action-dialog"));
    await app.waitFor(async () => (await filledButtons(app, '[data-testid="action-dialog"]'))?.length === 1, {
      message: "one filled button in Scale",
    });
    await bothThemes(app, "scale");
    await press(app, Key.ESCAPE);
    await waitActionDialogClosed(app);

    await podsTable(app);
    await contextMenu(app, ownedPod(), ns);
    await menuItem(app, "Port forward…");
    await app.find(byTestId("forward-dialog"));
    assert.deepEqual(await filledButtons(app, '[data-testid="forward-dialog"]'), ["Start"]);
    await bothThemes(app, "port-forward");
    await (await app.find(By.xpath("//*[@data-testid='forward-dialog']//button[normalize-space()='Cancel']"))).click();

    const toolbarFilled = await filledButtons(app, '[role="toolbar"]');
    assert.ok(!(toolbarFilled ?? []).some((t) => t.includes("Create")), "+ Create stays an outline");
    await (await app.find(By.xpath("//button[normalize-space()='+ Create']"))).click();
    await app.find(By.css('[role="dialog"][aria-label="Create resources"]'));
    assert.deepEqual(await filledButtons(app, '[role="dialog"][aria-label="Create resources"]'), ["Create"]);
    await bothThemes(app, "create");
    await press(app, Key.ESCAPE);
    await app.waitFor(
      async () => (await app.driver.findElements(By.css('[role="dialog"][aria-label="Create resources"]'))).length === 0,
      { message: "Create closed" },
    );
  });

  it("from the Overview, Ctrl+K coredns Enter opens the pods filtered to coredns", T, async () => {
    const { app } = s;
    await app.nav("Overview");
    await app.js("document.activeElement?.blur()");
    await ctrl(app, "k");
    const input = await app.find(By.css('[data-testid="command-palette"] input[role="combobox"]'));
    await input.sendKeys("coredns");
    const first = await app.waitFor(
      () => app.js(`return document.querySelector('[data-testid="command-palette"] [role="option"]')?.textContent.trim() ?? null`),
      { message: "a first option" },
    );
    console.log(`first option: ${first}`);
    assert.ok(first.startsWith('Search pods for "coredns"'), first);
    const groups = await app.js(
      `return Array.from(document.querySelectorAll('[data-testid="command-palette"] li.group'), (g) => [g.textContent.trim(), getComputedStyle(g).textTransform]);`,
    );
    console.log(`groups: ${JSON.stringify(groups)}`);
    assert.ok(groups.every(([, t]) => t === "none"), "group labels are not uppercased");
    await bothThemes(app, "palette-coredns");
    await press(app, Key.ENTER);
    await app.waitFor(
      async () => (await app.rows()).some(([n, n2]) => n.startsWith("coredns-") && n2 === "kube-system"),
      { message: "a coredns pod row" },
    );
    const filter = await app.js(`return document.querySelector('input[aria-label="Filter"]').value`);
    assert.equal(filter, "coredns");
    await app.shot("pods-coredns");
    // The empty state.
    await app.filter("");
    await app.js("document.activeElement?.blur()");
    await ctrl(app, "k");
    // WebKitWebDriver types ">" as "." on this keyboard map: set the value directly.
    await app.find(By.css('[data-testid="command-palette"] input[role="combobox"]'));
    await app.js(`const i = document.querySelector('[data-testid="command-palette"] input[role="combobox"]');
      i.value = ">zzzz-nothing"; i.dispatchEvent(new Event("input", { bubbles: true }));`);
    await app.waitFor(
      () => app.js(`return /No matches/.test(document.querySelector('[data-testid="command-palette"]')?.textContent ?? "")`),
      { message: "No matches" },
    );
    await bothThemes(app, "palette-empty");
    await press(app, Key.ESCAPE);
  });

  it("Settings: sentence-case headings, a segmented Theme, the section in view, a search with no match", T, async () => {
    const { app } = s;
    await app.js("document.activeElement?.blur()");
    await ctrl(app, ",");
    await app.find(byTestId("settings"));
    const legends = await app.js(
      `return Array.from(document.querySelectorAll('[data-testid="settings-pane"] legend'), (l) => [l.textContent.trim(), getComputedStyle(l).textTransform]);`,
    );
    console.log(`legends: ${JSON.stringify(legends)}`);
    assert.ok(legends.length > 5);
    assert.ok(legends.every(([, t]) => t === "none"), "no uppercase headings");
    assert.equal(await app.js(`return document.querySelectorAll('[data-testid="theme-control"] input[type="radio"]').length`), 3);
    await bothThemes(app, "settings-top");
    // Scroll to Prometheus: the list marks Metrics (with every section on the page).
    const here = await app.js(`
      const pane = document.querySelector('[data-testid="settings-pane"]');
      const f = pane.querySelector('[data-testid="prometheus-settings"]');
      if (f.hidden) return "single-section";
      pane.scrollTop = f.offsetTop - pane.offsetTop;
      pane.dispatchEvent(new Event("scroll"));
      return new Promise((r) => requestAnimationFrame(() =>
        r(document.querySelector('[data-testid="settings"] [role="tab"][aria-current="location"]')?.textContent.trim() ?? "")));`);
    console.log(`section in view: ${here}`);
    if (here !== "single-section") assert.equal(here, "Metrics");
    await bothThemes(app, "settings-metrics");
    await app.setValue(await app.find(By.css('[data-testid="settings"] input[aria-label="Search settings"]')), "no such setting");
    await app.waitFor(
      () => app.js(`return /No setting matches/.test(document.querySelector('[data-testid="settings"]').textContent)`),
      { message: "the no-match note" },
    );
    assert.equal(
      await app.js(`return document.querySelectorAll('[data-testid="settings"] [aria-current="location"]').length`),
      0,
      "no section marked while nothing matches",
    );
    await bothThemes(app, "settings-search-empty");
    await (await app.find(By.xpath("//*[@data-testid='settings']//button[normalize-space()='Close']"))).click();
  });

  it("the shortcut sheet: two lines at most, a fade while more is below", T, async () => {
    const { app } = s;
    await podsTable(app);
    // The table must have the keyboard: "?" in the Filter field is just text.
    await app.waitFor(
      () =>
        app.js(`document.activeElement?.blur();
          document.querySelector('[data-testid="resource-row"]')?.closest('[role="grid"]')?.focus();
          return document.activeElement?.getAttribute("role") === "grid";`),
      { message: "the table focused" },
    );
    // This WebKitWebDriver keymap drops Shift (">" arrives as "."), so "?"
    // would be "/", the filter key: send the key event itself.
    await app.js(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true }))`);
    await app.find(byTestId("shortcut-help"));
    const tall = await app.js(`return Array.from(document.querySelectorAll('[data-testid="shortcut-help"] dd'))
      .filter((dt) => { const lh = parseFloat(getComputedStyle(dt).lineHeight); return dt.getBoundingClientRect().height > 2 * (Number.isFinite(lh) ? lh : 18) + 2; })
      .map((dt) => dt.textContent.trim());`);
    assert.deepEqual(tall, [], "no description past two lines");
    const h3 = await app.js(`return getComputedStyle(document.querySelector('[data-testid="shortcut-help"] h3')).textTransform`);
    assert.equal(h3, "none");
    await bothThemes(app, "shortcuts");
    await resizeWindow(app, 1280, 600);
    await app.waitFor(
      () => app.js(`return document.querySelector('[data-testid="shortcut-fade"]').classList.contains("on")`),
      { message: "the fade while more is below" },
    );
    await bothThemes(app, "shortcuts-fade");
    await app.js(`const el = document.querySelector('[data-testid="shortcut-scroll"]'); el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event("scroll"));`);
    await app.waitFor(
      () => app.js(`return !document.querySelector('[data-testid="shortcut-fade"]').classList.contains("on")`),
      { message: "no fade at the end" },
    );
    await press(app, Key.ESCAPE);
    await resizeWindow(app, 1280, 800);
  });
});
