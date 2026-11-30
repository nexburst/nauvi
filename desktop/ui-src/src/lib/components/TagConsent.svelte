<script lang="ts">
  import { onMount } from "svelte";
  import { registryName } from "../registryTags";

  /** The consent asked before a registry is first contacted (#648): names
   *  every host, then Allow (these hosts, until the app quits), Always
   *  allow any registry (turns on Settings → "Always allow registry
   *  look-ups", for every registry, not only these) or Cancel. Nothing is
   *  asked before an answer. */
  let { hosts, answer }: { hosts: string[]; answer: (a: "once" | "always" | null) => void } = $props();

  const names = $derived(hosts.map(registryName));
  let first = $state<HTMLButtonElement | null>(null);
  onMount(() => first?.focus({ preventScroll: true }));

  function join(list: string[]): string {
    if (list.length <= 1) return list[0] ?? "";
    return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
  }
</script>

<!-- Escape answers Cancel from any of its buttons. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="consent"
  role="group"
  aria-label="Allow registry look-ups"
  data-testid="tag-consent"
  tabindex="-1"
  onkeydown={(e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      answer(null);
    }
  }}
>
  {#if names.length <= 2}
    <p>This asks <strong>{join(names)}</strong> for {names.length === 1 ? "its" : "their"} tags, from your computer.</p>
  {:else}
    <p>This asks these {names.length} registries for their tags, from your computer:</p>
    <ul data-testid="tag-consent-hosts">
      {#each names as h (h)}<li class="mono">{h}</li>{/each}
    </ul>
  {/if}
  <p class="muted small">Private registries use your docker login, never the cluster's pull secrets.</p>
  <div class="actions">
    <button type="button" class="btn primary small" bind:this={first} onclick={() => answer("once")}>Allow</button>
    <button
      type="button"
      class="btn small"
      title="Turns on Settings → Clusters → Always allow registry look-ups: any registry is asked without this prompt"
      onclick={() => answer("always")}>Always allow any registry</button
    >
    <button type="button" class="btn small" onclick={() => answer(null)}>Cancel</button>
  </div>
</div>

<style>
  .consent {
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 6px 8px;
    margin-top: 2px;
    font-size: 12px;
    background: var(--bg-card);
  }
  p {
    margin: 2px 0;
    overflow-wrap: anywhere;
  }
  ul {
    margin: 2px 0;
    padding-left: 18px;
  }
  .small {
    font-size: 11px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 4px;
  }
  .btn.small {
    padding: 1px 8px;
    font-size: 11px;
  }
  .mono {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    overflow-wrap: anywhere;
  }
</style>
