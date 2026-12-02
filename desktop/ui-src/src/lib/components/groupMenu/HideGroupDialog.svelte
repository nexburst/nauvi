<script lang="ts">
  import { runningText } from "../../hidden";
  import { contextLabel } from "../../stores/catalog.svelte";
  import {
    cancelHideGroup,
    confirmHideGroup,
    hideGroupDialog,
    sourceLabel,
  } from "../../stores/groupMenu.svelte";

  /** Hide all contexts in this group (#682): the cluster's Hide (ADR
   *  0007) for every cluster of a source at once. Only hidden in nauvi. */
  const running = $derived(runningText(hideGroupDialog.running));
  const n = $derived(hideGroupDialog.ids.length);
  const many = $derived(hideGroupDialog.running.forwards + hideGroupDialog.running.tabs !== 1);

  function focus(node: HTMLElement) {
    node.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      cancelHideGroup();
    }
  }
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={(e) => e.target === e.currentTarget && cancelHideGroup()}>
  <div class="dialog" role="alertdialog" aria-modal="true" aria-label="Hide group" data-testid="hide-group-dialog">
    <h2>Hide {n === 1 ? "1 cluster" : `${n} clusters`} of {sourceLabel(hideGroupDialog.source ?? "")}?</h2>
    <p data-testid="hide-group-names">{hideGroupDialog.ids.map((id) => contextLabel(id)).join(", ")}</p>
    <p>
      They leave the cluster tree, the context selector and the palette. They are only hidden in nauvi: your
      kubeconfig is not changed.
    </p>
    {#if running}
      <p class="warn" data-testid="hide-group-running">
        {running} {many ? "run" : "runs"} on them in this window. Hiding disconnects them, so {many ? "they stop" : "it stops"}.
      </p>
    {/if}
    <p class="muted">To show them again: the catalog, Show hidden, then Unhide.</p>
    {#if hideGroupDialog.error}
      <p class="error" role="alert" data-testid="hide-group-error">{hideGroupDialog.error}</p>
    {/if}
    <div class="buttons">
      <button type="button" class="btn" use:focus onclick={cancelHideGroup}>Cancel</button>
      <button type="button" class="btn primary" disabled={hideGroupDialog.busy} onclick={() => void confirmHideGroup()}
        >{running ? "Stop and hide" : "Hide"}</button
      >
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 110;
  }
  .dialog {
    width: min(440px, calc(100vw - 32px));
    background: var(--bg-raised);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 18px 20px;
  }
  h2 {
    margin: 0 0 12px;
    font-size: 15px;
    overflow-wrap: anywhere;
  }
  p {
    margin: 8px 0 0;
    font-size: 13px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--text-muted);
    font-size: 12px;
  }
  .warn {
    padding: 6px 8px;
    border: 1px solid var(--amber);
    border-radius: 6px;
  }
  .error {
    color: var(--error-text);
    overflow-wrap: anywhere;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 14px;
  }
</style>
