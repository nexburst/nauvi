// What a dock tab is attached to (#386), in words: the pod, container and
// namespace, and for logs the "since" option. Since #616 it is the tab's
// tooltip, not a line above the tab's content: the tab already names the
// object, and every row of chrome costs log lines.

import type { DockTabSpec } from "./dock";
import { ALL_CONTAINERS } from "./logs";
import { shownName } from "./shownName";

/** What the log options are set to (unused by shells). */
export interface LogOptions {
  /** The container picked; `ALL_CONTAINERS` or empty for all of them. */
  container?: string;
  /** The "since" option: "all", or seconds. */
  since?: string;
}

/** The "since" option in words, as the log picker shows it. */
export function sinceLabel(since: string | undefined): string {
  if (!since || since === "all") return "all time";
  const s = Number(since);
  if (!Number.isFinite(s) || s <= 0) return "all time";
  if (s % 3600 === 0) return `the last ${s / 3600}h`;
  if (s % 60 === 0) return `the last ${s / 60}m`;
  return `the last ${s}s`;
}

function containerText(container: string | null | undefined, fallback: string): string {
  if (!container || container === ALL_CONTAINERS) return `, ${fallback}`;
  return `, container ${container}`;
}

const STAYS = "Changing the app's namespace does not change it.";

const kubectlAt = (context: string, namespace: string) =>
  context ? `context ${context}, namespace ${namespace}` : `namespace ${namespace}`;

/**
 * The tab's sentence. `container` is the picked log container (empty: all
 * of them), `shellContainer` the shell's (`null`: the default one).
 */
export function dockContext(spec: DockTabSpec, opts: LogOptions & { shellContainer?: string | null } = {}): string {
  return shownName(sentence(spec, opts));
}

function sentence(spec: DockTabSpec, opts: LogOptions & { shellContainer?: string | null }): string {
  switch (spec.type) {
    case "podLogs":
      return (
        `Logs of pod ${spec.pod.name} in namespace ${spec.pod.namespace}` +
        containerText(opts.container, "all containers") +
        `, from ${sinceLabel(opts.since)}`
      );
    case "workloadLogs":
      return (
        `Logs of ${spec.workload.kind.toLowerCase()} ${spec.workload.name} in namespace ${spec.workload.namespace}, all pods` +
        containerText(opts.container, "all containers") +
        `, from ${sinceLabel(opts.since)}`
      );
    case "terminal":
      return (
        `Shell into pod ${spec.pod.name}` +
        containerText(opts.shellContainer ?? spec.container, "default container") +
        `, in namespace ${spec.pod.namespace}`
      );
    case "attach":
      return (
        `Attached to pod ${spec.pod.name}` +
        containerText(spec.container, "default container") +
        `, in namespace ${spec.pod.namespace}`
      );
    case "debug":
      return (
        `Debug container ${spec.image} in pod ${spec.pod.name}, sharing the processes of ${spec.target}, ` +
        `in namespace ${spec.pod.namespace}`
      );
    case "nodeShell":
      return `Root shell on node ${spec.node}, through a pod in namespace ${spec.namespace}`;
    case "localShell":
      return `Shell on this machine, kubectl pointed at ${kubectlAt(spec.context, spec.namespace)}. ${STAYS}`;
    case "askAi":
      return `AI CLI on this machine (then your shell), kubectl pointed at ${kubectlAt(spec.context, spec.namespace)}`;
  }
}
