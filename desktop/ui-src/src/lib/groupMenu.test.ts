import { describe, expect, it } from "vitest";
import { defaultSourceName, groupMenuItems, sourceName } from "./groupMenu";
import type { GroupActions, GroupFacts } from "./groupMenu";
import { setSourceNames } from "./settings";

const noop = () => {};
const actions: GroupActions = { rename: noop, collapseAll: noop, hideAll: noop, remove: noop };
const facts = (f: Partial<GroupFacts> = {}): GroupFacts => ({
  source: "/home/u/team.conf",
  kind: "file",
  expanded: 1,
  hideable: 2,
  hasVisible: false,
  ...f,
});

describe("sourceName", () => {
  it("is the name set, else the file name, else Kubeconfig", () => {
    expect(defaultSourceName("")).toBe("Kubeconfig");
    expect(defaultSourceName("/home/u/kube/team.conf")).toBe("team.conf");
    expect(sourceName("/a/team.conf", {})).toBe("team.conf");
    expect(sourceName("/a/team.conf", { "/a/team.conf": "Team" })).toBe("Team");
    expect(sourceName("", { "": "Home" })).toBe("Home");
  });

  it("shows a name on one line, without hidden characters", () => {
    expect(sourceName("/a/x", { "/a/x": "Te‮am\nB" })).toBe("Team B");
    // A name that shows nothing falls back to the file name.
    expect(sourceName("/a/x", { "/a/x": "​" })).toBe("x");
  });
});

describe("setSourceNames", () => {
  it("sets the names given, trims them, and an empty one resets", () => {
    const a = setSourceNames({}, { "": " Home ", "/a": "A" });
    expect(a).toEqual({ "": "Home", "/a": "A" });
    expect(setSourceNames(a, { "": "  " })).toEqual({ "/a": "A" });
  });
});

describe("groupMenuItems", () => {
  const labels = (f: Partial<GroupFacts>) => groupMenuItems(facts(f), actions).map((i) => i.label);

  it("offers Remove only for added files and folders", () => {
    expect(labels({})).toEqual([
      "Rename…",
      "Collapse all",
      "Hide all contexts in this group…",
      "Remove this kubeconfig file from nauvi…",
    ]);
    expect(labels({ kind: "folder" }).at(-1)).toBe("Remove this folder from nauvi…");
    expect(labels({ source: "", kind: "kubeconfig" })).toHaveLength(3);
    expect(labels({ kind: "pasted" })).toHaveLength(3);
    expect(labels({ kind: null })).toHaveLength(3);
  });

  it("says why an item is not offered", () => {
    const items = groupMenuItems(facts({ expanded: 0, hideable: 0, hasVisible: true }), actions);
    const reason = (id: string) => items.find((i) => i.id === id)?.reason;
    expect(reason("collapse-all")).toBe("No cluster of this group is expanded");
    expect(reason("hide-all")).toMatch(/Shown in this window/);
    expect(reason("remove-source")).toMatch(/shown in this window/);
    expect(reason("rename-group")).toBeUndefined();
    const hidden = groupMenuItems(facts({ hideable: 0 }), actions);
    expect(hidden.find((i) => i.id === "hide-all")?.reason).toBe("All hidden already");
  });
});
