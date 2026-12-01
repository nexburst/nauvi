<script lang="ts">
  import { cancelRemove, confirmRemove, removeDialog } from "../../stores/clusterMenu.svelte";
  import { contextLabel } from "../../stores/catalog.svelte";
  import { nodeOf } from "../../stores/clusters.svelte";
  import CodeText from "../CodeText.svelte";

  /** Remove from kubeconfig… (#681): names the file it changes and what
   *  goes from it. "Cancel" is the safe default: focused, and what Escape
   *  does. */
  const plan = $derived(removeDialog.plan);
  const connected = $derived(nodeOf(removeDialog.id).state !== "idle");
  const linked = $derived(!!plan && plan.written !== plan.file);

  function focus(node: HTMLElement) {
    node.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      cancelRemove();
    }
  }
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={(e) => e.target === e.currentTarget && cancelRemove()}>
  <div
    class="dialog"
    role="alertdialog"
    aria-modal="true"
    aria-label="Remove from kubeconfig"
    data-testid="remove-context-dialog"
  >
    <h2>Remove {contextLabel(removeDialog.id)} from its kubeconfig?</h2>
    {#if plan}
      <p>This changes the file <code class="file" data-testid="remove-context-file">{plan.file}</code>:</p>
      <ul data-testid="remove-context-what">
        <li>the context <code>{plan.context}</code></li>
        {#if plan.cluster}<li>its cluster <code>{plan.cluster}</code>, which no other context uses</li>{/if}
        {#if plan.user}<li>its user <code>{plan.user}</code>, which no other context uses</li>{/if}
        {#if plan.current}<li>the file's current context is cleared: kubectl then has none selected</li>{/if}
      </ul>
      {#if linked}
        <p class="muted">The file is a link: the change is made in <code class="file">{plan.written}</code>.</p>
      {/if}
      {#if !plan.keeps_formatting}
        <p class="warn" data-testid="remove-context-format">
          The file's layout is one nauvi cannot edit in place: it is written again without its comments.
        </p>
      {/if}
      <p class="muted">
        kubectl and other tools that read this file no longer see it.{connected
          ? " It is disconnected in this window first."
          : ""} There is no undo here: keep a copy of the file if you may need it back.
      </p>
    {:else if !removeDialog.error}
      <p class="muted">Reading its kubeconfig…</p>
    {/if}
    {#if removeDialog.error}
      <p class="error-text" role="alert" data-testid="remove-context-error"><CodeText text={removeDialog.error} /></p>
    {/if}
    <div class="buttons">
      <button type="button" class="btn" use:focus disabled={removeDialog.busy} onclick={cancelRemove}>Cancel</button>
      {#if plan}
        <button
          type="button"
          class="btn danger-fill"
          disabled={removeDialog.busy}
          data-testid="remove-context-confirm"
          onclick={() => void confirmRemove()}>Remove from file</button
        >
      {/if}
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
    width: min(480px, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    overflow: auto;
    background: var(--bg-raised);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 18px 20px;
  }
  h2 {
    margin: 0 0 10px;
    font-size: 15px;
    overflow-wrap: anywhere;
  }
  p,
  li {
    margin: 0 0 8px;
    font-size: 13px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  ul {
    margin: 0 0 8px;
    padding-left: 20px;
  }
  li {
    margin: 0 0 2px;
  }
  code {
    font-family: var(--font-num);
    font-size: 12px;
  }
  .warn {
    padding: 6px 8px;
    border: 1px solid var(--amber);
    border-radius: 6px;
  }
  .muted {
    color: var(--text-muted);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
</style>
