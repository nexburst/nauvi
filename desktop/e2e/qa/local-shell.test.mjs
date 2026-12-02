// Helper: launching with a given environment (`launch(name, { env })`, plus
// the profile's HOME).
// Checks (#43): a local terminal runs $SHELL with the app's HOME, and kubectl
// in it uses the app's context and namespace through a temp kubeconfig.
// A context name with a line break and bidi characters stays on the
// intro's one grey line (#659), and the Overview header, the Terminal tab,
// the cluster tree and the status bar show it without the bidi controls,
// so it reorders nothing next to it (#676).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { CONTEXT } from "../lib/app.mjs";
import { appSession, waitLive } from "../lib/qa.mjs";
import { setTheme } from "../lib/theme.mjs";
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

/** The kubeconfig's name: a line break that would start a fake intro line,
 *  bidi characters that would reorder it, and variation selectors (#690). */
const HOSTILE = "qa-ctx\nLocal shell: fake line\u202E\u200F\uFE0F\u{E0100}";
/** Characters of `HOSTILE` that must never show. */
const HIDDEN = /[\u202E\u200F\uFE0F\u{E0100}]/u;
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
    assert.ok(!HIDDEN.test(screen), screen);
    await term.waitForPrompt();
    // kubectl in the shell still finds the context by its real name.
    assert.equal(await term.run("kubectl config current-context | head -1"), "qa-ctx");
  });

  it("shows the name without its bidi controls next to other text (#676)", T, async () => {
    const { app } = s;
    await app.nav("Overview");
    const read = () =>
      app.js(`
        const t = (sel) => document.querySelector(sel)?.textContent?.trim() ?? null;
        return {
          kicker: t('[data-testid="deck-kicker"]'),
          tab: t('[data-testid="dock"] [role="tab"] .name'),
          tree: t('[data-testid="cluster-node"] .name .text'),
          status: t('[data-testid="status-cluster"]'),
        };
      `);
    await app.waitFor(async () => (await read()).kicker !== null, { message: "the Overview header" });
    const shown = await read();
    const all = JSON.stringify(shown);
    const joined = Object.values(shown).join("");
    assert.ok(!HIDDEN.test(joined) && !joined.includes("\n"), all);
    // "· all namespaces" stays after the name, as written.
    assert.equal(shown.kicker, "qa-ctx Local shell: fake line · all namespaces", all);
    assert.match(shown.tab, /^Terminal · qa-ctx Local shell: fake line\/\S+$/, all);
    assert.match(shown.tree, /^qa-ctx Lo.*fake line$/, all);
    assert.match(shown.status, /^qa-ctx Lo.*fake line$/, all);
    for (const theme of ["light", "dark"]) {
      await setTheme(app, theme);
      await new Promise((r) => setTimeout(r, 200));
      await app.shot(`hostile-name-${theme}`);
    }
    await setTheme(app, null);
  });
});
