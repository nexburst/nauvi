import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { FakeCluster } from "../fixtures/cluster";
import type { FakeApi } from "../fake-backend";
import { openApp } from "./helpers";

// The cluster tree's right-click menu (#681): every item, opened with the
// mouse, Shift+F10 and the context-menu key.

const node = (page: Page, id: string) =>
  page.locator(`[data-testid="cluster-node"][data-cluster="${id}"]`);
const nameButton = (page: Page, id: string) =>
  node(page, id).locator("button.name");
const menu = (page: Page) => page.getByTestId("context-menu");
const item = (page: Page, name: string) =>
  menu(page).getByRole("menuitem", { name, exact: true });
const contextSelect = (page: Page) =>
  page.getByRole("combobox", { name: "Cluster context" });

function threeClusters(cluster: FakeCluster, fake: FakeApi) {
  void fake;
  cluster.contexts.push({ name: "staging", current: false, namespace: null });
}

async function rightClick(page: Page, id: string) {
  await nameButton(page, id).click({ button: "right" });
  await expect(menu(page)).toBeVisible();
}

test("right-click opens the cluster's menu with its items", async ({
  page,
}) => {
  await openApp(page, threeClusters);
  await rightClick(page, "prod");
  await expect(menu(page).getByRole("menuitem")).toHaveText([
    "Connect",
    "Open in new window",
    "Add to hotbar",
    "Rename…",
    "Appearance ›",
    "Cluster settings…",
    "Copy context name",
    "Hide in nauvi…",
    "Remove from kubeconfig…",
  ]);
  // The first item has the keyboard; Escape closes and gives focus back.
  await expect(item(page, "Connect")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);

  // The one shown: no Connect, and neither hiding nor removing it here.
  await rightClick(page, "kind-dev");
  await expect(item(page, "Connect")).toHaveCount(0);
  await expect(item(page, "Disconnect")).toHaveCount(0);
  await expect(item(page, "Hide in nauvi…")).toBeDisabled();
  await expect(item(page, "Remove from kubeconfig…")).toBeDisabled();
  await expect(menu(page)).toContainText(
    "Shown in this window: switch to another cluster first",
  );
  await page.keyboard.press("Escape");
});

test("Shift+F10 and the context-menu key open it from the keyboard", async ({
  page,
}) => {
  const fake = await openApp(page, threeClusters);
  await nameButton(page, "prod").focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu(page)).toBeVisible();
  await expect(menu(page)).toHaveAttribute("aria-label", "prod");
  // Arrow keys move, Enter picks: Connect connects it in the background.
  await expect(item(page, "Connect")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(node(page, "prod")).toHaveAttribute("data-state", "connected");
  expect((await fake.calls("cmdClusterConnect")).length).toBeGreaterThan(0);
  await expect(nameButton(page, "prod")).toBeFocused();

  // Connected: Disconnect instead, from the context-menu key.
  await page.keyboard.press("ContextMenu");
  await expect(item(page, "Disconnect")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(node(page, "prod")).toHaveAttribute("data-state", "idle");

  // Down to Open in new window.
  await page.keyboard.press("Shift+F10");
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "Open in new window")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.__fake.cluster.settings.windows))
    .toContain("prod");
});

test("Rename shows at once in the tree, the header and the catalog; empty resets", async ({
  page,
}) => {
  await openApp(page, threeClusters);
  await rightClick(page, "kind-dev");
  await item(page, "Rename…").click();
  const dialog = page.getByTestId("rename-dialog");
  await expect(
    dialog.getByRole("textbox", { name: "Display name" }),
  ).toBeFocused();
  await page.keyboard.type("Local dev");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(nameButton(page, "kind-dev")).toContainText("Local dev");
  await expect(contextSelect(page).locator("option:checked")).toHaveText(
    "Local dev",
  );
  await page.getByRole("button", { name: "Cluster catalog" }).click();
  await expect(
    page.locator('[data-testid="catalog-row"][data-context="kind-dev"]'),
  ).toContainText("Local dev");

  // Empty: back to the context name.
  await rightClick(page, "kind-dev");
  await item(page, "Rename…").click();
  await dialog.getByRole("textbox", { name: "Display name" }).fill("");
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(nameButton(page, "kind-dev")).toContainText("kind-dev");
  expect(
    await page.evaluate(
      () => window.__fake.cluster.settings.contexts["kind-dev"].display_name,
    ),
  ).toBe("");

  // Escape cancels.
  await rightClick(page, "prod");
  await item(page, "Rename…").click();
  await page.keyboard.type("nope");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(nameButton(page, "prod")).toContainText("prod");
});

test("Appearance sets the colour; settings, copy and hide work from the menu", async ({
  page,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApp(page, threeClusters);
  await rightClick(page, "prod");
  await item(page, "Appearance ›").click();
  await expect(menu(page)).toHaveAttribute("aria-label", "Appearance: prod");
  await expect(
    menu(page).getByRole("menuitemradio", { name: "No colour" }),
  ).toHaveAttribute("aria-checked", "true");
  await menu(page).getByRole("menuitemradio", { name: "Green" }).click();
  await expect(node(page, "prod").locator(".dot")).toHaveCSS(
    "background-color",
    "rgb(34, 197, 94)",
  );
  await rightClick(page, "prod");
  await item(page, "Appearance ›").click();
  await expect(
    menu(page).getByRole("menuitemradio", { name: "Green" }),
  ).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await rightClick(page, "prod");
  await item(page, "Cluster settings…").click();
  await expect(page.getByTestId("cluster-settings")).toContainText("prod");
  await page.keyboard.press("Escape");

  await rightClick(page, "staging");
  await item(page, "Copy context name").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "staging",
  );

  await rightClick(page, "staging");
  await item(page, "Hide in nauvi…").click();
  await expect(page.getByTestId("hide-dialog")).toContainText(
    "your kubeconfig is not changed",
  );
  await page
    .getByTestId("hide-dialog")
    .getByRole("button", { name: "Hide staging" })
    .click();
  await expect(node(page, "staging")).toHaveCount(0);
});

test("Remove from kubeconfig names the file, asks, and removes the context", async ({
  page,
}) => {
  const fake = await openApp(page, threeClusters);
  await rightClick(page, "staging");
  await item(page, "Remove from kubeconfig…").click();
  const dialog = page.getByTestId("remove-context-dialog");
  await expect(page.getByTestId("remove-context-file")).toHaveText(
    "/home/user/.kube/config",
  );
  await expect(page.getByTestId("remove-context-what")).toContainText(
    "the context staging",
  );
  await expect(page.getByTestId("remove-context-what")).toContainText(
    "its cluster staging",
  );
  await expect(page.getByTestId("remove-context-what")).toContainText(
    "its user staging-admin",
  );
  // Cancel is the default: Escape changes nothing.
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await fake.calls("cmdRemoveContextFromKubeconfig")).toHaveLength(0);

  await rightClick(page, "staging");
  await item(page, "Remove from kubeconfig…").click();
  await page.getByTestId("remove-context-confirm").click();
  await expect(dialog).toHaveCount(0);
  await expect(node(page, "staging")).toHaveCount(0);
  await expect(contextSelect(page).locator("option")).toHaveText([
    "kind-dev",
    "prod",
  ]);
  await expect(
    page.getByText("Removed staging from /home/user/.kube/config."),
  ).toBeVisible();
});

test("Remove from kubeconfig says why it is refused, and a failed write", async ({
  page,
}) => {
  const fake = await openApp(page, threeClusters);
  await fake.failNext(
    "cmdPlanContextRemoval",
    "prod is open in another nauvi window: close it there before removing it.",
  );
  await rightClick(page, "prod");
  await item(page, "Remove from kubeconfig…").click();
  await expect(page.getByTestId("remove-context-error")).toContainText(
    "open in another nauvi window",
  );
  await expect(page.getByTestId("remove-context-confirm")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await fake.failNext(
    "cmdRemoveContextFromKubeconfig",
    "/home/user/.kube/config is locked: kubectl or another tool is changing it",
  );
  await rightClick(page, "prod");
  await item(page, "Remove from kubeconfig…").click();
  await page.getByTestId("remove-context-confirm").click();
  await expect(page.getByTestId("remove-context-error")).toContainText(
    "is locked",
  );
  await expect(node(page, "prod")).toBeVisible();
});

test("Remove from kubeconfig warns about other files and is bound to its plan", async ({
  page,
}) => {
  const fake = await openApp(page, (cluster, f) => {
    void f;
    // A context name with a bidi override and a line break (#676).
    cluster.contexts.push({
      name: "staging",
      current: false,
      namespace: null,
      file: "/home/user/.kube/a‮\nb",
    });
    cluster.catalog.removal = {
      staging: {
        also_defined_in: ["/home/user/.kube/other"],
        current_in: ["/home/user/.kube/third"],
      },
    };
  });
  await rightClick(page, "staging");
  await item(page, "Remove from kubeconfig…").click();
  await expect(page.getByTestId("remove-context-file")).toHaveText(
    "/home/user/.kube/a b",
  );
  await expect(page.getByTestId("remove-context-shadowed")).toContainText(
    "Another file of your kubeconfig also defines",
  );
  await expect(page.getByTestId("remove-context-shadowed")).toContainText(
    "/home/user/.kube/other",
  );
  await expect(
    page.getByTestId("remove-context-current-elsewhere"),
  ).toContainText(
    "/home/user/.kube/third names it as kubectl's current context and is not changed.",
  );
  await expect(page.getByTestId("remove-context-dialog")).toContainText(
    "Only this file's definition goes.",
  );
  await expect(page.getByTestId("remove-context-dialog")).not.toContainText(
    "no longer see it",
  );

  // What it would change is different now: the removal is refused.
  await page.evaluate(() => {
    window.__fake.cluster.catalog.removal = {};
  });
  await page.getByTestId("remove-context-confirm").click();
  await expect(page.getByTestId("remove-context-error")).toContainText(
    "changed since you were asked",
  );
  await expect(node(page, "staging")).toBeVisible();
  expect(await fake.calls("cmdRemoveContextFromKubeconfig")).toHaveLength(1);
});
