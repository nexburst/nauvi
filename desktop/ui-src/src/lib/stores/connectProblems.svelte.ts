// Clusters whose connect attempts fail while nauvi retries (#680), as the
// backend reports them (`ClusterConnectProblem`): how many failed in a row
// and why the last one did. The tree node and the banner say it, with
// Retry now; the first attempt that works clears it.

import { events } from "../bindings";
import type { ClusterConnectProblem } from "../bindings";
import { api, visibleCluster } from "../cluster";
import { thisWindow } from "../window";
import { kinds, loadKinds, refresh } from "./app.svelte";
import { retryNodeNow } from "./clusters.svelte";

export interface ConnectProblem {
  /** Failed attempts in a row. */
  failed: number;
  /** Why the last one failed. */
  error: string;
}

class ConnectProblems {
  byId = $state.raw(new Map<string, ConnectProblem>());
}
export const connectProblems = new ConnectProblems();

export function connectProblemOf(id: string): ConnectProblem | undefined {
  return connectProblems.byId.get(id);
}

export function connectProblemChanged(e: ClusterConnectProblem) {
  const next = new Map(connectProblems.byId);
  const had = next.delete(e.cluster);
  if (e.failed > 0) next.set(e.cluster, { failed: e.failed, error: e.error });
  connectProblems.byId = next;
  // Connected after all: the sidebar's discovery may have failed meanwhile.
  if (
    had &&
    e.failed === 0 &&
    e.cluster === visibleCluster() &&
    kinds.loaded &&
    kinds.all.length === 0
  ) {
    void loadKinds();
  }
}

/** Forget `id`'s problem (it was disconnected, or started over). */
export function forgetConnectProblem(id: string) {
  if (!connectProblems.byId.has(id)) return;
  const next = new Map(connectProblems.byId);
  next.delete(id);
  connectProblems.byId = next;
}

/**
 * Retry now: the attempt in progress starts over at once; between two
 * attempts, the next one starts now. The cluster shown restarts its views
 * (what Refresh does) from a fresh backoff.
 */
export async function retryConnectNow(id: string) {
  let running = false;
  try {
    running = await api(id).cmdClusterRetryNow();
  } catch {
    // The attempt itself says what is wrong.
  }
  if (id === visibleCluster()) {
    refresh();
    if (kinds.loaded && kinds.all.length === 0) void loadKinds();
    return;
  }
  if (!running) await retryNodeNow(id);
}

export function listenConnectProblems(): Promise<() => void> {
  return events
    .clusterConnectProblem(thisWindow())
    .listen((e) => connectProblemChanged(e.payload));
}
