// "Check for updates" (#648): the badges the Image column shows after a
// check, and the Workloads overview's line. Pure: the results come in
// from stores/tagCheck.svelte.ts.

import type { TagCheckResult, TagReport } from "./bindings";
import { imageRegistry, registryName } from "./registryTags";

/** How far the newest suggestion is from the running tag. */
export type TagStep = "patch" | "minor" | "major";
export const STEPS: readonly TagStep[] = ["patch", "minor", "major"];

/** One cell's badge: `↑7.0.6`, or `?` for a registry that failed. */
export interface TagBadge {
  text: string;
  tone: TagStep | "error";
  /** The lines of the cell's tooltip about the check. */
  title: string;
}

/**
 * The look-up key of a reference as the Image cell lists it
 * (`docker.io/library/mongo:7.0.1@sha256:…`): without the digest when it
 * has a tag, as the backend dedupes (`image_key`).
 */
export function imageKey(ref: string): string {
  const r = ref.trim();
  const at = r.indexOf("@");
  if (at < 0) return r;
  const name = r.slice(0, at);
  const slash = name.lastIndexOf("/");
  return name.slice(slash + 1).includes(":") ? name : r;
}

/** The smallest step with a newer tag, and that step's newest tag. */
export function nearest(r: TagReport): { step: TagStep; tag: string } | null {
  for (const step of STEPS) {
    const t = r[step].tags[0];
    if (t) return { step, tag: t.tag };
  }
  return null;
}

/** The steps a report has newer tags in. */
export function stepsOf(r: TagReport): TagStep[] {
  return STEPS.filter((s) => r[s].tags.length > 0);
}

/** `mongo:7.0.1` of a full reference, as the cell shows it. */
export function shortRef(ref: string): string {
  const name = imageKey(ref);
  return name.slice(name.lastIndexOf("/") + 1);
}

/** One reference's tooltip line. */
export function resultLine(ref: string, res: TagCheckResult): string {
  const name = shortRef(ref);
  if (res.error) return `${name}: could not check ${registryName(res.report.registry || hostOf(ref))}. ${res.error}`;
  const r = res.report;
  const parts = STEPS.filter((s) => r[s].tags.length > 0).map(
    (s) => `${s} ${r[s].tags
      .slice(0, 3)
      .map((t) => t.tag)
      .join(", ")}${r[s].tags.length > 3 || r[s].more > 0 ? ", …" : ""}`,
  );
  if (parts.length > 0) return `${name}: newer ${parts.join("; ")}`;
  return r.version ? `${name}: no newer version` : `${name}: the tag is not a version`;
}

function hostOf(ref: string): string {
  const first = ref.split("/")[0];
  return ref.includes("/") && (first.includes(".") || first.includes(":")) ? first : "docker.io";
}

/**
 * The badge of a row whose Image cell lists `refs` (one per container):
 * the first container with a newer tag gives it (named when it is not the
 * one the cell shows); a failed look-up is a quiet `?`. `null`: nothing
 * was checked, or nothing is newer.
 */
export function rowBadge(refs: readonly string[], results: ReadonlyMap<string, TagCheckResult>): TagBadge | null {
  const checked = refs.map((ref) => ({ ref, res: results.get(imageKey(ref)) })).filter((x) => x.res);
  if (checked.length === 0) return null;
  const title = checked.map((x) => resultLine(x.ref, x.res!)).join("\n");
  for (const [i, x] of checked.entries()) {
    if (x.res!.error) continue;
    const n = nearest(x.res!.report);
    if (!n) continue;
    const first = i === 0 && x.ref === refs[0];
    return { text: first ? `↑${n.tag}` : `↑${shortRef(x.ref).split(":")[0]}:${n.tag}`, tone: n.step, title };
  }
  if (checked.some((x) => x.res!.error)) return { text: "?", tone: "error", title };
  return null;
}

/** One workload's answer, for the overview. */
export interface WorkloadTags {
  steps: TagStep[];
  failed: boolean;
}

/**
 * The Workloads overview's line after a check: `4 workloads have newer
 * patch tags · 2 newer minor · 1 newer major`. `""` with nothing newer
 * and nothing failed.
 */
export function overviewLine(workloads: ReadonlyMap<string, WorkloadTags>): string {
  const count = (s: TagStep) => [...workloads.values()].filter((w) => w.steps.includes(s)).length;
  const counts = STEPS.map((s) => ({ s, n: count(s) })).filter((c) => c.n > 0);
  const failed = [...workloads.values()].filter((w) => w.failed).length;
  const parts: string[] = [];
  for (const [i, c] of counts.entries()) {
    const noun = i === 0 ? `${c.n} workload${c.n === 1 ? "" : "s"} ${c.n === 1 ? "has" : "have"} newer ${c.s} tags` : `${c.n} newer ${c.s}`;
    parts.push(noun);
  }
  if (parts.length === 0 && workloads.size > 0 && failed < workloads.size)
    parts.push(`No newer tags for the ${workloads.size} workload${workloads.size === 1 ? "" : "s"} checked`);
  if (failed > 0) parts.push(`${failed} could not be checked`);
  return parts.join(" · ");
}

/** The note next to the button after a check. */
export function checkNote(asked: number, failed: number, skipped: number): string {
  const images = `${asked} image${asked === 1 ? "" : "s"}`;
  const out = [`Checked ${images}`];
  if (failed > 0) out.push(`${failed} could not be checked`);
  if (skipped > 0) out.push(`${skipped} more not asked (at most ${asked} per check)`);
  return out.join(", ");
}

/** A running check's progress (#686): images answered of those asked, and
 *  the registries of the images not answered yet. */
export interface CheckProgress {
  done: number;
  total: number;
  waiting: string[];
}

/** The registries `images` (not answered yet) wait on, as the user knows
 *  them, sorted. */
export function waitingOn(images: Iterable<string>): string[] {
  return [...new Set([...images].map((i) => registryName(imageRegistry(i))))].sort();
}

/** The button's label during a check: `Checking 12/31…`. */
export function progressLabel(p: CheckProgress | null): string {
  return p && p.total > 0 ? `Checking ${p.done}/${p.total}…` : "Checking…";
}

/** The button's tooltip during a check: how far along, and what it waits
 *  on. */
export function progressTitle(p: CheckProgress | null): string {
  if (!p || p.total === 0) return "Checking the images shown";
  const head = `Checked ${p.done} of ${p.total} images`;
  return p.waiting.length > 0 && p.done < p.total ? `${head}, waiting for ${p.waiting.join(", ")}` : head;
}
