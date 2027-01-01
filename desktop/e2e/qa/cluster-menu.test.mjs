// The cluster tree's right-click menu (#681), in the real app against kind:
// - a real right-click (WebDriver contextClick) on a cluster opens its menu
//   with every item; the one shown greys Hide and Remove from kubeconfig
// - Shift+F10 opens it from the keyboard for the focused cluster
// - Connect and Disconnect from the menu
// - Rename… shows the new name in the tree and the header at once
// - Appearance › sets its colour; Copy context name copies it
// - Remove from kubeconfig… names the file, and removes the context and its
//   cluster and user from a temporary kubeconfig in the app's own HOME
//   (never ~/.kube/config): the other contexts, the comments and the
//   file's permissions stay
// - with KUBECONFIG=main:extra, where extra defines a context of the same
//   name that uses main's cluster and user (shadowed: the catalog lists
//   main's), the dialog says so, and removing it from main keeps that
//   cluster and user; extra is not changed and the tree still has it
// - the backend refuses removing the cluster the window shows
// Light and dark theme at 1280x800. The extra contexts are the admin
// context under other names.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { Key } from "selenium-webdriver";
import { byTestId, CONTEXT } from "../lib/app.mjs";
import { hookClipboard, waitForClipboard } from "../lib/clipboard.mjs";
import { createProfile } from "../lib/profile.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { setTheme } from "../lib/theme.mjs";
import { nodeState, treeNode, waitNodeState } from "../lib/tree.mjs";
import { resizeWindow } from "../lib/window.mjs";

const T = { timeout: 180_000 };
const SECOND = `${CONTEXT}-qa-menu`;
const THIRD = `${CONTEXT}-qa-gone`;
const FOURTH = `${CONTEXT}-qa-shadowed`;
const COMMENT = "# QA: this comment stays after the removal";

const profile = createProfile();
const kubeconfig = join(profile.home, ".kube", "config");
const extra = join(profile.home, ".kube", "extra");

/** A kubeconfig with the admin context (current) and two aliases of it,
 *  each with its own cluster and user entries, and a comment. */
function threeContexts() {
  mkdirSync(join(profile.home, ".kube"), { recursive: true });
  const view = (args, env = {}) =>
    execFileSync("kubectl", ["config", "view", "--flatten", ...args], {
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
  const admin = view(["--minify", "--context", CONTEXT]);
  const parts = [CONTEXT, SECOND, THIRD, FOURTH].map((name, i) => {
    const p = join(profile.home, `part-${i}`);
    writeFileSync(p, admin.replaceAll(CONTEXT, name), { mode: 0o600 });
    return p;
  });
  const merged = view([], { KUBECONFIG: parts.join(":") }).replace(/current-context: .*/, `current-context: ${CONTEXT}`);
  writeFileSync(kubeconfig, `${COMMENT}\n${merged}`, { mode: 0o600 });
  // Defines FOURTH too, with main's entries: kubectl lists main's.
  writeFileSync(
    extra,
    `apiVersion: v1\nkind: Config\ncontexts:\n- name: ${FOURTH}\n  context:\n    cluster: ${FOURTH}\n    user: ${FOURTH}\n`,
    { mode: 0o600 },
  );
}
threeContexts();

const menuSel = '[data-testid="context-menu"]';
const nameSel = (id) => `${treeNode(id)} > .row button.name`;

/** The open menu: its title and items, each with whether it is offered. */
const openMenu = (app) =>
  app.js(
    `const m = document.querySelector(arguments[0]);
     if (!m) return null;
     return { title: m.querySelector('.title')?.textContent.trim() ?? "",
              items: Array.from(m.querySelectorAll('[role^="menuitem"]'), (b) => ({ label: b.textContent.trim(), off: b.disabled })) };`,
    menuSel,
  );

/** Right-click cluster `id`'s name, as a user would. */
async function rightClick(app, id) {
  for (let attempt = 1; ; attempt++) {
    const el = await app.find({ css: nameSel(id) });
    await app.js("arguments[0].scrollIntoView({ block: 'center' })", el);
    await app.driver.actions().contextClick(el).perform();
    try {
      await app.find(byTestId("context-menu"), { timeout: 4000 });
      return openMenu(app);
    } catch (e) {
      if (attempt >= 3) throw e;
    }
  }
}

async function closeMenu(app) {
  await app.driver.actions().sendKeys(Key.ESCAPE).perform();
  await app.waitFor(async () => (await openMenu(app)) === null, { message: "the menu to close" });
}

/** Pick menu item `label` with a click. */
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

const text = (app, selector) => app.js(`return document.querySelector(arguments[0])?.innerText ?? ""`, selector);

/** Call a command from the window, as the UI does: `{ ok }` or `{ err }`. */
function ipc(app, cmd, args) {
  return app.driver.executeAsyncScript(
    `const done = arguments[arguments.length - 1];
     window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1])
       .then((ok) => done({ ok: ok ?? null }), (e) => done({ err: String(e) }));`,
    cmd,
    args,
  );
}

describe("cluster menu", { timeout: 12 * 60_000 }, () => {
  after(() => profile.remove());
  const s = appSession("cluster-menu", { kubeconfig: `${kubeconfig}:${extra}`, profile });

  it("a right-click opens the cluster's menu with every item", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    await waitLive(app);
    await app.waitFor(async () => (await nodeState(app, THIRD)) === "idle", { message: "the third context in the tree" });
    const menu = await rightClick(app, SECOND);
    assert.equal(menu.title, SECOND);
    assert.deepEqual(
      menu.items.map((i) => i.label),
      [
        "Connect",
        "Open in new window",
        "Add to hotbar",
        "Rename…",
        "Appearance ›",
        "Cluster settings…",
        "Copy context name",
        "Hide in nauvi…",
        "Remove from kubeconfig…",
      ],
    );
    assert.ok(menu.items.every((i) => !i.off), JSON.stringify(menu.items));
    await shots(app, "menu");
    await closeMenu(app);

    // The one shown: no Connect, and Hide and Remove greyed with the reason.
    const shown = await rightClick(app, CONTEXT);
    const off = shown.items.filter((i) => i.off).map((i) => i.label);
    assert.deepEqual(off, ["Hide in nauvi…", "Remove from kubeconfig…"]);
    assert.ok((await text(app, menuSel)).includes("switch to another cluster first"));
    await shots(app, "menu-shown");
    await closeMenu(app);
  });

  it("Shift+F10 opens it for the focused cluster; Connect and Disconnect work", T, async () => {
    const { app } = s;
    await app.js(`document.querySelector(arguments[0]).focus()`, nameSel(SECOND));
    await app.driver.actions().keyDown(Key.SHIFT).sendKeys(Key.F10).keyUp(Key.SHIFT).perform();
    await app.find(byTestId("context-menu"));
    assert.equal((await openMenu(app)).title, SECOND);
    // Enter on the first item, Connect.
    await app.driver.actions().sendKeys(Key.ENTER).perform();
    await waitNodeState(app, SECOND, "connected");
    const menu = await rightClick(app, SECOND);
    assert.equal(menu.items[0].label, "Disconnect");
    await pick(app, "Disconnect");
    await waitNodeState(app, SECOND, "idle");
  });

  it("Rename shows at once; Appearance sets the colour; Copy copies the name", T, async () => {
    const { app } = s;
    await rightClick(app, SECOND);
    await pick(app, "Rename…");
    const input = await app.find({ css: '[data-testid="rename-dialog"] input' });
    await input.sendKeys("qa staging", Key.ENTER);
    await app.waitFor(async () => (await text(app, nameSel(SECOND))).includes("qa staging"), {
      message: "the new name in the tree",
    });
    const header = await app.js(
      `return Array.from(document.querySelectorAll('select[aria-label="Cluster context"] option'), (o) => o.textContent.trim())`,
    );
    assert.ok(header.includes("qa staging"), JSON.stringify(header));
    await app.waitFor(async () => profile.settings()?.contexts?.[SECOND]?.display_name === "qa staging", {
      message: "display_name saved",
    });

    await rightClick(app, SECOND);
    await pick(app, "Appearance ›");
    await app.waitFor(async () => (await openMenu(app))?.title === "Appearance: qa staging", {
      message: "the Appearance menu",
    });
    await shots(app, "appearance");
    await pick(app, "Green");
    await app.waitFor(
      async () =>
        (await app.js(
          `return getComputedStyle(document.querySelector(arguments[0] + " .dot")).backgroundColor`,
          treeNode(SECOND),
        )) === "rgb(34, 197, 94)",
      { message: "the green dot" },
    );

    await hookClipboard(app);
    await rightClick(app, SECOND);
    await pick(app, "Copy context name");
    await waitForClipboard(app, SECOND);
    await shots(app, "renamed");
  });

  it("Remove from kubeconfig names the file and removes only that context", T, async () => {
    const { app } = s;
    const before = readFileSync(kubeconfig, "utf8");
    assert.ok(before.includes(THIRD));
    await rightClick(app, THIRD);
    await pick(app, "Remove from kubeconfig…");
    await app.waitFor(async () => (await text(app, '[data-testid="remove-context-file"]')) === kubeconfig, {
      message: "the dialog names the file",
    });
    const dialog = await text(app, '[data-testid="remove-context-dialog"]');
    assert.ok(dialog.includes(`the context ${THIRD}`), dialog);
    assert.ok(dialog.includes(`its cluster ${THIRD}`), dialog);
    assert.ok(dialog.includes(`its user ${THIRD}`), dialog);
    await shots(app, "remove-dialog");
    await app.js(`document.querySelector('[data-testid="remove-context-confirm"]').click()`);
    await app.waitFor(async () => (await nodeState(app, THIRD)) === "", { message: "the context left the tree" });

    const after = readFileSync(kubeconfig, "utf8");
    assert.ok(!after.includes(THIRD), "the context, its cluster and user are gone");
    assert.ok(after.startsWith(`${COMMENT}\n`), "the comment stays");
    assert.ok(after.includes(`name: ${SECOND}`) && after.includes(`current-context: ${CONTEXT}`));
    assert.ok(after.includes(`name: ${FOURTH}`));
    assert.equal(statSync(kubeconfig).mode & 0o777, 0o600, "the permissions stay");
    // The other lines are as they were.
    const kept = before.split("\n").filter((l) => !l.includes(THIRD));
    assert.ok(after.split("\n").every((l) => kept.includes(l)), "no other line changed");
    await shots(app, "removed");
  });

  it("a context another default file also defines: its entries stay, the dialog says so", T, async () => {
    const { app } = s;
    const extraBefore = readFileSync(extra, "utf8");
    await rightClick(app, FOURTH);
    await pick(app, "Remove from kubeconfig…");
    await app.waitFor(async () => (await text(app, '[data-testid="remove-context-shadowed"]')).includes(extra), {
      message: "the dialog names the other file",
    });
    const dialog = await text(app, '[data-testid="remove-context-dialog"]');
    assert.ok(!dialog.includes("its cluster") && !dialog.includes("its user"), dialog);
    assert.ok(dialog.includes("Only this file's definition goes."), dialog);
    assert.ok(!dialog.includes("no longer see it"), dialog);
    await shots(app, "remove-shadowed");
    await app.js(`document.querySelector('[data-testid="remove-context-confirm"]').click()`);
    await app.waitFor(async () => (await text(app, '[data-testid="remove-context-dialog"]')) === "", {
      message: "the dialog closed",
    });
    const after = readFileSync(kubeconfig, "utf8");
    // Only the context entry went: its cluster and user stay for extra's.
    assert.equal((after.match(new RegExp(`name: ${FOURTH}`, "g")) ?? []).length, 2, after);
    assert.equal(readFileSync(extra, "utf8"), extraBefore, "extra is not changed");
    // extra's FOURTH is the one listed now.
    await app.waitFor(async () => (await nodeState(app, FOURTH)) === "idle", { message: "extra's context in the tree" });
    await shots(app, "removed-shadowed");
  });

  it("the backend refuses removing the cluster the window shows", T, async () => {
    const { app } = s;
    const r = await ipc(app, "cmd_plan_context_removal", { name: CONTEXT });
    assert.ok(r.err?.includes("shown in this window"), JSON.stringify(r));
    const r2 = await ipc(app, "cmd_remove_context_from_kubeconfig", { name: CONTEXT, fingerprint: "x" });
    assert.ok(r2.err?.includes("shown in this window"), JSON.stringify(r2));
    assert.ok(readFileSync(kubeconfig, "utf8").includes(`name: ${CONTEXT}`));
  });
});
