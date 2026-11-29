<script lang="ts">
  import { tabNamespace } from "../dock";
  import ClusterLabel from "./ClusterLabel.svelte";
  import DockPane from "./DockPane.svelte";
  import { clampHeight, labelClusters } from "../dock";
  import { currentContextName } from "../stores/app.svelte";
  import { contextLabel } from "../stores/catalog.svelte";
  import Icon from "../icons/Icon.svelte";
  import type { IconName } from "../icons/icons";
  import type { DockTab } from "../dock";
  import {
    activateDockTab,
    closeDockTab,
    dock,
    dockTabContext,
    KEEP_ABOVE,
    toggleDock,
    toggleMaximized,
  } from "../stores/dock.svelte";
  import { setDockHeight } from "../stores/settings.svelte";
  import { openLocalShell } from "../stores/localShell";
  import { isMacPlatform, shortcutHint } from "../keys";

  const NEW_SHELL_SHORTCUT = shortcutHint("newLocalShell", isMacPlatform());
  const SHORTCUT = shortcutHint("toggleDock", isMacPlatform());

  let drag: { y: number; height: number } | null = null;

  // Each tab runs on its own cluster (ADR 0007): name it once tabs of more
  // than one, or of another than the one shown, are open.
  const named = $derived.by(() => {
    return labelClusters(dock.tabs, currentContextName());
  });
  const onCluster = (cluster: string) => (cluster ? ` on ${contextLabel(cluster)}` : "");

  /** Each tab's type at a glance (#616): logs or a terminal. */
  function tabIcon(t: DockTab): IconName {
    if (t.type === "podLogs" || t.type === "workloadLogs") return "logs";
    if (t.type === "askAi") return "sparkles";
    return "terminal";
  }

  /** What the tab is attached to (#386, #616): its tooltip. */
  function tabTooltip(t: DockTab): string {
    const what = dockTabContext[t.id] ?? t.title;
    const where = t.type === "localShell" || t.type === "askAi" ? "" : onCluster(t.cluster);
    return `${what}${where} (double-click to maximize)`;
  }

  function startResize(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag = { y: e.clientY, height: dock.height };
  }

  function onResize(e: PointerEvent) {
    if (!drag) return;
    dock.height = clampHeight(drag.height + drag.y - e.clientY, window.innerHeight - KEEP_ABOVE);
  }

  function endResize() {
    if (drag && drag.height !== dock.height) setDockHeight(dock.height);
    drag = null;
  }

</script>

{#if dock.tabs.length > 0}
  <section
    class="dock"
    class:maximized={dock.maximized}
    class:collapsed={!dock.expanded}
    data-testid="dock"
    aria-label="Dock"
    style:height={dock.expanded && !dock.maximized ? `${dock.height}px` : null}
  >
    {#if dock.expanded && !dock.maximized}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="resizer"
        data-testid="dock-resizer"
        title="Drag to resize"
        onpointerdown={startResize}
        onpointermove={onResize}
        onpointerup={endResize}
        onpointercancel={endResize}
      ></div>
    {/if}
    <div class="strip">
      <div class="tabs" role="tablist">
        {#each dock.tabs as t (t.id)}
          <div class="tab" class:active={t.id === dock.active} role="presentation">
            {#if named && t.cluster && t.type !== "localShell"}
              <!-- Its cluster (ADR 0007); a part of the tab, not of its name. -->
              <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
              <span
                class="cluster"
                class:other={t.cluster !== currentContextName()}
                data-testid="dock-tab-cluster"
                title={`Runs on ${contextLabel(t.cluster)}`}
                onclick={() => activateDockTab(t.id)}
                ><ClusterLabel id={t.cluster} title={`Runs on ${contextLabel(t.cluster)}`} /></span
              >
            {/if}
            <button
              type="button"
              role="tab"
              class="label"
              aria-selected={t.id === dock.active}
              title={tabTooltip(t)}
              onclick={() => activateDockTab(t.id)}
              ondblclick={() => {
                activateDockTab(t.id);
                toggleMaximized();
              }}><Icon name={tabIcon(t)} size={14} class="type" /><span class="name" data-ns={tabNamespace(t) || undefined}>{t.title}</span></button
            >
            <button type="button" class="close" aria-label="Close {t.title}" onclick={() => closeDockTab(t.id)}
              >✕</button
            >
          </div>
        {/each}
        <button
          type="button"
          class="ctl"
          aria-label="New local terminal"
          title="New local terminal ({NEW_SHELL_SHORTCUT})"
          onclick={openLocalShell}>+</button
        >
      </div>
      <!-- The window controls (#616): named, with a 24 px hit area. -->
      <span class="window">
        <button
          type="button"
          class="win"
          aria-label={dock.maximized ? "Restore dock" : "Maximize dock"}
          title={dock.maximized ? "Restore dock" : "Maximize dock"}
          onclick={toggleMaximized}><Icon name={dock.maximized ? "restore" : "maximize"} size={14} /></button
        >
        <button
          type="button"
          class="win"
          aria-label={dock.expanded ? "Hide dock" : "Show dock"}
          title={dock.expanded ? `Hide dock (${SHORTCUT})` : `Show dock (${SHORTCUT})`}
          onclick={toggleDock}><Icon name={dock.expanded ? "chevronDown" : "chevronUp"} size={14} /></button
        >
      </span>
    </div>
    <div class="body">
      {#each dock.tabs as t (t.id)}
        <DockPane tab={t} active={dock.expanded && t.id === dock.active} />
      {/each}
    </div>
  </section>
{/if}

<style>
  .dock {
    position: relative;
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    min-height: 0;
    background: var(--bg-raised);
    border-top: 1px solid var(--border);
  }
  .dock.maximized {
    flex: 1;
  }
  .resizer {
    position: absolute;
    top: -3px;
    left: 0;
    right: 0;
    height: 6px;
    cursor: ns-resize;
    z-index: 5;
  }
  .resizer:hover {
    background: var(--accent);
    opacity: 0.4;
  }
  .strip {
    display: flex;
    align-items: stretch;
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }
  .collapsed .strip {
    border-bottom: none;
  }
  .tabs {
    display: flex;
    flex: 1;
    min-width: 0;
    overflow-x: auto;
    /* Only sideways: otherwise a vertical scrollbar shows at the strip's
       end in WebKitGTK. */
    overflow-y: hidden;
  }
  /* A styled scrollbar takes its own space below the tabs. WebKitGTK's
     default overlay scrollbar is drawn over the lower half of the tabs once
     the strip overflows, and swallows clicks on them (#116, like #106). */
  .tabs::-webkit-scrollbar {
    height: 6px;
  }
  .tabs::-webkit-scrollbar-thumb {
    background: var(--border);
    border-radius: 3px;
  }
  .tabs::-webkit-scrollbar-thumb:hover {
    background: var(--text-muted);
  }
  /* Whose it is: the namespace, drawn after the name (the same name lives
     in several namespaces). Not part of the tab's text. */
  .name[data-ns]::after {
    content: " · " attr(data-ns);
    color: var(--text-muted);
    font-family: var(--font-num);
    font-size: 10.5px;
  }
  .tab {
    display: flex;
    align-items: center;
    border-right: 1px solid var(--border);
    border-bottom: 2px solid transparent;
    flex-shrink: 0;
  }
  .tab.active {
    border-bottom-color: var(--accent);
    background: var(--bg-hover);
  }
  .label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    border: none;
    color: var(--text-muted);
    padding: 6px 4px 6px 10px;
    font-size: 12px;
    cursor: pointer;
    max-width: 280px;
    white-space: nowrap;
  }
  .label .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .label :global(.type) {
    flex-shrink: 0;
  }
  .tab.active .label {
    color: var(--text);
  }
  /* The tab's cluster (ADR 0007); stronger when the window shows another. */
  .cluster {
    display: inline-flex;
    align-items: center;
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-left: 8px;
    cursor: pointer;
    padding: 0 5px;
    border-radius: 4px;
    font-size: 11px;
    background: var(--bg-hover);
    color: var(--text-muted);
  }
  .cluster.other {
    color: var(--text);
    box-shadow: inset 0 0 0 1px var(--border);
  }
  .close,
  .ctl {
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    font-size: 12px;
    padding: 4px 8px;
  }
  .close:hover,
  .ctl:hover {
    color: var(--text);
  }
  .window {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 6px;
  }
  .win {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
  }
  .win:hover {
    color: var(--text);
    background: var(--bg-hover);
  }
  .body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  /* Collapsed: only the strip shows, the tabs keep running underneath. */
  .collapsed .body {
    display: none;
  }
</style>
