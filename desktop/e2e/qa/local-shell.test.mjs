// Helper: launching with a given environment (`launch(name, { env })`, plus
// the profile's HOME).
// Checks (#43): a local terminal runs $SHELL with the app's HOME, and kubectl
// in it uses the app's context and namespace through a temp kubeconfig.
// A context name with a line break and bidi characters stays on the
// intro's one grey line (#659).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { CONTEXT } from "../lib/app.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { terminal } from "../lib/terminal.mjs";

const T = { timeout: 120_000 };
const SHELL = existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh";

describe("local shell with a chosen SHELL and HOME", { timeout: 10 * 60_000 }, () => {
  const s = appSession("local-shell", { env: { SHELL } });

  it("opens $SHELL in the app's HOME", T, async () => {
    const { app } = s;
    await waitLive(app);
    await app.palette("local term", "New local terminal");
    const term = terminal(app);
    await term.waitFor(`kubectl uses context ${CONTEXT}`);
    await term.waitForPrompt();
    assert.equal(await term.run("echo $HOME"), app.profile.home);
    assert.equal(await term.run("ps -o comm= -p $$"), SHELL.split("/").pop());
  });

  it("points kubectl at the app's context", T, async () => {
    const term = terminal(s.app);
    assert.equal(await term.run("kubectl config current-context"), CONTEXT);
    assert.match(await term.run("kubectl get ns demo -o name"), /^namespace\/demo$/);
  });
});

/** The kubeconfig's name: a line break that would start a fake intro line, and
 *  bidi characters that would reorder it. */
const HOSTILE = "qa-ctx\nLocal shell: fake line\u202E\u200F";
let dir;

/** The test context, renamed to `HOSTILE`. */
function hostileKubeconfig() {
  dir = mkdtempSync(join(tmpdir(), "qa-659-"));
  const path = join(dir, "kubeconfig");
  const k = (...args) => execFileSync("kubectl", ["--kubeconfig", path, ...args], { encoding: "utf8" });
  writeFileSync(path, execFileSync("kubectl", ["config", "view", "--minify", "--flatten", "--context", CONTEXT]), {
    mode: 0o600,
  });
  k("config", "rename-context", CONTEXT, HOSTILE);
  k("config", "use-context", HOSTILE);
  return path;
}

describe("local shell intro with a hostile context name (#659)", { timeout: 10 * 60_000 }, () => {
  after(() => dir && rmSync(dir, { recursive: true, force: true }));
  const s = appSession("local-shell-hostile-name", () => ({ kubeconfig: hostileKubeconfig(), env: { SHELL } }));

  it("keeps the context name on the intro's one line", T, async () => {
    const { app } = s;
    await waitLive(app);
    await app.palette("local term", "New local terminal");
    const term = terminal(app);
    const screen = await term.waitFor("kubectl uses context");
    const lines = screen.split("\n");
    assert.ok(
      lines.some((l) => l.includes("kubectl uses context qa-ctx Local shell: fake line, namespace")),
      screen,
    );
    assert.equal(lines.filter((l) => l.trimStart().startsWith("Local shell:")).length, 1, screen);
    assert.ok(!/[\u202E\u200F]/.test(screen), screen);
    await term.waitForPrompt();
    // kubectl in the shell still finds the context by its real name.
    assert.equal(await term.run("kubectl config current-context | head -1"), "qa-ctx");
  });
});
