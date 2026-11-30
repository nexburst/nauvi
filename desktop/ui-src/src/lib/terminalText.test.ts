import { describe, expect, it } from "vitest";
import { terminalText } from "./terminalText";

describe("terminalText", () => {
  it("keeps plain text and its line breaks", () => {
    expect(terminalText('pods "web" is forbidden\nby policy')).toBe('pods "web" is forbidden\r\nby policy');
    expect(terminalText("a\r\nb\rc\u0085d\u2028e\u2029f")).toBe("a\r\nb\r\nc\r\nd\r\ne\r\nf");
    expect(terminalText("café 日本")).toBe("café 日本");
  });

  it("turns tabs, vertical tabs and form feeds into spaces", () => {
    expect(terminalText("a\tb\vc\fd")).toBe("a b c d");
  });

  it("drops every escape sequence introducer of a hostile message", () => {
    const hostile =
      "denied\x1b]0;pwned\x07\x1b]8;;https://evil/\x1b\\link\x1b]52;c;cm0gLXJm\x07" +
      "\x1b[2J\x1b[1;1H\x1bP1$qm\x1b\\\u009b31m\u009d0;x\u009c\u0090q\u009c\u009fapc\u009e\u0098end";
    const out = terminalText(hostile);
    expect(out).toBe("denied]0;pwned]8;;https://evil/\\link]52;c;cm0gLXJm[2J[1;1HP1$qm\\31m0;xqapcend");
    expect(/\p{Cc}/u.test(out)).toBe(false);
  });

  it("drops bidi, zero-width and other invisible characters", () => {
    const hidden =
      "\u202Eevil\u202C\u2066\u200B\u200D\uFEFF\u2060\u00AD\u034F\u180E\u2061\u2064\u3164\uFFF9\uFFFB" +
      "\u{E0000}\u{E0041}\u{E007F}\u061C";
    expect(terminalText(`a${hidden}b`)).toBe("aevilb");
  });
});
