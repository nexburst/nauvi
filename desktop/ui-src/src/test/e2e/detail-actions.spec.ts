import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { openApp, openKind, row } from "./helpers";

// The detail panel's sticky action bar (#218, #615): up to four labelled
// buttons, then More with the rest of the row menu's groups.

const panel = (page: Page) => page.getByTestId("detail-panel");
const bar = (page: Page) => panel(page).getByRole("toolbar", { name: "Actions" });
const button = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true });
const more = (page: Page) => button(page, "More");
const menu = (page: Page) => page.getByTestId("context-menu");
const item = (page: Page, name: string) => menu(page).getByRole("menuitem", { name, exact: true });
const tip = (page: Page) => page.getByTestId("action-tip");
const tabs = (page: Page) => page.getByTestId("dock").getByRole("tab");
const dialog = (page: Page) => page.getByRole("alertdialog");

test("the pod bar has Logs, Shell, Edit YAML; More has the rest, destructive last", async ({ page }) => {
  const fake = await openApp(page);
  await openKind(page, "Pods");
  await row(page, "web-1").click();
  // Without an AI CLI, Port forward… would take Ask AI's place, but four
  // buttons and More are too wide for the 420 px panel: it waits in More.
  await expect(bar(page).getByRole("button")).toHaveText(["Logs", "Shell", "Edit YAML", "More"]);
  await expect(panel(page).getByText("Logs and shell")).toHaveCount(0);
  // Every button has an icon.
  await expect(bar(page).locator("button svg")).toHaveCount(4);
  // One access check for all of them, in the bar and in More.
  await expect.poll(() => fake.calls("cmdCheckActions")).toHaveLength(1);
  expect((await fake.lastCall("cmdCheckActions")).ids).toEqual([
    "logs",
    "shell",
    "attach",
    "debug",
    "edit",
    "portForward",
    "evict",
    "delete",
    "forceDelete",
  ]);

  await more(page).click();
  await expect(more(page)).toHaveAttribute("aria-expanded", "true");
  await expect(menu(page).getByRole("menuitem")).toHaveText([
    "Attach",
    "Debug…",
    "Port forward…",
    "Copy link",
    "Evict",
    "Delete",
    "Force delete…",
  ]);
  // The row menu's groups, with a rule between them.
  await expect(menu(page).getByRole("separator")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(more(page)).toBeFocused();

  // Shell opens a terminal in the dock; Logs the pod's logs.
  await expect(panel(page).locator("h3", { hasText: "Containers" })).toBeVisible();
  await button(page, "Shell").click();
  await button(page, "Logs").click();
  await expect(tabs(page)).toHaveText(["Shell: web-1", "Logs: web-1"]);
});

test("a deployment has Logs, Edit YAML, Scale…; a node Shell, Edit YAML, Cordon", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Deployments");
  await row(page, "web").click();
  await expect(bar(page).getByRole("button")).toHaveText(["Logs", "Edit YAML", "Scale…", "More"]);
  await button(page, "Scale…").click();
  await expect(dialog(page)).toHaveAccessibleName("Scale Deployment");
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await more(page).click();
  await expect(menu(page).getByRole("menuitem")).toHaveText(["Rollout restart", "Port forward…", "Copy link", "Delete"]);
  await page.keyboard.press("Escape");

  await openKind(page, "Nodes");
  await row(page, "node-1").click();
  await expect(bar(page).getByRole("button")).toHaveText(["Shell", "Edit YAML", "Cordon", "More"]);
  await more(page).click();
  await expect(menu(page).getByRole("menuitem")).toHaveText(["Uncordon", "Copy link", "Drain…", "Delete"]);
});

test("Edit opens the YAML tab of a generic panel", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Deployments");
  await row(page, "web").click();
  await button(page, "Edit YAML").click();
  await expect(panel(page).getByRole("tab", { name: "YAML" })).toHaveAttribute("aria-selected", "true");
  await expect(panel(page).getByTestId("yaml-editor")).toBeVisible();
});

test("Edit opens the pod's YAML tab; Overview brings the pod back", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Pods");
  await row(page, "web-1").click();
  await expect(panel(page).getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  await expect(panel(page).getByTestId("yaml-editor")).toHaveCount(0);
  await button(page, "Edit YAML").click();
  await expect(panel(page).getByRole("tab", { name: "YAML" })).toHaveAttribute("aria-selected", "true");
  await expect(panel(page).getByTestId("yaml-editor")).toBeVisible();
  await expect(panel(page).locator("h3", { hasText: "Containers" })).toHaveCount(0);
  await panel(page).getByRole("tab", { name: "Overview" }).click();
  await expect(panel(page).locator("h3", { hasText: "Containers" })).toBeVisible();
});

test("tooltips name the action, on hover and on keyboard focus", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Pods");
  await row(page, "web-1").click();
  await button(page, "Edit YAML").hover();
  await expect(tip(page)).toHaveText("Edit YAML");
  await page.mouse.move(0, 0);
  await expect(tip(page)).toHaveCount(0);

  // Focus, then the arrow keys move along the bar; Enter on More opens it
  // and the menu takes the keyboard.
  await button(page, "Logs").focus();
  await expect(tip(page)).toHaveText("Logs");
  await page.keyboard.press("ArrowRight");
  await expect(button(page, "Shell")).toBeFocused();
  await expect(tip(page)).toHaveText("Shell");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(more(page)).toBeFocused();
  await expect(tip(page)).toHaveText("More actions");
  await page.keyboard.press("Enter");
  await expect(item(page, "Attach")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item(page, "Force delete…")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveAccessibleName("Force delete Pod");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);

  // The tooltip of the last button stays inside the panel.
  await more(page).hover();
  const [p, t] = await Promise.all([
    panel(page).evaluate((e) => e.getBoundingClientRect().right),
    tip(page).evaluate((e) => e.getBoundingClientRect().right),
  ]);
  expect(t).toBeLessThanOrEqual(p);
});

test("actions RBAC refuses are greyed, say why, and do nothing", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.deniedActions = {
      shell: "Not allowed: you can't create pods/exec in namespace demo",
      delete: "Not allowed: you can't delete pods in namespace demo",
    };
  });
  await openKind(page, "Pods");
  await row(page, "web-1").click();
  await expect(button(page, "Shell")).toHaveAttribute("aria-disabled", "true");
  await expect(button(page, "Logs")).not.toHaveAttribute("aria-disabled");
  await expect(button(page, "Shell")).toHaveAccessibleDescription(
    "Not allowed: you can't create pods/exec in namespace demo",
  );

  await button(page, "Shell").hover();
  await expect(tip(page)).toHaveText(/^Shell\s*Not allowed: you can't create pods\/exec in namespace demo$/);
  await button(page, "Shell").click({ force: true });
  await expect(tabs(page)).toHaveCount(0);

  // Delete, in More, is greyed with the reason under it.
  await more(page).click();
  await expect(item(page, "Delete")).toBeDisabled();
  await expect(item(page, "Delete")).toHaveAccessibleDescription("Not allowed: you can't delete pods in namespace demo");
  await item(page, "Delete").click({ force: true });
  await expect(dialog(page)).toHaveCount(0);
  expect(await fake.calls("cmdRunAction")).toEqual([]);
  await page.keyboard.press("Escape");

  // Logs still works.
  await button(page, "Logs").click();
  await expect(tabs(page)).toHaveText(["Logs: web-1"]);
});

test("a failed access check offers every action", async ({ page }) => {
  await openApp(page, (_cluster, fake) => fake.failNext("cmdCheckActions", "the API server is down"));
  await openKind(page, "Pods");
  await row(page, "web-1").click();
  await expect(bar(page).getByRole("button")).toHaveCount(4);
  for (const b of await bar(page).getByRole("button").all()) await expect(b).not.toHaveAttribute("aria-disabled");
  await more(page).click();
  await expect(menu(page).getByRole("menuitem")).toHaveCount(7);
  for (const b of await menu(page).getByRole("menuitem").all()) await expect(b).toBeEnabled();
});
