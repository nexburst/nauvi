import { describe, expect, it } from "vitest";
import { bindingFor, formatBinding, isTab, KEYMAP, leftToTerminal, shortcutHint, SORT_KEYS } from "./keys";
import type { KeyEventLike } from "./keys";

const press = (key: string, mods: Partial<KeyEventLike> = {}): KeyEventLike => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});
const command = (e: KeyEventLike, mac = false) => bindingFor(e, mac)?.binding.command ?? null;

describe("isTab", () => {
  it("takes Tab by its key or by its physical key (#598)", () => {
    expect(isTab({ key: "Tab", code: "Tab" })).toBe(true);
    // WebKitGTK's Shift+Tab (ISO_Left_Tab).
    expect(isTab({ key: "Unidentified", code: "Tab" })).toBe(true);
    expect(isTab({ key: "Tab", code: "" })).toBe(true);
  });
  it("ignores other keys", () => {
    expect(isTab({ key: "Unidentified", code: "KeyA" })).toBe(false);
    expect(isTab({ key: "Enter", code: "Enter" })).toBe(false);
  });
});

describe("bindingFor", () => {
  it("uses Ctrl elsewhere and Cmd on macOS", () => {
    expect(command(press("k", { ctrlKey: true }))).toBe("palette");
    expect(command(press("k", { metaKey: true }))).toBeNull();
    expect(command(press("k", { metaKey: true }), true)).toBe("palette");
    expect(command(press("k", { ctrlKey: true }), true)).toBeNull();
    expect(command(press("P", { ctrlKey: true }))).toBe("palette");
  });

  it("tells plain letters from their modified forms", () => {
    expect(command(press("k"))).toBe("rowUp");
    expect(command(press("j"))).toBe("rowDown");
    expect(command(press("J", { shiftKey: true }))).toBe("rowOwner");
    expect(command(press("G", { shiftKey: true }))).toBeNull();
    expect(command(press("j", { altKey: true }))).toBeNull();
  });

  it("matches punctuation typed with Shift", () => {
    expect(command(press("?", { shiftKey: true }))).toBe("help");
    expect(command(press("/"))).toBe("focusFilter");
  });

  it("needs Shift for Shift+F10 and accepts the Menu key", () => {
    expect(command(press("F10", { shiftKey: true }))).toBe("rowMenu");
    expect(command(press("F10"))).toBeNull();
    expect(command(press("ContextMenu"))).toBe("rowMenu");
  });

  it("gives the tab index for Ctrl+1…9", () => {
    const hit = bindingFor(press("3", { ctrlKey: true }), false);
    expect(hit?.binding.command).toBe("detailTab");
    expect(hit?.index).toBe(2);
    // Without the modifier a digit goes to a berth.
    expect(command(press("3"))).toBe("berth");
  });

  it("switches to a hotbar cluster with Ctrl+Alt+1…9, ⌥⌘1…9 on macOS (#683)", () => {
    const hit = bindingFor(press("4", { ctrlKey: true, altKey: true, code: "Digit4" }), false);
    expect(hit?.binding.command).toBe("hotbar");
    expect(hit?.index).toBe(3);
    // Option+1 types ¡ on macOS; AZERTY types & without Shift: by the key.
    expect(bindingFor(press("¡", { metaKey: true, altKey: true, code: "Digit1" }), true)?.index).toBe(0);
    expect(bindingFor(press("&", { ctrlKey: true, altKey: true, code: "Digit1" }), false)?.index).toBe(0);
    // Ctrl+1 stays the detail panel's tab, Alt+1 alone nothing.
    expect(command(press("1", { ctrlKey: true, code: "Digit1" }))).toBe("detailTab");
    expect(command(press("1", { altKey: true, code: "Digit1" }))).toBe(null);
    const all = KEYMAP.flatMap((b) => b.keys.map((k) => ({ b: b.command, k })));
    const clash = all.filter(({ b, k }) => b !== "hotbar" && k.mod && k.alt && /^[1-9]$/.test(k.key));
    expect(clash).toEqual([]);
    expect(formatBinding(KEYMAP.find((b) => b.command === "hotbar")!, false)).toEqual(["Ctrl+Alt+1…9"]);
    expect(formatBinding(KEYMAP.find((b) => b.command === "hotbar")!, true)).toEqual(["⌥⌘1…9"]);
  });

  it("zooms with Mod+= (or Mod++), Mod+- and Mod+0 (#207)", () => {
    expect(command(press("=", { ctrlKey: true }))).toBe("zoomIn");
    expect(command(press("+", { ctrlKey: true, shiftKey: true }))).toBe("zoomIn");
    expect(command(press("=", { metaKey: true }), true)).toBe("zoomIn");
    expect(command(press("-", { ctrlKey: true }))).toBe("zoomOut");
    expect(command(press("0", { ctrlKey: true }))).toBe("zoomReset");
    expect(command(press("0", { metaKey: true }), true)).toBe("zoomReset");
    expect(command(press("-"))).toBeNull();
    expect(command(press("0"))).toBeNull();
    expect(shortcutHint("zoomIn", false)).toBe("Ctrl+=");
    expect(shortcutHint("zoomOut", true)).toBe("⌘-");
  });

  it("takes Cmd+Backspace as Delete on macOS only", () => {
    expect(command(press("Delete"))).toBe("deleteRows");
    expect(command(press("Backspace", { metaKey: true }), true)).toBe("deleteRows");
    expect(command(press("Backspace", { ctrlKey: true }))).toBeNull();
  });

  it("toggles the dock with Ctrl+` on every platform", () => {
    expect(command(press("`", { ctrlKey: true }))).toBe("toggleDock");
    expect(command(press("`", { ctrlKey: true }), true)).toBe("toggleDock");
    // Cmd+` switches windows on macOS.
    expect(command(press("`", { metaKey: true }), true)).toBeNull();
    expect(command(press("`"))).toBeNull();
  });

  it("opens a local terminal with Ctrl+Shift+` (the event's key is ~)", () => {
    expect(command(press("~", { ctrlKey: true, shiftKey: true }))).toBe("newLocalShell");
    expect(command(press("~", { ctrlKey: true, shiftKey: true }), true)).toBe("newLocalShell");
    expect(command(press("~", { shiftKey: true }))).toBeNull();
  });

  it("searches the terminal with Ctrl+Shift+F, ⌘F on macOS, and leaves Ctrl+F to the shell (#222)", () => {
    expect(command(press("F", { ctrlKey: true, shiftKey: true, code: "KeyF" }))).toBe("terminalSearch");
    expect(command(press("f", { ctrlKey: true, code: "KeyF" }))).toBeNull();
    expect(command(press("f", { metaKey: true, code: "KeyF" }), true)).toBe("terminalSearch");
    expect(command(press("f", { ctrlKey: true, code: "KeyF" }), true)).toBeNull();
    expect(command(press("F", { metaKey: true, shiftKey: true, code: "KeyF" }), true)).toBeNull();
    expect(command(press("F", { ctrlKey: true, shiftKey: true, altKey: true, code: "KeyF" }))).toBeNull();
    // Cyrillic: the F key types "а", so by the physical key.
    expect(command(press("А", { ctrlKey: true, shiftKey: true, code: "KeyF" }))).toBe("terminalSearch");
    expect(command(press("а", { metaKey: true, code: "KeyF" }), true)).toBe("terminalSearch");
    // Dvorak: the key at F types "u"; the F is elsewhere and is what counts.
    expect(command(press("U", { ctrlKey: true, shiftKey: true, code: "KeyF" }))).toBeNull();
    expect(command(press("F", { ctrlKey: true, shiftKey: true, code: "KeyY" }))).toBe("terminalSearch");
    expect(shortcutHint("terminalSearch", false)).toBe("Ctrl+Shift+F");
    expect(shortcutHint("terminalSearch", true)).toBe("⌘F");
  });

  it("takes the Backquote key where the backtick is a dead key", () => {
    // Spanish / Latin American / German: the key has no plain `.
    expect(command(press("Dead", { code: "Backquote", ctrlKey: true }))).toBe("toggleDock");
    expect(command(press("<", { code: "Backquote", ctrlKey: true }), true)).toBe("toggleDock");
    expect(command(press("Dead", { code: "Backquote", ctrlKey: true, shiftKey: true }))).toBe("newLocalShell");
    expect(command(press(">", { code: "Backquote", ctrlKey: true, shiftKey: true }), true)).toBe("newLocalShell");
    expect(command(press("Dead", { code: "Backquote" }))).toBeNull();
    expect(command(press("Dead", { code: "Backquote", ctrlKey: true, altKey: true }))).toBeNull();
    expect(command(press("Dead", { code: "Backquote", metaKey: true }), true)).toBeNull();
  });

  it("also takes Mod+J and Mod+Shift+J, which every layout can type", () => {
    expect(command(press("j", { ctrlKey: true }))).toBe("toggleDock");
    expect(command(press("j", { metaKey: true }), true)).toBe("toggleDock");
    expect(command(press("J", { ctrlKey: true, shiftKey: true }))).toBe("newLocalShell");
    expect(command(press("J", { metaKey: true, shiftKey: true }), true)).toBe("newLocalShell");
    expect(command(press("j", { ctrlKey: true }), true)).toBeNull();
  });

  it("opens a local terminal with ⌘T on macOS and Ctrl+T elsewhere (#604)", () => {
    expect(command(press("t", { ctrlKey: true }))).toBe("newLocalShell");
    expect(command(press("t", { metaKey: true }), true)).toBe("newLocalShell");
    expect(command(press("t", { metaKey: true }))).toBeNull();
    expect(command(press("t", { ctrlKey: true }), true)).toBeNull();
    expect(command(press("T", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(command(press("t", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(command(press("t"))).toBeNull();
    // Cyrillic: the T key types "е", so by the physical key.
    expect(command(press("е", { ctrlKey: true, code: "KeyT" }))).toBe("newLocalShell");
    // Dvorak: the key at T types "y"; the printed T is what counts.
    expect(command(press("y", { ctrlKey: true, code: "KeyT" }))).toBeNull();
    // From text inputs too, like the other keys of the binding.
    expect(bindingFor(press("t", { ctrlKey: true }), false)!.binding.inInputs).toBe(true);
  });

  it("leaves Ctrl+T to the shell inside a terminal (transpose), but not ⌘T on macOS", () => {
    const hit = (e: KeyEventLike, mac: boolean) => {
      const h = bindingFor(e, mac)!;
      return leftToTerminal(h.binding, h.index, mac);
    };
    expect(hit(press("t", { ctrlKey: true }), false)).toBe(true);
    expect(hit(press("t", { metaKey: true }), true)).toBe(false);
  });

  it("leaves Ctrl+J to the shell inside a terminal, except ⌘J on macOS", () => {
    const hit = (e: KeyEventLike, mac: boolean) => {
      const h = bindingFor(e, mac)!;
      return leftToTerminal(h.binding, h.index, mac);
    };
    expect(hit(press("j", { ctrlKey: true }), false)).toBe(true);
    expect(hit(press("J", { ctrlKey: true, shiftKey: true }), false)).toBe(true);
    expect(hit(press("j", { metaKey: true }), true)).toBe(false);
    expect(hit(press("`", { ctrlKey: true }), false)).toBe(false);
    expect(hit(press("Dead", { code: "Backquote", ctrlKey: true }), false)).toBe(false);
  });

  it("takes the engine's reload keys for Refresh (#205)", () => {
    expect(command(press("F5"))).toBe("refresh");
    expect(command(press("F5", { ctrlKey: true }))).toBe("refresh");
    expect(command(press("F5", { shiftKey: true }))).toBe("refresh");
    expect(command(press("r", { ctrlKey: true }))).toBe("refresh");
    expect(command(press("R", { ctrlKey: true, shiftKey: true }))).toBe("refresh");
    expect(command(press("r", { metaKey: true }), true)).toBe("refresh");
    // Plain r restarts the row's workload, as in k9s (#575).
    expect(command(press("r"))).toBe("rowRestart");
    expect(command(press("r", { ctrlKey: true }), true)).toBeNull();
  });

  it("leaves F5 and Ctrl+R to the shell inside a terminal, but not ⌘R", () => {
    const left = (e: KeyEventLike, mac: boolean) => {
      const h = bindingFor(e, mac)!;
      return leftToTerminal(h.binding, h.index, mac);
    };
    expect(left(press("F5"), false)).toBe(true);
    expect(left(press("F5"), true)).toBe(true);
    expect(left(press("r", { ctrlKey: true }), false)).toBe(true);
    expect(left(press("R", { ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(left(press("r", { metaKey: true }), true)).toBe(false);
  });

  it("goes back and forward with Alt+arrows, or ⌘[ and ⌘] on macOS (#223)", () => {
    expect(command(press("ArrowLeft", { altKey: true }))).toBe("back");
    expect(command(press("ArrowRight", { altKey: true }))).toBe("forward");
    expect(command(press("[", { metaKey: true }), true)).toBe("back");
    expect(command(press("]", { metaKey: true }), true)).toBe("forward");
    // Plain arrows, Alt+arrows on macOS (by word) and Ctrl+[ are not.
    expect(command(press("ArrowLeft"))).toBeNull();
    expect(command(press("ArrowLeft", { altKey: true }), true)).toBeNull();
    expect(command(press("ArrowLeft", { altKey: true, shiftKey: true }))).toBeNull();
    expect(command(press("[", { ctrlKey: true }))).toBeNull();
  });

  it("leaves Space with Shift alone", () => {
    expect(command(press(" "))).toBe("toggleRow");
    expect(command(press(" ", { shiftKey: true }))).toBeNull();
  });
});

describe("formatBinding", () => {
  const of = (c: string) => KEYMAP.find((b) => b.command === c)!;
  it("writes the keys the way the platform does", () => {
    expect(formatBinding(of("palette"), false)).toEqual(["Ctrl+K", "Ctrl+P"]);
    expect(formatBinding(of("palette"), true)).toEqual(["⌘K", "⌘P"]);
    expect(formatBinding(of("rowDown"), false)).toEqual(["↓", "j"]);
    expect(formatBinding(of("rowMenu"), false)).toEqual(["Shift+F10", "Menu"]);
    expect(formatBinding(of("detailTab"), false)).toEqual(["Ctrl+1…9"]);
    expect(formatBinding(of("deleteRows"), false)).toEqual(["Delete", "Ctrl+D"]);
    expect(formatBinding(of("deleteRows"), true)).toEqual(["Delete", "⌘Backspace", "⌃D"]);
    expect(formatBinding(of("toggleRow"), false)).toEqual(["Space"]);
    expect(formatBinding(of("toggleDock"), false)).toEqual(["Ctrl+`", "Ctrl+J"]);
    // The VS Code keys first on macOS too (#592).
    expect(formatBinding(of("toggleDock"), true)).toEqual(["⌃`", "⌘J"]);
    expect(formatBinding(of("newLocalShell"), false)).toEqual(["Ctrl+Shift+`", "Ctrl+Shift+J", "Ctrl+T"]);
    expect(formatBinding(of("newLocalShell"), true)).toEqual(["⌃⇧`", "⇧⌘J", "⌘T"]);
    expect(shortcutHint("toggleDock", true)).toBe("⌃` or ⌘J");
    expect(formatBinding(of("refresh"), false)).toEqual(["F5", "Ctrl+R"]);
    expect(shortcutHint("refresh", true)).toBe("F5 or ⌘R");
    expect(shortcutHint("back", false)).toBe("Alt+←");
    expect(shortcutHint("back", true)).toBe("⌘[");
    expect(shortcutHint("forward", false)).toBe("Alt+→");
  });

  it("covers every binding with a label", () => {
    for (const b of KEYMAP) {
      expect(b.label).not.toBe("");
      expect(formatBinding(b, false, b.keys.some((k) => k.k9s === true)).length).toBeGreaterThan(0);
    }
  });
});

describe("k9s keys (#575)", () => {
  const k9s = (e: KeyEventLike, on: boolean, mac = false) => bindingFor(e, mac, on)?.binding.command ?? null;
  it("binds the keys that clash with nothing for everyone", () => {
    expect(command(press("d", { ctrlKey: true }))).toBe("deleteRows");
    expect(command(press("d", { ctrlKey: true }), true)).toBe("deleteRows");
    expect(command(press("d", { metaKey: true }), true)).toBeNull();
    expect(command(press("d"))).toBe("openRow");
    expect(command(press("o"))).toBe("rowNode");
    expect(command(press("r"))).toBe("rowRestart");
    expect(command(press("F", { shiftKey: true }))).toBe("rowForward");
    expect(command(press(" ", { ctrlKey: true }))).toBe("markRange");
    expect(command(press(" "))).toBe("toggleRow");
    expect(command(press("\\", { ctrlKey: true }))).toBe("clearMarks");
    expect(command(press(":", { shiftKey: true }))).toBe("commandMode");
    const sort = bindingFor(press("A", { shiftKey: true }), false);
    expect(sort?.binding.command).toBe("sortBy");
    expect(SORT_KEYS[sort!.index]).toBe("age");
    expect(SORT_KEYS[bindingFor(press("C", { shiftKey: true }), false)!.index]).toBe("cpu");
  });

  it("keeps Ctrl+K for the palette and Shift+L unbound until the setting is on", () => {
    expect(k9s(press("k", { ctrlKey: true }), false)).toBe("palette");
    expect(k9s(press("k", { ctrlKey: true }), true)).toBe("rowKill");
    expect(k9s(press("p", { ctrlKey: true }), true)).toBe("palette");
    // On macOS ⌘K stays the palette and Ctrl+K kills.
    expect(k9s(press("k", { metaKey: true }), true, true)).toBe("palette");
    expect(k9s(press("k", { ctrlKey: true }), true, true)).toBe("rowKill");
    expect(k9s(press("k", { ctrlKey: true }), false, true)).toBeNull();
    expect(k9s(press("L", { shiftKey: true }), false)).toBeNull();
    expect(k9s(press("L", { shiftKey: true }), true)).toBe("rowPreviousLogs");
  });

  it("lists in the help what the setting turns on", () => {
    const of = (c: string) => KEYMAP.find((b) => b.command === c)!;
    expect(formatBinding(of("palette"), false, true)).toEqual(["Ctrl+P"]);
    expect(formatBinding(of("palette"), true, true)).toEqual(["⌘K", "⌘P"]);
    expect(formatBinding(of("rowKill"), false)).toEqual([]);
    expect(formatBinding(of("rowKill"), false, true)).toEqual(["Ctrl+K"]);
    expect(formatBinding(of("rowPreviousLogs"), true, true)).toEqual(["⇧L"]);
    expect(formatBinding(of("sortBy"), false)).toEqual(["Shift+C M N A S"]);
    expect(formatBinding(of("sortBy"), true)).toEqual(["⇧C M N A S"]);
    expect(shortcutHint("palette", false, true)).toBe("Ctrl+P");
  });
});
