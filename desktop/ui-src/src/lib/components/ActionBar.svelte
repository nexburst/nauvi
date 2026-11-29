<script lang="ts">
  import { flushSync, onMount } from "svelte";
  import ActionIcon from "./ActionIcon.svelte";
  import ContextMenu from "./ContextMenu.svelte";
  import type { MenuItem } from "./ContextMenu.svelte";
  import Icon from "../icons/Icon.svelte";
  import { api, visibleCluster } from "../cluster";
  import type { ActionAccess } from "../bindings";
  import { panelActions, splitBar } from "../actions";
  import type { PanelAction } from "../actions";
  import { dockMenuFor } from "../dock";
  import type { DockTabSpec } from "../dock";
  import { kindOfResource, requestAction } from "../stores/actions.svelte";
  import { openDockTab } from "../stores/dock.svelte";
  import { copyLink, prefetchLink } from "../stores/links.svelte";
  import { askAiOffered, openAskAi } from "../stores/askAi.svelte";
  import type { Target } from "../stores/detail.svelte";
  import { addToAiContext, aiContextRefused } from "../stores/aiContext.svelte";
  import type { AiObject } from "../askAi";

  /** The detail panel's action bar (#218, #615): one row of up to four
   *  labelled buttons (the everyday ones, the kind's first change, Ask AI
   *  last), then More, which opens the row menu's groups (#607) with the
   *  rest, the destructive ones last. Never a destructive button on the bar.
   *  Actions RBAC would refuse are greyed, with the reason in the tooltip
   *  (or under the menu item). `disabled` once the object is gone. */
  interface Props {
    target: Target;
    disabled?: boolean;
    /** Shows the YAML editor. */
    onEdit: () => void;
    /** Fills in what the panel knows (a pod's containers) before a dock tab opens. */
    dockSpec?: (spec: DockTabSpec) => DockTabSpec;
  }
  let { target, disabled = false, onEdit, dockSpec = (s) => s }: Props = $props();

  const kind = $derived(kindOfResource(target.resource));
  const aiObject = $derived<AiObject>({
    namespace: target.namespace,
    kind: target.resource.kind,
    name: target.name,
  });
  /** Ask AI and Add to Ask AI only when an AI CLI is found and the context
   *  is not read-only (#376, #608). */
  const items = $derived(
    panelActions(dockMenuFor(target.resource, target.namespace, target.name), kind?.actions ?? [], askAiOffered()),
  );
  /** Buttons taken off the bar because the panel is too narrow for them. */
  let drop = $state(0);
  const split = $derived(splitBar(items, undefined, drop));

  /** Answers of the access check, by id. Until it answers, everything is offered. */
  let access = $state.raw(new Map<string, ActionAccess>());
  onMount(() => {
    prefetchLink(target.resource, target.namespace, target.name);
    let live = true;
    const ids = items.map((a) => a.id).filter((id) => id !== "link" && id !== "askAi" && id !== "addToAskAi");
    api(visibleCluster())
      .cmdCheckActions(target.resource, target.namespace, ids)
      .then((list) => {
        if (live) access = new Map(list.map((a) => [a.id, a]));
      })
      // A check that cannot be made counts as allowed.
      .catch(() => {});
    return () => (live = false);
  });

  /** A shorter word on the button than its name, where the name is long. */
  const WORD: Partial<Record<string, string>> = {
    askAi: "Ask AI",
    restart: "Restart",
    trigger: "Trigger",
  };

  const denied = (a: PanelAction<DockTabSpec>) => {
    if (a.id === "addToAskAi") return aiContextRefused(aiObject);
    const r = access.get(a.id);
    return r && !r.allowed ? r.reason : "";
  };

  function run(a: PanelAction<DockTabSpec>) {
    if (disabled || denied(a)) return;
    tip = null;
    if (a.run === "dock") openDockTab(dockSpec(a.spec));
    else if (a.run === "edit") onEdit();
    else if (a.run === "link") void copyLink(target.resource, target.namespace, target.name);
    else if (a.run === "askAi") openAskAi({ namespace: target.namespace, kind: target.resource.kind, name: target.name });
    else if (a.run === "addToAskAi") addToAiContext(aiObject);
    else if (kind) requestAction(kind, [{ namespace: target.namespace, name: target.name }], a.action);
  }

  // More: the row menu, under its button, right-aligned with it.
  let moreEl = $state<HTMLButtonElement | null>(null);
  let menu = $state<{ x: number; y: number } | null>(null);
  const uid = $props.id();
  const menuId = `${uid}-more`;
  const ICONS: Partial<Record<string, MenuItem["icon"]>> = { askAi: "sparkles", addToAskAi: "plus" };
  const menuItems = $derived(
    split.more.map(
      (a): MenuItem => ({
        id: a.id,
        label: a.label,
        danger: a.danger,
        group: a.group,
        icon: ICONS[a.id],
        reason: denied(a) || undefined,
        run: () => run(a),
      }),
    ),
  );
  function openMore() {
    if (!moreEl || disabled) return;
    if (menu) {
      menu = null;
      return;
    }
    tip = null;
    const r = moreEl.getBoundingClientRect();
    menu = { x: r.right, y: r.bottom + 4 };
  }

  // One tooltip for the bar, under the hovered or focused button, kept
  // inside the panel.
  let wrap = $state<HTMLDivElement | null>(null);
  let bar = $state<HTMLDivElement | null>(null);
  let tipEl = $state<HTMLDivElement | null>(null);
  let tip = $state<{ label: string; reason: string; center: number } | null>(null);
  let tipLeft = $state(0);
  function showTip(label: string, reason: string, el: HTMLElement) {
    tip = { label, reason, center: el.offsetLeft + el.offsetWidth / 2 };
  }
  $effect(() => {
    if (!tip || !tipEl || !wrap) return;
    const w = tipEl.offsetWidth;
    tipLeft = Math.max(4, Math.min(tip.center - w / 2, wrap.clientWidth - w - 4));
  });

  /** One row, always (#615): when the panel is too narrow for every
   *  button, the last ones before Ask AI move into More. */
  function fit() {
    if (!bar) return;
    drop = 0;
    flushSync();
    while (bar.scrollWidth > bar.clientWidth + 1 && split.bar.length > 1) {
      drop += 1;
      flushSync();
    }
  }
  $effect(() => {
    if (!bar) return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(bar);
    return () => ro.disconnect();
  });
  // The buttons change when Ask AI comes or goes (an AI CLI found, the context's mode).
  $effect(() => {
    void items;
    queueMicrotask(fit);
  });

  /** Left and Right move along the bar (the WAI-ARIA toolbar pattern); Tab
   *  reaches every button too. (Home and End stay the table's.) */
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const buttons = [...(bar?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const next = e.key === "ArrowRight" ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
    e.preventDefault();
    e.stopPropagation();
    buttons[next].focus();
  }
</script>

{#snippet action(a: PanelAction<DockTabSpec>)}
  {@const reason = denied(a)}
  <button
    type="button"
    class="btn-act"
    class:denied={!!reason}
    class:ai-action={a.id === "askAi"}
    aria-label={WORD[a.id] ? a.label : undefined}
    data-action={a.id}
    {disabled}
    aria-disabled={reason ? "true" : undefined}
    aria-describedby={reason ? `deny-${a.id}` : undefined}
    onclick={() => run(a)}
    onmouseenter={(e) => showTip(a.tip, reason, e.currentTarget)}
    onmouseleave={() => (tip = null)}
    onfocus={(e) => showTip(a.tip, reason, e.currentTarget)}
    onblur={() => (tip = null)}
  >
    <ActionIcon id={a.id} />
    <span class="word">{WORD[a.id] ?? a.label}</span>
  </button>
  <!-- Outside the button, so its text stays the label. -->
  {#if reason}<span class="sr" id="deny-{a.id}">{reason}</span>{/if}
{/snippet}

<div class="wrap" bind:this={wrap}>
  <!-- The toolbar's buttons take the focus, not the toolbar. -->
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div class="bar" role="toolbar" aria-label="Actions" bind:this={bar} {onkeydown}>
    {#each split.bar as a (a.id)}{@render action(a)}{/each}
    {#if split.more.length > 0}
      <button
        type="button"
        class="btn-act more"
        data-action="more"
        aria-haspopup="menu"
        aria-controls={menu ? menuId : undefined}
        aria-expanded={!!menu}
        {disabled}
        bind:this={moreEl}
        onclick={openMore}
        onmouseenter={(e) => showTip("More actions", "", e.currentTarget)}
        onmouseleave={() => (tip = null)}
        onfocus={(e) => showTip("More actions", "", e.currentTarget)}
        onblur={() => (tip = null)}
        ><span class="word">More</span><Icon name="chevronDown" size={14} /></button
      >
    {/if}
  </div>
  {#if tip}
    <div class="tip" role="tooltip" data-testid="action-tip" bind:this={tipEl} style:left="{tipLeft}px">
      <span class="tip-label">{tip.label}</span>
      {#if tip.reason}<span class="tip-reason">{tip.reason}</span>{/if}
    </div>
  {/if}
</div>

{#if menu}
  <ContextMenu
    x={menu.x}
    y={menu.y}
    align="end"
    id={menuId}
    title={target.namespace ? `${target.namespace}/${target.name}` : target.name}
    items={menuItems}
    onclose={() => (menu = null)}
  />
{/if}

<style>
  .wrap {
    position: relative;
  }
  /* One row: what does not fit goes into More (see `fit`). */
  .bar {
    display: flex;
    flex-wrap: nowrap;
    gap: 4px;
    padding: 4px 12px 8px;
    overflow: hidden;
  }
  .btn-act {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 8px 0 7px;
    background: transparent;
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    white-space: nowrap;
    cursor: pointer;
  }
  .btn-act :global(svg) {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    color: var(--text-muted);
  }
  .btn-act:hover {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }
  /* More sits at the end of the row, its chevron after the word. */
  .more {
    margin-left: auto;
    gap: 3px;
    padding: 0 5px 0 8px;
  }
  .more[aria-expanded="true"] {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }
  /* Ask AI: accented, as in the header (#607, `.ai-action` in app.css). */
  .btn-act.ai-action {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--ai-label);
  }
  .btn-act.ai-action:hover,
  .btn-act.ai-action:focus-visible {
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    color: var(--ai-label);
  }
  .btn-act.ai-action :global(svg) {
    color: var(--accent);
  }
  .btn-act:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }
  .btn-act:disabled,
  .btn-act.denied {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .btn-act:disabled:hover,
  .btn-act.denied:hover {
    background: transparent;
    border-color: var(--border);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .tip {
    position: absolute;
    top: calc(100% - 4px);
    z-index: 5;
    max-width: calc(100% - 8px);
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 4px 8px;
    background: var(--bg);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
    font-size: 12px;
    font-weight: 400;
    pointer-events: none;
    word-break: normal;
  }
  .tip-reason {
    color: var(--text-muted);
  }
</style>
