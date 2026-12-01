// The fitted columns of a resource table (#482): how wide each column is
// and what its cells show. Measures the shown rows' widest values (at most
// every FIT_MS, from a sample of big tables), then lays the columns out in
// the table's width with `fitWidths` (columnFit.ts). The table passes what
// it shows through `Source`; the layout is plain arithmetic on a resize.
import { untrack } from "svelte";
import { CELL_PAD, fitWidths, floorTotal, keepHidden, longest, middleCut, rowsSignature, sample, settle } from "../columnFit";
import type { FitInput, Measure } from "../columnFit";
import { badgedKeys, cellWidth, fitOf, STATUS_ICON_PX } from "../columns";
import type { Column, Ctx, Row } from "../columns";
import { cached, measurerFor } from "../textMeasure";

/** What the table shows, read when the widths are measured. */
export interface Source {
  columns(): Column[];
  rows(): readonly { row: Row }[];
  ctx(): Ctx;
  /** The sorted column's key: its header has room for the arrow. */
  sortKey(): string | undefined;
  /** Widths the user dragged columns to, by key. */
  userWidths(): Record<string, number | undefined>;
}

/** How often, at most, the widths follow the rows. */
const FIT_MS = 300;
/** The sort arrow and its gap. */
const ARROW_PX = 13;
export const MIN_DRAG = 40;
export const MAX_DRAG = 1200;

export class TableFit {
  /** The table's width for the columns, px. */
  avail = $state(0);
  /** The column being dragged, and to what width. */
  dragging = $state.raw<{ key: string; px: number } | null>(null);
  /** Widest value per column key, px with padding. */
  #naturals = $state.raw(new Map<string, number>());
  /** Header label widths per column key, px with padding. */
  #heads = $state.raw(new Map<string, number>());
  #cell: Measure | null = null;
  #head: Measure | null = null;
  #at = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #rows = 0;
  /** `rowsSignature` of the rows last measured. */
  #shown = "";
  /** What `#kept` hid last, and for which width, rows and columns. */
  #sticky: { at: string; hidden: Set<string> } | null = null;
  /** A cut generated name keeps its end (`logger-84…-x7k2p`). */
  /** The keys of the columns with a badge in a measured row (#656). */
  #badged = $state.raw(new Set<string>());
  #middle = cached((text, width) => (this.#cell ? middleCut(text, width, this.#cell) : text));

  private readonly src: Source;

  constructor(src: Source) {
    this.src = src;
  }

  /** What a column's content asks for: its widest value or its header. */
  natural(key: string): number | undefined {
    const cells = this.#naturals.get(key);
    if (cells === undefined) return undefined;
    return Math.max(cells, (this.#heads.get(key) ?? 0) + (this.src.sortKey() === key ? ARROW_PX : 0));
  }

  /** Every column the user wants, with what it asks for. */
  readonly #all: { col: Column; input: FitInput }[] = $derived.by(() => {
    const user = this.src.userWidths();
    const sort = this.src.sortKey();
    return this.src.columns().map((c) => {
      const fit = fitOf(c, this.#badged.has(c.key));
      return {
        col: c,
        input: {
          // The sorted column is never hidden for room (#614).
          fit: c.key === sort && fit.hide ? { ...fit, hide: undefined } : fit,
          natural: this.natural(c.key) ?? fit.min,
          user: this.dragging?.key === c.key ? this.dragging.px : user[c.key],
        },
      };
    });
  });
  /** The ones there is room for (#614): QoS, IP, then Node go when even
   *  cut the columns are wider than the table. What the table draws.
   *  On the same rows in the same width, with the same sizes and sort,
   *  a column hidden comes back only with room to spare (`keepHidden`):
   *  a cell's value changing back and forth does not blink it. */
  readonly #kept = $derived.by(() => {
    const all = this.#all;
    const at = `${this.avail}|${this.#shown}|${all.map((a) => `${a.col.key}:${a.input.user ?? ""}:${a.input.fit.hide ?? ""}`).join(",")}`;
    const before = this.#sticky;
    const prev = before?.at === at ? new Set(all.flatMap((a, i) => (before.hidden.has(a.col.key) ? [i] : []))) : undefined;
    const out = keepHidden(
      all.map((a) => a.input),
      this.avail,
      prev,
    );
    this.#sticky = { at, hidden: new Set([...out].map((i) => all[i].col.key)) };
    return out.size === 0 ? this.#all : this.#all.filter((_, i) => !out.has(i));
  });
  readonly columns: Column[] = $derived(this.#kept.map((a) => a.col));
  /** The user's columns hidden for lack of room. */
  readonly hidden: Column[] = $derived(
    this.#kept === this.#all ? [] : this.#all.filter((a) => !this.#kept.includes(a)).map((a) => a.col),
  );
  readonly inputs: FitInput[] = $derived(this.#kept.map((a) => a.input));
  /** Each column's width, px. */
  readonly widths: number[] = $derived(fitWidths(this.inputs, this.avail));
  /** The columns' width together: at least what their minimums need. */
  readonly total: number = $derived(
    Math.max(
      floorTotal(this.inputs),
      this.widths.reduce((a, b) => a + b, 0),
    ),
  );
  /** The px left for a cell's text, per column. */
  readonly textWidths: number[] = $derived(
    this.widths.map((w, i) => w - CELL_PAD - (this.columns[i]?.cls ? STATUS_ICON_PX : 0)),
  );

  /** Measure in the fonts of `grid` (cells) and its first header. */
  attach(grid: HTMLElement) {
    this.#cell = measurerFor(grid);
    this.#head = measurerFor(grid.querySelector("button.th") ?? grid);
    this.#middle.clear();
    this.measure();
  }

  /** The shown rows changed: measure now (new columns, first rows) or soon. */
  changed() {
    const cols = this.src.columns();
    const count = this.src.rows().length;
    const urgent = cols.some((c) => !this.#naturals.has(c.key)) || (this.#rows === 0 && count > 0);
    const wait = urgent ? 0 : Math.max(0, FIT_MS - (performance.now() - this.#at));
    if (wait === 0) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
      this.measure();
    } else
      this.#timer ??= setTimeout(() => {
        this.#timer = undefined;
        this.measure();
      }, wait);
  }

  stop() {
    clearTimeout(this.#timer);
  }

  measure() {
    this.#at = performance.now();
    const cell = this.#cell;
    const head = this.#head;
    if (!cell || !head) return;
    untrack(() => {
      const entries = sample(this.src.rows());
      this.#rows = entries.length;
      const ctx = this.src.ctx();
      const next = new Map<string, number>();
      const heads = new Map<string, number>();
      for (const col of this.src.columns()) {
        heads.set(col.key, head(col.label) + CELL_PAD);
        let w = col.fit.sample ? CELL_PAD + cell(col.fit.sample) : 0;
        for (const t of longest(entries.map((e) => col.text(e.row, ctx)))) w = Math.max(w, cellWidth(col, t, cell));
        next.set(col.key, Math.ceil(w));
      }
      // No rows (a filter that matches nothing): the columns keep the
      // widths of the last rows shown (#614), so Name does not take the
      // whole table and the headers do not jump.
      if (entries.length === 0) {
        for (const [k, w] of this.#naturals) if (next.has(k)) next.set(k, w);
        this.#naturals = new Map(next);
        this.#heads = heads;
        return;
      }
      // A column narrowing a little keeps its width (no jitter), while the
      // same rows are shown; other rows (a filter, a namespace) fit afresh.
      const shown = rowsSignature(entries.map((e) => e.row.key));
      const same = shown === this.#shown;
      this.#shown = shown;
      const keys = [...next.keys()];
      const kept = same
        ? settle(
            keys.map((k) => this.#naturals.get(k) ?? 0),
            keys.map((k) => next.get(k)!),
          )
        : keys.map((k) => next.get(k)!);
      this.#naturals = new Map(keys.map((k, i) => [k, kept[i]]));
      this.#heads = heads;
    });
  }

  /** What cell `text` of column `i` shows, and whether that is all of it. */
  shown(i: number, text: string): { text: string; cut: boolean } {
    const room = this.textWidths[i];
    const cell = this.#cell;
    if (!cell || room === undefined || !text) return { text, cut: false };
    if (this.columns[i]?.fit.middle) {
      const shown = this.#middle(text, room);
      return { text: shown, cut: shown !== text };
      // Only a table that shows badges fits its column to them (#656):
      // the check's results are shared by every table.
      const badged = badgedKeys(this.src.columns(), entries.map((e) => e.row));
      if (!sameKeys(badged, this.#badged)) this.#badged = badged;
    }
    return { text, cut: cell(text) > room };
  }
}

function sameKeys(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((k) => b.has(k));
}
