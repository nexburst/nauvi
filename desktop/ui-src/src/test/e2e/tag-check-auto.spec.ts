// "Check for updates when a list opens" (#685): an opt-in setting, offered
// only with "Always allow registry look-ups" on. Opening Pods or a workload
// list, or changing its namespaces or filter, checks the rows shown, as the
// button does, asking only the images not answered in the last ten
// minutes. Never at start-up, never for a list that is not shown.

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { FakeCluster } from "../fixtures/cluster";
import { openApp, openKind, row, rows, toggleNamespaces } from "./helpers";
import type { Fake } from "./helpers";

const checkAgain = (page: Page) => page.getByTestId("check-updates").getByRole("button", { name: "Check again" });
const checkButton = (page: Page) => page.getByTestId("check-updates").getByRole("button", { name: "Check for updates" });
const badge = (page: Page, name: string) => row(page, name).getByTestId("tag-badge");
const filter = (page: Page) => page.locator("#table-filter");

/** Runs in the page: both settings on, the Image column of Pods shown. */
function autoOn(cluster: FakeCluster) {
  cluster.settings = { ...cluster.settings, registry_tags: true, tag_check_on_open: true };
  const image = { sort_key: "", sort_desc: false, hidden: [], shown: ["image"], widths: {}, order: [], custom: [] };
  cluster.settings.kinds["v1/pods"] = image;
  cluster.settings.kinds["apps/v1/deployments"] = { ...image };
}

/** Every image the registries were asked about, in order. */
async function asked(fake: Fake): Promise<string[]> {
  return (await fake.calls("cmdRegistryTagsCheck")).flatMap((c) => c.images as string[]);
}

/** Longer than the wait after a change (600 ms), so a check would have run. */
const settle = (page: Page) => page.waitForTimeout(1200);

test("the setting is off by default and needs Always allow registry look-ups", async ({ page }) => {
  const fake = await openApp(page);
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("tab", { name: "Clusters" }).click();
  const section = page.getByTestId("registry-tags-settings");
  const auto = section.getByRole("checkbox", { name: "Check for updates when a list opens" });
  await expect(auto).not.toBeChecked();
  await expect(auto).toBeDisabled();
  await expect(page.getByTestId("tag-check-on-open")).toContainText("Needs Always allow registry look-ups.");

  await section.getByRole("checkbox", { name: "Always allow registry look-ups" }).check();
  await expect(auto).toBeEnabled();
  await expect(page.getByTestId("tag-check-on-open")).toContainText("Pods, Deployments, StatefulSets and DaemonSets");
  await auto.check();
  const patches = (await fake.calls("cmdUpdateSettings")).map((c) => c.patch as Record<string, unknown>);
  expect(patches).toContainEqual({ tag_check_on_open: true });
  // Turning it on shows the Image column of those lists once, and asks nothing.
  expect(patches.some((p) => JSON.stringify(p.kinds ?? {}).includes('"image"'))).toBe(true);
  await settle(page);
  expect(await fake.calls("cmdRegistryTagsPlan")).toHaveLength(0);
  expect(await fake.calls("cmdRegistryTagsCheck")).toHaveLength(0);

  // Always allow off again: disabled and shown off.
  await section.getByRole("checkbox", { name: "Always allow registry look-ups" }).uncheck();
  await expect(auto).toBeDisabled();
  await expect(auto).not.toBeChecked();
  // ...and cleared: turning Always allow back on leaves it off.
  await section.getByRole("checkbox", { name: "Always allow registry look-ups" }).check();
  await expect(auto).toBeEnabled();
  await expect(auto).not.toBeChecked();
  await expect.poll(() => page.evaluate(() => window.__fake.cluster.settings.tag_check_on_open)).toBe(false);
});

test("opening Pods shows the badges without a click; reopening within ten minutes asks nothing", async ({ page }) => {
  const fake = await openApp(page, autoOn);
  await openKind(page, "Pods");
  await expect(badge(page, "web-1")).toBeVisible();
  await expect(badge(page, "db-0")).toBeVisible();
  // As after a click: the button asks again past the cache.
  await expect(checkAgain(page)).toBeVisible();
  expect(await fake.calls("cmdRegistryTagsCheck")).toHaveLength(1);
  expect((await fake.lastCall("cmdRegistryTagsCheck")).refresh).toBe(false);
  const first = await asked(fake);
  expect(first).toHaveLength(new Set(first).size);
  // Every namespace: coredns too.
  expect(first).toContain("registry.k8s.io/coredns/coredns:v1.11.3");
  await expect(page.getByTestId("tag-consent")).toHaveCount(0);

  // Deployments has only images Pods had: no registry is asked.
  await openKind(page, "Deployments");
  await expect(checkAgain(page)).toBeVisible();
  await expect(badge(page, "web")).toBeVisible();
  await openKind(page, "Pods");
  await expect(badge(page, "web-1")).toBeVisible();
  await settle(page);
  expect(await fake.calls("cmdRegistryTagsCheck")).toHaveLength(1);

  // The button still asks again, past the cache.
  await checkAgain(page).click();
  await expect.poll(async () => (await fake.calls("cmdRegistryTagsCheck")).length).toBe(2);
  expect((await fake.lastCall("cmdRegistryTagsCheck")).refresh).toBe(true);
  expect(fake.errors).toEqual([]);
});

test("a namespace or filter change checks the new rows only, once typing stops", async ({ page }) => {
  await page.clock.install();
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true, tag_check_on_open: true };
    cluster.settings.kinds["v1/pods"] = { sort_key: "", sort_desc: false, hidden: [], shown: ["image"], widths: {}, order: [], custom: [] };
    cluster.settings.contexts["kind-dev"] = {
      view: "",
      namespaces: ["kube-system"],
      typed_namespaces: [],
      prometheus: "",
      display_name: "",
      color: "",
      default_namespace: "",
      shell_cwd: "",
      last_used: 0,
      hide_metrics: false,
      mode: "normal",
      mode_source: { file: "", given: "", context: "" },
    };
  });
  await openKind(page, "Pods");
  await expect(badge(page, "coredns-1")).toBeVisible();
  expect(await asked(fake)).toEqual(["registry.k8s.io/coredns/coredns:v1.11.3"]);

  // Another namespace: its images only, coredns is not asked again.
  await toggleNamespaces(page, "demo");
  await expect(badge(page, "web-1")).toBeVisible();
  await expect.poll(async () => (await fake.calls("cmdRegistryTagsCheck")).length).toBe(2);
  const demo = (await fake.lastCall("cmdRegistryTagsCheck")).images as string[];
  expect(demo).not.toContain("registry.k8s.io/coredns/coredns:v1.11.3");
  expect(demo).toContain("docker.io/library/mongo:7.0.1");

  // Ten minutes on, the answers are stale. Typed a key at a time ("d"
  // matches every row): one check, after the last key, of db-0 only.
  await page.clock.fastForward("11:00");
  await filter(page).pressSequentially("db-0", { delay: 80 });
  await expect(rows(page)).toHaveCount(1);
  await settle(page);
  expect(await fake.calls("cmdRegistryTagsCheck")).toHaveLength(3);
  expect((await fake.lastCall("cmdRegistryTagsCheck")).images).toEqual(["docker.io/library/mongo:7.0.1"]);
  expect(fake.errors).toEqual([]);
});

test("never at start-up, never for a list not shown, never without the setting", async ({ page }) => {
  // The app opens on Pods, its last view.
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true, tag_check_on_open: true };
    cluster.settings.kinds["v1/pods"] = { sort_key: "", sort_desc: false, hidden: [], shown: ["image"], widths: {}, order: [], custom: [] };
    cluster.settings.contexts["kind-dev"] = {
      view: "v1/pods",
      namespaces: [],
      typed_namespaces: [],
      prometheus: "",
      display_name: "",
      color: "",
      default_namespace: "",
      shell_cwd: "",
      last_used: 0,
      hide_metrics: false,
      mode: "normal",
      mode_source: { file: "", given: "", context: "" },
    };
  });
  await expect(row(page, "web-1")).toBeVisible();
  await settle(page);
  expect(await fake.calls("cmdRegistryTagsPlan")).toHaveLength(0);
  expect(await fake.calls("cmdRegistryTagsCheck")).toHaveLength(0);
  await expect(checkButton(page)).toBeVisible();
  await expect(page.getByTestId("tag-badge")).toHaveCount(0);

  // Lists that cannot be checked, and the overviews, ask nothing.
  await openKind(page, "Nodes");
  await settle(page);
  await page.getByRole("navigation").getByRole("button", { name: "Workloads overview" }).click();
  await settle(page);
  expect(await fake.calls("cmdRegistryTagsCheck")).toHaveLength(0);

  // A change by the user checks the list shown.
  await openKind(page, "Pods");
  await expect(badge(page, "web-1")).toBeVisible();
  expect(await fake.calls("cmdRegistryTagsCheck")).toHaveLength(1);
});

test("with Always allow off, opening a list asks nothing", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: false, tag_check_on_open: true };
  });
  await openKind(page, "Pods");
  await expect(row(page, "web-1")).toBeVisible();
  await settle(page);
  expect(await fake.calls("cmdRegistryTagsPlan")).toHaveLength(0);
  await expect(page.getByTestId("tag-consent")).toHaveCount(0);
  await expect(checkButton(page)).toBeVisible();
});

test("the backend refuses an automatic check when the setting is off there", async ({ page }) => {
  // This window still has it on; another window turned it off since.
  const fake = await openApp(page, autoOn);
  await fake.setCluster((cluster) => {
    cluster.settings = { ...cluster.settings, tag_check_on_open: false };
  }, null);
  await openKind(page, "Pods");
  await expect(row(page, "web-1")).toBeVisible();
  await settle(page);
  // Asked once, marked automatic, answered with an empty plan; nothing
  // checked, and the refusal is not tried again.
  const plans = await fake.calls("cmdRegistryTagsPlan");
  expect(plans).toHaveLength(1);
  expect(plans[0].auto).toBe(true);
  await settle(page);
  expect(await fake.calls("cmdRegistryTagsPlan")).toHaveLength(1);
  expect(await fake.calls("cmdRegistryTagsCheck")).toHaveLength(0);
  await expect(page.getByTestId("tag-badge")).toHaveCount(0);

  // A click is not automatic: it is planned and checked.
  await checkButton(page).click();
  await expect(badge(page, "web-1")).toBeVisible();
  expect((await fake.lastCall("cmdRegistryTagsPlan")).auto).toBe(false);
  expect((await fake.lastCall("cmdRegistryTagsCheck")).auto).toBe(false);
});

test("one opening checks at most 50 images, once, however many the list has", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true, tag_check_on_open: true };
    cluster.settings.kinds["v1/pods"] = { sort_key: "", sort_desc: false, hidden: [], shown: ["image"], widths: {}, order: [], custom: [] };
    cluster.registryTagsStepMs = 1;
    const kind = cluster.kinds.find((k) => k.id === "v1/pods")!;
    const at = kind.columns.findIndex((c) => c.kind === "image");
    const db = cluster.rows["v1/pods"].find((r) => r.name === "db-0")!;
    // 1,000 pods, each with its own image.
    cluster.rows["v1/pods"] = Array.from({ length: 1000 }, (_, i) => {
      const cells = [...db.cells];
      cells[0] = `app-${i}`;
      cells[at] = `app${i}:1.0\ndocker.io/library/app${i}:1.0`;
      return { ...db, key: `demo/app-${i}`, name: `app-${i}`, cells };
    });
  });
  await openKind(page, "Pods");
  await expect(row(page, "app-0")).toBeVisible();
  await expect.poll(async () => (await fake.calls("cmdRegistryTagsCheck")).length).toBe(1);
  // Past the tail and several waits: no further run.
  await page.waitForTimeout(4500);
  expect(await fake.calls("cmdRegistryTagsPlan")).toHaveLength(1);
  const checks = await fake.calls("cmdRegistryTagsCheck");
  expect(checks).toHaveLength(1);
  expect((checks[0].images as string[]).length).toBeLessThanOrEqual(50);
  expect(fake.errors).toEqual([]);
});

test("a list that opens with no images is disarmed: a pod added later is not checked", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true, tag_check_on_open: true };
    cluster.settings.kinds["v1/pods"] = { sort_key: "", sort_desc: false, hidden: [], shown: ["image"], widths: {}, order: [], custom: [] };
    (window as unknown as { __spare: unknown }).__spare = cluster.rows["v1/pods"].filter((r) => r.name === "db-0");
    cluster.rows["v1/pods"] = [];
  });
  await openKind(page, "Pods");
  await expect.poll(async () => (await fake.calls("cmdWatchStart")).length).toBeGreaterThan(0);
  await expect(rows(page)).toHaveCount(0);
  // Longer than the tail (3 s) after the list showed it has no images.
  await page.waitForTimeout(3500);
  await page.evaluate(() =>
    window.__fake.emitWatchBatch({ applied: (window as unknown as { __spare: import("../../lib/bindings").ResourceRow[] }).__spare }),
  );
  await expect(row(page, "db-0")).toBeVisible();
  await settle(page);
  expect(await fake.calls("cmdRegistryTagsPlan")).toHaveLength(0);
  expect(await fake.calls("cmdRegistryTagsCheck")).toHaveLength(0);
});
