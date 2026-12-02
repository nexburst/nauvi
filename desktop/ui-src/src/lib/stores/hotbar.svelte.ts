// The cluster hotbar (#683): what is pinned (in the settings), and what
// pinning, switching, reordering and relabelling do.

import { inHotbar, moveBefore, moveBy, shownItems, toggleItem, withLabel } from "../hotbar";
import type { HotbarItem } from "../hotbar";
import { app } from "./app.svelte";
import { showNode } from "./clusters.svelte";
import { settings, updateSettings } from "./settings.svelte";

/** The pinned clusters the bar shows, in order. */
export function hotbarItems(): HotbarItem[] {
  return shownItems(
    settings.current.hotbar,
    app.contexts.map((c) => c.name),
    settings.current.hidden_contexts,
  );
}

export function isInHotbar(id: string): boolean {
  return inHotbar(settings.current.hotbar, id);
}

/** Add to hotbar, or Remove from hotbar. */
export function toggleHotbar(id: string) {
  void updateSettings({ hotbar: toggleItem(settings.current.hotbar, id) });
}

export function removeFromHotbar(id: string) {
  if (isInHotbar(id)) toggleHotbar(id);
}

const order = (items: readonly HotbarItem[]) => items.map((i) => i.context).join("\n");

function save(next: HotbarItem[]) {
  if (order(next) !== order(settings.current.hotbar)) void updateSettings({ hotbar: next });
}

/** Put `id` where `before` is (`null`: at the end). */
export function moveHotbarBefore(id: string, before: string | null) {
  save(moveBefore(settings.current.hotbar, id, before));
}

/** Move `id` one place up or down the bar. */
export function moveHotbar(id: string, by: -1 | 1) {
  save(moveBy(settings.current.hotbar, hotbarItems(), id, by));
}

/** Ctrl/Cmd+Alt+`n` (1-based): switch to the `n`th cluster on the bar. */
export function pickHotbar(n: number): boolean {
  const item = hotbarItems()[n - 1];
  if (!item) return false;
  void showNode(item.context);
  return true;
}

/** The Edit label dialog: the cluster whose label is edited (`""`: closed). */
export const labelDialog = $state({ id: "" });

export function askHotbarLabel(id: string) {
  labelDialog.id = id;
}

export function closeHotbarLabel() {
  labelDialog.id = "";
}

export function setHotbarLabel(id: string, label: string) {
  void updateSettings({ hotbar: withLabel(settings.current.hotbar, id, label) });
  labelDialog.id = "";
}
