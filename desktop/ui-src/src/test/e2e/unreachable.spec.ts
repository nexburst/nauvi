// A cluster that does not answer (#462, #469): the header status is the one
// source of truth, and the tree's dot, the banner and the views' empty
// states follow it. Views that watch nothing (Port Forwards, Helm, the
// catalog) find out through a health check every 10 s.

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { openApp, openKind } from "./helpers";

const node = (page: Page, id: string) => page.locator(`[data-testid="cluster-node"][data-cluster="${id}"]`);
const visibleDot = (page: Page) => page.locator('[data-testid="cluster-node"][data-state="visible"] .dot');
const status = (page: Page) => page.getByTestId("connection-status");
const LOST = "Lost the connection to the cluster (https://127.0.0.1:6443); retrying.";

// The same text is written out in the init functions: they run in the page.
const REFUSED =
  "Cannot reach the cluster for `kind-dev` (https://127.0.0.1:6443): client error (Connect): tcp connect error: Connection refused (os error 111)";

test("an overview that cannot start says which cluster, what failed and offers Retry now (#618)", async ({ page }) => {
  const fake = await openApp(page, (_cluster, f) => f.failNext("cmdOverviewStart", "Cannot reach the cluster for `kind-dev` (https://127.0.0.1:6443): client error (Connect): tcp connect error: Connection refused (os error 111)"));
  await expect(status(page)).toHaveText("Cluster unreachable");
  await expect(visibleDot(page)).toHaveClass(/failed/);
  await expect(node(page, "kind-dev").locator("button.name")).toHaveAttribute(
    "title",
    /Cluster unreachable/,
  );
  const state = page.getByTestId("out-of-reach");
  await expect(state.getByRole("heading", { level: 2 })).toHaveText("Can't reach kind-dev");
  await expect(page.getByTestId("out-of-reach-cause")).toHaveText(
    "Connection refused at 127.0.0.1:6443. Is the cluster running, or is a VPN needed?",
  );
  // The raw error is there, in one details line, without backticks.
  await expect(page.getByTestId("out-of-reach-detail")).toHaveText(REFUSED.replaceAll("`", ""));
  await expect(page.getByTestId("out-of-reach-detail")).toHaveCSS("font-size", "12px");
  // It says it all itself: no pointer elsewhere, no banner, no backticks anywhere.
  await expect(state).not.toContainText("banner");
  await expect(page.locator(".banner")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(1);
  expect(await page.locator("body").innerText()).not.toContain("`");
  // Centred in the view, at most 520 px wide.
  const box = (await state.boundingBox())!;
  const view = (await page.locator(".view").boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(520);
  expect(Math.abs(box.x + box.width / 2 - (view.x + view.width / 2))).toBeLessThan(4);
  // Not dimmed with the stale view: it is what to read while the cluster is down.
  await expect(page.locator(".view")).toHaveCSS("opacity", "1");
  // The problem pill has nothing to count: a dash, and disabled.
  await expect(page.getByTestId("watch-dial")).toHaveText("— problem pods");
  await expect(page.getByTestId("watch-dial")).toHaveAttribute("aria-disabled", "true");

  // Cluster settings opens this cluster's settings.
  await state.getByRole("button", { name: "Cluster settings" }).click();
  await expect(page.getByTestId("cluster-settings")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("cluster-settings")).toHaveCount(0);

  // Retry now starts the feed again at once; the second start works.
  const before = (await fake.calls("cmdOverviewStart")).length;
  await state.getByRole("button", { name: "Retry now" }).click();
  await expect.poll(async () => (await fake.calls("cmdOverviewStart")).length).toBeGreaterThan(before);
  await expect(status(page)).toHaveText("Live");
  await expect(state).toHaveCount(0);
  await expect(visibleDot(page)).toHaveClass(/connected/);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByTestId("watch-dial")).not.toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("watch-dial")).toHaveText("2 problem pods");
});

test("the out-of-reach state in light and dark at 1280x800 (#618)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page, (_cluster, f) => f.failNext("cmdOverviewStart", "Cannot reach the cluster for `kind-dev` (https://127.0.0.1:6443): client error (Connect): tcp connect error: Connection refused (os error 111)"));
  const state = page.getByTestId("out-of-reach");
  await expect(state.getByRole("heading", { level: 2 })).toHaveText("Can't reach kind-dev");
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    // Retry now is the filled one; Cluster settings the ghost.
    const retry = state.getByRole("button", { name: "Retry now" });
    const ghost = state.getByRole("button", { name: "Cluster settings" });
    expect(await retry.evaluate((b) => getComputedStyle(b).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
    expect(await ghost.evaluate((b) => getComputedStyle(b).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
    // Nothing runs out of its box.
    expect(await state.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});

test("a failed login on the Overview: what failed, its names as code, no backticks (#618)", async ({ page }) => {
  const LOGIN = "Login to `kind-dev` failed: `aws` exited with 255: run `aws sso login` first";
  await openApp(page, (_cluster, f) => f.failNext("cmdOverviewStart", "Login to `kind-dev` failed: `aws` exited with 255: run `aws sso login` first"));
  await expect(status(page)).toHaveText("Login failed");
  const state = page.getByTestId("out-of-reach");
  await expect(state.getByRole("heading", { level: 2 })).toHaveText("Can't log in to kind-dev");
  await expect(page.getByTestId("out-of-reach-cause")).toHaveText(LOGIN.replaceAll("`", ""));
  await expect(page.getByTestId("out-of-reach-cause").locator("code")).toHaveText(["kind-dev", "aws", "aws sso login"]);
  expect(await page.locator("body").innerText()).not.toContain("`");
});

test("the banner draws a message's marked names as code, never backticks (#618)", async ({ page }) => {
  await page.clock.install();
  const fake = await openApp(page);
  await page.evaluate(() => (window.__fake.cluster.healthError = "Login to `kind-dev` failed: the plugin exited with 1"));
  await openKind(page, "Port Forwards");
  await expect(page.getByRole("alert")).toHaveText("Login to kind-dev failed: the plugin exited with 1");
  await expect(page.getByRole("alert").locator("code")).toHaveText("kind-dev");
  expect(fake.errors).toEqual([]);
});

test("an empty table says the cluster is not answering instead of that it has no rows", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.rows["v1/pods"] = [];
  });
  await openKind(page, "Pods");
  await expect(status(page)).toHaveText("Live");
  await expect(page.getByTestId("empty-state")).toBeVisible();

  await fake.emitWatchState({ state: "reconnecting", error: LOST });
  await expect(status(page)).toHaveText("Reconnecting…");
  await expect(visibleDot(page)).toHaveClass(/failed/);
  await expect(page.getByTestId("out-of-reach")).toContainText("Reconnecting to kind-dev…");
  await expect(page.getByTestId("empty-state")).toHaveCount(0);

  await fake.emitWatchState({ state: "live" });
  await expect(status(page)).toHaveText("Live");
  await expect(visibleDot(page)).toHaveClass(/connected/);
  await expect(page.getByTestId("empty-state")).toBeVisible();
});

test("Port Forwards checks the cluster every 10 s and says when it goes away and comes back", async ({ page }) => {
  await page.clock.install();
  const fake = await openApp(page);
  await openKind(page, "Port Forwards");
  await expect(status(page)).toHaveText("Live");
  await expect.poll(async () => (await fake.calls("cmdClusterHealth")).length).toBe(1);

  await page.evaluate((e) => (window.__fake.cluster.healthError = e), LOST);
  await page.clock.runFor(10_000);
  await expect(status(page)).toHaveText("Cluster unreachable");
  await expect(page.getByRole("alert")).toHaveText(LOST);
  await expect(visibleDot(page)).toHaveClass(/failed/);
  // The forwards are local: their (empty) list stays.
  await expect(page.getByTestId("forwards-empty")).toBeVisible();
  // A view with something stale in it is still dimmed.
  await expect(page.locator(".view")).toHaveCSS("opacity", "0.55");

  await page.evaluate(() => (window.__fake.cluster.healthError = ""));
  await page.clock.runFor(10_000);
  await expect(status(page)).toHaveText("Live");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(visibleDot(page)).toHaveClass(/connected/);

  // Another view: the checks stop.
  await openKind(page, "Pods");
  const checks = (await fake.calls("cmdClusterHealth")).length;
  await page.clock.runFor(30_000);
  expect((await fake.calls("cmdClusterHealth")).length).toBe(checks);
  expect(fake.errors).toEqual([]);
});

test("a failed login is not checked again on a timer: its login command would run again", async ({ page }) => {
  await page.clock.install();
  const fake = await openApp(page);
  await page.evaluate(() => (window.__fake.cluster.healthError = "Login to `kind-dev` failed: the plugin exited with 1"));
  await openKind(page, "Port Forwards");
  await expect(status(page)).toHaveText("Login failed");
  await expect(page.getByRole("alert")).toContainText("Login to kind-dev failed");
  const checks = (await fake.calls("cmdClusterHealth")).length;
  await page.clock.runFor(30_000);
  expect((await fake.calls("cmdClusterHealth")).length).toBe(checks);

  // Refresh asks again.
  await page.evaluate(() => (window.__fake.cluster.healthError = ""));
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(status(page)).toHaveText("Live");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("from a failing Overview to Port Forwards: an answer clears the old cannot-reach banner", async ({ page }) => {
  await openApp(page, (_cluster, f) => f.failNext("cmdOverviewStart", "Cannot reach the cluster for `kind-dev`"));
  await expect(page.getByRole("alert")).toContainText("Cannot reach the cluster");
  await openKind(page, "Port Forwards");
  await expect(status(page)).toHaveText("Live");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("Refresh on Helm checks the cluster at once", async ({ page }) => {
  const fake = await openApp(page);
  await openKind(page, "Releases");
  await expect.poll(async () => (await fake.calls("cmdClusterHealth")).length).toBe(1);
  await page.evaluate((e) => (window.__fake.cluster.healthError = e), LOST);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(status(page)).toHaveText("Cluster unreachable");
  await expect(visibleDot(page)).toHaveClass(/failed/);
});
