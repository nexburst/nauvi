// The cue of a live row whose status changed (#619): its background fades
// from a faint accent to nothing, once, over --dur-data.
//
// It fires only when a watch batch changes the status of a row the table
// already had (KeyedStore.watchChanges): never on the first load, a new
// namespace, a sort or a filter, and only on rows on screen (VirtualList
// draws no others). No per-row state lives in Svelte: the store hands over
// the changed keys, `RowFlash` keeps one timestamp per row it flashed, and
// the row's own `.flash` element plays a CSS animation (data-flash). The
// element is aria-hidden and takes no focus: screen readers hear nothing.
import { NO_CTX, type Column, type Row } from "./columns";

/** A row flashes at most once in this long. */
export const FLASH_EVERY_MS = 5_000;

/** What a row's status is made of: the backend's status and problem, and
 *  the text of every status cell (coloured or a rollout). Not ages,
 *  metrics, restarts or other numbers. */
export function statusSignature(columns: readonly Column[], row: Row): string {
  let sig = `${row.status}\u0000${row.problem}`;
  for (const col of columns) if (col.cls || col.draw === "rollout") sig += `\u0000${col.text(row, NO_CTX)}`;
  return sig;
}

/** Which changed rows may flash now: each key at most once per `FLASH_EVERY_MS`. */
export class RowFlash {
  #last = new Map<string, number>();
  #now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.#now = now;
  }

  due(changed: Iterable<string>): string[] {
    const now = this.#now();
    // Forget what is old enough to flash again, so the map stays small.
    if (this.#last.size > 256) for (const [k, t] of this.#last) if (now - t >= FLASH_EVERY_MS) this.#last.delete(k);
    const out: string[] = [];
    for (const key of changed) {
      const t = this.#last.get(key);
      if (t !== undefined && now - t < FLASH_EVERY_MS) continue;
      this.#last.set(key, now);
      out.push(key);
    }
    return out;
  }

  clear() {
    this.#last.clear();
  }
}

/** True when the user asked for less motion: then nothing flashes. */
export function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Play the flash of each row drawn under `root` (`data-key`) whose key is
 *  in `changed`, if `gate` lets it. Only drawn rows are looked at (a few
 *  dozen), however many changed. */
export function flashRows(root: ParentNode, changed: ReadonlySet<string>, gate: RowFlash) {
  if (changed.size === 0) return;
  const rows = [...root.querySelectorAll<HTMLElement>("[data-key]")].filter((r) => changed.has(r.dataset.key ?? ""));
  const due = new Set(gate.due(rows.map((r) => r.dataset.key ?? "")));
  for (const row of rows) {
    if (!due.has(row.dataset.key ?? "")) continue;
    const el = row.querySelector<HTMLElement>(":scope > .flash");
    if (!el) continue;
    // Restart it if it is still playing: drop the attribute, let the style
    // see that (one layout, only for such a row), set it again.
    if (el.hasAttribute("data-flash")) {
      el.removeAttribute("data-flash");
      void el.offsetWidth;
    }
    el.setAttribute("data-flash", "");
  }
}

/** A flash that ended takes its attribute back (an `animationend` handler). */
export function flashEnded(e: AnimationEvent) {
  const el = e.target as HTMLElement;
  if (el.classList.contains("flash")) el.removeAttribute("data-flash");
}
