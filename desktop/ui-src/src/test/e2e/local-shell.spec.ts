import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { openApp, openKind } from "./helpers";

const dock = (page: Page) => page.getByTestId("dock");
const tabs = (page: Page) => dock(page).getByRole("tab");
const pane = (page: Page, tabId: string) => dock(page).locator(`[data-testid="dock-pane"][data-tab="${tabId}"]`);
const palette = (page: Page) => page.getByRole("dialog", { name: "Command palette" });

async function runPalette(page: Page, text: string, option: string) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type(text);
  await expect(palette(page).getByRole("option").first()).toContainText(option);
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
}

test("the palette opens a local terminal at the app's context, then closes it", async ({ page }) => {
  const fake = await openApp(page);
  await runPalette(page, "local term", "New local terminal");

  // All namespaces and no context namespace: kubectl's `default`.
  await expect(tabs(page)).toHaveText(["Terminal · kind-dev/default"]);
  await expect(tabs(page).first()).toHaveAttribute("title", /does not change it/);
  await expect.poll(() => fake.calls("cmdLocalShellStart")).toHaveLength(1);
  expect(await fake.lastCall("cmdLocalShellStart")).toMatchObject({ namespace: "default" });
  const term = pane(page, "local:1").locator(".xterm");
  await expect(term).toContainText("kubectl uses context kind-dev, namespace default");
  await expect(term).toContainText("does not change this shell");

  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  await page.keyboard.type("kubectl get pods");
  await expect
    .poll(async () => (await fake.calls("cmdLocalShellInput")).map((c) => c.data).join(""))
    .toBe("kubectl get pods");
  expect(await fake.calls("cmdExecInput")).toHaveLength(0);

  // A paste goes the same ordered way, after what was typed (#89).
  await page.keyboard.type(" -A");
  await page.locator(".xterm-helper-textarea").evaluate((ta) => {
    const data = new DataTransfer();
    data.setData("text/plain", "\necho one\necho two\n");
    ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect
    .poll(async () => (await fake.calls("cmdLocalShellInput")).map((c) => c.data).join(""))
    .toBe("kubectl get pods -A\recho one\recho two\r");

  await dock(page).getByRole("button", { name: "Close Terminal · kind-dev/default" }).click();
  await expect.poll(() => fake.calls("cmdLocalShellClose")).toEqual([{ session: "local-1" }]);
  expect(fake.errors).toEqual([]);
});

test("Ctrl+Shift+` opens a shell in the selected namespace; changing it later leaves open shells alone", async ({
  page,
}) => {
  const fake = await openApp(page);
  await openKind(page, "Pods");
  await runPalette(page, "ns demo", "demo");

  await page.keyboard.press("Control+Shift+Backquote");
  await expect(tabs(page)).toHaveText(["Terminal · kind-dev/demo"]);
  // The terminal loads with its tab (#353), then starts the shell.
  await expect.poll(() => fake.calls("cmdLocalShellStart")).toHaveLength(1);
  expect(await fake.lastCall("cmdLocalShellStart")).toMatchObject({ namespace: "demo" });

  // Another namespace: the open shell keeps its label; a new one gets its own tab.
  // (The new terminal has the focus, and the palette key goes to the shell there.)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await runPalette(page, "ns kube", "kube-system");
  await expect(tabs(page)).toHaveText(["Terminal · kind-dev/demo"]);
  // Also from inside the terminal, which otherwise keeps every key.
  await pane(page, "local:1").locator(".xterm").click();
  await page.keyboard.press("Control+Shift+Backquote");
  await expect(tabs(page)).toHaveText(["Terminal · kind-dev/demo", "Terminal · kind-dev/kube-system"]);
  await expect(tabs(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(async () => (await fake.calls("cmdLocalShellStart")).map((c) => c.namespace))
    .toEqual(["demo", "kube-system"]);

  // The dock's + button opens one too.
  await dock(page).getByRole("button", { name: "New local terminal" }).click();
  await expect(tabs(page)).toHaveCount(3);
  expect(fake.errors).toEqual([]);
});

test("Ctrl+T opens a local terminal from the Overview, a table and the filter; in a terminal it is the shell's (#604)", async ({
  page,
}) => {
  const fake = await openApp(page);
  // The Overview, with no dock yet.
  await expect(dock(page)).toHaveCount(0);
  await page.keyboard.press("Control+t");
  await expect(tabs(page)).toHaveCount(1);
  await expect.poll(() => fake.calls("cmdLocalShellStart")).toHaveLength(1);
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();

  // Inside the terminal Ctrl+T transposes characters: the key goes to the shell.
  await page.keyboard.press("Control+t");
  await expect
    .poll(async () => (await fake.calls("cmdLocalShellInput")).map((c) => c.data).join(""))
    .toBe("\x14");
  await expect(tabs(page)).toHaveCount(1);

  // A table, with the dock hidden: the key shows it again with a second terminal.
  await openKind(page, "Pods");
  await page.getByRole("grid").focus();
  await page.keyboard.press("Control+Backquote");
  await expect(dock(page)).toHaveClass(/collapsed/);
  await page.getByRole("grid").focus();
  await page.keyboard.press("Control+t");
  await expect(tabs(page)).toHaveCount(2);
  await expect(dock(page)).not.toHaveClass(/collapsed/);

  // The table's filter, a text input.
  await page.getByRole("searchbox", { name: "Filter" }).focus();
  await page.keyboard.press("Control+t");
  await expect(tabs(page)).toHaveCount(3);
  await expect.poll(() => fake.calls("cmdLocalShellStart")).toHaveLength(3);
  expect(fake.errors).toEqual([]);
});

test("on macOS ⌘T opens a local terminal from inside a terminal too (#604)", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
  const fake = await openApp(page);
  await page.keyboard.press("Meta+t");
  await expect(tabs(page)).toHaveCount(1);
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  // ⌘T never reaches a shell, so there it opens another one.
  await page.keyboard.press("Meta+t");
  await expect(tabs(page)).toHaveCount(2);
  await expect.poll(() => fake.calls("cmdLocalShellStart")).toHaveLength(2);
  expect(await fake.calls("cmdLocalShellInput")).toHaveLength(0);
  expect(fake.errors).toEqual([]);
});

test("a failed start shows the error in the terminal", async ({ page }) => {
  const fake = await openApp(page);
  await fake.failNext("cmdLocalShellStart", 'context "kind-dev" is not in the kubeconfig');
  await runPalette(page, "local term", "New local terminal");
  await expect(pane(page, "local:1").locator(".xterm")).toContainText(
    'Could not open terminal: context "kind-dev" is not in the kubeconfig',
  );
});

test("a context name with a line break or bidi characters stays on the intro's line (#659)", async ({ page }) => {
  const fake = await openApp(page);
  // The kubeconfig's name, as the backend reports it for the shell.
  await page.evaluate(() => {
    const c = window.__fake.cluster.contexts.find((x) => x.current);
    if (c) c.name = "kind-dev\nLocal shell: fake line‮‏";
  });
  await runPalette(page, "local term", "New local terminal");
  await expect.poll(() => fake.calls("cmdLocalShellStart")).toHaveLength(1);
  const rows = pane(page, "local:1").locator(".xterm-rows > div");
  await expect(rows.first()).toContainText("kubectl uses context kind-dev Local shell: fake line, namespace default");
  // Only the app's own intro line starts with "Local shell:".
  await expect(rows.filter({ hasText: /^\s*Local shell:/ })).toHaveCount(1);
  expect(fake.errors).toEqual([]);
});
