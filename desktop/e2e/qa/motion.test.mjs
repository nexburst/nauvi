// Motion (#619) in WebKitGTK against kind: the duration tokens, the context
// menu, the row ⋮ menu and the palette entering in --dur-2 (180 ms), and a
// live Pods row that flashes once when its status changes (Running ->
// Error), not on the first load, a sort or a filter. At 1280x800, dark and
// light. Each animation is timed from its animationstart to its
// animationend; screenshots wait for the short ones to end (app.shot).
//
// WebKitGTK answers prefers-reduced-motion from GTK's gtk-enable-animations:
// the main app gets it on in its own settings.ini, so the checks above see
// real motion. A second app gets it off and must show none.
//
// Objects it creates live in a temporary qa-motion-* namespace.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { By, Key } from "selenium-webdriver";
import { byTestId } from "../lib/app.mjs";
import { deleteNamespace, tempNamespace, waitPodReady } from "../lib/cluster.mjs";
import { createProfile } from "../lib/profile.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { setTheme } from "../lib/theme.mjs";
import { resizeWindow } from "../lib/window.mjs";
import { closeMenu, contextMenu } from "./area-2-helpers.mjs";

const T = { timeout: 240_000 };
const FLIP = "qa-motion-flip";
const STILL = "qa-motion-still";
// The flip pod runs, then fails: one status change the app watches arrive.
const FLIP_AFTER_S = 90;

const yaml = `
apiVersion: v1
kind: Pod
metadata: { name: ${FLIP} }
spec:
  restartPolicy: Never
  terminationGracePeriodSeconds: 0
  containers: [{ name: main, image: "busybox:1.36", imagePullPolicy: IfNotPresent, command: ["sh", "-c", "sleep ${FLIP_AFTER_S}; exit 1"] }]
---
apiVersion: v1
kind: Pod
metadata: { name: ${STILL} }
spec:
  terminationGracePeriodSeconds: 0
  containers: [{ name: main, image: "busybox:1.36", imagePullPolicy: IfNotPresent, command: ["sh", "-c", "sleep 3600"] }]
`;

const ctrl = (app, key) => app.driver.actions().keyDown(Key.CONTROL).sendKeys(key).keyUp(Key.CONTROL).perform();

/** Record every menu-in, palette-in and row-flash: what, on which row, how long. */
const record = (app) =>
  app.js(`
    window.__motion = [];
    const started = new Map();
    const declared = new Map();
    const name = (e) => ["menu-in", "palette-in", "row-flash"].find((n) => e.animationName.includes(n));
    document.addEventListener("animationstart", (e) => {
      if (!name(e)) return;
      started.set(e.target, performance.now());
      // The duration the animation was given, read while it runs: the
      // measured time can come out short (late animationstart), this cannot.
      const a = e.target.getAnimations().find((a) => a.animationName === e.animationName);
      declared.set(e.target, a ? Number(a.effect.getTiming().duration) : -1);
    }, true);
    document.addEventListener("animationend", (e) => {
      const n = name(e);
      if (!n) return;
      window.__motion.push({ name: n, key: e.target.closest("[data-key]")?.dataset.key ?? "",
        ms: Math.round(performance.now() - (started.get(e.target) ?? performance.now())),
        declared: declared.get(e.target) ?? -1 });
    }, true);`);
const motion = (app) => app.js("return window.__motion");
/** A CSS time ("0.18s", ".18s", "180ms") in ms. */
const ms = (v) => Math.round(parseFloat(v) * (/ms$/.test(v.trim()) ? 1 : 1000));
/** A profile whose GTK settings turn animations on or off. */
function gtkProfile(animations) {
  const p = createProfile();
  const dir = join(p.home, ".config", "gtk-3.0");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "settings.ini"), `[Settings]\ngtk-enable-animations=${animations}\n`);
  return p;
}
const reduced = (app) => app.js("return matchMedia('(prefers-reduced-motion: reduce)').matches");
const rowStatus = (app, name) =>
  app.js(
    `const r = Array.from(document.querySelectorAll('[data-testid="resource-row"]'))
       .find((r) => r.querySelectorAll('[role="gridcell"]')[1]?.textContent.trim() === arguments[0]);
     return r ? Array.from(r.querySelectorAll('[role="gridcell"]'), (c) => c.textContent.trim()).join(" | ") : null;`,
    name,
  );

async function bothThemes(app, label) {
  for (const theme of ["dark", "light"]) {
    await setTheme(app, theme);
    await app.shot(`${label}-${theme}`);
  }
}

describe("motion (#619)", { timeout: 15 * 60_000 }, () => {
  let ns;
  before(() => {
    ns = tempNamespace("qa-motion", yaml);
    // Both running before the app starts: their start is no change it sees.
    waitPodReady(ns, STILL);
    waitPodReady(ns, FLIP);
  });
  after(() => deleteNamespace(ns));
  const profile = gtkProfile(true);
  after(() => profile.remove());
  const s = appSession("motion", { profile });

  it("one duration scale; nothing has flashed on the first load", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    await setTheme(app, "dark");
    const tokens = await app.js(`const s = getComputedStyle(document.documentElement);
      return ["--dur-1", "--dur-2", "--dur-3", "--dur-data"].map((v) => s.getPropertyValue(v).trim());`);
    assert.deepEqual(tokens.map(ms), [120, 180, 220, 600], JSON.stringify(tokens));
    assert.equal(await reduced(app), false, "animations are on in this app's GTK settings");
    await record(app);
    await app.nav("Pods");
    await waitLive(app);
    await app.filter(ns);
    await app.waitFor(async () => /Running/.test((await rowStatus(app, FLIP)) ?? ""), {
      timeout: 60_000,
      message: `${FLIP} Running`,
    });
    await app.waitFor(async () => /Running/.test((await rowStatus(app, STILL)) ?? ""), { message: `${STILL} Running` });
    await app.settle();
    assert.deepEqual(
      (await motion(app)).filter((m) => m.name === "row-flash"),
      [],
      "no row flashes on the first load",
    );
    await app.shot("pods-loaded");
  });

  it("the context menu and the row ⋮ menu enter in 180 ms", T, async () => {
    const { app } = s;
    await contextMenu(app, STILL);
    const css = await app.js(`const m = getComputedStyle(document.querySelector('[data-testid="context-menu"]'));
      return [m.animationName, m.animationDuration];`);
    assert.match(css[0], /menu-in/);
    assert.equal(ms(css[1]), 180);
    await bothThemes(app, "context-menu");
    await closeMenu(app);

    const more = await app.js(
      `const r = Array.from(document.querySelectorAll('[data-testid="resource-row"]'))
         .find((r) => r.querySelectorAll('[role="gridcell"]')[1]?.textContent.trim() === arguments[0]);
       return r?.querySelector('[data-testid="row-menu"]') ?? null;`,
      STILL,
    );
    await app.driver.actions().move({ origin: more }).perform();
    await more.click();
    await app.find(byTestId("context-menu"));
    await app.settle();
    await app.shot("row-menu-light");
    await closeMenu(app);
    const menus = (await motion(app)).filter((m) => m.name === "menu-in");
    assert.equal(menus.length, 2, JSON.stringify(menus));
    // 180 ms (the CSS says so exactly, above), give or take a few frames of
    // a busy test machine: animationstart is dispatched a frame or two after
    // the animation starts, so the time between the events can be shorter
    // (144 ms in one run). The declared duration is exact, so a change to
    // a shorter token (120 ms) is still caught.
    for (const m of menus) {
      assert.equal(m.declared, 180, `menu-in declared ${m.declared} ms`);
      assert.ok(m.ms >= 110 && m.ms <= 400, `menu-in took ${m.ms} ms`);
    }
  });

  it("the palette enters in 180 ms from the top centre", T, async () => {
    const { app } = s;
    await setTheme(app, "dark");
    await app.js("document.activeElement?.blur()");
    await ctrl(app, "k");
    await app.find(By.css('[data-testid="command-palette"] input[role="combobox"]'));
    const css = await app.js(`const p = getComputedStyle(document.querySelector('[data-testid="command-palette"]'));
      return [p.animationName, p.animationDuration, p.transformOrigin];`);
    assert.match(css[0], /palette-in/);
    assert.equal(ms(css[1]), 180);
    await bothThemes(app, "palette");
    await app.driver.actions().sendKeys(Key.ESCAPE).perform();
    await app.waitFor(async () => (await app.driver.findElements(byTestId("command-palette"))).length === 0, {
      message: "the palette closed",
    });
  });

  it("the row whose pod fails flashes once; sort and filter do not", T, async () => {
    const { app } = s;
    await setTheme(app, "dark");
    await app.waitFor(async () => /Error/.test((await rowStatus(app, FLIP)) ?? ""), {
      timeout: (FLIP_AFTER_S + 90) * 1000,
      message: `${FLIP} Error`,
    });
    await app.settle();
    const flashes = (await motion(app)).filter((m) => m.name === "row-flash");
    assert.deepEqual(
      flashes.map((f) => f.key),
      [`${ns}/${FLIP}`],
      `one flash, on ${FLIP}: ${JSON.stringify(flashes)}`,
    );
    assert.ok(flashes[0].ms >= 500 && flashes[0].ms <= 1000, `row-flash took ${flashes[0].ms} ms`);
    await bothThemes(app, "after-flash");

    // A sort and a filter move rows without changing them.
    await (await app.find(By.css('[role="columnheader"][title="Name"]'))).click();
    await app.filter(FLIP);
    await app.settle();
    await app.filter(ns);
    await app.settle();
    assert.equal((await motion(app)).filter((m) => m.name === "row-flash").length, flashes.length);
    await setTheme(app, "light");
    await app.shot("after-sort-light");
  });
});

describe("motion under reduced motion (#619)", { timeout: 10 * 60_000 }, () => {
  const profile = gtkProfile(false);
  after(() => profile.remove());
  const s = appSession("motion-reduced", { profile });

  it("with GTK animations off, the menu and the palette do not move", T, async (t) => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    if (!(await reduced(app))) {
      t.skip("this WebKitGTK does not answer prefers-reduced-motion from gtk-enable-animations");
      return;
    }
    await app.nav("Pods");
    await waitLive(app);
    await app.waitFor(async () => (await app.rows()).length > 0, { message: "a pod row" });
    const [name, namespace] = (await app.rows())[0];
    await contextMenu(app, name, namespace);
    const menu = await app.js(`return getComputedStyle(document.querySelector('[data-testid="context-menu"]')).animationName`);
    assert.equal(menu, "none");
    await app.shot("reduced-menu");
    await closeMenu(app);
    await app.js("document.activeElement?.blur()");
    await ctrl(app, "k");
    await app.find(By.css('[data-testid="command-palette"] input[role="combobox"]'));
    const palette = await app.js(`return getComputedStyle(document.querySelector('[data-testid="command-palette"]')).animationName`);
    assert.equal(palette, "none");
    await app.driver.actions().sendKeys(Key.ESCAPE).perform();
  });
});
