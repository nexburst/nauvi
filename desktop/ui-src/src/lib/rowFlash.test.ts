import { describe, expect, it } from "vitest";
import { columnsFor, type Row } from "./columns";
import type { ResourceKind } from "./bindings";
import { FLASH_EVERY_MS, RowFlash, statusSignature } from "./rowFlash";

const pods = {
  id: "pods",
  label: "Pods",
  resource: { group: "", kind: "Pod", namespaced: true },
  columns: [
    { key: "name", label: "Name", kind: "text", default_hidden: false },
    { key: "status", label: "Status", kind: "status", default_hidden: false },
    { key: "restarts", label: "Restarts", kind: "number", default_hidden: false },
  ],
} as unknown as ResourceKind;

const row = (status: string, restarts = "0", problem = ""): Row =>
  ({ key: "demo/web", name: "web", namespace: "demo", created: 1, cells: ["web", status, restarts], status: "", problem }) as Row;

describe("statusSignature (#619)", () => {
  const cols = columnsFor(pods);
  it("changes with the status cell and the problem", () => {
    expect(statusSignature(cols, row("Running"))).not.toBe(statusSignature(cols, row("CrashLoopBackOff")));
    expect(statusSignature(cols, row("Running"))).not.toBe(statusSignature(cols, row("Running", "0", "0 of 1 ready")));
  });
  it("not with other cells", () => {
    expect(statusSignature(cols, row("Running", "0"))).toBe(statusSignature(cols, row("Running", "3")));
  });
});

describe("RowFlash (#619)", () => {
  it("lets a row flash at most once in 5 s", () => {
    let now = 1_000_000;
    const f = new RowFlash(() => now);
    expect(f.due(["a", "b"])).toEqual(["a", "b"]);
    now += 1_000;
    expect(f.due(["a", "c"])).toEqual(["c"]);
    now += FLASH_EVERY_MS;
    expect(f.due(["a", "c"])).toEqual(["a", "c"]);
  });
});
