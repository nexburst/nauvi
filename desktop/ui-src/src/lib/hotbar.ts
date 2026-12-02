// The cluster hotbar (#683): clusters pinned to a narrow bar at the left
// edge of the window, for one-click switching. The list is in the settings
// (`hotbar` in settings.rs); this is its pure logic.

import type { HotbarItem_Serialize as HotbarItem } from "./bindings";
import { shownName } from "./shownName";

export type { HotbarItem };

/** A label is at most this many characters (`HOTBAR_LABEL_MAX` in settings/hotbar.rs). */
export const HOTBAR_LABEL_MAX = 4;
/** At most this many clusters are kept (`HOTBAR_MAX` in settings/hotbar.rs). */
export const HOTBAR_MAX = 30;
/** Ctrl/Cmd+Alt+1…9 picks the first nine. */
export const HOTBAR_KEYS = 9;

/** A label typed by the user, as it is kept: on one line, trimmed, cut to
 *  `HOTBAR_LABEL_MAX` characters. */
export function cleanLabel(label: string): string {
  return [...shownName(label)].slice(0, HOTBAR_LABEL_MAX).join("").trim();
}

/**
 * The label made from a cluster's name when none is set: the initials of
 * its first three words (`kind-nauvi-test` → `KNT`), or the first two
 * letters of a one-word name (`minikube` → `MI`).
 */
export function defaultLabel(name: string): string {
  const words = shownName(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (words.length === 0) return "?";
  const chars = (w: string) => [...w];
  const label =
    words.length === 1
      ? chars(words[0]).slice(0, 2).join("")
      : words
          .slice(0, 3)
          .map((w) => chars(w)[0])
          .join("");
  return label.toUpperCase();
}

/** What an item shows: its own label, else one made from `name`. */
export function itemLabel(item: HotbarItem, name: string): string {
  return cleanLabel(item.label) || defaultLabel(name);
}

/**
 * What each item shows, by context: its own label, else one made from its
 * name. A made label that another item already shows gets a number
 * (`KNT`, `KNT2`), kept within `HOTBAR_LABEL_MAX` characters. Labels the
 * user set are shown as set.
 */
export function itemLabels(items: readonly HotbarItem[], nameOf: (id: string) => string): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const i of items) {
    const own = cleanLabel(i.label);
    if (own) {
      out.set(i.context, own);
      taken.add(own);
    }
  }
  for (const i of items) {
    if (out.has(i.context)) continue;
    const made = defaultLabel(nameOf(i.context));
    let label = made;
    for (let n = 2; taken.has(label); n++) {
      const suffix = String(n);
      label = [...made].slice(0, HOTBAR_LABEL_MAX - suffix.length).join("") + suffix;
    }
    out.set(i.context, label);
    taken.add(label);
  }
  return out;
}

/** The items whose context still exists and is not hidden, in order. */
export function shownItems(
  items: readonly HotbarItem[],
  contexts: readonly string[],
  hidden: readonly string[],
): HotbarItem[] {
  const known = new Set(contexts);
  return items.filter((i) => known.has(i.context) && !hidden.includes(i.context));
}

export function inHotbar(items: readonly HotbarItem[], id: string): boolean {
  return items.some((i) => i.context === id);
}

/** `items` with `id` added at the end, or taken off when it is there. */
export function toggleItem(items: readonly HotbarItem[], id: string): HotbarItem[] {
  if (inHotbar(items, id)) return items.filter((i) => i.context !== id);
  return [...items, { context: id, label: "" }].slice(0, HOTBAR_MAX);
}

export function withLabel(items: readonly HotbarItem[], id: string, label: string): HotbarItem[] {
  return items.map((i) => (i.context === id ? { ...i, label: cleanLabel(label) } : i));
}

/**
 * `items` with `id` moved to where `before` is among the shown ones (or
 * after the last shown one when `before` is `null`). Items that are not
 * shown (a removed or hidden context) keep their places relative to the
 * others.
 */
export function moveBefore(items: readonly HotbarItem[], id: string, before: string | null): HotbarItem[] {
  const moved = items.find((i) => i.context === id);
  if (!moved || before === id) return [...items];
  const rest = items.filter((i) => i.context !== id);
  const at = before === null ? rest.length : rest.findIndex((i) => i.context === before);
  if (at < 0) return [...items];
  return [...rest.slice(0, at), moved, ...rest.slice(at)];
}

/** `items` with `id` one place up (-1) or down (+1) among `shown`. */
export function moveBy(items: readonly HotbarItem[], shown: readonly HotbarItem[], id: string, by: -1 | 1): HotbarItem[] {
  const at = shown.findIndex((i) => i.context === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= shown.length) return [...items];
  // Up: before the one above. Down: before the one after the one below.
  const before = by < 0 ? shown[to].context : (shown[to + 1]?.context ?? null);
  return moveBefore(items, id, before);
}
