<script lang="ts">
  // A backend message with its `marked` names drawn as code, never as
  // backticks (#618, lib/codeSpans.ts).
  import { codeSpans } from "../codeSpans";

  let { text }: { text: string } = $props();
  const spans = $derived(codeSpans(text));
</script>

{#each spans as s, i (i)}{#if s.code}<code>{s.text}</code>{:else}{s.text}{/if}{/each}

<style>
  code {
    font-family: var(--font-num);
    font-size: 0.92em;
    overflow-wrap: anywhere;
  }
</style>
