<script lang="ts">
  import { shownName } from "../../shownName";
  import { catalog } from "../../stores/catalog.svelte";
  import { nodeOf } from "../../stores/clusters.svelte";
  import {
    cancelRemoveSource,
    confirmRemoveSource,
    removeSourceDialog,
    sourceLabel,
  } from "../../stores/groupMenu.svelte";
  import CodeText from "../CodeText.svelte";

  /** Remove this kubeconfig file from nauvi (#682): nauvi stops reading
   *  an added file or folder. The file is never changed or deleted. */
  const source = removeSourceDialog.source ?? "";
  const folder = catalog.sources.find((s) => s.path === source)?.kind === "folder";
  const n = removeSourceDialog.ids.length;
  const connected = $derived(removeSourceDialog.ids.some((id) => nodeOf(id).state !== "idle"));

  function focus(node: HTMLElement) {
    node.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      cancelRemoveSource();
    }
  }
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={(e) => e.target === e.currentTarget && cancelRemoveSource()}>
  <div class="dialog" role="alertdialog" aria-modal="true" aria-label="Remove from nauvi" data-testid="remove-source-dialog">
    <h2>Remove {sourceLabel(source)} from nauvi?</h2>
    <p>
      nauvi stops reading the {folder ? "folder" : "file"} <code data-testid="remove-source-path">{shownName(source)}</code>, and
      {n === 1 ? "its cluster leaves" : `its ${n} clusters leave`} the tree and the catalog.
    </p>
    <p>The {folder ? "folder and its files are" : "file is"} not changed or deleted: add it again in the catalog
      to get {n === 1 ? "it" : "them"} back.</p>
    {#if connected}
      <p class="muted">This window disconnects from {n === 1 ? "it" : "them"} first.</p>
    {/if}
    {#if removeSourceDialog.error}
      <p class="error" role="alert" data-testid="remove-source-error"><CodeText text={removeSourceDialog.error} /></p>
    {/if}
    <div class="buttons">
      <button type="button" class="btn" use:focus onclick={cancelRemoveSource}>Cancel</button>
      <button type="button" class="btn danger-fill" disabled={removeSourceDialog.busy} onclick={() => void confirmRemoveSource()}
        >Remove</button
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
  .error {
    color: var(--error-text);
  }
  code {
    overflow-wrap: anywhere;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 14px;
  }
</style>
