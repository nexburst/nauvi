// "Check for updates" (#648): the results of the lists' checks, which the
// Image column's badges and the Workloads overview's line read, and the
// consent the first look-up asks for. Kept for the app's run; the backend
// caches each registry's answer for ten minutes, and Refresh asks again.

import { commands, events } from "../bindings";
import type { ResourceKind, TagCheckPlan, TagCheckResult } from "../bindings";
import type { ResourceRow as Row } from "../bindings";
import { podWorkload } from "../imageFindings";
import { checkNote, imageKey, stepsOf, waitingOn, type CheckProgress, type WorkloadTags } from "../tagBadges";
import { thisWindow } from "../window";
import { kindSettings, updateKind, updateSettings } from "./settings.svelte";

/** The kinds whose lists have "Check for updates". */
export const CHECK_KINDS = ["Pod", "Deployment", "StatefulSet", "DaemonSet"];

export function canCheck(kind: ResourceKind): boolean {
  const r = kind.resource;
  return (r.group === "" && r.kind === "Pod") || (r.group === "apps" && CHECK_KINDS.includes(r.kind));
}

class TagChecks {
  /** By image key (`registry/repository:tag`). */
  results = $state.raw(new Map<string, TagCheckResult>());
  /** By context, then workload (`Kind/namespace/name`): what its images had. */
  workloads = $state.raw(new Map<string, Map<string, WorkloadTags>>());
  /** The kind id being checked, `""` when none. */
  busy = $state("");
  /** How far the running check is (#686), `null` before it asks (the
   *  plan, the consent) and when none runs. */
  progress = $state.raw<CheckProgress | null>(null);
  /** The last check's note, by kind id. */
  notes = $state.raw(new Map<string, { text: string; at: number }>());
  /** The consent asked before a check: the hosts it would contact. */
  consent = $state.raw<{ kindId: string; hosts: string[]; run: (allow: "once" | "always" | null) => void } | null>(null);
}

export const tagChecks = new TagChecks();

/** The backend's cache of a registry's answer (`TagCache`): an automatic
 *  check (#685) does not ask again for an image answered this recently. */
export const CACHE_MS = 10 * 60 * 1000;

/** When each image (by key) was last answered in this window, epoch ms. */
const answeredAt = new Map<string, number>();

function answered(r: TagCheckResult) {
  answeredAt.set(imageKey(r.image), Date.now());
}

/** The images of `keys` not answered in the last ten minutes. */
export function notCached(keys: readonly string[], now = Date.now()): string[] {
  return keys.filter((k) => now - (answeredAt.get(k) ?? -Infinity) >= CACHE_MS);
}

/** Ids of this window's checks: the progress of an earlier one is not
 *  counted in the next. */
let checkSeq = 0;

/** "Allow" or "Always allow" in a consent prompt. */
export async function allowHosts(hosts: string[], always: boolean) {
  await commands.cmdRegistryTagsAllow(hosts);
  if (always) await updateSettings({ registry_tags: true });
}

/** The references of a row's Image cell (one per container). */
export function rowRefs(kind: ResourceKind, row: Row): string[] {
  const at = kind.columns.findIndex((c) => c.kind === "image");
  // The cell's first line is what it shows, each line after it one
  // container's full reference (imageCell in columns.ts).
  return at < 0 ? [] : (row.cells[at] ?? "").split("\n").slice(1).filter(Boolean);
}

/** The workload a row counts for in the overview. */
function workloadOf(kind: ResourceKind, row: Row): string {
  if (kind.resource.kind !== "Pod") return `${kind.resource.kind}/${row.namespace}/${row.name}`;
  const ownerAt = kind.columns.findIndex((c) => c.kind === "owner");
  const w = podWorkload(row.name, ownerAt >= 0 ? (row.cells[ownerAt] ?? "") : "");
  return `${w.kind}/${row.namespace}/${w.name}`;
}

/** The Image column turned on, so the badges are seen. */
export function showImageColumn(kind: ResourceKind) {
  const ks = kindSettings(kind.id);
  const shown = ks.shown ?? [];
  if (!shown.includes("image") && kind.columns.some((c) => c.key === "image" && c.default_hidden))
    updateKind(kind.id, { shown: [...shown, "image"] });
}

/** An automatic check's limits (#685): what this arming of the list
 *  already tried, and how many more images it may send. */
export interface AutoCheck {
  tried: ReadonlySet<string>;
  budget: number;
}

/** What an automatic check did: the images it offered the backend, and
 *  whether the arming must stop (skipped images, a host not allowed, a
 *  refusal or an error: running again would answer nothing new). */
export interface AutoOutcome {
  tried: string[];
  sent: number;
  stop: boolean;
}

/**
 * Check the images of `rows`: plan (distinct, capped), ask for consent
 * naming every host when one is not allowed yet, then ask the registries.
 *
 * `auto` is the check a list runs on its own when it opens (#685): it asks
 * only the images not answered in the last ten minutes nor tried in this
 * arming, at most `auto.budget` of them, never prompts (a host not allowed
 * ends it without a word) and leaves the columns alone. The backend
 * refuses it (an empty plan) unless automatic checks are on in the
 * current settings.
 */
export async function checkRows(
  kind: ResourceKind,
  rows: readonly Row[],
  context: string,
  refresh = false,
  auto: AutoCheck | null = null,
): Promise<AutoOutcome> {
  const outcome: AutoOutcome = { tried: [], sent: 0, stop: false };
  if (tagChecks.busy) return outcome;
  const byRow = rows.map((row) => ({ row, keys: rowRefs(kind, row).map(imageKey) }));
  const images = [...new Set(byRow.flatMap((r) => r.keys))];
  if (images.length === 0) {
    if (!auto) setNote(kind.id, "No images to check in this view.");
    return outcome;
  }
  const ask = auto ? notCached(images).filter((k) => !auto.tried.has(k)) : images;
  const cached = auto ? images.filter((k) => !ask.includes(k) && tagChecks.results.has(k)) : [];
  outcome.tried = ask;
  tagChecks.busy = kind.id;
  try {
    let plan: TagCheckPlan = { images: [], skipped: 0, hosts: [], needs_consent: [] };
    if (ask.length > 0) plan = await commands.cmdRegistryTagsPlan(ask, !!auto);
    if (auto) {
      // One arming, one check's worth of images.
      const over = Math.max(0, plan.images.length - auto.budget);
      if (over > 0) plan = { ...plan, images: plan.images.slice(0, auto.budget), skipped: plan.skipped + over };
      // Fewer planned than offered: skipped, or refused (turned off).
      outcome.stop = plan.images.length + over < ask.length || plan.skipped > 0;
      // A host not allowed, or refused by the backend: nothing is asked
      // and the list says nothing.
      if (plan.needs_consent.length > 0 || (ask.length > 0 && plan.images.length === 0)) {
        outcome.stop = true;
        return outcome;
      }
      outcome.sent = plan.images.length;
    }
    if (plan.needs_consent.length > 0) {
      const answer = await new Promise<"once" | "always" | null>((resolve) => {
        tagChecks.consent = { kindId: kind.id, hosts: plan.hosts, run: resolve };
      });
      tagChecks.consent = null;
      if (!answer) return outcome;
      await allowHosts(plan.needs_consent, answer === "always");
    }
    if (!auto) showImageColumn(kind);
    const asked = plan.images.length > 0 ? await askRegistries(plan.images, refresh, !!auto) : [];
    if (auto && asked.length < plan.images.length) outcome.stop = true;
    for (const r of asked) answered(r);
    const results = new Map(tagChecks.results);
    for (const r of asked) results.set(imageKey(r.image), r);
    const out = [...asked, ...cached.map((k) => results.get(k)!)];
    tagChecks.results = results;
    // The overview's workloads, from what this check saw.
    // A workload checked again is replaced; its pods add up.
    const fresh = new Map<string, WorkloadTags>();
    for (const { row, keys } of byRow) {
      const got = keys.map((k) => results.get(k)).filter((r): r is TagCheckResult => !!r);
      if (got.length === 0) continue;
      const key = workloadOf(kind, row);
      const prev = fresh.get(key);
      const steps = new Set([...got.flatMap((r) => (r.error ? [] : stepsOf(r.report))), ...(prev?.steps ?? [])]);
      fresh.set(key, { steps: [...steps], failed: (prev?.failed ?? false) || got.some((r) => !!r.error) });
    }
    const ws = new Map([...(tagChecks.workloads.get(context) ?? []), ...fresh]);
    const all = new Map(tagChecks.workloads);
    all.set(context, ws);
    tagChecks.workloads = all;
    setNote(kind.id, checkNote(out.length, out.filter((r) => r.error).length, plan.skipped));
  } catch (e) {
    outcome.stop = true;
    setNote(kind.id, `Could not check: ${e}`);
  } finally {
    tagChecks.busy = "";
    tagChecks.progress = null;
  }
  return outcome;
}

/**
 * `cmdRegistryTagsCheck`, with `tagChecks.progress` and the badges updated
 * as each image is answered (its `registry-tags-progress` events).
 */
async function askRegistries(images: string[], refresh: boolean, auto: boolean): Promise<TagCheckResult[]> {
  const checkId = `${Date.now()}-${++checkSeq}`;
  const pending = new Set(images);
  tagChecks.progress = { done: 0, total: images.length, waiting: waitingOn(pending) };
  const unlisten = await events.registryTagsProgress(thisWindow()).listen(({ payload: p }) => {
    if (p.checkId !== checkId) return;
    pending.delete(p.result.image);
    tagChecks.progress = { done: p.done, total: p.total, waiting: waitingOn(pending) };
    // The row's badge as soon as its image is answered.
    const results = new Map(tagChecks.results);
    results.set(imageKey(p.result.image), p.result);
    tagChecks.results = results;
    answered(p.result);
  });
  try {
    return await commands.cmdRegistryTagsCheck(images, refresh, checkId, auto);
  } finally {
    unlisten();
  }
}

function setNote(kindId: string, text: string) {
  const notes = new Map(tagChecks.notes);
  notes.set(kindId, { text, at: Date.now() });
  tagChecks.notes = notes;
}
