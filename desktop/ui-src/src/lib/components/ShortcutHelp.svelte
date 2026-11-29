<script lang="ts">
  import { formatBinding, isMacPlatform, KEYMAP } from "../keys";
  import type { Binding } from "../keys";
  import { closeHelp, openSettings } from "../stores/keyboard.svelte";
  import { settings } from "../stores/settings.svelte";

  /** `?`: every shortcut, generated from the keymap. */
  const mac = isMacPlatform();
  // The k9s keys (#575) are listed while they are on.
  const k9s = $derived(settings.current.k9s_keys);
  const groups = $derived.by(() => {
    const out = new Map<Binding["group"], Binding[]>();
    for (const b of KEYMAP) {
      if (formatBinding(b, mac, k9s).length > 0) out.set(b.group, [...(out.get(b.group) ?? []), b]);
    }
    return [...out.entries()];
  });

  /** Settings, on its Keyboard section. */
  function keyboardSettings() {
    try {
      localStorage.setItem("nauvi.settings.section", "keyboard");
    } catch {
      // Storage blocked: Settings opens on its first section.
    }
    openSettings();
  }

  function focus(node: HTMLElement) {
    node.focus();
  }

  // A fade along the bottom while more shortcuts are below (#617).
  let body = $state<HTMLElement | null>(null);
  let more = $state(false);
  function measure() {
    const el = body;
    if (el) more = el.scrollHeight - el.scrollTop - el.clientHeight > 1;
  }
  $effect(() => {
    void groups;
    const el = body;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={(e) => e.target === e.currentTarget && closeHelp()}>
  <div class="dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" data-testid="shortcut-help">
    <div class="head">
      <h2>Keyboard shortcuts</h2>
      <button type="button" class="x" title="Close (Esc)" use:focus onclick={closeHelp}><svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" /></svg><span class="sr">Close</span></button>
    </div>
    <div class="scroll" bind:this={body} onscroll={measure} data-testid="shortcut-scroll">
    <div class="columns">
    {#each groups as [group, bindings] (group)}
      <section>
      <h3>{group}</h3>
      <!-- The keys (dt) and what they do (dd); shown with the action on
           the left and its keys on the right (#617). -->
      <dl>
        {#each bindings as b (b.command)}
          <div class="pair">
            <dt>
              {#each formatBinding(b, mac, k9s) as k, i (k)}
                {#if i > 0}<span class="or">or</span>{/if}<kbd>{k}</kbd>
              {/each}
            </dt>
            <dd>{b.label}</dd>
          </div>
        {/each}
      </dl>
      </section>
    {/each}
    </div>
    <div class="fade" class:on={more} aria-hidden="true" data-testid="shortcut-fade"></div>
    </div>
    <p class="muted note">
      Shortcuts are off while typing in a field, the YAML editor or the terminal.
      <span data-testid="k9s-keys-note"
        >k9s keys are {k9s ? "on" : "off"}: <button type="button" class="link" onclick={keyboardSettings}>Settings → Keyboard</button
        >.</span
      >
    </p>
  </div>
</div>

<style>
  .x {
    background: transparent;
    border: none;
    color: var(--text-muted);
    font-size: 13px;
    width: 26px;
    height: 26px;
    border-radius: 6px;
    cursor: pointer;
  }
  .x {
    position: relative;
  }
  .x svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .x:hover {
    background: var(--bg-hover);
    color: var(--text);
  }
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    z-index: 120;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dialog {
    width: min(960px, calc(100vw - 32px));
    max-height: calc(100vh - 64px);
    display: flex;
    flex-direction: column;
    background: var(--bg-raised);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 16px 0;
  }
  .head,
  .note {
    padding: 0 20px;
  }
  .scroll {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 20px;
  }
  /* Sticks to the bottom of the scroller: --bg-raised fading up to
     transparent, only while there is more below. */
  .fade {
    position: sticky;
    bottom: 0;
    height: 24px;
    margin-top: -24px;
    background: linear-gradient(to top, var(--bg-raised), transparent);
    pointer-events: none;
    opacity: 0;
    transition: opacity var(--dur-1) var(--ease-out);
  }
  .fade.on {
    opacity: 1;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  h2 {
    margin: 0;
    font-size: 15px;
  }
  h3 {
    margin: 14px 0 6px;
    font-size: var(--text-lg);
    font-weight: var(--weight-semibold);
  }
  /* Two 440 px columns; one when the window is narrower. */
  .columns {
    columns: 2 400px;
    column-gap: 32px;
    max-width: 912px;
  }
  .columns {
    margin-top: 12px;
  }
  section {
    break-inside: avoid;
    padding-bottom: 14px;
  }
  section h3 {
    margin-top: 0;
  }
  dl {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    font-size: 13px;
  }
  .pair {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
  }
  dd {
    order: -1;
    min-width: 0;
    margin: 0;
  }
  dt {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
    max-width: 42%;
  }
  kbd {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 12px;
    padding: 1px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    white-space: nowrap;
  }
  .or {
    color: var(--text-muted);
    font-size: 11px;
  }
  .note {
    margin: 14px 0 0;
    font-size: 12px;
  }
  .link {
    background: transparent;
    border: none;
    color: var(--accent);
    padding: 0;
    font: inherit;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
</style>
