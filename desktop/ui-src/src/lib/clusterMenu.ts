// The cluster tree's right-click menus (#681): what a cluster's menu
// offers, and where a menu opens (at the pointer, or under the row for
// Shift+F10 and the context-menu key). A group header's menu (#682) uses
// the same `menuAt` / `isMenuKey` and its own items.

import type { MenuItem } from "./components/ContextMenu.svelte";
import { CLUSTER_COLORS } from "./catalog";
import type { NodeState } from "./clusterTree";

/** The names of the cluster colours (`CLUSTER_COLORS`), for the Appearance menu. */
export const COLOR_NAMES: Record<string, string> = {
  "": "No colour",
  "#3b82f6": "Blue",
  "#22c55e": "Green",
  "#eab308": "Yellow",
  "#f97316": "Orange",
  "#ef4444": "Red",
  "#a855f7": "Purple",
  "#14b8a6": "Teal",
};

/** A menu to show: where, about what, and its items. */
export interface OpenMenu {
  x: number;
  y: number;
  title: string;
  items: MenuItem[];
}

/** Shift+F10 or the context-menu key: open the focused thing's menu. */
export function isMenuKey(
  e: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey">,
): boolean {
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  return e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
}

/** Where a menu opens: at the pointer, or (from the keyboard) under the
 *  start of the element it is about. */
export function menuAt(
  e: MouseEvent | KeyboardEvent,
  el: Element,
): { x: number; y: number } {
  if (e instanceof MouseEvent && (e.clientX || e.clientY))
    return { x: e.clientX, y: e.clientY };
  const r = el.getBoundingClientRect();
  return { x: r.left + 8, y: r.bottom + 2 };
}

/** What the menu needs to know about the cluster. */
export interface ClusterFacts {
  id: string;
  /** The window shows it. */
  visible: boolean;
  state: NodeState;
  hidden: boolean;
  /** Why it cannot be hidden here (`""`: it can). */
  hideProblem: string;
  /** Pinned to the cluster hotbar (#683). */
  inHotbar?: boolean;
}

/** What the items do. */
export interface ClusterActions {
  connect(): void;
  disconnect(): void;
  openWindow(): void;
  rename(): void;
  settings(): void;
  appearance(): void;
  copyName(): void;
  hide(): void;
  unhide(): void;
  removeFromKubeconfig(): void;
  /** Add to hotbar, or Remove from hotbar (#683). */
  hotbar?(): void;
}

/** The items of cluster `c`'s menu. */
export function clusterMenuItems(
  c: ClusterFacts,
  act: ClusterActions,
): MenuItem[] {
  const items: MenuItem[] = [];
  if (!c.visible) {
    if (
      c.state === "connected" ||
      c.state === "failed" ||
      c.state === "connecting"
    ) {
      items.push({
        id: "disconnect",
        label: "Disconnect",
        group: "connection",
        run: act.disconnect,
      });
    } else {
      items.push({
        id: "connect",
        label: "Connect",
        group: "connection",
        run: act.connect,
      });
    }
  }
  items.push(
    {
      id: "new-window",
      label: "Open in new window",
      group: "connection",
      run: act.openWindow,
    },
  );
  if (act.hotbar)
    items.push({
      id: c.inHotbar ? "hotbar-remove" : "hotbar-add",
      label: c.inHotbar ? "Remove from hotbar" : "Add to hotbar",
      group: "connection",
      run: act.hotbar,
    });
  items.push(
    { id: "rename", label: "Rename…", group: "edit", run: act.rename },
    {
      id: "appearance",
      label: "Appearance ›",
      group: "edit",
      run: act.appearance,
    },
    {
      id: "settings",
      label: "Cluster settings…",
      group: "edit",
      run: act.settings,
    },
    {
      id: "copy-name",
      label: "Copy context name",
      group: "copy",
      run: act.copyName,
    },
  );
  if (c.hidden)
    items.push({
      id: "unhide",
      label: "Unhide",
      group: "hide",
      run: act.unhide,
    });
  else {
    items.push({
      id: "hide",
      label: "Hide in nauvi…",
      group: "hide",
      reason: c.hideProblem || undefined,
      run: act.hide,
    });
  }
  items.push({
    id: "remove-kubeconfig",
    label: "Remove from kubeconfig…",
    group: "remove",
    danger: true,
    reason: c.visible
      ? "Shown in this window: switch to another cluster first"
      : undefined,
    run: act.removeFromKubeconfig,
  });
  return items;
}

/** The Appearance menu: one item per colour, the current one checked. */
export function colorMenuItems(
  current: string,
  pick: (color: string) => void,
): MenuItem[] {
  return CLUSTER_COLORS.map((color) => ({
    id: `color-${color || "none"}`,
    label: COLOR_NAMES[color] ?? color,
    swatch: color,
    checked: color === current,
    run: () => pick(color),
  }));
}
