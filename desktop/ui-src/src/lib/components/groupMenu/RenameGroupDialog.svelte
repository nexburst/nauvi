<script lang="ts">
  import { defaultSourceName } from "../../groupMenu";
  import { shownLines, shownName } from "../../shownName";
  import {
    closeRenameGroup,
    renameGroupDialog,
    renameSource,
    sourceLabel,
  } from "../../stores/groupMenu.svelte";
  import { settings } from "../../stores/settings.svelte";

  /** Rename… from a group header's menu (#682): the name nauvi shows for
   *  a kubeconfig source. Empty: its file name. The file is not changed. */
  const source = renameGroupDialog.source ?? "";
  const fallback = shownName(defaultSourceName(source));
  let name = $state(settings.current.source_names?.[source] ?? "");

  function select(node: HTMLInputElement) {
    node.focus();
    node.select();
  }

  function onsubmit(e: SubmitEvent) {
    e.preventDefault();
    renameSource(source, name);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeRenameGroup();
    }
  }
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={(e) => e.target === e.currentTarget && closeRenameGroup()}>
  <div class="dialog" role="dialog" aria-modal="true" aria-label="Rename group" data-testid="rename-group-dialog">
    <form {onsubmit}>
      <h2>Rename {sourceLabel(source)}</h2>
      <label>
        <span>Name shown in nauvi</span>
        <input class="input" aria-label="Group name" placeholder={fallback} spellcheck="false" bind:value={name} use:select />
      </label>
      <p class="muted" title={shownLines(source)}>
        Leave it empty to show {source ? "the file name" : "the default name"}, {fallback}. The file is not changed.
      </p>
      <div class="buttons">
        <button type="button" class="btn" onclick={closeRenameGroup}>Cancel</button>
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
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--text-muted);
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
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 14px;
  }
</style>
