<script lang="ts">
  import { untrack } from "svelte";
  import type { ResourceKind } from "../bindings";
  import { app, currentContextName, navigation } from "../stores/app.svelte";
  import { settings } from "../stores/settings.svelte";
  import { tableExport } from "../stores/tableExport.svelte";
  import { tableFilter } from "../stores/tableFilter.svelte";
  import { canCheck, checkRows, notCached, rowRefs, tagChecks } from "../stores/tagCheck.svelte";
  import { imageKey } from "../tagBadges";
  import { progressLabel, progressTitle } from "../tagBadges";
  import TagConsent from "./TagConsent.svelte";

  /** "Check for updates" on the Pods and workload lists (#648): asks the
   *  registries once per distinct image of the rows shown (capped, a few
   *  at a time), after the consent prompt names every host. The Image
   *  column then shows a badge per row. "Check again" asks again past
   *  the ten-minute cache. */
  let { kind }: { kind: ResourceKind } = $props();

  const offered = $derived(canCheck(kind));
  const ready = $derived(tableExport()?.kind.id === kind.id);
  const busy = $derived(tagChecks.busy === kind.id);
  const note = $derived(tagChecks.notes.get(kind.id));
  /** How far this list's check is, once the registries are being asked. */
  const progress = $derived(busy ? tagChecks.progress : null);
  /** After a check of this list, the button asks again past the cache
   *  (the issue's Refresh). */
  const again = $derived(!!note && !busy);
  const consent = $derived(tagChecks.consent?.kindId === kind.id ? tagChecks.consent : null);

  function run(refresh: boolean) {
    const table = tableExport();
    if (!table || table.kind.id !== kind.id) return;
    void checkRows(kind, table.visibleRows(), currentContextName(), refresh);
  }

  // "Check for updates when a list opens" (#685). Armed when this list is
  // opened by the user or its namespaces, filter or status filter change;
  // never by the view restored at start-up, nor by turning the setting on.
  // One arming allows one check's worth of images:
  // - It waits for the list's first rows (`synced`), at most AUTO_SYNC_MS;
  //   a list that never syncs is disarmed.
  // - AUTO_DELAY_MS after the last change (typing in the filter re-arms),
  //   it checks the rows shown, asking only images not answered in the
  //   last ten minutes. A list with no images ends the wait the same way.
  // - For AUTO_TAIL_MS after that first check ends (never extended), rows
  //   still arriving (a namespace's watch) are checked the same way.
  // - An image is offered once per arming, at most AUTO_MAX_IMAGES in all
  //   (the button's cap); skipped images, a host not allowed, a refusal or
  //   an error end the arming.
  const AUTO_DELAY_MS = 600;
  const AUTO_TAIL_MS = 3000;
  const AUTO_SYNC_MS = 30_000;
  const AUTO_MAX_IMAGES = 50;
  const autoOn = $derived(offered && settings.current.registry_tags && !!settings.current.tag_check_on_open);
  const context = $derived(currentContextName());
  const scope = $derived(
    JSON.stringify([kind.id, app.selectedNamespaces, app.search, tableFilter.matchCase, tableFilter.regex, app.statusFilter]),
  );
  /** Bumped on each arming, so a new one restarts the wait. */
  let armSeq = $state(0);
  /** Armed until then (epoch ms), 0 when not. */
  let armedUntil = 0;
  /** Before this arming's first check: it runs even with every image
   *  cached, so the button reads "Check again" and the overview counts
   *  the rows. */
  let firstRun = false;
  /** The images this arming offered the backend, and how many it sent. */
  let tried = new Set<string>();
  let sent = 0;
  /** An automatic check is running; `settled` is bumped when it ends, so
   *  the rows are looked at again with what it tried. */
  let running = false;
  let settled = $state(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seen: { scope: string; context: string } | null = null;

  function disarm() {
    clearTimeout(timer);
    timer = undefined;
    armedUntil = 0;
  }

  /** The end of the first check (or a list with no images) starts the
   *  tail; later checks never extend it. */
  function startTail() {
    if (armedUntil !== 0) armedUntil = Math.min(armedUntil, Date.now() + AUTO_TAIL_MS);
  }

  $effect(() => {
    const now = { scope, context };
    const on = autoOn;
    untrack(() => {
      const prev = seen;
      seen = now;
      disarm();
      if (!on) return;
      // Turning the setting on (or a re-run with nothing changed) arms nothing.
      if (prev && prev.scope === now.scope && prev.context === now.context) return;
      // A cluster switch is the user's (`switchContext`); at start-up the
      // first list shown is the restored one.
      const byUser = !prev || prev.context !== now.context ? navigation.byUser : true;
      if (!byUser) return;
      armedUntil = Date.now() + AUTO_SYNC_MS;
      firstRun = true;
      tried = new Set();
      sent = 0;
      armSeq++;
    });
  });

  $effect(() => {
    void armSeq;
    void settled;
    if (!autoOn || armedUntil === 0) return;
    const table = tableExport();
    if (!table || table.kind.id !== kind.id) return;
    const synced = table.synced();
    const rows = table.visibleRows();
    if (tagChecks.busy || running) return;
    if (Date.now() > armedUntil) return void disarm();
    if (!synced || timer) return;
    const keys = [...new Set(rows.flatMap((r) => rowRefs(kind, r).map(imageKey)))];
    if (keys.length === 0) {
      if (firstRun) {
        firstRun = false;
        startTail();
      }
      return;
    }
    if (!firstRun && notCached(keys).every((k) => tried.has(k))) return;
    const seq = armSeq;
    timer = setTimeout(() => {
      timer = undefined;
      const t = tableExport();
      if (!autoOn || armedUntil === 0 || seq !== armSeq || !t || t.kind.id !== kind.id || tagChecks.busy) return;
      const first = firstRun;
      firstRun = false;
      running = true;
      const limits = { tried, budget: AUTO_MAX_IMAGES - sent };
      void checkRows(kind, t.visibleRows(), currentContextName(), false, limits).then((done) => {
        running = false;
        if (seq !== armSeq) return;
        for (const k of done.tried) tried.add(k);
        sent += done.sent;
        if (done.stop || sent >= AUTO_MAX_IMAGES) disarm();
        else if (first) startTail();
        settled++;
      });
    }, AUTO_DELAY_MS);
  });
  $effect(() => disarm);

  // Leaving the list answers a pending prompt: nothing is asked.
  $effect(() => {
    const id = kind.id;
    return () => {
      if (tagChecks.consent?.kindId === id) tagChecks.consent.run(null);
    };
  });
</script>

{#if offered}
  <span class="check" data-testid="check-updates">
    <button
      type="button"
      class="btn"
      title={busy
        ? progressTitle(progress)
        : again
          ? `${note?.text}. Ask the registries again, past the ten-minute cache`
          : "Ask the registries which newer tags the images shown have"}
      aria-label={again ? "Check again" : "Check for updates"}
      disabled={!ready || !!tagChecks.busy}
      aria-busy={busy}
      onclick={() => run(again)}
      ><svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M4 7l4-4 4 4" /></svg><span class="label"
        >{busy ? progressLabel(progress) : again ? "Check again" : "Check for updates"}</span
      ></button
    >
    {#if progress}
      <!-- Along the button's bottom edge, growing as images are answered;
           it stays when the label is hidden in the narrow toolbar. Beside
           the button, not in it: a button's content is not read as roles. -->
      <span
        class="bar"
        role="progressbar"
        aria-label="Images checked"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.done}
        aria-valuetext={`${progress.done} of ${progress.total} images`}
        data-testid="check-progress"
        ><span class="fill" style:width={`${progress.total ? (100 * progress.done) / progress.total : 0}%`}></span></span
      >
    {/if}
    <!-- What the last check found, for a screen reader; the badges and
         the button's tooltip show it. -->
    <span class="sr-only" aria-live="polite" data-testid="check-note">{note && !busy ? note.text : ""}</span>
    {#if consent}
      <div class="pop">
        <TagConsent hosts={consent.hosts} answer={consent.run} />
      </div>
    {/if}
  </span>
{/if}

<style>
  .check {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    flex-shrink: 0;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
  }
  .bar {
    position: absolute;
    left: 1px;
    right: 1px;
    bottom: 1px;
    height: 3px;
    border-radius: 0 0 6px 6px;
    overflow: hidden;
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    pointer-events: none;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width 0.2s ease-out;
  }
  @media (prefers-reduced-motion: reduce) {
    .fill {
      transition: none;
    }
  }
  .icon {
    width: 12px;
    height: 12px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .pop {
    position: absolute;
    top: calc(100% + 6px);
    /* Under the button, towards the table: it is never near the window's
       left edge (the namespace picker and the filter come first). */
    right: 0;
    z-index: 30;
    width: 320px;
    max-width: calc(100vw - 32px);
    box-shadow: var(--shadow-pop);
  }
  /* Beside the inspector: the button keeps its icon. */
  @container toolbar (max-width: 720px) {
    .label {
      display: none;
    }
  }
</style>
