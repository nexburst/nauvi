// A cluster that cannot connect yet (#680): after the first failed
// attempt its tree node (and, for the cluster shown, the banner) says why
// and that nauvi retries, with Retry now; the first attempt that works
// clears it without a reload.

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { ClusterConnectProblem } from "../../lib/bindings";
import { openApp } from "./helpers";

const node = (page: Page, id: string) =>
  page.locator(`[data-testid="cluster-node"][data-cluster="${id}"]`);
const emit = (page: Page, change: ClusterConnectProblem) =>
  page.evaluate((c) => window.__fake.emitConnectProblem(c), change);
const expand = (page: Page, id: string) =>
  node(page, id).getByRole("button", { name: `Expand ${id}`, exact: true });

// Written out again in the init functions: they run in the page.
const TIMEOUT =
  "Cannot reach the cluster for `prod` (https://prod.example:6443): client error (Connect): deadline has elapsed (timed out after 30 s)";

test("a background cluster that fails twice says why, retries, and connects on the third attempt", async ({
  page,
}) => {
  const fake = await openApp(page, (cluster) => {
    const t =
      "Cannot reach the cluster for `prod` (https://prod.example:6443): client error (Connect): deadline has elapsed (timed out after 30 s)";
    cluster.connectFailures = { prod: [t, t] };
  });
  await expand(page, "prod").click();

  // The first failure: why, and that it retries. Still connecting, not failed.
  const note = node(page, "prod").getByTestId("connect-note");
  await expect(note).toContainText(
    "Cannot reach prod.example:6443: timed out after 30 s.",
  );
  await expect(note.getByTestId("connect-retrying")).toHaveText(
    "Retrying (attempt 2)…",
  );
  await expect(node(page, "prod")).toHaveAttribute("data-state", "connecting");
  await expect(note.locator(".reason")).toHaveAttribute("title", TIMEOUT);

  // Retry now makes the next attempt at once: it fails too.
  await note.getByRole("button", { name: "Retry now" }).click();
  await expect(note.getByTestId("connect-retrying")).toHaveText(
    "Retrying (attempt 3)…",
  );
  expect((await fake.calls("cmdClusterRetryNow")).length).toBe(1);
  expect((await fake.calls("cmdClusterConnect")).length).toBe(2);

  // The third works: the error goes, the node lists its kinds.
  await note.getByRole("button", { name: "Retry now" }).click();
  await expect(node(page, "prod")).toHaveAttribute("data-state", "connected");
  await expect(node(page, "prod").getByTestId("connect-note")).toHaveCount(0);
  await expect(
    node(page, "prod").getByRole("button", { name: "Overview" }),
  ).toBeVisible();
});

test("a background cluster retries by itself after a failed attempt", async ({
  page,
}) => {
  const fake = await openApp(page, (cluster) => {
    cluster.connectFailures = {
      prod: [
        "Cannot reach the cluster for `prod` (https://prod.example:6443): client error (Connect): tcp connect error: Connection refused (os error 111)",
      ],
    };
  });
  await expand(page, "prod").click();
  await expect(node(page, "prod").getByTestId("connect-note")).toContainText(
    "Cannot reach prod.example:6443: connection refused.",
  );
  // The first retry comes after 5 s.
  await expect(node(page, "prod")).toHaveAttribute("data-state", "connected", {
    timeout: 10_000,
  });
  await expect(node(page, "prod").getByTestId("connect-note")).toHaveCount(0);
  expect((await fake.calls("cmdClusterConnect")).length).toBe(2);
});

test("a login failure is not retried: the node says it failed", async ({
  page,
}) => {
  await openApp(page, (cluster) => {
    cluster.connectFailures = {
      prod: [
        "Login to `prod` failed: the cluster rejected the credentials (expired token?).",
      ],
    };
  });
  await expand(page, "prod").click();
  await expect(node(page, "prod")).toHaveAttribute("data-state", "failed");
  await expect(
    node(page, "prod").getByTestId("cluster-node-error"),
  ).toContainText("rejected the credentials");
});

test("the cluster shown says it in the banner and its node until an attempt works", async ({
  page,
}) => {
  const fake = await openApp(page);
  const problem = {
    cluster: "kind-dev",
    failed: 1,
    error:
      "Cannot reach the cluster for `kind-dev` (https://kind-dev.example:6443): client error (Connect): deadline has elapsed (timed out after 30 s)",
  };
  await emit(page, problem);
  const banner = page.getByTestId("connect-banner");
  await expect(banner).toHaveText(
    /Cannot reach kind-dev\.example:6443: timed out after 30 s\. Retrying \(attempt 2\)…/,
  );
  await expect(
    node(page, "kind-dev").getByTestId("connect-retrying"),
  ).toHaveText("Retrying (attempt 2)…");

  await emit(page, { ...problem, failed: 2 });
  await expect(banner).toContainText("Retrying (attempt 3)…");

  // Retry now: the attempt in progress starts over, the views start again.
  const before = (await fake.calls("cmdOverviewStart")).length;
  await banner.getByRole("button", { name: "Retry now" }).click();
  expect((await fake.calls("cmdClusterRetryNow")).length).toBe(1);
  await expect
    .poll(async () => (await fake.calls("cmdOverviewStart")).length)
    .toBeGreaterThan(before);

  // An attempt works: the banner and the note go, no reload.
  await emit(page, { cluster: "kind-dev", failed: 0, error: "" });
  await expect(banner).toHaveCount(0);
  await expect(node(page, "kind-dev").getByTestId("connect-note")).toHaveCount(
    0,
  );
});

test("a cluster selected while it cannot connect is shown once an attempt works", async ({
  page,
}) => {
  await openApp(page, (cluster) => {
    cluster.connectFailures = {
      prod: [
        "Cannot reach the cluster for `prod` (https://prod.example:6443): client error (Connect): tcp connect error: Connection refused (os error 111)",
      ],
    };
  });
  await node(page, "prod")
    .getByRole("button", { name: "prod", exact: true })
    .click();
  const note = node(page, "prod").getByTestId("connect-note");
  await expect(note.getByTestId("connect-retrying")).toHaveText(
    "Retrying (attempt 2)…",
  );
  await note.getByRole("button", { name: "Retry now" }).click();
  await expect(node(page, "prod")).toHaveAttribute("data-state", "visible");
  await expect(node(page, "prod").getByTestId("connect-note")).toHaveCount(0);
});
