import { describe, expect, it } from "vitest";
import type { ColumnKind, ResourceKind, ResourceRow } from "./bindings";
import { columnsFor } from "./columns";
import { rowStripe } from "./rowStripe";

function kindWith(cols: [string, ColumnKind][], kind: string): ResourceKind {
  return {
    resource: { group: "", version: "v1", kind, plural: kind.toLowerCase() + "s", namespaced: true },
    id: `/v1/${kind}`,
    label: kind,
    category: "workloads",
    crd: false,
    verbs: [],
    short_names: [],
    columns: cols.map(([key, k]) => ({ key, label: key, kind: k, default_hidden: false })),
    actions: [],
  };
}

const row = (cells: string[], problem: string): ResourceRow => ({
  key: "demo/x",
  name: "x",
  namespace: "demo",
  created: 0,
  cells,
  problem,
  status: "",
});

describe("rowStripe (#614)", () => {
  const pods = columnsFor(kindWith([["name", "text"], ["status", "status"]], "Pod"));
  const deployments = columnsFor(kindWith([["name", "text"], ["status", "rollout"]], "Deployment"));

  it("marks only rows with a problem", () => {
    expect(rowStripe(pods, row(["web", "Running"], ""))).toBeNull();
    expect(rowStripe(deployments, row(["web", "Running"], ""))).toBeNull();
  });

  it("is amber for a waiting state and red for a broken one", () => {
    expect(rowStripe(deployments, row(["api", "Scaling"], "1 of 3 ready"))).toBe("warn");
    expect(rowStripe(deployments, row(["api", "Failed"], "deadline exceeded"))).toBe("bad");
    expect(rowStripe(pods, row(["db", "Pending"], "Pending"))).toBe("warn");
    expect(rowStripe(pods, row(["crashed", "CrashLoopBackOff"], "CrashLoopBackOff"))).toBe("bad");
    // Running but not ready yet.
    expect(rowStripe(pods, row(["web", "Running"], "0 of 1 ready"))).toBe("warn");
  });

  it("is red when the status says nothing about it", () => {
    const plain = columnsFor(kindWith([["name", "text"]], "ConfigMap"));
    expect(rowStripe(plain, row(["x"], "something"))).toBe("bad");
    expect(rowStripe(pods, row(["x", "Init:0/1"], "stuck"))).toBe("bad");
  });
});
