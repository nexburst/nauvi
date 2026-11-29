import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { FakeCluster } from "../fixtures/cluster";
import { openApp, openKind, row } from "./helpers";

// The detail panel's header (#615): one row of actions with More, the same
// Overview / YAML tabs for every kind, a 15 px title, and the usage source
// in one line. At 1280x800, the audit's window (#609).

test.use({ viewport: { width: 1280, height: 800 } });

const panel = (page: Page) => page.getByTestId("detail-panel");
const bar = (page: Page) => panel(page).getByRole("toolbar", { name: "Actions" });
const menu = (page: Page) => page.getByTestId("context-menu");
const setTheme = (page: Page, theme: "light" | "dark") =>
  page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);

// Init functions run in the page as source text: no captured variables.
const withClis = (cluster: FakeCluster) => {
  cluster.askAi = { found: ["claude"], nauvi: true, customError: "" };
};

/** Every button of the bar on one row, inside the panel, and no two with the same icon. */
async function oneRow(page: Page) {
  const boxes = await bar(page)
    .getByRole("button")
    .evaluateAll((bs) =>
      bs.map((b) => {
        const r = b.getBoundingClientRect();
        return { y: Math.round(r.top), right: r.right, icon: b.querySelector("svg")?.innerHTML ?? "" };
      }),
    );
  const right = await panel(page).evaluate((e) => e.getBoundingClientRect().right);
  expect(new Set(boxes.map((b) => b.y)).size, "every button shares one y").toBe(1);
  for (const b of boxes) expect(b.right).toBeLessThanOrEqual(right);
  expect(new Set(boxes.map((b) => b.icon)).size, "no two buttons share an icon").toBe(boxes.length);
}

for (const [kind, name, buttons] of [
  ["Pods", "crashed", ["Logs", "Shell", "Edit YAML", "Ask AI", "More"]],
  ["Deployments", "web", ["Logs", "Edit YAML", "Scale…", "Ask AI", "More"]],
  ["Nodes", "node-1", ["Shell", "Edit YAML", "Cordon", "Ask AI", "More"]],
] as const) {
  test(`a ${kind.slice(0, -1)}'s actions fit one row, Ask AI labelled, nothing destructive on the bar`, async ({
    page,
  }) => {
    await openApp(page, withClis);
    await openKind(page, kind);
    await row(page, name).click();
    await expect(bar(page).getByRole("button")).toHaveText([...buttons]);
    await oneRow(page);
    // Delete is only in More, by its name, after a rule.
    await expect(bar(page).getByRole("button", { name: /delete/i })).toHaveCount(0);
    await bar(page).getByRole("button", { name: "More" }).click();
    const items = menu(page).getByRole("menuitem");
    await expect(items.last()).toHaveText(kind === "Pods" ? "Force delete…" : "Delete");
    await expect(menu(page).getByRole("menuitem", { name: "Add to Ask AI" })).toBeVisible();
    await expect(menu(page).getByRole("menuitem", { name: "Copy link" })).toBeVisible();
    await expect(menu(page).getByRole("menuitem", { name: "Ask AI about this…" })).toHaveCount(0);
  });
}

test("the bar keeps one row at the narrowest panel: what does not fit moves into More", async ({ page }) => {
  await openApp(page, withClis);
  await page.evaluate(() => document.documentElement.style.setProperty("--detail-width", "320px"));
  await openKind(page, "Pods");
  await row(page, "web-1").click();
  await oneRow(page);
  await expect(bar(page).getByRole("button", { name: "Ask AI about this…" })).toBeVisible();
  await expect(bar(page).getByRole("button", { name: "More" })).toBeVisible();
  const onBar = await bar(page).getByRole("button").allTextContents();
  expect(onBar.length).toBeLessThan(5);
  await bar(page).getByRole("button", { name: "More" }).click();
  // The buttons that left the bar are in More.
  const inMore = await menu(page).getByRole("menuitem").allTextContents();
  for (const name of ["Logs", "Shell", "Edit YAML"]) {
    expect(onBar.map((t) => t.trim()).includes(name) || inMore.includes(name), name).toBe(true);
  }
});

test("every kind has the Overview / YAML tabs and a 15 px title after its kind", async ({ page }) => {
  await openApp(page);
  for (const [kind, name] of [
    ["Pods", "web-1"],
    ["Deployments", "web"],
    ["Nodes", "node-1"],
    ["Config Maps", "settings"],
  ] as const) {
    await openKind(page, kind);
    await row(page, name).click();
    await expect(panel(page).getByRole("tablist", { name: "Details" }).getByRole("tab")).toHaveText([
      "Overview",
      "YAML",
    ]);
    await expect(panel(page).getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    const title = panel(page).locator(".title");
    await expect(title).toHaveCSS("font-size", "15px");
    await expect(title).toHaveCSS("font-weight", "600");
    const kindLabel = panel(page).locator(".kind");
    await expect(kindLabel).toHaveCSS("font-size", "12px");
    await expect(panel(page).getByRole("heading", { level: 2 })).toContainText(name);
  }
});

test("the usage source is one uncut line; Details has why and how far back", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Pods");
  await row(page, "web-1").click();
  const source = panel(page).getByTestId("usage-source");
  await expect(source).toContainText(/^From metrics-server since \d\d:\d\d \(no Prometheus found\)\./);
  const line = source.locator(".line");
  // One line, not cut.
  const m = await line.evaluate((e) => ({ h: e.getBoundingClientRect().height, cut: e.scrollWidth > e.clientWidth }));
  expect(m.h).toBeLessThan(20);
  expect(m.cut).toBe(false);
  await expect(panel(page).getByTestId("usage-details")).toHaveCount(0);
  await source.getByRole("button", { name: "Details" }).click();
  await expect(source.getByRole("button", { name: "Details" })).toHaveAttribute("aria-expanded", "true");
  const details = panel(page).getByTestId("usage-details");
  await expect(details).toContainText("No Prometheus Service found (looked for");
  await expect(details).toContainText("keeps 30 minutes");
});

test("screenshots: a crashing pod and a Deployment, light and dark", async ({ page }) => {
  await openApp(page, withClis);
  for (const theme of ["dark", "light"] as const) {
    await setTheme(page, theme);
    await openKind(page, "Pods");
    await row(page, "crashed").click();
    await expect(bar(page).getByRole("button", { name: "More" })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`pod-${theme}.png`) });
    await bar(page).getByRole("button", { name: "More" }).click();
    await page.screenshot({ path: test.info().outputPath(`pod-more-${theme}.png`) });
    await page.keyboard.press("Escape");
    await openKind(page, "Deployments");
    await row(page, "web").click();
    await expect(bar(page).getByRole("button", { name: "More" })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`deployment-${theme}.png`) });
  }
});
