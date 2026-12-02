import { describe, expect, it } from "vitest";
import {
  cleanLabel,
  defaultLabel,
  HOTBAR_MAX,
  inHotbar,
  itemLabel,
  itemLabels,
  moveBefore,
  moveBy,
  shownItems,
  toggleItem,
  withLabel,
} from "./hotbar";

const it_ = (context: string, label = "") => ({ context, label });
const ids = (items: { context: string }[]) => items.map((i) => i.context);

describe("labels", () => {
  it("are made from the initials, or the start of a one-word name", () => {
    expect(defaultLabel("kind-nauvi-test")).toBe("KNT");
    expect(defaultLabel("prod eu west 1")).toBe("PEW");
    expect(defaultLabel("minikube")).toBe("MI");
    expect(defaultLabel("dev-2")).toBe("D2");
    expect(defaultLabel("ünïcode-ok")).toBe("ÜO");
    expect(defaultLabel("--")).toBe("?");
  });

  it("drop what does not show and are cut to four characters", () => {
    expect(cleanLabel("  production ")).toBe("prod");
    expect(cleanLabel("a‮b\nc")).toBe("ab c");
    expect(cleanLabel("")).toBe("");
  });

  it("a set label wins over the made one", () => {
    expect(itemLabel(it_("a", "PRD"), "kind-x")).toBe("PRD");
    expect(itemLabel(it_("a", " "), "kind-x")).toBe("KX");
  });
});

describe("itemLabels", () => {
  it("numbers a made label another item already shows", () => {
    const names: Record<string, string> = { a: "kind-nauvi-test", b: "kind-nauvi-test-qa", c: "kind-nauvi-tool", d: "x" };
    const items = [it_("a"), it_("b"), it_("c"), it_("d", "KNT2"), it_("e", "ABCD")];
    const got = itemLabels(items, (id) => names[id] ?? "abcd-bcd-cde-def");
    expect(["a", "b", "c", "d", "e"].map((id) => got.get(id))).toEqual(["KNT", "KNT3", "KNT4", "KNT2", "ABCD"]);
    // At most four characters.
    const long = [it_("x", "ABCD"), it_("y")];
    expect(itemLabels(long, () => "abcd-bcd-cde-def").get("y")).toBe("ABC");
    expect(itemLabels([it_("p"), it_("q")], () => "solo").get("q")).toBe("SO2");
  });
});

describe("the list", () => {
  it("adds at the end and takes off again", () => {
    let items = toggleItem([], "a");
    items = toggleItem(items, "b");
    expect(ids(items)).toEqual(["a", "b"]);
    expect(inHotbar(items, "a")).toBe(true);
    expect(ids(toggleItem(items, "a"))).toEqual(["b"]);
    const full = Array.from({ length: HOTBAR_MAX }, (_, i) => it_(`c${i}`));
    expect(toggleItem(full, "x")).toHaveLength(HOTBAR_MAX);
  });

  it("shows only contexts that exist and are not hidden", () => {
    const items = [it_("a"), it_("gone"), it_("h"), it_("b")];
    expect(ids(shownItems(items, ["a", "b", "h"], ["h"]))).toEqual(["a", "b"]);
  });

  it("sets a label", () => {
    expect(withLabel([it_("a"), it_("b")], "b", "Bravo")).toEqual([it_("a"), it_("b", "Brav")]);
  });

  it("moves an item before another, or to the end", () => {
    const items = [it_("a"), it_("b"), it_("c")];
    expect(ids(moveBefore(items, "c", "a"))).toEqual(["c", "a", "b"]);
    expect(ids(moveBefore(items, "a", null))).toEqual(["b", "c", "a"]);
    expect(ids(moveBefore(items, "a", "a"))).toEqual(["a", "b", "c"]);
    expect(ids(moveBefore(items, "x", "a"))).toEqual(["a", "b", "c"]);
  });

  it("moves one place among the shown items, past hidden ones", () => {
    const items = [it_("a"), it_("gone"), it_("b"), it_("c")];
    const shown = shownItems(items, ["a", "b", "c"], []);
    expect(ids(moveBy(items, shown, "b", -1))).toEqual(["b", "a", "gone", "c"]);
    expect(ids(moveBy(items, shown, "a", 1))).toEqual(["gone", "b", "a", "c"]);
    expect(ids(moveBy(items, shown, "c", 1))).toEqual(["a", "gone", "b", "c"]);
    expect(ids(moveBy(items, shown, "b", 1))).toEqual(["a", "gone", "c", "b"]);
    expect(ids(moveBy(items, shown, "a", -1))).toEqual(["a", "gone", "b", "c"]);
  });
});
