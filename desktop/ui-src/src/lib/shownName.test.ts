import { describe, expect, it } from "vitest";
import { displayName } from "./catalog";
import { localShellTitle, makeTab } from "./dock";
import { dockContext } from "./dockContext";
import { namespacesLabel } from "./namespaces";
import { deckKicker } from "./overview";
import hiddenList from "../../../../src/text_hidden.txt?raw";
import { INVISIBLE, shownLines, shownName } from "./shownName";

const ch = (cp: number) => String.fromCodePoint(cp);
const RLO = ch(0x202e);
const RLM = ch(0x200f);
/** The context name of the #672 QA check. */
const HOSTILE = `qa-ctx\nLocal shell: fake line${RLO}${RLM}`;

describe("shownName (#676)", () => {
  it("drops bidi, zero-width and the other hidden characters", () => {
    const hidden = [
      0xad, 0x34f, 0x61c, 0x180e, 0x200b, 0x200e, 0x200f, 0x202a, 0x202e, 0x2060, 0x2064, 0x2066, 0x2069, 0x3164,
      0xfeff, 0xfffb, 0xe0041,
    ];
    for (const cp of hidden) expect(shownName(`a${ch(cp)}b`), cp.toString(16)).toBe("ab");
  });

  it("drops exactly the characters of the list the Rust side uses too", () => {
    const want = new Set<number>();
    for (const line of hiddenList.split("\n").map((l) => l.trim())) {
      if (!line || line.startsWith("#")) continue;
      const [a, b = a] = line.split("-").map((h) => parseInt(h, 16));
      for (let c = a; c <= b; c++) want.add(c);
    }
    const one = new RegExp(INVISIBLE.source, "u");
    const got: number[] = [];
    for (let c = 0; c <= 0x10ffff; c++) {
      if (c >= 0xd800 && c <= 0xdfff) continue;
      if (one.test(ch(c))) got.push(c);
    }
    expect(got).toEqual([...want].sort((x, y) => x - y));
  });

  it("drops what the review of #677 found the explicit list missed", () => {
    for (const cp of [0x206a, 0x206f, 0x1d173, 0x13430, 0x600, 0x6dd, 0x70f, 0x890, 0x8e2, 0x110bd, 0x1bca0, 0x115f, 0xffa0]) {
      expect(shownName(`a${ch(cp)}b`), cp.toString(16)).toBe("ab");
    }
  });

  it("drops the default-ignorable characters that are not Cf (#690)", () => {
    for (const cp of [
      0x17b4, 0x17b5, 0x180b, 0x180c, 0x180d, 0x180f, 0xfe00, 0xfe0f, 0xe0100, 0xe01ef, 0x2065, 0xfff0, 0xfff8, 0xe0080,
      0xe0200, 0xe0fff,
    ]) {
      expect(shownName(`prod${ch(cp)}`), cp.toString(16)).toBe("prod");
    }
    // An emoji with VS16 keeps its character (shown in its plain form);
    // visible neighbours of the ranges stay.
    expect(shownName(`prod ${ch(0x2764)}${ch(0xfe0f)}`)).toBe(`prod ${ch(0x2764)}`);
    expect(shownName(`${ch(0x1f525)} hot`)).toBe(`${ch(0x1f525)} hot`);
    expect(shownName(`a${ch(0x1810)}${ch(0xfe10)}${ch(0x17b6)}`)).toBe(`a${ch(0x1810)}${ch(0xfe10)}${ch(0x17b6)}`);
  });

  it("puts the name on one line and keeps visible text", () => {
    expect(shownName(HOSTILE)).toBe("qa-ctx Local shell: fake line");
    expect(shownName(`a\tb\r\nc${ch(0x1b)}[31m`)).toBe("a b c [31m");
    expect(shownName("kind-x")).toBe("kind-x");
    const hebrew = `${ch(0x5e9)}${ch(0x5dc)}-ctx ${ch(0x4e2d)} ${ch(0xe9)}`;
    expect(shownName(hebrew)).toBe(hebrew);
  });

  it("keeps the lines of a tooltip", () => {
    expect(shownLines(`Shown: ${HOSTILE}\nqa`)).toBe("Shown: qa-ctx\nLocal shell: fake line\nqa");
  });
});

describe("where names are shown (#676)", () => {
  it("the Overview header does not let a name reverse 'all namespaces'", () => {
    expect(deckKicker(HOSTILE, null)).toBe("qa-ctx Local shell: fake line · all namespaces");
    expect(deckKicker("kind", `ns${RLO}`)).toBe("kind · namespace ns");
  });

  it("the context label, the tab title and its tooltip", () => {
    expect(displayName({ name: HOSTILE }, undefined)).toBe("qa-ctx Local shell: fake line");
    expect(displayName({ name: "x" }, { display_name: `set${RLO}` })).toBe("set");
    const spec = { type: "localShell" as const, seq: 1, context: HOSTILE, namespace: `default${RLO}` };
    expect(makeTab(spec).title).toBe("Terminal · qa-ctx Local shell: fake line/default");
    expect(localShellTitle("kind", "default")).toBe("Terminal · kind/default");
    expect(dockContext(spec)).toContain("context qa-ctx Local shell: fake line, namespace default.");
  });

  it("the namespace picker's label", () => {
    expect(namespacesLabel([`team${RLO}a`])).toBe("teama");
  });
});
