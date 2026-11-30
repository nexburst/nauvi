import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { openApp, openKind, row } from "./helpers";

// #646: a shell that exits on its own (`exit`, Ctrl-D) closes its dock tab,
// as in Lens and editor terminals. A session that drops keeps its tab and
// says so; an attach keeps its tab (the main process's last words).

const dock = (page: Page) => page.getByTestId("dock");
const tabs = (page: Page) => dock(page).getByRole("tab");
const rows = (page: Page) => page.getByTestId("terminal").locator(".xterm-rows");

async function openFromMenu(page: Page, name: string, item: string) {
  await row(page, name).click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: item, exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("a pod shell that exits closes its tab; the other tab stays", async ({ page }) => {
  const fake = await openApp(page);
  await openKind(page, "Pods");
  await openFromMenu(page, "web-1", "Shell");
  await expect.poll(() => fake.calls("cmdExecStart")).toHaveLength(1);
  await openFromMenu(page, "web-2", "Shell");
  await expect.poll(() => fake.calls("cmdExecStart")).toHaveLength(2);
  await expect(tabs(page)).toHaveCount(2);

  await page.evaluate(async () => {
    await window.__fake.emitExecOutput("exec-2", "exit\r\n");
    await window.__fake.emitExecClosed("exec-2", true);
  });
  await expect(tabs(page)).toHaveCount(1);
  await expect(tabs(page).first()).toHaveAttribute("aria-selected", "true");
  // The tab's own close ends nothing else.
  await expect.poll(() => fake.calls("cmdExecClose")).toEqual([{ session: "exec-2" }]);
});

test("a pod shell whose connection drops keeps its tab and says so", async ({ page }) => {
  const fake = await openApp(page);
  await openKind(page, "Pods");
  await openFromMenu(page, "web-1", "Shell");
  await expect.poll(() => fake.calls("cmdExecStart")).toHaveLength(1);
  await page.evaluate(async () => {
    await window.__fake.emitExecOutput("exec-1", "error: connection reset\r\n");
    await window.__fake.emitExecClosed("exec-1", false);
  });
  await expect(rows(page)).toContainText("[session closed]");
  await expect(rows(page)).toContainText("connection reset");
  await expect(tabs(page)).toHaveCount(1);
});

test("an attach keeps its tab when the process exits", async ({ page }) => {
  const fake = await openApp(page);
  await openKind(page, "Pods");
  await openFromMenu(page, "web-1", "Attach");
  await expect.poll(() => fake.calls("cmdAttachStart")).toHaveLength(1);
  await page.evaluate(() => window.__fake.emitExecClosed("attach-1", true));
  await expect(rows(page)).toContainText("[session closed]");
  await expect(tabs(page)).toHaveCount(1);
});

test("a local terminal that exits closes its tab", async ({ page }) => {
  const fake = await openApp(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("local term");
  await page.keyboard.press("Enter");
  await expect.poll(() => fake.calls("cmdLocalShellStart")).toHaveLength(1);
  await expect(tabs(page)).toHaveCount(1);
  await page.evaluate(() => window.__fake.emitExecClosed("local-1", true));
  await expect(tabs(page)).toHaveCount(0);
});
