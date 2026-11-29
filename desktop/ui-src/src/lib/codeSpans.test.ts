import { describe, expect, it } from "vitest";
import { codeSpans, withoutBackticks } from "./codeSpans";

describe("codeSpans", () => {
  it("draws the marked names as code", () => {
    expect(codeSpans("Login to `prod` failed: run `aws sso login`.")).toEqual([
      { text: "Login to ", code: false },
      { text: "prod", code: true },
      { text: " failed: run ", code: false },
      { text: "aws sso login", code: true },
      { text: ".", code: false },
    ]);
  });

  it("plain text stays one span; an unclosed backtick is dropped", () => {
    expect(codeSpans("no marks")).toEqual([{ text: "no marks", code: false }]);
    expect(codeSpans("a `b")).toEqual([{ text: "a b", code: false }]);
    expect(codeSpans("")).toEqual([]);
  });

  it("withoutBackticks", () => {
    expect(withoutBackticks("for `kind-dev` (x)")).toBe("for kind-dev (x)");
  });
});
