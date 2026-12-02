import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { FakeCluster } from "../fixtures/cluster";
import type { FakeApi } from "../fake-backend";
import { openApp } from "./helpers";

// A group header's menu in the cluster tree (#682): Rename…, Collapse all,
// Hide all contexts in this group and Remove this kubeconfig file from
// nauvi, opened with the mouse, Shift+F10 and the context-menu key.

const TEAM = "/home/user/work/team.conf";

const nav = (page: Page) => page.getByRole("navigation");
const header = (page: Page, source: string) =>
  page.locator(`[data-testid="cluster-group"][data-source="${source}"] > .group-title`);
const node = (page: Page, id: string) => page.locator(`[data-testid="cluster-node"][data-cluster="${id}"]`);
const menu = (page: Page) => page.getByTestId("context-menu");
const item = (page: Page, name: string) => menu(page).getByRole("menuitem", { name, exact: true });

/** kind-dev (shown) and prod in the default kubeconfig; staging and qa in
 *  an added file. */
function twoSources(cluster: FakeCluster, fake: FakeApi) {
  void fake;
  const team = "/home/user/work/team.conf";
  for (const name of ["staging", "qa"]) {
    cluster.contexts.push({ name, current: false, namespace: null, source: team, file: team });
  }
  cluster.catalog.sources.push({ path: team, kind: "file", contexts: 2, files: 1, error: "" });
  cluster.settings.kubeconfig_sources = [team];
}

async function rightClick(page: Page, source: string) {
  await header(page, source).click({ button: "right" });
  await expect(menu(page)).toBeVisible();
}

test("right-click on a group opens its menu; the default kubeconfig has no Remove", async ({ page }) => {
  await openApp(page, twoSources);
  await rightClick(page, TEAM);
  await expect(menu(page)).toHaveAttribute("aria-label", "team.conf");
  await expect(menu(page).getByRole("menuitem")).toHaveText([
    "Rename…",
    "Collapse all",
    "Hide all contexts in this group…",
    "Remove this kubeconfig file from nauvi…",
  ]);
  // Nothing of it is expanded yet.
  await expect(item(page, "Collapse all")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(header(page, TEAM)).toBeFocused();

  // The default kubeconfig shows the cluster of this window.
  await rightClick(page, "");
  await expect(menu(page).getByRole("menuitem")).toHaveText([
    "Rename…",
    "Collapse all",
    "Hide all contexts in this group…",
  ]);
  await page.keyboard.press("Escape");
});

test("Rename names the group in the tree and the catalog, keeps the path in the tooltip, and empty resets", async ({
  page,
}) => {
  const fake = await openApp(page, twoSources);
  await header(page, TEAM).focus();
  await page.keyboard.press("Shift+F10");
  await expect(item(page, "Rename…")).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("rename-group-dialog");
  const input = dialog.getByRole("textbox", { name: "Group name" });
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("placeholder", "team.conf");
  await page.keyboard.type("Team cluster");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(header(page, TEAM)).toHaveText("Team cluster");
  await expect(header(page, TEAM)).toHaveAttribute("title", `Team cluster\n${TEAM}`);
  expect(await fake.calls("cmdUpdateSettings")).toContainEqual({ patch: { source_names: { [TEAM]: "Team cluster" } } });

  // The default kubeconfig too, from the context-menu key.
  await header(page, "").focus();
  await page.keyboard.press("ContextMenu");
  await page.keyboard.press("Enter");
  await dialog.getByRole("textbox", { name: "Group name" }).fill("Home");
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(header(page, "")).toHaveText("Home");

  // The catalog names it too.
  await page.getByRole("button", { name: "Cluster catalog" }).click();
  await expect(
    page.locator('[data-testid="catalog-row"][data-context="staging"] [data-testid="catalog-source-name"]'),
  ).toHaveText("Team cluster · Added file");
  await expect(
    page.locator('[data-testid="catalog-row"][data-context="prod"] [data-testid="catalog-source-name"]'),
  ).toHaveText("Home");

  // Still there after a restart (the backend keeps it).
  await page.reload();
  await expect(header(page, TEAM)).toHaveText("Team cluster");

  // Empty: back to the file name.
  await rightClick(page, TEAM);
  await item(page, "Rename…").click();
  await expect(dialog.getByRole("textbox", { name: "Group name" })).toHaveValue("Team cluster");
  await dialog.getByRole("textbox", { name: "Group name" }).fill("");
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(header(page, TEAM)).toHaveText("team.conf");
  await expect(header(page, TEAM)).toHaveAttribute("title", TEAM);
});

test("Collapse all collapses the group's expanded clusters", async ({ page }) => {
  await openApp(page, twoSources);
  await node(page, "staging").getByRole("button", { name: "Expand staging", exact: true }).click();
  await node(page, "qa").getByRole("button", { name: "Expand qa", exact: true }).click();
  await expect(node(page, "qa").getByRole("button", { name: "Collapse qa", exact: true })).toBeVisible();
  await rightClick(page, TEAM);
  await item(page, "Collapse all").click();
  await expect(node(page, "staging").getByRole("button", { name: "Expand staging", exact: true })).toBeVisible();
  await expect(node(page, "qa").getByRole("button", { name: "Expand qa", exact: true })).toBeVisible();
  // The group stays open; the other group is not touched.
  await expect(header(page, TEAM)).toHaveAttribute("aria-expanded", "true");
  await expect(node(page, "kind-dev").getByRole("button", { name: "Collapse kind-dev", exact: true })).toBeVisible();
});

test("Hide all contexts in this group hides them after asking; the shown cluster stays", async ({ page }) => {
  const fake = await openApp(page, twoSources);
  await rightClick(page, TEAM);
  await item(page, "Hide all contexts in this group…").click();
  const dialog = page.getByTestId("hide-group-dialog");
  await expect(dialog).toContainText("Hide 2 clusters of team.conf?");
  await expect(dialog.getByTestId("hide-group-names")).toHaveText("staging, qa");
  // Cancel is the safe default.
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(node(page, "staging")).toHaveCount(0);
  await expect(node(page, "qa")).toHaveCount(0);
  await expect(page.getByText("Hid 2 clusters of team.conf in nauvi")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__fake.cluster.settings.hidden_contexts))
    .toEqual(["staging", "qa"]);
  void fake;

  // In the default kubeconfig only prod can go: kind-dev is shown here.
  await rightClick(page, "");
  await item(page, "Hide all contexts in this group…").click();
  await expect(dialog).toContainText("Hide 1 cluster of Kubeconfig?");
  await expect(dialog.getByTestId("hide-group-names")).toHaveText("prod");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(node(page, "prod")).toBeVisible();
});

test("Remove this kubeconfig file from nauvi stops reading it, after asking", async ({ page }) => {
  const fake = await openApp(page, twoSources);
  await rightClick(page, TEAM);
  await item(page, "Remove this kubeconfig file from nauvi…").click();
  const dialog = page.getByTestId("remove-source-dialog");
  await expect(dialog).toContainText("Remove team.conf from nauvi?");
  await expect(dialog.getByTestId("remove-source-path")).toHaveText(TEAM);
  await expect(dialog).toContainText("not changed or deleted");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Remove" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(header(page, TEAM)).toHaveCount(0);
  await expect(node(page, "staging")).toHaveCount(0);
  expect(await fake.calls("cmdRemoveKubeconfigSource")).toEqual([{ path: TEAM }]);
  await expect(nav(page).getByRole("button", { name: "Kubeconfig" })).toBeVisible();
});
