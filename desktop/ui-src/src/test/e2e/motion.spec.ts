import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { openApp, openKind, row, rows } from "./helpers";

// #619: one duration scale, menus and the palette enter like dialogs, and
// a live row whose status changes flashes once. The tests run with reduced
// motion (playwright.config.ts); the ones about motion turn it back on.

const menu = (page: Page) => page.getByTestId("context-menu");
const palette = (page: Page) => page.getByRole("dialog", { name: "Command palette" });

/** Record every row flash that starts, by row key, in `window.__flashes`. */
async function recordFlashes(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __flashes: string[] };
    w.__flashes = [];
    document.addEventListener(
      "animationstart",
      (e) => {
        if (!e.animationName.includes("row-flash")) return;
        w.__flashes.push((e.target as HTMLElement).closest<HTMLElement>("[data-key]")?.dataset.key ?? "?");
      },
      true,
    );
  });
}
const flashes = (page: Page) => page.evaluate(() => (window as unknown as { __flashes: string[] }).__flashes);
/** Rows whose flash element holds the attribute that plays it. */
const flashing = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".flash[data-flash]")].map(
      (el) => el.closest<HTMLElement>("[data-key]")?.dataset.key ?? "?",
    ),
  );
/** A moment for a flash that should not come to show up anyway. */
const quiet = (page: Page) => page.waitForTimeout(300);

test("the duration scale is one set of tokens", async ({ page }) => {
  await openApp(page);
  const tokens = await page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    return ["--dur-1", "--dur-2", "--dur-3", "--dur-data"].map((t) => s.getPropertyValue(t).trim());
  });
  expect(tokens).toEqual(["120ms", "180ms", "220ms", "600ms"]);
});

test("the context menu and the palette are static under reduced motion", async ({ page }) => {
  await openApp(page);
  await openKind(page, "Pods");
  await row(page, "web-1").click({ button: "right" });
  await expect(menu(page)).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toHaveCSS("animation-name", "none");
});

test("the context menu, the row ⋮ menu and the palette enter in 180 ms with motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page);
  await openKind(page, "Pods");

  await row(page, "web-1").click({ button: "right" });
  await expect(menu(page)).toHaveCSS("animation-duration", "0.18s");
  expect(await menu(page).evaluate((m) => getComputedStyle(m).animationName)).toMatch(/menu-in/);
  // From the pointer: the origin is inside the menu, at its top left here.
  const origin = await menu(page).evaluate((m) => getComputedStyle(m).transformOrigin);
  expect(origin).toMatch(/^\d+(\.\d+)?px \d+(\.\d+)?px/);
  await page.keyboard.press("Escape");

  await row(page, "web-1").hover();
  await row(page, "web-1").getByTestId("row-menu").click();
  await expect(menu(page)).toHaveCSS("animation-duration", "0.18s");
  await page.keyboard.press("Escape");

  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toHaveCSS("animation-duration", "0.18s");
  expect(await palette(page).evaluate((p) => getComputedStyle(p).animationName)).toMatch(/palette-in/);
  // Dialogs keep their own, longer enter.
  await page.keyboard.press("Escape");
});

test("a row whose status changes flashes once; same status, sort and filter do not", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const fake = await openApp(page);
  await recordFlashes(page);
  await openKind(page, "Pods");
  await expect(rows(page)).toHaveCount(5);
  // The first load is no change.
  await quiet(page);
  expect(await flashes(page)).toEqual([]);

  // Running -> CrashLoopBackOff: that row, once.
  await fake.emitWatchBatch({ applied: [fake.podRow("demo", "web-1", "CrashLoopBackOff", "1", "CrashLoopBackOff")] });
  await expect(row(page, "web-1").getByRole("gridcell", { name: "CrashLoopBackOff" })).toBeVisible();
  await expect.poll(() => flashes(page)).toEqual(["demo/web-1"]);
  // It ends and takes its attribute back.
  await expect.poll(() => flashing(page)).toEqual([]);

  // Only a count changed (restarts), as a resync or an age tick would: nothing.
  await fake.emitWatchBatch({ applied: [fake.podRow("demo", "web-2", "Running", "4")] });
  await quiet(page);
  // Again within 5 s: not again.
  await fake.emitWatchBatch({ applied: [fake.podRow("demo", "web-1", "Running")] });
  await quiet(page);
  expect(await flashes(page)).toEqual(["demo/web-1"]);

  // Sorting and filtering move rows without changing them.
  await page.getByRole("columnheader", { name: "Name", exact: true }).click();
  await page.getByRole("searchbox", { name: "Filter" }).fill("web");
  await expect(rows(page)).toHaveCount(2);
  await quiet(page);
  expect(await flashes(page)).toEqual(["demo/web-1"]);
});

test("a row scrolled out of view does not flash, then or later", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const fake = await openApp(page);
  await recordFlashes(page);
  await openKind(page, "Pods");
  await expect(rows(page)).toHaveCount(5);
  const many = Array.from({ length: 200 }, (_, i) => fake.podRow("demo", `pod-${String(i).padStart(3, "0")}`));
  await fake.emitWatchBatch({ snapshot: true, applied: many });
  await expect(page.getByText("200 of 200 items")).toBeVisible();

  await fake.emitWatchBatch({
    applied: [fake.podRow("demo", "pod-150", "Failed", "0", "Failed"), fake.podRow("demo", "pod-001", "Pending", "0", "Pending")],
  });
  await expect.poll(() => flashes(page)).toEqual(["demo/pod-001"]);
  await page.locator(".table .scroller").evaluate((el) => (el.scrollTop = 28 * 140));
  await expect(row(page, "pod-150")).toBeVisible();
  await quiet(page);
  expect(await flashes(page)).toEqual(["demo/pod-001"]);
});

test("under reduced motion a status change does not flash", async ({ page }) => {
  const fake = await openApp(page);
  await recordFlashes(page);
  await openKind(page, "Pods");
  await expect(rows(page)).toHaveCount(5);
  await fake.emitWatchBatch({ applied: [fake.podRow("demo", "web-1", "CrashLoopBackOff", "1", "CrashLoopBackOff")] });
  await expect(row(page, "web-1").getByRole("gridcell", { name: "CrashLoopBackOff" })).toBeVisible();
  await quiet(page);
  expect(await flashes(page)).toEqual([]);
  expect(await flashing(page)).toEqual([]);
  // Nothing new for a screen reader either: the flash is hidden from it.
  await expect(row(page, "web-1").locator(".flash")).toHaveAttribute("aria-hidden", "true");
});

test("the calm horizon is drawn once per session, not on every visit", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const fake = await openApp(page);
  const calm = () =>
    fake.emitOverview({
      pods: {
        namespace: null,
        total: 3,
        running: 3,
        pending: 0,
        succeeded: 0,
        failed: 0,
        waiting_errors: 0,
        by_namespace: [["demo", 3]],
        problems: [],
        problems_total: 0,
        groups: [],
        groups_total: 0,
      },
      events: { namespace: null, items: [] },
    });
  await calm();
  // Both empty states of the first Overview: drawn, in --dur-data at most.
  await expect(page.locator(".calm-water.drawn")).toHaveCount(2);
  const longest = await page.evaluate(() =>
    Math.max(
      ...[...document.querySelectorAll(".calm-water *")].map((el) => {
        const s = getComputedStyle(el);
        return s.animationName === "none" ? 0 : parseFloat(s.animationDuration) + parseFloat(s.animationDelay);
      }),
    ),
  );
  expect(longest).toBeGreaterThan(0);
  expect(longest).toBeLessThanOrEqual(0.6);

  await openKind(page, "Pods");
  await expect(rows(page)).toHaveCount(5);
  await openKind(page, "Overview");
  await calm();
  await expect(page.locator(".calm-water")).toHaveCount(2);
  await expect(page.locator(".calm-water.drawn")).toHaveCount(0);
});
