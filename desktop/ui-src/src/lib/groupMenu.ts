// A group header's menu in the cluster tree (#682): a kubeconfig source's
// name, and what its menu offers. Opened like a cluster's menu (#681), with
// `menuAt` / `isMenuKey` from `clusterMenu.ts`.

import type { MenuItem } from "./components/ContextMenu.svelte";
import type { SourceKind } from "./bindings";
import { baseName } from "./clusterTree";
import { shownName } from "./shownName";

/** The name a source has without one set: its file name, or "Kubeconfig"
 *  for the default kubeconfig (`""`). */
export function defaultSourceName(source: string): string {
  return source ? baseName(source) : "Kubeconfig";
}

/** The name shown for `source`: the one set in nauvi, else the default. */
export function sourceName(source: string, names: Readonly<Record<string, string>>): string {
  return shownName(names[source] ?? "") || shownName(defaultSourceName(source));
}

/** What the menu needs to know about the group. */
export interface GroupFacts {
  /** The source path (`""`: the default kubeconfig). */
  source: string;
  /** What kind of source it is (`null`: not known yet). */
  kind: SourceKind | null;
  /** How many of its clusters are expanded. */
  expanded: number;
  /** How many of its clusters can be hidden (not hidden yet, not shown here). */
  hideable: number;
  /** One of its clusters is shown in this window. */
  hasVisible: boolean;
}

export interface GroupActions {
  rename(): void;
  collapseAll(): void;
  hideAll(): void;
  remove(): void;
}

/** The item that stops reading an added source, by its kind. */
export function removeLabel(kind: SourceKind | null): string {
  if (kind === "folder") return "Remove this folder from nauvi…";
  return "Remove this kubeconfig file from nauvi…";
}

/** The items of group `g`'s menu. */
export function groupMenuItems(g: GroupFacts, act: GroupActions): MenuItem[] {
  const items: MenuItem[] = [
    { id: "rename-group", label: "Rename…", group: "edit", run: act.rename },
    {
      id: "collapse-all",
      label: "Collapse all",
      group: "view",
      reason: g.expanded ? undefined : "No cluster of this group is expanded",
      run: act.collapseAll,
    },
    {
      id: "hide-all",
      label: "Hide all contexts in this group…",
      group: "hide",
      reason: g.hideable ? undefined : g.hasVisible ? "Shown in this window: switch to another cluster first" : "All hidden already",
      run: act.hideAll,
    },
  ];
  // Only what was added in nauvi: the default kubeconfig is not ours to
  // drop, and a pasted one is removed in the catalog (that deletes nauvi's copy).
  if (g.source && (g.kind === "file" || g.kind === "folder")) {
    items.push({
      id: "remove-source",
      label: removeLabel(g.kind),
      group: "remove",
      danger: true,
      reason: g.hasVisible ? "A cluster of it is shown in this window: switch to another one first" : undefined,
      run: act.remove,
    });
  }
  return items;
}
