<script lang="ts" module>
  let streamCounter = 0;
</script>

<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import VirtualList from "./VirtualList.svelte";
  import Icon from "../icons/Icon.svelte";
  import { saveLogs } from "../rawIpc";
  import { api, visibleCluster } from "../cluster";
  import type { ContainerDetail, LogContainer, LogEvent, WorkloadNotice } from "../bindings";
  import { logChannel, sendAck } from "../logChannel";
  import {
    ALL_CONTAINERS,
    LogBuffer,
    LOG_BUFFER_MAX,
    lineCountLabel,
    offerAllContainers,
    SAVED_NOTE_MS,
    savedLabel,
    tagLabel,
  } from "../logs";
  import type { TaggedText, WorkloadRef } from "../logs";
  import {
    compileQuery,
    findTime,
    indexOfId,
    lineTime,
    matchCountLabel,
    parseJumpTime,
    segments,
    stepMatch,
  } from "../logFilter";
  import type { CompiledQuery, LogQuery } from "../logFilter";
  import { logHeader } from "../logHeader";
  import { lineLevel } from "../logLevel";
  import type { LogLevel } from "../logLevel";
  import { previousOffer, runLabel } from "../logRun";
  import { LogSearcher, SEARCH_CHUNK } from "../logSearch";
  import type { Hits } from "../logSearch";
  import type { PodTabRef } from "../dock";
  import { settings } from "../stores/settings.svelte";
  import { keyboard } from "../stores/keyboard.svelte";
  import { logAsk, takeLogAsk } from "../stores/logAsk.svelte";
  import { TAIL_OPTIONS } from "../settings";
  import { dateTime, zoneName } from "../timeZone";

  interface Props {
    /** Single-pod mode: the pod whose logs to show. */
    pod?: PodTabRef;
    /** Workload mode (instead of `pod`): merged logs of all its pods. */
    workload?: WorkloadRef;
    /** Containers of the pod; the stream starts once `ready`. Unused for workloads. */
    containers?: LogContainer[];
    ready?: boolean;
    /** An inactive dock tab: lines are buffered, not rendered, until shown. */
    hidden?: boolean;
    /** The cluster it streams from (ADR 0007): by default the one shown. */
    cluster?: string;
    /** The picks, as they change: the dock tab's tooltip names them (#616). */
    onoptions?: (opts: { container: string; since: string }) => void;
  }

  let { pod, workload, containers = [], ready = true, hidden = false, cluster = visibleCluster(), onoptions }: Props =
    $props();
  const isWorkload = $derived(workload !== undefined);

  interface Line {
    id: number;
    text: string;
    /** Set for system messages, which are not part of the buffer. */
    cls?: string;
    /** Workload mode: the pod prefix and its colour. */
    prefix?: string;
    color?: string;
    /** Search hits in `text` / `prefix` (ranges, see logFilter.ts). */
    hits?: Hits;
    prefixHits?: Hits;
    /** A line of context around a match (#339), not a match itself. */
    context?: boolean;
    /** The "--" between two groups of matches with their context. */
    sep?: boolean;
    /** Error or warn, from a JSON or logfmt line (#616): marked. */
    level?: LogLevel | null;
  }

  /**
   * Context lines (#339) across the chunks and updates of the display: the
   * lines since the last one shown (up to N, for "before"), how many more
   * to show after the last match, and whether a line was skipped since.
   */
  interface Ctx {
    pending: number[];
    after: number;
    gap: boolean;
    shown: boolean;
  }
  const freshCtx = (): Ctx => ({ pending: [], after: 0, gap: false, shown: false });
  const CONTEXT_OPTIONS = [0, 1, 2, 3, 5, 10];

  const LINE_HEIGHT = 18;
  /** How long a new stream has to log before the previous run is offered. */
  const QUIET_MS = 1500;
  const FILTER_DEBOUNCE_MS = 150;

  // Log options.
  let container = $state("");
  /** One pod, all its containers merged (tagged by container). */
  const allContainers = $derived(!isWorkload && container === ALL_CONTAINERS);
  let previous = $state(false);
  // Start from the defaults on the Settings page.
  const defaults = settings.current.logs;
  let tail = $state(TAIL_OPTIONS.includes(defaults.tail) ? defaults.tail : "200");
  let since = $state("all");
  let timestamps = $state(defaults.timestamps);
  let wrap = $state(defaults.wrap);
  let follow = $state(true);
  // Search (#220): what is typed, the toggles, and the query in use.
  let filterInput = $state("");
  let regex = $state(false);
  let matchCase = $state(false);
  /** Highlight the matches among all lines instead of hiding the others. */
  let highlightMode = $state(false);
  let query = $state.raw<CompiledQuery>({ kind: "none" });
  // Exclude (#339): lines that match it are hidden, in either mode.
  let excludeInput = $state("");
  let exclude = $state.raw<CompiledQuery>({ kind: "none" });
  let excludeError = $state("");
  /** What `query` and `exclude` were made from (the boxes may hold newer or invalid text). */
  let appliedSearch: LogQuery = { text: "", regex: false, matchCase: false };
  let excludeText = "";
  /** Lines of context around each match, in filter mode (grep -C). */
  let contextLines = $state(0);
  /** "Level ≥ warn" (#616): only the warn, error and fatal lines. */
  let warnOnly = $state(false);
  /** The context state after the lines shown so far. */
  let ctxState = freshCtx();
  /** An invalid regex, or one that was too slow; shown next to the box. */
  let searchError = $state("");
  /** Id of the current match (n / N), or -1. */
  let currentId = $state(-1);
  let jumpInput = $state("");
  let jumpNote = $state("");
  /** Id of the line "Jump to time" went to, or -1. */
  let jumpedId = $state(-1);
  let paused = $state(false);
  // The Options menu (#492): what is not needed all the time.
  let optionsOpen = $state(false);
  let optionsEl = $state<HTMLElement | null>(null);
  let optionsButton = $state<HTMLButtonElement | null>(null);
  // Which run is shown (#493): the container's status, read when the stream
  // starts and when it ends; `quiet` once a new stream has had time to log.
  let runContainer = $state.raw<ContainerDetail | undefined>(undefined);
  let runToken = 0;
  let quiet = $state(false);
  /** The stream in use reported an error. */
  let streamFailed = false;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;
  // Where the last Download went: shown in the header for SAVED_NOTE_MS,
  // apart from the line count that every batch updates (#178).
  let savedPath = $state("");
  let savedTimer: ReturnType<typeof setTimeout> | undefined;
  // Workload mode: which pods/containers have been seen, and the pod filter.
  let podFilter = $state("");
  let podStates = $state<Record<string, "live" | "ended">>({});
  let knownContainers = $state<string[]>([]);
  let truncatedNote = $state("");
  const containersByPod = new Map<string, Set<string>>();
  let tagInfoCache = new Map<number, { prefix: string; color: string }>();

  // The ring buffer lives outside reactive state; only the displayed lines
  // are signalled, by `rev`. Lines are numbered as they arrive (`buf.first()`
  // ..`buf.end()`); those from `shownEnd` on wait for the next frame.
  const buf = new LogBuffer();
  let shownEnd = 0;
  let flushQueued = false;
  // `matches`: ids of the shown lines that match, in order (ids only grow).
  const d = { lines: [] as Line[], matches: [] as number[] };
  let rev = $state(0);
  // The worker keeps its own copy of the buffer (#272): sent once, then
  // only the new lines.
  const searcher = new LogSearcher();
  searcher.attach(buf);
  /** The channel of the stream this tab runs now. */
  let channel: ReturnType<typeof logChannel> | null = null;
  /** Search hits of the pod prefixes, by tag id, for the query in use. */
  let prefixHits = new Map<number, Hits>();
  /** Time on the main thread before a long rebuild lets a frame through. */
  const FRAME_BUDGET_MS = 8;
  // Display updates run one at a time, in order: matching a regex is async
  // (a worker). `gen` changes on a rebuild or a clear; an update that
  // started before drops its result (the rebuild covers its lines).
  let queue: Promise<void> = Promise.resolve();
  let gen = 0;
  let lineCount = $state(0);
  let nextLineId = 0;
  let raf = 0;
  let filterTimer: ReturnType<typeof setTimeout> | undefined;

  let list = $state<ReturnType<typeof VirtualList>>();
  let scrollEl = $state<HTMLDivElement | null>(null);

  // Each stream has its own channel (#115); a message from a replaced stream
  // (ids only grow) is dropped.
  let streamId = ++streamCounter;
  /** Whether `streamId` has been started (and must be stopped). */
  let streaming = false;

  const searching = $derived(query.kind === "text" || query.kind === "regex");
  const excluding = $derived(exclude.kind === "text" || exclude.kind === "regex");
  const matchLabel = $derived.by(() => {
    void rev;
    return matchCountLabel(searching, currentId < 0 ? -1 : indexOfId(d.matches, currentId), d.matches.length);
  });
  const matchTotal = $derived.by(() => {
    void rev;
    return d.matches.length;
  });
  const count = $derived.by(() => {
    void rev;
    return d.lines.length;
  });
  const keyOf = $derived.by(() => {
    void rev;
    return (i: number) => d.lines[i]?.id ?? i;
  });
  const podNames = $derived(Object.keys(podStates).sort());
  const status = $derived((paused ? "paused · " : "") + lineCountLabel(lineCount));
  const run = $derived(isWorkload || allContainers ? "" : runLabel(runContainer, previous));
  $effect(() => onoptions?.({ container, since }));
  const offer = $derived(quiet && !isWorkload && !allContainers ? previousOffer(runContainer, previous, lineCount) : null);
  /** Options that change which lines show, set away from their default. */
  const optionsSet = $derived(
    (since !== "all" ? 1 : 0) + (excluding ? 1 : 0) + (contextLines > 0 ? 1 : 0) + (warnOnly ? 1 : 0),
  );
  /** The one control for Follow and Pause (#492). */
  const followLabel = $derived(previous ? "Follow" : paused ? "Paused" : follow ? "Following" : "Follow");
  const followTitle = $derived(
    previous
      ? "A finished run cannot be followed"
      : paused
        ? "Paused: new lines wait. Click to show them and follow the newest"
        : follow
          ? "Keeping the newest line in view. Click to pause"
          : "Click to show the newest line and keep it in view",
  );

  function isAtBottom(): boolean {
    return !scrollEl || scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 40;
  }

  async function followIfNeeded(wasAtBottom: boolean) {
    if (follow && wasAtBottom) {
      await tick();
      list?.scrollToBottom();
    }
  }

  function updateStatus() {
    lineCount = buf.lines.length;
  }

  /** Append a system message (error, "stream ended"); it is not in the buffer. */
  function appendLog(text: string, cls?: string) {
    // Lines that came before it go first.
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    if (shownEnd < buf.end()) enqueue(flushNow);
    enqueue(() => {
      const atBottom = isAtBottom();
      d.lines.push({ id: nextLineId++, text, cls });
      rev++;
      followIfNeeded(atBottom);
    });
  }

  /** Run a display update after the ones before it. */
  function enqueue(task: () => Promise<void> | void) {
    queue = queue.then(task).catch((e) => console.error("log viewer update failed", e));
  }

  /** Prefix and colour of a workload line's tag. */
  function tagInfo(tagId: number) {
    let info = tagInfoCache.get(tagId);
    if (!info) {
      const tag = buf.tags[tagId];
      const multi = (containersByPod.get(tag.pod)?.size ?? 0) > 1;
      info = tagLabel(tag, !isWorkload, multi);
      tagInfoCache.set(tagId, info);
    }
    return info;
  }

  /** Levels "Level ≥ warn" already read in the chunk being built, by line text. */
  const chunkLevels = new Map<string, LogLevel | null>();

  /** The level of `text`, read once per chunk. */
  function levelOf(text: string): LogLevel | null {
    let level = chunkLevels.get(text);
    if (level === undefined) {
      level = lineLevel(text);
      if (warnOnly) chunkLevels.set(text, level);
    }
    return level;
  }

  function makeLine(text: string, tagId: number): Line {
    const level = levelOf(text);
    if (!tagId) return { id: nextLineId++, text, level };
    const info = tagInfo(tagId);
    return { id: nextLineId++, text, prefix: info.prefix, color: info.color, level };
  }

  type Built = { lines: Line[]; matches: number[] };

  /** Let a frame through when this update has used its share of one. */
  async function yieldFrame(since: { t: number }) {
    if (performance.now() - since.t < FRAME_BUDGET_MS) return;
    await new Promise((r) => setTimeout(r, 0));
    since.t = performance.now();
  }

  /** The search hits of the prefixes of `tags` not known yet (workload mode). */
  async function notePrefixHits(q: CompiledQuery, tags: number[], g: number): Promise<boolean> {
    const missing = [...new Set(tags)].filter((t) => t !== 0 && !prefixHits.has(t));
    if (missing.length === 0) return true;
    const res = await searcher.run(
      q,
      missing.map((t) => tagInfo(t).prefix),
      () => g !== gen,
    );
    if (!res || g !== gen) return false;
    missing.forEach((t, k) => prefixHits.set(t, res[k]));
    return true;
  }

  /** Append line `seq` of the buffer to `out` as context (#339). */
  function addContext(out: Built, seq: number) {
    const i = seq - buf.dropped;
    if (i < 0) return; // trimmed meanwhile
    const line = makeLine(buf.lines[i], buf.tagIds[i]);
    line.context = true;
    out.lines.push(line);
  }

  /**
   * Append line `seq` of the buffer to `out`, with its hits (none: not
   * searching), unless it is `excluded`. `ctx`: show context lines around
   * the matches (filter mode), updated as lines go by.
   */
  function addLine(out: Built, seq: number, hits: Hits | undefined, excluded: boolean, ctx: Ctx | null) {
    const i = seq - buf.dropped;
    if (i < 0) return; // trimmed meanwhile
    const tagId = buf.tagIds[i];
    if (podFilter && tagId && buf.tags[tagId].pod !== podFilter) return;
    // Hidden, and not context either: like `grep -C n x | grep -v y`.
    if (excluded) return;
    if (hits === undefined) {
      out.lines.push(makeLine(buf.lines[i], tagId));
      return;
    }
    const ph = tagId ? (prefixHits.get(tagId) ?? null) : null;
    if (hits === null && ph === null) {
      if (highlightMode) out.lines.push(makeLine(buf.lines[i], tagId));
      else if (ctx && ctx.after > 0) {
        ctx.after--;
        addContext(out, seq);
      } else if (ctx) {
        ctx.pending.push(seq);
        if (ctx.pending.length > contextLines) {
          ctx.pending.shift();
          ctx.gap = true;
        }
      }
      return;
    }
    if (ctx) {
      // A "--" between groups that are not next to each other, like grep.
      if (ctx.gap && ctx.shown) out.lines.push({ id: nextLineId++, text: "--", cls: "muted sep", sep: true });
      for (const s of ctx.pending) addContext(out, s);
      ctx.pending = [];
      ctx.gap = false;
      ctx.after = contextLines;
      ctx.shown = true;
    }
    const line = makeLine(buf.lines[i], tagId);
    line.hits = hits;
    line.prefixHits = ph;
    out.matches.push(line.id);
    out.lines.push(line);
  }

  /**
   * Display lines for the buffer's lines `from` up to `to`, built a chunk at
   * a time (#272): a regex runs on the worker's copy of the lines, and the
   * main thread lets frames through between chunks. False when a newer
   * update made this one stale, or the regex failed (it is then dropped and
   * the display rebuilt without it).
   */
  async function build(from: number, to: number, g: number, ctx: Ctx): Promise<Built | null> {
    const q = query;
    const ex = exclude;
    const out: Built = { lines: [], matches: [] };
    const since = { t: performance.now() };
    const search = q.kind === "text" || q.kind === "regex";
    const excl = ex.kind === "text" || ex.kind === "regex";
    const warn = warnOnly;
    const c = search && !highlightMode && contextLines > 0 ? ctx : null;
    let failed: "search" | "exclude" = "search";
    try {
      for (let i = from; i < to; i += SEARCH_CHUNK) {
        const end = Math.min(to, i + SEARCH_CHUNK);
        // Which lines of this chunk the exclude pattern hides.
        const hidden = new Array<boolean>(end - i).fill(false);
        if (excl) {
          failed = "exclude";
          const ok = await searcher.runRange(
            ex,
            i,
            end,
            (start, hits) => hits.forEach((x, k) => (hidden[start - i + k] = x !== null)),
            () => g !== gen,
          );
          if (!ok) return null;
          failed = "search";
        }
        // "Level ≥ warn" (#616) hides the other lines, like the exclude box.
        chunkLevels.clear();
        if (warn) {
          for (let s = i; s < end; s++) {
            const k = s - buf.dropped;
            if (k >= 0 && levelOf(buf.lines[k]) === null) hidden[s - i] = true;
          }
        }
        if (!search) {
          for (let s = i; s < end; s++) addLine(out, s, undefined, hidden[s - i], null);
        } else {
          if (!(await notePrefixHits(q, buf.sliceTags(i, end), g))) return null;
          const ok = await searcher.runRange(
            q,
            i,
            end,
            (start, hits) => hits.forEach((h, k) => addLine(out, start + k, h, hidden[start - i + k], c)),
            () => g !== gen,
          );
          if (!ok) return null;
        }
        if (g !== gen) return null;
        await yieldFrame(since);
        if (g !== gen) return null;
      }
    } catch (e) {
      if (g === gen) {
        const msg = e instanceof Error ? e.message : String(e);
        if (failed === "exclude") {
          excludeError = `Exclude: ${msg}`;
          exclude = { kind: "none" };
        } else {
          searchError = msg;
          query = { kind: "none" };
        }
        renderLogs();
      }
      return null;
    }
    chunkLevels.clear();
    return out;
  }

  /** Keep the newest LOG_BUFFER_MAX shown lines; how many went. */
  function trimDisplay(): number {
    if (d.lines.length <= LOG_BUFFER_MAX + LOG_BUFFER_MAX / 10) return 0;
    const drop = d.lines.length - LOG_BUFFER_MAX;
    d.lines.splice(0, drop);
    const first = d.lines[0].id;
    let k = 0;
    while (k < d.matches.length && d.matches[k] < first) k++;
    if (k > 0) d.matches.splice(0, k);
    return drop;
  }

  /**
   * After an update: follow the newest line, or with Follow off (e.g. at a
   * match) keep the same lines in view when older ones were trimmed above.
   * With Follow on but scrolled up, the view is left as it was: pinning it
   * would hold it on lines that are about to be trimmed.
   */
  async function settleScroll(wasAtBottom: boolean, trimmed: number) {
    if (follow) {
      await followIfNeeded(wasAtBottom);
      return;
    }
    if (trimmed > 0 && scrollEl) {
      // A scroll to a match may still be settling on its index, which now
      // names a line `trimmed` further on (#317).
      list?.cancelScroll();
      // Read before the list shrinks: near its end the browser clamps
      // scrollTop to the new height first.
      const el = scrollEl;
      const top = el.scrollTop;
      await tick();
      el.scrollTop = Math.max(0, top - trimmed * LINE_HEIGHT);
    }
  }

  function flush() {
    raf = 0;
    if (paused || flushQueued || shownEnd >= buf.end()) return;
    flushQueued = true;
    enqueue(flushNow);
  }

  async function flushNow() {
    flushQueued = false;
    if (paused) return;
    const from = Math.max(shownEnd, buf.first());
    const to = buf.end();
    if (from >= to) return;
    shownEnd = to;
    const g = gen;
    // Committed only if this update is used.
    const ctx: Ctx = { ...ctxState, pending: [...ctxState.pending] };
    const out = await build(from, to, g, ctx);
    if (!out || g !== gen) return;
    ctxState = ctx;
    const atBottom = isAtBottom();
    for (const l of out.lines) d.lines.push(l);
    for (const m of out.matches) d.matches.push(m);
    const trimmed = trimDisplay();
    rev++;
    updateStatus();
    settleScroll(atBottom, trimmed);
  }

  /** Show new lines with the next frame; a hidden tab only renders when shown. */
  function schedule() {
    // A hidden tab keeps them in the buffer (bounded) until it is shown.
    if (hidden) return;
    if (!raf) raf = requestAnimationFrame(flush);
  }

  function onBatch(lines: string[]) {
    buf.push(lines);
    searcher.appended(lines);
    if (paused) {
      updateStatus();
      return;
    }
    schedule();
  }

  /** Remember a pod/container of a workload stream (for the pickers and prefixes). */
  function notePod(podName: string, containerName: string, state: "live" | "ended" = "live") {
    if (podStates[podName] !== state) podStates[podName] = state;
    let set = containersByPod.get(podName);
    if (!set) containersByPod.set(podName, (set = new Set()));
    if (!set.has(containerName)) {
      set.add(containerName);
      if (set.size === 2) {
        // Prefixes now include the container.
        tagInfoCache = new Map();
        prefixHits = new Map();
      }
    }
    if (containerName && !knownContainers.includes(containerName)) {
      knownContainers = [...knownContainers, containerName].sort();
    }
  }

  function onTaggedBatch(lines: TaggedText[]) {
    for (const l of lines) {
      if (podStates[l.pod] === undefined || !containersByPod.get(l.pod)?.has(l.container)) {
        notePod(l.pod, l.container);
      }
    }
    buf.pushTagged(lines);
    searcher.appended(lines.map((l) => l.line));
    if (paused) {
      updateStatus();
      return;
    }
    schedule();
  }

  function onNotice(n: WorkloadNotice) {
    const who = `${n.pod}/${n.container}`;
    switch (n.kind) {
      case "started":
        notePod(n.pod, n.container);
        appendLog(`+ ${who} started`, "muted");
        break;
      case "ended":
      case "deleted":
        if (podStates[n.pod] !== undefined) podStates[n.pod] = "ended";
        appendLog(`- ${who} ${n.message}`, "muted");
        break;
      case "failed":
        appendLog(`! ${who}: ${n.message}`, "error-text");
        break;
      case "truncated":
        truncatedNote = n.skipped > 0 ? n.message : "";
        break;
    }
  }

  /** Rebuild the display from the buffer (filter change, resume). */
  function renderLogs() {
    const want = ++gen;
    // The query (or the prefixes it matches) may have changed.
    prefixHits = new Map();
    enqueue(() => renderNow(want));
  }

  async function renderNow(want: number) {
    if (want !== gen) return; // a newer rebuild is queued
    const from = buf.first();
    const to = buf.end();
    // Lines that come in meanwhile are shown by the next frame's update.
    shownEnd = to;
    const ctx = freshCtx();
    const out = await build(from, to, want, ctx);
    if (!out || want !== gen) return;
    ctxState = ctx;
    d.lines = out.lines;
    d.matches = out.matches;
    trimDisplay();
    currentId = -1;
    jumpedId = -1;
    rev++;
    updateStatus();
    followIfNeeded(true);
  }

  function resetLogs() {
    gen++;
    buf.clear();
    ctxState = freshCtx();
    shownEnd = buf.end();
    d.lines = [];
    d.matches = [];
    currentId = -1;
    jumpedId = -1;
    rev++;
    updateStatus();
  }

  function setPaused(value: boolean) {
    paused = value;
    if (!paused) renderLogs();
    else updateStatus();
  }

  function onLogEvent(e: LogEvent) {
    switch (e.type) {
      case "tagged":
        onTaggedBatch(e.data);
        break;
      case "notice":
        onNotice(e);
        break;
      case "error":
        streamFailed = true;
        appendLog(e.message, "error-text");
        break;
      case "done":
        // A previous run that could not be read has no end to mark.
        if (!(previous && streamFailed)) appendLog(previous ? "[end of the previous run]" : "[stream ended]", "muted");
        // The run ended or was read whole: its status has changed.
        void loadRun();
        break;
    }
  }

  async function startLogs() {
    resetLogs();
    setPaused(false);
    // Each tab owns its stream: stop the one it replaces (it counts towards
    // the backend's cap until then).
    const old = streaming ? streamId : null;
    streamId = ++streamCounter;
    streaming = true;
    if (old !== null) await api(cluster).cmdStopLogs(old).catch(() => {});
    podStates = {};
    containersByPod.clear();
    tagInfoCache = new Map();
    prefixHits = new Map();
    truncatedNote = "";
    void loadRun();
    streamFailed = false;
    quiet = false;
    clearTimeout(quietTimer);
    quietTimer = setTimeout(() => (quiet = true), QUIET_MS);
    const id = streamId;
    const onEvent = (channel = logChannel({
      lines: (lines) => id === streamId && onBatch(lines),
      event: (e) => id === streamId && onLogEvent(e),
      // Lets the backend send more (pod streams only; #397).
      ack: (bytes) => void sendAck(() => api(cluster).cmdLogAck(id, bytes)),
    }));
    try {
      if (workload) {
        await api(cluster).cmdStreamWorkloadLogs(
          workload.kind,
          workload.namespace,
          workload.name,
          {
            container: container || null,
            tailLines: tail === "all" ? null : Number(tail),
            sinceSeconds: since === "all" ? null : Number(since),
            timestamps,
          },
          streamId,
          onEvent,
        );
        return;
      }
      if (!pod) return;
      if (container === ALL_CONTAINERS) {
        // Merged by the workload tracker; previous logs are per container.
        previous = false;
        await api(cluster).cmdStreamPodAllLogs(
          pod.namespace,
          pod.name,
          {
            container: null,
            tailLines: tail === "all" ? null : Number(tail),
            sinceSeconds: since === "all" ? null : Number(since),
            timestamps,
          },
          streamId,
          onEvent,
        );
        return;
      }
      await api(cluster).cmdStreamPodLogs(
        pod.namespace,
        pod.name,
        container || null,
        previous,
        tail === "all" ? null : Number(tail),
        since === "all" ? null : Number(since),
        timestamps,
        streamId,
        onEvent,
      );
    } catch (e) {
      appendLog("Could not start log stream: " + e, "error-text");
    }
  }

  /** Read the status of the container shown, for which run it is (#493). */
  async function loadRun() {
    const token = ++runToken;
    if (!pod || isWorkload || container === ALL_CONTAINERS) {
      runContainer = undefined;
      return;
    }
    const name = container || containers.find((c) => !c.init)?.name;
    try {
      const d = await api(cluster).cmdGetResourceDetail(pod.resource, pod.namespace, pod.name);
      if (token !== runToken) return;
      runContainer = d.pod.containers.find((c) => c.name === name);
    } catch {
      // The stream reports what went wrong (pod gone, forbidden).
      if (token === runToken) runContainer = undefined;
    }
  }

  /** Previous on: a finished run, read once (nothing to follow). */
  async function onPreviousChange() {
    await tick();
    follow = !previous;
    if (previous && paused) paused = false;
    restart();
  }

  function showPrevious() {
    previous = true;
    onPreviousChange();
  }

  function togglePrevious() {
    previous = !previous;
    onPreviousChange();
  }

  /** The Follow / Pause control (#492). */
  async function onFollowClick() {
    if (paused) {
      follow = true;
      setPaused(false);
      await tick();
      list?.scrollToBottom();
    } else if (follow) {
      setPaused(true);
    } else {
      follow = true;
      await tick();
      list?.scrollToBottom();
    }
  }

  function onWindowPointer(e: PointerEvent) {
    if (optionsOpen && optionsEl && !optionsEl.contains(e.target as Node)) optionsOpen = false;
  }

  /** Escape in the menu or on its button closes it and gives the button focus. */
  function onOptionsKey(e: KeyboardEvent) {
    if (e.key === "Escape" && optionsOpen) {
      e.stopPropagation();
      optionsOpen = false;
      optionsButton?.focus();
    }
  }

  /** Tabbing (or clicking) out of the button and menu closes it. */
  function onOptionsFocusOut(e: FocusEvent) {
    const to = e.relatedTarget as Node | null;
    if (optionsOpen && to && optionsEl && !optionsEl.contains(to)) optionsOpen = false;
  }

  async function downloadLogs() {
    const name = container === ALL_CONTAINERS ? "all" : container || (workload ? "all" : "pod");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `${(workload ?? pod)?.name}_${name}${previous ? "_previous" : ""}_${stamp}.log`;
    // Typed just before: save what that search shows, not the one before it.
    if (filterTimer !== undefined) applySearch();
    await new Promise<void>((done) => enqueue(done));
    try {
      // Written by the backend: Blob/anchor downloads are not reliable in
      // Tauri's webviews, and a save dialog would need an extra plugin.
      // With a filter, an exclude or a pod picked: the lines shown (#339);
      // else the whole buffer (also what came in while paused).
      const narrowed = (searching && !highlightMode) || excluding || warnOnly || podFilter !== "";
      let texts: string[];
      let out: string[];
      if (narrowed) {
        const shown = d.lines.filter((l) => !l.cls || l.sep);
        texts = shown.filter((l) => !l.sep).map((l) => l.text);
        out = shown.map((l) => (l.prefix ? l.prefix + " " + l.text : l.text));
      } else {
        texts = buf.lines;
        out = buf.lines.map((l, i) => (buf.tagIds[i] ? tagInfo(buf.tagIds[i]).prefix + " " + l : l));
      }
      const header = logHeader({
        context: cluster,
        namespace: (workload ?? pod)?.namespace ?? "",
        pod: pod?.name,
        workload: workload ? { kind: workload.kind, name: workload.name } : undefined,
        container: container === ALL_CONTAINERS ? "" : container,
        previous,
        tail,
        since,
        search: { ...appliedSearch, text: searching ? appliedSearch.text : "" },
        highlight: highlightMode,
        exclude: excluding ? excludeText : "",
        contextLines,
        podFilter,
        warnOnly,
        saved: texts.length,
        buffered: buf.lines.length,
        texts,
        now: new Date(),
      });
      const path = await saveLogs(filename, header + out.join("\n") + "\n");
      savedPath = path;
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => (savedPath = ""), SAVED_NOTE_MS);
    } catch (e) {
      appendLog("Could not save logs: " + e, "error-text");
    }
  }

  /** Use what is in the search box with the toggles; an invalid regex keeps the last good query. */
  function applySearch(force = false) {
    clearTimeout(filterTimer);
    filterTimer = undefined;
    const q = compileQuery({ text: filterInput, regex, matchCase });
    // The exclude box uses the same toggles (#339).
    const x = compileQuery({ text: excludeInput, regex, matchCase });
    // An invalid one keeps the last good one.
    const before = JSON.stringify([query, exclude]);
    if (x.kind === "error") excludeError = `Invalid exclude regex: ${x.message}`;
    else {
      excludeError = "";
      exclude = x;
      excludeText = excludeInput;
    }
    if (q.kind === "error") searchError = `Invalid regex: ${q.message}`;
    else {
      searchError = "";
      query = q;
      appliedSearch = { text: filterInput, regex, matchCase };
    }
    if (force || JSON.stringify([query, exclude]) !== before) renderLogs();
    // Without a regex the worker is idle: drop it and its copy of the lines
    // (#397). The next regex search starts a new one.
    if (query.kind !== "regex" && exclude.kind !== "regex") searcher.stop();
  }

  // Typing is debounced: each search rebuilds the display from the buffer.
  function onFilterInput() {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => applySearch(), FILTER_DEBOUNCE_MS);
  }

  function toggle(which: "case" | "regex" | "mode") {
    if (which === "case") matchCase = !matchCase;
    else if (which === "regex") regex = !regex;
    else highlightMode = !highlightMode;
    applySearch(which === "mode");
  }

  /** The context select changed (bound value first). */
  async function onContextChange() {
    await tick();
    applySearch(true);
  }

  /** Index of the shown line with id `id`, or -1 (ids grow down the list). */
  function lineIndex(id: number): number {
    const lines = d.lines;
    let lo = 0;
    let hi = lines.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].id === id) return mid;
      if (lines[mid].id < id) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }

  /**
   * Where n / N start without a current match: just before the first line
   * in view going forward (so it counts), the last one in view going back.
   */
  function viewEdgeId(forward: boolean): number {
    if (!scrollEl) return -1;
    const top = scrollEl.getBoundingClientRect();
    let first = Infinity;
    let last = -1;
    for (const row of scrollEl.querySelectorAll<HTMLElement>(".vrow")) {
      const r = row.getBoundingClientRect();
      if (r.bottom <= top.top || r.top >= top.bottom) continue;
      const i = Number(row.dataset.index);
      first = Math.min(first, i);
      last = Math.max(last, i);
    }
    if (last < 0) return -1;
    return forward ? (d.lines[first]?.id ?? 0) - 1 : (d.lines[last]?.id ?? -1);
  }

  /** Go to the next / previous match (after the display has caught up). */
  function goMatch(forward: boolean) {
    // Enter right after typing: run the search first.
    if (filterTimer !== undefined) applySearch();
    enqueue(async () => {
      // Without a current match (or once it is trimmed off a busy stream):
      // from the lines in view.
      const cur = currentId >= 0 && indexOfId(d.matches, currentId) >= 0 ? currentId : -1;
      const pos = stepMatch(d.matches, cur, forward, cur < 0 ? viewEdgeId(forward) : -1);
      if (pos < 0) return;
      currentId = d.matches[pos];
      // Following would scroll the match out of view with the next lines (#272).
      follow = false;
      const index = lineIndex(currentId);
      await tick();
      list?.scrollToIndex(index, "center");
    });
  }

  function onSearchKey(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      goMatch(!e.shiftKey);
    }
  }

  /** n / N in the log output, like less and vim. */
  function onOutputKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || !searching) return;
    if (e.key === "n" || e.key === "N") {
      e.preventDefault();
      goMatch(e.key === "n");
    }
  }

  const textOf = (i: number) => (d.lines[i]?.cls ? undefined : d.lines[i]?.text);

  /** Scroll to the first shown line at or after the time in the box. */
  async function jumpToTime() {
    jumpNote = "";
    let latest = NaN;
    for (let i = d.lines.length - 1; i >= 0 && Number.isNaN(latest); i--) {
      const t = textOf(i);
      if (t !== undefined) latest = lineTime(t);
    }
    const target = parseJumpTime(jumpInput, latest, settings.current.time_zone);
    if (Number.isNaN(target)) {
      jumpNote = "Not a time: type HH:MM[:SS] or 2026-11-16 10:30";
      return;
    }
    const r = findTime(d.lines.length, textOf, target);
    if (r.kind === "no-times") {
      jumpNote = timestamps ? "No line here has a time" : "The lines have no time: turn on Timestamps";
      return;
    }
    if (r.kind === "after-last") jumpNote = "Nothing that late: at the newest line";
    else if (r.first) {
      const first = lineTime(d.lines[r.index].text);
      if (first > target + 1000) jumpNote = `Nothing that early: the oldest line is from ${dateTime(first, settings.current.time_zone)}`;
    }
    jumpedId = d.lines[r.index].id;
    await tick();
    list?.scrollToIndex(r.index, "start");
  }

  // Start streaming once the pod's containers are known (or failed to load).
  let started = false;
  /** The pod panel's "Logs" / "Previous logs" for one container (#496). */
  const ask = $derived(pod ? logAsk(cluster, pod.namespace, pod.name) : undefined);
  let askSeen = 0;
  $effect(() => {
    if (!ready || started) return;
    started = true;
    const a = untrack(() => (pod ? takeLogAsk(cluster, pod.namespace, pod.name) : undefined));
    // Workloads follow all containers by default.
    const firstMain = isWorkload ? undefined : containers.find((c) => !c.init);
    // An ask without a container (Shift+L in the table, #575): the first one.
    const asked = a ? a.container || (firstMain?.name ?? "") : "";
    if (a && containers.some((c) => c.name === asked)) {
      askSeen = a.seq;
      container = asked;
      previous = a.previous;
      follow = !previous;
    } else {
      container = firstMain?.name ?? "";
    }
    startLogs();
  });
  // An ask while the tab is open: switch to it.
  $effect(() => {
    const a = ask;
    if (!a || a.seq <= askSeen || !started) return;
    askSeen = a.seq;
    untrack(() => {
      if (pod) takeLogAsk(cluster, pod.namespace, pod.name);
      // No container named: the one the tab shows, else the first.
      const asked = a.container || container || (containers.find((c) => !c.init)?.name ?? "");
      if (!containers.some((c) => c.name === asked)) return;
      container = asked;
      previous = a.previous;
      void onPreviousChange();
    });
  });

  // The stream restarts when an option changes (but not for wrap/filter/follow).
  async function restart() {
    // `bind:` and `onchange` both run on change; wait for the bound value.
    await tick();
    if (started) startLogs();
  }

  async function renderSoon() {
    await tick();
    renderLogs();
  }

  async function toggleWrap() {
    await tick();
    followIfNeeded(true);
  }

  onDestroy(() => {
    cancelAnimationFrame(raf);
    clearTimeout(filterTimer);
    gen++;
    searcher.stop();
    // The channel's callback stays registered until the backend closes it;
    // it must not keep this tab's lines alive meanwhile (#397).
    if (channel) channel.onmessage = () => {};
    buf.clear();
    d.lines = [];
    d.matches = [];
    clearTimeout(savedTimer);
    clearTimeout(quietTimer);
    runToken++;
    const ownStream = streamId;
    streamId = ++streamCounter;
    // Stops this tab's stream only; the other tabs keep theirs.
    if (streaming) api(cluster).cmdStopLogs(ownStream).catch(() => {});
  });

  // While the Options menu is open it takes its own keys (Esc), like the
  // other menus: the app's shortcuts (Esc closes the panel) wait.
  $effect(() => {
    if (!optionsOpen) return;
    untrack(() => (keyboard.menus += 1));
    return () => {
      untrack(() => (keyboard.menus -= 1));
    };
  });

  // A tab that is shown again renders what arrived while it was hidden.
  $effect(() => {
    if (!hidden && shownEnd < buf.end() && !raf) raf = requestAnimationFrame(flush);
  });
</script>

<svelte:window onpointerdown={onWindowPointer} />

<!-- One toolbar row (#492), the only one above the lines (#616): the picks
     used all the time, which run is shown (#493), the search, Follow and
     Download. The rest is in Options; the tab's tooltip says what is tailed. -->
<div class="logs-toolbar" data-testid="log-toolbar">
  {#if isWorkload}
    <select class="mini" title="Pod" bind:value={podFilter} onchange={renderSoon}>
      <option value="">All pods ({podNames.length})</option>
      {#each podNames as p (p)}
        <option value={p}>{p}{podStates[p] === "ended" ? " (ended)" : ""}</option>
      {/each}
    </select>
    <select class="mini" title="Container" bind:value={container} onchange={restart}>
      <option value="">All containers</option>
      {#each knownContainers as c (c)}
        <option value={c}>{c}</option>
      {/each}
    </select>
  {:else}
    <select class="mini" title="Container" bind:value={container} onchange={restart}>
      {#if offerAllContainers(containers)}
        <option value={ALL_CONTAINERS}>All containers</option>
      {/if}
      {#each containers as c (c.name)}
        <option value={c.name}>{c.init ? `${c.name} (init)` : c.name}</option>
      {/each}
    </select>
    <button
      type="button"
      class="btn previous"
      class:active={previous}
      aria-pressed={previous}
      data-testid="log-previous"
      disabled={allContainers}
      title={allContainers
        ? "Pick one container to see its previous logs"
        : "The logs of the run before this one, e.g. the one that crashed"}
      onclick={togglePrevious}>Previous</button
    >
    {#if run}
      <!-- Which run the lines are from (#493): what changes what you read. -->
      <span class="run" class:past={previous} data-testid="log-run" title={run}>{run}</span>
    {/if}
  {/if}
  <input
    class="mini filter"
    class:invalid={searchError !== ""}
    type="search"
    placeholder={highlightMode ? "Find in logs…" : "Filter logs…"}
    aria-label={highlightMode ? "Find in logs" : "Filter logs"}
    aria-invalid={searchError !== "" ? "true" : undefined}
    title="Enter: next match, Shift+Enter: previous"
    spellcheck="false"
    autocomplete="off"
    bind:value={filterInput}
    oninput={onFilterInput}
    onkeydown={onSearchKey}
  />
  <button
    type="button"
    class="btn icon"
    class:active={matchCase}
    aria-pressed={matchCase}
    title="Match case"
    onclick={() => toggle("case")}>Aa</button
  >
  <button
    type="button"
    class="btn icon mono"
    class:active={regex}
    aria-pressed={regex}
    title="Regular expression"
    onclick={() => toggle("regex")}>.*</button
  >
  <button
    type="button"
    class="btn icon"
    class:active={highlightMode}
    aria-pressed={highlightMode}
    title="Highlight the matches and keep the other lines, instead of filtering"
    onclick={() => toggle("mode")}>Highlight</button
  >
  {#if searching}
    <span class="count" role="status" data-testid="log-match-count">{matchLabel}</span>
    <button
      type="button"
      class="btn icon"
      title="Previous match (Shift+Enter, or N in the log)"
      aria-label="Previous match"
      disabled={matchTotal === 0}
      onclick={() => goMatch(false)}>↑</button
    >
    <button
      type="button"
      class="btn icon"
      title="Next match (Enter, or n in the log)"
      aria-label="Next match"
      disabled={matchTotal === 0}
      onclick={() => goMatch(true)}>↓</button
    >
  {:else}
    <span class="count" role="status" data-testid="log-match-count"></span>
  {/if}
  {#if searchError}<span class="search-error" role="alert" data-testid="log-search-error" title={searchError}
      >{searchError}</span
    >{/if}
  {#if excludeError}<span class="search-error" role="alert" data-testid="log-exclude-error" title={excludeError}
      >{excludeError}</span
    >{/if}
  <span class="end">
    <span class="status muted" data-testid="log-status">{status}</span>
    {#if truncatedNote}<span class="warn" title="At most 20 containers are followed at once">{truncatedNote}</span>{/if}
    <span class="saved" role="status" data-testid="log-saved" title={savedPath || undefined}
      >{#if savedPath}Saved to {savedLabel(savedPath)}{/if}</span
    >
    <button
      type="button"
      class="btn follow"
      class:active={!previous && !paused && follow}
      class:paused
      aria-pressed={!previous && !paused && follow}
      data-testid="log-follow"
      disabled={previous}
      title={followTitle}
      onclick={onFollowClick}>{followLabel}</button
    >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <span class="options" bind:this={optionsEl} onkeydown={onOptionsKey} onfocusout={onOptionsFocusOut}>
      <button
        bind:this={optionsButton}
        type="button"
        class="btn"
        class:active={optionsOpen}
        aria-label="Log options"
        aria-expanded={optionsOpen}
        aria-haspopup="true"
        title={optionsSet > 0
          ? `Lines, time, timestamps, wrap, exclude, level, context, jump to time, clear (${optionsSet} changed)`
          : "Lines, time, timestamps, wrap, exclude, level, context, jump to time, clear"}
        onclick={() => (optionsOpen = !optionsOpen)}
        >Options{#if optionsSet > 0}<span class="dot" aria-hidden="true">{optionsSet}</span>{/if}<Icon
          name="chevronDown"
          size={13}
          class="chev"
        /></button
      >
      <!-- tabindex: a click on the menu's background keeps the focus in it. -->
      <div
        class="menu"
        class:open={optionsOpen}
        role="group"
        aria-label="Log options"
        data-testid="log-options"
        hidden={!optionsOpen}
        tabindex="-1"
      >
        <div class="menu-row">
          <span class="menu-label">Show</span>
          <select class="mini" title="Tail lines" bind:value={tail} onchange={restart}>
            <option value="100">100 lines</option>
            <option value="200">200 lines</option>
            <option value="1000">1000 lines</option>
            <option value="5000">5000 lines</option>
            <option value="all">All lines</option>
          </select>
          <select class="mini" title="Since" bind:value={since} onchange={restart}>
            <option value="all">All time</option>
            <option value="300">Last 5m</option>
            <option value="3600">Last 1h</option>
          </select>
        </div>
        <div class="menu-row">
          <span class="menu-label"></span>
          <label class="check" title="Show each line's time, as Kubernetes recorded it (needed to jump to a time)"
            ><input type="checkbox" bind:checked={timestamps} onchange={restart} /> Timestamps</label
          >
          <label class="check" title="Wrap long lines instead of scrolling sideways"
            ><input type="checkbox" bind:checked={wrap} onchange={toggleWrap} /> Wrap</label
          >
        </div>
        <div class="menu-row">
          <span class="menu-label">Exclude</span>
          <input
            class="mini exclude"
            class:invalid={excludeError !== ""}
            type="search"
            placeholder="Exclude…"
            aria-label="Exclude lines"
            aria-invalid={excludeError !== "" ? "true" : undefined}
            title="Hide the lines that match (like grep -v); uses the Aa and .* toggles"
            spellcheck="false"
            autocomplete="off"
            bind:value={excludeInput}
            oninput={onFilterInput}
          />
        </div>
        <div class="menu-row">
          <span class="menu-label">Level</span>
          <label
            class="check"
            title="Only the lines whose level (in JSON or logfmt) is warn, error or fatal; hides plain lines"
            ><input type="checkbox" bind:checked={warnOnly} onchange={renderSoon} /> Level ≥ warn</label
          >
        </div>
        <div class="menu-row">
          <span class="menu-label">Context</span>
          <select
            class="mini context"
            aria-label="Context lines"
            title={highlightMode
              ? "Context lines are for filtering: Highlight keeps every line"
              : "Lines of context before and after each match (like grep -C)"}
            disabled={highlightMode}
            bind:value={contextLines}
            onchange={onContextChange}
          >
            {#each CONTEXT_OPTIONS as n (n)}
              <option value={n}>{n === 0 ? "No context" : `Context ±${n}`}</option>
            {/each}
          </select>
        </div>
        <form
          class="menu-row"
          onsubmit={(e) => {
            e.preventDefault();
            jumpToTime();
          }}
        >
          <span class="menu-label">Jump</span>
          <input
            class="mini jump-input"
            type="text"
            placeholder="Jump to time"
            aria-label="Jump to time"
            title="HH:MM[:SS] ({zoneName(settings.current.time_zone)}) or 2026-11-16 10:30; needs lines with a time (Timestamps)"
            spellcheck="false"
            autocomplete="off"
            bind:value={jumpInput}
          />
          <button
            type="submit"
            class="btn icon"
            title="Jump to the first line at or after this time"
            disabled={jumpInput.trim() === ""}>Go</button
          >
        </form>
        {#if jumpNote}<div class="jump-note" role="status" data-testid="log-jump-note" title={jumpNote}>{jumpNote}</div>{/if}
        <div class="menu-row">
          <span class="menu-label"></span>
          <button type="button" class="btn" title="Empty the view; the stream goes on" onclick={resetLogs}>Clear</button>
        </div>
      </div>
    </span>
    <button
      type="button"
      class="btn"
      title="Save these logs, as the cluster sent them, to Downloads"
      onclick={downloadLogs}>Download</button
    >
  </span>
</div>
{#if offer}
  <div class="offer" data-testid="log-offer" role="status">
    This run has not logged anything yet.
    <button type="button" class="btn" onclick={showPrevious}
      >{offer.crashed ? "Show the run that crashed" : "Show the previous run"}</button
    >
  </div>
{/if}
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="output"
  data-testid="log-output"
  style:--line-height="{LINE_HEIGHT}px"
  tabindex="0"
  role="log"
  aria-label="Log lines (n / N: next / previous match)"
  onkeydown={onOutputKey}
>
  {#key wrap}
    <VirtualList
      bind:this={list}
      bind:scrollEl
      {count}
      rowHeight={LINE_HEIGHT}
      dynamic={wrap}
      scrollX={!wrap}
      overscan={20}
      getKey={keyOf}
    >
      {#snippet row(i)}
        {@const line = d.lines[i]}
        {#if line}
          <div
            class="line {line.cls ?? ''}"
            class:wrap
            class:current={line.id === currentId}
            class:jumped={line.id === jumpedId}
            class:context={line.context}
            class:lvl-error={line.level === "error"}
            class:lvl-warn={line.level === "warn"}
            data-level={line.level ?? undefined}
            data-testid="log-line"
          >
            {#if line.prefix}<span class="pod" style:color={line.color}
                >{#each segments(line.prefix, line.prefixHits) as seg}{#if seg.hit}<mark>{seg.text}</mark
                    >{:else}{seg.text}{/if}{/each}</span
              >{/if}{#each segments(line.text, line.hits) as seg}{#if seg.hit}<mark>{seg.text}</mark
                >{:else}{seg.text}{/if}{/each}
          </div>
        {/if}
      {/snippet}
    </VirtualList>
  {/key}
</div>

<style>
  /* One row at 1280 px (#492); it wraps rather than hide on a narrow window. */
  .logs-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 6px;
    padding: 5px 16px;
    font-size: 12px;
    border-top: 1px solid var(--border);
    min-width: 0;
  }
  /* Status, Follow, Options and Download at the far end. */
  .end {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
    min-width: 0;
    flex: 0 1 auto;
  }
  .end > :not(.saved) {
    flex-shrink: 0;
  }
  .status {
    white-space: nowrap;
    padding: 0 4px;
  }
  /* One line at most: it never wraps the toolbar or moves the log list. */
  .saved {
    min-width: 0;
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--green, var(--text-muted));
    font-size: 12px;
  }
  .saved:empty {
    display: none;
  }
  /* Which run is shown (#493), while it is not just the current one. */
  .run {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 340px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 1px 8px;
    border-radius: 10px;
    background: var(--bg-hover);
    color: var(--text);
    font-size: 11.5px;
  }
  .run.past {
    /* The text stays --text (AA in both themes); amber marks only the outline. */
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--amber) 70%, transparent);
  }
  .previous:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .follow {
    min-width: 78px;
  }
  .follow.paused {
    color: var(--amber);
    border-color: var(--amber);
  }
  .follow:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .options {
    position: relative;
  }
  .options > .btn {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .menu:focus {
    outline: none;
  }
  .dot {
    display: inline-block;
    margin-left: 5px;
    min-width: 15px;
    padding: 0 4px;
    border-radius: 8px;
    background: var(--accent);
    color: var(--on-accent);
    font-size: 10.5px;
    line-height: 15px;
    text-align: center;
  }
  /* Drops down over the log lines, at the right end. */
  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 300px;
    padding: 10px 12px;
    background: var(--bg-raised);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: var(--shadow-pop);
  }
  .menu[hidden] {
    display: none;
  }
  .menu-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .menu-label {
    flex: 0 0 56px;
    color: var(--text-muted);
  }
  /* The previous run, offered while the new one is silent (#493). */
  .offer {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 5px 16px;
    font-size: 12px;
    color: var(--text);
    background: var(--bg-hover);
    border-top: 1px solid var(--border);
  }
  .check {
    color: var(--text-muted);
    font-size: 12px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .mini {
    background: transparent;
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 3px 6px;
    font-size: 12px;
  }
  .mini option {
    background: var(--bg-raised);
  }
  /* A set width: an error next to it shrinks (with an ellipsis), not the box. */
  .filter {
    flex: 0 1 auto;
    width: clamp(140px, 24vw, 360px);
    min-width: 120px;
  }
  .exclude {
    flex: 1;
    min-width: 0;
  }
  .context {
    flex-shrink: 0;
  }
  .context:disabled {
    opacity: 0.45;
  }
  /* Context around a match (#339): dimmer than the matches themselves. */
  .line.context {
    color: #8b929b;
  }
  .mini:focus {
    outline: none;
    border-color: var(--accent);
  }
  .mini.invalid {
    border-color: var(--red);
  }
  .icon {
    padding: 2px 7px;
    line-height: 1.2;
    flex-shrink: 0;
  }
  .icon.mono {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  }
  .icon:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .count:empty {
    display: none;
  }
  .count {
    min-width: 72px;
    padding: 0 4px;
    color: var(--text-muted);
    white-space: nowrap;
    text-align: center;
    flex-shrink: 0;
  }
  .search-error {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--red);
  }
  .jump-note {
    color: var(--amber);
    padding-left: 64px;
    max-width: 360px;
  }
  .jump-input {
    width: 150px;
  }
  .output:focus {
    outline: none;
  }
  .output:focus-visible {
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .output {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 40px;
    background: #0d1013;
    color: #d6dae0;
    border-top: 1px solid var(--border);
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 12px;
    /* The log stays dark in both themes (app.css): the dark theme's colours.
       The 16 px gutter is each line's, so a level bar can sit at its edge. */
    --log-red: #f0646c;
    --log-amber: #efb550;
    --log-error-text: #ffabaf;
  }
  .line {
    box-sizing: border-box;
    padding-left: 16px;
    min-height: var(--line-height);
    line-height: var(--line-height);
    white-space: pre;
    width: max-content;
    min-width: 100%;
  }
  .line.wrap {
    white-space: pre-wrap;
    word-break: break-all;
    width: auto;
  }
  .line :global(mark),
  mark {
    background: #8a6d00;
    color: inherit;
    border-radius: 2px;
  }
  /* Error and warn lines of JSON and logfmt logs (#616): a bar at the edge. */
  .line.lvl-error {
    box-shadow: inset 2px 0 0 var(--log-red);
    color: var(--log-error-text);
  }
  .line.lvl-warn {
    box-shadow: inset 2px 0 0 var(--log-amber);
  }
  /* The current match (n / N) and the line "Jump to time" went to. */
  .line.current {
    background: rgba(209, 134, 22, 0.18);
  }
  .line.current mark {
    background: #d18616;
    color: #0d1013;
  }
  .line.jumped {
    box-shadow: inset 3px 0 0 var(--accent);
    background: rgba(79, 156, 247, 0.12);
  }
  .muted {
    color: var(--text-muted);
  }
  .line.muted {
    color: var(--text-muted);
  }
  .pod {
    margin-right: 8px;
    font-weight: 600;
  }
  .warn {
    color: var(--amber);
  }
  .line.error-text {
    color: var(--log-error-text);
  }
</style>
