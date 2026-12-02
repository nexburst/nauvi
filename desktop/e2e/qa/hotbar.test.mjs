// The cluster hotbar (#683), in the real app against kind:
// - hidden while nothing is pinned
// - Add to hotbar from the cluster tree's right-click menu (a real
//   WebDriver contextClick) pins three clusters: kind, an alias of it and
//   one that cannot connect; each shows a short label, its colour and a
//   dot for its connection state (red for the one that failed)
// - a click on an item switches the window to that cluster; Ctrl+Alt+1
//   switches back
// - a drag (WebDriver pointer actions) and Alt+↓ on a focused item reorder
// - Remove from hotbar from the item's own menu
// - the bar is the same after a restart
// Light and dark theme at 1280x800. The alias is the admin context under
// another name.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { Key } from "selenium-webdriver";
import { byTestId, CONTEXT } from "../lib/app.mjs";
import { createProfile } from "../lib/profile.mjs";
import { appSession, unreachableKubeconfig, waitLive } from "../lib/qa.mjs";
import { setTheme } from "../lib/theme.mjs";
import { expandCluster, nodeState, treeNode, waitNodeState } from "../lib/tree.mjs";
import { resizeWindow } from "../lib/window.mjs";

const T = { timeout: 180_000 };
const ALIAS = `${CONTEXT}-qa-hot`;
const NOWHERE = "qa-unreachable";

const profile = createProfile();
const kubeconfig = join(profile.home, ".kube", "config");

/** kind's admin context (current), an alias of it, and one that cannot connect. */
function contexts() {
  mkdirSync(join(profile.home, ".kube"), { recursive: true });
  const view = (args, env = {}) =>
    execFileSync("kubectl", ["config", "view", "--flatten", ...args], {
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
  const admin = view(["--minify", "--context", CONTEXT]);
  const parts = [CONTEXT, ALIAS].map((name, i) => {
    const p = join(profile.home, `part-${i}`);
    writeFileSync(p, admin.replaceAll(CONTEXT, name), { mode: 0o600 });
    return p;
  });
  parts.push(unreachableKubeconfig());
  const merged = view([], { KUBECONFIG: parts.join(":") }).replace(/current-context: .*/, `current-context: ${CONTEXT}`);
  writeFileSync(kubeconfig, merged, { mode: 0o600 });
}
contexts();

const menuSel = '[data-testid="context-menu"]';
const itemSel = (id) => `[data-testid="hotbar-item"][data-cluster=${JSON.stringify(id)}]`;

/** The bar's items: context, label and state, in order (null: no bar). */
const bar = (app) =>
  app.js(`const b = document.querySelector('[data-testid="hotbar"]');
    if (!b) return null;
    return Array.from(b.querySelectorAll('[data-testid="hotbar-item"]'), (e) => ({
      id: e.dataset.cluster, label: e.querySelector('.label').textContent.trim(), state: e.dataset.state,
      current: e.getAttribute('aria-current') === 'true' }));`);
const order = async (app) => ((await bar(app)) ?? []).map((i) => i.id);

async function contextClick(app, css) {
  for (let attempt = 1; ; attempt++) {
    const el = await app.find({ css });
    await app.js("arguments[0].scrollIntoView({ block: 'center' })", el);
    await app.driver.actions().contextClick(el).perform();
    try {
      await app.find(byTestId("context-menu"), { timeout: 4000 });
      return;
    } catch (e) {
      if (attempt >= 3) throw e;
    }
  }
}

async function pick(app, label) {
  await app.waitFor(
    () =>
      app.js(
        `const b = Array.from(document.querySelectorAll(arguments[0] + ' [role^="menuitem"]')).find(
           (b) => b.textContent.trim() === arguments[1] && !b.disabled);
         if (!b) return false;
         b.click();
         return true;`,
        menuSel,
        label,
      ),
    { message: `menu item ${label}` },
  );
}

async function shots(app, label) {
  for (const theme of ["light", "dark"]) {
    await setTheme(app, theme);
    await app.shot(`${label}-${theme}`);
  }
  await setTheme(app, null);
}

describe("cluster hotbar", { timeout: 10 * 60_000 }, () => {
  after(() => profile.remove());
  const s = appSession("hotbar", { kubeconfig, profile });

  it("is hidden while empty; Add to hotbar pins clusters with label, colour and state", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    await waitLive(app);
    await waitNodeState(app, NOWHERE, "idle");
    assert.equal(await bar(app), null, "no bar while nothing is pinned");

    for (const id of [CONTEXT, ALIAS, NOWHERE]) {
      await contextClick(app, `${treeNode(id)} > .row button.name`);
      await pick(app, "Add to hotbar");
      await app.waitFor(async () => (await order(app)).includes(id), { message: `${id} on the bar` });
    }
    // A colour for the alias, from the tree's Appearance menu.
    await contextClick(app, `${treeNode(ALIAS)} > .row button.name`);
    await pick(app, "Appearance ›");
    await pick(app, "Purple");
    // The unreachable one cannot connect: nauvi retries it (#680), so its
    // dot is the tree's (amber while retrying, red once it gives up).
    await expandCluster(app, NOWHERE);
    await app.waitFor(
      async () => {
        const st = (await bar(app)).find((i) => i.id === NOWHERE)?.state;
        return st === "connecting" || st === "failed";
      },
      { timeout: 60_000, message: "the unreachable cluster's dot on the bar" },
    );
    assert.equal((await bar(app)).find((i) => i.id === NOWHERE).state, await nodeState(app, NOWHERE));
    const items = await bar(app);
    assert.deepEqual(
      items.map((i) => i.id),
      [CONTEXT, ALIAS, NOWHERE],
    );
    assert.equal(items[0].current, true);
    assert.equal(items[2].label, "QU");
    await shots(app, "pinned");
  });

  it("a click switches; Ctrl+Alt+1 switches back", T, async () => {
    const { app } = s;
    await (await app.find({ css: itemSel(ALIAS) })).click();
    await waitNodeState(app, ALIAS, "visible");
    await waitLive(app);
    await app.waitFor(async () => (await bar(app)).find((i) => i.id === ALIAS)?.current, { message: "alias current" });
    await app.waitFor(async () => (await bar(app)).find((i) => i.id === CONTEXT)?.state === "connected", {
      message: "kind connected in the background",
    });
    await shots(app, "switched");

    await app.js("document.activeElement?.blur()");
    await app.driver.actions().keyDown(Key.CONTROL).keyDown(Key.ALT).sendKeys("1").keyUp(Key.ALT).keyUp(Key.CONTROL).perform();
    await waitNodeState(app, CONTEXT, "visible");
    await waitLive(app);
  });

  it("drag and Alt+↓ reorder; Remove from hotbar from the item's menu", T, async () => {
    const { app } = s;
    // Drag the third above the first. What the page saw, for a failure.
    await app.js(`window.__hotbarEvents = [];
      for (const t of ["pointerdown", "pointermove", "pointerup", "pointercancel", "mousedown", "mouseup", "click", "dragstart", "lostpointercapture"])
        document.addEventListener(t, (e) => window.__hotbarEvents.push(t + ":" + (e.target?.dataset?.cluster ?? e.target?.tagName) + ":" + Math.round(e.clientY) + (e.defaultPrevented ? ":p" : "")), true);`);
    const from = await app.find({ css: itemSel(NOWHERE) });
    const to = await app.find({ css: itemSel(CONTEXT) });
    const r = await to.getRect();
    await app.driver
      .actions()
      .move({ origin: from })
      .press()
      .move({ origin: from, x: 0, y: -12, duration: 100 })
      .move({ origin: to, x: 0, y: -Math.floor(r.height / 2) + 4, duration: 300 })
      .release()
      .perform();
    try {
      await app.waitFor(async () => (await order(app))[0] === NOWHERE, { message: "dragged to the top" });
    } catch (e) {
      const seen = await app.js("return (window.__hotbarEvents || []).filter((x, i, a) => !x.startsWith('pointermove') || !a[i - 1]?.startsWith('pointermove')).join(' ')");
      throw new Error(`${e.message}; events: ${seen}`);
    }
    assert.deepEqual(await order(app), [NOWHERE, CONTEXT, ALIAS]);

    // Keyboard: Alt+↓ on the focused item.
    await app.js("document.querySelector(arguments[0]).focus()", itemSel(NOWHERE));
    await app.driver.actions().keyDown(Key.ALT).sendKeys(Key.ARROW_DOWN).keyUp(Key.ALT).perform();
    await app.waitFor(async () => (await order(app))[1] === NOWHERE, { message: "moved down by keyboard" });
    assert.deepEqual(await order(app), [CONTEXT, NOWHERE, ALIAS]);

    await contextClick(app, itemSel(NOWHERE));
    await app.shot("item-menu");
    await pick(app, "Remove from hotbar");
    await app.waitFor(async () => !(await order(app)).includes(NOWHERE), { message: "removed" });
    assert.deepEqual(await order(app), [CONTEXT, ALIAS]);
  });

  it("is the same after a restart", T, async () => {
    const { app } = s;
    await app.restart();
    await resizeWindow(app, 1280, 800);
    await waitLive(app);
    await app.waitFor(async () => (await order(app)).length === 2, { message: "the bar after the restart" });
    assert.deepEqual(await order(app), [CONTEXT, ALIAS]);
    await shots(app, "restarted");
  });
});
