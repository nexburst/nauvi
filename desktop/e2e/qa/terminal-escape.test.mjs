// Checks (#655): cluster text the app writes into a terminal is shown as
// text, never run by xterm. A ValidatingAdmissionPolicy, bound to this
// scenario's temp namespace only, denies adding a debug container with a
// message full of escape sequences (clear screen, cursor home, window
// title, an OSC 8 link, a C1 CSI, a DCS), a bidi override and a zero-width
// space. Debug… on a pod there must show the deny message as plain text
// after the progress line, which it must not clear.
// Not produced on kind (unit tests cover them): crafted waiting reasons of
// a debug container or node shell pod (the kubelet writes those), and a
// context named with escape sequences (needs its own kubeconfig).

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { byTestId } from "../lib/app.mjs";
import { deleteNamespace, httpPodYaml, kubectl, tempNamespace, waitPodReady } from "../lib/cluster.mjs";
import { paneTerminal, panelButton } from "../lib/dock.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { setTheme } from "../lib/theme.mjs";
import { terminal } from "../lib/terminal.mjs";

const T = { timeout: 180_000 };

const HOSTILE =
  "denied\x1b[2J\x1b[H\x1b]0;pwned\x07\x1b]8;;https://evil.example/\x07click\x1b]8;;\x07 " +
  "\x9b31m\u202Eend\u200B\x1bP+q\x1b\\done";
/** What the terminal must show of it: every introducer and invisible character dropped. */
const SHOWN = "denied[2J[H]0;pwned]8;;https://evil.example/click]8;; 31mendP+q\\done";

let ns;
let policy;

/** A policy that denies every debug container in `namespace`, with `message`. */
function denyPolicy(name, namespace, message) {
  return {
    apiVersion: "v1",
    kind: "List",
    items: [
      {
        apiVersion: "admissionregistration.k8s.io/v1",
        kind: "ValidatingAdmissionPolicy",
        metadata: { name },
        spec: {
          failurePolicy: "Fail",
          matchConstraints: {
            resourceRules: [
              { apiGroups: [""], apiVersions: ["v1"], operations: ["UPDATE"], resources: ["pods/ephemeralcontainers"] },
            ],
          },
          validations: [{ expression: "false", message }],
        },
      },
      {
        apiVersion: "admissionregistration.k8s.io/v1",
        kind: "ValidatingAdmissionPolicyBinding",
        metadata: { name },
        spec: {
          policyName: name,
          validationActions: ["Deny"],
          matchResources: { namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": namespace } } },
        },
      },
    ],
  };
}

describe("terminal: cluster text is escaped", { timeout: 10 * 60_000 }, () => {
  before(() => {
    ns = tempNamespace("qa-term-escape", httpPodYaml("web"));
    waitPodReady(ns, "web");
    policy = ns;
    kubectl(["apply", "-f", "-"], JSON.stringify(denyPolicy(policy, ns, HOSTILE)));
  });
  after(() => {
    if (policy) {
      for (const kind of ["validatingadmissionpolicybinding", "validatingadmissionpolicy"]) {
        try {
          kubectl(["delete", kind, policy, "--ignore-not-found"]);
        } catch (e) {
          console.error(`could not delete ${kind} ${policy}: ${e.message}`);
        }
      }
    }
    deleteNamespace(ns);
  });
  const s = appSession("terminal-escape");

  it("a debug container denied with escape sequences shows them as text", T, async () => {
    const { app } = s;
    await waitLive(app);
    const title = await app.driver.getTitle();
    await app.openDetail("Pods", ns, "web");
    // The policy can take a moment to reach the API server's admission.
    await new Promise((r) => setTimeout(r, 3000));
    await panelButton(app, "Debug…");
    await app.waitFor(async () => (await app.driver.findElements(byTestId("debug-dialog")))[0], {
      message: "the Debug pod dialog",
    });
    await (await app.driver.findElement(byTestId("debug-confirm"))).click();
    const term = terminal(app, paneTerminal(`debug:${ns}/web/web`));
    const screen = await term.waitFor(/Could not open terminal/, { timeout: 90_000 });
    console.log(`debug start error screen:\n${screen}`);
    // The message wraps over rows: compare it without row breaks and spaces.
    const flat = screen.replace(/\s/g, "");
    assert.ok(flat.includes(SHOWN.replace(/\s/g, "")), `the deny message as plain text in:\n${screen}`);
    assert.match(screen, /Adding a debug container/, "the progress line was not cleared");
    assert.equal(await app.driver.getTitle(), title, "the window title did not change");
    const links = await app.js(
      "return document.querySelectorAll(arguments[0]).length",
      `${paneTerminal(`debug:${ns}/web/web`)} a`,
    );
    assert.equal(links, 0, "no link was drawn");
    await setTheme(app, "light");
    await app.shot("debug-denied-escaped-light");
    await setTheme(app, "dark");
    await app.shot("debug-denied-escaped-dark");
    const names = kubectl(["-n", ns, "get", "pod", "web", "-o", "jsonpath={.spec.ephemeralContainers[*].name}"]);
    assert.equal(names, "", "the policy denied the debug container");
  });
});
