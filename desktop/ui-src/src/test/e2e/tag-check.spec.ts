// "Check for updates" on the lists (#648): one click asks each distinct
// image of the rows shown once, after a prompt that names every host; the
// Image column then shows a badge per row, coloured by step, and a
// registry that fails is a quiet "?" in its row. The Workloads overview
// says what the last check found, and only after one ran.

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { TagReport } from "../../lib/bindings";
import { openApp, openKind, row } from "./helpers";

const checkButton = (page: Page) => page.getByTestId("check-updates").getByRole("button", { name: "Check for updates" });
const consent = (page: Page) => page.getByTestId("tag-consent");
const badge = (page: Page, name: string) => row(page, name).getByTestId("tag-badge");

/** Runs in the page: a report with newer tags in the given steps. */
function setReports(cluster: { registryTags?: Record<string, TagReport | string> }) {
  const none = { tags: [], more: 0 };
  const tags = (...t: string[]) => ({ tags: t.map((tag) => ({ tag, updated: "" })), more: 0 });
  const base = (image: string, tag: string): TagReport => ({
    image,
    registry: image.split("/")[0],
    repository: image.split("/").slice(1).join("/").split(":")[0],
    tag,
    version: tag.replace(/^v/, ""),
    variant: "",
    patch: none,
    minor: none,
    major: none,
    other: none,
    tag_count: 9,
    truncated: false,
    state: "unknown",
    registry_digest: "",
    running_digest: "",
    fetched_at: 0,
  });
  cluster.registryTags = {
    "ghcr.io/shop/web:1.4.2": { ...base("ghcr.io/shop/web:1.4.2", "1.4.2"), patch: tags("1.4.5", "1.4.3"), minor: tags("1.6.0") },
    "docker.io/envoyproxy/envoy:v1.31.0": { ...base("docker.io/envoyproxy/envoy:v1.31.0", "v1.31.0"), minor: tags("v1.32.1") },
    "docker.io/library/mongo:7.0.1": { ...base("docker.io/library/mongo:7.0.1", "7.0.1"), major: tags("8.0.3") },
    "docker.io/library/busybox": "Docker Hub limits how often it answers (429 Too Many Requests). Try again later.",
  };
}

test("asks for consent naming every host, then badges each row by step", async ({ page }) => {
  const fake = await openApp(page, setReports);
  await openKind(page, "Pods");
  await expect(row(page, "web-1")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Image" })).toHaveCount(0);

  await checkButton(page).click();
  // Every registry is named before any is asked (the list has every
  // namespace: coredns too).
  await expect(consent(page)).toContainText("This asks these 3 registries for their tags, from your computer:");
  await expect(consent(page).getByRole("listitem")).toHaveText(["Docker Hub", "ghcr.io", "registry.k8s.io"]);
  expect(await fake.calls("cmdRegistryTagsCheck")).toHaveLength(0);
  await consent(page).getByRole("button", { name: "Allow", exact: true }).click();
  await expect(consent(page)).toHaveCount(0);

  // The Image column is turned on to show the badges.
  await expect(page.getByRole("columnheader", { name: "Image" })).toBeVisible();
  await expect(badge(page, "web-1")).toHaveText("↑1.4.5");
  await expect(badge(page, "web-1")).toHaveAttribute("data-tone", "patch");
  await expect(badge(page, "db-0")).toHaveText("↑8.0.3");
  await expect(badge(page, "db-0")).toHaveAttribute("data-tone", "major");
  // A failed registry: a quiet "?" with the reason in the tooltip.
  await expect(badge(page, "crashed")).toHaveText("?");
  const cell = row(page, "crashed").locator('[data-col="image"]');
  await expect(cell).toHaveAttribute("title", /429 Too Many Requests/);
  const web = row(page, "web-1").locator('[data-col="image"]');
  await expect(web).toHaveAttribute("title", /web:1\.4\.2: newer patch 1\.4\.5, 1\.4\.3; minor 1\.6\.0/);
  await expect(web).toHaveAttribute("title", /envoy:v1\.31\.0: newer minor v1\.32\.1/);

  // Each distinct image asked once: web-1 and web-2 share theirs, the
  // digests of the pods are not part of the look-up.
  const call = await fake.lastCall("cmdRegistryTagsCheck");
  const images = call.images as string[];
  expect(images).toHaveLength(new Set(images).size);
  expect(images).toContain("ghcr.io/shop/web:1.4.2");
  expect(images.some((i) => i.includes("@sha256"))).toBe(false);
  expect(await fake.lastCall("cmdRegistryTagsAllow")).toEqual(expect.objectContaining({ hosts: ["docker.io", "ghcr.io", "registry.k8s.io"] }));
  await expect(page.getByTestId("check-note")).toContainText("could not be checked");
  // No toast per image.
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(fake.errors).toEqual([]);
});

test("Cancel asks nothing; with the setting on there is no prompt", async ({ page }) => {
  const fake = await openApp(page, setReports);
  await openKind(page, "Pods");
  await checkButton(page).click();
  await consent(page).getByRole("button", { name: "Cancel" }).click();
  await expect(consent(page)).toHaveCount(0);
  expect(await fake.calls("cmdRegistryTagsCheck")).toHaveLength(0);
  await expect(page.getByTestId("tag-badge")).toHaveCount(0);

  // Always allow turns the setting on: the next check asks nothing first.
  await checkButton(page).click();
  await consent(page).getByRole("button", { name: "Always allow any registry" }).click();
  await expect(badge(page, "web-1")).toBeVisible();
  const saved = await fake.calls("cmdUpdateSettings");
  expect(saved.some((c) => (c.patch as { registry_tags?: boolean }).registry_tags === true)).toBe(true);
  await page.getByTestId("check-updates").getByRole("button", { name: "Check again" }).click();
  await expect.poll(async () => (await fake.calls("cmdRegistryTagsCheck")).length).toBe(2);
  expect((await fake.lastCall("cmdRegistryTagsCheck")).refresh).toBe(true);
  await expect(consent(page)).toHaveCount(0);
});

test("the Deployments list and the Workloads overview line", async ({ page }) => {
  await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true };
    const none = { tags: [], more: 0 };
    cluster.registryTags = {
      "ghcr.io/shop/web:1.4.2": {
        image: "ghcr.io/shop/web:1.4.2",
        registry: "ghcr.io",
        repository: "shop/web",
        tag: "1.4.2",
        version: "1.4.2",
        variant: "",
        patch: { tags: [{ tag: "1.4.5", updated: "" }], more: 0 },
        minor: none,
        major: none,
        other: none,
        tag_count: 4,
        truncated: false,
        state: "unknown",
        registry_digest: "",
        running_digest: "",
        fetched_at: 0,
      },
    };
  });
  const overview = async () => {
    await page.getByRole("navigation").getByRole("button", { name: "Workloads overview" }).click();
    await expect(page.getByTestId("workloads-overview")).toBeVisible();
  };
  // Never at start-up: nothing was checked.
  await overview();
  await expect(page.getByTestId("tag-updates-line")).toHaveCount(0);

  await openKind(page, "Deployments");
  await checkButton(page).click();
  await expect(badge(page, "web")).toHaveText("↑1.4.5");
  // `api` has no image: no badge.
  await expect(badge(page, "api")).toHaveCount(0);

  await overview();
  await expect(page.getByTestId("tag-updates-line")).toContainText("1 workload has newer patch tags");
});

test("the Check button is only on Pods and the workload lists", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Deployments");
  await expect(page.getByTestId("check-updates")).toBeVisible();
  await openKind(page, "Nodes");
  await expect(page.getByTestId("check-updates")).toHaveCount(0);
});

test("only a table that shows badges keeps its Image column from shrinking (#656)", async ({ page }) => {
  await openApp(page, (cluster) => {
    cluster.settings = { ...cluster.settings, registry_tags: true };
    cluster.settings.kinds["v1/pods"] = {
      sort_key: "",
      sort_desc: false,
      hidden: [],
      shown: ["image"],
      widths: {},
      order: [],
      custom: [],
    };
    // A long image no check asks about, so its cell is cut in a narrow window.
    const coredns = cluster.rows["v1/pods"].find((r) => r.name === "coredns-1")!;
    const at = coredns.cells.findIndex((c) => c.startsWith("coredns:"));
    coredns.cells[at] =
      "registry.k8s.io/coredns/coredns-with-a-long-name:v1.11.3\nregistry.k8s.io/coredns/coredns-with-a-long-name:v1.11.3";
    const none = { tags: [], more: 0 };
    cluster.registryTags = {
      "ghcr.io/shop/web:1.4.2": {
        image: "ghcr.io/shop/web:1.4.2",
        registry: "ghcr.io",
        repository: "shop/web",
        tag: "1.4.2",
        version: "1.4.2",
        variant: "",
        patch: { tags: [{ tag: "1.4.5", updated: "" }], more: 0 },
        minor: none,
        major: none,
        other: none,
        tag_count: 4,
        truncated: false,
        state: "unknown",
        registry_digest: "",
        running_digest: "",
        fetched_at: 0,
      },
    };
  });
  await page.setViewportSize({ width: 900, height: 800 });
  const filter = page.getByRole("searchbox", { name: "Filter" });
  const imageWidth = async () => (await page.getByRole("columnheader", { name: /^Image/ }).boundingBox())!.width;
  // The widths follow the rows at most every 300 ms: read once they stay.
  const settled = async () => {
    let last = -1;
    await expect
      .poll(
        async () => {
          const w = await imageWidth();
          const same = w === last;
          last = w;
          return same;
        },
        { intervals: [500] },
      )
      .toBe(true);
    return last;
  };
  await openKind(page, "Pods");
  await filter.fill("coredns");
  await expect(row(page, "web-1")).toHaveCount(0);
  await expect(row(page, "coredns-1")).toBeVisible();
  const before = await settled();
  expect(before).toBeLessThan(360);

  // A check of the Deployments badges their table only.
  await openKind(page, "Deployments");
  await filter.fill("");
  await checkButton(page).click();
  await expect(badge(page, "web")).toHaveText("↑1.4.5");

  // The pods without a badge: their Image column still gives way.
  await openKind(page, "Pods");
  await filter.fill("coredns");
  await expect(row(page, "coredns-1")).toBeVisible();
  await expect(row(page, "coredns-1").getByTestId("tag-badge")).toHaveCount(0);
  expect(await settled()).toBeCloseTo(before, 0);
});

// Progress (#686): the button counts the images answered and a bar along
// its bottom edge grows with them; a failed image counts too, and each
// row's badge shows as soon as its image is answered.
/** `setReports`, the setting on, and 700 ms per image. One function: the
 *  init is sent to the page as its source text. */
const slowReports = new Function(
  "cluster",
  `(${setReports.toString()})(cluster);
   cluster.settings = { ...cluster.settings, registry_tags: true };
   cluster.registryTagsStepMs = 700;`,
) as (cluster: Parameters<typeof setReports>[0]) => void;

for (const [width, theme] of [
  [1280, "light"],
  [1280, "dark"],
  [700, "dark"],
] as const) {
  test(`a check shows its progress in the button at ${width} px (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    const fake = await openApp(page, slowReports);
    await openKind(page, "Pods");
    await expect(row(page, "web-1")).toBeVisible();
    await checkButton(page).click();

    const bar = page.getByTestId("check-progress");
    const button = page.getByTestId("check-updates").getByRole("button");
    await expect(page.getByRole("progressbar", { name: "Images checked" })).toBeVisible();
    await expect(bar).toHaveAttribute("aria-valuenow", "1");
    const total = Number(await bar.getAttribute("aria-valuemax"));
    expect(total).toBeGreaterThan(2);
    await expect(button).toHaveAttribute("aria-busy", "true");
    await expect(button).toHaveAttribute("title", new RegExp(`^Checked 1 of ${total} images, waiting for `));
    // The bar matches the count: a fraction of the button.
    const part = async () => {
      const [b, f] = await Promise.all([button.boundingBox(), bar.locator(".fill").boundingBox()]);
      return f!.width / b!.width;
    };
    await expect.poll(part).toBeGreaterThan(0.5 / total);
    expect(await part()).toBeLessThan(2.5 / total);
    if (width >= 720) {
      await expect(button).toHaveText(`Checking 1/${total}…`);
    } else {
      // The narrow toolbar keeps the icon only, and the bar.
      await expect(button.locator(".label")).toBeHidden();
      expect((await bar.boundingBox())!.width).toBeGreaterThan(10);
    }
    // Answered images get their badge before the check ends.
    await expect(page.getByTestId("tag-badge").first()).toBeVisible();
    await page
      .getByTestId("check-updates")
      .screenshot({ path: test.info().outputPath(`check-progress-${width}-${theme}.png`) });

    await expect(bar).toHaveAttribute("aria-valuenow", "2");
    if (width >= 720) await expect(button).toHaveText(`Checking 2/${total}…`);

    // At the end the bar goes; every image counted, the failed one too.
    await expect(bar).toHaveCount(0, { timeout: 700 * total + 5000 });
    await expect(page.getByTestId("check-note")).toHaveText(`Checked ${total} images, 1 could not be checked`);
    await expect(button).toHaveAttribute("aria-busy", "false");
    expect(fake.errors).toEqual([]);
  });
}
