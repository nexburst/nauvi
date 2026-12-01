import type { ColumnDef, NodeDisk, NodeUsage, PodUsage, ResourceKind, ResourceRow, Spark, TimeZone } from "./bindings";
import { diskPercent, diskText } from "./metricsAddons";
import { cpuCores, createdAt, formatAge, formatCpu, formatMemory } from "./format";
import { columnOn } from "./settings";
import { containersSummary, parseContainers, worstRank } from "./containerStates";
import { rolloutRank, rolloutTitle } from "./rolloutStatus";
import { CELL_PAD, type Fit, type Measure } from "./columnFit";
import { isCustomKey } from "./customColumns";
import { vulnsColumn } from "./vulnsColumn";
import { rowBadge, type TagBadge } from "./tagBadges";
import { tagChecks } from "./stores/tagCheck.svelte";

export type Row = ResourceRow;

/** Polled metrics, keyed like the rows they merge into. */
export interface Metrics {
  pods: Map<string, PodUsage>;
  nodes: Map<string, NodeUsage>;
  /** Usage history for the sparklines (#47), keyed like `pods` or `nodes`. */
  sparks: Map<string, Spark>;
  /** Epoch ms the history of what is shown starts at (0 = none yet). */
  since: number;
  /** Root filesystem use by node name, from Prometheus (#225); empty or
   *  missing without node-exporter, and then the Disk column is hidden. */
  disks?: Map<string, NodeDisk>;
  /** Hidden for the cluster (#327): the metric columns are not shown. */
  hidden?: boolean;
}

/** Things a cell may depend on besides the row itself. */
export interface Ctx {
  metrics: Metrics;
  /** Wall clock (ms), ticked by the live store so ages stay fresh. */
  now: number;
}

export interface Column {
  key: string;
  label: string;
  /** How its width is fitted to its values (#482). */
  fit: Fit;
  text(row: Row, ctx: Ctx): string;
  /** Value to sort by; numbers sort numerically. */
  sort(row: Row, ctx: Ctx): string | number;
  /** Optional CSS class for the cell. */
  cls?(row: Row): string;
  /** Values of the cell's sparkline, oldest first (metric columns only). */
  spark?(row: Row, ctx: Ctx): readonly number[];
  /** The cell's tooltip, when it is not the cell's text (the Age column's
   *  creation time, #380; CPU in cores, #484). */
  title?(row: Row, zone: TimeZone, ctx: Ctx): string;
  /** Whether the column has anything to show; shown when missing. */
  shown?(metrics: Metrics): boolean;
  /** Whether the column exists at all right now, in the table and in the
   *  column chooser (Vulns only while image security is on, #535). */
  available?(): boolean;
  /** Off until the user turns it on in the column chooser (#378). */
  defaultHidden: boolean;
  /** The cell links to the object it names (Controlled By, #378). */
  link?: "owner";
  /** The cell is drawn as one state square per container (#379). */
  draw?: "containers" | "rollout" | "image";
  /** The Image cell's newer-tag badge after a check (#648). */
  badge?(row: Row): TagBadge | null;
  /** How the column is fitted while a row it shows has a `badge`
   *  (`fit` otherwise): the Image column (#648). Only a table whose rows
   *  have badges uses it (#656). */
  badgeFit?: Fit;
  /** "end": a number, right-aligned with its header (#614). */
  align?: "end";
}

/** The columns to draw: not hidden by the user (an off-by-default one only
 *  once turned on, in `shown`), and with data where they need it. */
export function shownColumns(
  cols: Column[],
  hidden: readonly string[],
  metrics: Metrics,
  shown: readonly string[] = [],
): Column[] {
  const picks = { hidden: [...hidden], shown: [...shown] };
  return cols.filter((c) => columnOn(picks, c) && (c.shown?.(metrics) ?? true) && (c.available?.() ?? true));
}

export const EMPTY_METRICS: Metrics = { pods: new Map(), nodes: new Map(), sparks: new Map(), since: 0 };
/** What the tables get while metrics are hidden for the cluster (#327). */
export const HIDDEN_METRICS: Metrics = { ...EMPTY_METRICS, hidden: true };
/** A metric column is shown unless metrics are hidden. */
const notHidden = (m: Metrics) => !m.hidden;
const NO_SPARK: readonly number[] = [];

export function isPod(kind: ResourceKind): boolean {
  return kind.resource.group === "" && kind.resource.kind === "Pod";
}
export function isNode(kind: ResourceKind): boolean {
  return kind.resource.group === "" && kind.resource.kind === "Node";
}

// Widths, px with the cell's padding: see `Fit` in columnFit.ts.

/** Counts and ratios ("12", "1/1"): never cut, right-aligned (#614). */
function numberLike(def: ColumnDef): boolean {
  return def.kind === "number" || def.key === "ready" || def.key === "restarts";
}

function fitFor(def: ColumnDef): Fit {
  const fit = baseFit(def);
  // A column the user turned on (an off-by-default one, a custom one) stays:
  // the table scrolls sideways for it rather than hide what was just asked for.
  const hide = def.default_hidden || isCustomKey(def.key) ? undefined : hideRank(def);
  return hide ? { ...fit, hide } : fit;
}

/**
 * Which of the default columns go when the table has no room left even
 * with the long ones cut (#614), the lowest first: other text, then images,
 * owners and containers, then the nodes, then the metrics (the detail panel
 * has the pod's usage), Namespace last. Name, Status, the numbers and Age
 * stay.
 */
function hideRank(def: ColumnDef): number | undefined {
  switch (def.kind) {
    case "podMemory":
    case "nodeMemory":
    case "nodeDisk":
      return 5;
    case "podCpu":
    case "nodeCpu":
      return 6;
    case "image":
    case "owner":
    case "containers":
    case "vulns":
      return 2;
    case "text":
      if (def.key === "node") return 4;
      if (def.key === "nominated") return 3;
      if (def.key === "namespace") return 7;
      if (["name", "message"].includes(def.key) || numberLike(def)) return undefined;
      return 1;
  }
  return undefined;
}

function baseFit(def: ColumnDef): Fit {
  switch (def.kind) {
    case "age":
      // Never cut (#482): as wide as `9m59s` at least, about the widest age.
      return { min: 56, max: 120, grow: 0, give: 0, sample: "9m59s" };
    // As wide as their values and sparkline (#482): "—" without metrics
    // does not hold 120 px.
    case "podCpu":
    case "podMemory":
      return { min: 64, max: 140, grow: 0, give: 0 };
    case "nodeCpu":
      return { min: 140, max: 220, grow: 0, give: 0 };
    case "nodeMemory":
      return { min: 160, max: 240, grow: 0, give: 0 };
    case "nodeDisk":
      return { min: 170, max: 240, grow: 0, give: 0 };
  }
  // Name takes the spare width (#384, #482) and gives way last; the end of
  // a cut name stays, where generated names differ.
  // Below 232 px only once the columns that may go have gone (#614), down
  // to 136: at 1280 px with the pod panel open, a Status of
  // "ImagePullBackOff" or "CrashLoopBackOff" then still fits without the
  // table scrolling sideways (160 left it 18 px short).
  if (def.key === "name") return { min: 232, max: 640, grow: 2, give: 3, middle: true, floor: 136, whole: true };
  // Then the places it runs in.
  if (def.key === "namespace") return { min: 84, max: 320, grow: 1, give: 2, middle: true };
  if (def.key === "node" || def.key === "nominated") return { min: 84, max: 320, grow: 1, give: 2, middle: true };
  if (def.key === "message") return { min: 240, max: 100000, grow: 3, give: 1 };
  // Short values ("1/1", "12", "Running") are as wide as they and their
  // header are, and are never cut.
  if (numberLike(def)) return { min: 48, max: 120, grow: 0, give: 0 };
  if (def.kind === "owner") return { min: 180, max: 360, grow: 0, give: 1, middle: true };
  if (def.kind === "containers") return { min: 72, max: 260, grow: 0, give: 1 };
  if (def.kind === "rollout") return { min: 96, max: 220, grow: 0, give: 0 };
  // `2C 5H`, the images in the tooltip (#535).
  if (def.kind === "vulns") return { min: 72, max: 160, grow: 0, give: 0 };
  // `mongo:7.0.1 +2`: a long tag is cut, the whole list is in the tooltip.
  if (def.kind === "image") return { min: 120, max: 280, grow: 0, give: 1 };
  // "CrashLoopBackOff" behind its icon; a longer reason is cut, with the
  // whole text in the cell's title.
  if (def.kind === "status") return { min: 80, max: 240, grow: 0, give: 0 };
  // Other text (QoS, IP, labels) gives way first, but a value up to about
  // 15 characters ("Burstable", "10.244.0.5") is never cut.
  return { min: 120, max: 360, grow: 0, give: 1 };
}

/** The px drawn before a status cell's text: its icon and the gap. */
export const STATUS_ICON_PX = 20;

/** An Image column with badges (#648): as wide as its widest name and
 *  badge, up to `max`, and never narrower than they are. */
export const IMAGE_BADGE_FIT: Fit = { min: 120, max: 360, grow: 0, give: 0 };

/** A badge's padding and border, and its gap after the image, less the
 *  space its text is measured with (ImageTagCell.svelte). */
export const BADGE_PX = 16;

/** Whether an Image cell's text ends with a badge (`… ↑1.38`, `… ?`). */
function hasBadge(text: string): boolean {
  return / (↑\S+|\?)$/.test(text);
/** How `col` is fitted: its `badgeFit` when `badged` (a row it shows has
 *  a badge), else its `fit`. */
export function fitOf(col: Pick<Column, "fit" | "badgeFit">, badged: boolean): Fit {
  return badged && col.badgeFit ? col.badgeFit : col.fit;
}

/** The keys of the `cols` with a `badgeFit` that have a badge in one of
 *  `rows` (#656): only those are fitted to their badges. */
export function badgedKeys(cols: readonly Column[], rows: readonly Row[]): Set<string> {
  const out = new Set<string>();
  for (const c of cols) if (c.badgeFit && c.badge && rows.some((r) => c.badge!(r))) out.add(c.key);
  return out;
}

}

/** The px a cell of `col` showing `text` takes, padding included: what is
 *  drawn in it (squares, an icon) as well as the text. */
export function cellWidth(col: Column, text: string, measure: Measure): number {
  if (col.draw === "containers") return CELL_PAD + parseContainers(text).length * 13;
  if (col.draw === "rollout") return CELL_PAD + STATUS_ICON_PX + measure(text);
  if (col.draw === "image" && hasBadge(text)) return CELL_PAD + measure(text) + BADGE_PX;
  const lead = col.cls ? STATUS_ICON_PX : 0;
  // A metric's sparkline may follow its value.
  const spark = col.spark && text !== "—" ? SPARK_PX : 0;
  return CELL_PAD + lead + (text ? measure(text) : 0) + spark;
}

/** A sparkline and its gap (Sparkline.svelte). */
export const SPARK_PX = 38;

/** A column label in sentence case (#384): "Controlled By" -> "Controlled
 *  by". A word with a capital after its first letter (CPU, QoS, IP) is kept.
 *  A label with no lower case at all and a space or a run of four capitals
 *  (a CRD's "NAME", "LAST SEEN") is shouting, and is lowered first. */
export function headerLabel(label: string): string {
  const shouted = !/[a-z]/.test(label) && /\s|[A-Z]{4}/.test(label);
  return (shouted ? label.toLowerCase() : label)
    .split(" ")
    .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : /^.[^A-Z]*$/.test(w) ? w.toLowerCase() : w))
    .join(" ");
}

/** Number to sort a numeric cell by ("3", or the leading number of "1/2"). */
function numeric(text: string): number {
  const n = parseFloat(text);
  return Number.isNaN(n) ? -1 : n;
}

/**
 * An Image cell (#547, `src/resources/image_column.rs`): its first line is
 * what the cell shows (`mongo:7.0.1 +1`), each line after it one
 * container's full reference.
 */
export function imageCell(cell: string): { shown: string; refs: string[] } {
  const [shown = "", ...refs] = cell.split("\n");
  return { shown, refs };
}

function column(def: ColumnDef, index: number, kind: ResourceKind): Column {
  // A custom column's name is the user's, as typed (#547).
  const label = isCustomKey(def.key) ? def.label : headerLabel(def.label);
  const base = {
    key: def.key,
    label,
    fit: fitFor(def),
    defaultHidden: def.default_hidden,
    align: numberLike(def) ? ("end" as const) : undefined,
  };
  const cell = (r: Row) => r.cells[index] ?? "";
  switch (def.kind) {
    case "age":
      return {
        ...base,
        align: "end",
        text: (r, c) => formatAge(r.created, c.now, ""),
        title: (r, zone) => createdAt(r.created, zone),
        sort: (r) => r.created,
      };
    case "podCpu":
      return {
        ...base,
        text: (r, c) => {
          const m = c.metrics.pods.get(r.key);
          return m ? formatCpu(m.cpu_millicores) : "—";
        },
        title: (r, _zone, c) => {
          const m = c.metrics.pods.get(r.key);
          return m ? `${formatCpu(m.cpu_millicores)} (${cpuCores(m.cpu_millicores)})` : "";
        },
        sort: (r, c) => c.metrics.pods.get(r.key)?.cpu_millicores ?? -1,
        spark: (r, c) => c.metrics.sparks.get(r.key)?.cpu ?? NO_SPARK,
        shown: notHidden,
      };
    case "podMemory":
      return {
        ...base,
        text: (r, c) => {
          const m = c.metrics.pods.get(r.key);
          return m ? formatMemory(m.memory_bytes) : "—";
        },
        sort: (r, c) => c.metrics.pods.get(r.key)?.memory_bytes ?? -1,
        spark: (r, c) => c.metrics.sparks.get(r.key)?.memory ?? NO_SPARK,
        shown: notHidden,
      };
    case "nodeCpu":
      return {
        ...base,
        text: (r, c) => {
          const m = c.metrics.nodes.get(r.name);
          if (!m) return "—";
          return (
            formatCpu(m.cpu_millicores) +
            (m.cpu_capacity_millicores ? " / " + formatCpu(m.cpu_capacity_millicores) : "")
          );
        },
        title: (r, _zone, c) => {
          const m = c.metrics.nodes.get(r.name);
          if (!m) return "";
          const cap = m.cpu_capacity_millicores ? ` of ${cpuCores(m.cpu_capacity_millicores)}` : "";
          return `${cpuCores(m.cpu_millicores)}${cap}`;
        },
        sort: (r, c) => c.metrics.nodes.get(r.name)?.cpu_millicores ?? -1,
        spark: (r, c) => c.metrics.sparks.get(r.name)?.cpu ?? NO_SPARK,
        shown: notHidden,
      };
    case "nodeMemory":
      return {
        ...base,
        text: (r, c) => {
          const m = c.metrics.nodes.get(r.name);
          if (!m) return "—";
          return (
            formatMemory(m.memory_bytes) +
            (m.memory_capacity_bytes ? " / " + formatMemory(m.memory_capacity_bytes) : "")
          );
        },
        sort: (r, c) => c.metrics.nodes.get(r.name)?.memory_bytes ?? -1,
        spark: (r, c) => c.metrics.sparks.get(r.name)?.memory ?? NO_SPARK,
        shown: notHidden,
      };
    case "nodeDisk":
      return {
        ...base,
        text: (r, c) => {
          const d = c.metrics.disks?.get(r.name);
          return d ? diskText(d) : "—";
        },
        sort: (r, c) => {
          const d = c.metrics.disks?.get(r.name);
          return d ? diskPercent(d) : -1;
        },
        shown: (m) => !m.hidden && (m.disks?.size ?? 0) > 0,
      };
    case "number":
      return { ...base, text: cell, sort: (r) => numeric(cell(r)) };
    case "status":
      return { ...base, text: cell, sort: cell, cls: (r) => `phase-${cell(r)}` };
    case "owner":
      return { ...base, text: cell, sort: cell, link: "owner" };
    case "containers":
      // Sorted by the worst container's state: descending puts broken first.
      return {
        ...base,
        text: cell,
        sort: (r) => worstRank(parseContainers(cell(r))),
        title: (r) => containersSummary(parseContainers(cell(r))),
        draw: "containers",
      };
    case "rollout":
      // Sorted by how bad: descending puts Failed first (#381).
      return {
        ...base,
        text: cell,
        sort: (r) => rolloutRank(cell(r)),
        title: (r) => rolloutTitle(cell(r), r.problem),
        draw: "rollout",
      };
    case "vulns":
      return vulnsColumn(base, kind);
    case "image": {
      // The tooltip: what the cell shows, then each full reference (whole
      // even when the cell is cut), then what a check found (#648). The
      // text has the badge too, so the column is fitted to it and the CSV
      // has it.
      const shown = (r: Row) => imageCell(cell(r)).shown;
      const badge = (r: Row) => rowBadge(imageCell(cell(r)).refs, tagChecks.results);
      return {
        ...base,
        text: (r) => {
          const b = badge(r);
          return b ? `${shown(r)} ${b.text}` : shown(r);
        },
        sort: shown,
        title: (r) => {
          const b = badge(r);
          if (!b) return cell(r);
          // Its first line is the cell's text, so a cut cell keeps it whole.
          const { refs } = imageCell(cell(r));
          return [`${shown(r)} ${b.text}`, ...refs, "", b.title].join("\n");
        },
        badge,
        draw: "image",
        // With badges, the cell is never cut below its name and badge
        // (#648): `busybox:1.36 ↑1.38` stays whole, and other columns give
        // way first. The user turned the column on (or the check did).
        badgeFit: IMAGE_BADGE_FIT,
      };
    }
    default:
      return { ...base, text: cell, sort: cell };
  }
}

/**
 * A node's Ready cell (`True`, `False`, `Unknown`, with `,SchedulingDisabled`
 * when it is cordoned, as `kubectl get nodes` shows it): amber when cordoned,
 * red when not ready.
 */
export function nodeReadyClass(text: string): string {
  if (!text.startsWith("True")) return "phase-Failed";
  if (text.includes("SchedulingDisabled")) return "phase-Pending";
  return "";
}

/** Node tables: the Ready cell is coloured, and as wide as "True,SchedulingDisabled". */
function forNodes(cols: Column[]): Column[] {
  return cols.map((c) =>
    c.key === "ready"
      ? { ...c, align: undefined, fit: { min: 80, max: 260, grow: 0, give: 0 }, cls: (r: Row) => nodeReadyClass(c.text(r, NO_CTX)) }
      : c,
  );
}
/** A context without metrics or a clock: for cells that need neither. */
export const NO_CTX: Ctx = { metrics: EMPTY_METRICS, now: 0 };

const cache = new WeakMap<ResourceKind, Column[]>();

/**
 * Columns of a kind. Which columns exist, and how their cells are computed,
 * is declared by the backend's registry (`src/resources.rs`) and arrives with
 * discovery; this only decides how to render and sort each kind of column.
 */
export function columnsFor(kind: ResourceKind): Column[] {
  let cols = cache.get(kind);
  if (!cols) {
    cols = kind.columns.map((def, i) => column(def, i, kind));
    if (isNode(kind)) cols = forNodes(cols);
    cache.set(kind, cols);
  }
  return cols;
}
