<script lang="ts">
  import { shownName } from "../shownName";
  import { onDestroy, onMount } from "svelte";
  import type { Snippet } from "svelte";
  import ActionBar from "./ActionBar.svelte";
  import type { DockTabSpec } from "../dock";
  import { closeDetail } from "../stores/detail.svelte";
  import type { Target } from "../stores/detail.svelte";

  /** The top of every detail panel (#615): the title (the kind, then the
   *  object), the action bar, and the same Overview / YAML tab row for
   *  every kind (plus Security where there is one). It stays in view while
   *  the panel scrolls. */
  interface Props {
    target: Target;
    disabled?: boolean;
    tabs: { id: string; label: string }[];
    tab: string;
    dockSpec?: (spec: DockTabSpec) => DockTabSpec;
    /** After the tabs, on the right (a CRD's View instances). */
    extra?: Snippet;
  }
  let { target, disabled = false, tabs, tab = $bindable(), dockSpec, extra }: Props = $props();

  let top = $state<HTMLDivElement | null>(null);
  /** Edit YAML (and E on the row): the YAML tab, with the keyboard in the
   *  editor once it is there. */
  let polling: ReturnType<typeof setInterval> | undefined;
  onDestroy(() => clearInterval(polling));
  function editYaml() {
    tab = "yaml";
    clearInterval(polling);
    // ponytail: the editor is created after the tab; look for it for a
    // second, then give up (the tab is open either way).
    let tries = 0;
    const id = (polling = setInterval(() => {
      const editor = top?.parentElement?.querySelector<HTMLElement>(".cm-content");
      if (editor || ++tries > 20) {
        clearInterval(id);
        editor?.focus({ preventScroll: true });
      }
    }, 50));
  }
  // Opened with E from the table: on the YAML tab already.
  onMount(() => {
    if (tab === "yaml") editYaml();
  });
</script>

<div class="top" bind:this={top}>
  <div class="header">
    <!-- The kind, then the object: a long title breaks after the
         namespace's slash first (#384). -->
    <h2 class="name">
      <span class="kind">{target.resource.kind}</span>
      <span class="title">{#if target.namespace}{shownName(target.namespace)}/<wbr />{/if}{shownName(target.name)}</span>
    </h2>
    <button type="button" class="close" aria-label="Close details" title="Close (Esc)" onclick={closeDetail}>✕</button>
  </div>
  <ActionBar {target} {disabled} onEdit={editYaml} {dockSpec} />
  <div class="tabs" role="tablist" aria-label="Details">
    {#each tabs as t (t.id)}
      <button
        type="button"
        role="tab"
        aria-selected={tab === t.id}
        class:active={tab === t.id}
        onclick={() => (tab = t.id)}>{t.label}</button
      >
    {/each}
    {@render extra?.()}
  </div>
</div>

<style>
  /* The title, the actions and the tabs stay in view while the panel scrolls. */
  .top {
    position: sticky;
    top: 0;
    z-index: 3;
    background: var(--bg-raised);
    border-bottom: 1px solid var(--border);
  }
  .header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 16px 4px;
    overflow-wrap: anywhere;
  }
  /* Clear of the Widen button, which App.svelte lays over the header's
     right end: a long title wraps before it, never under it (#384). */
  .name {
    min-width: 0;
    margin: 0;
    padding-right: 34px;
    line-height: 1.3;
    font-size: var(--text-lg);
    font-weight: var(--weight-semibold);
  }
  .kind {
    margin-right: 4px;
    font-size: var(--text-sm);
    font-weight: 400;
    color: var(--text-muted);
  }
  .title {
    font-size: var(--text-lg);
    color: var(--text);
  }
  .close {
    background: transparent;
    color: var(--text-muted);
    border: none;
    font-size: 14px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .close:hover {
    color: var(--text);
  }
  .tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 12px;
  }
  .tabs button[role="tab"] {
    background: transparent;
    border: none;
    border-bottom: 2px solid transparent;
    color: var(--text-muted);
    padding: 6px 10px;
    font-size: var(--text-base);
    cursor: pointer;
  }
  .tabs button[role="tab"]:hover {
    color: var(--text);
  }
  .tabs button[role="tab"].active {
    color: var(--text);
    border-bottom-color: var(--accent);
  }
</style>
