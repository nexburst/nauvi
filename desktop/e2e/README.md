# Real-app E2E tests (WebKitGTK)

These tests run the built desktop app, with real IPC, watches, logs and exec,
against the kind test cluster. [`tauri-driver`](https://v2.tauri.app/develop/tests/webdriver/)
proxies WebDriver to `WebKitWebDriver`, so they only run on Linux. The UI tests
with a fake backend are in `desktop/ui-src/src/test/`. Both suites use the same
`data-testid` attributes.

- `smoke.test.mjs` is the smoke suite (`node:test` + `selenium-webdriver`). It
  covers the Overview, the Pods list, a live delete and replace, pod logs, the
  terminal, saving YAML, workload logs, scaling from the context menu and a
  second window on the same context (#45). It
  reads the shared demo objects but never changes them. The objects it changes
  live in a temporary `e2e-*` namespace, which it deletes when it finishes.
- `qa/*.test.mjs` are the QA scenarios, run by `qa.sh` (below).
- `bench.mjs` is the 10k-row table benchmark (`ui-src/bench.html`) running in
  the app's webview. integration.yml runs it on every PR and it fails when a
  number is past its limit (see "Performance budgets" below).
- `qa/idle-memory.test.mjs` reports the RSS and PSS of the core and the
  WebKitGTK processes after 30 s idle on the Overview (`artifacts/idle-memory.json`
  and the job summary), with the biggest mappings of each process. qa.yml
  measures a release build (`QA_RELEASE_APP`) and fails above the budget in
  the file (`QA_MEMORY_BUDGET=off` skips it); locally it measures the debug
  build and says so.

Every test saves a screenshot and the page text to `artifacts/` as
`smoke-NN-<test>.png` and `.txt`, whether it passes or fails. The app's log
goes to `artifacts/smoke-app.log`. CI uploads the whole folder as the
`e2e-screenshots` artifact on every run:

```sh
gh run download <run-id> -n e2e-screenshots
```

## QA harness: `qa.sh` and `qa/*.test.mjs`

The QA scenarios in `qa/` check the manual items from the PRs (#83) against
the real app. `qa.sh` runs them, or the smoke suite, without sudo:

```sh
desktop/e2e/qa.sh terminal                  # one scenario: qa/terminal.test.mjs
desktop/e2e/qa.sh --no-build port-forward helm
desktop/e2e/qa.sh                           # every qa/*.test.mjs
desktop/e2e/qa.sh smoke.test.mjs            # the smoke suite
desktop/e2e/qa.sh --shard 2/4               # the second of four equal parts (as in CI)
NAUVI_LIMITED_KUBECONFIG=~/.kube/nauvi-limited.yaml desktop/e2e/qa.sh limited-user
```

It:

- uses `WebKitWebDriver`, `Xvfb`, `tauri-driver` and `helm` from the system
  when they are there, and otherwise fetches them once into
  `~/.cache/nauvi-qa` (`NAUVI_QA_CACHE`): the driver and Xvfb with
  `apt-get download` + `dpkg-deb -x` (the driver's version matches the
  installed WebKitGTK), tauri-driver with `cargo install --root`, helm from
  get.helm.sh, xclip from its `.deb` if neither xclip nor xsel is installed.
  `--tools-only` just fetches them and prints the paths.
- builds the app with the frontend embedded (skip with `--no-build`).
- starts its own Xvfb (a free display; nothing shows on your desktop, and
  its clipboard is separate) and a free tauri-driver port, so several
  worktrees can run at once.
- writes to `--out` (default `artifacts/qa-<date>-<time>/`): a screenshot
  and the page text after every test (`<scenario>-NN-<test>.png` / `.txt`),
  the app's log (`<scenario>-app.log`), `run.log`, `results.jsonl` and
  `report.md`, a summary table with the failures and screenshots per
  scenario. **Look at the screenshots**, not only at the assertions.
- re-runs the files that failed, once, when 1 to 3 of them did
  (`QA_RETRY_MAX`; `--no-retry` turns it off), with their output in
  `retry/`. A file that passes then counts as passed, and `report.md` lists
  it at the top under "Passed on retry (flaky)" with its first failure:
  file an issue for each. One that fails again fails the run.
- stops everything it started on exit, Ctrl+C included (Xvfb, the drivers,
  every app), and unpauses a control plane a scenario paused.

Each app gets a private home (`lib/profile.mjs`): its own `HOME`, so its own
`~/.config/com.nauvi.app/settings.json` and `~/Downloads`, and an
`xdg-open` that only records URLs. Your own settings are never read or
changed, and no browser opens. The login shell environment import is off
(`NAUVI_NO_SHELL_ENV=1`) unless a scenario asks for it.

### Helpers

| need | helper | example scenario |
| --- | --- | --- |
| start the app with a kubeconfig, contexts or env | `launch(name, { kubeconfig, contexts, env, profile, shellEnv })` (`lib/app.mjs`) | `limited-user` (KUBECONFIG), `local-shell` (SHELL, HOME) |
| one app per suite, a screenshot after each test | `appSession(name, opts)`, `waitLive(app)` (`lib/qa.mjs`) | all |
| type or paste into xterm, read its screen, `stty size` | `terminal(app).type()`, `.paste()`, `.screen()`, `.waitFor()`, `.run(cmd)`, `.size()` (`lib/terminal.mjs`) | `terminal`, `local-shell`, `terminal-input` |
| resize the window | `resizeWindow(app, w, h)` (`lib/window.mjs`) | `terminal` |
| several windows | `openNewWindow`, `switchTo`, `windowHandles`, `windowTitles`, `selectContext` (`lib/window.mjs`) | `multi-window` |
| close the app like a user (WM_DELETE_WINDOW, so its exit path runs; WebDriver's Close Window kills it) | `closeLikeUser(pid)` (`lib/window.mjs`, `lib/wm-close.py`), `appPid(home)` (`lib/dock.mjs`) | `area-4-node-shell` |
| close one window like a user (WebDriver's Close Window on a second window drops the webview but leaves the native window open), read native window titles (WebDriver's title is the page's `<title>`) | `closeLikeUser(pid, { title })`, `x11Titles(pid)` (`lib/window.mjs`) | `area-5-windows` |
| keys WebDriver can't send (the Menu key) | `pressX11Keys(pid, "Menu")` (`lib/window.mjs`, `lib/xkey.py`, XTEST) | `area-5-keyboard` |
| the dock: tabs, panes, drag/maximize, log lines and status | `dockTabs`, `activateTab`, `closeTab`, `dockControl`, `dragDock`, `pane`, `paneTerminal`, `openPodLogs`, `logLines`, `logStatus`, `panelButton`, `pressCtrl` (`lib/dock.mjs`) | `area-4-dock`, `area-4-logs` |
| switch context without a second cluster | `aliasKubeconfig()` (`lib/dock.mjs`): the test context plus an alias of it | `area-4-dock`, `area-4-port-forwards` |
| "Open in browser" | `app.profile.opened()` (the `xdg-open` recorder) | `port-forward` |
| the clipboard | `readSystemClipboard()` (xclip / xsel / wl-paste on the app's display), `hookClipboard` + `waitForClipboard` (falls back to a page hook) (`lib/clipboard.mjs`) | `port-forward` |
| downloads | `app.profile.downloads`, `app.profile.waitForDownload(/re/)` | `logs-download` |
| restart with the same settings | `app.restart({ beforeStart })`, `app.profile.settings()`, `.writeSettings()` | `persistence` |
| pause the control plane | `withControlPlanePaused(fn, { maxMs })`, `cannotPause()` (`lib/control-plane.mjs`) | `reconnect` |
| command palette | `app.palette(query, option)` | `local-shell` |
| the table's rows by column, the error banner, the namespace picker | `tableData`, `bannerText`, `pickNamespaces`, `openNamespacePicker`, `namespaceOptions`, `namespaceChips`, `namespaceLabel` (`lib/table.mjs`) | `area-1-tables`, `area-1-namespaces` |
| the light or dark theme before a screenshot (sets `data-theme`, then waits for the attribute, the body's background colour and two painted frames; after clicking Settings > Theme yourself, call `waitTheme`) | `setTheme(app, "dark" \| "light" \| null)`, `waitTheme(app, theme)`, `backgroundLuminance(app)` (`lib/theme.mjs`; `setTheme` is also exported by `lib/panels.mjs`) | `history`, `detail-actions`, `errors`, most |
| the detail panel's actions: its bar's buttons and the More menu (#615) | `panelAction(app, id)` (by `data-action`, from the bar or More), `panelActionLabels(app)`, `openPanelMore(app)`, `closePanelMore(app)`, `panelTitle(app)` (`lib/panels.mjs`) | `detail-actions`, `evict`, `rbac-actions` |
| after the webview has drawn what a change renders (and the scroll events it causes) | `app.frames(n = 2)` (`lib/app.mjs`) | `log-search` |
| memory of the app's processes (RSS and PSS by kind, the biggest mappings, what Mesa's software rasterizer takes of it) | `measure(pid)`, `topMappings(pid, n)`, `softwareRenderer(pids)` (`lib/memory.mjs`) | `idle-memory` |
| temp objects | `tempNamespace(prefix, yaml)`, `deleteNamespace`, `httpPodYaml`, `loggerPodYaml`, `waitPodReady`, `contexts()` (`lib/cluster.mjs`) | most |

The pause is guarded four ways, because the cluster is shared: `finally`, a
timer (`maxMs`, 60 s by default), process exit/signal handlers, and a marker
file that `qa.sh`'s exit trap unpauses from. `docker pause` needs access to
the Docker socket; without it `reconnect` is skipped with the reason. A
paused API server never answers; the watches' liveness guard
(`src/liveness.rs`) notices within about 23 s, and `reconnect` expects
"Reconnecting…" within 30 s. `QA_PAUSE_MAX_MS` caps the pause (45 s by
default; `reconnect` skips if it is under 35 s).

### Writing a scenario

One file per area, `qa/<area>.test.mjs`, named after what it checks. Start
with a comment naming the PR and the checklist items it covers. Create what
you change in a temporary namespace (`tempNamespace`) and delete it in
`after`; only read the shared demo objects. When a scenario needs something
the cluster may not have (the limited user, helm, Prometheus, a second
cluster, docker access), skip it with the reason instead of failing. Use
`data-testid`s where they exist; adding one to a component is fine.

Wait on state, never on time: poll with `app.waitFor(fn, { timeout })`
until what you check is there, and check the state you mean, not the first
sign of it. A status that says "Retrying…" is still pending; a count can
change a frame before the lines it counts are drawn (`app.frames(n)`
resolves after `n` drawn frames). Both made full runs flaky (#574).

A check that fails because of a filed bug becomes its own test with
`{ todo: "#<bug>: <what>" }`: it still runs, the report lists it as a known
bug (🐞) with its error, and it does not fail the run. Drop the `todo` when
the fix lands.

Known quirks of WebKitWebDriver: `getText()` sometimes returns nothing for
elements inside tables, so read `innerText` with `app.js(...)`; clicks need
the element fully in view (`app.nav` scrolls first). `terminal().type()`
sends the whole text in one WebDriver call and `.paste()` fires a clipboard
paste; the terminal keeps that input in order (#89, checked by
`terminal-input`).

### Nightly in CI: `qa.yml`

`.github/workflows/qa.yml` runs nightly and on demand, not on PRs:

```sh
gh workflow run qa.yml --ref <branch>
gh run download <run-id> -n qa-artifacts
```

It sets up kind with metrics-server and the demo workload, the second
cluster (`setup.sh --staging`), the limited user, helm and a small real
Prometheus (`scripts/test-cluster/prometheus.yaml`, CI only), then runs the
smoke suite and every `qa/*.test.mjs` through `qa.sh`.

The app (and the CLI, and tauri-driver) is built once in a `build` job; the
scenarios run in eight shards once it is done, each on its own runner with
its own clusters (`qa.sh --shard I/8`, the reusable `qa-shard.yml`). The
scenarios that measure a release build (`RELEASE_SCENARIOS` in qa.yml:
`idle-memory`, `growth-memory`, `multicluster`, `stream-perf`) run in a
shard of their own, after a `build-release` job that builds the fat-LTO
binary in parallel. A full run takes about 30 minutes.

`lib/shard.mjs` deals the files out by their run time in `qa-weights.json`
(seconds per file from CI runs; a file not listed counts as 60 s), heaviest
first, so the shards take about the same time. Refresh the weights after a
full run or two (several are averaged):

```sh
gh run download <run-id> -n qa-artifacts -D /tmp/qa-1
node desktop/e2e/lib/shard.mjs --weights /tmp/qa-1/results.jsonl [/tmp/qa-2/results.jsonl] > desktop/e2e/qa-weights.json
```

With `-f scenario='<names>'` the named scenarios run in one shard (the
release ones in the release shard). A run on `main` is never cancelled by a
later one; on a branch, a new dispatch of the same scenarios cancels the
older one. A `report`
job merges the shards: the report goes to the job summary, and the
screenshots, page text and logs (`run-shard-N.log`, `run-shard-release.log`) are the `qa-artifacts`
artifact, as before.

### Performance budgets

Performance numbers measured in WebKitGTK fail CI when they pass a limit
(#115). Each limit sits next to the numbers it was set from, with about
2.5-4x headroom over the slowest CI runner seen; noisy numbers (frame max,
the worst window, anything the cluster paces) are only reported.

| Where | Runs | Checked |
| --- | --- | --- |
| `bench.mjs`, `BUDGET` | integration.yml, every PR (debug build) | 10k snapshot, batch apply+render mean and p95, frame p95, fps |
| `qa/stream-perf.test.mjs`, `LOG_BUDGET`, `TERM_BUDGET`, `YES_BUDGET`, `WATCH_BUDGET` | qa.yml, nightly and on demand (release build) | 50k-line log burst, 10 MB in a pod terminal and a local shell, `yes` then Ctrl-C, 5k-pod watch snapshot |
| `qa/idle-memory.test.mjs` | qa.yml | RSS and PSS after 30 s idle |

`BENCH_BUDGET=off` and `QA_PERF_BUDGET=off` turn the checks off (the numbers
are still reported). When a change makes something legitimately slower,
raise the limit in the same PR and say why there.

## Running locally

`qa.sh` above does all of this for you. By hand: you need the kind cluster (`bash scripts/test-cluster/setup.sh`), plus
`WebKitWebDriver` (Ubuntu: `sudo apt install webkit2gtk-driver`, renamed
`webkitgtk-webdriver` in newer releases), `tauri-driver`
(`cargo install tauri-driver --locked`) and, if you don't want windows opening
on your desktop, `xvfb-run` (`sudo apt install xvfb`).

```sh
# Build the app with the frontend embedded. This is what
# `cargo tauri build --debug --no-bundle` does.
npm --prefix desktop/ui-src ci
npm --prefix desktop/ui-src run build
cargo build -p nauvi-desktop --features tauri/custom-protocol

npm --prefix desktop/e2e ci
xvfb-run -a -s "-screen 0 1600x1000x24" npm --prefix desktop/e2e test
xvfb-run -a -s "-screen 0 1600x1000x24" npm --prefix desktop/e2e run bench   # serves ui-src with Vite on :1420
```

The app gets a kubeconfig that holds only `kind-nauvi-test`, so the
current context in your own kubeconfig doesn't matter. These environment
variables are optional:

| variable | default |
| --- | --- |
| `NAUVI_APP` | `$CARGO_TARGET_DIR` (or `target`)`/debug/nauvi-desktop` |
| `TAURI_DRIVER` / `WEBKIT_DRIVER` | `tauri-driver` / `WebKitWebDriver` on `PATH` |
| `E2E_CONTEXT` | `kind-nauvi-test` |
| `E2E_ARTIFACTS` | `desktop/e2e/artifacts` |
| `E2E_DRIVER_PORT` | `4444` (the native driver uses the next port) |
| `BENCH_SECONDS` / `BENCH_PORT` | `30` / `1420` |

If you run several copies at once, give each its own `E2E_DRIVER_PORT` and
`BENCH_PORT`.

Rebuild the frontend before the app (`npm run build`, then `cargo build`).
The app embeds `ui-src/dist` at compile time, so a stale `dist` gives you a
UI without the current `data-testid`s.

Under Xvfb, WebKitGTK worked without `WEBKIT_DISABLE_COMPOSITING_MODE` or
`LIBGL_ALWAYS_SOFTWARE`, both on the CI runner and locally (WebKitGTK 2.50).
CI sets neither.

A plain `cargo build` without `tauri/custom-protocol` loads `devUrl`
(`http://localhost:1420`) instead of the embedded frontend. The smoke suite
doesn't start Vite, so a passing run shows that the embedded assets were the
ones loaded.
