<script lang="ts">
  // Inside a cluster's tree node while it cannot connect yet (#680): why the
  // last attempt failed, that nauvi retries and which attempt comes next,
  // and Retry now. Without a failed attempt it says "Connecting…" (a
  // background node) or nothing (the node shown: its sidebar follows).
  import { connectReason, retryingText } from "../connectProblem";
  import { shownLines } from "../shownName";
  import { app } from "../stores/app.svelte";
  import { connectProblemOf, retryConnectNow } from "../stores/connectProblems.svelte";
  import { RETRY_STOPPED } from "../retry";

  interface Props {
    id: string;
    /** The cluster the window shows. */
    visible?: boolean;
  }
  let { id, visible = false }: Props = $props();

  const problem = $derived(connectProblemOf(id));
  const server = $derived(app.contexts.find((c) => c.name === id)?.server ?? "");
  // The views of the cluster shown stop retrying after a few minutes: the
  // banner then says so and offers Retry.
  const stopped = $derived(visible && app.error.includes(RETRY_STOPPED));
</script>

{#if problem}
  <div class="connect-note" data-testid="connect-note" role="status">
    <p class="reason" title={shownLines(problem.error)}>{connectReason(problem.error, server)}</p>
    <p class="retrying" data-testid="connect-retrying">{stopped ? RETRY_STOPPED : retryingText(problem.failed)}</p>
    <button type="button" class="btn retry" data-testid="connect-retry-now" onclick={() => void retryConnectNow(id)}
      >Retry now</button
    >
  </div>
{:else if !visible}
  <p class="muted note">Connecting…</p>
{/if}

<style>
  .connect-note {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    margin: 4px 8px 6px;
    font-size: 12px;
  }
  .reason {
    margin: 0;
    color: var(--error-text);
    overflow-wrap: anywhere;
  }
  .retrying {
    margin: 0;
    color: var(--text-muted);
  }
  .note {
    margin: 4px 8px;
    font-size: 12px;
  }
  .retry {
    margin-top: 4px;
  }
</style>
