<script lang="ts">
  // A state's glyph in a table cell (#614): the same icon for the same state
  // in every table (stateGlyph.ts), in the colour of its cell, so the state
  // does not rest on colour alone. Decoration: the cell's text names it.
  import Icon from "../icons/Icon.svelte";
  import { stateIcon, type State } from "../stateGlyph";

  let { state, size = 14 }: { state: State; size?: number } = $props();
</script>

<span class="glyph" data-testid="state-glyph" data-state={state}><Icon name={stateIcon(state)} {size} /></span>

<style>
  .glyph {
    display: inline-flex;
    flex-shrink: 0;
    --icon-stroke: 2;
  }
</style>
