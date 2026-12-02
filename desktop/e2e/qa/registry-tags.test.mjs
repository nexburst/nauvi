// Available tags (#539): newer tags of a running image from its registry.
//
// A local HTTPS registry (its own test CA, through the debug-only
// NAUVI_REGISTRY_TEST_CA) speaks the OCI distribution API with the
// anonymous token flow and `Link` pages, and stands in for Docker Hub
// (NAUVI_REGISTRY_TEST_DOCKER_HUB) and its tag-date API: nothing reaches the
// real Docker Hub. The pods run busybox:1.36 and 1.37 (loaded in the kind
// nodes). A second pod names a private repository on the same registry,
// which needs the login in a docker config of the profile's own
// (DOCKER_CONFIG): two of its containers pin a digest, one that the
// registry's tag no longer points to (pushed again) and one that it still
// does, and one names a port where nothing listens. (Pinned digests, not
// imageIDs: images loaded with `kind load` have no registry digest in their
// imageID, and then nauvi rightly says nothing about the tag.)
// Checks: the button is there with the setting off, and nothing is asked
// before the click; the first click asks inline, naming the host (Cancel
// asks nothing, Allow is for this run, Always allow turns the setting on,
// #648); grouping newer minor / major with the variant kept; the repushed
// tag; the cache; the private registry's token asked with the docker
// credentials, which go nowhere else; a plain error for a registry it
// cannot reach; the workload panel; "Use <tag>" opens the Deployment's YAML
// with the image changed and applies nothing (#648), and Keep editing at
// the discard prompt it brings up drops that edit (#656); "Check for updates" on
// the Pods list names every host before asking any, asks each distinct
// image once and badges the rows by step, a failed registry a quiet "?"
// (#648); the Workloads overview's line after it; light and dark theme;
// "Check again" against a slow registry counts the images answered in the
// button, with a bar along its edge, also in the narrow toolbar (#686);
// "Check for updates when a list opens" (#685): disabled while Always allow
// is off, opening Deployments badges its rows from the cache without a
// click, and a new pod's image is the only one asked when Pods opens.
// Needs openssl (for the test certificates); skipped without it.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { By, Key } from "selenium-webdriver";
import { byTestId } from "../lib/app.mjs";
import { deleteNamespace, kubectl, podNames, tempNamespace, waitPodReady } from "../lib/cluster.mjs";
import { panelText, panelTitle, setTheme } from "../lib/panels.mjs";
import { createProfile } from "../lib/profile.mjs";
import { resizeWindow } from "../lib/window.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { answerDiscard, editor, editorValue, setEditorValue, waitDiscardDialog } from "./area-2-helpers.mjs";

const T = { timeout: 180_000 };
const SKIP = spawnSync("openssl", ["version"]).status === 0 ? false : "needs openssl for the test certificates";

const dir = mkdtempSync(join(tmpdir(), "nauvi-qa-539-"));
const dockerDir = join(dir, "docker");
const REPUSHED = `sha256:${"f".repeat(64)}`;
const PINNED_OLD = `sha256:${"a".repeat(64)}`;
const SAME = `sha256:${"c".repeat(64)}`;
const USER = "qa-user";
const PASSWORD = "qa-539-secret";
const BASIC = `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString("base64")}`;

/** What the registry was asked: path, and whether it carried credentials. */
const served = { requests: [] };
let server;
let authority;

const HUB_PAGES = [
  ["1.35", "1.36", "1.36.0", "1.36.1", "musl"],
  ["1.37", "1.37.0", "1.38", "2.0", "latest", "1.37-musl", "1.36-uclibc"],
];
const PRIVATE_TAGS = ["7.0.1-jammy", "7.0.2-jammy", "7.0.3-jammy", "7.1.0-jammy", "8.0.0-jammy", "7.0.2-alpine", "jammy"];

function makeCerts() {
  const ossl = (...args) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
  ossl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2",
    "-subj", "/CN=nauvi QA 539 CA", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign");
  ossl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "server.key", "-out", "server.csr", "-subj", "/CN=127.0.0.1");
  writeFileSync(join(dir, "ext.cnf"), "subjectAltName=IP:127.0.0.1\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n");
  ossl("x509", "-req", "-in", "server.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "server.pem",
    "-days", "2", "-extfile", "ext.cnf");
}

function handle(req, res) {
  // A slow registry (#686), so a check is seen in progress.
  if (served.delayMs) return void setTimeout(() => answerRequest(req, res), served.delayMs);
  answerRequest(req, res);
}

function answerRequest(req, res) {
  const url = new URL(req.url, `https://${authority}`);
  served.requests.push({ method: req.method, path: url.pathname, query: url.search, auth: req.headers.authorization ?? "" });
  const json = (status, body, headers = {}) =>
    res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
  const challenge = { "www-authenticate": `Bearer realm="https://${authority}/token",service="qa-registry"` };

  if (url.pathname === "/token") {
    const scope = url.searchParams.get("scope") ?? "";
    if (scope === "repository:qa/private:pull") {
      if (req.headers.authorization !== BASIC) return json(401, { errors: [{ code: "UNAUTHORIZED" }] });
      return json(200, { token: "token-private" });
    }
    return json(200, { token: `token-${scope.split(":")[1]?.replaceAll("/", "-")}` });
  }
  if (url.pathname.startsWith("/v2/namespaces/library/repositories/busybox/tags")) {
    return json(200, {
      next: null,
      results: [
        { name: "2.0", last_updated: "2026-11-02T08:00:00.000000Z" },
        { name: "1.38", last_updated: "2026-10-12T08:00:00.000000Z" },
        { name: "1.37", last_updated: "2026-06-01T08:00:00.000000Z" },
      ],
    });
  }
  const m = url.pathname.match(/^\/v2\/(library\/busybox|qa\/private)\/(tags\/list|manifests\/([^/]+))$/);
  if (!m) return json(404, { errors: [{ code: "NAME_UNKNOWN" }] });
  const repo = m[1];
  const want = repo === "qa/private" ? "Bearer token-private" : "Bearer token-library-busybox";
  if (req.headers.authorization !== want) return json(401, { errors: [{ code: "UNAUTHORIZED" }] }, challenge);
  if (m[2] === "tags/list") {
    if (repo === "qa/private") return json(200, { name: repo, tags: PRIVATE_TAGS });
    const page = url.searchParams.get("last") ? 1 : 0;
    const link = page === 0 ? { link: `</v2/${repo}/tags/list?last=musl&n=5>; rel="next"` } : {};
    return json(200, { name: repo, tags: HUB_PAGES[page] }, link);
  }
  const tag = m[3];
  const digests = { "library/busybox": { "1.36": REPUSHED }, "qa/private": { "7.0.1-jammy": REPUSHED, "7.0.2-jammy": SAME } };
  const digest = digests[repo][tag] ?? "";
  if (!digest) return res.writeHead(404).end();
  res.writeHead(200, { "docker-content-digest": digest, "content-type": "application/vnd.oci.image.index.v1+json" }).end();
}

async function startServer() {
  makeCerts();
  server = createServer({ key: readFileSync(join(dir, "server.key")), cert: readFileSync(join(dir, "server.pem")) }, handle);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  authority = `127.0.0.1:${server.address().port}`;
  mkdirSync(dockerDir, { recursive: true });
  writeFileSync(
    join(dockerDir, "config.json"),
    JSON.stringify({ auths: { [authority]: { auth: Buffer.from(`${USER}:${PASSWORD}`).toString("base64") } } }),
  );
}

const fixtures = (registry) => `
apiVersion: v1
kind: Pod
metadata:
  name: qa-tags
spec:
  terminationGracePeriodSeconds: 0
  containers:
    - name: old
      image: busybox:1.36
      imagePullPolicy: IfNotPresent
      command: ["sleep", "3600"]
    - name: current
      image: busybox:1.37
      imagePullPolicy: IfNotPresent
      command: ["sleep", "3600"]
---
apiVersion: v1
kind: Pod
metadata:
  name: qa-private
spec:
  terminationGracePeriodSeconds: 0
  containers:
    - name: app
      image: ${registry}/qa/private:7.0.1-jammy
    - name: pinned
      image: ${registry}/qa/private:7.0.1-jammy@${PINNED_OLD}
    - name: same
      image: ${registry}/qa/private:7.0.2-jammy@${SAME}
    - name: nowhere
      image: 127.0.0.1:1/qa/gone:1.0
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: qa-deploy
spec:
  replicas: 1
  selector: { matchLabels: { app: qa-deploy } }
  template:
    metadata: { labels: { app: qa-deploy } }
    spec:
      terminationGracePeriodSeconds: 0
      containers:
        - name: web
          image: busybox:1.36
          imagePullPolicy: IfNotPresent
          command: ["sleep", "3600"]
`;

const profile = createProfile();
let ns;

/** The text of the Available tags box of `container` (in the open panel). */
const boxText = (app, container) =>
  app.js(
    `return document.querySelector('[data-testid="detail-panel"] [role="region"][aria-label="Available tags of ' + arguments[0] + '"]')?.innerText ?? ""`,
    container,
  );

async function clickTags(app, container) {
  const b = await app.find(By.css(`[data-testid="detail-panel"] button[aria-label="Available tags of ${container}"]`));
  await app.js("arguments[0].scrollIntoView({ block: 'center' })", b);
  await b.click();
}

/** Wait until the box of `container` has an answer (not "Asking…"). */
const answer = (app, container) =>
  app.waitFor(
    async () => {
      const t = await boxText(app, container);
      return t && !t.startsWith("Asking") ? t : null;
    },
    { timeout: 60_000, message: `the available tags of ${container}` },
  );

/** Bring `container`'s box into the middle of the panel for the screenshot
 *  (the panel's sticky header would cover a box scrolled to its top). */
const showBox = (app, container) =>
  app.js(
    `document.querySelector('[data-testid="detail-panel"] [aria-label="Available tags of ' + arguments[0] + '"]')?.scrollIntoView({ block: "center" })`,
    container,
  );

const registryRequests = () => served.requests.filter((r) => r.path.startsWith("/v2/") || r.path === "/token");

/** The inline consent prompt's text (in the panel, or under the toolbar). */
const consentText = (app) => app.js(`return document.querySelector('[data-testid="tag-consent"]')?.innerText ?? ""`);

/** Click a button of the consent prompt by its text. */
const consentButton = async (app, text) =>
  (await app.find(By.xpath(`//*[@data-testid='tag-consent']//button[normalize-space()='${text}']`))).click();

/** The badge text of each row of the table, by pod name. */
const badges = (app) =>
  app.js(`return Object.fromEntries(Array.from(document.querySelectorAll('[data-testid="resource-row"]'), (r) => {
    const c = r.querySelectorAll('[role="gridcell"]');
    const b = r.querySelector('[data-testid="tag-badge"]');
    return [c[1]?.getAttribute("aria-label") ?? c[1]?.textContent.trim(), b ? b.textContent.trim() + "/" + b.dataset.tone : ""];
  }))`);

/** Image cells whose name is cut or whose badge is cut or clipped (#648):
 *  the column is fitted to the name and its badge. */
const cutImageCells = (app) =>
  app.js(`return Array.from(document.querySelectorAll('[data-testid="resource-row"] [data-col="image"]')).flatMap((cell) => {
    const name = cell.querySelector(".name");
    const badge = cell.querySelector('[data-testid="tag-badge"]');
    if (!name || !badge) return [];
    const out = [];
    if (name.scrollWidth > name.clientWidth + 1) out.push("name cut: " + name.textContent);
    if (badge.scrollWidth > badge.clientWidth + 1) out.push("badge cut: " + badge.textContent);
    if (badge.getBoundingClientRect().right > cell.getBoundingClientRect().right + 0.5) out.push("badge clipped: " + badge.textContent);
    return out;
  })`);

/** At `width` x 800 (768 below 1280): the badges whole, and a screenshot. */
async function badgesAt(app, width, label) {
  await resizeWindow(app, width, width < 1280 ? 768 : 800);
  // The columns are fitted again after a resize.
  const cut = await app.waitFor(
    async () => {
      const c = await cutImageCells(app);
      return c.length === 0 ? c : null;
    },
    { timeout: 5_000, message: "image cells whole" },
  ).catch(async () => cutImageCells(app));
  await app.shot(label);
  assert.deepEqual(cut, [], `the image and its badge whole at ${width} px`);
}

describe("available tags (#539)", { timeout: 15 * 60_000, skip: SKIP }, () => {
  before(async () => {
    await startServer();
    ns = tempNamespace("qa-tags", fixtures(authority));
    waitPodReady(ns, "qa-tags");
    const ids = JSON.parse(kubectl(["-n", ns, "get", "pod", "qa-tags", "-o", "jsonpath={.status.containerStatuses}"]));
    console.log(`imageIDs: ${ids.map((c) => `${c.name}=${c.imageID}`).join(" ")}`);
  });
  const s = appSession("registry-tags", async () => ({
    profile,
    env: {
      NAUVI_REGISTRY_TEST_CA: join(dir, "ca.pem"),
      NAUVI_REGISTRY_TEST_DOCKER_HUB: authority,
      DOCKER_CONFIG: dockerDir,
    },
  }));
  after(() => {
    server?.close();
    deleteNamespace(ns);
    rmSync(dir, { recursive: true, force: true });
    profile.remove();
  });

  it("shows the button with the setting off and asks nothing before the click", T, async () => {
    const { app } = s;
    await waitLive(app);
    await setTheme(app, "light");
    await app.openDetail("Pods", ns, "qa-tags");
    await app.waitFor(async () => (await panelText(app)).includes("busybox:1.37"), { message: "the containers" });
    await app.find(By.css('[data-testid="detail-panel"] button[aria-label="Available tags of old"]'));
    assert.notEqual(profile.settings()?.registry_tags, true);
    assert.deepEqual(served.requests, []);
  });

  it("the first click asks inline, naming the host; Cancel asks nothing", T, async () => {
    const { app } = s;
    await clickTags(app, "old");
    const text = await app.waitFor(async () => (await consentText(app)) || null, { message: "the consent prompt" });
    console.log(`consent: ${JSON.stringify(text)}`);
    assert.match(text, /This asks Docker Hub for its tags, from your computer\./);
    assert.match(text, /Allow\s+Always allow any registry\s+Cancel/);
    assert.deepEqual(served.requests, [], "nothing is asked before an answer");
    await app.js(`document.querySelector('[data-testid="tag-consent"]')?.scrollIntoView({ block: "center" })`);
    await app.shot("consent prompt in the panel");
    await consentButton(app, "Cancel");
    await app.waitFor(async () => !(await consentText(app)), { message: "the prompt gone" });
    assert.deepEqual(served.requests, [], "Cancel asks nothing");
  });

  it("Allow asks, then groups the newer tags", T, async () => {
    const { app } = s;
    await clickTags(app, "old");
    await app.waitFor(async () => (await consentText(app)) || null, { message: "the consent prompt" });
    await consentButton(app, "Allow");
    const text = await answer(app, "old");
    assert.notEqual(profile.settings()?.registry_tags, true, "Allow is for this run only");
    console.log(`old: ${JSON.stringify(text)}`);
    // Pulled images say whether 1.36 was pushed again; kind-loaded ones
    // (CI) have no registry digest, and nothing is said.
    if (text.includes("updated in the registry")) {
      assert.match(text, /This tag was updated in the registry: 1\.36 now points to sha256:ffffffffffff/);
    }
    assert.match(text, /Newer minor · new features\n?1\.38\s*2026-10-12\s*1\.37\s*2026-06-01/);
    assert.match(text, /Newer major · may break things\n?2\.0\s*2026-11-02/);
    assert.match(text, /Not versions\n?latest\s+musl/);
    assert.ok(!/1\.37-musl|1\.36\.1|1\.36-uclibc/.test(text), "only tags with the same shape and variant");
    assert.match(text, /12 tags on Docker Hub/);
    const pages = registryRequests().filter((r) => r.path === "/v2/library/busybox/tags/list" && r.auth);
    assert.equal(pages.length, 2, "both Link pages read");
    assert.ok(
      registryRequests().every((r) => r.auth !== BASIC),
      "the private registry's credentials are not sent for the Docker Hub stand-in",
    );
    await showBox(app, "old");
  });

  it("caches the list of an image, and asks no more for an allowed host", T, async () => {
    const { app } = s;
    const before = registryRequests().filter((r) => r.path.endsWith("/tags/list")).length;
    await clickTags(app, "current");
    const text = await answer(app, "current");
    assert.equal(await consentText(app), "", "Docker Hub was allowed for this run");
    assert.match(text, /Newer minor · new features\n?1\.38/);
    // Another tag of the same repository is a new look-up; the same image
    // again comes from the cache.
    const after1 = registryRequests().filter((r) => r.path.endsWith("/tags/list")).length;
    assert.ok(after1 > before);
    await (await app.find(By.xpath("//*[@aria-label='Available tags of current']//button[normalize-space()='Hide']"))).click();
    await clickTags(app, "current");
    await answer(app, "current");
    assert.equal(registryRequests().filter((r) => r.path.endsWith("/tags/list")).length, after1, "served from the cache");
    await showBox(app, "current");
  });

  it("logs in to a private registry with the docker config, keeping the variant", T, async () => {
    const { app } = s;
    await app.openDetail("Pods", ns, "qa-private");
    await clickTags(app, "app");
    // Another host: asked again, and Always allow turns the setting on.
    const prompt = await app.waitFor(async () => (await consentText(app)) || null, { message: "the consent prompt" });
    assert.ok(prompt.includes(authority), prompt);
    await consentButton(app, "Always allow any registry");
    await app.waitFor(async () => profile.settings()?.registry_tags === true, { message: "registry_tags saved" });
    const text = await answer(app, "app");
    console.log(`private: ${JSON.stringify(text)}`);
    assert.match(text, /Newer patch · safe to update\n?7\.0\.3-jammy\s+7\.0\.2-jammy/);
    assert.match(text, /Newer minor · new features\n?7\.1\.0-jammy/);
    assert.match(text, /Newer major · may break things\n?8\.0\.0-jammy/);
    assert.ok(!text.includes("7.0.2-alpine"));
    const token = served.requests.find((r) => r.path === "/token" && r.query.includes("qa%2Fprivate"));
    assert.equal(token?.auth, BASIC, "the token was asked with the docker credentials");
  });

  it("says when a tag was pushed again, and when it still points to what runs", T, async () => {
    const { app } = s;
    await clickTags(app, "pinned");
    const pinned = await answer(app, "pinned");
    assert.match(
      pinned,
      /This tag was updated in the registry: 7\.0\.1-jammy now points to sha256:ffffffffffff, the container runs sha256:aaaaaaaaaaaa\./,
    );
    await clickTags(app, "same");
    const same = await answer(app, "same");
    assert.match(same, /7\.0\.2-jammy still points to what the container runs/);
    assert.match(same, /Newer patch · safe to update\n?7\.0\.3-jammy/);
    await showBox(app, "pinned");
  });

  it("says plainly when a registry cannot be reached", T, async () => {
    const { app } = s;
    await clickTags(app, "nowhere");
    const text = await answer(app, "nowhere");
    console.log(`nowhere: ${JSON.stringify(text)}`);
    assert.match(text, /Cannot reach 127\.0\.0\.1:1/);
    assert.match(text, /Try again/);
    await showBox(app, "nowhere");
  });

  it("lists a workload's images with the button", T, async () => {
    const { app } = s;
    await app.openDetail("Deployments", ns, "qa-deploy");
    await app.waitFor(async () => (await panelText(app)).includes("Images"), { message: "the Images section" });
    await clickTags(app, "web");
    const text = await answer(app, "web");
    assert.match(text, /Newer minor · new features\n?1\.38/);
    assert.ok(!text.includes("was updated in the registry"), "no running imageID in a workload panel");
    await showBox(app, "web");
  });

  it("Use <tag> opens the Deployment's YAML with the image changed, nothing applied", T, async () => {
    const { app } = s;
    const [pod] = podNames(ns, "app=qa-deploy");
    assert.ok(pod, "the Deployment's pod");
    await app.openDetail("Pods", ns, pod);
    await clickTags(app, "web");
    await answer(app, "web");
    await (await app.find(By.xpath("//*[@aria-label='Available tags of web']//button[normalize-space()='Use 1.38']"))).click();
    await app.waitFor(async () => (await panelTitle(app)).includes(`${ns}/qa-deploy`), { message: "the Deployment's panel" });
    const el = await editor(app, "yaml-editor");
    await app.waitFor(async () => (await editorValue(app, el)).includes('image: "busybox:1.38"'), {
      message: "the image changed in the editor",
    });
    const page = await panelText(app);
    assert.match(page, /Changed the image of web to busybox:1\.38\. Review the change and save to apply it\./);
    // Nothing applied: the cluster still runs 1.36.
    const image = kubectl(["-n", ns, "get", "deploy", "qa-deploy", "-o", "jsonpath={.spec.template.spec.containers[0].image}"]);
    assert.equal(image, "busybox:1.36");
    await app.shot("use tag in the yaml editor");
    // Leave without saving: the app asks first.
    await app.js(`document.querySelector('[data-testid="detail-panel"] button[aria-label="Close details"]')?.click()`);
    await answerDiscard(app, "Discard changes");
  });

  it("Keep editing at the discard prompt of Use <tag> drops the edit (#656)", T, async () => {
    const { app } = s;
    const [pod] = podNames(ns, "app=qa-deploy");
    const tab = (name) =>
      app.js(
        `Array.from(document.querySelectorAll('[data-testid="detail-panel"] [role="tab"]')).find((t) => t.textContent.trim() === arguments[0])?.click()`,
        name,
      );
    const selectedTab = () =>
      app.js(`return document.querySelector('[data-testid="detail-panel"] [role="tab"][aria-selected="true"]')?.textContent.trim() ?? ""`);
    await app.openDetail("Pods", ns, pod);
    // An unsaved edit of the pod's YAML, then Use <tag> from its Overview.
    await tab("YAML");
    const podEditor = await editor(app, "yaml-editor");
    await setEditorValue(app, podEditor, `${await editorValue(app, podEditor)}# qa-656\n`);
    await tab("Overview");
    await clickTags(app, "web");
    await answer(app, "web");
    await (await app.find(By.xpath("//*[@aria-label='Available tags of web']//button[normalize-space()='Use 1.38']"))).click();
    await waitDiscardDialog(app);
    await app.shot("use tag asks to discard the pod edit");
    await answerDiscard(app, "Keep editing");
    assert.ok((await panelTitle(app)).includes(`${ns}/${pod}`), "the pod's panel stays");
    // Later: the pod's edit discarded, and the Deployment opened from its
    // list shows its Overview and its YAML as it is.
    await app.js(`document.querySelector('[data-testid="detail-panel"] button[aria-label="Close details"]')?.click()`);
    await answerDiscard(app, "Discard changes");
    await app.openDetail("Deployments", ns, "qa-deploy");
    assert.equal(await selectedTab(), "Overview");
    await tab("YAML");
    const el = await editor(app, "yaml-editor");
    const yaml = await editorValue(app, el);
    assert.match(yaml, /image: busybox:1\.36/);
    assert.ok(!yaml.includes("busybox:1.38"), "the dropped edit is not applied");
    assert.ok(!(await panelText(app)).includes("Changed the image"));
    await app.shot("deployment yaml after keep editing");
    await app.js(`document.querySelector('[data-testid="detail-panel"] button[aria-label="Close details"]')?.click()`);
  });

  it("Check for updates on the Pods list names every host before asking any", T, async () => {
    const { app } = s;
    // Turn the setting off again, so the check asks first (Docker Hub and
    // the private registry stay allowed for this run; 127.0.0.1:1 is new).
    await app.js("document.activeElement?.blur()");
    await app.driver.actions().keyDown(Key.CONTROL).sendKeys(",").keyUp(Key.CONTROL).perform();
    await app.find(byTestId("settings"));
    await app.js(
      `Array.from(document.querySelectorAll('[data-testid="settings"] [role="tab"]')).find((t) => t.textContent.trim() === "Clusters")?.click()`,
    );
    const box = await app.find(By.css('[data-testid="registry-tags-settings"] input[type="checkbox"]'));
    await app.js(`document.querySelector('[data-testid="registry-tags-settings"]').scrollIntoView({ block: "center" })`);
    assert.equal(await box.isSelected(), true, "Always allow turned it on");
    await box.click();
    await app.waitFor(async () => profile.settings()?.registry_tags === false, { message: "registry_tags off" });
    await (await app.find(By.xpath("//*[@data-testid='settings']//button[normalize-space()='Close']"))).click();
    await app.js(`document.querySelector('[data-testid="detail-panel"] button[aria-label="Close details"]')?.click()`);

    await app.nav("Pods");
    await app.filter(ns);
    await app.waitFor(async () => (await app.rows()).length >= 3, { message: "the three pods" });
    const before = served.requests.length;
    await (await app.find(By.css('[data-testid="check-updates"] button[aria-label="Check for updates"]'))).click();
    const text = await app.waitFor(async () => (await consentText(app)) || null, { message: "the consent prompt" });
    console.log(`list consent: ${JSON.stringify(text)}`);
    assert.match(text, /This asks these 3 registries for their tags, from your computer:/);
    for (const host of ["Docker Hub", authority, "127.0.0.1:1"]) assert.ok(text.includes(host), host);
    assert.equal(served.requests.length, before, "no registry asked before the answer");
  });

  it("Allow badges each row by step; a failed registry is a quiet ?", T, async () => {
    const { app } = s;
    const before = registryRequests().filter((r) => r.path.endsWith("/tags/list")).length;
    await consentButton(app, "Allow");
    const got = await app.waitFor(
      async () => {
        const b = await badges(app);
        return Object.values(b).filter(Boolean).length >= 3 ? b : null;
      },
      { timeout: 90_000, message: "the badges" },
    );
    console.log(`badges: ${JSON.stringify(got)}`);
    assert.equal(got["qa-tags"], "↑1.38/minor");
    assert.equal(got["qa-private"], "↑7.0.3-jammy/patch");
    const deployPod = Object.keys(got).find((n) => n.startsWith("qa-deploy"));
    assert.equal(got[deployPod], "↑1.38/minor");
    // Everything was in the 10-minute cache: no list asked again.
    assert.equal(registryRequests().filter((r) => r.path.endsWith("/tags/list")).length, before, "served from the cache");
    const note = await app.js(`return document.querySelector('[data-testid="check-note"]')?.textContent ?? ""`);
    console.log(`note: ${note}`);
    assert.match(note, /Checked 5 images, 1 could not be checked/);
    const title = await app.js(
      `return Array.from(document.querySelectorAll('[data-testid="resource-row"]')).find((r) => r.textContent.includes("qa-private"))?.querySelector('[data-col="image"]')?.title ?? ""`,
    );
    assert.match(title, /gone:1\.0: could not check 127\.0\.0\.1:1/);
    assert.equal(await app.js(`return document.querySelectorAll('[role="alert"]').length`), 0, "no toast per image");
  });

  it("the image and its badge stay whole at 1280 and 1024 px", T, async () => {
    const { app } = s;
    await badgesAt(app, 1280, "list badges 1280");
    await badgesAt(app, 1024, "list badges 1024");
    // Rows without badges (#656): their Image column is not held to the
    // badge fit, so it gives way like other text.
    await app.filter("kube-system");
    await app.waitFor(async () => (await app.rows()).length > 0, { message: "the kube-system pods" });
    assert.deepEqual(Object.values(await badges(app)).filter(Boolean), [], "no badge in kube-system");
    const width = await app.js(
      `return Math.round(Array.from(document.querySelectorAll('[data-testid="resource-table"] .col-head')).find((h) => h.querySelector(".label")?.textContent === "Image")?.getBoundingClientRect().width ?? 0)`,
    );
    console.log(`kube-system Image column at 1024 px: ${width} px`);
    await app.shot("list without badges 1024");
    await app.filter(ns);
    await resizeWindow(app, 1280, 800);
  });

  it("the Workloads overview says what the check found", T, async () => {
    const { app } = s;
    await app.nav("Workloads overview");
    const line = await app.waitFor(
      async () => app.js(`return document.querySelector('[data-testid="tag-updates-line"]')?.innerText ?? ""`) || null,
      { message: "the overview line" },
    );
    console.log(`overview: ${line}`);
    assert.match(line, /workloads? (has|have) newer patch tags/);
  });

  it("reads in the dark theme", T, async () => {
    const { app } = s;
    await setTheme(app, "dark");
    await app.nav("Pods");
    await app.filter(ns);
    await app.waitFor(async () => Object.values(await badges(app)).filter(Boolean).length >= 3, { message: "the badges" });
    await badgesAt(app, 1280, "list badges dark");
    await badgesAt(app, 1024, "list badges dark 1024");
    await resizeWindow(app, 1280, 800);
    await app.openDetail("Pods", ns, "qa-tags");
    await clickTags(app, "old");
    await answer(app, "old");
    await showBox(app, "old");
  });

  it("a check in progress counts the images answered in the button (#686)", T, async () => {
    const { app } = s;
    await app.js(`document.querySelector('[data-testid="detail-panel"] button[aria-label="Close details"]')?.click()`);
    await app.nav("Pods");
    await app.filter(ns);
    await app.waitFor(async () => Object.values(await badges(app)).filter(Boolean).length >= 3, { message: "the badges" });
    served.delayMs = 1500;
    try {
      // Check again skips the cache: every registry is asked, slowly.
      await (await app.find(By.css('[data-testid="check-updates"] button[aria-label="Check again"]'))).click();
      const state = () =>
        app.js(`const b = document.querySelector('[data-testid="check-progress"]');
          const btn = document.querySelector('[data-testid="check-updates"] button');
          const label = btn?.querySelector('.label');
          return b ? { now: Number(b.getAttribute('aria-valuenow')), max: Number(b.getAttribute('aria-valuemax')),
            role: b.getAttribute('role'), fill: b.querySelector('.fill').getBoundingClientRect().width,
            width: b.getBoundingClientRect().width, height: b.getBoundingClientRect().height,
            label: label?.textContent ?? '', labelShown: !!label && getComputedStyle(label).display !== 'none',
            title: btn?.title ?? '', busy: btn?.getAttribute('aria-busy') } : null`);
      const mid = await app.waitFor(async () => {
        const st = await state();
        return st && st.now >= 1 && st.now < st.max ? st : null;
      }, { timeout: 60_000, message: "a check part way" });
      console.log(`progress (dark, 1280): ${JSON.stringify(mid)}`);
      assert.equal(mid.role, "progressbar");
      assert.equal(mid.busy, "true");
      assert.equal(mid.max, 5);
      assert.match(mid.label, /^Checking \d\/5…$/);
      assert.ok(mid.fill > 0 && mid.fill < mid.width, "the bar is part full");
      await app.shot("check in progress dark");
      await setTheme(app, "light");
      await app.shot("check in progress light");
      // The narrow toolbar: the icon and the bar.
      await resizeWindow(app, 700, 800);
      const narrow = await state();
      console.log(`progress (light, 700): ${JSON.stringify(narrow)}`);
      if (narrow) {
        assert.equal(narrow.labelShown, false, "icon only under 720 px");
        assert.ok(narrow.width > 10, "the bar still shows");
      }
      await app.shot("check in progress narrow");
      await resizeWindow(app, 1280, 800);
      await app.waitFor(async () => !(await state()), { timeout: 120_000, message: "the check to end" });
      const note = await app.js(`return document.querySelector('[data-testid="check-note"]')?.textContent ?? ""`);
      console.log(`note: ${note}`);
      // The failed registry counted too: all 5 answered.
      assert.match(note, /Checked 5 images, 1 could not be checked/);
    } finally {
      served.delayMs = 0;
    }
  });
  it("Check for updates when a list opens: offered only with Always allow on (#685)", T, async () => {
    const { app } = s;
    await setTheme(app, "light");
    await app.js("document.activeElement?.blur()");
    await app.driver.actions().keyDown(Key.CONTROL).sendKeys(",").keyUp(Key.CONTROL).perform();
    await app.find(byTestId("settings"));
    await app.js(
      `Array.from(document.querySelectorAll('[data-testid="settings"] [role="tab"]')).find((t) => t.textContent.trim() === "Clusters")?.click()`,
    );
    await app.js(`document.querySelector('[data-testid="registry-tags-settings"]').scrollIntoView({ block: "center" })`);
    const auto = await app.find(By.css("#set-tag-check-on-open"));
    assert.equal(await auto.isEnabled(), false, "disabled while Always allow is off");
    assert.equal(await auto.isSelected(), false, "off by default");
    const reason = await app.js(`return document.querySelector('[data-testid="tag-check-on-open"]')?.innerText ?? ""`);
    assert.match(reason, /Needs Always allow registry look-ups/);
    await app.shot("auto check setting disabled");
    const before = served.requests.length;
    await (await app.find(By.css("#set-registry-tags"))).click();
    await app.waitFor(async () => (await auto.isEnabled()) || null, { message: "the setting enabled" });
    await auto.click();
    await app.waitFor(async () => profile.settings()?.tag_check_on_open === true, { message: "tag_check_on_open saved" });
    await app.shot("auto check setting on");
    await (await app.find(By.xpath("//*[@data-testid='settings']//button[normalize-space()='Close']"))).click();
    // Turning it on asks no registry.
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(served.requests.length, before, "nothing asked when the setting is turned on");
  });

  it("opening a list checks its rows without a click, from the cache (#685)", T, async () => {
    const { app } = s;
    const before = registryRequests().length;
    await app.nav("Deployments");
    await app.filter(ns);
    // Its one image was answered minutes ago: no registry is asked, and the
    // button reads Check again as after a click.
    await app.find(By.css('[data-testid="check-updates"] button[aria-label="Check again"]'), { timeout: 30_000 });
    const got = await app.waitFor(
      async () => {
        const b = await badges(app);
        return b["qa-deploy"] ? b : null;
      },
      { timeout: 30_000, message: "the Deployment's badge" },
    );
    console.log(`deployment badges: ${JSON.stringify(got)}`);
    assert.equal(got["qa-deploy"], "↑1.38/minor");
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(registryRequests().length, before, "served from the cache");
    await app.shot("auto check deployments");
  });

  it("a new image in the list shown is asked, and only it (#685)", T, async () => {
    const { app } = s;
    // A repository the registry does not have: asked once, a quiet "?".
    kubectl(["-n", ns, "run", "qa-auto", `--image=${authority}/qa/other:1.0`, "--restart=Never"]);
    // Kept out of other namespaces: the filter stays on this one.
    const before = registryRequests().length;
    await app.nav("Pods");
    const got = await app.waitFor(
      async () => {
        const b = await badges(app);
        return b["qa-auto"] ? b : null;
      },
      { timeout: 60_000, message: "the new pod's badge" },
    );
    console.log(`pods badges: ${JSON.stringify(got)}`);
    assert.equal(got["qa-auto"], "?/error");
    const asked = registryRequests().slice(before);
    console.log(`asked: ${JSON.stringify(asked.map((r) => r.path + r.query))}`);
    assert.ok(asked.some((r) => r.path.includes("qa/other") || r.query.includes("qa%2Fother") || r.query.includes("qa/other")));
    assert.ok(!asked.some((r) => r.path.includes("busybox") || r.path.includes("qa/private")), "cached images not asked");
    const label = await app.js(`return document.querySelector('[data-testid="check-updates"] button')?.getAttribute("aria-label")`);
    assert.equal(label, "Check again");
    await app.shot("auto check pods light");
    await setTheme(app, "dark");
    await app.shot("auto check pods dark");
    await setTheme(app, "light");
  });

  it("turning Always allow off clears the automatic check, and back on leaves it off (#685)", T, async () => {
    const { app } = s;
    await app.js("document.activeElement?.blur()");
    await app.driver.actions().keyDown(Key.CONTROL).sendKeys(",").keyUp(Key.CONTROL).perform();
    await app.find(byTestId("settings"));
    await app.js(
      `Array.from(document.querySelectorAll('[data-testid="settings"] [role="tab"]')).find((t) => t.textContent.trim() === "Clusters")?.click()`,
    );
    await app.js(`document.querySelector('[data-testid="registry-tags-settings"]').scrollIntoView({ block: "center" })`);
    const always = await app.find(By.css("#set-registry-tags"));
    const auto = await app.find(By.css("#set-tag-check-on-open"));
    assert.equal(await auto.isSelected(), true, "on from the step before");
    await always.click();
    await app.waitFor(async () => profile.settings()?.tag_check_on_open === false || null, { message: "tag_check_on_open cleared" });
    await always.click();
    await app.waitFor(async () => profile.settings()?.registry_tags === true || null, { message: "registry_tags on again" });
    assert.equal(await auto.isEnabled(), true);
    assert.equal(await auto.isSelected(), false, "not turned back on");
    await app.shot("auto check cleared");
    await (await app.find(By.xpath("//*[@data-testid='settings']//button[normalize-space()='Close']"))).click();
    // A new image, and a list opened: nothing is asked without a click.
    kubectl(["-n", ns, "run", "qa-auto2", `--image=${authority}/qa/third:1.0`, "--restart=Never"]);
    const before = registryRequests().length;
    await app.nav("Deployments");
    await app.nav("Pods");
    await app.waitFor(async () => (await app.rows()).some((r) => r.includes("qa-auto2")) || null, {
      timeout: 30_000,
      message: "the new pod",
    });
    await new Promise((r) => setTimeout(r, 2000));
    assert.equal(registryRequests().length, before, "nothing asked with the setting off");
  });
});
