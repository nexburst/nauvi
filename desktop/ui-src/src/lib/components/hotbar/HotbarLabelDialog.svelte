<script lang="ts">
  import { defaultLabel, HOTBAR_LABEL_MAX } from "../../hotbar";
  import { contextLabel } from "../../stores/catalog.svelte";
  import { closeHotbarLabel, labelDialog, setHotbarLabel } from "../../stores/hotbar.svelte";
  import { settings } from "../../stores/settings.svelte";

  /** Edit label… from a hotbar item's menu (#683). Empty: made from the
   *  cluster's name. */
  const id = labelDialog.id;
  const made = defaultLabel(contextLabel(id));
  let label = $state(settings.current.hotbar.find((i) => i.context === id)?.label ?? "");

  function select(node: HTMLInputElement) {
    node.focus();
    node.select();
  }

  function onsubmit(e: SubmitEvent) {
    e.preventDefault();
    setHotbarLabel(id, label);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeHotbarLabel();
    }
  }
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={(e) => e.target === e.currentTarget && closeHotbarLabel()}>
  <div class="dialog" role="dialog" aria-modal="true" aria-label="Hotbar label" data-testid="hotbar-label-dialog">
    <form {onsubmit}>
      <h2>Hotbar label of {contextLabel(id)}</h2>
      <label>
        <span>Label, at most {HOTBAR_LABEL_MAX} characters</span>
        <input
          class="input"
          aria-label="Hotbar label"
          placeholder={made}
          maxlength={HOTBAR_LABEL_MAX}
          spellcheck="false"
          bind:value={label}
          use:select
        />
      </label>
      <p class="muted">Leave it empty to use {made}, made from the cluster's name.</p>
      <div class="buttons">
        <button type="button" class="btn" onclick={closeHotbarLabel}>Cancel</button>
        <button type="submit" class="btn primary">Save</button>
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
    width: min(380px, calc(100vw - 32px));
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
