// What a group header's menu in the cluster tree (#682) opens: Rename,
// Hide all contexts in this group and Remove this kubeconfig file from
// nauvi, and the actions behind them.

import { sourceName } from "../groupMenu";
import { runningText, setHidden } from "../hidden";
import type { Running } from "../hidden";
import { setNotice } from "./actions.svelte";
import { app } from "./app.svelte";
import { catalog, contextLabel, removeSource } from "./catalog.svelte";
import { nodeOf } from "./clusters.svelte";
import { disconnectCluster, refreshWindowForwards, runningOn } from "./hidden.svelte";
import { settings, updateSettings } from "./settings.svelte";

/** The name shown for kubeconfig source `source` (`""`: the default one). */
export function sourceLabel(source: string): string {
  return sourceName(source, settings.current.source_names ?? {});
}

/** The Rename dialog of a group: its source (`null`: closed). */
export const renameGroupDialog = $state({ source: null as string | null });

export function askRenameGroup(source: string) {
  renameGroupDialog.source = source;
}

export function closeRenameGroup() {
  renameGroupDialog.source = null;
}

/** Name source `source` in nauvi; an empty name goes back to the file name. */
export function renameSource(source: string, name: string) {
  void updateSettings({ source_names: { [source]: name.trim() } });
  renameGroupDialog.source = null;
}

/** Hide all contexts in this group: the group asked about (`source`
 *  `null`: closed), the clusters to hide and what runs on them. */
export const hideGroupDialog = $state({
  source: null as string | null,
  ids: [] as string[],
  running: { forwards: 0, tabs: 0 } as Running,
  /** Why hiding them stopped (a cluster could not be disconnected). */
  error: "",
  busy: false,
});

/** Why disconnecting cluster `id` failed, for a dialog that stays open. */
function disconnectFailed(id: string, what: string): string {
  const why = app.error ? `: ${app.error}` : ".";
  return `Could not disconnect from ${contextLabel(id)}, so ${what}${why}`;
}

/** Ask before hiding clusters `ids` of group `source`. */
export async function askHideGroup(source: string, ids: string[]) {
  if (!ids.length) return;
  await refreshWindowForwards();
  const running = { forwards: 0, tabs: 0 };
  for (const id of ids) {
    const r = runningOn(id);
    running.forwards += r.forwards;
    running.tabs += r.tabs;
  }
  Object.assign(hideGroupDialog, { source, ids, running, error: "", busy: false });
}

export function cancelHideGroup() {
  if (!hideGroupDialog.busy) hideGroupDialog.source = null;
}

/** Hide them, like the cluster's Hide: one this window is connected to is
 *  disconnected first (the dialog said what stops). */
export async function confirmHideGroup() {
  const { source, ids } = hideGroupDialog;
  if (source === null || hideGroupDialog.busy) return;
  hideGroupDialog.busy = true;
  hideGroupDialog.error = "";
  let done = false;
  try {
    const running = runningText(hideGroupDialog.running);
    for (const id of ids) {
      if (nodeOf(id).state !== "idle" || runningText(runningOn(id))) {
        if (!(await disconnectCluster(id))) {
          // The dialog stays open and says why (nothing is hidden yet).
          hideGroupDialog.error = disconnectFailed(id, "nothing was hidden");
          return;
        }
      }
    }
    done = true;
    let hidden = settings.current.hidden_contexts;
    for (const id of ids) hidden = setHidden(hidden, id, true);
    void updateSettings({ hidden_contexts: hidden });
    const n = ids.length === 1 ? "1 cluster" : `${ids.length} clusters`;
    setNotice(
      true,
      `Hid ${n} of ${sourceLabel(source)} in nauvi${running ? ` and stopped ${running}` : ""}. The catalog shows them again: Show hidden, then Unhide.`,
    );
  } finally {
    hideGroupDialog.busy = false;
    if (done) hideGroupDialog.source = null;
  }
}

/** Remove this kubeconfig file from nauvi: the source asked about
 *  (`null`: closed), its clusters and why removing it failed. */
export const removeSourceDialog = $state({
  source: null as string | null,
  ids: [] as string[],
  error: "",
  busy: false,
});

export function askRemoveSource(source: string, ids: string[]) {
  Object.assign(removeSourceDialog, { source, ids, error: "", busy: false });
}

export function cancelRemoveSource() {
  if (!removeSourceDialog.busy) removeSourceDialog.source = null;
}

/** Stop reading the source. Its clusters this window is connected to are
 *  disconnected first; the file itself is not touched. */
export async function confirmRemoveSource() {
  const { source, ids } = removeSourceDialog;
  if (!source || removeSourceDialog.busy) return;
  removeSourceDialog.busy = true;
  removeSourceDialog.error = "";
  try {
    for (const id of ids) {
      if (nodeOf(id).state !== "idle" && !(await disconnectCluster(id))) {
        removeSourceDialog.error = disconnectFailed(id, "it was not removed");
        return;
      }
    }
    const label = sourceLabel(source);
    if (!(await removeSource(source))) {
      removeSourceDialog.error = catalog.error;
      catalog.error = "";
      return;
    }
    removeSourceDialog.source = null;
    setNotice(true, `Removed ${label} from nauvi. The file itself is not changed.`);
  } finally {
    removeSourceDialog.busy = false;
  }
}
