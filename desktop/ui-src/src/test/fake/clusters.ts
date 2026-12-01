// Connecting a window to more clusters than the one it shows
// (`commands/clusters.rs`, ADR 0007). The fake serves every cluster from one
// `FakeCluster` (`byCluster` changes what one of them serves); it keeps
// which clusters are connected, and refuses, like the backend, a login
// command of an added kubeconfig that was not allowed (#201).

import { events } from "../../lib/bindings";
import type { AreaHandlers, FakeState } from "./state";

export function clustersHandlers(s: FakeState) {
  const { cluster } = s;
  /** Failed connect attempts in a row, by cluster (#680). */
  const failed = new Map<string, number>();
  return {
    cmdClusterConnect: () => {
      const id = s.target;
      const ctx = cluster.contexts.find((c) => c.name === id);
      if (!ctx) throw `There is no context ${id} in your kubeconfigs`;
      if (ctx.source && ctx.login_command) {
        const answer =
          cluster.catalog.answers[`${ctx.source}\n${ctx.login_command}`];
        if (answer !== true) {
          const why =
            answer === false
              ? "you chose not to run it"
              : "you have not allowed it yet";
          throw `Login to \`${id}\` was not started: it runs \`${ctx.login_command}\` (from ${ctx.source}), and ${why}. Open the cluster catalog and choose Check to allow it.`;
        }
      }
      // Unreachable for a few attempts (#680): each failure is reported, and
      // so is the first attempt that works.
      const failure = cluster.connectFailures[id]?.shift();
      if (failure) {
        const n = (failed.get(id) ?? 0) + 1;
        failed.set(id, n);
        void events.clusterConnectProblem.emit({
          cluster: id,
          failed: n,
          error: failure,
        });
        throw failure;
      }
      if (failed.delete(id))
        void events.clusterConnectProblem.emit({
          cluster: id,
          failed: 0,
          error: "",
        });
      // What logging in would have started.
      if (ctx.login_plugin)
        cluster.catalog.pluginRuns[id] =
          (cluster.catalog.pluginRuns[id] ?? 0) + 1;
      s.connected.add(id);
      return null;
    },
    cmdClusterRetryNow: () => false,
    cmdClusterReconnect: () => {
      // Like the backend: a fresh session; what the old one ran stops (the
      // fake keeps one list of streams and forwards for every cluster).
      s.logStreams.clear();
      cluster.forwards = [];
      return null;
    },
    cmdClusterHealth: () => {
      if (cluster.healthError) throw cluster.healthError;
      return null;
    },
    cmdClusterDisconnect: () => {
      s.connected.delete(s.target);
      // Its forwards stop with it.
      cluster.backgroundForwards = cluster.backgroundForwards.filter(
        (f) => f.cluster !== s.target,
      );
      return null;
    },
  } satisfies AreaHandlers;
}
