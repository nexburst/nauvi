<script lang="ts">
  import ClusterLabel from "./ClusterLabel.svelte";
  import ModeBadge from "./ModeBadge.svelte";
  import { contextMode, protect } from "../stores/contextMode.svelte";
  import { contextLabel } from "../stores/catalog.svelte";
  import { controllerOf, confirmCopy, deleteLead, isDestructive, listTargets } from "../actions";
  import type { ControllerInfo } from "../actions";
  import { api } from "../cluster";
  import { actionUi, canConfirm, closeDialog, confirmRequest } from "../stores/actions.svelte";
  import ForwardDialog from "./ForwardDialog.svelte";
  import DebugDialog from "./DebugDialog.svelte";
  import { activeTable } from "../stores/keyboard.svelte";
  import { dialogKeydown, focusDefault } from "../dialogFocus";

  const req = $derived(actionUi.request);
  const copy = $derived(
    req ? confirmCopy(req.action, req.kind.resource.kind, req.targets.length, req.replicas, req.targets[0]?.name) : null,
  );
  const danger = $derived(req ? isDestructive(req.action, req.replicas) : false);
  const drain = $derived(actionUi.drain);
  const failures = $derived(actionUi.failures);

  /** Where the objects are: one namespace, several, or none (cluster scoped). */
  const namespaces = $derived(req ? [...new Set(req.targets.map((t) => t.namespace).filter(Boolean))] : []);

  // A delete says what owns the objects (#617): an owned pod comes back, so
  // "permanently" would be wrong. Read from their owner references, for up
  // to LOOKUPS objects; more, and the dialog makes no claim either way.
  const LOOKUPS = 8;
  let controllers = $state.raw<ControllerInfo[]>([]);
  $effect(() => {
    const r = req;
    controllers = [];
    if (!r || r.action.id !== "delete" || r.targets.length > LOOKUPS) return;
    let live = true;
    const cluster = api(r.cluster);
    void Promise.all(
      r.targets.map((t) =>
        cluster.cmdGetResourceDetail(r.kind.resource, t.namespace, t.name).then(
          (d): ControllerInfo => controllerOf(d.owners),
          (): ControllerInfo => undefined,
        ),
      ),
    ).then((found) => {
      if (live) controllers = found;
    });
    return () => {
      live = false;
    };
  });
  const lead = $derived(
    req?.action.id === "delete" ? deleteLead(controllers, req.kind.resource.kind) : (copy?.lead ?? ""),
  );

  function onkeydown(e: KeyboardEvent) {
    if (!req) return;
    if (e.key === "Escape") closeDialog();
  }

  // The keyboard starts in the dialog (#575): on its field, else on its
  // confirm button, so Enter confirms and Escape cancels. Again when its
  // content changes (an error after Working…, the failures, a drain), but
  // not under the protected-cluster prompt, whose field has the focus.
  let dialogEl = $state<HTMLElement | null>(null);
  $effect(() => {
    void actionUi.busy;
    void actionUi.error;
    void failures.length;
    void drain?.finished;
    const el = dialogEl;
    if (el && protect.queue.length === 0) focusDefault(el);
  });

  /** Back to the table when the dialog goes, if nothing else took the focus. */
  function returnFocus(_node: HTMLElement) {
    return {
      destroy() {
        queueMicrotask(() => {
          const a = document.activeElement;
          if (!a || a === document.body) activeTable()?.focus();
        });
      },
    };
  }
</script>

<svelte:window {onkeydown} />
<ForwardDialog />
<DebugDialog />

{#if req && copy}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="backdrop" onclick={(e) => e.target === e.currentTarget && closeDialog()}>
    <div
      class="dialog"
      role="alertdialog"
      data-testid="action-dialog"
      aria-modal="true"
      aria-label={copy.title}
      tabindex="-1"
      bind:this={dialogEl}
      use:returnFocus
      onkeydown={(e) => dialogEl && dialogKeydown(e, dialogEl)}
    >
      <h2>{copy.title}</h2>

      {#if drain}
        <p class="lead">Draining <strong>{drain.node}</strong></p>
        <ul class="log" aria-live="polite">
          {#each drain.lines as line, i (i)}
            <li class:bad={line.includes("failed") || line.includes("blocked")}>{line}</li>
          {/each}
          {#if !drain.finished}<li class="muted">Working…</li>{/if}
        </ul>
        {#if drain.error}<p class="error-text" role="alert">{drain.error}</p>{/if}
        {#if drain.summary}
          <p class={drain.summary.failed || drain.summary.still_terminating ? "error-text" : "ok"}>
            {drain.summary.evicted} evicted, {drain.summary.failed} failed, {drain.summary.skipped} skipped{drain.summary
              .still_terminating
              ? `, ${drain.summary.still_terminating} still terminating`
              : ""}.
            {#if !drain.summary.failed && !drain.summary.still_terminating}The node stays cordoned until you
              uncordon it.{/if}
          </p>
        {/if}
        <div class="buttons">
          <button type="button" class="btn" onclick={closeDialog}>{drain.finished ? "Close" : "Stop watching"}</button>
        </div>
      {:else if failures.length > 0}
        <p class="lead">
          {actionUi.deleted} of {req.targets.length} deleted. {failures.length} could not be deleted:
        </p>
        <ul class="targets">
          {#each failures as f (f.key)}
            <li><span class="mono">{f.key}</span> <span class="error-text">{f.error}</span></li>
          {/each}
        </ul>
        <div class="buttons">
          <button type="button" class="btn" onclick={closeDialog}>Close</button>
        </div>
      {:else}
        <!-- Where it runs: the cluster in its colour and mode, then the
             namespace (#617). -->
        <p class="where" data-testid="action-cluster">
          <span class="chip"><ClusterLabel id={req.cluster} /></span>
          <ModeBadge mode={contextMode(req.cluster)} name={contextLabel(req.cluster)} />
          {#if namespaces.length === 1}
            <span class="sep" aria-hidden="true">·</span>
            <span data-testid="action-namespace">namespace <span class="mono">{namespaces[0]}</span></span>
          {:else if namespaces.length > 1}
            <span class="sep" aria-hidden="true">·</span>
            <span data-testid="action-namespace">{namespaces.length} namespaces</span>
          {/if}
        </p>
        {#if lead}<p class="lead" data-testid="action-lead">{lead}</p>{/if}
        <!-- One object is named in the title; several are listed. -->
        {#if req.targets.length > 1 || req.action.id !== "delete"}
          <ul class="targets">
            {#each listTargets(req.targets) as name, i (i)}
              <li class="mono">{name}</li>
            {/each}
          </ul>
        {/if}

        {#if req.action.input === "replicas"}
          <label class="field">
            Replicas
            <input
              class="input"
              type="number"
              data-testid="action-replicas"
              min="0"
              step="1"
              bind:value={req.replicas}
              onkeydown={(e) => e.key === "Enter" && confirmRequest()}
            />
          </label>
        {/if}

        {#if copy.warning}<p class="warning">{copy.warning}</p>{/if}

        {#if req.action.type_to_confirm}
          <label class="field">
            <span>Type <span class="mono">{req.targets[0].name}</span> to confirm</span>
            <input
              class="input mono"
              bind:value={req.typed}
              autocomplete="off"
              spellcheck="false"
              onkeydown={(e) => e.key === "Enter" && confirmRequest()}
            />
          </label>
        {/if}

        {#if actionUi.error}<p class="error-text" role="alert">{actionUi.error}</p>{/if}

        <div class="buttons">
          <button type="button" class="btn" disabled={actionUi.busy} onclick={closeDialog}>Cancel</button>
          <button
            type="button"
            class="btn confirm"
            data-testid="action-confirm"
            class:primary={!danger}
            class:danger-fill={danger}
            disabled={!canConfirm(req)}
            onclick={confirmRequest}
          >
            {actionUi.busy ? "Working…" : copy.button}
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .where {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 0 0 10px;
    font-size: var(--text-sm);
    color: var(--text-muted);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    max-width: 100%;
    padding: 1px 8px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg);
    color: var(--text);
  }
  .where .mono {
    color: var(--text);
  }
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 100;
  }
  .dialog {
    width: min(460px, calc(100vw - 32px));
    max-height: calc(100vh - 64px);
    overflow: auto;
    background: var(--bg-raised);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 18px 20px;
  }
  h2 {
    margin: 0 0 10px;
    font-size: 15px;
  }
  .lead {
    margin: 0 0 8px;
    font-size: 13px;
  }
  .targets,
  .log {
    list-style: none;
    margin: 0 0 12px;
    padding: 8px 10px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    max-height: 200px;
    overflow: auto;
    font-size: 12px;
  }
  .targets li,
  .log li {
    padding: 1px 0;
    word-break: break-all;
  }
  .log li.bad {
    color: var(--amber);
  }
  .mono {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 12px;
    font-size: 13px;
  }
  .warning {
    margin: 0 0 12px;
    padding: 8px 10px;
    border: 1px solid var(--amber);
    border-radius: 6px;
    font-size: 12px;
    color: var(--amber);
  }
  .ok {
    color: var(--green);
    font-size: 13px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 8px;
  }
  .btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
</style>
