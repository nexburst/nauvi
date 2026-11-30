<script lang="ts">
  import { currentContextName } from "../stores/app.svelte";
  import { tagChecks } from "../stores/tagCheck.svelte";
  import { overviewLine } from "../tagBadges";

  /** The Workloads overview's line about newer tags (#648): only after
   *  "Check for updates" ran on a list of this cluster, never at start-up
   *  (nothing asks a registry on its own). */
  const line = $derived(overviewLine(tagChecks.workloads.get(currentContextName()) ?? new Map()));
</script>

{#if line}
  <p class="tags-line" data-testid="tag-updates-line">
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 13V3M4 7l4-4 4 4" /></svg>
    {line}<span class="muted"> · from the last Check for updates</span>
  </p>
{/if}

<style>
  .tags-line {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 0 12px;
    font-size: 12px;
  }
  svg {
    flex: none;
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
