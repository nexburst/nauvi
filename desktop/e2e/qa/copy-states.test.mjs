// Copy and states (#618), at 1280x800 in both themes:
// - an unreachable cluster (a context at 127.0.0.1:1): the Overview says
//   "Can't reach qa-unreachable", the cause in plain words and what to check,
//   offers Retry now and Cluster settings, and shows the raw error in one
//   details line; no banner on top of it, no backticks anywhere, and the
//   problem pill is a disabled "— problem pods"
// - a first run with kind: the welcome screen leads with "Connected to …"
//   (never "Pick a cluster" while the cluster is connected), and the
//   sidebar has one entry labelled "Overview" (the other is "Workloads
//   overview")
// - a first run on the unreachable cluster: the welcome says it cannot
//   reach it, not that it is connected

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { By } from "selenium-webdriver";
import { byTestId, CONTEXT } from "../lib/app.mjs";
import { appSession, unreachableKubeconfig, waitLive } from "../lib/qa.mjs";
import { setTheme } from "../lib/theme.mjs";
import { resizeWindow } from "../lib/window.mjs";

const T = { timeout: 180_000 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function bothThemes(app, label) {
  for (const theme of ["light", "dark"]) {
    await setTheme(app, theme);
    await sleep(400);
    await app.shot(`${label}-${theme}`);
  }
  await setTheme(app, null);
}

const textOf = (app, testid) =>
  app.js(`return document.querySelector('[data-testid="${testid}"]')?.innerText ?? ""`);

describe("the unreachable state says what failed (#618)", { timeout: 6 * 60_000 }, () => {
  const s = appSession("copy-states-unreachable", { kubeconfig: unreachableKubeconfig() });

  it("names the cluster, the cause and the next step, centred, with the raw error below", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    const title = await app.waitFor(async () => (await textOf(app, "out-of-reach-title")) || null, {
      timeout: 90_000,
      message: "the out-of-reach state",
    });
    const cause = await textOf(app, "out-of-reach-cause");
    const detail = await textOf(app, "out-of-reach-detail");
    console.log(`title: ${title}\ncause: ${cause}\ndetail: ${detail}`);
    assert.equal(title, "Can't reach qa-unreachable");
    assert.match(cause, /127\.0\.0\.1:1\b/, "the cause names the address");
    assert.match(cause, /\?$/, "and what to check");
    assert.match(detail, /Cannot reach the cluster for qa-unreachable/);
    const page = await app.js("return document.body.innerText");
    assert.doesNotMatch(page, /`/, "no backticks in the UI");
    assert.doesNotMatch(await textOf(app, "out-of-reach"), /banner/i, "nothing points elsewhere");
    assert.equal(await app.js("return document.querySelectorAll('.banner').length"), 0, "no banner over it");
    const pill = await app.js(`const b = document.querySelector('[data-testid="watch-dial"]');
      return { text: b.innerText.trim(), disabled: b.disabled };`);
    assert.deepEqual(pill, { text: "— problem pods", disabled: true });
    // Centred, at most 520 px wide.
    const geo = await app.js(`const r = document.querySelector('[data-testid="out-of-reach"]').getBoundingClientRect();
      const v = document.querySelector('.view').getBoundingClientRect();
      return { width: r.width, off: Math.abs(r.left + r.width / 2 - (v.left + v.width / 2)) };`);
    console.log(`geometry: ${JSON.stringify(geo)}`);
    assert.ok(geo.width <= 520, "at most 520 px wide");
    assert.ok(geo.off < 4, "centred in the view");
    await bothThemes(app, "unreachable");
  });

  it("Cluster settings opens this cluster's settings; Retry now tries again", T, async () => {
    const { app } = s;
    await (await app.find(byTestId("out-of-reach-settings"))).click();
    const dialog = await app.find(byTestId("cluster-settings"));
    assert.match(await app.js("return arguments[0].innerText", dialog), /qa-unreachable/);
    await app.shot("cluster-settings");
    await app.js(`document.querySelector('[data-testid="cluster-settings"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await app.waitFor(async () => (await app.driver.findElements(byTestId("cluster-settings"))).length === 0, {
      message: "the settings closed",
    });
    await (await app.find(byTestId("retry-now"))).click();
    // It tries again, and fails again: the state comes back.
    await app.waitFor(async () => (await textOf(app, "out-of-reach-title")) === "Can't reach qa-unreachable" || null, {
      timeout: 60_000,
      message: "the state again after Retry now",
    });
  });
});

describe("a first run with kind leads with the connection (#618)", { timeout: 6 * 60_000 }, () => {
  const s = appSession("copy-states-welcome", { firstRun: true });

  it("says Connected to the cluster, never Pick a cluster, with one Overview in the sidebar", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    await app.find(byTestId("welcome"), { timeout: 60_000 });
    await waitLive(app);
    const heading = await app.waitFor(
      async () => {
        const h = await app.js(`return document.querySelector('[data-testid="welcome"] h2')?.innerText ?? ""`);
        return h.startsWith("Connected to") ? h : null;
      },
      { timeout: 30_000, message: "Connected to … on the welcome" },
    );
    console.log(`welcome: ${await textOf(app, "welcome")}`);
    assert.equal(heading, `Connected to ${CONTEXT}`);
    assert.doesNotMatch(await textOf(app, "welcome"), /Pick a cluster/);
    const labels = await app.js(
      `return Array.from(document.querySelectorAll('[data-testid="sidebar-kinds"] button .label'), (l) => l.innerText.trim())`,
    );
    assert.equal(labels.filter((l) => l === "Overview").length, 1, `one "Overview": ${labels.join(", ")}`);
    assert.ok(labels.includes("Workloads overview"), "the Workloads overview by its name");
    await bothThemes(app, "welcome-connected");
    await (await app.find(byTestId("welcome-open-overview"))).click();
    await app.find(By.css(".overview"));
  });
});

describe("a first run on an unreachable cluster says so (#618)", { timeout: 6 * 60_000 }, () => {
  const s = appSession("copy-states-welcome-unreachable", { kubeconfig: unreachableKubeconfig(), firstRun: true });

  it("says it can't reach the cluster, not that it is connected", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    const heading = await app.waitFor(
      async () => {
        const h = await app.js(`return document.querySelector('[data-testid="welcome"] h2')?.innerText ?? ""`);
        return h.startsWith("Can't reach") ? h : null;
      },
      { timeout: 90_000, message: "Can't reach … on the welcome" },
    );
    console.log(`welcome: ${await textOf(app, "welcome")}`);
    assert.equal(heading, "Can't reach qa-unreachable");
    assert.doesNotMatch(await textOf(app, "welcome"), /Connected to|Pick a cluster/);
    await bothThemes(app, "welcome-unreachable");
  });
});
