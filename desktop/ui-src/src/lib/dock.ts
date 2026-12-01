// Pure logic of the bottom dock: which tabs exist, which one is active.
// The reactive store is `stores/dock.svelte.ts`.

import type { LogContainer, ResourceRef } from "./bindings";
import { WORKLOAD_KINDS } from "./logs";
import type { WorkloadRef } from "./logs";
import { shownName } from "./shownName";

export interface PodTabRef {
  /** The Pod kind, to look up its containers. */
  resource: ResourceRef;
  namespace: string;
  name: string;
}

export type DockTabSpec =
  /** `containers`: the pod's, if known; otherwise the tab looks them up. */
  | { type: "podLogs"; pod: PodTabRef; containers?: LogContainer[] }
  | { type: "workloadLogs"; workload: WorkloadRef }
  /** `container`: undefined picks the pod's first regular container. */
  | { type: "terminal"; pod: PodTabRef; container?: string | null }
  /**
   * Attached to a container's main process (`container`: null for the
   * pod's default container). Closing the tab detaches.
   */
  | { type: "attach"; pod: PodTabRef; container: string | null }
  /** An ephemeral debug container sharing `target`'s processes. */
  | { type: "debug"; pod: PodTabRef; target: string; image: string }
  /** A root shell on a node through a privileged pod in `namespace`. */
  | { type: "nodeShell"; node: string; namespace: string }
  /**
   * A shell on this machine, pointed at `context` and `namespace` as they
   * were when it opened. `seq` tells several of them apart.
   */
  | { type: "localShell"; seq: number; context: string; namespace: string }
  /**
   * Ask AI (#376): the AI CLI `cli` in a local terminal at `context` and
   * `namespace`, started with `prompt`; the shell when it exits. `title`:
   * what it is asked about, for the tab.
   */
  | {
      type: "askAi";
      seq: number;
      context: string;
      namespace: string;
      cli: string;
      prompt: string;
      title: string;
    };

export type DockTab = DockTabSpec & {
  /** Stable per object and cluster: opening the same thing again focuses this tab. */
  id: string;
  /** The object's part of `id` (`tabId`), the same in every cluster. */
  key: string;
  title: string;
  /** The cluster it runs on (ADR 0007): its commands go there, and it
   *  keeps running while the window shows another cluster. */
  cluster: string;
};

export const DOCK_MIN_HEIGHT = 120;
export const DOCK_DEFAULT_HEIGHT = 240;

export function tabId(spec: DockTabSpec): string {
  switch (spec.type) {
    case "podLogs":
      return `logs:${spec.pod.namespace}/${spec.pod.name}`;
    case "workloadLogs":
      return `wlogs:${spec.workload.kind}:${spec.workload.namespace}/${spec.workload.name}`;
    case "terminal":
      return `shell:${spec.pod.namespace}/${spec.pod.name}`;
    case "attach":
      return `attach:${spec.pod.namespace}/${spec.pod.name}/${spec.container ?? ""}`;
    case "debug":
      return `debug:${spec.pod.namespace}/${spec.pod.name}/${spec.target}`;
    case "nodeShell":
      return `node:${spec.node}`;
    case "localShell":
      return `local:${spec.seq}`;
    case "askAi":
      return `ai:${spec.seq}`;
  }
}

/** The namespace a tab's pod or workload is in ("" for nodes and local shells). */
export function tabNamespace(spec: DockTabSpec): string {
  if ("pod" in spec) return spec.pod.namespace;
  if ("workload" in spec) return spec.workload.namespace;
  return "";
}

/** The tab's title, its names without bidi or zero-width characters (#676). */
export function tabTitle(spec: DockTabSpec): string {
  return shownName(rawTitle(spec));
}

function rawTitle(spec: DockTabSpec): string {
  switch (spec.type) {
    case "podLogs":
      return `Logs: ${spec.pod.name}`;
    case "workloadLogs":
      return `Logs: ${spec.workload.kind.toLowerCase()}/${spec.workload.name}`;
    case "terminal":
      return `Shell: ${spec.pod.name}`;
    case "attach":
      return spec.container ? `Attach: ${spec.pod.name}/${spec.container}` : `Attach: ${spec.pod.name}`;
    case "debug":
      return `Debug: ${spec.pod.name}`;
    case "nodeShell":
      return `Node: ${spec.node}`;
    case "localShell":
      return localShellTitle(spec.context, spec.namespace);
    case "askAi":
      return spec.title;
  }
}

/** `Terminal · <context>/<namespace>` (#616), or "Terminal" without a context. */
export function localShellTitle(context: string, namespace: string): string {
  return context ? `Terminal · ${context}/${namespace}` : "Terminal";
}

/**
 * The namespace a new local shell uses: the first selected one, otherwise
 * (all namespaces) the context's own, otherwise `default`, as kubectl would.
 */
export function localShellNamespace(selected: readonly string[], contextNamespace: string | null | undefined): string {
  return selected[0] || contextNamespace || "default";
}

/** The id of `spec`'s tab on `cluster` (`""`: the id of the object alone). */
export function clusterTabId(spec: DockTabSpec, cluster: string): string {
  return cluster ? `${cluster}|${tabId(spec)}` : tabId(spec);
}

export function makeTab(spec: DockTabSpec, cluster = ""): DockTab {
  return { ...spec, id: clusterTabId(spec, cluster), key: tabId(spec), title: tabTitle(spec), cluster };
}

/** The tabs after opening `spec` on `cluster` (appended unless already open), and its id. */
export function openTab(tabs: DockTab[], spec: DockTabSpec, cluster = ""): { tabs: DockTab[]; active: string } {
  const id = clusterTabId(spec, cluster);
  if (tabs.some((t) => t.id === id)) return { tabs, active: id };
  return { tabs: [...tabs, makeTab(spec, cluster)], active: id };
}

/** Whether the tab strip names each tab's cluster: when the tabs run on
 *  more than one, or on another than the one shown. */
export function labelClusters(tabs: readonly DockTab[], visible: string): boolean {
  return tabs.some((t) => t.cluster !== tabs[0].cluster || t.cluster !== visible);
}

/**
 * The tabs after closing `id`, and the tab to show next: the same one if
 * another tab was closed, otherwise its right neighbour (or the left one).
 */
export function closeTab(tabs: DockTab[], active: string | null, id: string): { tabs: DockTab[]; active: string | null } {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return { tabs, active };
  const next = tabs.filter((t) => t.id !== id);
  if (active !== id) return { tabs: next, active };
  return { tabs: next, active: next[Math.min(i, next.length - 1)]?.id ?? null };
}

/** Share of the window a log tab opens the dock to while the user has not
 *  sized it (#492): at 1280x800 about 15 lines under the toolbar. */
export const LOG_DOCK_SHARE = 0.45;

/** The height a log tab opens an unsized dock to: never lower than now. */
export function logDockHeight(current: number, windowHeight: number, keepAbove: number): number {
  return clampHeight(Math.max(current, windowHeight * LOG_DOCK_SHARE), windowHeight - keepAbove);
}

/** The dock height for a drag to `clientY`, kept between the minimum and `max`. */
export function clampHeight(height: number, max: number): number {
  return Math.round(Math.max(DOCK_MIN_HEIGHT, Math.min(height, Math.max(DOCK_MIN_HEIGHT, max))));
}

/** Deployments, StatefulSets, DaemonSets, Jobs and ReplicaSets have merged logs. */
export function isWorkloadResource(r: ResourceRef): boolean {
  return (r.group === "apps" || r.group === "batch") && WORKLOAD_KINDS.includes(r.kind);
}

/** A CronJob: a pod template (in its Job template) but no logs of its own. */
export function isCronJob(r: ResourceRef): boolean {
  return r.group === "batch" && r.kind === "CronJob";
}

/** The dock entries of a row's context menu: Logs and Shell for a pod, Logs for a workload. */
export function dockMenuFor(resource: ResourceRef, namespace: string, name: string): { label: string; spec: DockTabSpec }[] {
  if (resource.group === "" && resource.kind === "Pod") {
    const pod = { resource, namespace, name };
    return [
      { label: "Logs", spec: { type: "podLogs", pod } },
      { label: "Shell", spec: { type: "terminal", pod } },
    ];
  }
  if (isWorkloadResource(resource)) {
    return [{ label: "Logs", spec: { type: "workloadLogs", workload: { kind: resource.kind, namespace, name } } }];
  }
  return [];
}
