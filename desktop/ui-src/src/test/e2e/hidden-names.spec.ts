import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { openApp, openKind, row } from "./helpers";

// Names from the kubeconfig can hold bidi overrides and line breaks (#676):
// wherever the app shows one, they are dropped, so the name cannot reorder
// the text next to it. The id stays as it is for lookups.

/** The #672 QA context name: a line break, a right-to-left override and a mark. */
const HOSTILE = `qa-ctx\nLocal shell: fake line${String.fromCodePoint(0x202e, 0x200f)}`;
const SHOWN = "qa-ctx Local shell: fake line";
/** Its short label (#383): cut in the middle. */
const LABEL = "qa-ctx Lo…l: fake line";
const HIDDEN_CHARS = /[\n‮‏]/;

const node = (page: Page) =>
  page.locator('[data-testid="cluster-node"]').filter({ hasText: "qa-ctx" });
const palette = (page: Page) => page.getByRole("dialog", { name: "Command palette" });

test("a context name with bidi controls shows plain in the tree, status bar, header and tab", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.contexts.push({
      name: `qa-ctx\nLocal shell: fake line${String.fromCodePoint(0x202e, 0x200f)}`,
      current: false,
      namespace: null,
    });
  });
  // The sidebar cluster tree.
  await expect(node(page).locator(".name .text")).toHaveText(LABEL);
  await expect(node(page).locator("button.name")).toHaveAttribute("title", new RegExp(`^${SHOWN}: `));
  await expect(node(page)).toHaveAttribute("data-cluster", HOSTILE);
  await node(page).locator("button.name").click();
  await expect(node(page)).toHaveAttribute("data-state", "visible");

  // The status bar and the context selector.
  const status = page.getByTestId("status-cluster");
  await expect(status).toHaveText(LABEL);
  const option = page.getByRole("combobox", { name: "Cluster context" }).locator("option", { hasText: "qa-ctx" });
  await expect(option).toHaveText(LABEL);
  // The selector's value is still the context's id.
  await expect(option).toHaveAttribute("value", HOSTILE);

  // The Overview header: "· all namespaces" stays after the name, as written.
  await page.getByRole("navigation").getByRole("button", { name: "Overview", exact: true }).click();
  await expect(page.getByTestId("deck-kicker")).toHaveText(`${SHOWN} · all namespaces`);

  // The Terminal tab title.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("local term");
  await expect(palette(page).getByRole("option").first()).toContainText("New local terminal");
  await page.keyboard.press("Enter");
  const tab = page.getByTestId("dock").getByRole("tab");
  await expect(tab).toHaveText([`Terminal · ${SHOWN}/default`]);
  expect(await tab.first().getAttribute("title")).not.toMatch(HIDDEN_CHARS);
  await expect.poll(() => fake.calls("cmdLocalShellStart")).toHaveLength(1);

  // The catalog: the name once, not again as a differing id line.
  await page.getByRole("button", { name: "Cluster catalog" }).click();
  const catalogRow = page.locator('[data-testid="catalog-row"]').filter({ hasText: "qa-ctx" });
  await expect(catalogRow).toContainText(SHOWN);
  await expect(catalogRow.locator(".id")).toHaveCount(0);

  // Nothing on the page holds the hidden characters around the name.
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/[‮‏]/);
  expect(fake.errors).toEqual([]);
});

test("a protected context with bidi controls in its name is typed as shown, and confirms with the real name", async ({
  page,
}) => {
  const fake = await openApp(page, (cluster) => {
    const ctx = cluster.contexts.find((c) => c.name === "kind-dev")!;
    ctx.context = `prod${String.fromCodePoint(0x202e)}\nveD`;
    cluster.settings.contexts["kind-dev"] = {
      view: "",
      namespaces: [],
      typed_namespaces: [],
      prometheus: "",
      display_name: "",
      color: "",
      default_namespace: "",
      shell_cwd: "",
      last_used: 0,
      hide_metrics: false,
      mode: "protected",
      mode_source: { file: "", given: "", context: "" },
    };
  });
  await openKind(page, "Deployments");
  await row(page, "web").click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Delete" }).click();
  await page.getByTestId("action-dialog").getByRole("button", { name: "Delete", exact: true }).click();
  const dialog = page.getByTestId("protected-confirm");
  await expect(dialog.getByRole("heading")).toHaveText("Protected prod veD");
  await expect(dialog).toContainText("Type prod veD to confirm");
  expect(await dialog.innerText()).not.toMatch(/‮/);
  // What is shown is what the user can type.
  await dialog.getByTestId("protected-confirm-input").fill("prod veD");
  await dialog.getByTestId("protected-confirm-button").click();
  await expect(dialog).toHaveCount(0);
  // The fake gate, like the backend, wants the real name: the call went ahead.
  expect(await fake.lastCall("cmdRunAction")).toMatchObject({ name: "web", action: "delete" });
});
