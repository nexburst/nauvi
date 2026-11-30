<script lang="ts">
  import type { TagBadge } from "../tagBadges";

  /** An Image cell after "Check for updates" (#648): the image, cut when
   *  narrow, then its badge (`↑7.0.6`), coloured by the step (patch,
   *  minor, major), or a quiet `?` when its registry failed. The cell's
   *  tooltip lists the newer tags. `text` ends with the badge's text. */
  let { text, badge }: { text: string; badge: TagBadge } = $props();

  const name = $derived(text.endsWith(` ${badge.text}`) ? text.slice(0, -(badge.text.length + 1)) : text);
  const label = $derived(
    badge.tone === "error" ? "could not be checked" : `newer ${badge.tone} tag ${badge.text.replace(/^↑/, "")}`,
  );
</script>

<span class="cell"
  ><span class="name">{name}</span><span class="badge tone-{badge.tone}" data-testid="tag-badge" data-tone={badge.tone} aria-label={label}
    >{badge.text}</span
  ></span
>

<style>
  .cell {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .name {
    /* A few letters of the image stay when the cell is narrow. */
    /* It gives way well before the badge does. */
    flex: 0 10 auto;
    min-width: 3em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .badge {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0 5px;
    border-radius: 8px;
    font-size: 11px;
    line-height: 16px;
    font-family: var(--font-num, inherit);
    border: 1px solid currentColor;
  }
  .tone-patch {
    color: var(--green);
  }
  .tone-minor {
    color: var(--amber);
  }
  .tone-major {
    color: var(--red);
  }
  .tone-error {
    color: var(--text-muted);
    border-style: dashed;
  }
</style>
