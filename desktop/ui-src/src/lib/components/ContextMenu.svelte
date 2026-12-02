<script lang="ts">
  import { onMount } from "svelte";
  import { keyboard } from "../stores/keyboard.svelte";
  import { isTab } from "../keys";
  import Icon from "../icons/Icon.svelte";
  import type { IconName } from "../icons/icons";

  export interface MenuItem {
    /** The action's id, as `data-action` on its item (the detail panel's More, #615). */
    id?: string;
    label: string;
    danger?: boolean;
    /** Shown but not offered (e.g. while it is already running). */
    disabled?: boolean;
    /** Not offered because RBAC would refuse it (#340): says which permission is missing. */
    reason?: string;
    /** The key that does the same on a focused row (#494), shown at the end. */
    key?: string;
    /** Items of one group sit together; a rule separates groups (#607). */
    group?: string;
    /** An icon before the label (Ask AI's, as on its button). */
    icon?: IconName;
    /** A colour dot before the label (`""`: a hollow one, no colour). */
    swatch?: string;
    /** One of a set of choices: whether it is the chosen one (a radio item). */
    checked?: boolean;
    run: () => void;
  }

  interface Props {
    x: number;
    y: number;
    /** Shown above the items: which object(s) the menu is about. */
    title: string;
    items: MenuItem[];
    onclose: () => void;
    /** "end": `x` is the menu's right edge (a menu under a button, #615). */
    align?: "start" | "end";
    /** The menu's id, for a button's `aria-controls`. */
    id?: string;
  }
  let { x, y, title, items, onclose, align = "start", id }: Props = $props();

  let el = $state<HTMLDivElement | null>(null);
  let left = $state(0);
  let top = $state(0);

  // Keep the menu inside the window.
  $effect(() => {
    const w = el?.offsetWidth ?? 0;
    const h = el?.offsetHeight ?? 0;
    left = Math.max(4, Math.min(align === "end" ? x - w : x, window.innerWidth - w - 4));
    top = Math.max(4, Math.min(y, window.innerHeight - h - 4));
  });

  // While open, the menu has the keyboard: focus starts on the first item
  // and goes back where it was (the table) when the menu closes.
  onMount(() => {
    const before = document.activeElement as HTMLElement | null;
    keyboard.menus += 1;
    el?.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')?.focus();
    return () => {
      keyboard.menus -= 1;
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  });

  const off = (i: MenuItem) => !!i.disabled || !!i.reason;

  function pick(item: MenuItem | undefined) {
    if (!item || off(item)) return;
    onclose();
    item.run();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape" || isTab(e)) {
      e.preventDefault();
      onclose();
      return;
    }
    const all = [...(el?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
    if (all.length === 0) return;
    const at = all.indexOf(document.activeElement as HTMLElement);
    // Pick the item here, with the key's default prevented: left to the
    // button, the click would open a shell that then gets the same Enter
    // (its keypress) as input (#207).
    if ((e.key === "Enter" || e.key === " ") && at >= 0) {
      e.preventDefault();
      pick(items.filter((i) => !off(i))[at]);
      return;
    }
    const go = ({ ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 } as Record<string, number>)[
      e.key
    ];
    if (go === undefined) return;
    e.preventDefault();
    all[(go + all.length) % all.length].focus();
  }
</script>

<svelte:window {onkeydown} onresize={onclose} onblur={onclose} />
<!-- A click or right-click anywhere else dismisses the menu. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shield" onclick={onclose} oncontextmenu={(e) => (e.preventDefault(), onclose())}></div>
<div
  class="menu"
  role="menu"
  aria-label={title}
  {id}
  data-testid="context-menu"
  bind:this={el}
  style:left="{left}px"
  style:top="{top}px"
  style:transform-origin="{x - left}px {y - top}px"
>
  <div class="title" title={title}>{title}</div>
  {#each items as item, i (item.label)}
    {#if i > 0 && item.group && items[i - 1].group && item.group !== items[i - 1].group}
      <div class="sep" role="separator"></div>
    {/if}
    <!-- The key sits over the item's end, outside it, so the item's text
         (and name) stays its label. -->
    <div class="item" role="none">
      <button
        type="button"
        role={item.checked === undefined ? "menuitem" : "menuitemradio"}
        aria-checked={item.checked}
        tabindex="-1"
        class:danger={item.danger}
        class:denied={!!item.reason}
        class:keyed={!!item.key}
        data-action={item.id}
        disabled={off(item)}
        title={item.reason || undefined}
        aria-describedby={item.reason ? `menu-deny-${i}` : undefined}
        onclick={() => pick(item)}
        >{#if item.icon}<span class="ic" aria-hidden="true"><Icon name={item.icon} size={14} /></span>{/if}{#if item.swatch !== undefined}<span
            class="swatch"
            class:none={!item.swatch}
            style:background={item.swatch || null}
            aria-hidden="true"
          ></span>{/if}{item.label}{#if item.checked}<span class="check" aria-hidden="true"
            ><Icon name="check" size={14} /></span
          >{/if}</button
      >
      {#if item.key}<kbd aria-hidden="true">{item.key}</kbd>{/if}
    </div>
    {#if item.reason}
      <div class="reason" role="none" id="menu-deny-{i}" data-testid="menu-reason">{item.reason}</div>
    {/if}
  {/each}
</div>

<style>
  .shield {
    position: fixed;
    inset: 0;
    z-index: 90;
  }
  .menu {
    position: fixed;
    z-index: 91;
    min-width: 170px;
    max-width: 320px;
    padding: 4px;
    background: var(--bg-raised);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    display: flex;
    flex-direction: column;
    /* In from where it was opened (the origin is set at the pointer), like
       a dialog but quicker (#619); no exit, so a pick is never kept
       waiting. Nothing under reduced motion (app.css). */
    animation: menu-in var(--dur-2) var(--ease-out);
    /* A compositing layer of its own (#694). WebKitGTK paints the overlay
       scrollbars of a scroller without one (the sidebar's) after the rest
       of the page's layer, whatever the z-index, so they showed as a line
       through a menu that crosses them; a layer of its own is drawn above
       that. Without it the menu has one only while it animates in. */
    will-change: transform;
  }
  @keyframes menu-in {
    from {
      opacity: 0;
      transform: scale(0.98);
    }
  }
  .sep {
    height: 1px;
    margin: 4px 0;
    background: var(--border);
  }
  .ic {
    display: inline-flex;
    margin-right: 7px;
    color: var(--accent);
  }
  .swatch {
    flex-shrink: 0;
    width: 10px;
    height: 10px;
    margin-right: 8px;
    border-radius: 50%;
    box-sizing: border-box;
  }
  .swatch.none {
    border: 1.5px solid var(--text-muted);
  }
  .check {
    display: inline-flex;
    margin-left: auto;
    padding-left: 12px;
    color: var(--accent);
  }
  .title {
    padding: 4px 10px 6px;
    font-size: 11px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    border-bottom: 1px solid var(--border);
    margin-bottom: 4px;
  }
  button {
    text-align: left;
    background: transparent;
    border: none;
    border-radius: 4px;
    color: var(--text);
    display: flex;
    align-items: center;
    min-height: 28px;
    padding: 4px 10px;
    font: inherit;
    font-size: var(--text-base);
    cursor: pointer;
  }
  button:hover:not(:disabled),
  button:focus-visible {
    background: var(--bg-hover);
    outline: none;
  }
  .item {
    position: relative;
    display: flex;
    flex-direction: column;
  }
  button.keyed {
    padding-right: 48px;
  }
  /* The key that does the same on a focused row (#494). */
  kbd {
    position: absolute;
    right: 8px;
    top: 50%;
    transform: translateY(-50%);
    pointer-events: none;
    font-family: var(--font-num);
    font-size: var(--text-xs);
    line-height: 16px;
    color: var(--text-muted);
    padding: 0 4px;
    border: 1px solid var(--border);
    border-radius: 3px;
  }
  button:disabled {
    color: var(--text-muted);
    cursor: default;
  }
  button.danger {
    color: var(--error-text);
  }
  button.denied {
    color: var(--text-muted);
    opacity: 0.6;
    cursor: not-allowed;
    padding-bottom: 0;
  }
  .reason {
    padding: 0 10px 6px;
    font-size: 11px;
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }
</style>
