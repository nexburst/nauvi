// The command palette's entries, built from the app's state each time it
// opens: commands, actions for the selected objects (#23's registry), kinds,
// namespaces, contexts and the objects of the current table.

import { replicasFromRow, targetLabel } from "../actions";
import type { PaletteItem } from "../palette";
import { HELM_VIEW } from "../helm";
import { HELM_CHARTS_VIEW } from "../helmCharts";
import { WORKLOADS_VIEW } from "../workloads";
import { APPLICATIONS_VIEW } from "../applications";
import { IMAGE_SECURITY_VIEW } from "../imageSecurity";
import { parseQuery, pushRecent, reasonsByItem, WINDOW_PREFIX } from "../palette";
import { deleteDenied, deniedActions } from "../access";
import { PORT_FORWARDS_VIEW } from "../forwards";
import { api, visibleCluster } from "../cluster";
import {
  app,
  canOpenDenied,
  currentKind,
  kinds,
  lastTable,
  openContextWindow,
  refresh,
  setView,
  switchContext,
  switchNamespace,
} from "./app.svelte";
import { requestAction } from "./actions.svelte";
import { openCreate } from "./create.svelte";
import { copyDescribe } from "./describe";
import { openDetail } from "./detail.svelte";
import { dockMenuFor } from "../dock";
import { dock, openDockTab, toggleDock } from "./dock.svelte";
import { activeTable, openHelp, openPalette, openSettings } from "./keyboard.svelte";
import { openLocalShell } from "./localShell";
import { askAiAvailable, openAskAi } from "./askAi.svelte";
import { whenDiscarded } from "./unsaved.svelte";
import { checkForUpdates } from "./updates.svelte";
import { CATALOG_VIEW, displayName, orderContexts } from "../catalog";
import { shownContexts } from "../hidden";
import { openClusterSettings } from "./catalog.svelte";
import { contextSettings, settings } from "./settings.svelte";
import { isMacPlatform, shortcutHint } from "../keys";
import type { Command } from "../keys";
import type { ResourceKind } from "../bindings";

/** Ids of recently run entries, newest first (this session). */
let recent: string[] = [];

export function recentIds(): string[] {
  return recent;
}

export function rememberPick(id: string) {
  recent = pushRecent(recent, id);
}

/** A command's first key, for the palette's hint (#592). */
function keyOf(command: Command): string {
  return shortcutHint(command, isMacPlatform(), settings.current.k9s_keys).split(" or ")[0];
}

export function paletteItems(): PaletteItem[] {
  const current = app.contexts.find((c) => c.current)?.name ?? "";
  const label = (id: string) => displayName({ name: id }, contextSettings(id));
  // Hidden ones are left out (ADR 0007), except the one shown.
  const listed = shownContexts(app.contexts, settings.current.hidden_contexts, [current]);
  const { pinned } = orderContexts(listed, settings.current.favourites);
  const items: PaletteItem[] = [
    // The hotbar (#78): pinned clusters first, a pick switches to them.
    ...pinned.map(
      (c): PaletteItem => ({
        id: `pin:${c.name}`,
        group: "Pinned",
        label: label(c.name),
        detail: c.current ? "current" : c.server || undefined,
        terms: [c.name, c.context],
        complete: label(c.name),
        run: () => whenDiscarded(() => void switchContext(c.name)),
      }),
    ),
    {
      id: "cmd:catalog",
      group: "Command",
      label: "Go to Cluster catalog",
      terms: ["clusters", "kubeconfig", "contexts", "hotbar", "add"],
      run: () => setView(CATALOG_VIEW),
    },
    { id: "cmd:create", group: "Command", label: "Create resource…", terms: ["new", "apply", "yaml"], run: openCreate },
    { id: "cmd:overview", group: "Command", label: "Go to Overview", keys: "1", run: () => setView("overview") },
    {
      id: "cmd:workloads",
      group: "Command",
      label: "Go to Workloads overview",
      terms: ["status", "deployments", "problems"],
      run: () => setView(WORKLOADS_VIEW),
    },
    {
      id: "cmd:applications",
      group: "Command",
      label: "Go to Applications",
      terms: ["apps", "instance", "labels", "releases"],
      run: () => setView(APPLICATIONS_VIEW),
    },
    { id: "cmd:helm", group: "Command", label: "Go to Helm releases", run: () => setView(HELM_VIEW) },
    {
      id: "cmd:helm-charts",
      group: "Command",
      label: "Go to Helm charts",
      terms: ["install", "repositories", "repo"],
      run: () => setView(HELM_CHARTS_VIEW),
    },
    {
      id: "cmd:port-forwards",
      group: "Command",
      label: "Go to Port Forwards",
      terms: ["forward", "tunnel"],
      run: () => setView(PORT_FORWARDS_VIEW),
    },
    {
      id: "cmd:image-security",
      group: "Command",
      label: "Go to Image security",
      terms: ["vulnerabilities", "cve", "trivy", "scan"],
      run: () => setView(IMAGE_SECURITY_VIEW),
    },
    { id: "cmd:refresh", group: "Command", label: "Refresh", terms: ["reload"], keys: keyOf("refresh"), run: refresh },
    {
      id: "cmd:help",
      group: "Command",
      label: "Keyboard shortcuts",
      terms: ["help", "keys"],
      keys: keyOf("help"),
      run: openHelp,
    },
    {
      id: "cmd:settings",
      group: "Command",
      label: "Settings…",
      terms: ["preferences", "theme", "options"],
      keys: keyOf("settings"),
      run: openSettings,
    },
    {
      id: "cmd:check-updates",
      group: "Command",
      label: "Check for updates",
      terms: ["update", "upgrade", "version", "release"],
      run: () => void checkForUpdates(false, true),
    },
    {
      id: "cmd:local-shell",
      group: "Command",
      label: "New local terminal",
      detail: "kubectl at this context and namespace",
      terms: ["shell", "terminal", "kubectl", "console", "local"],
      keys: keyOf("newLocalShell"),
      run: openLocalShell,
    },
    // Ask AI (#376): always listed, so it can say what to install.
    {
      id: "cmd:ask-ai",
      group: "Command",
      label: "Ask AI…",
      detail: "your AI CLI in a terminal, with the nauvi skill",
      terms: ["ai", "assistant", "claude", "codex", "gemini", "agent", "skill", "llm"],
      run: () => openAskAi(),
    },
  ];
  if (current) {
    items.push({
      id: "cmd:cluster-settings",
      group: "Command",
      label: "Cluster settings…",
      detail: label(current),
      terms: ["display name", "colour", "color", "default namespace", "prometheus", "working directory"],
      run: () => openClusterSettings(current),
    });
  }
  if (app.contexts.length > 0) {
    items.push({
      id: "cmd:new-window",
      group: "Command",
      label: "Open context in new window…",
      terms: ["window", "cluster", "context"],
      // After this palette has closed, open it again on the contexts.
      run: () => setTimeout(() => openPalette(WINDOW_PREFIX)),
    });
  }
  if (dock.tabs.length > 0) {
    items.push({
      id: "cmd:dock",
      group: "Command",
      label: dock.expanded ? "Hide the dock" : "Show the dock",
      terms: ["dock", "logs", "terminal", "panel"],
      keys: keyOf("toggleDock"),
      run: toggleDock,
    });
  }

  const table = activeTable();
  if (table) {
    const kind = table.kind;
    const { targets, row } = table.actionTargets();
    if (targets.length > 1) {
      const del = kind.actions.find((a) => a.id === "delete");
      if (del) {
        items.push({
          id: "action:delete",
          group: "Action",
          label: `Delete ${targets.length} selected…`,
          detail: kind.label,
          access: "delete",
          run: () => requestAction(kind, targets, del),
        });
      }
    } else if (targets.length === 1) {
      const t = targets[0];
      for (const d of dockMenuFor(kind.resource, t.namespace, t.name)) {
        items.push({
          id: `dock:${d.label}`,
          group: "Action",
          label: d.label,
          detail: targetLabel(t),
          terms: d.label === "Shell" ? ["terminal", "exec"] : ["tail"],
          access: d.label === "Shell" ? "shell" : "logs",
          run: () => openDockTab(d.spec),
        });
      }
      // The panel is nauvi's describe (#513); the text is for those who want it.
      const ref = { resource: kind.resource, namespace: t.namespace, name: t.name };
      items.push(
        {
          id: "action:describe",
          group: "Action",
          label: "Describe",
          detail: targetLabel(t),
          terms: ["details", "kubectl describe", "inspect", "panel"],
          run: () => openDetail(ref),
        },
        {
          id: "action:copy-describe",
          group: "Action",
          label: "Copy kubectl describe",
          detail: targetLabel(t),
          terms: ["describe", "clipboard", "text"],
          run: () => void copyDescribe(ref.resource, ref.namespace, ref.name),
        },
      );
      const keys = kind.columns.map((c) => c.key);
      for (const a of kind.actions) {
        items.push({
          id: `action:${a.id}`,
          group: "Action",
          label: a.label,
          detail: targetLabel(targets[0]),
          access: a.id,
          run: () => requestAction(kind, targets, a, replicasFromRow(row ?? undefined, keys)),
        });
      }
      // Ask AI about the focused row (#376).
      if (askAiAvailable()) {
        items.push({
          id: "action:ask-ai",
          group: "Action",
          label: "Ask AI about this…",
          detail: targetLabel(t),
          terms: ["ai", "assistant", "claude", "codex", "gemini", "agent"],
          run: () => openAskAi({ namespace: t.namespace, kind: kind.resource.kind, name: t.name }),
        });
      }
    }
  }

  for (const k of kinds.all) {
    if (kinds.denied.has(k.id) && !canOpenDenied(k)) continue;
    items.push({
      id: `kind:${k.id}`,
      group: "Kind",
      label: k.label,
      detail: k.resource.group || undefined,
      terms: [k.resource.plural, k.resource.kind, ...k.short_names],
      complete: k.resource.plural,
      run: () => setView(k.id),
    });
  }

  // Picking a namespace shows only that one (the toolbar control adds more).
  const namespaces = app.namespacesForbidden ? app.knownNamespaces : app.namespaces.map((n) => n.name);
  items.push({
    id: "ns:",
    group: "Namespace",
    label: "All namespaces",
    detail: app.selectedNamespaces.length === 0 ? "current" : undefined,
    run: () => switchNamespace(""),
  });
  for (const ns of namespaces) {
    items.push({
      id: `ns:${ns}`,
      group: "Namespace",
      label: ns,
      detail: app.selectedNamespaces.includes(ns) ? "current" : undefined,
      complete: ns,
      run: () => switchNamespace(ns),
    });
  }

  for (const c of listed) {
    const name = label(c.name);
    items.push({
      id: `ctx:${c.name}`,
      group: "Context",
      label: name,
      detail: c.current ? "current" : undefined,
      terms: [c.name, c.context, c.server],
      complete: name,
      run: () => whenDiscarded(() => void switchContext(c.name)),
    });
    items.push({
      id: `win:${c.name}`,
      group: "Window",
      label: `Open ${name} in new window`,
      terms: [name, c.name],
      complete: name,
      run: () => void openContextWindow(c.name),
    });
  }

  if (table) {
    const kind = table.kind;
    for (const r of table.rows()) {
      items.push({
        id: `obj:${kind.id}:${r.key}`,
        group: "Object",
        label: `${kind.resource.plural}/${r.name}`,
        detail: r.namespace || undefined,
        terms: [r.name, `describe ${r.name}`],
        run: () => openDetail({ resource: kind.resource, namespace: r.namespace, name: r.name }),
      });
    }
  }
  return items;
}

/**
 * "Search pods for …" and the same for the kind last shown (#617): opens
 * that table in all namespaces with the filter set to the query.
 */
export function searchItems(raw: string): PaletteItem[] {
  const { scope, text } = parseQuery(raw);
  if (scope !== "all" || !text) return [];
  const openable = (k: ResourceKind | undefined): k is ResourceKind =>
    !!k && (!kinds.denied.has(k.id) || canOpenDenied(k));
  const pods = kinds.all.find((k) => k.resource.group === "" && k.resource.plural === "pods");
  const lastId = currentKind()?.id ?? lastTable.view;
  const last = kinds.all.find((k) => k.id === lastId);
  const out: ResourceKind[] = [];
  if (openable(pods)) out.push(pods);
  if (openable(last) && last.id !== pods?.id) out.push(last);
  return out.map(
    (k): PaletteItem => ({
      id: `search:${k.id}`,
      group: "Search",
      label: `Search ${k.label.toLowerCase()} for "${text}"`,
      detail: "all namespaces",
      run: () =>
        whenDiscarded(async () => {
          // All namespaces only where the user may list them there (RBAC):
          // otherwise search the namespaces shown now.
          if (await canListEverywhere(k)) switchNamespace("");
          setView(k.id);
          app.search = text;
        }),
    }),
  );
}

/** Whether `k` may be listed across all namespaces. Best effort: yes if
 *  the check fails. */
async function canListEverywhere(k: ResourceKind): Promise<boolean> {
  if (!k.resource.namespaced) return true;
  if (app.selectedNamespaces.length === 0) return !kinds.denied.has(k.id);
  try {
    const [a] = await api(visibleCluster()).cmdCheckAccess([k.resource], null);
    return a?.allowed ?? true;
  } catch {
    return true;
  }
}

/** Why each of `items`' actions is refused, by item id (#349): the same
 *  access check as the row menu and the bulk bar, for the active table's
 *  selection or focused row. Empty until it answers, or if it fails. */
export async function paletteAccess(items: PaletteItem[]): Promise<Map<string, string>> {
  const table = activeTable();
  const gated = items.filter((it) => it.access);
  if (!table || gated.length === 0) return new Map();
  const { targets } = table.actionTargets();
  const resource = table.kind.resource;
  if (targets.length > 1) {
    const reason = await deleteDenied(resource, targets);
    return reasonsByItem(gated, new Map(reason ? [["delete", reason]] : []));
  }
  if (targets.length !== 1) return new Map();
  const ids = [...new Set(gated.map((it) => it.access!))];
  return reasonsByItem(gated, await deniedActions(resource, targets[0].namespace, ids));
}
