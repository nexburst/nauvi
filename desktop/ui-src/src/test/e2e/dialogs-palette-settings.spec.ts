import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import type { FakeCluster } from "../fixtures/cluster";
import { namespaceButton, openApp, openKind, row, toggleNamespaces } from "./helpers";

// #617: one filled primary per dialog, a delete confirm that says what
// happens, pods found from anywhere in the palette, sentence-case Settings
// and a shortcut sheet that reads in two columns.

const palette = (page: Page) => page.getByRole("dialog", { name: "Command palette" });
const actionDialog = (page: Page) => page.getByRole("alertdialog");

/** The buttons of `scope` with an opaque fill: the filled primaries. */
async function filled(scope: Locator): Promise<string[]> {
  return scope.locator("button").evaluateAll((buttons) =>
    buttons
      .filter((b) => {
        if ((b as HTMLElement).getClientRects().length === 0) return false;
        // rgb(…), rgba(…, a), or color(srgb r g b / a) from a color-mix().
        const bg = getComputedStyle(b).backgroundColor;
        const slash = /\/\s*([\d.]+)\s*\)$/.exec(bg);
        const comma = /^rgba\(.*,\s*([\d.]+)\)$/.exec(bg);
        const alpha = Number(slash?.[1] ?? comma?.[1] ?? 1);
        return alpha === 1;
      })
      .map((b) => (b.textContent ?? "").trim()),
  );
}

/** WCAG contrast of a button's text on its background. */
async function contrast(button: Locator): Promise<number> {
  return button.evaluate((b) => {
    const rgb = (s: string) => {
      const srgb = /^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/.exec(s);
      if (srgb) return srgb.slice(1, 4).map((v) => Number(v) * 255);
      return (/rgba?\(([^)]+)\)/.exec(s)?.[1] ?? "0,0,0").split(",").slice(0, 3).map(Number);
    };
    const lum = (c: number[]) => {
      const [r, g, bl] = c.map((v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    };
    const cs = getComputedStyle(b);
    const [a, c] = [lum(rgb(cs.color)), lum(rgb(cs.backgroundColor))];
    return (Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05);
  });
}

const withClis = (cluster: FakeCluster) => {
  cluster.askAi = { found: ["claude", "codex"], nauvi: true, customError: "" };
};

test("every dialog has exactly one filled primary", async ({ page }) => {
  await openApp(page, withClis);

  // Delete and scale (the action dialog).
  await openKind(page, "Deployments");
  await row(page, "web").click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Delete" }).click();
  await expect.poll(() => filled(actionDialog(page))).toEqual(["Delete"]);
  await page.keyboard.press("Escape");
  await row(page, "web").click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Scale…" }).click();
  await expect.poll(async () => (await filled(actionDialog(page))).length).toBe(1);
  await page.keyboard.press("Escape");

  // Create: the toolbar's "+ Create" stays an outline.
  expect(await filled(page.getByRole("toolbar").first())).toEqual([]);
  await page.getByRole("button", { name: "+ Create" }).click();
  const create = page.getByRole("dialog", { name: "Create resources" });
  await expect(create).toBeVisible();
  await expect.poll(() => filled(create)).toEqual(["Create"]);
  await create.getByRole("button", { name: "Close", exact: true }).click();

  // Port forward.
  await openKind(page, "Services");
  await row(page, "api").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Port forward…" }).click();
  const forward = page.getByTestId("forward-dialog");
  await expect.poll(() => filled(forward)).toEqual(["Start"]);
  await forward.getByRole("button", { name: "Cancel" }).click();

  // Ask AI.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("ask ai");
  await page.keyboard.press("Enter");
  const ask = page.getByTestId("ask-ai-dialog");
  await expect(ask).toBeVisible();
  await expect.poll(async () => (await filled(ask)).map((t) => t.split(" ")[0])).toEqual(["Start"]);
  await page.keyboard.press("Escape");

  // Helm install.
  await page.getByRole("navigation").getByRole("button", { name: "Charts", exact: true }).click();
  await page
    .getByTestId("chart-row")
    .filter({ has: page.getByRole("gridcell", { name: "example/web", exact: true }) })
    .click();
  await page.getByTestId("chart-detail").getByRole("button", { name: "Install…" }).click();
  const deploy = page.getByTestId("helm-deploy");
  await expect(deploy).toBeVisible();
  await expect.poll(() => filled(deploy)).toEqual(["Dry run"]);
});

for (const theme of ["dark", "light"]) {
  test(`the delete of an owned pod names its owner; Delete is filled red (${theme})`, async ({ page }) => {
    const fake = await openApp(page);
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await openKind(page, "Pods");
    await row(page, "web-1").click({ button: "right" });
    await page.getByRole("menu").getByRole("menuitem", { name: "Delete", exact: true }).click();

    const d = actionDialog(page);
    await expect(d).toHaveAccessibleName("Delete pod web-1?");
    await expect(d.getByTestId("action-cluster")).toContainText("kind-dev");
    await expect(d.getByTestId("action-namespace")).toHaveText("namespace demo");
    await expect(d.getByTestId("action-lead")).toHaveText("Its ReplicaSet web-5d8f creates a replacement.");
    await expect(d).not.toContainText("permanently");

    const del = d.getByTestId("action-confirm");
    await page.mouse.move(0, 0);
    await expect.poll(() => filled(d)).toEqual(["Delete"]);
    expect(await contrast(del)).toBeGreaterThanOrEqual(4.5);
    // The safe choice has the keyboard: Enter alone deletes nothing.
    await expect(d.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(d).toHaveCount(0);
    expect(await fake.calls("cmdRunAction")).toEqual([]);
  });
}

test("from the Overview, the palette finds a pod by name: type it and press Enter", async ({ page }) => {
  await openApp(page);
  await expect(page.getByRole("region", { name: "Problem groups" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("coredns");
  const first = palette(page).getByRole("option").first();
  await expect(first).toContainText('Search pods for "coredns"');
  await expect(first).toHaveAttribute("aria-selected", "true");
  // Headings in sentence case, and the keys in a footer.
  await expect(palette(page).locator("li.group").first()).toHaveText("Search");
  await expect(palette(page).getByTestId("palette-legend")).toHaveText(/open.*move.*Tab.*complete.*Esc.*close/);
  await page.keyboard.press("Enter");

  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByLabel("Filter")).toHaveValue("coredns");
  await expect(row(page, "coredns-1")).toBeVisible();
  await expect(namespaceButton(page)).toContainText(
    /all namespaces/i,
  );
});

test("the palette's pod search keeps the namespaces shown when pods may not be listed everywhere", async ({ page }) => {
  await openApp(page, (cluster) => {
    cluster.deniedClusterWide = ["v1/pods"];
  });
  await openKind(page, "Deployments");
  await toggleNamespaces(page, "demo");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("zzz-pod");
  await expect(palette(page).getByRole("option").first()).toContainText('Search pods for "zzz-pod"');
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Filter")).toHaveValue("zzz-pod");
  await expect(namespaceButton(page)).toContainText("demo");
});

test("palette groups are headed in sentence case", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("ControlOrMeta+k");
  const groups = palette(page).locator("li.group");
  await expect(groups.first()).toBeVisible();
  for (const text of await groups.allTextContents()) expect(text).toMatch(/^[A-Z][a-z ]+$/);
  expect(await groups.first().evaluate((el) => getComputedStyle(el).textTransform)).toBe("none");
});

test("Settings: sentence-case headings, a segmented Theme, and the section in view is marked", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const pane = dialog.getByTestId("settings-pane");
  const transforms = await pane.locator("legend, h3, h4").evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).textTransform),
  );
  expect(transforms.length).toBeGreaterThan(5);
  expect(transforms.every((t) => t === "none")).toBe(true);

  // Theme: one control in three segments.
  const theme = dialog.getByRole("radiogroup", { name: "Theme" });
  await expect(theme.getByRole("radio")).toHaveCount(3);
  await theme.getByRole("radio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // Every section on the page (the tests' default): the list follows the scroll.
  await expect(dialog.getByRole("tab", { name: "Appearance", exact: true })).toHaveAttribute("aria-current", "location");
  await dialog.getByLabel("Prometheus Service").scrollIntoViewIfNeeded();
  await pane.evaluate((el: HTMLElement) => {
    const f = el.querySelector('[data-testid="prometheus-settings"]') as HTMLElement;
    el.scrollTop = f.offsetTop - el.offsetTop;
    el.dispatchEvent(new Event("scroll"));
  });
  await expect(dialog.getByRole("tab", { name: "Metrics", exact: true })).toHaveAttribute("aria-current", "location");

  // Help is one sentence, the rest under Details.
  const kubectl = dialog.getByTestId("kubectl-settings");
  await expect(kubectl.getByText("compromised dl.k8s.io")).toBeHidden();
  await kubectl.getByText("Details", { exact: true }).click();
  await expect(kubectl.getByText(/compromised dl\.k8s\.io/)).toBeVisible();
});

test("Settings opens on Appearance when no section was picked", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("nauvi.settings.section", "appearance"));
  await openApp(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog.getByRole("tab", { name: "Appearance", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByRole("radiogroup", { name: "Theme" })).toBeVisible();
});

test("the shortcut sheet: two columns, a fade while more is below, no description past two lines", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page);
  await openKind(page, "Pods");
  await page.getByRole("grid").first().focus();
  await page.keyboard.press("?");
  const help = page.getByTestId("shortcut-help");
  await expect(help).toBeVisible();
  expect(await help.locator("h3").first().evaluate((el) => getComputedStyle(el).textTransform)).toBe("none");
  await expect(help).toContainText("Go to a pinned view");
  await expect(help).not.toContainText("berth");

  const tooTall = await help.locator("dd").evaluateAll((dds) =>
    dds
      .filter((dt) => {
        const lh = parseFloat(getComputedStyle(dt).lineHeight);
        return dt.getBoundingClientRect().height > 2 * (Number.isFinite(lh) ? lh : 18) + 2;
      })
      .map((dt) => dt.textContent),
  );
  expect(tooTall).toEqual([]);
  // Two columns: sections side by side.
  const xs = await help.locator("section").evaluateAll((s) => [...new Set(s.map((e) => Math.round(e.getBoundingClientRect().x)))]);
  expect(xs.length).toBe(2);

  // A lower window: more is below, and the fade says so until the end.
  await page.setViewportSize({ width: 1280, height: 560 });
  const fade = help.getByTestId("shortcut-fade");
  await expect(fade).toHaveClass(/\bon\b/);
  await help.getByTestId("shortcut-scroll").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    el.dispatchEvent(new Event("scroll"));
  });
  await expect(fade).not.toHaveClass(/\bon\b/);
});
