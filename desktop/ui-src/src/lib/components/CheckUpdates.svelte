<script lang="ts">
  import type { ResourceKind } from "../bindings";
  import { currentContextName } from "../stores/app.svelte";
  import { tableExport } from "../stores/tableExport.svelte";
  import { canCheck, checkRows, tagChecks } from "../stores/tagCheck.svelte";
  import { progressLabel, progressTitle } from "../tagBadges";
  import TagConsent from "./TagConsent.svelte";

  /** "Check for updates" on the Pods and workload lists (#648): asks the
   *  registries once per distinct image of the rows shown (capped, a few
   *  at a time), after the consent prompt names every host. The Image
   *  column then shows a badge per row. "Check again" asks again past
   *  the ten-minute cache. */
  let { kind }: { kind: ResourceKind } = $props();

  const offered = $derived(canCheck(kind));
  const ready = $derived(tableExport()?.kind.id === kind.id);
  const busy = $derived(tagChecks.busy === kind.id);
  const note = $derived(tagChecks.notes.get(kind.id));
  /** How far this list's check is, once the registries are being asked. */
  const progress = $derived(busy ? tagChecks.progress : null);
  /** After a check of this list, the button asks again past the cache
   *  (the issue's Refresh). */
  const again = $derived(!!note && !busy);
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
      title={busy
        ? progressTitle(progress)
        : again
          ? `${note?.text}. Ask the registries again, past the ten-minute cache`
          : "Ask the registries which newer tags the images shown have"}
      aria-label={again ? "Check again" : "Check for updates"}
      disabled={!ready || !!tagChecks.busy}
      aria-busy={busy}
      onclick={() => run(again)}
      ><svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M4 7l4-4 4 4" /></svg><span class="label"
        >{busy ? progressLabel(progress) : again ? "Check again" : "Check for updates"}</span
      ></button
    >
    {#if progress}
      <!-- Along the button's bottom edge, growing as images are answered;
           it stays when the label is hidden in the narrow toolbar. Beside
           the button, not in it: a button's content is not read as roles. -->
      <span
        class="bar"
        role="progressbar"
        aria-label="Images checked"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.done}
        aria-valuetext={`${progress.done} of ${progress.total} images`}
        data-testid="check-progress"
        ><span class="fill" style:width={`${progress.total ? (100 * progress.done) / progress.total : 0}%`}></span></span
      >
    {/if}
    <!-- What the last check found, for a screen reader; the badges and
         the button's tooltip show it. -->
    <span class="sr-only" aria-live="polite" data-testid="check-note">{note && !busy ? note.text : ""}</span>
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
  .bar {
    position: absolute;
    left: 1px;
    right: 1px;
    bottom: 1px;
    height: 3px;
    border-radius: 0 0 6px 6px;
    overflow: hidden;
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    pointer-events: none;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width 0.2s ease-out;
  }
  @media (prefers-reduced-motion: reduce) {
    .fill {
      transition: none;
    }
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
