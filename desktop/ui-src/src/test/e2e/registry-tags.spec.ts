// Available tags (#539): a button by each image in the pod and workload
// panels asks the registry (only on the click) and lists the newer tags by
// step, with a repushed tag and errors said plainly. With the setting off,
// the first click asks inline first (#648); "Use <tag>" opens the YAML
// editor with the image changed, nothing applied (#648).

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { openApp, openKind, row } from "./helpers";
import { detail } from "../fixtures/cluster";

const panel = (page: Page) => page.locator("aside");
const card = (page: Page, name: string) => panel(page).getByRole("region", { name: `Container ${name}` });
const tagsButton = (page: Page, name: string) => panel(page).getByRole("button", { name: `Available tags of ${name}` });
const tagsBox = (page: Page, name: string) => panel(page).getByRole("region", { name: `Available tags of ${name}` });

async function openWeb1(page: Page) {
  await openKind(page, "Pods");
  await row(page, "web-1").click();
  await expect(panel(page).locator(".title")).toHaveText("demo/web-1");
  await expect(card(page, "app")).toBeVisible();
}

test("with the setting off, the first click asks inline, naming the host", async ({ page }) => {
  const fake = await openApp(page);
  await openWeb1(page);
  await expect(tagsButton(page, "app")).toBeVisible();
  expect(await fake.calls("cmdRegistryTags")).toHaveLength(0);

  // Cancel: nothing asked, the button again.
  await tagsButton(page, "app").click();
  const prompt = card(page, "app").getByTestId("tag-consent");
  await expect(prompt).toContainText("This asks Docker Hub for its tags, from your computer.");
  await prompt.getByRole("button", { name: "Cancel" }).click();
  await expect(tagsButton(page, "app")).toBeVisible();
  expect(await fake.calls("cmdRegistryTags")).toHaveLength(0);

  // Allow: for this run only, the setting stays off.
  await tagsButton(page, "app").click();
  await prompt.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(tagsBox(page, "app").getByTestId("tags-minor")).toContainText("1.29");
  const saved = await fake.calls("cmdUpdateSettings");
  expect(saved.filter((c) => "registry_tags" in (c.patch as object))).toHaveLength(0);
  // Another image on the same registry is not asked about again.
  await tagsButton(page, "sidecar").click();
  await expect(tagsBox(page, "sidecar").getByTestId("tags-minor")).toContainText("1.29");
  await expect(card(page, "sidecar").getByTestId("tag-consent")).toHaveCount(0);
  expect(fake.errors).toEqual([]);
});

test("Always allow turns the setting on", async ({ page }) => {
  const fake = await openApp(page);
  await openWeb1(page);
  await tagsButton(page, "app").click();
  await card(page, "app").getByTestId("tag-consent").getByRole("button", { name: "Always allow any registry" }).click();
  await expect(tagsBox(page, "app").getByTestId("tags-minor")).toContainText("1.29");
  expect((await fake.lastCall("cmdUpdateSettings")).patch).toEqual({ registry_tags: true });
});

const WEB_YAML = [
      "apiVersion: apps/v1",
      "kind: Deployment",
      "metadata:",
      "  name: web",
      "  namespace: demo",
      "spec:",
      "  template:",
      "    spec:",
      "      containers:",
      "      - image: nginx:1.27",
      "        name: app",
      "      - image: envoyproxy/envoy:v1.31.0",
      "        name: sidecar",
      "",
    ].join("\n");

test("Use <tag> opens the workload's YAML with the image changed, nothing applied", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true };
  });
  await page.evaluate((y) => (window.__fake.cluster.yaml["apps/v1/deployments|demo/web"] = y), WEB_YAML);
  await openWeb1(page);
  await tagsButton(page, "app").click();
  await tagsBox(page, "app").getByRole("button", { name: "Use 1.29" }).click();
  // The pod's Deployment, on its YAML tab, with the edit not saved.
  await expect(panel(page).locator("h2 .title")).toHaveText("demo/web");
  await expect(panel(page).getByRole("tab", { name: "YAML" })).toHaveAttribute("aria-selected", "true");
  const editor = panel(page).getByTestId("yaml-editor");
  await expect(editor).toContainText('image: "nginx:1.29"');
  await expect(editor).toContainText("image: envoyproxy/envoy:v1.31.0");
  await expect(panel(page)).toContainText("Changed the image of app to nginx:1.29. Review the change and save to apply it.");
  await expect(panel(page).getByTestId("yaml-review")).toBeEnabled();
  expect(await fake.lastCall("cmdPodTemplateOwner")).toEqual(expect.objectContaining({ namespace: "demo", pod: "web-1" }));
  expect(await fake.calls("cmdApplyResourceYaml")).toHaveLength(0);
});

test("a Use <tag> edit whose YAML failed to load is not applied to a later opening", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true };
  });
  await page.evaluate((y) => (window.__fake.cluster.yaml["apps/v1/deployments|demo/web"] = y), WEB_YAML);
  await openWeb1(page);
  await tagsButton(page, "app").click();
  await fake.failNext("cmdGetResourceYaml", 'deployments.apps "web" is forbidden');
  await tagsBox(page, "app").getByRole("button", { name: "Use 1.29" }).click();
  await expect(panel(page).locator("h2 .title")).toHaveText("demo/web");
  await expect(panel(page)).toContainText("Could not load YAML");
  // Later, the same Deployment's YAML opened from its list: as it is.
  await openKind(page, "Deployments");
  await row(page, "web").click();
  await panel(page).getByRole("tab", { name: "YAML" }).click();
  const editor = panel(page).getByTestId("yaml-editor");
  await expect(editor).toContainText("image: nginx:1.27");
  await expect(editor).not.toContainText("nginx:1.29");
  await expect(panel(page)).not.toContainText("Changed the image");
});

test("Keep editing at the discard prompt drops the Use <tag> edit (#656)", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true };
  });
  await page.evaluate((y) => (window.__fake.cluster.yaml["apps/v1/deployments|demo/web"] = y), WEB_YAML);
  await openWeb1(page);
  // An unsaved edit of the pod's YAML.
  await panel(page).getByRole("tab", { name: "YAML" }).click();
  await expect(panel(page).locator(".code-editor")).toHaveAttribute("data-ready", "true");
  await panel(page).getByRole("textbox", { name: "Pod YAML", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("# mine\n");
  await panel(page).getByRole("tab", { name: "Overview" }).click();

  await tagsButton(page, "app").click();
  await tagsBox(page, "app").getByRole("button", { name: "Use 1.29" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Discard changes?" });
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel(page).locator("h2 .title")).toHaveText("demo/web-1");

  // Later, the edit discarded and the Deployment opened from its list: on
  // its Overview, and its YAML as it is.
  await openKind(page, "Deployments");
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await row(page, "web").click();
  await expect(panel(page).locator("h2 .title")).toHaveText("demo/web");
  await expect(panel(page).getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  await panel(page).getByRole("tab", { name: "YAML" }).click();
  const editor = panel(page).getByTestId("yaml-editor");
  await expect(editor).toContainText("image: nginx:1.27");
  await expect(editor).not.toContainText("nginx:1.29");
  await expect(panel(page)).not.toContainText("Changed the image");
  expect(await fake.calls("cmdApplyResourceYaml")).toHaveLength(0);
});

for (const why of [
  "Job migrate sets the images of pod web-1, and a Job's pod template cannot be changed. Run a new Job with the image you want.",
  "Pod web-1 is a static pod: node kind-control-plane runs it from a manifest file on the node, so its image can only be changed in that file.",
]) {
  test(`Use <tag> says why not: ${why.split(" ").slice(0, 3).join(" ")}`, async ({ page }) => {
    await openApp(page, (cluster) => {
      cluster.settings = { ...cluster.settings, registry_tags: true };
    });
    await page.evaluate((w) => (window.__fake.cluster.podTemplateOwners = { "web-1": w }), why);
    await openWeb1(page);
    await tagsButton(page, "app").click();
    await tagsBox(page, "app").getByRole("button", { name: "Use 1.29" }).click();
    // Said as the backend says it, with nothing opened.
    await expect(tagsBox(page, "app").getByTestId("use-error")).toHaveText(why);
    await expect(panel(page).locator("h2 .title")).toHaveText("demo/web-1");
  });
}

test("the setting is in Settings, Clusters, and saved", async ({ page }) => {
  const fake = await openApp(page);
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("tab", { name: "Clusters" }).click();
  const box = page.getByTestId("registry-tags-settings").getByRole("checkbox", { name: "Always allow registry look-ups" });
  await expect(box).not.toBeChecked();
  await box.check();
  expect((await fake.lastCall("cmdUpdateSettings")).patch).toEqual({ registry_tags: true });
  await expect(page.getByTestId("registry-tags-settings")).toContainText("never the cluster's pull secrets");
});

test("a click lists newer tags by step, with the repushed tag", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true };
    const none = { tags: [], more: 0 };
    cluster.registryTags = {
      "busybox:1.36": {
        image: "busybox:1.36",
        registry: "docker.io",
        repository: "library/busybox",
        tag: "1.36",
        version: "1.36",
        variant: "",
        patch: none,
        minor: { tags: [{ tag: "1.37", updated: "2026-09-01T00:00:00Z" }], more: 0 },
        major: { tags: [{ tag: "2.0", updated: "" }], more: 4 },
        other: { tags: [{ tag: "latest", updated: "" }], more: 0 },
        tag_count: 42,
        truncated: false,
        state: "updated",
        registry_digest: `sha256:${"a".repeat(64)}`,
        running_digest: `sha256:${"b".repeat(64)}`,
        fetched_at: 0,
      },
    };
  });
  await openWeb1(page);
  // Nothing is asked before the click.
  expect(await fake.calls("cmdRegistryTags")).toHaveLength(0);
  await tagsButton(page, "init-db").click();
  const box = tagsBox(page, "init-db");
  await expect(box.getByTestId("tags-state")).toHaveText(
    "This tag was updated in the registry: 1.36 now points to sha256:aaaaaaaaaaaa, the container runs sha256:bbbbbbbbbbbb.",
  );
  await expect(box.getByTestId("tags-minor")).toContainText("Newer minor · new features");
  await expect(box.getByTestId("tags-minor")).toContainText("1.37 2026-09-01");
  await expect(box.getByTestId("tags-major")).toContainText("may break things");
  await expect(box.getByTestId("tags-major")).toContainText("+4 more");
  await expect(box.getByTestId("tags-patch")).toHaveCount(0);
  await expect(box.getByTestId("tags-count")).toHaveText("42 tags on Docker Hub");
  expect(await fake.lastCall("cmdRegistryTags")).toEqual(
    expect.objectContaining({ image: "busybox:1.36", imageId: "docker.io/library/busybox:1.36@sha256:0123", refresh: false }),
  );

  // Refresh skips the cache; Hide folds it back to the button.
  await box.getByRole("button", { name: "Refresh" }).click();
  await expect.poll(async () => (await fake.lastCall("cmdRegistryTags")).refresh).toBe(true);
  await box.getByRole("button", { name: "Hide" }).click();
  await expect(tagsButton(page, "init-db")).toBeVisible();
  expect(fake.errors).toEqual([]);
});

test("a registry that refuses says so, and Try again asks again", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true };
    cluster.registryTags = {
      "nginx:1.27": "Docker Hub limits how often it answers (429 Too Many Requests). Try again later.",
    };
  });
  await openWeb1(page);
  await tagsButton(page, "app").click();
  const box = tagsBox(page, "app");
  await expect(box.getByTestId("tags-error")).toHaveText(
    "Docker Hub limits how often it answers (429 Too Many Requests). Try again later.",
  );
  await box.getByRole("button", { name: "Try again" }).click();
  await expect.poll(async () => (await fake.calls("cmdRegistryTags")).length).toBe(2);
});

test("the workload panel lists its template's images with the button", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true };
  });
  await openKind(page, "Deployments");
  await row(page, "web").click();
  const images = panel(page).getByTestId("workload-images");
  await expect(images).toContainText("nginx:1.27");
  await tagsButton(page, "web").click();
  const box = tagsBox(page, "web");
  await expect(box.getByTestId("tags-minor")).toContainText("1.29");
  await expect(box.getByTestId("tags-other")).toContainText("latest");
  // No running image here, so nothing is said about the tag itself.
  await expect(box.getByTestId("tags-state")).toHaveCount(0);
  expect(await fake.lastCall("cmdRegistryTags")).toEqual(expect.objectContaining({ image: "nginx:1.27", imageId: "" }));
});

test("a rollout to a new image while the workload panel is open shows the new image", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true };
  });
  await openKind(page, "Deployments");
  await row(page, "web").click();
  const images = panel(page).getByTestId("workload-images");
  await expect(images).toContainText("nginx:1.27");
  await tagsButton(page, "web").click();
  await expect(tagsBox(page, "web").getByTestId("tags-minor")).toContainText("1.29");
  const before = (await fake.calls("cmdWorkloadImages")).length;

  // The template changes and the detail watch reports the object again.
  await page.evaluate(() => {
    window.__fake.cluster.workloadImages = { web: [{ container: "web", image: "nginx:1.29", kind: "regular" }] };
  });
  const deployments = (await page.evaluate(() => window.__fake.cluster.kinds)).find((k) => k.id === "apps/v1/deployments")!;
  await fake.emitDetail({
    state: "detail",
    detail: detail(deployments, "demo", "web", { annotations: { "deployment.kubernetes.io/revision": "2" } }),
  });
  await expect(images).toContainText("nginx:1.29");
  await expect(images).not.toContainText("nginx:1.27");
  // The new image gets its own button, not the old image's answer.
  await expect(tagsButton(page, "web")).toBeVisible();
  await expect(tagsBox(page, "web")).toHaveCount(0);
  expect((await fake.calls("cmdWorkloadImages")).length).toBe(before + 1);
  expect(fake.errors).toEqual([]);
});

test("the workload panel lists its images with the setting off, and asks no registry", async ({ page }) => {
  const fake = await openApp(page);
  await openKind(page, "Deployments");
  await row(page, "web").click();
  await expect(panel(page).getByTestId("workload-images")).toContainText("nginx:1.27");
  await expect(tagsButton(page, "web")).toBeVisible();
  expect(await fake.calls("cmdRegistryTags")).toHaveLength(0);
});

test("Use <tag> in the workload panel edits its own YAML", async ({ page }) => {
  const fake = await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true };
    cluster.yaml["apps/v1/deployments|demo/web"] =
      "kind: Deployment\nmetadata:\n  name: web\nspec:\n  template:\n    spec:\n      containers:\n      - name: web\n        image: nginx:1.27\n";
  });
  await openKind(page, "Deployments");
  await row(page, "web").click();
  await tagsButton(page, "web").click();
  await tagsBox(page, "web").getByRole("button", { name: "Use 1.29" }).click();
  await expect(panel(page).getByTestId("yaml-editor")).toContainText('image: "nginx:1.29"');
  expect(await fake.calls("cmdApplyResourceYaml")).toHaveLength(0);
});
