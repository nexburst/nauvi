<script lang="ts">
  import type { ResourceKind } from "../bindings";
  import { currentContextName } from "../stores/app.svelte";
  import { tableExport } from "../stores/tableExport.svelte";
  import { canCheck, checkRows, tagChecks } from "../stores/tagCheck.svelte";
  import TagConsent from "./TagConsent.svelte";

  /** "Check for updates" on the Pods and workload lists (#648): asks the
   *  registries once per distinct image of the rows shown (capped, a few
   *  at a time), after the consent prompt names every host. The Image
   *  column then shows a badge per row. Refresh asks again past the
   *  ten-minute cache. */
  let { kind }: { kind: ResourceKind } = $props();

  const offered = $derived(canCheck(kind));
  const ready = $derived(tableExport()?.kind.id === kind.id);
  const busy = $derived(tagChecks.busy === kind.id);
  const note = $derived(tagChecks.notes.get(kind.id));
  const consent = $derived(tagChecks.consent?.kindId === kind.id ? tagChecks.consent : null);

  function run(refresh: boolean) {
    const table = tableExport();
    if (!table || table.kind.id !== kind.id) return;
    void checkRows(kind, table.visibleRows(), currentContextName(), refresh);
  }
  // Leaving the list answers a pending prompt: nothing is asked.
  $effect(() => {
    const id = kind.id;
    return () => {
      if (tagChecks.consent?.kindId === id) tagChecks.consent.run(null);
    };
  });
</script>

{#if offered}
  <span class="check" data-testid="check-updates">
    <button
      type="button"
      class="btn"
      title="Ask the registries which newer tags the images shown have"
      aria-label="Check for updates"
      disabled={!ready || !!tagChecks.busy}
      aria-busy={busy}
      onclick={() => run(false)}
      ><svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M4 7l4-4 4 4" /></svg><span class="label"
        >{busy ? "Checking…" : "Check for updates"}</span
      ></button
    >
    {#if note && !busy}
      <span class="note muted" role="status" data-testid="check-note" title={note.text}>{note.text}</span>
      <button type="button" class="link" title="Ask the registries again, past the ten-minute cache" onclick={() => run(true)}
        >Refresh</button
      >
    {/if}
    {#if consent}
      <div class="pop">
        <TagConsent hosts={consent.hosts} answer={consent.run} />
      </div>
    {/if}
  </span>
{/if}

<style>
  .check {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
  }
  .icon {
    width: 12px;
    height: 12px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .note {
    font-size: 12px;
    max-width: 280px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .link {
    background: transparent;
    border: none;
    color: var(--accent);
    padding: 0;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
  .pop {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 30;
    width: 320px;
    max-width: calc(100vw - 32px);
    box-shadow: var(--shadow-pop);
  }
  /* Beside the inspector: the button keeps its icon. */
  @container toolbar (max-width: 720px) {
    .label,
    .note {
      display: none;
    }
  }
</style>
