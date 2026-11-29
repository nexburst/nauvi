import type { ActionDef, ActionId, DrainEvent, ResourceRef } from "./bindings";
import type { Row } from "./columns";

/** One object an action is applied to. */
export interface ActionTarget {
  /** Empty for cluster-scoped kinds. */
  namespace: string;
  name: string;
}

/** How many names a confirmation lists before saying "and N more". */
const LISTED = 8;

export function targetLabel(t: ActionTarget): string {
  return t.namespace ? `${t.namespace}/${t.name}` : t.name;
}

/** A readable list of the exact objects: names, then "and N more". */
export function listTargets(targets: ActionTarget[]): string[] {
  const names = targets.slice(0, LISTED).map(targetLabel);
  if (targets.length > LISTED) names.push(`…and ${targets.length - LISTED} more`);
  return names;
}

/**
 * An action needs a dialog if it is destructive or asks for input, and
 * whenever it hits several objects at once.
 */
export function needsDialog(action: ActionDef, targets: ActionTarget[]): boolean {
  // A restart replaces every pod of the workload: it asks first, the same
  // from the menu, the panel and Shift+R (#494).
  return action.destructive || action.input !== "none" || targets.length > 1 || action.id === "restart";
}

/** Scaling to 0 stops the workload, so it reads as destructive. */
export function isDestructive(action: ActionDef, replicas: number): boolean {
  return action.destructive || (action.id === "scale" && replicas === 0);
}

const VERB: Record<ActionId, string> = {
  delete: "Delete",
  forceDelete: "Force delete",
  scale: "Scale",
  restart: "Restart",
  cordon: "Cordon",
  uncordon: "Uncordon",
  drain: "Drain",
  trigger: "Trigger",
  suspend: "Suspend",
  resume: "Resume",
  portForward: "Port forward",
  debug: "Debug",
  nodeShell: "Shell",
  attach: "Attach",
  evict: "Evict",
};

export interface Copy {
  title: string;
  /** The sentence above the list of objects. */
  lead: string;
  /** Warning shown under the list, if any. */
  warning: string;
  /** Text of the confirm button. */
  button: string;
}

/** The wording of the confirmation: names the kind, the count and the effect. */
export function confirmCopy(action: ActionDef, kind: string, count: number, replicas: number): Copy {
  const noun = count === 1 ? kind : `${count} ${kind}s`;
  const verb = VERB[action.id];
  switch (action.id) {
    case "delete":
      return {
        title: `Delete ${noun}`,
        lead: count === 1 ? `This permanently deletes the ${kind}:` : `This permanently deletes ${count} ${kind}s:`,
        warning: "",
        button: count === 1 ? "Delete" : `Delete ${count}`,
      };
    case "forceDelete":
      return {
        title: `Force delete ${noun}`,
        lead: "This removes the pod from the API immediately, with a grace period of 0:",
        warning:
          "Its containers may keep running on the node, and a StatefulSet pod may be replaced while the old one is still alive. Use this only for pods stuck terminating.",
        button: "Force delete",
      };
    case "evict":
      return {
        title: `Evict ${noun}`,
        lead: "This asks the API server to evict the pod, as a node drain does:",
        warning:
          "A PodDisruptionBudget that would be violated blocks the eviction. A pod without a controller is not recreated.",
        button: "Evict",
      };
    case "drain":
      return {
        title: `Drain ${noun}`,
        lead: "This cordons the node, then evicts its pods (DaemonSet and mirror pods are left alone):",
        warning:
          "Pods without a controller are not recreated elsewhere. Evictions blocked by a PodDisruptionBudget are retried until the timeout.",
        button: "Drain",
      };
    case "scale":
      return {
        title: `Scale ${noun}`,
        lead: "Set the number of replicas of:",
        warning: replicas === 0 ? "Scaling to 0 stops every pod of this workload until it is scaled up again." : "",
        button: replicas === 0 ? "Scale to 0" : `Scale to ${replicas}`,
      };
    default:
      return { title: `${verb} ${noun}`, lead: `${verb}:`, warning: "", button: verb };
  }
}

/** "3/5" in a workload's ready column: the desired count is the second number. */
export function replicasFromRow(row: Row | undefined, columnKeys: string[]): number {
  const i = columnKeys.indexOf("ready");
  const m = i >= 0 ? /^(\d+)\/(\d+)$/.exec(row?.cells[i] ?? "") : null;
  return m ? Number(m[2]) : 1;
}

/** One progress line of a drain, in plain words. */
export function drainLine(ev: DrainEvent): string {
  switch (ev.type) {
    case "cordoned":
      return `Node ${ev.node} cordoned`;
    case "planned": {
      const extra = ev.unmanaged > 0 ? ` (${ev.unmanaged} without a controller will not be recreated)` : "";
      return `${ev.to_evict} pods to evict, ${ev.skipped} skipped${extra}`;
    }
    case "evicted":
      return `Evicted ${ev.namespace}/${ev.name}`;
    case "waitingOnPdb":
      return `${ev.namespace}/${ev.name}: blocked by a PodDisruptionBudget, retrying`;
    case "failed":
      return `${ev.namespace}/${ev.name}: failed. ${ev.error}`;
  }
}

export function sameResource(a: ResourceRef, b: ResourceRef): boolean {
  return a.group === b.group && a.version === b.version && a.kind === b.kind && a.plural === b.plural;
}

/** What a detail panel action is checked and drawn as: an ActionId, or
 *  one of the panel's own entries. */
export type PanelActionId = ActionId | "logs" | "shell" | "edit" | "link" | "askAi" | "addToAskAi";

/** The row menu's groups (#607), in order: what opens a tab, what changes
 *  the object, what goes to an AI, and the destructive ones last. */
export type PanelGroup = "open" | "change" | "ai" | "danger";

/** One action of the detail panel's header (#218, #615). */
export type PanelAction<Spec> = {
  id: PanelActionId;
  /** The row menu's label: the button's accessible name. */
  label: string;
  /** The tooltip: the label without its "…". */
  tip: string;
  danger: boolean;
  group: PanelGroup;
} & (
  | { run: "dock"; spec: Spec }
  | { run: "edit" }
  | { run: "link" }
  | { run: "askAi" }
  | { run: "addToAskAi" }
  | { run: "action"; action: ActionDef }
);

/** Registry actions that open a tab, as in the row menu. */
const OPENS: ReadonlySet<ActionId> = new Set(["nodeShell", "attach", "debug"]);

/**
 * The detail panel's actions, in the row menu's order and groups (#607):
 * the dock entries (Logs, Shell) and the registry actions that open a tab,
 * Edit YAML and the other changes, Ask AI and Add to Ask AI (`askAi`: when
 * an AI CLI is found and the context is not read-only) and Copy link
 * (#299), then the destructive ones.
 */
export function panelActions<Spec>(
  dock: { label: string; spec: Spec }[],
  actions: ActionDef[],
  askAi = false,
): PanelAction<Spec>[] {
  const fromRegistry = (a: ActionDef, group: PanelGroup): PanelAction<Spec> => ({
    id: a.id,
    label: a.label,
    tip: a.label.replace("…", ""),
    danger: a.destructive,
    group,
    run: "action",
    action: a,
  });
  const opens = (a: ActionDef) => OPENS.has(a.id) && !a.destructive;
  const ai: PanelAction<Spec>[] = askAi
    ? [
        { id: "askAi", label: "Ask AI about this…", tip: "Ask AI about this", danger: false, group: "ai", run: "askAi" },
        // Into the AI context list (#608), to ask about several together.
        {
          id: "addToAskAi",
          label: "Add to Ask AI",
          tip: "Add to the Ask AI list",
          danger: false,
          group: "ai",
          run: "addToAskAi",
        },
      ]
    : [];
  return [
    ...dock.map(
      (d): PanelAction<Spec> => ({
        id: d.label === "Shell" ? "shell" : "logs",
        label: d.label,
        tip: d.label,
        danger: false,
        group: "open",
        run: "dock",
        spec: d.spec,
      }),
    ),
    ...actions.filter(opens).map((a) => fromRegistry(a, "open")),
    { id: "edit", label: "Edit YAML", tip: "Edit YAML", danger: false, group: "change", run: "edit" },
    ...actions.filter((a) => !opens(a) && !a.destructive).map((a) => fromRegistry(a, "change")),
    ...ai,
    { id: "link", label: "Copy link", tip: "Copy link", danger: false, group: "ai", run: "link" },
    ...actions.filter((a) => a.destructive).map((a) => fromRegistry(a, "danger")),
  ];
}

/** How many labelled buttons the action bar holds before More (#615). */
export const BAR_BUTTONS = 4;

/** The everyday actions, which get a button first: the tabs that open
 *  (Logs, a pod's or a node's Shell) and Edit YAML. */
const EVERYDAY: ReadonlySet<PanelActionId> = new Set(["logs", "shell", "nodeShell", "edit"]);

/**
 * Splits the panel's actions into the bar's labelled buttons and the More
 * menu (#615): up to `max` buttons, never a destructive one. The everyday
 * actions first, then the kind's first change (Scale…, Rollout restart,
 * Cordon), with Ask AI the last button when it is offered. The rest goes
 * in More, in menu order. `drop` takes that many buttons off before Ask AI,
 * for a panel too narrow for them all.
 */
export function splitBar<Spec>(
  list: PanelAction<Spec>[],
  max = BAR_BUTTONS,
  drop = 0,
): { bar: PanelAction<Spec>[]; more: PanelAction<Spec>[] } {
  const ask = list.find((a) => a.id === "askAi");
  const firstChange = list.find((a) => a.group === "change" && a.run === "action");
  const candidates = [...list.filter((a) => EVERYDAY.has(a.id)), ...(firstChange ? [firstChange] : [])];
  const room = Math.max(0, max - (ask ? 1 : 0) - drop);
  const buttons = candidates.slice(0, room);
  if (ask) buttons.push(ask);
  const picked = new Set(buttons);
  return { bar: buttons, more: list.filter((a) => !picked.has(a)) };
}

