// Menus over the sidebar's scrollbar (#694), in the real app against kind:
// WebKitGTK paints its default overlay scrollbars after the rest of the
// page, so the sidebar's thin scrollbar showed as a grey line through a
// menu that opens across the sidebar's right edge, whatever the menu's
// z-index or compositing layer.
// - a real right-click (WebDriver contextClick) near the sidebar's right
//   edge, on a kind and on the cluster's node, opens a menu that crosses the
//   edge while the sidebar scrolls; the sidebar is scrolled so that the
//   scrollbar's thumb is level with the menu
// - the screenshot's pixels under the scrollbar, inside the menu, are the
//   menu's own: no vertical line runs through it
// Light and dark theme at 1280x800.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Key, Origin } from "selenium-webdriver";
import { byTestId, CONTEXT } from "../lib/app.mjs";
import { decodePng } from "../lib/png.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { setTheme } from "../lib/theme.mjs";
import { treeNode } from "../lib/tree.mjs";
import { resizeWindow } from "../lib/window.mjs";

const T = { timeout: 180_000 };
const menuSel = '[data-testid="context-menu"]';
const scrollerSel = '[data-testid="chart"] .chart-body';

/** The sidebar's scroller: its box and whether it scrolls. */
const scroller = (app) =>
  app.js(
    `const s = document.querySelector(arguments[0]);
     if (!s) return null;
     const r = s.getBoundingClientRect();
     return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, scrolls: s.scrollHeight > s.clientHeight + 20 };`,
    scrollerSel,
  );

/**
 * Right-click `selector` (scrolled into the sidebar's lower half) 60 px left
 * of the sidebar's right edge, so the menu opens across it.
 */
async function rightClickNearEdge(app, selector) {
  for (let attempt = 1; ; attempt++) {
    const at = await app.js(
      `const el = document.querySelector(arguments[0]);
       const s = document.querySelector(arguments[1]);
       if (!el || !s) return null;
       const k = el.getBoundingClientRect();
       const sr = s.getBoundingClientRect();
       if (k.top < sr.top || k.bottom > sr.bottom) el.scrollIntoView({ block: "center" });
       const r = el.getBoundingClientRect();
       return { x: Math.round(s.getBoundingClientRect().right - 60), y: Math.round(r.top + r.height / 2) };`,
      selector,
      scrollerSel,
    );
    assert.ok(at && at.y > 0 && at.y < (await app.js("return innerHeight")), `${selector} shown in the sidebar: ${JSON.stringify(at)}`);
    await app.driver.actions().move({ origin: Origin.VIEWPORT, x: at.x, y: at.y }).contextClick().perform();
    try {
      await app.find(byTestId("context-menu"), { timeout: 4000 });
      return;
    } catch (e) {
      if (attempt >= 3) throw e;
    }
  }
}

async function closeMenu(app) {
  await app.driver.actions().sendKeys(Key.ESCAPE).perform();
  await app.waitFor(() => app.js(`return !document.querySelector(arguments[0])`, menuSel), { message: "the menu to close" });
}

/**
 * The longest vertical run of pixels, in the columns of the sidebar's
 * scrollbar (its last 12 px) and inside the open menu, that differ from the
 * menu's own background on their row (taken at the menu's left padding).
 * Text gives short runs (a glyph); the scrollbar one as tall as the menu.
 */
async function lineThroughMenu(app) {
  const box = await app.js(
    `const m = document.querySelector(arguments[0]).getBoundingClientRect();
     const s = document.querySelector(arguments[1]).getBoundingClientRect();
     return { menu: { left: m.left, right: m.right, top: m.top, bottom: m.bottom }, edge: s.right, dpr: devicePixelRatio };`,
    menuSel,
    scrollerSel,
  );
  const { menu, edge, dpr } = box;
  assert.ok(menu.left < edge - 12 && menu.right > edge, `the menu crosses the sidebar's edge: ${JSON.stringify(box)}`);
  const png = decodePng(await app.driver.takeScreenshot());
  const px = (v) => Math.round(v * dpr);
  const ref = px(menu.left + 8);
  let longest = 0;
  for (let x = px(edge - 12); x < px(edge); x++) {
    let run = 0;
    for (let y = px(menu.top + 6); y < px(menu.bottom - 6); y++) {
      const a = png.at(x, y);
      const b = png.at(ref, y);
      const d = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
      run = d > 24 ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
  }
  return { longest, height: Math.round(menu.bottom - menu.top) };
}

/**
 * Scroll the sidebar so its scrollbar's thumb (all an overlay scrollbar
 * shows) sits level with the open menu; a scroll also shows the scrollbar.
 */
const thumbBesideMenu = (app) =>
  app.js(
    `const m = document.querySelector(arguments[0]).getBoundingClientRect();
     const s = document.querySelector(arguments[1]);
     const r = s.getBoundingClientRect();
     const range = s.scrollHeight - s.clientHeight;
     const thumb = (s.clientHeight * s.clientHeight) / s.scrollHeight;
     const f = (m.top + m.height / 2 - r.top - thumb / 2) / (s.clientHeight - thumb);
     s.scrollTop = Math.round(Math.min(1, Math.max(0, f)) * range);`,
    menuSel,
    scrollerSel,
  );

async function checkMenu(app, label) {
  for (const theme of ["light", "dark"]) {
    await setTheme(app, theme);
    await thumbBesideMenu(app);
    await app.shot(`${label}-${theme}`);
    const line = await lineThroughMenu(app);
    assert.ok(
      line.longest < 30,
      `${theme}: a ${line.longest} px vertical line runs through the ${line.height} px menu under the sidebar's scrollbar`,
    );
  }
  await setTheme(app, null);
}

describe("menus over the sidebar's scrollbar", { timeout: 8 * 60_000 }, () => {
  const s = appSession("menu-scrollbar");

  it("a kind's menu across the sidebar's edge has no scrollbar line through it", T, async (t) => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    await waitLive(app);
    await app.waitFor(() => app.js(`return !!document.querySelector(arguments[0] + " button.kind")`, scrollerSel), {
      message: "the kinds in the sidebar",
    });
    const box = await scroller(app);
    if (!box?.scrolls) {
      t.skip("the sidebar does not scroll at 1280x800");
      return;
    }
    // Scrolled halfway, a kind in the scroller's lower half that is really
    // there (a kind of a collapsed group has a box but is clipped away).
    const view = await app.js(
      `const s = document.querySelector(arguments[0]);
       s.scrollTop = (s.scrollHeight - s.clientHeight) / 2;
       const r = s.getBoundingClientRect();
       const b = Array.from(s.querySelectorAll("button.kind[data-view]")).find((b) => {
         const k = b.getBoundingClientRect();
         const y = k.top + k.height / 2;
         return y > r.top + r.height / 2 && y < r.bottom - 40 && b.contains(document.elementFromPoint(k.left + 10, y));
       });
       return b?.dataset.view ?? null;`,
      scrollerSel,
    );
    assert.ok(view, "a kind in the sidebar's lower half");
    await rightClickNearEdge(app, `${scrollerSel} button.kind[data-view=${JSON.stringify(view)}]`);
    await checkMenu(app, "kind-menu");
    await closeMenu(app);
  });

  it("the cluster's menu across the sidebar's edge has no scrollbar line through it", T, async (t) => {
    const { app } = s;
    if (!(await scroller(app))?.scrolls) {
      t.skip("the sidebar does not scroll at 1280x800");
      return;
    }
    await rightClickNearEdge(app, `${treeNode(CONTEXT)} > .row`);
    await checkMenu(app, "cluster-menu");
    await closeMenu(app);
  });
});
