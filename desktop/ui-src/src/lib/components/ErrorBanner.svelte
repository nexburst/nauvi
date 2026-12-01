<script lang="ts">
  import { app, currentContextName, refresh } from "../stores/app.svelte";
  import { offersRetry } from "../retry";
  import { outOfReach } from "../stores/outOfReach.svelte";
  import CodeText from "./CodeText.svelte";
  import { connectReason, retryingText } from "../connectProblem";
  import { shownLines } from "../shownName";
  import { connectProblemOf, retryConnectNow } from "../stores/connectProblems.svelte";
  import { RETRY_STOPPED } from "../retry";

  // A connection error, or one whose retries stopped, offers Retry: the same
  // as Refresh (#526). It sits outside the alert, so the alert is the
  // message. While a view shows its out-of-reach state, that state says
  // what failed and offers Retry now: the banner steps aside (#618).
  const retry = $derived(offersRetry(app.error, app.status.ok));

  // The cluster shown cannot connect yet and nauvi retries (#680): why, and
  // which attempt comes next, with Retry now. Once the views stop retrying
  // their own message says so.
  const cluster = $derived(currentContextName());
  const problem = $derived(connectProblemOf(cluster));
  const server = $derived(app.contexts.find((c) => c.current)?.server ?? "");
  const connecting = $derived(!!problem && !app.error.includes(RETRY_STOPPED));
</script>

{#if connecting && problem && outOfReach.shown === 0}
  <div class="banner" data-testid="connect-banner">
    <span class="message" role="alert" title={shownLines(problem.error)}
      >{connectReason(problem.error, server)} {retryingText(problem.failed)}</span
    >
    <button type="button" class="retry" data-testid="banner-retry-now" onclick={() => void retryConnectNow(cluster)}
      >Retry now</button
    >
  </div>
{:else if app.error && outOfReach.shown === 0}
  <div class="banner">
    <span class="message" role="alert"><CodeText text={app.error} /></span>
    {#if retry}
      <button type="button" class="retry" data-testid="banner-retry" onclick={refresh}>Retry</button>
    {/if}
  </div>
{/if}

<style>
  /* One band, the width of the sheet. It says it once. */
  .banner {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 16px;
    font-size: 12.5px;
    background: color-mix(in srgb, var(--red) 12%, transparent);
    border-bottom: 1px solid color-mix(in srgb, var(--red) 40%, transparent);
    color: var(--error-text);
    animation: band var(--dur-2) var(--ease-out);
  }
  .banner::before {
    content: "";
    flex-shrink: 0;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--red);
  }
  .message {
    flex: 1;
    min-width: 0;
  }
  .retry {
    flex-shrink: 0;
    padding: 2px 10px;
    font: inherit;
    font-weight: 600;
    color: var(--error-text);
    background: transparent;
    border: 1px solid color-mix(in srgb, var(--red) 55%, transparent);
    border-radius: 5px;
    cursor: pointer;
  }
  .retry:hover {
    background: color-mix(in srgb, var(--red) 14%, transparent);
  }
  .retry:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  @keyframes band {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
</style>
