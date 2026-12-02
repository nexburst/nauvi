<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { stateText } from "../../clusterTree";
  import { visibleDot } from "../../health";
  import { itemLabels } from "../../hotbar";
  import { formatKey, isMacPlatform } from "../../keys";
  import { isMenuKey, menuAt } from "../../clusterMenu";
  import type { OpenMenu } from "../../clusterMenu";
  import { app, currentContextName } from "../../stores/app.svelte";
  import { contextFullName, contextLabel } from "../../stores/catalog.svelte";
  import { nodeOf, showNode } from "../../stores/clusters.svelte";
  import { clusterStates } from "../../stores/clusterStates.svelte";
  import {
    askHotbarLabel,
    hotbarItems,
    moveHotbar,
    moveHotbarBefore,
    removeFromHotbar,
  } from "../../stores/hotbar.svelte";
  import { contextSettings } from "../../stores/settings.svelte";
  import ContextMenu from "../ContextMenu.svelte";

  // The cluster hotbar (#683): the clusters the user pinned, at the left
  // edge of the window. Click (or Ctrl/Cmd+Alt+1…9) switches; drag, or
  // Alt+↑/↓, reorders; the right-click menu removes one. Hidden when empty.

  const items = $derived(hotbarItems());
  const visible = $derived(currentContextName());
  const labels = $derived(itemLabels(items, contextLabel));
  /** The one item in the Tab order (a roving tabindex): the last focused,
   *  else the cluster shown, else the first. */
  let focused = $state("");
  const tabStop = $derived(
    items.some((i) => i.context === focused)
      ? focused
      : items.some((i) => i.context === visible)
        ? visible
        : (items[0]?.context ?? ""),
  );
  const mac = isMacPlatform();

  let bar = $state<HTMLElement | null>(null);
  let announce = $state("");
  let menu = $state<OpenMenu | null>(null);

  /** The dot's state, as the cluster tree shows it. */
  function stateOf(id: string): string {
    if (id === visible) return visibleDot(app.status);
    const n = nodeOf(id);
    if (n.state === "connected" && clusterStates.byId.get(id)?.state === "idle") return "idle";
    return n.state;
  }

  function stateTitle(id: string, state: string): string {
    if (id === visible) return state === "connected" ? "Shown in this window" : app.status.text;
    if (state === "idle" && nodeOf(id).state === "connected") return "Disconnected while idle";
    return stateText(nodeOf(id).state, false).split(":")[0];
  }

  const keyOf = (n: number) => (n <= 9 ? formatKey({ key: String(n), mod: true, alt: true }, mac) : "");

  function focusItem(id: string) {
    void tick().then(() => bar?.querySelector<HTMLElement>(`[data-cluster="${CSS.escape(id)}"]`)?.focus());
  }

  function say(id: string) {
    const at = hotbarItems().findIndex((i) => i.context === id);
    announce = `${contextLabel(id)}: position ${at + 1} of ${hotbarItems().length}`;
  }

  function move(id: string, by: -1 | 1) {
    moveHotbar(id, by);
    say(id);
    focusItem(id);
  }

  function onkeydown(e: KeyboardEvent, id: string, i: number) {
    if (isMenuKey(e)) return openMenu(e, id, i);
    if ((e.key === "Home" || e.key === "End") && !e.altKey) {
      e.preventDefault();
      const to = e.key === "Home" ? items[0] : items[items.length - 1];
      if (to) focusItem(to.context);
      return;
    }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const by = e.key === "ArrowUp" ? -1 : 1;
    // Alt+↑/↓ moves the cluster; ↑/↓ alone moves the focus.
    if (e.altKey) move(id, by);
    else {
      const next = items[i + by];
      if (next) focusItem(next.context);
    }
  }

  function openMenu(e: MouseEvent | KeyboardEvent, id: string, i: number) {
    e.preventDefault();
    const at = menuAt(e, e.currentTarget as Element);
    menu = {
      ...at,
      title: contextLabel(id),
      items: [
        { id: "hotbar-switch", label: "Switch to this cluster", disabled: id === visible, run: () => void showNode(id) },
        { id: "hotbar-label", label: "Edit label…", group: "edit", run: () => askHotbarLabel(id) },
        { id: "hotbar-up", label: "Move up", group: "edit", disabled: i === 0, run: () => move(id, -1) },
        {
          id: "hotbar-down",
          label: "Move down",
          group: "edit",
          disabled: i === items.length - 1,
          run: () => move(id, 1),
        },
        { id: "hotbar-remove", label: "Remove from hotbar", group: "remove", run: () => removeFromHotbar(id) },
      ],
    };
  }

  // ---- Dragging, by mouse events on the window: WebKitGTK does not send
  // pointer events for every press (WebDriver's never), and HTML drag and
  // drop is not dependable in every webview. A press that moves less than
  // a few pixels is a click.
  let press: { id: string; y: number } | null = null;
  let dragging = $state<{ id: string; over: number } | null>(null);
  let dragged = false;

  function dropIndex(y: number): number {
    const els = [...(bar?.querySelectorAll<HTMLElement>("[data-testid=hotbar-item]") ?? [])];
    const i = els.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return i < 0 ? els.length : i;
  }

  function onmousedown(e: MouseEvent, id: string) {
    if (e.button !== 0) return;
    // No text selection or native drag; the focus as a click gives it.
    e.preventDefault();
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    press = { id, y: e.clientY };
    dragged = false;
    window.addEventListener("mousemove", onmousemove, true);
    window.addEventListener("mouseup", onmouseup, true);
  }

  function onmousemove(e: MouseEvent) {
    if (!press) return;
    // The release happened where the window could not see it (outside it,
    // or behind a menu): the drag ends there, where it was.
    if (e.buttons === 0) return onmouseup();
    if (!dragging && Math.abs(e.clientY - press.y) < 5) return;
    dragging = { id: press.id, over: dropIndex(e.clientY) };
  }

  function onmouseup() {
    window.removeEventListener("mousemove", onmousemove, true);
    window.removeEventListener("mouseup", onmouseup, true);
    const d = dragging;
    press = null;
    dragging = null;
    if (!d) return;
    // The click this release may send is not a switch; any later one is.
    dragged = true;
    setTimeout(() => (dragged = false));
    const before = items[d.over]?.context ?? null;
    moveHotbarBefore(d.id, before);
    say(d.id);
  }

  onDestroy(() => {
    window.removeEventListener("mousemove", onmousemove, true);
    window.removeEventListener("mouseup", onmouseup, true);
  });

  function onclick(id: string) {
    // The click that ends a drag does not switch.
    if (dragged) {
      dragged = false;
      return;
    }
    void showNode(id);
  }
</script>

{#if items.length > 0}
  <div class="hotbar" role="toolbar" aria-orientation="vertical" aria-label="Cluster hotbar" data-testid="hotbar" data-own-arrows bind:this={bar}>
    {#each items as item, i (item.context)}
      {@const id = item.context}
      {@const state = stateOf(id)}
      {@const color = contextSettings(id).color}
      {@const key = keyOf(i + 1)}
      <button
        type="button"
        class="item"
        class:active={id === visible}
        class:dragged={dragging?.id === id}
        class:drop-before={dragging && dragging.over === i && dragging.id !== id}
        class:drop-after={dragging && dragging.over === items.length && i === items.length - 1 && dragging.id !== id}
        style:--swatch={color || null}
        data-testid="hotbar-item"
        data-cluster={id}
        data-state={state}
        data-own-menu
        tabindex={id === tabStop ? 0 : -1}
        onfocus={() => (focused = id)}
        aria-label={`${contextLabel(id)}${key ? ` (${key})` : ""}`}
        aria-current={id === visible ? "true" : undefined}
        title={`${contextFullName(id)}: ${stateTitle(id, state)}${key ? ` (${key})` : ""}\nDrag or Alt+↑/↓ to reorder`}
        onclick={() => onclick(id)}
        oncontextmenu={(e) => openMenu(e, id, i)}
        onkeydown={(e) => onkeydown(e, id, i)}
        onmousedown={(e) => onmousedown(e, id)}
      >
        {#if i < 9}<span class="key" aria-hidden="true">{i + 1}</span>{/if}
        <span class="label" aria-hidden="true">{labels.get(id)}</span>
        <span class="dot {state}" aria-hidden="true"></span>
      </button>
    {/each}
    <span class="sr-only" aria-live="polite">{announce}</span>
  </div>
{/if}

{#if menu}
  {#key menu}
    <ContextMenu x={menu.x} y={menu.y} title={menu.title} items={menu.items} onclose={() => (menu = null)} />
  {/key}
{/if}

<style>
  .hotbar {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    width: 48px;
    padding: 8px 0;
    box-sizing: border-box;
    background: var(--bg-sunken);
    border-right: 1px solid var(--border);
    overflow-y: auto;
    scrollbar-width: none;
  }
  .item {
    position: relative;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border-radius: 8px;
    border: 1.5px solid var(--swatch, var(--border));
    background: color-mix(in srgb, var(--swatch, var(--bg-raised)) 22%, var(--bg-raised));
    color: var(--text);
    font: inherit;
    cursor: pointer;
    user-select: none;
  }
  .item:hover {
    background: color-mix(in srgb, var(--swatch, var(--bg-hover)) 34%, var(--bg-hover));
  }
  .item:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  /* The cluster shown: a bar on the outer edge, as the berths have. */
  .item.active {
    box-shadow: 0 0 0 2px var(--bg-sunken), 0 0 0 3.5px var(--accent);
  }
  .item.active::before {
    content: "";
    position: absolute;
    left: -7px;
    top: 6px;
    bottom: 6px;
    width: 3px;
    border-radius: 0 2px 2px 0;
    background: var(--accent);
  }
  .item.dragged {
    opacity: 0.45;
  }
  .item.drop-before::after,
  .item.drop-after::after {
    content: "";
    position: absolute;
    left: -4px;
    right: -4px;
    height: 2px;
    background: var(--accent);
  }
  .item.drop-before::after {
    top: -5px;
  }
  .item.drop-after::after {
    bottom: -5px;
  }
  .label {
    font-family: var(--font-num);
    font-size: 11px;
    font-weight: 600;
    line-height: 1;
    letter-spacing: -0.02em;
    white-space: nowrap;
    overflow: hidden;
    max-width: 32px;
  }
  .key {
    position: absolute;
    top: 1px;
    left: 3px;
    font-family: var(--font-num);
    font-size: 8px;
    line-height: 1;
    opacity: 0.55;
  }
  /* The connection state, as in the cluster tree. */
  .dot {
    position: absolute;
    right: -3px;
    bottom: -3px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    box-sizing: border-box;
    border: 1.5px solid var(--text-muted);
    background: var(--bg-sunken);
    box-shadow: 0 0 0 2px var(--bg-sunken);
  }
  .dot.connected {
    border-color: var(--green);
    background: var(--green);
  }
  .dot.connecting,
  .dot.consent {
    border-color: var(--amber);
  }
  .dot.failed {
    border-color: var(--red);
    background: var(--red);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
</style>
