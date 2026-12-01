<script lang="ts">
  import { contextLabel } from "../../stores/catalog.svelte";
  import { shownName } from "../../shownName";
  import { closeRename, rename, renameDialog } from "../../stores/clusterMenu.svelte";
  import { contextSettings } from "../../stores/settings.svelte";

  /** Rename… from the cluster tree's menu (#681): the display name only,
   *  in nauvi; the kubeconfig is not changed. Empty: the context name. */
  const id = renameDialog.id;
  let name = $state(contextSettings(id).display_name);

  function select(node: HTMLInputElement) {
    node.focus();
    node.select();
  }

  function onsubmit(e: SubmitEvent) {
    e.preventDefault();
    rename(id, name);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeRename();
    }
  }
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={(e) => e.target === e.currentTarget && closeRename()}>
  <div class="dialog" role="dialog" aria-modal="true" aria-label="Rename cluster" data-testid="rename-dialog">
    <form {onsubmit}>
    <h2>Rename {contextLabel(id)}</h2>
    <label>
      <span>Name shown in nauvi</span>
      <input class="input" aria-label="Display name" placeholder={shownName(id)} spellcheck="false" bind:value={name} use:select />
    </label>
    <p class="muted">Leave it empty to show the context name, {shownName(id)}. Your kubeconfig is not changed.</p>
    <div class="buttons">
      <button type="button" class="btn" onclick={closeRename}>Cancel</button>
      <button type="submit" class="btn primary">Rename</button>
    </div>
    </form>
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
    width: min(420px, calc(100vw - 32px));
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
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--text-muted);
  }
  p {
    margin: 8px 0 0;
    font-size: 12px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--text-muted);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 14px;
  }
</style>
