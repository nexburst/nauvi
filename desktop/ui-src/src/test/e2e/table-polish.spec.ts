// Tables after the UI/UX audit (#614): one header style in sentence case,
// numbers never cut and the row's actions in a column of their own, a
// stripe in the colour of the row's status with no tint at rest, one glyph
// per state in every table, and widths that hold while a filter shows
// nothing.
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { openApp, openKind, row, rows } from "./helpers";

const grid = (page: Page) => page.getByTestId("resource-table").getByRole("grid");
const header = (page: Page, name: string) => grid(page).getByRole("columnheader", { name, exact: true });
const filter = (page: Page) => page.getByRole("searchbox", { name: "Filter" });
const nav = (page: Page, name: string) => page.getByRole("navigation").getByRole("button", { name, exact: true });

/** How a header is drawn. */
const headStyle = (h: Locator) =>
  h.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      transform: s.textTransform,
      spacing: s.letterSpacing,
      size: s.fontSize,
      weight: s.fontWeight,
      family: s.fontFamily,
      color: s.color,
    };
  });

for (const theme of ["light", "dark"] as const) {
  test(`every table has the same sentence-case header (${theme})`, async ({ page }) => {
    await openApp(page);
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await openKind(page, "Pods");
    await expect(row(page, "web-1")).toBeVisible();
    const pods = await headStyle(header(page, "Restarts"));
    expect(pods.transform).toBe("none");
    expect(pods.spacing).toBe("normal");
    expect(pods.size).toBe("12px");
    expect(pods.weight).toBe("500");
    expect(pods.family).not.toMatch(/Mono|monospace/);
    await expect(header(page, "Restarts")).toHaveText("Restarts");

    const others: [string, string, Locator][] = [
      ["Releases", "Revision", page.getByTestId("helm-releases").getByRole("columnheader", { name: "Revision" })],
      ["Charts", "App version", page.getByRole("grid", { name: "Helm charts" }).getByRole("columnheader", { name: "App version" })],
      ["Applications", "Namespace", page.getByTestId("applications").getByRole("columnheader", { name: "Namespace" })],
    ];
    for (const [view, label, head] of others) {
      await nav(page, view).click();
      await expect(head, view).toBeVisible();
      await expect(head).toContainText(label);
      expect(await headStyle(head), view).toEqual(pods);
    }
  });
}

test("at 1280x800 with the pod panel open no number is cut and the actions cover no cell", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page);
  await openKind(page, "Pods");
  await row(page, "web-1").getByRole("gridcell").nth(1).click();
  await expect(page.getByTestId("detail-panel")).toBeVisible();
  await row(page, "db-0").hover();
  await expect(row(page, "db-0").getByTestId("row-quick")).toBeVisible();

  const layout = await grid(page).evaluate((g) => {
    const box = g.getBoundingClientRect();
    return Array.from(g.querySelectorAll('[data-testid="resource-row"]')).map((r) => {
      const cells = Array.from(r.querySelectorAll<HTMLElement>(".td[data-col]"));
      const quick = r.querySelector('[data-testid="row-quick"]')?.getBoundingClientRect();
      const menu = r.querySelector('[data-testid="row-menu"]')!.getBoundingClientRect();
      return {
        numbers: cells
          .filter((c) => ["age", "restarts", "ready"].includes(c.dataset.col!))
          .map((c) => ({ col: c.dataset.col, over: c.scrollWidth - c.clientWidth, right: c.getBoundingClientRect().right })),
        lastCell: Math.max(...cells.map((c) => c.getBoundingClientRect().right)),
        quickLeft: quick?.left ?? null,
        menuRight: menu.right,
        gridRight: box.right,
      };
    });
  });
  for (const r of layout) {
    expect(r.numbers.map((n) => n.col).sort()).toEqual(["age", "ready", "restarts"]);
    for (const n of r.numbers) {
      expect(n.over, n.col).toBeLessThanOrEqual(0);
      // Whole on screen, not under the table's right edge.
      expect(n.right, n.col).toBeLessThanOrEqual(r.gridRight);
    }
    // The ⋮ is on screen, and the quick actions start after the last cell.
    expect(r.menuRight).toBeLessThanOrEqual(r.gridRight + 0.5);
    if (r.quickLeft !== null) expect(r.quickLeft).toBeGreaterThanOrEqual(r.lastCell - 0.5);
  }
  // The table does not scroll sideways: what did not fit is hidden, and says so.
  const sideways = await grid(page).locator(".scroller").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(sideways).toBeLessThanOrEqual(0);
  await expect(grid(page).getByTestId("cols-hidden")).toHaveAttribute("title", /Hidden for lack of room: .*Node/);
  // A screen reader hears it in the actions header's name.
  await expect(grid(page).getByRole("columnheader", { name: /^Actions; Hidden for lack of room: .*Node/ })).toHaveCount(1);
  await expect(header(page, "Node")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("pods-panel-1280.png") });

  // Closed, the panel gives the room back.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("detail-panel")).toHaveCount(0);
  await expect(header(page, "Node")).toBeVisible();
  await expect(grid(page).getByTestId("cols-hidden")).toHaveCount(0);
});

test("a problem row has a stripe in its status colour and no tint at rest", async ({ page }) => {
  await openApp(page);
  const look = (r: Locator) =>
    r.evaluate((el) => {
      const s = getComputedStyle(el);
      const probe = document.createElement("div");
      document.body.append(probe);
      probe.style.color = "var(--amber)";
      const amber = getComputedStyle(probe).color;
      probe.style.color = "var(--red)";
      const red = getComputedStyle(probe).color;
      probe.remove();
      return { shadow: s.boxShadow, background: s.backgroundColor, amber, red };
    });

  await openKind(page, "Deployments");
  const api = row(page, "api");
  await expect(api).toHaveAttribute("data-stripe", "warn");
  // Away from the row: the pointer would tint it.
  await page.mouse.move(0, 0);
  const scaling = await look(api);
  expect(scaling.shadow).toContain(scaling.amber);
  expect(scaling.shadow).not.toContain(scaling.red);
  expect(scaling.shadow).toContain("3px");
  expect(scaling.background).toBe("rgba(0, 0, 0, 0)");
  await expect(row(page, "web")).not.toHaveAttribute("data-stripe", /./);

  await openKind(page, "Pods");
  await expect(row(page, "crashed")).toHaveAttribute("data-stripe", "bad");
  await expect(row(page, "db-0")).toHaveAttribute("data-stripe", "warn");
  await page.mouse.move(0, 0);
  const crashed = await look(row(page, "crashed"));
  expect(crashed.shadow).toContain(crashed.red);
  expect(crashed.background).toBe("rgba(0, 0, 0, 0)");
});

test("pods, deployments and Helm releases show the same glyph for the same state", async ({ page }) => {
  await openApp(page);
  const glyph = (cell: Locator) => cell.getByTestId("state-glyph");

  await openKind(page, "Pods");
  const pod = glyph(row(page, "web-1").locator('[data-col="status"]'));
  await expect(pod).toHaveAttribute("data-state", "ok");
  const podIcon = await pod.locator("svg").getAttribute("data-icon");
  const podPaths = await pod.locator("path").evaluateAll((ps) => ps.map((p) => p.getAttribute("d")));
  await expect(glyph(row(page, "db-0").locator('[data-col="status"]'))).toHaveAttribute("data-state", "pending");

  await openKind(page, "Deployments");
  const deploy = glyph(row(page, "web").getByTestId("rollout-status"));
  await expect(deploy).toHaveAttribute("data-state", "ok");
  expect(await deploy.locator("svg").getAttribute("data-icon")).toBe(podIcon);
  expect(await deploy.locator("path").evaluateAll((ps) => ps.map((p) => p.getAttribute("d")))).toEqual(podPaths);
  // Scaling waits, like a Pending pod.
  await expect(glyph(row(page, "api").getByTestId("rollout-status"))).toHaveAttribute("data-state", "pending");

  await nav(page, "Releases").click();
  const helmRow = (name: string) =>
    page.getByTestId("helm-row").filter({ has: page.getByRole("gridcell", { name, exact: true }) });
  const deployed = glyph(helmRow("web"));
  await expect(deployed).toHaveAttribute("data-state", "ok");
  expect(await deployed.locator("svg").getAttribute("data-icon")).toBe(podIcon);
  await expect(glyph(helmRow("metrics"))).toHaveAttribute("data-state", "failed");
});

test("numbers are right-aligned under their headers", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Pods");
  await expect(row(page, "web-1")).toBeVisible();
  for (const col of ["restarts", "age", "ready"]) {
    await expect(row(page, "web-2").locator(`[data-col="${col}"]`)).toHaveCSS("text-align", "right");
  }
  // The label ends at the header's right padding, over the numbers' ends.
  const gap = (name: string) =>
    header(page, name).evaluate((h) => h.getBoundingClientRect().right - h.querySelector(".label")!.getBoundingClientRect().right);
  expect(await gap("Restarts")).toBeLessThanOrEqual(9);
  expect(await gap("Age")).toBeLessThanOrEqual(9);
  expect(await gap("Name")).toBeGreaterThan(20);
});

test("filtering to nothing keeps the header widths", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page);
  await openKind(page, "Pods");
  await expect(rows(page)).toHaveCount(5);
  const widths = () =>
    grid(page)
      .locator(".head .th .label")
      .evaluateAll((ls) => ls.map((l) => Math.round(l.parentElement!.getBoundingClientRect().width)));
  // Settled: the fit runs at most every 300 ms.
  await page.waitForTimeout(400);
  const before = await widths();
  await filter(page).fill("no-such-pod-anywhere");
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByTestId("clear-filter")).toBeVisible();
  await page.waitForTimeout(400);
  expect(await widths()).toEqual(before);
  await page.screenshot({ path: test.info().outputPath("pods-filtered-empty.png") });
  await filter(page).fill("");
  await expect(rows(page)).toHaveCount(5);
  await page.waitForTimeout(400);
  expect(await widths()).toEqual(before);
});
