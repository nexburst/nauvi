// A group header's menu in the cluster tree (#682), in the real app
// against kind:
// - a real right-click (WebDriver contextClick) on an added file's group
//   opens its menu with every item; the default kubeconfig's has no Remove
// - Rename… names the added file's group (and Shift+F10 the default
//   kubeconfig's): the tree shows the names, the tooltip keeps the path,
//   the catalog names the source, and the names survive a restart
// - Collapse all collapses the group's expanded clusters
// - Remove this kubeconfig file from nauvi stops reading an added file and
//   leaves the file as it was; added again, it has its file name, not
//   the name it had
// - Hide all contexts in this group hides its clusters after asking
// Light and dark theme at 1280x800. The added files hold the admin context
// under other names, in the app's own HOME.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { Key } from "selenium-webdriver";
import { byTestId, CONTEXT } from "../lib/app.mjs";
import { createProfile } from "../lib/profile.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { setTheme } from "../lib/theme.mjs";
import { expandCluster, nodeState, treeNode } from "../lib/tree.mjs";
import { resizeWindow } from "../lib/window.mjs";

const T = { timeout: 180_000 };
const TEAM_A = `${CONTEXT}-team-a`;
const TEAM_B = `${CONTEXT}-team-b`;
const OLD = `${CONTEXT}-old`;

const profile = createProfile();
const team = join(profile.home, "team.conf");
const old = join(profile.home, "old.conf");

/** An added file holding the admin context as `names`. */
function addedFile(path, names) {
  const admin = execFileSync("kubectl", ["config", "view", "--flatten", "--minify", "--context", CONTEXT], {
    encoding: "utf8",
  });
  const parts = names.map((name, i) => {
    const p = `${path}.part-${i}`;
    writeFileSync(p, admin.replaceAll(CONTEXT, name), { mode: 0o600 });
    return p;
  });
  const merged = execFileSync("kubectl", ["config", "view", "--flatten"], {
    encoding: "utf8",
    env: { ...process.env, KUBECONFIG: parts.join(":") },
  });
  writeFileSync(path, merged, { mode: 0o600 });
}
addedFile(team, [TEAM_A, TEAM_B]);
addedFile(old, [OLD]);
const oldBefore = readFileSync(old, "utf8");
profile.writeSettings({ kubeconfig_sources: [team, old] });

const menuSel = '[data-testid="context-menu"]';
const groupSel = (source) => `[data-testid="cluster-group"][data-source=${JSON.stringify(source)}] > .group-title`;

const openMenu = (app) =>
  app.js(
    `const m = document.querySelector(arguments[0]);
     if (!m) return null;
     return { title: m.querySelector('.title')?.textContent.trim() ?? "",
              items: Array.from(m.querySelectorAll('[role^="menuitem"]'), (b) => ({ label: b.textContent.trim(), off: b.disabled })) };`,
    menuSel,
  );

/** The group header of `source`: its text and tooltip ("" text: not there). */
const group = (app, source) =>
  app.js(
    `const g = document.querySelector(arguments[0]);
     return { text: g?.textContent.trim() ?? "", title: g?.getAttribute("title") ?? "" };`,
    groupSel(source),
  );

/** Right-click the group header of `source`, as a user would. */
async function rightClick(app, source) {
  for (let attempt = 1; ; attempt++) {
    const el = await app.find({ css: groupSel(source) });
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

/** Type `name` into the open Rename dialog and press Enter. */
async function renameTo(app, name) {
  const input = await app.find({ css: '[data-testid="rename-group-dialog"] input' });
  await app.waitFor(() => app.js("return document.activeElement === arguments[0]", input), { message: "the name focused" });
  // Lowercase, typed into an empty field: WebKitWebDriver can drop Shift.
  await input.sendKeys(name, Key.ENTER);
  await app.waitFor(async () => !(await app.js(`return !!document.querySelector('[data-testid="rename-group-dialog"]')`)), {
    message: "the Rename dialog to close",
  });
}

const clickTestId = (app, id, label) =>
  app.js(
    `const b = Array.from(document.querySelectorAll('[data-testid="' + arguments[0] + '"] button')).find((b) => b.textContent.trim() === arguments[1]);
     if (!b) return false; b.click(); return true;`,
    id,
    label,
  );

describe("group menu", { timeout: 12 * 60_000 }, () => {
  after(() => profile.remove());
  const s = appSession("group-menu", { profile });

  it("a right-click opens the group's menu with every item", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    await waitLive(app);
    await app.waitFor(async () => (await group(app, team)).text === "team.conf", { message: "the team.conf group" });
    const menu = await rightClick(app, team);
    assert.equal(menu.title, "team.conf");
    assert.deepEqual(
      menu.items.map((i) => i.label),
      ["Rename…", "Collapse all", "Hide all contexts in this group…", "Remove this kubeconfig file from nauvi…"],
    );
    await shots(app, "group-menu-open");
    // On <body>, so the sidebar's scrollbar is not drawn over it, and
    // inside the window.
    const place = await app.js(
      `const m = document.querySelector(arguments[0]);
       const r = m.getBoundingClientRect();
       return { inNav: !!m.closest("nav"), bottom: r.bottom, right: r.right, h: innerHeight, w: innerWidth };`,
      menuSel,
    );
    assert.equal(place.inNav, false, "the menu is not inside the sidebar");
    assert.ok(place.bottom <= place.h && place.right <= place.w, `the menu fits the window: ${JSON.stringify(place)}`);
    await closeMenu(app);

    const def = await rightClick(app, "");
    assert.deepEqual(
      def.items.map((i) => i.label),
      ["Rename…", "Collapse all", "Hide all contexts in this group…"],
      "the default kubeconfig is not removable",
    );
    await closeMenu(app);
  });

  it("Rename names the groups in the tree and the catalog; the path stays in the tooltip", T, async () => {
    const { app } = s;
    await rightClick(app, team);
    await pick(app, "Rename…");
    await renameTo(app, "team clusters");
    // The default kubeconfig's, from the keyboard.
    const el = await app.find({ css: groupSel("") });
    await app.js("arguments[0].focus()", el);
    await app.driver.actions().keyDown(Key.SHIFT).sendKeys(Key.F10).keyUp(Key.SHIFT).perform();
    await app.find(byTestId("context-menu"));
    await app.driver.actions().sendKeys(Key.ENTER).perform();
    await renameTo(app, "local kind");

    await app.waitFor(async () => (await group(app, team)).text === "team clusters", { message: "team renamed" });
    assert.equal((await group(app, "")).text, "local kind");
    assert.ok((await group(app, team)).title.includes(team), "the tooltip keeps the path");
    await shots(app, "group-renamed");

    await app.js(`document.querySelector('button[aria-label="Cluster catalog"]')?.click()`);
    await app.waitFor(
      () =>
        app.js(
          `return document.querySelector('[data-testid="catalog-row"][data-context=${JSON.stringify(TEAM_A)}] [data-testid="catalog-source-name"]')?.textContent.trim() ?? ""`,
        ).then((t) => t === "team clusters · Added file"),
      { message: "the catalog names the source" },
    );
    // The sources list names it before its path.
    const listed = await app.js(
      `const li = Array.from(document.querySelectorAll('[data-testid="catalog-source"]')).find((l) => l.textContent.includes(arguments[0]));
       return { name: li?.querySelector('[data-testid="catalog-source-name"]')?.textContent.trim() ?? "",
                remove: li?.querySelector("button")?.getAttribute("aria-label") ?? "" };`,
      team,
    );
    assert.deepEqual(listed, { name: "team clusters", remove: "Remove source team clusters" });
    await shots(app, "group-renamed-catalog");
  });

  it("the names survive a restart", T, async () => {
    const { app } = s;
    await app.waitFor(() => profile.settings()?.source_names?.[team] === "team clusters", { message: "saved" });
    await app.restart();
    await waitLive(app);
    await app.waitFor(async () => (await group(app, team)).text === "team clusters", {
      timeout: 30_000,
      message: "the name after the restart",
    });
    assert.equal((await group(app, "")).text, "local kind");
    assert.deepEqual(profile.settings().source_names, { "": "local kind", [team]: "team clusters" });
  });

  it("Collapse all collapses the group's expanded clusters", T, async () => {
    const { app } = s;
    await expandCluster(app, TEAM_A);
    await app.waitFor(async () => (await nodeState(app, TEAM_A)) === "connected", { timeout: 60_000, message: "team-a connected" });
    const expanded = (id) => app.js(`return !!document.querySelector(arguments[0] + ' > .body')`, treeNode(id));
    assert.ok(await expanded(TEAM_A));
    await rightClick(app, team);
    await pick(app, "Collapse all");
    await app.waitFor(async () => !(await expanded(TEAM_A)), { message: "team-a collapsed" });
  });

  it("Remove this kubeconfig file from nauvi stops reading it; the file stays", T, async () => {
    const { app } = s;
    await rightClick(app, old);
    await pick(app, "Rename…");
    await renameTo(app, "old one");
    await app.waitFor(async () => (await group(app, old)).text === "old one", { message: "old renamed" });
    await rightClick(app, old);
    await pick(app, "Remove this kubeconfig file from nauvi…");
    await app.find(byTestId("remove-source-dialog"));
    await shots(app, "group-remove-dialog");
    assert.ok(await clickTestId(app, "remove-source-dialog", "Remove"));
    await app.waitFor(async () => (await group(app, old)).text === "", { message: "the old.conf group to go" });
    assert.equal(readFileSync(old, "utf8"), oldBefore, "the file is not changed");
    await app.waitFor(() => !(profile.settings()?.kubeconfig_sources ?? []).includes(old), { message: "not a source" });

    // Added again (without a restart), it has its file name again.
    await app.js(`document.querySelector('button[aria-label="Cluster catalog"]')?.click()`);
    await app.waitFor(
      () =>
        app.js(
          `const b = Array.from(document.querySelectorAll("button")).find((b) => b.textContent.trim() === "Add kubeconfig…");
           if (!b) return false; b.click(); return true;`,
        ),
      { message: "Add kubeconfig…" },
    );
    await app.waitFor(
      () =>
        app.js(
          `const i = document.querySelector('input[aria-label="Kubeconfig file or folder"]');
           if (!i) return false;
           i.value = arguments[0];
           i.dispatchEvent(new Event("input", { bubbles: true }));
           return true;`,
          old,
        ),
      { message: "the path typed" },
    );
    await app.waitFor(
      () =>
        app.js(
          `const b = Array.from(document.querySelectorAll("button")).find((b) => b.textContent.trim() === "Add");
           if (!b || b.disabled) return false; b.click(); return true;`,
        ),
      { message: "Add clicked" },
    );
    await app.waitFor(async () => (await group(app, old)).text === "old.conf", {
      timeout: 30_000,
      message: "old.conf added again, with its file name",
    });
    assert.equal(profile.settings()?.source_names?.[old], undefined, "its old name is gone");
    await shots(app, "group-added-again");
  });

  it("Hide all contexts in this group hides its clusters", T, async () => {
    const { app } = s;
    await rightClick(app, team);
    await pick(app, "Hide all contexts in this group…");
    await app.find(byTestId("hide-group-dialog"));
    await shots(app, "group-hide-dialog");
    assert.ok(await clickTestId(app, "hide-group-dialog", "Hide"));
    await app.waitFor(async () => (await group(app, team)).text === "", { message: "the team group to go" });
    await app.waitFor(
      () => {
        const hidden = profile.settings()?.hidden_contexts ?? [];
        return hidden.includes(TEAM_A) && hidden.includes(TEAM_B);
      },
      { message: "both hidden in settings" },
    );
  });
});
