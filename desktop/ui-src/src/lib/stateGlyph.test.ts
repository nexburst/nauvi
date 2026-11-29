import { describe, expect, it } from "vitest";
import { lookState, phaseState, stateIcon, stateTone, type State } from "./stateGlyph";
import { rolloutLook } from "./rolloutStatus";
import { statusClass } from "./helm";

const icon = (s: State | null) => (s ? stateIcon(s) : null);

describe("state glyphs (#614)", () => {
  it("draws each pod status with the icon of its state", () => {
    expect(icon(phaseState("phase-Running"))).toBe("ok");
    expect(icon(phaseState("phase-Completed"))).toBe("check");
    expect(phaseState("phase-Pending")).toBe("pending");
    expect(phaseState("phase-CrashLoopBackOff")).toBe("error");
    expect(phaseState("phase-Failed")).toBe("failed");
    expect(phaseState("phase-Init:0/1")).toBeNull();
    expect(phaseState("phase-Superseded")).toBe("idle");
    expect(phaseState("phase-Uninstalled")).toBe("idle");
    expect(icon(phaseState("phase-Unknown"))).toBe(icon(lookState("unknown")));
    expect(phaseState("")).toBeNull();
  });

  it("gives a pod, a workload and a Helm release the same glyph for the same state", () => {
    const running = icon(phaseState("phase-Running"));
    expect(icon(lookState(rolloutLook("Running")))).toBe(running);
    expect(icon(phaseState(statusClass("deployed")))).toBe(running);
    const waiting = icon(phaseState("phase-Pending"));
    expect(icon(lookState(rolloutLook("Scaling")))).toBe(waiting);
    expect(icon(phaseState(statusClass("pending-upgrade")))).toBe(waiting);
    const failed = icon(phaseState("phase-Failed"));
    expect(icon(lookState(rolloutLook("Failed")))).toBe(failed);
    expect(icon(phaseState(statusClass("failed")))).toBe(failed);
  });

  it("tones a state as its colour reads", () => {
    expect(stateTone("pending")).toBe("warn");
    expect(stateTone("error")).toBe("bad");
    expect(stateTone(lookState("done"))).toBe("muted");
  });
});
