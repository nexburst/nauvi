import { describe, expect, it } from "vitest";
import { fitWidths, floorTotal, hiddenForRoom, keepHidden, longest, middleCut, minTotal, rowsSignature, sample, settle } from "./columnFit";
import type { Fit, FitInput } from "./columnFit";

const NAME: Fit = { min: 168, max: 640, grow: 2, give: 3, middle: true };
const NS: Fit = { min: 96, max: 320, grow: 1, give: 2, middle: true };
const TEXT: Fit = { min: 72, max: 360, grow: 0, give: 1 };
const SHORT: Fit = { min: 48, max: 120, grow: 0, give: 0 };
const col = (fit: Fit, natural: number, user?: number): FitInput => ({ fit, natural, user });
const sum = (w: number[]) => w.reduce((a, b) => a + b, 0);
/** 7 px a character, as a fixed-width font would. */
const mono = (t: string) => t.length * 7;

describe("fitWidths", () => {
  it("gives each column its content's width, and the spare to Name", () => {
    const w = fitWidths([col(NAME, 200), col(NS, 110), col(SHORT, 60), col(SHORT, 70)], 800);
    expect(w).toEqual([800 - 110 - 60 - 70, 110, 60, 70]);
  });

  it("caps a column at its maximum, and leaves narrow values narrow", () => {
    expect(fitWidths([col(SHORT, 30), col(SHORT, 500)], 0)).toEqual([30, 120]);
    // A Name of short names does not hold width the others need.
    expect(fitWidths([col(NAME, 90), col(NS, 150)], 220)).toEqual([90, 130]);
  });

  it("sends the spare to Namespace and Node once Name is sized by the user", () => {
    const w = fitWidths([col(NAME, 200, 250), col(NS, 110), col(NS, 120), col(SHORT, 60)], 800);
    expect(w[0]).toBe(250);
    expect(w[3]).toBe(60);
    expect(sum(w)).toBe(800);
    expect(Math.abs(w[1] - 110 - (w[2] - 120))).toBeLessThanOrEqual(1);
  });

  it("takes a shortfall from other text first, then Namespace, Name last; short columns never", () => {
    const cols = [col(NAME, 300), col(NS, 200), col(TEXT, 200), col(SHORT, 60)];
    // 760 wanted; 100 short: all from the text column.
    expect(fitWidths(cols, 660)).toEqual([300, 200, 100, 60]);
    // 200 short: the text column to its minimum (128), then Namespace (72).
    expect(fitWidths(cols, 560)).toEqual([300, 128, 72, 60]);
    // Then Name, never the short column.
    const tight = fitWidths(cols, 300);
    expect(tight).toEqual([168, 96, 72, 60]);
    expect(sum(tight)).toBe(minTotal(cols));
  });

  it("cuts the widest of a tier first, to the same width", () => {
    const w = fitWidths([col(NAME, 168), col(NS, 300), col(NS, 120)], 168 + 300 + 120 - 100);
    expect(w).toEqual([168, 200, 120]);
    const both = fitWidths([col(NAME, 168), col(NS, 300), col(NS, 200)], 168 + 300);
    expect(both).toEqual([168, 150, 150]);
  });

  it("keeps a width the user set, even short of room", () => {
    expect(fitWidths([col(NAME, 300), col(TEXT, 200, 250)], 300)).toEqual([168, 250]);
  });

  it("leaves no spare to nobody when every growing column is sized by the user", () => {
    expect(fitWidths([col(NAME, 300, 300), col(SHORT, 60)], 800)).toEqual([300, 60]);
  });
});

describe("middleCut", () => {
  it("leaves a value that fits", () => {
    expect(middleCut("web-1", 100, mono)).toBe("web-1");
  });

  it("keeps a generated name's suffix, the part that tells pods apart", () => {
    const a = middleCut("payments-worker-canary-7d9f8b6c5-x7k2p", 20 * 7, mono);
    const b = middleCut("payments-worker-7d9f8b6c5-q2w3e", 20 * 7, mono);
    expect(mono(a)).toBeLessThanOrEqual(20 * 7);
    expect(a).toMatch(/^payments.*….*-x7k2p$/);
    expect(b).toMatch(/-q2w3e$/);
    expect(a).not.toBe(b);
    // With a little more room the hash in the middle goes first, the owner's name stays.
    expect(middleCut("payments-worker-canary-7d9f8b6c5-x7k2p", 30 * 7, mono)).toBe("payments-worker-canary-…-x7k2p");
  });

  it("cuts in the middle without a separator, and to nothing in no room", () => {
    const cut = middleCut("abcdefghijklmnopqrstuvwxyz", 10 * 7, mono);
    expect(cut).toHaveLength(10);
    expect(cut.startsWith("abcde")).toBe(true);
    expect(cut.endsWith("wxyz")).toBe(true);
    expect(middleCut("abcdef", 0, mono)).toBe("…");
  });
});

describe("settle, longest, sample", () => {
  it("keeps a width that narrows a little, takes one that grows or narrows a lot", () => {
    expect(settle([100, 100, 100], [92, 120, 60])).toEqual([100, 120, 60]);
    expect(settle(undefined, [1, 2])).toEqual([1, 2]);
  });

  it("tells a new set of rows from the same rows (#482)", () => {
    expect(rowsSignature(["a/x", "a/y"])).toBe(rowsSignature(["a/x", "a/y"]));
    expect(rowsSignature(["a/x", "a/y"])).not.toBe(rowsSignature(["a/x"]));
    expect(rowsSignature(["a/x", "a/y"])).not.toBe(rowsSignature(["a/x", "a/z"]));
    // A table sorted by a metric reorders the same rows on each refresh.
    expect(rowsSignature(["a/y", "a/x"])).toBe(rowsSignature(["a/x", "a/y"]));
  });

  it("picks the longest values", () => {
    expect(longest(["a", "abcd", "ab", "abc", "abcde"], 2)).toEqual(["abcde", "abcd"]);
    expect(longest(["x"], 3)).toEqual(["x"]);
  });

  it("samples big tables evenly, keeps small ones whole", () => {
    const big = Array.from({ length: 10_000 }, (_, i) => i);
    const s = sample(big, 100);
    expect(s).toHaveLength(100);
    expect(s[0]).toBe(0);
    expect(s[99]).toBe(9900);
    expect(sample([1, 2, 3], 100)).toEqual([1, 2, 3]);
  });
});

describe("hiddenForRoom (#614)", () => {
  const QOS: Fit = { ...TEXT, hide: 1 };
  const NODE: Fit = { ...NS, hide: 4 };
  const CPU: Fit = { ...SHORT, hide: 6 };
  // Name, QoS, Node, Ready, CPU: at their narrowest 168 + 72 + 96 + 48 + 60.
  const cols = [col(NAME, 300), col(QOS, 90), col(NODE, 200), col(SHORT, 48), col(CPU, 60)];

  it("hides nothing while the columns fit, cut", () => {
    expect([...hiddenForRoom(cols, 500)]).toEqual([]);
    // Before the table's width is known.
    expect([...hiddenForRoom(cols, 0)]).toEqual([]);
  });

  it("hides the lowest first, only as many as it takes", () => {
    expect([...hiddenForRoom(cols, 440)]).toEqual([1]);
    expect([...hiddenForRoom(cols, 300)]).toEqual([1, 2]);
    expect([...hiddenForRoom(cols, 250)]).toEqual([1, 2, 4]);
  });

  it("never hides a column without a rank", () => {
    expect([...hiddenForRoom(cols, 10)]).toEqual([1, 2, 4]);
  });

  it("hides Node and the like before a whole Name is cut, not the metrics", () => {
    const whole = [col({ ...NAME, whole: true }, 300), col(QOS, 90), col(NODE, 200), col(SHORT, 48), col(CPU, 60)];
    // Name whole: 300 + 72 + 96 + 48 + 60 = 576.
    expect([...hiddenForRoom(whole, 600)]).toEqual([]);
    expect([...hiddenForRoom(whole, 510)]).toEqual([1]);
    expect([...hiddenForRoom(whole, 420)]).toEqual([1, 2]);
    // CPU goes only when even cut Name does not fit.
    expect([...hiddenForRoom(whole, 380)]).toEqual([1, 2]);
    expect([...hiddenForRoom(whole, 250)]).toEqual([1, 2, 4]);
  });

  it("never hides a column the user sized", () => {
    const sized = [col(NAME, 300), col(QOS, 90, 90), col(NODE, 200), col(SHORT, 48), col(CPU, 60)];
    expect([...hiddenForRoom(sized, 440)]).toEqual([2]);
  });

  it("keeps the hidden set while a cell grows and shrinks back (no blinking)", () => {
    const name = { ...NAME, whole: true, floor: 120 };
    // A Status that never gives (a pod's), like Ready.
    const STATUS: Fit = { min: 48, max: 200, grow: 0, give: 0 };
    // Name 300 whole, Status, Node 96 at its narrowest, Ready 48.
    const at = (status: number) => [col(name, 300), col(STATUS, status), col(NODE, 200), col(SHORT, 48)];
    const avail = 300 + 72 + 96 + 48 + 10;
    // Status 72 (ErrImagePull): everything fits, Node shown.
    let hidden = keepHidden(at(72), avail);
    expect([...hidden]).toEqual([]);
    // Status widens (ImagePullBackOff): afresh, Node would go...
    expect([...hiddenForRoom(at(110), avail)]).toEqual([2]);
    // ...but on the same rows it stays, and Name is cut instead.
    hidden = keepHidden(at(110), avail, hidden);
    expect([...hidden]).toEqual([]);
    hidden = keepHidden(at(72), avail, hidden);
    expect([...hidden]).toEqual([]);
    // Hidden before, it stays hidden when Status narrows again.
    expect([...keepHidden(at(72), avail, new Set([2]))]).toEqual([2]);
    // Unless the columns kept no longer fit even cut: then afresh.
    expect([...keepHidden(at(110), 300, new Set())]).toEqual([2]);
  });

  it("cuts Name below its minimum only down to its floor", () => {
    const name = col({ ...NAME, floor: 120 }, 300);
    const short = col(SHORT, 48);
    // 168 + 48 do not fit 180: Name goes to 132, not further than 120.
    expect(fitWidths([name, short], 180)).toEqual([132, 48]);
    expect(fitWidths([name, short], 100)).toEqual([120, 48]);
    expect(floorTotal([name, short])).toBe(168);
    expect(minTotal([name, short])).toBe(216);
  });
});
