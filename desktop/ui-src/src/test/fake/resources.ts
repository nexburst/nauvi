// Details, related objects, YAML, delete and apply (`commands/resources.rs`).
//
// A test can hold `cmd_get_resource_detail` answers back: set
// `window.__detailGate` to a promise, and they come once it settles.

import type { ApplyResult, DataEntries, ResourceKind, ResourceRef, ResourceRow } from "../../lib/bindings";
import { detail, makeRow, NO_POD } from "../fixtures/cluster";
import { NO_RELATED } from "../fixtures/related";
import { addRow, findRow, removeRow, rowKey, rowsOf } from "./state";
import type { AreaHandlers, FakeState } from "./state";

declare global {
  interface Window {
    __detailGate?: Promise<unknown>;
  }
}

/** `spec.replicas` of a workload whose Ready cell is "1/3"; -1 for others. */
function replicasOf(kind: ResourceKind, row: ResourceRow): number {
  const ready = row.cells[kind.columns.findIndex((c) => c.key === "ready")] ?? "";
  const scales = kind.actions.some((a) => a.id === "scale");
  return scales && ready.includes("/") ? Number(ready.split("/")[1]) : -1;
}

function detailOf(s: FakeState, resource: ResourceRef, namespace: string, name: string) {
  const { kind, row } = findRow(s, resource, namespace, name);
  const known = s.cluster.details[`${kind.id}|${row.key}`];
  if (known) return known;
  return detail(kind, namespace, name, {
    uid: `uid-${row.key}`,
    created: row.created,
    secret_keys: kind.resource.kind === "Secret" ? [{ key: "password", bytes: 7 }] : [],
    replicas: replicasOf(kind, row),
    pod: NO_POD,
  });
}

function defaultYaml(kind: ResourceKind, row: ResourceRow): string {
  const r = kind.resource;
  const lines = [
    `apiVersion: ${r.group ? `${r.group}/${r.version}` : r.version}`,
    `kind: ${r.kind}`,
    "metadata:",
    `  name: ${row.name}`,
  ];
  if (row.namespace) lines.push(`  namespace: ${row.namespace}`);
  if (r.kind === "Secret") lines.push("type: Opaque", "data:", "  password: <hidden>");
  return lines.join("\n") + "\n";
}

/**
 * A small stand-in for `apply_manifests`: documents split at `---`, the
 * identity read with regexes (block style, as the templates are written).
 */
function applyManifests(s: FakeState, yaml: string, namespace: string, dryRun: boolean, skipInvalid: boolean): ApplyResult[] {
  const { cluster } = s;
  const field = (doc: string, re: RegExp) => re.exec(doc)?.[1]?.trim() ?? "";
  const docs: { line: number; text: string }[] = [];
  let start = 1;
  let cur: string[] = [];
  yaml.split("\n").forEach((l, i) => {
    if (/^---(\s|$)/.test(l)) {
      docs.push({ line: start, text: cur.join("\n") });
      cur = [];
      start = i + 2;
    } else cur.push(l);
  });
  docs.push({ line: start, text: cur.join("\n") });
  const planned = docs
    .filter((d) => d.text.split("\n").some((l) => l.trim() && !l.trim().startsWith("#")))
    .map((d, i) => {
      const apiVersion = field(d.text, /^apiVersion:(.*)$/m);
      const kindName = field(d.text, /^kind:(.*)$/m);
      const name = field(d.text, /^ {2}name:(.*)$/m);
      const kind = cluster.kinds.find(
        (k) =>
          k.resource.kind === kindName &&
          (k.resource.group ? `${k.resource.group}/${k.resource.version}` : k.resource.version) === apiVersion,
      );
      const ns = kind?.resource.namespaced ? field(d.text, /^ {2}namespace:(.*)$/m) || namespace || "default" : "";
      const exists = kind ? rowsOf(s, kind).some((r) => r.key === rowKey(ns, name)) : false;
      const error = !kind
        ? `the cluster does not serve ${kindName} in ${apiVersion}`
        : (cluster.applyErrors[name] ?? "");
      const result: ApplyResult = {
        document: i + 1,
        line: d.line,
        api_version: apiVersion,
        kind: kindName,
        name,
        namespace: ns,
        status: error ? "failed" : exists ? "unchanged" : "created",
        message: error,
        takeovers: [],
      };
      return { result, kind };
    });
  const failed = planned.filter((p) => p.result.status === "failed").length;
  if (dryRun) return planned.map((p) => p.result);
  if (failed && !skipInvalid) {
    return planned.map((p) =>
      p.result.status === "failed"
        ? p.result
        : { ...p.result, status: "skipped" as const, message: `not applied: ${failed} document(s) failed validation` },
    );
  }
  for (const p of planned) {
    if (p.kind && p.result.status === "created") addRow(s, p.kind, makeRow(cluster.kinds, p.kind.id, p.result.namespace, p.result.name, {}, Math.floor(Date.now() / 1000)));
  }
  return planned.map((p) => p.result);
}

/** Set `metadata.resourceVersion` the way the server reports it (after name / namespace). */
function withResourceVersion(yaml: string, rv: number): string {
  const line = `  resourceVersion: "${rv}"\n`;
  if (/^ {2}resourceVersion: .*\n/m.test(yaml)) return yaml.replace(/^ {2}resourceVersion: .*\n/m, line);
  return yaml.replace(/^(metadata:\n {2}name: .*\n(?: {2}namespace: .*\n)?)/m, `$1${line}`);
}

/** `cmd_get_data_entries`: Secret values left out, like the backend. */
function dataEntries(s: FakeState, resource: ResourceRef, namespace: string, name: string): DataEntries {
  const { kind, row } = findRow(s, resource, namespace, name);
  const key = `${kind.id}|${row.key}`;
  const secret = resource.kind === "Secret";
  const d = s.cluster.data[key] ?? { immutable: false, entries: {} };
  return {
    resource_version: String(s.cluster.resourceVersions[key] ?? 1),
    immutable: d.immutable,
    entries: Object.entries(d.entries)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, e]) => ({
        key: k,
        field: e.field,
        bytes: e.binary ? Math.floor((e.value.replace(/=+$/, "").length * 3) / 4) : new TextEncoder().encode(e.value).length,
        binary: e.binary,
        value: secret ? "" : e.value,
        hidden: secret,
      })),
  };
}

export function resourcesHandlers(s: FakeState) {
  const { cluster } = s;
  return {
    cmdGetResourceDetail: async (resource, namespace, name) => {
      await window.__detailGate;
      return detailOf(s, resource, namespace, name);
    },
    cmdGetRelated: (resource, namespace, name) => {
      const { kind, row } = findRow(s, resource, namespace, name);
      // A copy, like real IPC: tests change the fixture in place.
      return structuredClone(cluster.related[`${kind.id}|${row.key}`] ?? NO_RELATED);
    },
    cmdGetResourceYaml: (resource, namespace, name, reveal) => {
      const { kind, row } = findRow(s, resource, namespace, name);
      const key = `${kind.id}|${row.key}`;
      const yaml = (reveal && cluster.revealedYaml[key]) || cluster.yaml[key] || defaultYaml(kind, row);
      // Raw UTF-8, like the backend (#115).
      return new TextEncoder().encode(withResourceVersion(yaml, cluster.resourceVersions[key] ?? 1)).buffer;
    },
    cmdApplyResourceYaml: (resource, namespace, name, yaml, resourceVersion, base, dryRun) => {
      const { kind, row } = findRow(s, resource, namespace, name);
      const key = `${kind.id}|${row.key}`;
      const current = String(cluster.resourceVersions[key] ?? 1);
      if (resourceVersion && resourceVersion !== current) {
        // Like the backend: with the loaded YAML, a newer version is merged
        // with the edit (#495).
        const write = base ? cluster.serverWrites[key] : undefined;
        if (!write) return { outcome: "conflict", resource_version: current, fields: [], reason: "" };
        if (typeof write === "object" && "conflict" in write) {
          return { outcome: "conflict", resource_version: current, fields: write.conflict, reason: "" };
        }
        if (typeof write === "object" && "reason" in write) {
          return { outcome: "conflict", resource_version: current, fields: [], reason: write.reason };
        }
        if (typeof write === "object") {
          const latest = withResourceVersion(cluster.yaml[key] || defaultYaml(kind, row), Number(current));
          return {
            outcome: "rebased",
            yaml: withResourceVersion(yaml, Number(current)),
            latest,
            resource_version: current,
            changed: write.changed,
          };
        }
      }
      // A dry run reports what the save would take over, without using it up.
      if (dryRun) return { outcome: "applied", takeovers: cluster.nextTakeovers };
      cluster.yaml[key] = yaml;
      cluster.resourceVersions[key] = Number(current) + 1;
      const took = cluster.nextTakeovers;
      cluster.nextTakeovers = [];
      return { outcome: "applied", takeovers: took };
    },
    cmdApplyManifests: (yaml, namespace, dryRun, skipInvalid) => applyManifests(s, yaml, namespace, dryRun, skipInvalid),
    cmdGetDataEntries: (resource, namespace, name) => dataEntries(s, resource, namespace, name),
    cmdRevealDataValue: (resource, namespace, name, key) => {
      const { kind, row } = findRow(s, resource, namespace, name);
      const e = cluster.data[`${kind.id}|${row.key}`]?.entries[key];
      if (!e) throw `the Secret has no key "${key}" any more`;
      return { value: e.value, binary: e.binary };
    },
    cmdPatchData: (resource, namespace, name, changes, resourceVersion) => {
      const { kind, row } = findRow(s, resource, namespace, name);
      const key = `${kind.id}|${row.key}`;
      const current = String(cluster.resourceVersions[key] ?? 1);
      if (resourceVersion && resourceVersion !== current) {
        return { outcome: "conflict", resource_version: current, fields: [], reason: "" };
      }
      const d = (cluster.data[key] ??= { immutable: false, entries: {} });
      for (const c of changes) {
        if (c.delete) delete d.entries[c.key];
        else d.entries[c.key] = { field: c.field, value: c.value, binary: c.encoding === "base64" };
      }
      cluster.resourceVersions[key] = Number(current) + 1;
      return { outcome: "applied", takeovers: [] };
    },
    cmdDeleteResource: (resource, namespace, name) => {
      const { kind, row } = findRow(s, resource, namespace, name);
      removeRow(s, kind, row.key);
      return null;
    },
    // A short stand-in for `nauvi describe`'s text.
    cmdDescribeResource: (resource, namespace, name) => {
      const d = detailOf(s, resource, namespace, name);
      const lines = [`Name:            ${d.name}`];
      if (d.namespace) lines.push(`Namespace:       ${d.namespace}`);
      lines.push(`Kind:            ${d.kind}`, `UID:             ${d.uid}`);
      return lines.join("\n") + "\n";
    },
  } satisfies AreaHandlers;
}
