<script lang="ts" module>
  import type { IconName } from "../icons/icons";

  export type QuickVerb = "logs" | "shell" | "edit";
  export interface Quick {
    verb: QuickVerb;
    label: string;
    /** Its key on a focused row (keys.ts), for the tooltip. */
    key: string;
    icon: IconName;
  }

  /** A quick action's button, and the row's ⋮ (px): 24 px, the smallest
   *  target WCAG 2.5.8 passes without spacing, as the buttons touch. */
  const BUTTON_PX = 24;
  /** Quick actions a row shows: a pod's Logs, Shell and Edit YAML, so with
   *  the ⋮ its column is 96 px (#614). */
  export const MAX_QUICK = 3;
  /** The actions column's padding, both sides together. */
  const PAD_PX = 0;

  /** The width of a table's actions column (#614): room for `n` quick
   *  actions and the ⋮, reserved on every row, so they never cover a cell. */
  export function actionsWidth(n: number): number {
    return PAD_PX + (n + 1) * BUTTON_PX;
  }
</script>

<script lang="ts">
  import Icon from "../icons/Icon.svelte";

  /** A row's own actions on hover (#482), so the ⋮ menu is not the only
   *  way to them. In the row's actions column, before its ⋮ (#614). */
  let { name, items, run }: { name: string; items: Quick[]; run: (e: MouseEvent, verb: QuickVerb) => void } = $props();
</script>

<div class="quick" data-testid="row-quick">
  {#each items as q (q.verb)}
    <button
      type="button"
      class="quick-btn"
      tabindex="-1"
      data-testid="row-{q.verb}"
      aria-label="{q.label} of {name}"
      title="{q.label} ({q.key})"
      onclick={(e) => run(e, q.verb)}><Icon name={q.icon} size={15} /></button
    >
  {/each}
</div>

<style>
  .quick {
    display: flex;
    align-items: center;
  }
  .quick-btn {
    all: unset;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    /* Compact rows are 22 px. */
    max-height: 100%;
    border-radius: 5px;
    color: var(--text-muted);
    cursor: pointer;
  }
  .quick-btn:hover {
    color: var(--accent);
    background: var(--bg-hover);
  }
</style>
