import { describe, expect, it } from "vitest";
import type { TagCheckResult, TagReport } from "./bindings";
import { checkNote, imageKey, overviewLine, progressLabel, progressTitle, rowBadge, waitingOn, type WorkloadTags } from "./tagBadges";

const none = { tags: [], more: 0 };
const tags = (...t: string[]) => ({ tags: t.map((tag) => ({ tag, updated: "" })), more: 0 });

function report(over: Partial<TagReport> = {}): TagReport {
  return {
    image: "",
    registry: "docker.io",
    repository: "library/mongo",
    tag: "7.0.1",
    version: "7.0.1",
    variant: "",
    patch: none,
    minor: none,
    major: none,
    other: none,
    tag_count: 10,
    truncated: false,
    state: "unknown",
    registry_digest: "",
    running_digest: "",
    fetched_at: 0,
    ...over,
  };
}
const ok = (image: string, r: Partial<TagReport>): TagCheckResult => ({ image, error: "", report: report(r) });
const fail = (image: string, error: string): TagCheckResult => ({ image, error, report: report({ registry: "" }) });

describe("imageKey", () => {
  it("drops the digest of a tagged reference only", () => {
    const d = `sha256:${"a".repeat(64)}`;
    expect(imageKey(`docker.io/library/mongo:7.0.1@${d}`)).toBe("docker.io/library/mongo:7.0.1");
    expect(imageKey(`reg:5000/app@${d}`)).toBe(`reg:5000/app@${d}`);
    expect(imageKey("reg:5000/app:1")).toBe("reg:5000/app:1");
  });
});

describe("rowBadge", () => {
  const mongo = "docker.io/library/mongo:7.0.1";
  const exporter = "ghcr.io/org/exporter:2.0.0";

  it("shows the nearest step's newest tag, the others in the tooltip", () => {
    const results = new Map([[mongo, ok(mongo, { patch: tags("7.0.6", "7.0.5"), major: tags("8.0.3") })]]);
    const b = rowBadge([mongo], results)!;
    expect(b).toMatchObject({ text: "↑7.0.6", tone: "patch" });
    expect(b.title).toBe("mongo:7.0.1: newer patch 7.0.6, 7.0.5; major 8.0.3");
  });

  it("names another container's image when it is that one that is behind", () => {
    const results = new Map([
      [mongo, ok(mongo, {})],
      [exporter, ok(exporter, { minor: tags("2.1.0") })],
    ]);
    expect(rowBadge([mongo, exporter], results)).toMatchObject({ text: "↑exporter:2.1.0", tone: "minor" });
  });

  it("is a quiet ? when the registry failed, and nothing when nothing is newer", () => {
    const failed = new Map([[mongo, fail(mongo, "Docker Hub did not answer within 60 s.")]]);
    const b = rowBadge([`${mongo}@sha256:${"b".repeat(64)}`], failed)!;
    expect(b.text).toBe("?");
    expect(b.title).toContain("Docker Hub did not answer");
    expect(rowBadge([mongo], new Map([[mongo, ok(mongo, {})]]))).toBeNull();
    expect(rowBadge([mongo], new Map())).toBeNull();
  });
});

describe("overviewLine", () => {
  it("counts workloads per step", () => {
    const w = new Map<string, WorkloadTags>([
      ["a", { steps: ["patch"], failed: false }],
      ["b", { steps: ["patch", "major"], failed: false }],
      ["c", { steps: [], failed: true }],
      ["d", { steps: [], failed: false }],
    ]);
    expect(overviewLine(w)).toBe("2 workloads have newer patch tags · 1 newer major · 1 could not be checked");
    expect(overviewLine(new Map([["a", { steps: ["minor"], failed: false }]]))).toBe("1 workload has newer minor tags");
    expect(overviewLine(new Map([["a", { steps: [], failed: false }]]))).toBe("No newer tags for the 1 workload checked");
    expect(overviewLine(new Map())).toBe("");
  });
});

describe("checkNote", () => {
  it("says what was asked and left out", () => {
    expect(checkNote(6, 1, 0)).toBe("Checked 6 images, 1 could not be checked");
    expect(checkNote(50, 0, 3)).toBe("Checked 50 images, 3 more not asked (at most 50 per check)");
  });
});

describe("check progress", () => {
  it("names the registries still to answer, once each", () => {
    expect(waitingOn(["mongo:7", "ghcr.io/a/b:1", "docker.io/library/nginx:1", "ghcr.io/c:2"])).toEqual(["Docker Hub", "ghcr.io"]);
    expect(waitingOn([])).toEqual([]);
  });
  it("labels the button with done/total", () => {
    expect(progressLabel(null)).toBe("Checking…");
    expect(progressLabel({ done: 0, total: 0, waiting: [] })).toBe("Checking…");
    expect(progressLabel({ done: 12, total: 31, waiting: [] })).toBe("Checking 12/31…");
  });
  it("says what it waits for until every image is answered", () => {
    expect(progressTitle({ done: 2, total: 5, waiting: ["Docker Hub", "ghcr.io"] })).toBe(
      "Checked 2 of 5 images, waiting for Docker Hub, ghcr.io",
    );
    expect(progressTitle({ done: 5, total: 5, waiting: [] })).toBe("Checked 5 of 5 images");
  });
});
