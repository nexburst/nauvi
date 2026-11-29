<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import UsageChart from "./UsageChart.svelte";
  import type { MetricsKind } from "../bindings";
  import { formatCpu, formatMemory } from "../format";
  import { UsageFeed } from "../stores/usage.svelte";
  import { refLines, USAGE_RANGES, usageSource } from "../usage";
  import type { ChartLine } from "../usage";

  /** CPU and memory charts of a pod or node (#47), or of all the pods of a
   *  workload (`workload`: its kind, #79), from the usage history the
   *  backend keeps while metrics are on screen, or from Prometheus over
   *  1h, 6h or 24h when the context has one. Pods also show each
   *  container, nodes their allocatable, workloads their pods' summed
   *  requests and limits. */
  let {
    what = "pods",
    workload = "",
    namespace,
    name,
  }: { what?: MetricsKind; workload?: string; namespace: string | null; name: string } = $props();

  // The panel is remounted for every object, so the props are fixed here.
  // svelte-ignore state_referenced_locally
  const feed = new UsageFeed(workload ? { workload, namespace: namespace ?? "", name } : { what, namespace, name });
  // svelte-ignore state_referenced_locally
  const subject = workload ? `the pods of this ${workload}` : what === "pods" ? "this pod" : "this node";
  onMount(() => feed.start());
  onDestroy(() => feed.stop());

  const data = $derived(feed.data);
  const source = $derived(data ? usageSource(data) : null);
  const empty = $derived(!!data && data.history.samples.length === 0);
  const emptyWhy = $derived(
    [`metrics-server has no sample for ${subject}, or is not installed.`, data?.note ?? ""].filter(Boolean).join("\n\n"),
  );
  const uid = $props.id();
  const detailsId = `${uid}-details`;
  /** The source's Details, open. */
  let details = $state(false);
  const lines = $derived.by((): ChartLine[] => {
    const h = data?.history;
    if (!h) return [];
    const total = { name: workload ? "pods" : what === "pods" ? "pod" : "node", samples: h.samples };
    // One container is the pod itself; more get a line each.
    return h.containers.length > 1 ? [total, ...h.containers] : [total];
  });
</script>

<section class="usage" data-testid="usage-charts">
  <div class="head">
    <h3>Usage</h3>
    {#if empty}
      <!-- One line (#513): why there is nothing, and where Prometheus was
           looked for, are in the tooltip. -->
      <span class="muted empty" data-testid="usage-empty" title={emptyWhy}>No usage data yet</span>
    {/if}
    {#if data?.prometheus}
      <div class="ranges" role="group" aria-label="Usage range">
        {#each USAGE_RANGES as r (r.value)}
          <button
            type="button"
            class="range"
            class:active={feed.range === r.value}
            aria-pressed={feed.range === r.value}
            title={`Show the last ${r.label}`}
            onclick={() => feed.setRange(r.value)}>{r.label}</button
          >
        {/each}
      </div>
    {/if}
  </div>
  {#if !data}
    <p class="muted small">{feed.error ? `Could not load usage: ${feed.error}` : "Loading…"}</p>
  {:else if !empty && source}
    <!-- One line (#615): where the numbers come from; why Prometheus was
         not used, and how far back the history goes, are in Details. -->
    <div class="source" data-testid="usage-source">
      <span class="line muted" title={source.line}>{source.line}</span>
      {#if source.details.length > 0}
        <button
          type="button"
          class="details-toggle"
          aria-expanded={details}
          aria-controls={detailsId}
          onclick={() => (details = !details)}>Details</button
        >
      {/if}
    </div>
    {#if source.details.length > 0}
      <!-- In the page while closed, so its text is there to read. -->
      <div class="details muted" id={detailsId} data-testid="usage-details" hidden={!details}>
        {#each source.details as d, i (d)}
          <p data-testid={i === 0 && data.note ? "usage-note" : undefined}>{d}</p>
        {/each}
      </div>
    {/if}
    <UsageChart title="CPU" resource="cpu" {lines} refs={refLines(data.reference, "cpu")} format={formatCpu} />
    <UsageChart
      title="Memory"
      resource="memory"
      {lines}
      refs={refLines(data.reference, "memory")}
      format={formatMemory}
    />
  {/if}
</section>

<style>
  /* One line, never wrapped: where the numbers come from, and Details. */
  .source {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0 0 8px;
    font-size: var(--text-sm);
    min-width: 0;
  }
  .line {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* A 24 px target, without moving the line. */
  .details-toggle {
    flex-shrink: 0;
    min-height: 24px;
    padding: 4px 6px;
    margin: -4px -6px;
    background: none;
    border: none;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }
  .details-toggle:hover {
    text-decoration: underline;
  }
  .details {
    margin: -4px 0 8px;
    font-size: var(--text-sm);
  }
  .details p {
    margin: 0 0 4px;
    overflow-wrap: anywhere;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .empty {
    flex: 1;
    min-width: 0;
    margin: 14px 0 8px;
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  h3 {
    margin: 14px 0 8px;
    font-size: 13px;
  }
  .ranges {
    display: flex;
    gap: 2px;
  }
  .range {
    font-size: 11px;
    padding: 1px 7px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
  }
  .range.active {
    color: var(--text);
    border-color: var(--accent);
  }
  .small {
    font-size: 12px;
    margin: 0 0 8px;
  }
</style>
