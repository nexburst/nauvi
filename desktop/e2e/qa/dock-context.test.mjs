// What a dock tab is attached to (#386) and the port-forward banner.
// Checks: a log tab's and a shell tab's tooltip names the pod, the
// container and the namespace (and for logs the "since" option); since
// #616 there is no line for it above the tab's content. Starting a forward
// from the pod panel and from a Service's ports shows a banner with Open
// and Port Forwards; Port Forwards opens the view. Screenshots in light and
// dark.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { By } from "selenium-webdriver";
import { byTestId, xq } from "../lib/app.mjs";
import { deleteNamespace, httpPodYaml, tempNamespace, waitPodReady } from "../lib/cluster.mjs";
import { openPodLogs, pane, panelButton, tabTooltip } from "../lib/dock.mjs";
import { setTheme } from "../lib/panels.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";

const T = { timeout: 120_000 };
let ns;

const serviceYaml = (name, target) => `
apiVersion: v1
kind: Service
metadata:
  name: ${name}
spec:
  selector:
    app: ${target}
  ports:
    - name: http
      port: 80
      targetPort: 8080
`;

/** The tab's tooltip once it starts with `want`; fails with what it read last. */
async function waitTip(app, id, want) {
  let last = null;
  await app.waitFor(async () => (last = await tabTooltip(app, id))?.startsWith(want), { message: want }).catch((e) => {
    throw new Error(`${e.message}; the tooltip read ${JSON.stringify(last)}`);
  });
  return last;
}

/** Whether the pane of tab `id` still has a context line above its content. */
function hasContextLine(app, id) {
  return app.js(`return !!document.querySelector(arguments[0] + ' [data-testid="dock-context"]')`, pane(id));
}

function noticeText(app) {
  return app.js(`const el = document.querySelector('[data-testid="action-notice"]'); return el ? el.innerText : null;`);
}

async function noticeButton(app, label) {
  return app.find(By.xpath(`//*[@data-testid='action-notice']//button[normalize-space()=${xq(label)}]`));
}

async function shots(app, label) {
  await setTheme(app, "light");
  await app.shot(`${label}-light`);
  await setTheme(app, "dark");
  await app.shot(`${label}-dark`);
}

describe("dock context line and forward banner (#386)", { timeout: 10 * 60_000 }, () => {
  before(() => {
    ns = tempNamespace("qa-dock-context", [httpPodYaml("web", 8080, "hello from 386"), serviceYaml("web-svc", "web")].join("\n---\n"));
    waitPodReady(ns, "web");
  });
  after(() => deleteNamespace(ns));
  const s = appSession("dock-context");

  it("a log tab's tooltip names the pod, container, namespace and since", T, async () => {
    const { app } = s;
    await waitLive(app);
    const id = await openPodLogs(app, ns, "web");
    const tip = await waitTip(app, id, `Logs of pod web in namespace ${ns}, container web, from all time`);
    console.log(`log tab tooltip: ${tip}`);
    assert.equal(await hasContextLine(app, id), false, "no context line above the toolbar (#616)");
    await shots(app, "logs-context");
  });

  it("a shell tab's tooltip names the pod, container and namespace", T, async () => {
    const { app } = s;
    await panelButton(app, "Shell");
    const id = `shell:${ns}/web`;
    const tip = await waitTip(app, id, `Shell into pod web, container web, in namespace ${ns}`);
    console.log(`shell tab tooltip: ${tip}`);
    assert.equal(await hasContextLine(app, id), false, "no context line above the terminal (#616)");
    await shots(app, "shell-context");
  });

  it("a forward from the pod panel shows a banner; Port Forwards opens the view", T, async () => {
    const { app } = s;
    const panel = await app.find(byTestId("detail-panel"));
    await app.setValue(await panel.findElement(By.css('input[aria-label="Pod port"]')), "8080");
    await (await panel.findElement(By.xpath(".//button[normalize-space()='Forward']"))).click();
    const text = await app.waitFor(async () => {
      const t = await noticeText(app);
      return t && /Forwarding http:\/\/127\.0\.0\.1:\d+ → pod\//.test(t) ? t : null;
    }, { message: "the forward banner" });
    console.log(`banner: ${text}`);
    assert.match(text, new RegExp(`pod/${ns}/web:8080`));
    const url = text.match(/(http:\/\/127\.0\.0\.1:\d+)/)[1];
    assert.match(await (await fetch(url)).text(), /hello from 386/);
    await shots(app, "forward-banner-pod");
    await (await noticeButton(app, "Port Forwards")).click();
    const view = await app.find(byTestId("port-forwards"));
    await app.waitFor(async () => (await app.js("return arguments[0].innerText", view)).includes(url), { message: `${url} listed` });
    await app.shot("forward-banner-view");
  });

  it("a forward from a Service's ports shows the banner too", T, async () => {
    const { app } = s;
    await app.openDetail("Services", ns, "web-svc");
    await (await app.find(By.css('[data-testid="service-ports"] button[aria-label="Forward port 80"]'))).click();
    const text = await app.waitFor(async () => {
      const t = await noticeText(app);
      return t && t.includes(`svc/${ns}/web-svc:80`) ? t : null;
    }, { message: "the service forward banner" });
    console.log(`banner: ${text}`);
    await noticeButton(app, "Open");
    await shots(app, "forward-banner-service");
  });
});
