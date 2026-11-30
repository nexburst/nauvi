// Checks (#646): a pod shell starts the best shell the container has.
// - demo/web (nginx, Debian, whose /bin/sh is dash): bash, exec'd in place
//   of the /bin/sh -c that picked it. Tab completes `/us` to `/usr/`, ↑
//   recalls the last command, Ctrl+R searches the history, and Ctrl+A/E,
//   Home/End and Alt+B/F move the cursor: none of these keys is taken by an
//   app shortcut or focus handling.
// - a busybox pod: ash, with ↑ history.
// - a shell that exits on its own (`exit`) closes its dock tab: pod shell,
//   local terminal, debug shell and node shell. A shell killed because its
//   pod was deleted keeps its tab, with a note saying so; so does a debug
//   shell (an attach, which ends with a bare Success: the pod is asked).
// The busybox and debug pods live in a temp namespace (ephemeral containers
// cannot be removed); the node shell pod is deleted by the app on exit.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { Key } from "selenium-webdriver";
import { byTestId } from "../lib/app.mjs";
import { deleteNamespace, httpPodYaml, kubectl, runningPodNames, tempNamespace, waitPodReady } from "../lib/cluster.mjs";
import { dockTabs, paneTerminal, panelButton } from "../lib/dock.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { setTheme } from "../lib/theme.mjs";
import { terminal } from "../lib/terminal.mjs";

const T = { timeout: 180_000 };
const SHELL = existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh";

let ns;
let web;

/** The prompt line: the last non-empty row of the visible terminal. */
async function promptLine(term) {
  const rows = (await term.screen()).split("\n").filter((l) => l.trim());
  return rows.at(-1) ?? "";
}

/** Press keys (WebDriver strings or `[modifier, key]` chords) on what has the focus. */
async function press(app, ...keys) {
  for (const k of keys) {
    const a = app.driver.actions();
    if (Array.isArray(k)) await a.keyDown(k[0]).sendKeys(k[1]).keyUp(k[0]).perform();
    else await a.sendKeys(k).perform();
    await new Promise((r) => setTimeout(r, 80));
  }
}

/** Whether the focus is still in a terminal (no key moved it out). */
function focusInTerminal(app) {
  return app.js("return !!document.activeElement?.closest('.xterm')");
}

/** Press Enter until an attached shell shows its prompt (it prints none before a line). */
async function enterUntilPrompt(term, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    await term.type("");
    try {
      return await term.waitForPrompt(5_000);
    } catch (e) {
      if (Date.now() > deadline) throw e;
    }
  }
}

/** Wait until the dock has `n` tabs. */
function waitTabs(app, n, message) {
  return app.waitFor(async () => (await dockTabs(app)).length === n, { timeout: 20_000, message });
}

describe("shell: bash or ash in pods, keys reach it, exit closes the tab", { timeout: 20 * 60_000 }, () => {
  before(() => {
    ns = tempNamespace("qa-646", httpPodYaml("ash"));
    waitPodReady(ns, "ash");
    [web] = runningPodNames("demo", "app=web");
    assert.ok(web, "a running demo/web pod");
  });
  after(() => deleteNamespace(ns));
  const s = appSession("shell-bash", { env: { SHELL } });

  const webTerm = () => terminal(s.app, paneTerminal(`shell:demo/${web}`));
  const ashTerm = () => terminal(s.app, paneTerminal(`shell:${ns}/ash`));

  it("demo/web (Debian) gets bash, with no wrapper shell left", T, async () => {
    const { app } = s;
    await waitLive(app);
    await app.openDetail("Pods", "demo", web);
    await panelButton(app, "Shell");
    const term = webTerm();
    await term.waitForPrompt();
    assert.equal(await term.run("echo $0"), "bash");
    assert.equal(await term.run("readlink /proc/$$/exe"), "/usr/bin/bash");
    // exec replaced the /bin/sh -c that chose bash: its parent is outside
    // the container's PID namespace.
    assert.match(await term.run("grep PPid /proc/$$/status"), /^PPid:\s+0$/);
    await term.type("clear");
  });

  it("Tab completes /us to /usr/", T, async () => {
    const { app } = s;
    const term = webTerm();
    await term.type("ls -d /us", { enter: false });
    await press(app, Key.TAB);
    await term.waitFor(/ls -d \/usr\/\s*$/m, { message: "`/us<Tab>` completed to `/usr/`" });
    assert.ok(await focusInTerminal(app), "Tab left the focus in the terminal");
    await app.shot("bash-tab-completion");
    await press(app, Key.ENTER);
    await term.waitFor(/^\/usr\/$/m, { message: "ls printed /usr/" });
  });

  it("↑ recalls the previous command", T, async () => {
    const { app } = s;
    const term = webTerm();
    await term.type("clear");
    await term.type("echo hist-646-one");
    await term.waitFor(/^hist-646-one$/m);
    await press(app, Key.ARROW_UP);
    await app.waitFor(async () => (await promptLine(term)).endsWith("echo hist-646-one"), {
      message: "↑ put `echo hist-646-one` back on the prompt",
    });
    await app.shot("bash-history-up");
    await press(app, Key.ENTER);
    await app.waitFor(async () => ((await term.screen()).match(/^hist-646-one$/gm) ?? []).length === 2, {
      message: "the recalled command ran again",
    });
  });

  it("Ctrl+R searches the history", T, async () => {
    const { app } = s;
    const term = webTerm();
    await press(app, [Key.CONTROL, "r"]);
    await term.type("hist-646", { enter: false });
    await term.waitFor("(reverse-i-search)`hist-646': echo hist-646-one", { message: "bash's reverse search" });
    assert.ok(await focusInTerminal(app));
    await app.shot("bash-reverse-search");
    // Ctrl+G leaves the search with an empty line.
    await press(app, [Key.CONTROL, "g"]);
    await term.type("clear");
  });

  it("Ctrl+A/E, Home/End and Alt+B/F move the cursor in the line", T, async () => {
    const { app } = s;
    const term = webTerm();
    await term.type("cho ctrl-a", { enter: false });
    await press(app, [Key.CONTROL, "a"]);
    await term.type("e", { enter: false });
    await press(app, [Key.CONTROL, "e"]);
    await term.type(" ctrl-e");
    await term.waitFor(/^ctrl-a ctrl-e$/m, { message: "Ctrl+A and Ctrl+E reached bash" });

    await term.type("cho home", { enter: false });
    await press(app, Key.HOME);
    await term.type("e", { enter: false });
    await press(app, Key.END);
    await term.type(" end");
    await term.waitFor(/^home end$/m, { message: "Home and End reached bash" });

    await term.type("echo one three", { enter: false });
    await press(app, [Key.ALT, "b"]);
    await term.type("two ", { enter: false });
    await press(app, [Key.ALT, "f"]);
    await term.type(" four");
    await term.waitFor(/^one two three four$/m, { message: "Alt+B and Alt+F reached bash" });
    assert.ok(await focusInTerminal(app));
    // Still in the dock, still one shell: no shortcut opened or moved anything.
    assert.equal((await dockTabs(app)).length, 1);
    await app.shot("bash-line-editing");
  });

  it("a busybox pod gets ash, with ↑ history", T, async () => {
    const { app } = s;
    await app.openDetail("Pods", ns, "ash");
    await panelButton(app, "Shell");
    const term = ashTerm();
    await term.waitForPrompt();
    assert.equal(await term.run("echo $0"), "ash");
    await term.type("clear");
    await term.type("echo ash-646");
    await term.waitFor(/^ash-646$/m);
    await press(app, Key.ARROW_UP);
    await app.waitFor(async () => (await promptLine(term)).endsWith("echo ash-646"), {
      message: "↑ recalled the command in ash",
    });
    await app.shot("ash-history-up");
    await press(app, Key.ENTER);
    await app.waitFor(async () => ((await term.screen()).match(/^ash-646$/gm) ?? []).length === 2);
  });

  it("`exit` closes the pod shell's tab; the other tab stays", T, async () => {
    const { app } = s;
    assert.equal((await dockTabs(app)).length, 2);
    await setTheme(app, "light");
    await ashTerm().type("exit");
    await waitTabs(app, 1, "the ash tab closed after exit");
    assert.match((await dockTabs(app))[0].title, new RegExp(web));
    await app.shot("exit-closed-ash-tab-light");
    // Ctrl-D ends bash the same way.
    await press(app, [Key.CONTROL, "d"]);
    await waitTabs(app, 0, "the bash tab closed after Ctrl-D");
    await app.shot("ctrl-d-closed-bash-tab");
    await setTheme(app, "dark");
  });

  it("`exit` closes a local terminal's tab", T, async () => {
    const { app } = s;
    await app.palette("local term", "New local terminal");
    const term = terminal(app);
    await term.waitForPrompt();
    await waitTabs(app, 1, "the local terminal's tab");
    await term.type("exit");
    await waitTabs(app, 0, "the local terminal's tab closed after exit");
  });

  it("`exit` closes a debug shell's tab", T, async () => {
    const { app } = s;
    await app.openDetail("Pods", ns, "ash");
    await panelButton(app, "Debug…");
    await app.waitFor(async () => (await app.driver.findElements(byTestId("debug-dialog")))[0], {
      message: "the Debug pod dialog",
    });
    await (await app.driver.findElement(byTestId("debug-confirm"))).click();
    const term = terminal(app, paneTerminal(`debug:${ns}/ash/web`));
    await term.waitFor(/Attached to/, { timeout: 90_000 });
    await enterUntilPrompt(term);
    await app.shot("debug-shell-open");
    await term.type("exit");
    await waitTabs(app, 0, "the debug shell's tab closed after exit");
  });

  it("`exit` closes a node shell's tab and deletes its pod", T, async () => {
    const { app } = s;
    const node = kubectl(["get", "nodes", "-o", "jsonpath={.items[0].metadata.name}"]);
    await app.nav("Nodes");
    await app.filter(node);
    await app.clickRow(node);
    await app.find(byTestId("detail-panel"));
    await panelButton(app, "Shell");
    const term = terminal(app, paneTerminal(`node:${node}`));
    await term.waitFor(/Shell on /, { timeout: 120_000 });
    await term.type("");
    await term.waitForPrompt(60_000);
    const pods = () =>
      kubectl(["-n", "kube-system", "get", "pods", "-l", "nauvi.dev/node-shell=true", "-o", "name"]).trim();
    assert.ok(pods(), "a node shell pod runs");
    await term.type("exit");
    await waitTabs(app, 0, "the node shell's tab closed after exit");
    await app.waitFor(() => !pods(), { timeout: 60_000, interval: 1000, message: "the node shell pod deleted" });
  });

  it("a shell whose pod is deleted keeps its tab, saying why", T, async () => {
    const { app } = s;
    kubectl(["apply", "-n", ns, "-f", "-"], httpPodYaml("gone"));
    waitPodReady(ns, "gone");
    await app.openDetail("Pods", ns, "gone");
    await panelButton(app, "Shell");
    const term = terminal(app, paneTerminal(`shell:${ns}/gone`));
    await term.waitForPrompt();
    kubectl(["-n", ns, "delete", "pod", "gone", "--wait=false"]);
    const outcome = await app.waitFor(
      async () => {
        if ((await dockTabs(app)).length === 0) return "tab closed";
        return (await term.screen()).includes("[session closed]") ? "tab kept, [session closed]" : null;
      },
      { timeout: 60_000, message: "the session ended" },
    );
    const screen = outcome === "tab closed" ? "" : await term.screen();
    console.log(`pod deleted under an open shell: ${outcome}\n${screen}`);
    assert.notEqual(outcome, "tab closed", "the tab of a killed shell stays open");
    assert.match(screen, /The shell ended with exit code 1(37|43) \(SIG(KILL|TERM)\)/);
    await app.shot("pod-deleted-tab-kept");
  });

  it("a debug shell whose pod is deleted keeps its tab, saying why", T, async () => {
    const { app } = s;
    // The previous check's tab: closed with its ✕.
    await app.js(`document.querySelectorAll('[data-testid="dock"] button.close').forEach((b) => b.click())`);
    await waitTabs(app, 0, "no tab left from the previous check");
    kubectl(["apply", "-n", ns, "-f", "-"], httpPodYaml("dgone"));
    waitPodReady(ns, "dgone");
    await app.openDetail("Pods", ns, "dgone");
    await panelButton(app, "Debug…");
    await app.waitFor(async () => (await app.driver.findElements(byTestId("debug-dialog")))[0], {
      message: "the Debug pod dialog",
    });
    await (await app.driver.findElement(byTestId("debug-confirm"))).click();
    const term = terminal(app, paneTerminal(`debug:${ns}/dgone/web`));
    await term.waitFor(/Attached to/, { timeout: 90_000 });
    await enterUntilPrompt(term);
    kubectl(["-n", ns, "delete", "pod", "dgone", "--wait=false"]);
    const screen = await term.waitFor("[session closed]", { timeout: 60_000, message: "the debug session ended" });
    console.log(`pod deleted under a debug shell:\n${screen}`);
    assert.equal((await dockTabs(app)).length, 1, "the debug shell's tab stays open");
    assert.match(screen, /The debug shell was stopped: the pod (was|is being) deleted|exit code 1(37|43)/);
    await app.shot("debug-pod-deleted-tab-kept");
  });
});
