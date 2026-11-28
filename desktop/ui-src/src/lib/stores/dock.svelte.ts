// The bottom dock: log streams and terminals in tabs. Tabs outlive the
// detail panel, view changes and switching to another cluster (ADR 0007):
// each runs on the cluster it was opened on.

import { visibleCluster } from "../cluster";
import { DOCK_DEFAULT_HEIGHT, closeTab as closeIn, logDockHeight, openTab as openIn } from "../dock";
import type { DockTab, DockTabSpec } from "../dock";
import { settings } from "./settings.svelte";

/** Room kept for the header and the tables above the dock. */
export const KEEP_ABOVE = 160;

export const dock = $state({
  /** A handful at most (the backend caps log streams at 10). */
  tabs: [] as DockTab[],
  active: null as string | null,
  /** False: only the tab strip shows (the tabs keep running). */
  expanded: true,
  /** The dock fills the window, the tables and panel are hidden. */
  maximized: false,
  height: DOCK_DEFAULT_HEIGHT,
});

/** Open a tab for `spec` on the cluster shown, or focus it if it is already open. */
export function openDockTab(spec: DockTabSpec) {
  const next = openIn(dock.tabs, spec, visibleCluster());
  if (next.tabs !== dock.tabs) dock.tabs = next.tabs;
  dock.active = next.active;
  dock.expanded = true;
  // Logs need room (#492): until the user sizes the dock, a log tab opens
  // it to about half the window.
  const logs = spec.type === "podLogs" || spec.type === "workloadLogs";
  if (logs && settings.current.dock_height <= 0 && typeof window !== "undefined") {
    dock.height = logDockHeight(dock.height, window.innerHeight, KEEP_ABOVE);
  }
}

export function activateDockTab(id: string) {
  dock.active = id;
  dock.expanded = true;
}

/** Close a tab; its component stops the stream or session it owns. */
export function closeDockTab(id: string) {
  const next = closeIn(dock.tabs, dock.active, id);
  dock.tabs = next.tabs;
  dock.active = next.active;
  if (dock.tabs.length === 0) dock.maximized = false;
}

export function closeAllDockTabs() {
  dock.tabs = [];
  dock.active = null;
  dock.maximized = false;
}

/** Close the tabs of `cluster` (it was disconnected: their streams ended). */
export function closeDockTabsOf(cluster: string) {
  for (const t of dock.tabs.filter((t) => t.cluster === cluster)) closeDockTab(t.id);
}

/** Ctrl+` or Mod+J: show or hide the dock's contents. */
export function toggleDock() {
  if (dock.tabs.length === 0) return;
  dock.expanded = !dock.expanded;
  if (!dock.expanded) dock.maximized = false;
}

export function toggleMaximized() {
  dock.maximized = !dock.maximized;
  if (dock.maximized) dock.expanded = true;
}

/**
 * What each tab is attached to, in words (`dockContext.ts`), by tab id: the
 * tab's tooltip (#616). Its pane keeps it up to date with the log options.
 */
export const dockTabContext = $state<Record<string, string>>({});
