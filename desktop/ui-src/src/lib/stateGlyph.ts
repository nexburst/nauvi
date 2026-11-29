// One glyph per state, in every table (#614): a pod's Status, a workload's
// Status (#381) and a Helm release's status read the same for the same
// state, so "running" is one icon and one colour everywhere
// (docs/ux-standard.md, section 11). The icons are in `icons/icons.ts`.
import type { Look } from "./containerStates";
import type { Tone } from "./containers";
import type { IconName } from "./icons/icons";

/** A state as a table shows it. */
export type State = "ok" | "done" | "idle" | "pending" | "warning" | "error" | "failed" | "unknown";

const ICON: Record<State, IconName> = {
  ok: "ok",
  done: "check",
  idle: "idle",
  pending: "pending",
  warning: "warning",
  error: "error",
  failed: "failed",
  unknown: "help",
};

const TONE: Record<State, Tone> = {
  ok: "ok",
  done: "ok",
  idle: "muted",
  pending: "warn",
  warning: "warn",
  error: "bad",
  failed: "bad",
  unknown: "muted",
};

export function stateIcon(state: State): IconName {
  return ICON[state];
}

export function stateTone(state: State): Tone {
  return TONE[state];
}

/**
 * The state of a cell classed `cls` (`phase-Running`, as `columns.ts` and
 * `helm.ts` class them; app.css colours them). `null`: no glyph, the text
 * stays in line with the others.
 */
export function phaseState(cls: string): State | null {
  const phase = cls.startsWith("phase-") ? cls.slice(6) : "";
  if (["Succeeded", "Complete", "Completed"].includes(phase)) return "done";
  if (["Running", "Active", "Bound", "Normal"].includes(phase)) return "ok";
  if (["Pending", "Terminating", "Released", "ContainerCreating"].includes(phase)) return "pending";
  if (phase === "Warning") return "warning";
  if (["Failed", "Lost"].includes(phase)) return "failed";
  // A replaced or removed Helm revision (helm.ts): done with, like a
  // scaled-down workload.
  if (["Superseded", "Uninstalled"].includes(phase)) return "idle";
  // A pod the node lost touch with: the help icon, like a workload whose
  // status is unknown.
  if (phase === "Unknown") return "unknown";
  if (["Error", "CrashLoopBackOff", "ImagePullBackOff", "ErrImagePull"].includes(phase)) return "error";
  return null;
}

/** A workload's Status word, by its look (rolloutStatus.ts): Scaling and
 *  Updating wait like a Pending pod, Failed failed. */
export function lookState(look: Look): State {
  return ({ ok: "ok", warn: "pending", bad: "failed", done: "idle", unknown: "unknown" } as const)[look];
}
