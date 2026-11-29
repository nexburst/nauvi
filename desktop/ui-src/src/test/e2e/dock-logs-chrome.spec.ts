import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { openApp, openKind, row } from "./helpers";

// #616: error and warn lines of JSON and logfmt logs are marked, and can be
// the only ones shown; the dock's tabs have a type icon and its window
// controls have names and a 24 px hit area.

const dock = (page: Page) => page.getByTestId("dock");
const panel = (page: Page) => page.getByTestId("detail-panel");
const lines = (page: Page) => dock(page).getByTestId("log-line");

async function openWebLogs(page: Page) {
  const fake = await openApp(page);
  await openKind(page, "Pods");
  await row(page, "web-1").click();
  await panel(page).getByRole("button", { name: "Logs", exact: true }).click();
  await expect.poll(() => fake.calls("cmdStreamPodLogs")).toHaveLength(1);
  return fake;
}

const MIXED = [
  '{"level":"info","msg":"listening on :8080"}',
  '{"level":"error","msg":"payment failed","order":42}',
  "level=warn msg=\"slow upstream\" ms=1200",
  "level=info msg=ok",
  "plain line without a level",
  'time=2026-11-28T10:00:00Z level=fatal msg="db gone"',
];

for (const theme of ["dark", "light"] as const) {
  test(`error lines get a red bar and red text, warn lines an amber bar; others unchanged (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    const fake = await openWebLogs(page);
    await fake.emitLogLines(MIXED);
    await expect(lines(page)).toHaveCount(MIXED.length);
    const levels = await lines(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-level")));
    expect(levels).toEqual([null, "error", "warn", null, null, "error"]);

    const style = (i: number) =>
      lines(page)
        .nth(i)
        .evaluate((e) => {
          const s = getComputedStyle(e);
          return { shadow: s.boxShadow, color: s.color };
        });
    const info = await style(0);
    const error = await style(1);
    const warn = await style(2);
    const plain = await style(4);
    // The log stays dark in both themes: the same colours either way.
    expect(error.shadow).toContain("rgb(240, 100, 108)");
    expect(error.color).toBe("rgb(255, 171, 175)");
    expect(warn.shadow).toContain("rgb(239, 181, 80)");
    expect(warn.color).toBe(info.color);
    expect(info.shadow).toBe("none");
    expect(plain).toEqual(info);
    await page.screenshot({ path: test.info().outputPath(`levels-${theme}.png`) });
    expect(fake.errors).toEqual([]);
  });
}

test("Level ≥ warn in Options shows only the warn, error and fatal lines", async ({ page }) => {
  const fake = await openWebLogs(page);
  await fake.emitLogLines(MIXED);
  await expect(lines(page)).toHaveCount(MIXED.length);
  const options = dock(page).getByRole("button", { name: "Log options" });
  await options.click();
  await dock(page).getByTestId("log-options").getByRole("checkbox", { name: "Level ≥ warn" }).check();
  await expect(lines(page)).toHaveText([MIXED[1], MIXED[2], MIXED[5]]);
  await expect(options).toContainText("1");
  // New lines go through it too.
  await fake.emitLogLines(['{"level":"debug","msg":"tick"}', '{"severity":"ERROR","message":"boom"}']);
  await expect(lines(page)).toHaveText([MIXED[1], MIXED[2], MIXED[5], '{"severity":"ERROR","message":"boom"}']);
  await dock(page).getByTestId("log-options").getByRole("checkbox", { name: "Level ≥ warn" }).uncheck();
  await expect(lines(page)).toHaveCount(MIXED.length + 2);
  expect(fake.errors).toEqual([]);
});

test("Previous is a toggle button; while on, the chip names the run and nothing repeats the tab", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const fake = await openApp(page);
  await openKind(page, "Pods");
  await row(page, "crashed").click();
  await panel(page).getByRole("toolbar", { name: "Actions" }).getByRole("button", { name: "Logs", exact: true }).click();
  await expect.poll(() => fake.calls("cmdStreamPodLogs")).toHaveLength(1);
  const p = dock(page).locator('[data-testid="dock-pane"][data-tab="logs:demo/crashed"]');
  const previous = p.getByRole("button", { name: "Previous", exact: true });
  const toolbarHeight = async () => (await p.getByTestId("log-toolbar").boundingBox())!.height;
  await expect(previous).toHaveAttribute("aria-pressed", "false");
  // Waiting to restart: the chip says the lines are the run that crashed,
  // and the toolbar stays one row with the panel open.
  await expect(p.getByTestId("log-run")).toContainText("last run, exited with code 137");
  expect(await toolbarHeight()).toBeLessThan(44);
  await previous.click();
  await expect(previous).toHaveAttribute("aria-pressed", "true");
  await expect(p.getByTestId("log-run")).toHaveText("previous run, exited with code 137 (OOMKilled), 3m ago");
  // The chip sits in the toolbar, the only row above the lines.
  await expect(p.getByTestId("log-toolbar").getByTestId("log-run")).toBeVisible();
  await expect(p.getByTestId("dock-context")).toHaveCount(0);
  await expect(p).not.toContainText("Logs of pod");
  expect(await toolbarHeight()).toBeLessThan(44);
  await page.screenshot({ path: test.info().outputPath("previous-1280.png") });
  expect(fake.errors).toEqual([]);
});

test("tabs have a type icon; terminal tabs read Terminal · context/namespace", async ({ page }) => {
  const fake = await openWebLogs(page);
  await dock(page).getByRole("button", { name: "New local terminal" }).click();
  await expect.poll(() => fake.calls("cmdLocalShellStart")).toHaveLength(1);
  const tabs = dock(page).getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(0).locator("svg")).toHaveAttribute("data-icon", "logs");
  await expect(tabs.nth(1).locator("svg")).toHaveAttribute("data-icon", "terminal");
  await expect(tabs.nth(1)).toHaveText("Terminal · kind-dev/default");
  // The icon is decoration: the name is the tab's text.
  await expect(tabs.nth(0).locator("svg")).toHaveAttribute("aria-hidden", "true");
  for (const t of await tabs.all()) {
    const b = (await t.locator("svg").boundingBox())!;
    expect(Math.round(b.width)).toBe(14);
  }
  expect(fake.errors).toEqual([]);
});

test("the dock's window controls have names, titles and a 24 px hit area", async ({ page }) => {
  await openWebLogs(page);
  const max = dock(page).getByRole("button", { name: "Maximize dock" });
  const hide = dock(page).getByRole("button", { name: "Hide dock" });
  await expect(max).toHaveAttribute("title", "Maximize dock");
  await expect(hide).toHaveAttribute("title", /^Hide dock \((Ctrl\+`|⌃`) or /);
  for (const b of [max, hide]) {
    const box = (await b.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
  }
  await max.click();
  await expect(dock(page).getByRole("button", { name: "Restore dock" })).toHaveAttribute("title", "Restore dock");
  await dock(page).getByRole("button", { name: "Restore dock" }).click();
  await hide.click();
  await expect(dock(page).getByTestId("log-output")).toBeHidden();
  await dock(page).getByRole("button", { name: "Show dock" }).click();
  await expect(dock(page).getByTestId("log-output")).toBeVisible();
});
