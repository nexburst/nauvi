// Helpers: lib/tree.mjs (treeNode, nodeState, nodeText, expandCluster,
// waitNodeState), setTheme (lib/panels.mjs).
// Checks (#680): a cluster that cannot connect yet says why and that nauvi
// retries, instead of a silent "Connecting…", and the error goes once an
// attempt works, without a reload. Two contexts reach the test cluster
// through local TCP relays this file starts and stops: `qa-retry` (shown at
// start) and `qa-retry-bg` (in the background). Their relays are down at
// first, so every attempt is refused; then they come up.
//   1. The cluster shown: the banner (or the view's out-of-reach state) and
//      its tree node say "Cannot reach 127.0.0.1:<port>: connection
//      refused." and "Retrying (attempt N)…"; Retry now makes the next
//      attempt; once the relay is up, Retry now connects it: the note goes
//      and the kinds are listed.
//   2. A background cluster, expanded: its node says the same while it
//      retries, stays "connecting" (not "failed"), and connects once its
//      relay is up.
// Screenshots at 1280x800 in light and dark.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { ARTIFACTS, CONTEXT } from "../lib/app.mjs";
import { setTheme } from "../lib/panels.mjs";
import { appSession } from "../lib/qa.mjs";
import { expandCluster, nodeState, nodeText, treeNode, waitNodeState } from "../lib/tree.mjs";
import { resizeWindow } from "../lib/window.mjs";

const T = { timeout: 180_000 };
const SHOWN = "qa-retry";
const BG = "qa-retry-bg";

const real = JSON.parse(
  execFileSync("kubectl", ["config", "view", "--minify", "--flatten", "--context", CONTEXT, "-o", "json"], { encoding: "utf8" }),
);
const target = new URL(real.clusters[0].cluster.server);

/** A free local port (nothing listens on it once this returns). */
function freePort() {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** A TCP relay from 127.0.0.1:`port` to the test cluster's API server. */
function relay(port) {
  const sockets = new Set();
  const server = createServer((client) => {
    const upstream = connect(Number(target.port || 443), target.hostname);
    for (const s of [client, upstream]) {
      sockets.add(s);
      s.on("close", () => sockets.delete(s));
      s.on("error", () => s.destroy());
    }
    client.pipe(upstream).pipe(client);
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () =>
      resolve({
        close: () =>
          new Promise((done) => {
            for (const s of sockets) s.destroy();
            server.close(() => done());
          }),
      }),
    ),
  );
}

const ports = { [SHOWN]: await freePort(), [BG]: await freePort() };
const relays = {};

// The kind server's certificate names 127.0.0.1, so the relays need no
// change to the TLS settings.
const dir = mkdtempSync(join(tmpdir(), "nauvi-qa-retry-"));
const kubeconfig = join(dir, "kubeconfig");
writeFileSync(
  kubeconfig,
  JSON.stringify({
    apiVersion: "v1",
    kind: "Config",
    clusters: [SHOWN, BG].map((name) => ({
      name,
      cluster: { ...real.clusters[0].cluster, server: `https://127.0.0.1:${ports[name]}` },
    })),
    users: [{ name: "u", user: real.users[0].user }],
    contexts: [SHOWN, BG].map((name) => ({ name, context: { cluster: name, user: "u" } })),
    "current-context": SHOWN,
  }),
  { mode: 0o600 },
);

async function shots(app, label) {
  for (const theme of ["light", "dark"]) {
    await setTheme(app, theme);
    await app.shot(`${label}-${theme}`);
  }
  await setTheme(app, null);
}

/** The banner's text, or the view's out-of-reach state's ("" without either). */
const bannerText = (app) =>
  app.js(`return (document.querySelector('[data-testid="connect-banner"]') ?? document.querySelector('[data-testid="out-of-reach"]'))?.innerText ?? ""`);

/** Scroll node `id` into the middle of the sidebar, for the screenshots. */
const scrollTo = (app, id) =>
  app.js(`document.querySelector(arguments[0])?.scrollIntoView({ block: "center" })`, treeNode(id));

/** Click node `id`'s Retry now. */
const retryNow = (app, id) =>
  app.js(`document.querySelector(arguments[0] + ' [data-testid="connect-retry-now"]')?.click()`, treeNode(id));

/** The attempt number the node says comes next (0 without one). */
async function attemptOf(app, id) {
  const m = /Retrying \(attempt (\d+)\)/.exec(await nodeText(app, id));
  return m ? Number(m[1]) : 0;
}

describe("connect errors while retrying", { timeout: 10 * 60_000 }, () => {
  after(async () => {
    for (const r of Object.values(relays)) await r.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const s = appSession("connect-retry", { kubeconfig });

  it("the cluster shown says why it cannot connect, and that it retries", T, async () => {
    const { app } = s;
    await resizeWindow(app, 1280, 800);
    const where = `Cannot reach 127.0.0.1:${ports[SHOWN]}: connection refused.`;
    await app.waitFor(async () => (await nodeText(app, SHOWN)).includes(where), {
      timeout: 60_000,
      message: "the shown node's reason",
    });
    const text = await nodeText(app, SHOWN);
    console.log(`node: ${JSON.stringify(text)}`);
    assert.match(text, /Retrying \(attempt \d+\)…/);
    // The views start together, but a failure stands for the calls right
    // after it: one attempt per round, not one per view (#680). The first
    // round, and maybe the first retry 5 s later.
    const first = await attemptOf(app, SHOWN);
    assert.ok(first >= 2 && first <= 3, `attempt ${first} shortly after start`);
    await app.waitFor(async () => /Retrying \(attempt \d+\)…|refused/i.test(await bannerText(app)), {
      message: "the banner or the out-of-reach state",
    });
    console.log(`banner: ${JSON.stringify(await bannerText(app))}`);
    await shots(app, "shown-retrying");

    // Retry now makes another attempt at once.
    const before = await attemptOf(app, SHOWN);
    await retryNow(app, SHOWN);
    await app.waitFor(async () => (await attemptOf(app, SHOWN)) > before, { message: "the next attempt" });
    await app.settle();
    const now = await attemptOf(app, SHOWN);
    assert.ok(now <= before + 2, `Retry now made one attempt (attempt ${before} -> ${now})`);
  });

  it("once the cluster answers, Retry now connects it and the error goes", T, async () => {
    const { app } = s;
    relays[SHOWN] = await relay(ports[SHOWN]);
    await retryNow(app, SHOWN);
    await app.waitFor(async () => !(await nodeText(app, SHOWN)).includes("Retrying"), {
      timeout: 60_000,
      message: "the note gone",
    });
    await app.waitFor(async () => (await app.statusText()) === "Live", { timeout: 60_000, message: "Live" });
    await app.waitFor(async () => (await nodeText(app, SHOWN)).includes("Pods"), { message: "the kinds listed" });
    assert.equal(await app.js(`return document.querySelectorAll('[data-testid="connect-banner"]').length`), 0);
    await shots(app, "shown-connected");
  });

  it("a background cluster stays connecting with its reason until it answers", T, async () => {
    const { app } = s;
    await expandCluster(app, BG);
    const where = `Cannot reach 127.0.0.1:${ports[BG]}: connection refused.`;
    await app.waitFor(async () => (await nodeText(app, BG)).includes(where), { message: "the background node's reason" });
    assert.equal(await nodeState(app, BG), "connecting");
    assert.match(await nodeText(app, BG), /Retrying \(attempt 2\)…/);
    await scrollTo(app, BG);
    await shots(app, "background-retrying");

    relays[BG] = await relay(ports[BG]);
    await retryNow(app, BG);
    await waitNodeState(app, BG, "connected");
    assert.ok(!(await nodeText(app, BG)).includes("Cannot reach"), "the reason is gone");
    await scrollTo(app, BG);
    await shots(app, "background-connected");
  });

  it("logs every failed attempt with the context, the server and the attempt", T, async () => {
    const log = readFileSync(join(ARTIFACTS, "connect-retry-app.log"), "utf8");
    const lines = log.split("\n").filter((l) => l.includes("connect attempt failed"));
    console.log(lines.slice(0, 3).join("\n"));
    const line = lines.find((l) => l.includes(SHOWN));
    assert.ok(line, "a failed attempt of the shown cluster is logged");
    assert.match(line, new RegExp(`127\\.0\\.0\\.1:${ports[SHOWN]}`));
    assert.match(line, /attempt=\d+/);
    assert.match(line, /Connection refused/i);
  });
});
