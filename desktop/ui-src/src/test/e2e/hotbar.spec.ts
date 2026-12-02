import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { FakeCluster } from "../fixtures/cluster";
import { openApp, openKind } from "./helpers";

// The cluster hotbar (#683): pin from the cluster menu, switch by click or
// Ctrl+Alt+digit, reorder by drag or Alt+↑/↓, relabel, unpin; kept in the
// settings across a restart.

const node = (page: Page, id: string) => page.locator(`[data-testid="cluster-node"][data-cluster="${id}"]`);
const bar = (page: Page) => page.getByTestId("hotbar");
const items = (page: Page) => bar(page).getByTestId("hotbar-item");
const labels = (page: Page) => items(page).locator(".label");
const hot = (page: Page, id: string) => bar(page).locator(`[data-cluster="${id}"]`);
const menu = (page: Page) => page.getByTestId("context-menu");
const menuItem = (page: Page, name: string) => menu(page).getByRole("menuitem", { name, exact: true });
const order = (page: Page) => items(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-cluster")));

function threeClusters(cluster: FakeCluster) {
  cluster.contexts.push({ name: "staging-eu-west", current: false, namespace: null });
}

async function pin(page: Page, id: string) {
  await node(page, id).locator("button.name").click({ button: "right" });
  await menuItem(page, "Add to hotbar").click();
  await expect(hot(page, id)).toBeVisible();
}

test("pin from the cluster menu, switch by click and shortcut, unpin; hidden when empty", async ({ page }) => {
  const fake = await openApp(page, threeClusters);
  await expect(bar(page)).toHaveCount(0);

  await pin(page, "kind-dev");
  await pin(page, "prod");
  await pin(page, "staging-eu-west");
  expect(await order(page)).toEqual(["kind-dev", "prod", "staging-eu-west"]);
  expect((await fake.lastCall("cmdUpdateSettings")).patch).toEqual({
    hotbar: [
      { context: "kind-dev", label: "" },
      { context: "prod", label: "" },
      { context: "staging-eu-west", label: "" },
    ],
  });
  // Short labels made from the names, the one shown marked, a state dot each.
  await expect(labels(page)).toHaveText(["KD", "PR", "SEW"]);
  await expect(hot(page, "kind-dev")).toHaveAttribute("aria-current", "true");
  await expect(hot(page, "prod")).toHaveAttribute("data-state", "idle");

  // The menu now offers to take it off again.
  await node(page, "prod").locator("button.name").click({ button: "right" });
  await expect(menuItem(page, "Remove from hotbar")).toBeVisible();
  await page.keyboard.press("Escape");

  // Click switches.
  await hot(page, "prod").click();
  await expect(node(page, "prod")).toHaveAttribute("data-state", "visible");
  await expect(hot(page, "prod")).toHaveAttribute("aria-current", "true");
  await expect(hot(page, "kind-dev")).toHaveAttribute("data-state", "connected");

  // Ctrl+Alt+1 picks the first.
  await page.locator("body").click({ position: { x: 600, y: 400 } });
  await page.keyboard.press("Control+Alt+1");
  await expect(node(page, "kind-dev")).toHaveAttribute("data-state", "visible");
  // A position with nothing is nothing.
  await page.keyboard.press("Control+Alt+7");
  await expect(node(page, "kind-dev")).toHaveAttribute("data-state", "visible");

  // Right-click on an item: Remove from hotbar.
  await hot(page, "staging-eu-west").click({ button: "right" });
  await menuItem(page, "Remove from hotbar").click();
  await expect(hot(page, "staging-eu-west")).toHaveCount(0);
  for (const id of ["kind-dev", "prod"]) {
    await hot(page, id).click({ button: "right" });
    await menuItem(page, "Remove from hotbar").click();
  }
  await expect(bar(page)).toHaveCount(0);
  expect(fake.errors).toEqual([]);
});

test("reorder by drag and by keyboard, edit a label; it all survives a restart", async ({ page }) => {
  // Pinned through the menu: the fake keeps the settings across the reload.
  const fake = await openApp(page, threeClusters);
  for (const id of ["kind-dev", "prod", "staging-eu-west"]) await pin(page, id);
  expect(await order(page)).toEqual(["kind-dev", "prod", "staging-eu-west"]);

  // Drag the third above the first.
  const from = (await hot(page, "staging-eu-west").boundingBox())!;
  const to = (await hot(page, "kind-dev").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + 10, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => order(page)).toEqual(["staging-eu-west", "kind-dev", "prod"]);
  // The drag did not switch.
  await expect(node(page, "kind-dev")).toHaveAttribute("data-state", "visible");

  // Keyboard, with a table open (whose rows the arrows move otherwise):
  // ↓ moves the focus, Alt+↓ moves the cluster and keeps the focus.
  await openKind(page, "Pods");
  await hot(page, "staging-eu-west").focus();
  await page.keyboard.press("ArrowDown");
  await expect(hot(page, "kind-dev")).toBeFocused();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => order(page)).toEqual(["staging-eu-west", "prod", "kind-dev"]);
  await expect(hot(page, "kind-dev")).toBeFocused();
  await expect(bar(page).locator("[aria-live]")).toHaveText("kind-dev: position 3 of 3");
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(() => order(page)).toEqual(["staging-eu-west", "kind-dev", "prod"]);

  // Shift+F10 opens the item's menu: Edit label….
  await page.keyboard.press("Shift+F10");
  await menuItem(page, "Edit label…").click();
  const dialog = page.getByTestId("hotbar-label-dialog");
  await dialog.getByLabel("Hotbar label").fill("DEV!!");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(hot(page, "kind-dev").locator(".label")).toHaveText("DEV!");

  // Restart: the same bar.
  await page.reload();
  await expect.poll(() => order(page)).toEqual(["staging-eu-west", "kind-dev", "prod"]);
  await expect(hot(page, "kind-dev").locator(".label")).toHaveText("DEV!");
  expect(fake.errors).toEqual([]);
});

test("a pinned context that is gone or hidden is not on the bar, and the shortcut counts what is shown", async ({
  page,
}) => {
  await openApp(page, (cluster) => {
    cluster.contexts.push({ name: "staging-eu-west", current: false, namespace: null });
    cluster.settings.hotbar = [
      { context: "gone", label: "" },
      { context: "staging-eu-west", label: "" },
      { context: "prod", label: "PRD" },
    ];
    cluster.settings.hidden_contexts = ["staging-eu-west"];
  });
  expect(await order(page)).toEqual(["prod"]);
  await expect(labels(page)).toHaveText(["PRD"]);
  await page.locator("body").click({ position: { x: 600, y: 400 } });
  await page.keyboard.press("Control+Alt+1");
  await expect(node(page, "prod")).toHaveAttribute("data-state", "visible");
});

test("one item in the Tab order; made labels that collide get a number", async ({ page }) => {
  await openApp(page, (cluster) => {
    cluster.contexts.push({ name: "kind-dev-two", current: false, namespace: null });
    cluster.contexts.push({ name: "kd", current: false, namespace: null });
    cluster.settings.hotbar = [
      { context: "prod", label: "" },
      { context: "kind-dev", label: "" },
      { context: "kind-dev-two", label: "" },
      { context: "kd", label: "" },
    ];
  });
  // kind-dev-two's initials are KDT; kd's own two letters collide with kind-dev's KD.
  await expect(labels(page)).toHaveText(["PR", "KD", "KDT", "KD2"]);
  // The cluster shown is the Tab stop; the arrows move it.
  expect(await items(page).evaluateAll((els) => els.map((e) => e.getAttribute("tabindex")))).toEqual(["-1", "0", "-1", "-1"]);
  await hot(page, "kind-dev").focus();
  await page.keyboard.press("End");
  await expect(hot(page, "kd")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(hot(page, "prod")).toBeFocused();
  expect(await items(page).evaluateAll((els) => els.map((e) => e.getAttribute("tabindex")))).toEqual(["0", "-1", "-1", "-1"]);
});

test("the shortcut help lists Ctrl+Alt+1…9", async ({ page }) => {
  await openApp(page);
  await page.locator("body").click({ position: { x: 600, y: 400 } });
  await page.keyboard.press("?");
  await expect(page.getByText("Switch to a cluster on the hotbar")).toBeVisible();
  await expect(page.getByText("Ctrl+Alt+1…9")).toBeVisible();
});
