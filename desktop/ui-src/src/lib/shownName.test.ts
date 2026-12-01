import { describe, expect, it } from "vitest";
import { displayName } from "./catalog";
import { localShellTitle, makeTab } from "./dock";
import { dockContext } from "./dockContext";
import { namespacesLabel } from "./namespaces";
import { deckKicker } from "./overview";
import { shownLines, shownName } from "./shownName";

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
