import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { openApp, openKind, row } from "./helpers";

// What a dock tab is attached to (#386), in its tooltip since #616; and the
// banner after a port-forward starts, with Open and Port Forwards.

const panel = (page: Page) => page.getByTestId("detail-panel");
const dock = (page: Page) => page.getByTestId("dock");
const pane = (page: Page, tabId: string) => dock(page).locator(`[data-testid="dock-pane"][data-tab="${tabId}"]`);
/** A tab by the start of its name (the namespace is drawn after it). */
const tab = (page: Page, name: string) => dock(page).getByRole("tab").filter({ hasText: name });
const notice = (page: Page) => page.getByTestId("action-notice");

test("a pod log tab's tooltip names the pod, container, namespace and since", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Pods");
  await row(page, "web-1").click();
  await expect(panel(page).locator("h3", { hasText: "Containers" })).toBeVisible();
  await panel(page).getByRole("button", { name: "Logs", exact: true }).click();

  // No line above the toolbar (#616): the tab says it.
  await expect(pane(page, "logs:demo/web-1").getByTestId("dock-context")).toHaveCount(0);
  const t = tab(page, "Logs: web-1");
  await expect(t).toHaveAttribute("title", "Logs of pod web-1 in namespace demo, container app, from all time on kind-dev (double-click to maximize)");
  // It follows the log options.
  await pane(page, "logs:demo/web-1").getByRole("button", { name: "Log options" }).click();
  await pane(page, "logs:demo/web-1").getByTitle("Since", { exact: true }).selectOption("300");
  await expect(t).toHaveAttribute("title", /^Logs of pod web-1 in namespace demo, container app, from the last 5m /);
});

test("a workload log tab's tooltip names the workload", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Deployments");
  await row(page, "web").click();
  await panel(page).getByRole("button", { name: "Logs", exact: true }).click();
  await expect(tab(page, "Logs: deployment/web")).toHaveAttribute(
    "title",
    /^Logs of deployment web in namespace demo, all pods, all containers, from all time/,
  );
});

test("a shell tab's tooltip names its pod, container and namespace", async ({ page }) => {
  const fake = await openApp(page);
  await openKind(page, "Pods");
  await row(page, "web-1").click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Shell" }).click();
  await expect.poll(() => fake.calls("cmdExecStart")).toHaveLength(1);
  await expect(pane(page, "shell:demo/web-1").getByTestId("dock-context")).toHaveCount(0);
  await expect(tab(page, "Shell: web-1")).toHaveAttribute("title", /^Shell into pod web-1, container app, in namespace demo/);
});

test("a forward from the pod panel shows a banner whose Port Forwards opens the view", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Pods");
  await row(page, "web-1").click();
  await page.locator("aside").getByLabel("Pod port").fill("8080");
  await page.locator("aside").getByLabel("Local port").fill("18080");
  await page.locator("aside").getByRole("button", { name: "Forward", exact: true }).click();

  await expect(notice(page)).toContainText("Forwarding http://127.0.0.1:18080 → pod/demo/web-1:8080");
  // It is kept in the notification history too.
  await expect(page.getByRole("button", { name: /^Notifications/ })).toContainText("1");
  await notice(page).getByRole("button", { name: "Port Forwards", exact: true }).click();
  await expect(page.getByTestId("port-forwards")).toBeVisible();
  await expect(page.getByTestId("forward-row")).toContainText("pod/demo/web-1");
});

test("a forward from a Service's ports shows a banner whose Open opens the browser", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Services");
  await row(page, "api").click();
  await page.locator("aside").getByTestId("service-ports").getByRole("button", { name: "Forward port 9090" }).click();
  await expect(notice(page)).toContainText("Forwarding http://127.0.0.1:9090 → svc/demo/api:9090");
  await notice(page).getByRole("button", { name: "Open", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__fake.opened())).toEqual(["http://127.0.0.1:9090"]);
  await notice(page).getByRole("button", { name: "Port Forwards", exact: true }).click();
  await expect(page.getByTestId("port-forwards")).toBeVisible();
});

test("on another cluster than the one shown, the tooltip names the tab's cluster", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Pods");
  await row(page, "web-1").click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Logs" }).click();
  await expect(tab(page, "Logs: web-1")).toHaveAttribute("title", /from all time on kind-dev \(double-click/);
});
