<script lang="ts">
  // The empty state of a view while the cluster does not answer (#462,
  // #618): which cluster, what failed in plain words and what to check, a
  // way to try now and to its settings, and the raw error below. It says it
  // all here, so the banner steps aside while it shows (ErrorBanner.svelte).
  import { onDestroy } from "svelte";
  import { displayName } from "../catalog";
  import { describeOutage } from "../outage";
  import { app, currentContextName } from "../stores/app.svelte";
  import { openClusterSettings } from "../stores/catalog.svelte";
  import { outOfReach } from "../stores/outOfReach.svelte";
  import { contextSettings } from "../stores/settings.svelte";
  import CodeText from "./CodeText.svelte";
  import { retryingText } from "../connectProblem";
  import { connectProblemOf, retryConnectNow } from "../stores/connectProblems.svelte";
  import { RETRY_STOPPED } from "../retry";

  interface Props {
    /** The header status text ("Cluster unreachable", "Reconnecting…"). */
    title: string;
  }
  let { title }: Props = $props();

  const context = $derived(app.contexts.find((c) => c.current));
  const outage = $derived(
    describeOutage(
      title,
      app.error,
      context ? displayName(context, contextSettings(context.name)) : "",
      context?.server ?? "",
    ),
  );

  // Its connect attempts fail and nauvi retries (#680): say which comes next.
  const problem = $derived(connectProblemOf(currentContextName()));
  const retrying = $derived(problem && !app.error.includes(RETRY_STOPPED) ? retryingText(problem.failed) : "");

  outOfReach.shown += 1;
  onDestroy(() => (outOfReach.shown -= 1));
</script>

<div class="out-of-reach" data-testid="out-of-reach">
  <svg viewBox="0 0 120 44" width="120" height="44" aria-hidden="true">
    <!-- A buoy adrift: its light is out. -->
    <g class="mark">
      <path d="M54 30l2-12h8l2 12z" class="body" />
      <path d="M55.3 24h9.4" class="band" />
      <path d="M60 18v-6" class="band" />
      <circle cx="60" cy="10.5" r="2" class="light" />
    </g>
    <path class="wave" d="M4 32c6-3 10-3 16 0s10 3 16 0 10-3 16 0 10 3 16 0 10-3 16 0 10 3 16 0 10-3 16 0" />
    <path class="wave far" d="M22 39c5-2 8-2 13 0s8 2 13 0 8-2 13 0 8 2 13 0 8-2 13 0" />
  </svg>
  <div class="text" role="alert">
    <h2 class="title" data-testid="out-of-reach-title">{outage.title}</h2>
    <p class="cause" data-testid="out-of-reach-cause">
      <CodeText text={outage.cause} />{#if outage.hint}{" "}{outage.hint}{/if}
    </p>
    {#if retrying}
      <p class="detail" data-testid="out-of-reach-retrying">{retrying}</p>
    {/if}
    {#if outage.detail}
      <p class="detail" data-testid="out-of-reach-detail">{outage.detail}</p>
    {/if}
  </div>
  <div class="actions">
    <button type="button" class="fill" data-testid="retry-now" onclick={() => void retryConnectNow(currentContextName())}>Retry now</button
    >
    {#if context}
      <button type="button" class="ghost" data-testid="out-of-reach-settings" onclick={() => openClusterSettings(context.name)}
        >Cluster settings</button
      >
    {/if}
  </div>
</div>

<style>
  .out-of-reach {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    max-width: 520px;
    margin: 12vh auto 0;
    padding: 0 16px;
    text-align: center;
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .title {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: var(--weight-semibold);
    color: var(--text);
    overflow-wrap: anywhere;
  }
  p {
    margin: 0;
  }
  .cause {
    font-size: var(--text-md);
    line-height: 1.5;
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }
  .detail {
    font-family: var(--font-num);
    font-size: 12px;
    line-height: 1.5;
    color: var(--text-muted);
    opacity: 0.85;
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
  }
  .fill,
  .ghost {
    height: 30px;
    padding: 0 14px;
    border-radius: 7px;
    font: inherit;
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    cursor: pointer;
    transition: transform var(--dur-1) var(--ease-out);
  }
  .fill {
    border: 1px solid var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }
  .fill:hover {
    background: color-mix(in srgb, var(--accent) 86%, var(--text));
  }
  .ghost {
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text);
  }
  .ghost:hover {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }
  .fill:active,
  .ghost:active {
    transform: scale(0.97);
  }
  .fill:focus-visible,
  .ghost:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .wave {
    fill: none;
    stroke: var(--text-muted);
    stroke-width: 1.5;
    stroke-linecap: round;
    opacity: 0.6;
  }
  .wave.far {
    opacity: 0.3;
  }
  .body {
    fill: var(--bg-hover);
    stroke: var(--text-muted);
    stroke-width: 1.2;
    stroke-linejoin: round;
  }
  .band {
    stroke: var(--text-muted);
    stroke-width: 1.2;
    fill: none;
  }
  .light {
    fill: none;
    stroke: var(--red);
    stroke-width: 1.2;
  }
  /* Tilted: adrift. */
  .mark {
    transform: rotate(-12deg);
    transform-origin: 60px 30px;
  }
  @media (prefers-reduced-motion: reduce) {
    .fill,
    .ghost {
      transition: none;
    }
  }
</style>
