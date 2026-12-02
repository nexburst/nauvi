import { describe, expect, it, vi } from "vitest";
import { CLUSTER_COLORS } from "./catalog";
import {
  clusterMenuItems,
  colorMenuItems,
  COLOR_NAMES,
  isMenuKey,
} from "./clusterMenu";
import type { ClusterActions, ClusterFacts } from "./clusterMenu";

const noop = () => {};
const actions: ClusterActions = {
  connect: noop,
  disconnect: noop,
  openWindow: noop,
  rename: noop,
  settings: noop,
  appearance: noop,
  copyName: noop,
  hide: noop,
  unhide: noop,
  removeFromKubeconfig: noop,
};
const facts = (f: Partial<ClusterFacts> = {}): ClusterFacts => ({
  id: "prod",
  visible: false,
  state: "idle",
  hidden: false,
  hideProblem: "",
  ...f,
});
const labels = (f: Partial<ClusterFacts>) =>
  clusterMenuItems(facts(f), actions).map((i) => i.label);

describe("clusterMenuItems", () => {
  it("offers Connect or Disconnect by the node's state", () => {
    expect(labels({})[0]).toBe("Connect");
    expect(labels({ state: "connected" })[0]).toBe("Disconnect");
    expect(labels({ state: "failed" })[0]).toBe("Disconnect");
    expect(labels({ state: "consent" })[0]).toBe("Connect");
  });

  it("offers neither for the cluster shown, and refuses removing it", () => {
    const items = clusterMenuItems(
      facts({ visible: true, state: "connected", hideProblem: "Shown" }),
      actions,
    );
    expect(items.map((i) => i.label)).not.toContain("Connect");
    expect(items.map((i) => i.label)).not.toContain("Disconnect");
    expect(items.find((i) => i.id === "hide")?.reason).toBe("Shown");
    expect(items.find((i) => i.id === "remove-kubeconfig")?.reason).toMatch(
      /switch to another cluster/,
    );
  });

  it("has every item of the issue, Unhide for a hidden one", () => {
    expect(labels({})).toEqual([
      "Connect",
      "Open in new window",
      "Rename…",
      "Appearance ›",
      "Cluster settings…",
      "Copy context name",
      "Hide in nauvi…",
      "Remove from kubeconfig…",
    ]);
    expect(labels({ hidden: true })).toContain("Unhide");
    const remove = clusterMenuItems(facts(), actions).at(-1)!;
    expect(remove.danger).toBe(true);
    expect(remove.reason).toBeUndefined();
  });

  it("runs the matching action", () => {
    const rename = vi.fn();
    const items = clusterMenuItems(facts(), { ...actions, rename });
    items.find((i) => i.id === "rename")!.run();
    expect(rename).toHaveBeenCalledOnce();
  });
});

describe("the hotbar item (#683)", () => {
  it("adds or removes, and runs the action", () => {
    const hotbar = vi.fn();
    const items = (inHotbar: boolean) => clusterMenuItems(facts({ inHotbar }), { ...actions, hotbar });
    expect(items(false).find((i) => i.id === "hotbar-add")?.label).toBe("Add to hotbar");
    const remove = items(true).find((i) => i.id === "hotbar-remove");
    expect(remove?.label).toBe("Remove from hotbar");
    remove?.run();
    expect(hotbar).toHaveBeenCalledOnce();
    // Without the action (another menu), no item.
    expect(labels({}).some((l) => l.includes("hotbar"))).toBe(false);
  });
});

describe("colorMenuItems", () => {
  it("names every colour and checks the current one", () => {
    const pick = vi.fn();
    const items = colorMenuItems("#22c55e", pick);
    expect(items).toHaveLength(CLUSTER_COLORS.length);
    for (const c of CLUSTER_COLORS) expect(COLOR_NAMES[c]).toBeTruthy();
    expect(items.filter((i) => i.checked).map((i) => i.label)).toEqual([
      "Green",
    ]);
    items[0].run();
    expect(pick).toHaveBeenCalledWith("");
  });
});

describe("isMenuKey", () => {
  const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
    isMenuKey({
      key: k,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      ...mods,
    });
  it("is Shift+F10 or the context-menu key", () => {
    expect(key("F10", { shiftKey: true })).toBe(true);
    expect(key("ContextMenu")).toBe(true);
    expect(key("F10")).toBe(false);
    expect(key("F10", { shiftKey: true, ctrlKey: true })).toBe(false);
  });
});
