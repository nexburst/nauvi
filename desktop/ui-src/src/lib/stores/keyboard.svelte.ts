// The global keyboard handler: turns a keydown into a command from the
// keymap (`lib/keys.ts`) and runs it on whatever is on screen. Components
// with keyboard behaviour (the resource table, the detail tabs) register a
// handle here while mounted.

import type { ResourceKind } from "../bindings";
import type { ActionTarget } from "../actions";
import type { Row } from "../columns";
import type { Command } from "../keys";
import {
  bindingFor,
  inEditorOrTerminal,
  isActivatable,
  isMacPlatform,
  isTextEntry,
  leftToTerminal,
  SORT_KEYS,
} from "../keys";
import { KIND_PREFIX } from "../palette";
import { actionUi } from "./actions.svelte";
import { apps, selectApplication } from "./applications.svelte";
import { helm, selectRelease } from "./helm.svelte";
import { catalog } from "./catalog.svelte";
import { charts, selectChart } from "./helmCharts.svelte";
import { createUi } from "./create.svelte";
import { closeDetail, detail } from "./detail.svelte";
import { toggleDock } from "./dock.svelte";
import { chart, closeChart, toggleBerth, toggleChart } from "./chart.svelte";
import { app, setView } from "./app.svelte";
import { PROBLEMS_STATUS } from "../workloads";
import { closeNotifications, notifications } from "./notifications.svelte";
import { watch } from "./watch.svelte";
import { openLocalShell } from "./localShell";
import { askAi } from "./askAi.svelte";
import { protect } from "./contextMode.svelte";
import { settings, zoomIn, zoomOut, zoomReset } from "./settings.svelte";
import { unsaved } from "./unsaved.svelte";
import { refresh } from "./app.svelte";
import { goBack, goForward } from "./navigation.svelte";
import { hotbarItems, pickHotbar } from "./hotbar.svelte";

export const keyboard = $state({
  palette: false,
  /** What the palette's search starts with when it opens. */
  paletteQuery: "",
  help: false,
  settings: false,
  /** Context menus open (they handle their own keys meanwhile). */
  menus: 0,
});

export type RowMove = "next" | "prev" | "first" | "last";

export type RowVerb =
  | "logs"
  | "shell"
  | "edit"
  | "restart"
  | "prompt"
  | "kill"
  | "previousLogs"
  | "forward"
  | "owner"
  | "node";

/** What the keyboard can do with the resource table on screen. */
export interface TableHandle {
  kind: ResourceKind;
  move(to: RowMove): void;
  openFocused(): void;
  toggleFocused(): void;
  menuForFocused(): void;
  deleteRows(): void;
  /** Logs, a shell or the YAML editor of the focused row; the k9s verbs (#575). */
  rowVerb(verb: RowVerb): void;
  /** Ctrl+Space (k9s): select from the last selected row to the focused one. */
  markRange(): void;
  /** Ctrl+\ (k9s): clear the selection. */
  clearMarks(): void;
  /** Shift+C/M/N/A/S (k9s): sort by that column, again the other way. */
  sortBy(key: string): void;
  /** Every row of the table (not only the filtered ones), for the palette. */
  rows(): Row[];
  /** The checked rows, else the focused row, else the one in the detail panel. */
  actionTargets(): { targets: ActionTarget[]; row: Row | null };
  /** Give the table the keyboard focus (when a dialog or the palette closes). */
  focus(): void;
}

export interface TabsHandle {
  count(): number;
  select(index: number): void;
}

let table: TableHandle | null = null;
let tabs: TabsHandle | null = null;

/** Register the table on screen; returns the unregister function. */
export function registerTable(handle: TableHandle): () => void {
  table = handle;
  return () => {
    if (table === handle) table = null;
  };
}

/** Opens a terminal's search bar if `target` is in that (shown) terminal. */
export type TerminalSearchHandle = (target: Element | null) => boolean;

const terminalSearches = new Set<TerminalSearchHandle>();

/** Register a mounted terminal's search (#222); returns the unregister function. */
export function registerTerminalSearch(handle: TerminalSearchHandle): () => void {
  terminalSearches.add(handle);
  return () => terminalSearches.delete(handle);
}

function openTerminalSearch(target: Element | null): boolean {
  for (const open of terminalSearches) if (open(target)) return true;
  return false;
}

export function activeTable(): TableHandle | null {
  return table;
}

/** Register the detail panel's tabs (Ctrl/Cmd+1…9); returns the unregister function. */
export function registerTabs(handle: TabsHandle): () => void {
  tabs = handle;
  return () => {
    if (tabs === handle) tabs = null;
  };
}

export function openPalette(query = "") {
  keyboard.help = false;
  keyboard.paletteQuery = query;
  keyboard.palette = true;
}

export function closePalette() {
  keyboard.palette = false;
}

export function openHelp() {
  keyboard.palette = false;
  keyboard.help = true;
}

export function closeHelp() {
  keyboard.help = false;
}

export function openSettings() {
  keyboard.palette = false;
  keyboard.help = false;
  keyboard.settings = true;
}

export function closeSettings() {
  keyboard.settings = false;
}

/** A menu or a dialog has the keyboard (each handles its own Esc). */
function modalOpen(): boolean {
  return (
    keyboard.menus > 0 ||
    actionUi.request !== null ||
    helm.request !== null ||
    charts.deploy !== null ||
    createUi.open ||
    unsaved.asking ||
    catalog.settingsFor !== null ||
    askAi.scope !== null ||
    protect.queue.length > 0
  );
}

const mac = isMacPlatform();

const ZOOM: Partial<Record<Command, () => void>> = { zoomIn, zoomOut, zoomReset };

/**
 * Letters are row keys until the pointer goes into the detail panel: a
 * click on a read-only editor there leaves the focus on the table (WebKitGTK),
 * and what is typed next is not meant for the row. A click anywhere else,
 * or the keyboard back in the table, makes them row keys again.
 */
let pointerInPanel = false;
if (typeof window !== "undefined") {
  window.addEventListener(
    "mousedown",
    (e) => (pointerInPanel = e.target instanceof Element && !!e.target.closest('[data-testid="detail-panel"]')),
    true,
  );
  window.addEventListener("focusin", (e) => {
    if (e.target instanceof Element && e.target.closest('[role="grid"]')) pointerInPanel = false;
  });
}
function rowKeysApply(): boolean {
  if (pointerInPanel) return false;
  const a = document.activeElement;
  return !a || a === document.body || !!a.closest('[role="grid"]');
}

/**
 * The window's keydown handler (capture phase, so it sees the state before
 * a menu or dialog reacts to the same key).
 */
export function handleKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing) return;
  const hit = bindingFor(e, mac, settings.current.k9s_keys);
  if (!hit) return;
  // Zoom (#207) works everywhere: over menus and dialogs, in the editor and the terminal.
  const zoom = ZOOM[hit.binding.command];
  if (zoom) return done(e, zoom);
  const target = e.target instanceof Element ? e.target : document.activeElement;
  const inXterm = !!target?.closest(".xterm");
  const allowedHere = inXterm ? hit.binding.inTerminal : hit.binding.inEditor;
  if (inEditorOrTerminal(target) && !allowedHere) return;
  if (inXterm && leftToTerminal(hit.binding, hit.index, mac)) return;
  if (isTextEntry(target) && !hit.binding.inInputs) return;
  if (hit.binding.command === "refresh") {
    // Never the engine's reload (#205); behind a dialog, nothing more.
    e.preventDefault();
    if (!modalOpen()) done(e, refresh);
    return;
  }
  if (modalOpen()) return;

  const command = hit.binding.command;
  // The palette and the help overlay sit on top: they take only their own keys.
  if (keyboard.palette) {
    // Esc too, should the focus have left the palette's input (#591).
    if (command === "palette" || command === "escape") done(e, closePalette);
    return;
  }
  if (keyboard.help) {
    if (command === "escape" || command === "help") done(e, closeHelp);
    return;
  }
  if (keyboard.settings) {
    if (command === "escape" || command === "settings") done(e, closeSettings);
    return;
  }

  if (chart.open && command === "escape") return done(e, closeChart);
  if (notifications.open && command === "escape") return done(e, closeNotifications);
  if (watch.panel && command === "escape") return done(e, () => (watch.panel = false));

  switch (command) {
    case "chart":
      return done(e, toggleChart);
    case "berth": {
      const view = e.key === "1" ? "overview" : chart.berths[Number(e.key) - 2];
      if (view) done(e, () => setView(view));
      return;
    }
    case "hotbar":
      // Ctrl/Cmd+Alt+1…9 (#683): the digit's index, whatever the layout typed.
      if (hotbarItems()[hit.index]) done(e, () => pickHotbar(hit.index + 1));
      return;
    case "keepBerth":
      return done(e, () => toggleBerth(app.view));
    case "widen":
      if (detail.target) done(e, () => (chart.wide = !chart.wide));
      return;
    case "palette":
      return done(e, openPalette);
    case "help":
      return done(e, openHelp);
    case "settings":
      return done(e, openSettings);
    case "escape":
      if (detail.target) done(e, closeDetail);
      else if (helm.selected) done(e, () => selectRelease(null));
      else if (charts.selected) done(e, () => selectChart(null));
      else if (apps.selected) done(e, () => selectApplication(null));
      return;
    case "focusFilter": {
      const filter = document.getElementById("table-filter");
      if (filter) done(e, () => filter.focus());
      return;
    }
    case "rowDown":
    case "rowUp":
    case "rowFirst":
    case "rowLast": {
      // What moves its own focus with the arrows (the cluster hotbar, #683).
      if (target?.closest("[data-own-arrows]")) return;
      const to = ({ rowDown: "next", rowUp: "prev", rowFirst: "first", rowLast: "last" } as const)[command];
      // Home/End in a (read-only) editor of the panel are its own: moving
      // the row would give the table the keys typed next (`d` opens a row).
      if ((to === "first" || to === "last") && pointerInPanel) return;
      if (table) done(e, () => table?.move(to));
      return;
    }
    case "openRow":
    case "toggleRow":
      // Enter and Space keep their meaning on buttons, checkboxes and links.
      if (!table || isActivatable(target)) return;
      // `d` (k9s's describe) is a letter: a row key like `l` and `s`.
      if (e.key === "d" && !rowKeysApply()) return;
      return done(e, () => (command === "openRow" ? table?.openFocused() : table?.toggleFocused()));
    case "rowMenu":
      // What has a menu of its own (the cluster tree, #681) opens it itself.
      if (target?.closest("[data-own-menu]")) return;
      if (table) done(e, () => table?.menuForFocused());
      return;
    case "deleteRows":
      // Ctrl+D (k9s) only from the table: elsewhere it is not about its rows.
      if (e.ctrlKey && !rowKeysApply()) return;
      if (table) done(e, () => table?.deleteRows());
      return;
    case "markRange":
    case "clearMarks":
      if (!rowKeysApply()) return;
      if (table) done(e, () => (command === "markRange" ? table?.markRange() : table?.clearMarks()));
      return;
    case "sortBy":
      if (!rowKeysApply()) return;
      if (table) done(e, () => table?.sortBy(SORT_KEYS[hit.index]));
      return;
    case "commandMode":
      // `:` is k9s's command mode, typed at the table: a row key like `d`.
      // Elsewhere (a button, the detail panel) Ctrl+K opens the palette.
      if (!rowKeysApply()) return;
      return done(e, () => openPalette(KIND_PREFIX));
    case "rowKill":
    case "rowPreviousLogs":
    case "rowForward":
    case "rowOwner":
    case "rowNode": {
      const verb = (
        {
          rowKill: "kill",
          rowPreviousLogs: "previousLogs",
          rowForward: "forward",
          rowOwner: "owner",
          rowNode: "node",
        } as const
      )[command];
      if (!rowKeysApply()) return;
      if (table) done(e, () => table?.rowVerb(verb));
      return;
    }
    case "problemsOnly":
      if (!rowKeysApply()) return;
      if (table) done(e, () => (app.statusFilter = app.statusFilter === PROBLEMS_STATUS ? "" : PROBLEMS_STATUS));
      return;
    case "rowLogs":
    case "rowShell":
    case "rowRestart":
    case "rowPrompt":
    case "rowEdit": {
      const verb = (
        { rowLogs: "logs", rowShell: "shell", rowEdit: "edit", rowRestart: "restart", rowPrompt: "prompt" } as const
      )[command];
      if (!rowKeysApply()) return;
      if (table) done(e, () => table?.rowVerb(verb));
      return;
    }
    case "toggleDock":
      return done(e, toggleDock);
    case "newLocalShell":
      return done(e, openLocalShell);
    case "terminalSearch":
      // Only from a terminal (or its search bar): elsewhere ⌘F is left alone.
      if (openTerminalSearch(target)) done(e, () => {});
      return;
    case "detailTab":
      if (tabs && hit.index < tabs.count()) done(e, () => tabs?.select(hit.index));
      return;
    case "back":
      return done(e, goBack);
    case "forward":
      return done(e, goForward);
  }
}

/** `MouseEvent.button` of the mouse's back and forward buttons (4 and 5). */
const MOUSE_BACK = 3;
const MOUSE_FORWARD = 4;

/** Whether the back/forward buttons may move now: not behind a dialog or overlay. */
function navigationFree(): boolean {
  return !modalOpen() && !keyboard.palette && !keyboard.help && !keyboard.settings;
}

/**
 * The mouse's back and forward buttons (#223), anywhere in the window.
 * Returns the function that stops listening.
 */
export async function listenMouseButtons(): Promise<() => void> {
  const isNav = (e: MouseEvent) => e.button === MOUSE_BACK || e.button === MOUSE_FORWARD;
  // The engine's own back/forward would leave the app's page.
  const onDown = (e: MouseEvent) => {
    if (isNav(e)) e.preventDefault();
  };
  const onUp = (e: MouseEvent) => {
    if (!isNav(e)) return;
    e.preventDefault();
    if (navigationFree()) (e.button === MOUSE_BACK ? goBack : goForward)();
  };
  window.addEventListener("mousedown", onDown, true);
  window.addEventListener("mouseup", onUp, true);
  return () => {
    window.removeEventListener("mousedown", onDown, true);
    window.removeEventListener("mouseup", onUp, true);
  };
}

function done(e: KeyboardEvent, fn: () => void) {
  e.preventDefault();
  e.stopPropagation();
  fn();
}
