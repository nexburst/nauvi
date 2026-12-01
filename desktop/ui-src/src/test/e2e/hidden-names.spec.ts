import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { openApp } from "./helpers";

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

  // Nothing on the page holds the hidden characters around the name.
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/[‮‏]/);
  expect(fake.errors).toEqual([]);
});
