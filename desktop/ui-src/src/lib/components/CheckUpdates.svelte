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
      title={note && !busy
        ? `${note.text}. Check again (answers are reused for ten minutes)`
        : "Ask the registries which newer tags the images shown have"}
      aria-label="Check for updates"
      disabled={!ready || !!tagChecks.busy}
      aria-busy={busy}
      onclick={() => run(false)}
      ><svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M4 7l4-4 4 4" /></svg><span class="label"
        >{busy ? "Checking…" : "Check for updates"}</span
      ></button
    >
    <!-- What the last check found, for a screen reader; the badges and
         the button's tooltip show it. -->
    <span class="sr-only" role="status" data-testid="check-note">{note && !busy ? note.text : ""}</span>
    {#if note && !busy}
      <button
        type="button"
        class="btn refresh"
        aria-label="Refresh"
        title="Ask the registries again, past the ten-minute cache"
        onclick={() => run(true)}
        ><svg class="icon" viewBox="0 0 16 16" aria-hidden="true"
          ><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.8h-2.8" /></svg
        ></button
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
    gap: 4px;
    min-width: 0;
    flex-shrink: 0;
  }
  .refresh {
    padding: 4px 6px;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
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
  .pop {
    position: absolute;
    top: calc(100% + 6px);
    /* Under the button, towards the table: it is never near the window's
       left edge (the namespace picker and the filter come first). */
    right: 0;
    z-index: 30;
    width: 320px;
    max-width: calc(100vw - 32px);
    box-shadow: var(--shadow-pop);
  }
  /* Beside the inspector: the button keeps its icon. */
  @container toolbar (max-width: 720px) {
    .label {
      display: none;
    }
  }
</style>
