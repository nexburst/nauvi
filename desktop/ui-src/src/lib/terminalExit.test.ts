import { describe, expect, it } from "vitest";
import { closesTab } from "./terminalExit";

describe("closesTab", () => {
  const exited = { type: "closed", exited: true } as const;
  const dropped = { type: "closed", exited: false } as const;

  it("closes shell tabs whose shell exited on its own", () => {
    for (const kind of ["pod", "local", "debug", "nodeShell"]) expect(closesTab(kind, exited)).toBe(true);
  });

  it("keeps a tab whose session dropped, failed or was closed by the app", () => {
    for (const kind of ["pod", "local", "debug", "nodeShell"]) expect(closesTab(kind, dropped)).toBe(false);
  });

  it("keeps attach and Ask AI tabs, whose last output matters", () => {
    expect(closesTab("attach", exited)).toBe(false);
    expect(closesTab("askAi", exited)).toBe(false);
  });

  it("ignores other events", () => {
    expect(closesTab("pod", { type: "cleared" })).toBe(false);
  });
});
