// What the cluster tree's menu (#681) opens: the Rename dialog and the
// Remove from kubeconfig confirmation, and the actions behind them.

import { commands } from "../bindings";
import { shownName } from "../shownName";
import type { ContextRemoval } from "../bindings";
import { setNotice } from "./actions.svelte";
import { app, currentContextName } from "./app.svelte";
import { contextLabel } from "./catalog.svelte";
import { nodeOf } from "./clusters.svelte";
import { disconnectCluster } from "./hidden.svelte";
import { contextSettings, updateContext } from "./settings.svelte";

/** The Rename dialog: the cluster being renamed (`""`: closed). */
export const renameDialog = $state({ id: "" });

export function askRename(id: string) {
  renameDialog.id = id;
}

export function closeRename() {
  renameDialog.id = "";
}

/** Set cluster `id`'s display name; an empty one goes back to the context name. */
export function rename(id: string, name: string) {
  void updateContext(id, { display_name: name.trim() });
  renameDialog.id = "";
}

export function setColor(id: string, color: string) {
  void updateContext(id, { color });
}

export function colorOf(id: string): string {
  return contextSettings(id).color;
}

/** Copy context `id`'s name in its kubeconfig (what kubectl calls it). */
export async function copyContextName(id: string) {
  const name = app.contexts.find((c) => c.name === id)?.context ?? id;
  try {
    await navigator.clipboard.writeText(name);
    setNotice(true, `Copied ${shownName(name)}.`);
  } catch {
    setNotice(false, "Could not copy to the clipboard.");
  }
}

/** The Remove from kubeconfig confirmation (`id` `""`: closed). */
export const removeDialog = $state({
  id: "",
  /** What removing it changes (`null`: still asking the backend). */
  plan: null as ContextRemoval | null,
  /** Why it cannot be removed, or why removing it failed. */
  error: "",
  busy: false,
});

/** Ask before removing context `id` from its kubeconfig file. */
export async function askRemoveFromKubeconfig(id: string) {
  Object.assign(removeDialog, { id, plan: null, error: "", busy: false });
  try {
    const plan = await commands.cmdPlanContextRemoval(id);
    if (removeDialog.id === id) removeDialog.plan = plan;
  } catch (e) {
    if (removeDialog.id === id) removeDialog.error = String(e);
  }
}

export function cancelRemove() {
  if (!removeDialog.busy) removeDialog.id = "";
}

/** Remove it, as planned. A background connection of this window to it
 *  is closed first (the dialog says so). */
export async function confirmRemove() {
  const { id, plan } = removeDialog;
  if (!id || !plan || removeDialog.busy) return;
  removeDialog.busy = true;
  removeDialog.error = "";
  try {
    if (id !== currentContextName() && nodeOf(id).state !== "idle") {
      if (!(await disconnectCluster(id))) return;
    }
    const label = contextLabel(id);
    const done = await commands.cmdRemoveContextFromKubeconfig(
      id,
      plan.fingerprint,
    );
    removeDialog.id = "";
    setNotice(true, `Removed ${label} from ${shownName(done.file)}.`);
  } catch (e) {
    removeDialog.error = String(e);
  } finally {
    removeDialog.busy = false;
  }
}
