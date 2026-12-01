<script lang="ts">
  import { shownName } from "../shownName";
  import AgentSettings from "./AgentSettings.svelte";
  import ImageSecuritySettings from "./ImageSecuritySettings.svelte";
  import { onMount } from "svelte";
  import { api, visibleCluster } from "../cluster";
  import { commands } from "../bindings";
  import type { PrometheusStatus, RowHeight, Theme, TimeZone } from "../bindings";
  import { DEFAULT_DETAIL_WIDTH, prometheusSettingError, TAIL_OPTIONS } from "../settings";
  import type { LogDefaults } from "../settings";
  import { currentContextName, kinds } from "../stores/app.svelte";
  import { canCheck, showImageColumn } from "../stores/tagCheck.svelte";
  import { closeSettings } from "../stores/keyboard.svelte";
  import { contextLabel, openClusterSettings } from "../stores/catalog.svelte";
  import {
    applyAppearance,
    contextSettings,
    settings,
    updateContext,
    updateSettings,
    zoomIn,
    zoomOut,
    zoomReset,
  } from "../stores/settings.svelte";
  import HelmRepos from "./helm/HelmRepos.svelte";
  import MetricsOffer from "./helm/MetricsOffer.svelte";
  import AboutSection from "./AboutSection.svelte";
  import AskAiSettings from "./AskAiSettings.svelte";
  import { loadCharts } from "../stores/helmCharts.svelte";
  import { checkForUpdates, updates } from "../stores/updates.svelte";
  import { checkSummary } from "../updates";
  import { help } from "../stores/help.svelte";
  import { isMacPlatform, shortcutHint } from "../keys";
  import { clampTerminalFont, DEFAULT_ZOOM, MAX_TERMINAL_FONT, MIN_TERMINAL_FONT, ZOOM_STEPS } from "../zoom";
  import { clampEditorFont, MAX_EDITOR_FONT, MIN_EDITOR_FONT, ROW_HEIGHTS, TAB_SIZES } from "../preferences";
  import { clusterStateText, IDLE_CHOICES, idleChoiceLabel } from "../idle";
  import { backgroundClusters } from "../stores/clusterStates.svelte";

  const mac = isMacPlatform();
  const zoomHint = `${shortcutHint("zoomIn", mac)}, ${shortcutHint("zoomOut", mac)} and ${shortcutHint("zoomReset", mac)} zoom this window; others take it when they open`;

  /** The Settings page (gear in the header, Mod+, or the palette). Every
   *  change applies and is saved at once. */
  const current = $derived(settings.current);

  const THEMES: { value: Theme; label: string }[] = [
    { value: "system", label: "System" },
    { value: "dark", label: "Dark" },
    { value: "light", label: "Light" },
  ];

  function setTheme(theme: Theme) {
    updateSettings({ theme });
    applyAppearance();
  }

  function setLogs(change: Partial<LogDefaults>) {
    updateSettings({ logs: { ...current.logs, ...change } });
  }

  function resetWidth() {
    updateSettings({ detail_width: DEFAULT_DETAIL_WIDTH });
    applyAppearance();
  }

  const ZONES: { value: TimeZone; label: string }[] = [
    { value: "local", label: "Local time" },
    { value: "utc", label: "UTC" },
  ];

  // Start at login (#330) lives in the OS (an autostart entry), not in the
  // settings file: read it when the page opens.
  let autostart = $state<boolean | null>(null);
  let autostartError = $state("");
  let autostartBusy = $state(false);

  async function readAutostart() {
    try {
      autostart = await commands.cmdAutostartEnabled();
      autostartError = "";
    } catch (e) {
      autostartError = String(e);
    }
  }

  async function setAutostart(box: HTMLInputElement) {
    const enabled = box.checked;
    autostartBusy = true;
    try {
      autostart = await commands.cmdAutostartSet(enabled);
      autostartError = "";
    } catch (e) {
      await readAutostart();
      autostartError = String(e);
    } finally {
      autostartBusy = false;
      // Show what the OS has, also when the change failed.
      box.checked = autostart === true;
    }
  }

  const tailLabel = (t: string) => (t === "all" ? "All lines" : `${t} lines`);

  // Prometheus (#47) is set per context: the current one.
  const context = currentContextName();
  // svelte-ignore state_referenced_locally
  let promValue = $state(contextSettings(context).prometheus ?? "");
  const promError = $derived(prometheusSettingError(promValue));
  let promStatus = $state<PrometheusStatus | null>(null);
  let promStatusError = $state("");
  let promChecking = $state(false);

  async function checkPrometheus(redetect: boolean) {
    promChecking = true;
    try {
      promStatus = await api(visibleCluster()).cmdPrometheusStatus(redetect);
      promStatusError = "";
    } catch (e) {
      promStatusError = String(e);
    } finally {
      promChecking = false;
    }
  }

  async function savePrometheus() {
    const value = promValue.trim();
    if (promError || value === (contextSettings(context).prometheus ?? "")) return;
    // The backend detects again once it has the new value.
    await updateContext(context, { prometheus: value });
    await checkPrometheus(false);
  }

  onMount(() => {
    void readAutostart();
    void checkPrometheus(false);
    void loadCharts();
  });

  // One section at a time (the list on the left), or every one that has the
  // searched text. "All settings" is the whole page in one scroll.
  const SECTIONS = [
    { id: "appearance", label: "Appearance" },
    { id: "editor", label: "Editor and logs" },
    { id: "app", label: "Startup and updates" },
    { id: "clusters", label: "Clusters" },
    { id: "metrics", label: "Metrics" },
    { id: "helm", label: "Helm" },
    { id: "agents", label: "Agents (MCP)" },
    { id: "image-security", label: "Image security" },
    { id: "keyboard", label: "Keyboard" },
    { id: "about", label: "About nauvi" },
    { id: "all", label: "All settings" },
  ];
  const SECTION_KEY = "nauvi.settings.section";

  function lastSection(): string {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(SECTION_KEY);
    } catch {
      // Storage blocked: the first section.
    }
    if (saved === "all") return saved;
    // Help → About opens this page on About (AboutSection clears the flag).
    if (help.showAbout) return "about";
    return SECTIONS.some((s) => s.id === saved) ? saved! : SECTIONS[0].id;
  }

  let section = $state(lastSection());
  let q = $state("");
  const searching = $derived(q.trim() !== "");
  const on = (id: string) => searching || section === "all" || section === id;
  let pane = $state<HTMLElement | null>(null);
  let matches = $state(1);

  function pick(id: string) {
    section = id;
    q = "";
    pane?.scrollTo({ top: 0 });
    try {
      localStorage.setItem(SECTION_KEY, id);
    } catch {
      // Storage blocked: remembered for this window only.
    }
  }

  // The search keeps the sections that have the text anywhere in them.
  $effect(() => {
    const needle = q.trim().toLowerCase();
    let n = 0;
    for (const f of pane?.querySelectorAll("fieldset") ?? []) {
      const miss = needle !== "" && !(f.textContent ?? "").toLowerCase().includes(needle);
      f.classList.toggle("nomatch", miss);
      if (!miss) n++;
    }
    matches = n;
  });

  function focus(node: HTMLElement) {
    node.focus();
  }

  // The section in view (#617): with every section on the page (All
  // settings, a search), the list shows where the scroll is.
  let inView = $state("");
  function spy() {
    const el = pane;
    if (!el) return;
    const top = el.getBoundingClientRect().top + 8;
    let here = "";
    for (const f of el.querySelectorAll<HTMLElement>("[data-section]")) {
      if (f.hidden || f.classList.contains("nomatch") || f.getClientRects().length === 0) continue;
      here ||= f.dataset.section ?? "";
      if (f.getBoundingClientRect().bottom > top) {
        here = f.dataset.section ?? "";
        break;
      }
    }
    inView = here;
  }
  $effect(() => {
    void section;
    void q;
    queueMicrotask(spy);
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={(e) => e.target === e.currentTarget && closeSettings()}>
  <div class="dialog" role="dialog" aria-modal="true" aria-label="Settings" data-testid="settings">
    <div class="head">
      <h2>Settings</h2>
      <button type="button" class="x" title="Close (Esc)" use:focus onclick={closeSettings}><svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" /></svg><span class="sr">Close</span></button>
    </div>

    <div class="body">
      <div class="side">
        <input class="input search" type="search" aria-label="Search settings" placeholder="Search settings" bind:value={q} />
        <div class="tabs" role="tablist" aria-label="Settings sections" aria-orientation="vertical">
          {#each SECTIONS as s (s.id)}
            <button
              type="button"
              role="tab"
              class="tab"
              class:all={s.id === "all"}
              aria-selected={!searching && section === s.id}
              class:here={(searching ? matches > 0 : section === "all") && inView === s.id}
              aria-current={(searching ? matches > 0 : section === "all") && inView === s.id ? "location" : undefined}
              onclick={() => pick(s.id)}>{s.label}</button
            >
          {/each}
        </div>
      </div>
      <div class="pane" bind:this={pane} onscroll={spy} data-testid="settings-pane">
    <!-- Each setting: its label and a one-line description on the left, the
         control on the right; help is one sentence, the rest under
         Details (#617). -->
    <fieldset data-testid="zoom-settings" data-section="appearance" hidden={!on("appearance")}>
      <legend>Theme and zoom</legend>
      <div class="setting">
        <div class="text">
          <span class="name" id="set-theme">Theme</span>
          <p class="desc">System follows your desktop's light or dark preference.</p>
        </div>
        <div class="segmented" role="radiogroup" aria-labelledby="set-theme" data-testid="theme-control">
          {#each THEMES as t (t.value)}
            <label class="seg">
              <input
                type="radio"
                name="theme"
                value={t.value}
                checked={current.theme === t.value}
                onchange={() => setTheme(t.value)}
              />
              <span>{t.label}</span>
            </label>
          {/each}
        </div>
      </div>
      <div class="setting">
        <div class="text">
          <span class="name">Zoom: <span data-testid="zoom-level">{current.zoom}%</span></span>
          <p class="desc">{zoomHint}.</p>
        </div>
        <span class="controls">
          <button type="button" class="btn" aria-label="Zoom out" disabled={current.zoom <= ZOOM_STEPS[0]} onclick={zoomOut}
            >−</button
          >
          <button
            type="button"
            class="btn"
            aria-label="Zoom in"
            disabled={current.zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
            onclick={zoomIn}>+</button
          >
          <button type="button" class="btn" disabled={current.zoom === DEFAULT_ZOOM} onclick={zoomReset}>Reset</button>
        </span>
      </div>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-term-font">Terminal font size</label>
          <p class="desc">Applies to open terminals at once.</p>
        </div>
        <span class="controls">
          <input
            id="set-term-font"
            class="input font"
            type="number"
            aria-label="Terminal font size"
            min={MIN_TERMINAL_FONT}
            max={MAX_TERMINAL_FONT}
            value={current.terminal_font_size}
            onchange={(e) => {
              const size = clampTerminalFont(e.currentTarget.valueAsNumber);
              e.currentTarget.value = String(size);
              updateSettings({ terminal_font_size: size });
            }}
          />
          px
        </span>
      </div>
    </fieldset>

    <fieldset data-testid="time-settings" data-section="appearance" hidden={!on("appearance")}>
      <legend>Times</legend>
      <div class="setting">
        <div class="text">
          <span class="name" id="set-zone">Time zone</span>
          <p class="desc">For usage charts, notifications, the footer and Jump to time in logs.</p>
        </div>
        <div class="segmented" role="radiogroup" aria-label="Time zone">
          {#each ZONES as z (z.value)}
            <label class="seg">
              <input
                type="radio"
                name="time-zone"
                value={z.value}
                checked={current.time_zone === z.value}
                onchange={() => updateSettings({ time_zone: z.value })}
              />
              <span>{z.label}</span>
            </label>
          {/each}
        </div>
      </div>
      <details class="more">
        <summary>Details</summary>
        <p>Log lines keep the time they were written with.</p>
      </details>
    </fieldset>

    <fieldset data-testid="layout-settings" data-section="appearance" hidden={!on("appearance")}>
      <legend>Layout</legend>
      <div class="setting">
        <div class="text">
          <span class="name">Table rows</span>
          <p class="desc">Compact fits more rows on the screen.</p>
        </div>
        <div class="segmented" role="radiogroup" aria-label="Table row height">
          {#each ROW_HEIGHTS as r (r.value)}
            <label class="seg">
              <input
                type="radio"
                name="row-height"
                value={r.value}
                checked={current.row_height === r.value}
                onchange={() => updateSettings({ row_height: r.value as RowHeight })}
              />
              <span>{r.label}</span>
            </label>
          {/each}
        </div>
      </div>
      <div class="setting">
        <div class="text">
          <span class="name">Detail panel width: {current.detail_width}px</span>
          <p class="desc">Drag the panel's left edge to resize it.</p>
        </div>
        <button type="button" class="btn" disabled={current.detail_width === DEFAULT_DETAIL_WIDTH} onclick={resetWidth}
          >Reset</button
        >
      </div>
      <details class="more">
        <summary>Details</summary>
        <p>The last context, view and namespaces, and each table's sort and columns, are remembered too.</p>
      </details>
    </fieldset>

    <fieldset data-testid="kubectl-settings" data-section="editor" hidden={!on("editor")}>
      <legend>Local terminal</legend>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-kubectl-match">Offer a kubectl that matches the cluster</label>
          <p class="desc">When yours is more than one minor version off, download the matching one from dl.k8s.io.</p>
        </div>
        <input
          id="set-kubectl-match"
          type="checkbox"
          checked={current.kubectl_match}
          onchange={(e) => updateSettings({ kubectl_match: e.currentTarget.checked })}
        />
      </div>
      <details class="more">
        <summary>Details</summary>
        <p>
          Its SHA-256 is checked against the one dl.k8s.io itself publishes: that catches a corrupted download, not a
          compromised dl.k8s.io. It is used only in this app's local terminals, never in place of your own.
        </p>
      </details>
    </fieldset>

    <fieldset data-testid="editor-settings" data-section="editor" hidden={!on("editor")}>
      <legend>YAML editor</legend>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-editor-font">Font size</label>
          <p class="desc">Applies to open editors at once.</p>
        </div>
        <span class="controls">
          <input
            id="set-editor-font"
            class="input font"
            type="number"
            aria-label="Editor font size"
            min={MIN_EDITOR_FONT}
            max={MAX_EDITOR_FONT}
            value={current.editor_font_size}
            onchange={(e) => {
              const size = clampEditorFont(e.currentTarget.valueAsNumber);
              e.currentTarget.value = String(size);
              updateSettings({ editor_font_size: size });
            }}
          />
          px
        </span>
      </div>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-tab-size">Tab size</label>
          <p class="desc">Tab and Enter indent by this much.</p>
        </div>
        <select
          id="set-tab-size"
          class="select"
          aria-label="Editor tab size"
          value={String(current.editor_tab_size)}
          onchange={(e) => updateSettings({ editor_tab_size: Number(e.currentTarget.value) })}
        >
          {#each TAB_SIZES.includes(current.editor_tab_size) ? TAB_SIZES : [...TAB_SIZES, current.editor_tab_size] as n (n)}
            <option value={String(n)}>{n} spaces</option>
          {/each}
        </select>
      </div>
    </fieldset>

    <fieldset data-section="editor" hidden={!on("editor")}>
      <legend>Log defaults</legend>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-tail">Tail</label>
          <p class="desc">How many lines a log view starts with.</p>
        </div>
        <select
          id="set-tail"
          class="select"
          aria-label="Default tail lines"
          value={TAIL_OPTIONS.includes(current.logs.tail) ? current.logs.tail : "200"}
          onchange={(e) => setLogs({ tail: e.currentTarget.value })}
        >
          {#each TAIL_OPTIONS as t (t)}
            <option value={t}>{tailLabel(t)}</option>
          {/each}
        </select>
      </div>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-timestamps">Show timestamps</label>
          <p class="desc">The time each line was written, before it.</p>
        </div>
        <input
          id="set-timestamps"
          type="checkbox"
          checked={current.logs.timestamps}
          onchange={(e) => setLogs({ timestamps: e.currentTarget.checked })}
        />
      </div>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-wrap">Wrap long lines</label>
          <p class="desc">Off, a long line scrolls sideways.</p>
        </div>
        <input id="set-wrap" type="checkbox" checked={current.logs.wrap} onchange={(e) => setLogs({ wrap: e.currentTarget.checked })} />
      </div>
    </fieldset>

    <fieldset data-testid="startup-settings" data-section="app" hidden={!on("app")}>
      <legend>Startup</legend>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-autostart">Start nauvi when you log in</label>
          <p class="desc">Adds the app to your desktop's startup applications.</p>
        </div>
        <input
          id="set-autostart"
          type="checkbox"
          aria-label="Start at login"
          checked={autostart === true}
          disabled={autostart === null || autostartBusy}
          onchange={(e) => setAutostart(e.currentTarget)}
        />
      </div>
      {#if autostartError}
        <p class="hint error" data-testid="autostart-error">{autostartError}</p>
      {/if}
    </fieldset>

    <fieldset data-testid="update-settings" data-section="app" hidden={!on("app")}>
      <legend>Updates</legend>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-check-updates">Check for updates automatically</label>
          <p class="desc">Asks GitHub for the latest release on start, then every 12 hours.</p>
        </div>
        <input
          id="set-check-updates"
          type="checkbox"
          checked={current.check_updates}
          onchange={(e) => updateSettings({ check_updates: e.currentTarget.checked })}
        />
      </div>
      <div class="setting">
        <div class="text">
          <span class="name">Last check</span>
          <p class="desc" data-testid="update-status">
            {#if updates.checking}
              Checking…
            {:else if updates.checkError}
              {updates.checkError}
            {:else if updates.check}
              {checkSummary(updates.check)}
            {:else}
              Not checked yet.
            {/if}
          </p>
        </div>
        <button type="button" class="btn" disabled={updates.checking} onclick={() => checkForUpdates(false)}
          >Check for updates</button
        >
      </div>
      <details class="more">
        <summary>Details</summary>
        <p>Nothing is downloaded or installed until you click Install and restart.</p>
      </details>
    </fieldset>

    <fieldset data-testid="idle-settings" data-section="clusters" hidden={!on("clusters")}>
      <legend>Background clusters</legend>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-idle">Disconnect when idle for</label>
          <p class="desc">A cluster this window does not show, left untouched this long.</p>
        </div>
        <select
          id="set-idle"
          class="select"
          aria-label="Disconnect idle clusters after"
          value={String(current.idle_disconnect_minutes)}
          onchange={(e) => updateSettings({ idle_disconnect_minutes: Number(e.currentTarget.value) })}
        >
          {#each IDLE_CHOICES.includes(current.idle_disconnect_minutes) ? IDLE_CHOICES : [current.idle_disconnect_minutes, ...IDLE_CHOICES] as n (n)}
            <option value={String(n)}>{idleChoiceLabel(n)}</option>
          {/each}
        </select>
      </div>
      {#if backgroundClusters(context).length}
        <ul class="background" data-testid="background-clusters">
          {#each backgroundClusters(context) as c (c.cluster)}
            <li>
              <span class="name">{contextLabel(c.cluster)}</span>
              <span class="muted">{clusterStateText(c)}</span>
            </li>
          {/each}
        </ul>
      {/if}
      <details class="more">
        <summary>Details</summary>
        <p>
          It stays connected while a port-forward, terminal, log stream or drain runs there, and using it connects it
          again. Clusters that sign in through a plugin stay connected.
        </p>
      </details>
    </fieldset>

    <fieldset data-testid="registry-tags-settings" data-section="clusters" hidden={!on("clusters")}>
      <legend>Container images</legend>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-registry-tags">Always allow registry look-ups</label>
          <p class="desc">Available tags and Check for updates ask the registries without asking you first.</p>
        </div>
        <input
          id="set-registry-tags"
          type="checkbox"
          checked={current.registry_tags}
          onchange={(e) => updateSettings({ registry_tags: e.currentTarget.checked })}
        />
      </div>
      <div class="setting" data-testid="tag-check-on-open">
        <div class="text">
          <label class="name" for="set-tag-check-on-open">Check for updates when a list opens</label>
          <p class="desc">
            {current.registry_tags
              ? "Pods, Deployments, StatefulSets and DaemonSets check the images shown when you open them."
              : "Needs Always allow registry look-ups."}
          </p>
        </div>
        <input
          id="set-tag-check-on-open"
          type="checkbox"
          checked={current.registry_tags && !!current.tag_check_on_open}
          disabled={!current.registry_tags}
          onchange={(e) => {
            const on = e.currentTarget.checked;
            updateSettings({ tag_check_on_open: on });
            // The badges show in the Image column: turn it on once, here,
            // so hiding it later sticks.
            if (on) for (const k of kinds.all.filter(canCheck)) showImageColumn(k);
          }}
        />
      </div>
      <details class="more">
        <summary>Details</summary>
        <p>
          Off, the first look-up at a registry asks first, naming it. The registry is asked from this computer, over
          HTTPS only. Private registries use your docker login, never the cluster's pull secrets. Nothing is asked
          until you click, or, with Check for updates when a list opens on, until you open one of those lists or
          change its namespace or filter. Answers are kept for ten minutes.
        </p>
      </details>
    </fieldset>

    {#if context}
      <fieldset data-section="clusters" hidden={!on("clusters")}>
        <legend>This cluster</legend>
        <div class="setting">
          <div class="text">
            <span class="name">{contextLabel(context)}</span>
            <p class="desc">Display name, colour, namespaces and the local terminal's folder.</p>
          </div>
          <button
            type="button"
            class="btn"
            onclick={() => {
              closeSettings();
              openClusterSettings(context);
            }}>Settings for {contextLabel(context)}…</button
          >
        </div>
      </fieldset>
    {/if}

    <fieldset data-testid="prometheus-settings" data-section="metrics" hidden={!on("metrics")}>
      <legend>Prometheus</legend>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-prometheus">Service{context ? ` for ${shownName(context)}` : ""}</label>
          <p class="desc">Empty detects it; namespace/service:port picks one; off uses only metrics-server.</p>
        </div>
        <input
          id="set-prometheus"
          class="input prom"
          aria-label="Prometheus Service"
          placeholder="Detect automatically"
          spellcheck="false"
          bind:value={promValue}
          onchange={savePrometheus}
          onkeydown={(e) => e.key === "Enter" && savePrometheus()}
        />
      </div>
      {#if promError}
        <p class="hint error" data-testid="prometheus-error">{promError}</p>
      {/if}
      <div class="setting">
        <div class="text">
          <span class="name">In use</span>
          <p class="desc" data-testid="prometheus-status">
            {#if promStatusError}
              Could not check: {promStatusError}
            {:else if !promStatus}
              Checking…
            {:else if promStatus.target}
              Using {promStatus.target}{promStatus.from_settings ? " (from Settings)" : " (detected)"}.
            {:else}
              {promStatus.note}
            {/if}
          </p>
        </div>
        <button type="button" class="btn" disabled={promChecking} onclick={() => checkPrometheus(true)}
          >Detect again</button
        >
      </div>
      {#if promStatus && !promStatus.target && !promStatus.from_settings && !promValue.trim()}
        <MetricsOffer
          addon="prometheus"
          label="Install Prometheus…"
          text="None here? Install a small one (Prometheus, kube-state-metrics, node-exporter) with helm."
          onopen={closeSettings}
        />
      {/if}
      <details class="more">
        <summary>Details</summary>
        <p>Usage charts show 1h, 6h and 24h from Prometheus, through the API server's service proxy.</p>
      </details>
    </fieldset>

    <fieldset data-testid="helm-repo-settings" data-section="helm" hidden={!on("helm")}>
      <legend>Helm repositories</legend>
      <p class="desc">Shared with the helm command line (its repositories.yaml); the charts are under Helm → Charts.</p>
      <HelmRepos />
    </fieldset>

    <div data-section="agents" hidden={!on("agents")}><AskAiSettings /></div>
    <div data-section="agents" hidden={!on("agents")}><AgentSettings /></div>

    <div data-section="image-security" hidden={!on("image-security")}><ImageSecuritySettings /></div>

    <fieldset data-testid="keyboard-settings" data-section="keyboard" hidden={!on("keyboard")}>
      <legend>Keyboard</legend>
      <div class="setting">
        <div class="text">
          <label class="name" for="set-k9s">k9s keys</label>
          <p class="desc">Adds the k9s keys that mean something else in nauvi.</p>
        </div>
        <input
          id="set-k9s"
          type="checkbox"
          data-testid="k9s-keys"
          checked={current.k9s_keys}
          onchange={(e) => updateSettings({ k9s_keys: e.currentTarget.checked })}
        />
      </div>
      <details class="more">
        <summary>Details</summary>
        <p>
          {mac ? "⌃K" : "Ctrl+K"} kills (force deletes) the focused pod{mac ? "" : ", and the command palette stays on Ctrl+P"},
          and {mac ? "⇧L" : "Shift+L"} opens a pod's previous logs. The other k9s keys ({mac ? "⌃D" : "Ctrl+D"} delete, d
          describe, {mac ? "⇧F" : "Shift+F"} port-forward, {mac ? "⇧J" : "Shift+J"} owner, o node, r restart, the sorts
          and :) always work. ? lists them all.
        </p>
      </details>
    </fieldset>

    <div data-section="about" hidden={!on("about")}><AboutSection /></div>
        {#if matches === 0}<p class="muted none">No setting matches "{q.trim()}".</p>{/if}
      </div>
    </div>
  </div>
</div>

<style>
  .x {
    background: transparent;
    border: none;
    color: var(--text-muted);
    font-size: 13px;
    width: 26px;
    height: 26px;
    border-radius: 6px;
    cursor: pointer;
  }
  .x {
    position: relative;
  }
  .x svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .x:hover {
    background: var(--bg-hover);
    color: var(--text);
  }
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    z-index: 120;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dialog {
    width: min(860px, calc(100vw - 32px));
    height: min(620px, calc(100vh - 64px));
    display: flex;
    flex-direction: column;
    background: var(--bg-raised);
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 14px 12px 20px;
    border-bottom: 1px solid var(--border);
  }
  .body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 190px minmax(0, 1fr);
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 10px;
    border-right: 1px solid var(--border);
    background: var(--bg-sunken);
    border-bottom-left-radius: 8px;
  }
  .search {
    width: 100%;
  }
  .tabs {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
  }
  .tab {
    padding: 6px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--text-muted);
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
  }
  .tab:hover {
    background: var(--bg-hover);
    color: var(--text);
  }
  .tab[aria-selected="true"] {
    background: var(--accent-soft);
    color: var(--accent);
  }
  /* "All settings" sits apart, at the foot of the list. */
  .tab.all {
    margin-top: auto;
  }
  .pane {
    min-height: 0;
    overflow-y: auto;
    padding: 2px 20px 18px;
  }
  .pane :global(fieldset.nomatch),
  fieldset[hidden] {
    display: none;
  }
  .none {
    margin: 16px 0 0;
    font-size: 13px;
  }
  /* A narrow window: the sections above the page, in a row. */
  @media (max-width: 620px) {
    .body {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }
    .side {
      border-right: none;
      border-bottom: 1px solid var(--border);
      border-radius: 0;
    }
    .tabs {
      flex-direction: row;
      flex-wrap: wrap;
    }
    .tab.all {
      margin-top: 0;
    }
  }
  h2 {
    margin: 0;
    font-size: 15px;
  }
  fieldset {
    border: none;
    padding: 0;
    margin: 20px 0 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  /* Section headings, also of the sections other components draw:
     sentence case at the heading size (#617). */
  .pane :global(legend) {
    padding: 0;
    margin-bottom: 4px;
    font-size: var(--text-lg);
    font-weight: var(--weight-semibold);
    color: var(--text);
  }
  /* One setting: what it is on the left, its control on the right. */
  .setting {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 32px;
    font-size: 13px;
  }
  .setting .text {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .setting .name {
    color: var(--text);
  }
  .setting input[type="checkbox"] {
    width: 16px;
    height: 16px;
    margin: 4px;
    flex-shrink: 0;
  }
  .desc {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .controls .btn {
    min-width: 28px;
    min-height: 26px;
  }
  /* A choice of a few: one control in segments (Theme, Time zone, rows). */
  .segmented {
    display: inline-flex;
    flex-shrink: 0;
    padding: 2px;
    gap: 2px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg-sunken);
  }
  .seg {
    position: relative;
    display: inline-flex;
    align-items: center;
    min-height: 26px;
    padding: 0 12px;
    border-radius: 6px;
    font-size: 13px;
    color: var(--text-muted);
    cursor: pointer;
  }
  .seg input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    /* No look of its own (the segment is the look), but shown: WebDriver
       clicks only what it sees. */
    appearance: none;
    -webkit-appearance: none;
    border: 0;
    border-radius: inherit;
    background: transparent;
    cursor: pointer;
  }
  .seg:hover {
    color: var(--text);
  }
  .seg:has(input:checked) {
    background: var(--bg-raised);
    color: var(--text);
    box-shadow: 0 0 0 1px var(--border-strong);
  }
  .more {
    font-size: 12px;
    color: var(--text-muted);
  }
  .more summary {
    width: fit-content;
    min-height: 24px;
    display: flex;
    align-items: center;
    color: var(--accent);
    cursor: pointer;
  }
  .more p {
    margin: 4px 0 0;
  }
  .tab.here {
    color: var(--text);
    box-shadow: inset 2px 0 0 var(--accent);
  }
  .hint {
    margin: 0;
    font-size: 12px;
  }
  .hint.error {
    color: var(--red);
  }
  .input.prom {
    width: 260px;
  }
  .input.font {
    width: 64px;
  }
  .background {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
  }
  .background li {
    display: flex;
    gap: 8px;
    min-width: 0;
  }
  .background .name {
    flex: none;
    max-width: 45%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
