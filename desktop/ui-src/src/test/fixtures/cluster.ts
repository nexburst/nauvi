// The default in-memory cluster of the fake backend. Plain data: tests change
// it through `window.__fake.cluster` (or `window.__fakeInit`, before the app
// mounts) instead of adding special cases to the fake.

import type {
  Application,
  ColumnKind,
  ContainerImage,
  DataField,
  FieldTakeover,
  ClusterForward,
  ForwardInfo,
  MetricsSnapshot,
  NamespaceInfo,
  NodeShellPod,
  Overview_Serialize,
  ContainerDetail,
  PodExtras,
  ProblemPod,
  Related,
  ResourceDetail,
  ResourceKind,
  ResourceRow,
  ServicePortInfo,
  StateInfo,
  TagReport,
} from "../../lib/bindings";
import { defaultSettings } from "../../lib/settings";
import type { Settings } from "../../lib/settings";
import { DISCOVERED } from "./discover";
import { relatedFixtures } from "./related";
import { defaultApplications } from "./applications";
import { defaultHelm } from "./helm";
import type { FakeHelm } from "./helm";
import { noAddons } from "./metricsAddons";
import type { FakeMetricsAddons } from "./metricsAddons";
import { NO_PROMETHEUS, sparkFixtures, usageFixtures } from "./usage";
import type { FakePrometheus, UsageFixture } from "./usage";
import { upToDate } from "./updates";
import { defaultCatalog } from "./catalog";
import { problemGroups } from "./overview";
import type { FakeCatalog, FakeContext } from "./catalog";
import type { FakeUpdate } from "./updates";

/** One Secret or ConfigMap's data: values as text, or base64 if `binary`. */
export interface FakeData {
  immutable: boolean;
  entries: Record<string, { field: DataField; value: string; binary: boolean }>;
}

export interface FakeCluster {
  /** The catalog's contexts; fields left out get defaults (`fixtures/catalog.ts`). */
  contexts: FakeContext[];
  /**
   * What another cluster serves instead (ADR 0007), by cluster id: the
   * calls that name it get these rows, namespaces and kinds. Left out:
   * every cluster serves the same.
   */
  byCluster?: Record<string, Partial<Pick<FakeCluster, "rows" | "namespaces" | "kinds">>>;
  /** Kubeconfig sources and status checks (#78). */
  catalog: FakeCatalog;
  /** `null`: listing namespaces is forbidden (a namespace-scoped user). */
  namespaces: NamespaceInfo[] | null;
  /** What `cmd_default_namespace` returns (`null` = all namespaces). */
  defaultNamespace: string | null;
  /** What `cmd_server_version` returns; `""`: it fails, like a cluster that does not say. */
  serverVersion: string;
  /** What `cmd_discover` returns. */
  kinds: ResourceKind[];
  /** Kind ids `cmd_check_access` denies, in every scope. */
  denied: string[];
  /**
   * Kind ids denied across all namespaces only: `cmd_check_access` denies
   * them without a namespace, and their watches end with a 403 there.
   */
  deniedClusterWide: string[];
  /** Namespaces whose watches end with a 403 (`forbidden`). */
  deniedNamespaces: string[];
  /** Rows by kind id; watches serve these. */
  rows: Record<string, ResourceRow[]>;
  /** Details by `kindId|rowKey`; other objects get a generated one. */
  details: Record<string, ResourceDetail>;
  /** YAML by `kindId|rowKey`; missing objects get a generated manifest. */
  yaml: Record<string, string>;
  /** Secret YAML with values, by `kindId|rowKey` (`reveal: true`). */
  revealedYaml: Record<string, string>;
  /** Returned (once) by the next `cmd_apply_resource_yaml`. */
  nextTakeovers: FieldTakeover[];
  /** `metadata.resourceVersion` by `kindId|rowKey` (default 1); a save bumps it. Bump it to
   *  simulate a write by someone else. */
  resourceVersions: Record<string, number>;
  /** What the write by someone else (a bumped resourceVersion) changed, by
   *  `kindId|rowKey` (#495): nothing (status only: the save goes through),
   *  other fields (`changed`: the edit comes back re-applied) or the same
   *  fields as the edit (`conflict`), or not the same object any more
   *  (`reason`). Without an entry it is a conflict
   *  whose fields are not known. */
  serverWrites: Record<string, { changed: string[] } | { conflict: string[] } | { reason: string } | "status">;
  /** Secret and ConfigMap data by `kindId|rowKey` (`cmd_get_data_entries`, #224). */
  data: Record<string, FakeData>;
  /** `cmd_bulk_delete` fails these row keys with the given reason. */
  bulkErrors: Record<string, string>;
  /** `cmd_run_action` refuses to evict these pod row keys, with the given reason (a PDB block, #300). */
  evictErrors: Record<string, string>;
  /** `cmd_check_actions` refuses these action ids ("logs", "shell", "edit" or an ActionId), with the given reason;
   *  a key `<namespace>/<id>` refuses the action in that namespace only. */
  deniedActions: Record<string, string>;
  /** `cmd_check_actions` answers after this long (ms), to switch cluster meanwhile (#349). */
  checkActionsDelayMs: number;
  /** What `cmd_get_related` returns, by `kindId|rowKey` (default: nothing related). */
  related: Record<string, Related>;
  /** `cmd_apply_manifests` rejects objects with these names (dry run included), with the given reason. */
  applyErrors: Record<string, string>;
  /** Running port-forwards (`cmd_portforward_*`); change a status to simulate errors. */
  forwards: ForwardInfo[];
  /** Saved ids of forwards another window runs (`cmd_portforward_elsewhere`). */
  forwardsElsewhere: string[];
  /** Forwards running on the window's other clusters (`cmd_portforward_list_all`). */
  backgroundForwards: ClusterForward[];
  /** `cmd_cluster_health` fails with this (`""`: the API server answers). */
  healthError: string;
  /** `cmd_cluster_connect` of a cluster fails with these, one per attempt,
   *  and reports each like the backend (`ClusterConnectProblem`, #680). */
  connectFailures: Record<string, string[]>;
  /** `cmd_service_ports`, by `namespace/name`. */
  servicePorts: Record<string, ServicePortInfo[]>;
  /** `cmd_debug_start` fails with this after its first progress line. */
  debugError: string;
  /** `cmd_attach_start` fails with this (no stdin, not running, forbidden). */
  attachError: string;
  /** `cmd_node_shell_start` fails with this after its first progress line. */
  nodeShellError: string;
  /** Node shell pods `cmd_node_shell_leftovers` finds. */
  nodeShellLeftovers: NodeShellPod[];
  overview: Overview_Serialize;
  metrics: MetricsSnapshot;
  /** What the Applications feed groups (`cmd_applications_start`). */
  applications: Application[];
  /** Helm releases (`cmd_helm_*`). */
  helm: FakeHelm;
  /**
   * What `cmd_get_settings` returns. The fake keeps changes in
   * sessionStorage, so they survive a page reload (an app restart).
   */
  settings: Settings;
  /** The metrics-server history `cmd_usage_history` returns, by `pods|namespace/name` or `nodes|name` (default: no history). */
  usage: Record<string, UsageFixture>;
  /** The context's Prometheus (#47 phase 2); none by default. */
  prometheus: FakePrometheus;
  /** One-click metrics (#225): RBAC refusals and installs. */
  metricsAddons: FakeMetricsAddons;
  /** What the update check finds (#30); up to date by default. */
  update: FakeUpdate;
  /** The save dialog (`cmd_save_csv`) is cancelled by the user this many more times. */
  saveDialogCancels: number;
  /** Whether the OS starts the app at login (#330); off by default. */
  autostart: boolean;
  /** The kubeconfig's own proxy-url by context id, as `cmd_get_cluster_proxy` masks it (#329); none by default. */
  kubeconfigProxies?: Record<string, string>;
  /** The kubectl versions `cmd_kubectl_match` reports (#331); by default the
   *  user's v1.28.0 against a v1.31.2 server, nothing downloaded. */
  kubectl?: FakeKubectl;
  /** Available tags (#539) by image: a report, or the error the command
   *  fails with; others get `fake/registry-tags.ts`'s default. */
  registryTags?: Record<string, TagReport | string>;
  /** How long "Check for updates" takes per image (#686), in ms, one
   *  image at a time with a `registry-tags-progress` event after each;
   *  20 by default. */
  registryTagsStepMs?: number;
  /** A workload's template images (#539) by its name; by default one
   *  container named after it, running `nginx:1.27`. */
  workloadImages?: Record<string, ContainerImage[]>;
  /** What sets a pod's images (`cmd_pod_template_owner`, #648) by pod
   *  name; Deployment `web` by default. */
  /** By pod: what sets its images, or the backend's refusal. */
  podTemplateOwners?: Record<string, import("../../lib/bindings").WorkloadName | string>;
  /** Ask AI (#376): the CLIs on PATH (by id), whether the nauvi CLI is
   *  there too, and why the custom command cannot run. By default no CLI
   *  (so no Ask AI anywhere), and nauvi. */
  askAi?: FakeAskAi;
  /** Image security (#534): the Trivy Operator's reports; `fixtures/image-security.ts` by default. */
  imageSecurity?: import("./image-security").FakeImageSecurity;
  /** Misconfigurations (#538): the ConfigAuditReports; `fixtures/image-config.ts` by default. */
  imageConfig?: import("./image-config").FakeImageConfig;
  /** The local scanner (#536); `fixtures/image-scan.ts` by default. */
  imageScan?: import("./image-scan").FakeImageScan;
}

/** What `cmd_ask_ai_setup` finds in the fake (#376). */
export interface FakeAskAi {
  found: string[];
  nauvi: boolean;
  /** Why the custom command cannot run (`""`: it can). */
  customError: string;
  /** The nauvi skill's state by place (`claude`, `agents`; default
   *  `missing`): `current`, `outdated` or `foreign` (#466). */
  skills?: Record<string, string>;
}

/** The kubectl download (#331) in the fake. */
export interface FakeKubectl {
  server: string;
  installed: string;
  downloaded: boolean;
  /** `cmd_kubectl_download` fails with this (`""`: it succeeds). */
  downloadError: string;
}

/** Unix seconds, a fixed distance in the past so ages are stable. */
const ago = (secs: number) => Math.floor(Date.now() / 1000) - secs;

/** The demo's Problem pods: crash-looping, pending for an hour. */
const DEMO_PROBLEMS = (): ProblemPod[] => [
  {
    namespace: "demo",
    name: "crashed",
    status: "CrashLoopBackOff",
    reason: "CrashLoopBackOff",
    restarts: 12,
    created: ago(3600),
    owner_kind: "",
    owner_name: "",
  },
  {
    namespace: "demo",
    name: "db-0",
    status: "Pending",
    reason: "Pending for 1h",
    restarts: 0,
    created: ago(3600),
    owner_kind: "",
    owner_name: "",
  },
];

/** The `pod` section of a detail that is not a pod. */
export const NO_POD: PodExtras = {
  phase: "",
  reason: "",
  message: "",
  node: "",
  pod_ips: [],
  host_ip: "",
  qos_class: "",
  priority_class: "",
  service_account: "",
  containers: [],
  log_containers: [],
};

export const NO_STATE: StateInfo = { state: "", reason: "", message: "", exit_code: 0, since: "" };

/** A container with nothing set but its name and image. */
export function container(name: string, image: string, more: Partial<ContainerDetail> = {}): ContainerDetail {
  return {
    name,
    kind: "regular",
    image,
    image_id: `docker.io/library/${image}@sha256:0123`,
    command: [],
    args: [],
    secrets_hidden: false,
    state: { ...NO_STATE, state: "running", since: "1h" },
    last_state: NO_STATE,
    ready: true,
    restarts: 0,
    requests: {},
    limits: {},
    ports: [],
    probes: [],
    mounts: [],
    env: [],
    ...more,
  };
}

/** A detail for `kind`/`namespace`/`name` with empty metadata. */
export function detail(
  kind: ResourceKind,
  namespace: string,
  name: string,
  more: Partial<ResourceDetail> = {},
): ResourceDetail {
  const r = kind.resource;
  return {
    name,
    namespace,
    uid: `uid-${namespace}-${name}`,
    api_version: r.group ? `${r.group}/${r.version}` : r.version,
    kind: r.kind,
    created: ago(3600),
    age: "1h",
    labels: {},
    annotations: {},
    finalizers: [],
    owners: [],
    conditions: [],
    secret_keys: [],
    events: [],
    replicas: -1,
    pod: NO_POD,
    ...more,
  };
}

/**
 * A row for `kindId` with cells given by column key (missing cells are
 * empty). `problem` is what the backend's `row_problem` would say.
 */
export function makeRow(
  kinds: ResourceKind[],
  kindId: string,
  namespace: string,
  name: string,
  cells: Record<string, string> = {},
  created = ago(3600),
  problem = "",
): ResourceRow {
  const kind = kinds.find((k) => k.id === kindId);
  if (!kind) throw new Error(`fake cluster: no kind ${kindId}`);
  const values: Record<string, string> = { name, namespace, ...cells };
  return {
    key: namespace ? `${namespace}/${name}` : name,
    name,
    namespace,
    created,
    // Like the backend: columns the UI fills itself get an empty cell.
    cells: kind.columns.map((c) => (UI_FILLED.has(c.kind) ? "" : (values[c.key] ?? ""))),
    status: fakeStatus(kindId, values),
    problem,
  };
}

/** `[ready, desired]` of a "2/3" cell. */
const ratio = (s = "") => s.split("/").map((n) => Number(n) || 0);

/**
 * The `ResourceRow.status` the backend would give a row with these cells
 * (`src/resources/status.rs`), roughly: enough for the Workloads overview
 * and the status filter.
 */
export function fakeStatus(kindId: string, cells: Record<string, string>): string {
  switch (kindId) {
    case "v1/pods": {
      const s = cells.status ?? "";
      if (s === "Completed") return "Succeeded";
      if (["Running", "Pending", "Succeeded", "Failed", "ContainerCreating"].includes(s))
        return s === "ContainerCreating" ? "Pending" : s;
      return s === "Evicted" ? "Failed" : "Error";
    }
    case "apps/v1/deployments":
    case "apps/v1/statefulsets": {
      const [ready, desired] = ratio(cells.ready);
      return ready >= desired ? "Running" : "Pending";
    }
    case "apps/v1/replicasets":
    case "apps/v1/daemonsets":
      return Number(cells.ready ?? 0) >= Number(cells.desired ?? 0) ? "Running" : "Pending";
    case "batch/v1/jobs": {
      if (cells.failed) return "Failed";
      const [done, want] = ratio(cells.completions);
      return want > 0 && done >= want ? "Succeeded" : "Running";
    }
    case "batch/v1/cronjobs":
      return cells.suspend === "true" ? "Suspended" : Number(cells.active ?? 0) > 0 ? "Running" : "Scheduled";
    // An event's type (`columns.rs`, #605).
    case "v1/events":
      return cells.type ?? "";
    default:
      return "";
  }
}

const UI_FILLED = new Set<ColumnKind>(["age", "podCpu", "podMemory", "nodeCpu", "nodeMemory", "nodeDisk"]);

/** A CRD, so the sidebar's "Custom Resources" section has something in it. */
const WIDGETS: ResourceKind = {
  resource: { group: "example.com", version: "v1", kind: "Widget", plural: "widgets", namespaced: true },
  id: "example.com/v1/widgets",
  label: "Widgets",
  category: "custom",
  crd: true,
  verbs: ["get", "list", "watch", "delete"],
  short_names: [],
  columns: [
    { key: "name", label: "Name", kind: "text", default_hidden: false },
    { key: "namespace", label: "Namespace", kind: "text", default_hidden: false },
    { key: "age", label: "Age", kind: "age", default_hidden: false },
  ],
  actions: [{ id: "delete", label: "Delete", destructive: true, type_to_confirm: false, input: "none" }],
};

/** The Containers cells (#379) of the demo pods that are not one ready `app`. */
const POD_CONTAINERS: Record<string, string> = {
  "web-1": "init:init-db=done app=ready sidecar=ready",
  "web-2": "app=ready sidecar=waiting:CrashLoopBackOff",
  crashed: "app=waiting:CrashLoopBackOff",
};

/** The Image cells (#547): what the cell shows, then each full reference. */
const DIGEST = "sha256:" + "3f".repeat(32);
const POD_IMAGES: Record<string, string> = {
  "web-1": `web:1.4.2 +1\nghcr.io/shop/web:1.4.2@${DIGEST}\ndocker.io/envoyproxy/envoy:v1.31.0`,
  "web-2": `web:1.4.2 +1\nghcr.io/shop/web:1.4.2@${DIGEST}\ndocker.io/envoyproxy/envoy:v1.31.0`,
  "db-0": "mongo:7.0.1\ndocker.io/library/mongo:7.0.1",
  crashed: "busybox:latest\ndocker.io/library/busybox",
  "coredns-1": "coredns:v1.11.3\nregistry.k8s.io/coredns/coredns:v1.11.3",
};

/** The fake objects' labels and annotations, by name, for custom columns (#547). */
export const FAKE_LABELS: Record<string, Record<string, string>> = {
  "web-1": { app: "web", "app.kubernetes.io/version": "1.4.2" },
  "web-2": { app: "web", "app.kubernetes.io/version": "1.4.2" },
  "db-0": { app: "db", "app.kubernetes.io/version": "7.0.1" },
  crashed: { app: "crashed" },
  web: { app: "web" },
};
export const FAKE_ANNOTATIONS: Record<string, Record<string, string>> = {
  "web-1": { "team.example.com/owner": "shop" },
  web: { "deployment.kubernetes.io/revision": "3" },
};

export function defaultCluster(): FakeCluster {
  const kinds = [...DISCOVERED, WIDGETS];
  const row = (
    kindId: string,
    ns: string,
    name: string,
    cells: Record<string, string> = {},
    created?: number,
    problem?: string,
  ) => makeRow(kinds, kindId, ns, name, cells, created, problem);
  // Problems as the overview fixture lists them: crash-looping, pending for an hour.
  const podProblem = (status: string) =>
    status === "CrashLoopBackOff" ? status : status === "Pending" ? "Pending for 1h" : "";
  const pod = (ns: string, name: string, status: string, restarts = "0", node = "node-1") =>
    row(
      "v1/pods",
      ns,
      name,
      {
        ready: status === "Running" ? "1/1" : "0/1",
        status,
        restarts,
        node,
        // The off-by-default columns (#378): web-* belong to the web ReplicaSet.
        owner: name.startsWith("web-") ? "ReplicaSet/web-5d8f" : "",
        qos: status === "Running" ? "Burstable" : "BestEffort",
        ip: status === "Pending" ? "" : `10.244.0.${name.length}`,
        // #379: web-1 has the init container and sidecar of its detail.
        containers: POD_CONTAINERS[name] ?? (status === "Running" ? "app=ready" : "app=unknown"),
        image: POD_IMAGES[name] ?? "",
      },
      undefined,
      podProblem(status),
    );

  return {
    contexts: [
      { name: "kind-dev", current: true, namespace: null },
      { name: "prod", current: false, namespace: null },
    ],
    catalog: defaultCatalog(),
    defaultNamespace: null,
    serverVersion: "v1.31.2",
    namespaces: ["default", "demo", "kube-system"].map((name) => ({
      name,
      status: "Active",
      created: ago(86400 * 10),
      age: "10d",
    })),
    kinds,
    denied: ["rbac.authorization.k8s.io/v1/clusterroles", "v1/componentstatuses"],
    deniedClusterWide: [],
    deniedNamespaces: [],
    rows: {
      "v1/pods": [
        pod("demo", "web-1", "Running"),
        pod("demo", "web-2", "Running", "3"),
        pod("demo", "db-0", "Pending"),
        pod("demo", "crashed", "CrashLoopBackOff", "12", "node-2"),
        pod("kube-system", "coredns-1", "Running"),
      ],
      "apps/v1/deployments": [
        row("apps/v1/deployments", "demo", "web", {
          status: "Running",
          ready: "2/2",
          uptodate: "2",
          available: "2",
          image: "web:1.4.2 +1\nghcr.io/shop/web:1.4.2\ndocker.io/envoyproxy/envoy:v1.31.0",
        }),
        row("apps/v1/deployments", "demo", "api", { status: "Scaling", ready: "1/3", uptodate: "3", available: "1" }, undefined, "1 of 3 ready"),
      ],
      "v1/nodes": [
        row("v1/nodes", "", "node-1", { ready: "True", version: "v1.37.0" }),
        row("v1/nodes", "", "node-2", { ready: "True", version: "v1.37.0" }),
      ],
      "apps/v1/replicasets": [
        row("apps/v1/replicasets", "demo", "web-5d8f", { desired: "2", current: "2", ready: "2" }),
      ],
      "batch/v1/jobs": [
        row("batch/v1/jobs", "demo", "migrate", { completions: "0/1", active: "0", failed: "BackoffLimitExceeded" }),
        row("batch/v1/jobs", "demo", "report", { completions: "1/1", active: "0" }),
      ],
      "batch/v1/cronjobs": [row("batch/v1/cronjobs", "demo", "nightly", { schedule: "0 3 * * *", suspend: "true" })],
      "v1/secrets": [row("v1/secrets", "demo", "db-creds", { type: "Opaque", data: "1" })],
      "v1/configmaps": [row("v1/configmaps", "demo", "settings", { data: "2" })],
      "v1/services": [row("v1/services", "demo", "api", { type: "ClusterIP" })],
      "example.com/v1/widgets": [row("example.com/v1/widgets", "demo", "gizmo")],
      "apiextensions.k8s.io/v1/customresourcedefinitions": [
        row("apiextensions.k8s.io/v1/customresourcedefinitions", "", "widgets.example.com", {
          kind: "Widget",
          group: "example.com",
          version: "v1",
          scope: "Namespaced",
        }),
      ],
      "v1/serviceaccounts": [
        row("v1/serviceaccounts", "demo", "default", { secrets: "0" }),
        row("v1/serviceaccounts", "demo", "web", { secrets: "1" }),
      ],
      "rbac.authorization.k8s.io/v1/roles": [
        row("rbac.authorization.k8s.io/v1/roles", "demo", "pod-reader", { rules: "2" }),
      ],
      "rbac.authorization.k8s.io/v1/rolebindings": [
        row("rbac.authorization.k8s.io/v1/rolebindings", "demo", "web-reads-pods", {
          role: "Role/pod-reader",
          subjects: "ServiceAccount:demo/web,User:alice",
        }),
      ],
      "policy/v1/poddisruptionbudgets": [
        row("policy/v1/poddisruptionbudgets", "demo", "web", {
          minavailable: "1",
          maxunavailable: "N/A",
          allowed: "1",
          current: "2",
          desired: "1",
        }),
      ],
    },
    details: podDetails(kinds),
    yaml: {},
    revealedYaml: {
      "v1/secrets|demo/db-creds": [
        "apiVersion: v1",
        "kind: Secret",
        "metadata:",
        "  name: db-creds",
        "  namespace: demo",
        "type: Opaque",
        "stringData:",
        "  password: hunter2",
        "",
      ].join("\n"),
    },
    nextTakeovers: [],
    serverWrites: {},
    resourceVersions: {},
    data: {
      "v1/secrets|demo/db-creds": {
        immutable: false,
        entries: {
          password: { field: "data", value: "hunter2", binary: false },
          "tls.key": { field: "data", value: "/w==", binary: true },
        },
      },
      "v1/configmaps|demo/settings": {
        immutable: false,
        entries: {
          "app.conf": { field: "data", value: "a=1\nb=2", binary: false },
          mode: { field: "data", value: "dev", binary: false },
        },
      },
    },
    bulkErrors: {},
    evictErrors: {},
    deniedActions: {},
    checkActionsDelayMs: 0,
    related: relatedFixtures(),
    applyErrors: {},
    forwards: [],
    forwardsElsewhere: [],
    backgroundForwards: [],
    healthError: "",
    connectFailures: {},
    debugError: "",
    attachError: "",
    nodeShellError: "",
    nodeShellLeftovers: [],
    servicePorts: {
      "demo/api": [
        { name: "http", port: 80, protocol: "TCP", target_port: "web" },
        { name: "metrics", port: 9090, protocol: "TCP", target_port: "9090" },
        { name: "dns", port: 53, protocol: "UDP", target_port: "53" },
      ],
    },
    overview: {
      namespaces: 3,
      nodes: { total: 2, ready: 2 },
      pods: {
        namespace: null,
        total: 5,
        running: 3,
        pending: 1,
        succeeded: 0,
        failed: 0,
        // demo/crashed: phase Running, but crash-looping.
        waiting_errors: 1,
        by_namespace: [
          ["demo", 4],
          ["kube-system", 1],
        ],
        problems: DEMO_PROBLEMS(),
        problems_total: 2,
        // Neither has an owner: each is a Problem group of its own.
        ...problemGroups(DEMO_PROBLEMS()),
      },
      capacity: {
        cpu_requests_millicores: 1200,
        cpu_limits_millicores: 2500,
        cpu_unlimited_containers: 0,
        cpu_allocatable_millicores: 8000,
        cpu_usage_millicores: 900,
        memory_requests_bytes: 3 * 1024 ** 3,
        memory_limits_bytes: 6 * 1024 ** 3,
        memory_unlimited_containers: 3,
        memory_allocatable_bytes: 16 * 1024 ** 3,
        memory_usage_bytes: 2 * 1024 ** 3,
        metrics: true,
        pods: 4,
        pods_allocatable: 220,
      },
      events: {
        namespace: null,
        items: [
          {
            key: "demo/api.1",
            kind: "Warning",
            reason: "FailedCreate",
            message: "exceeded quota",
            object: "Deployment/api",
            object_api_version: "apps/v1",
            object_kind: "Deployment",
            object_namespace: "demo",
            object_name: "api",
            time: ago(120),
            count: 4,
            owner_kind: "",
            owner_name: "",
          },
          {
            key: "demo/thing.1",
            kind: "Warning",
            reason: "Unknown",
            message: "about a kind discovery does not know",
            object: "Gadget/thing",
            object_api_version: "example.org/v1",
            object_kind: "Gadget",
            object_namespace: "demo",
            object_name: "thing",
            time: ago(600),
            count: 1,
            owner_kind: "",
            owner_name: "",
          },
        ],
      },
      notes: [],
    },
    usage: usageFixtures(),
    prometheus: structuredClone(NO_PROMETHEUS),
    metricsAddons: noAddons(),
    metrics: {
      available: true,
      sparks: sparkFixtures(),
      since: Date.now() - 11 * 20_000,
      pods: [
        { namespace: "demo", name: "web-1", cpu_millicores: 250, memory_bytes: 64 * 1024 * 1024, containers: [] },
        { namespace: "demo", name: "web-2", cpu_millicores: 1500, memory_bytes: 1536 * 1024 * 1024, containers: [] },
      ],
      nodes: [
        {
          name: "node-1",
          cpu_millicores: 900,
          cpu_capacity_millicores: 4000,
          memory_bytes: 2 * 1024 ** 3,
          memory_capacity_bytes: 8 * 1024 ** 3,
        },
      ],
    },
    applications: defaultApplications(),
    helm: defaultHelm(),
    settings: defaultSettings(),
    update: upToDate(),
    saveDialogCancels: 0,
    autostart: false,
  };
}

/** Pod details: `web-1` is healthy with two containers and an owner;
 *  `crashed` is crash-looping after an OOM kill. */
function podDetails(kinds: ResourceKind[]): Record<string, ResourceDetail> {
  const pods = kinds.find((k) => k.id === "v1/pods")!;
  const web1 = detail(pods, "demo", "web-1", {
    labels: { app: "web" },
    annotations: { "kubectl.kubernetes.io/restartedAt": "2024-05-01T10:00:00Z" },
    owners: [{ api_version: "apps/v1", kind: "ReplicaSet", name: "web-5d8f", controller: true }],
    conditions: [
      { type: "Ready", status: "True", reason: "", message: "", age: "1h" },
      { type: "PodScheduled", status: "True", reason: "", message: "", age: "1h" },
    ],
    events: [{ type: "Normal", reason: "Pulled", message: 'Container image "nginx:1.27" already present', count: 1, age: "1h", time: 0 }],
    pod: {
      ...NO_POD,
      phase: "Running",
      node: "node-1",
      pod_ips: ["10.244.0.12"],
      host_ip: "172.18.0.2",
      qos_class: "Burstable",
      service_account: "default",
      containers: [
        container("init-db", "busybox:1.36", {
          kind: "init",
          state: { ...NO_STATE, state: "terminated", reason: "Completed", since: "1h" },
        }),
        container("app", "nginx:1.27", {
          requests: { cpu: "100m", memory: "64Mi" },
          limits: { memory: "128Mi" },
          ports: [
            { name: "http", port: 8080, protocol: "TCP" },
            { name: "dns", port: 53, protocol: "UDP" },
          ],
          probes: [
            { kind: "liveness", summary: "http-get :8080/healthz delay=5s timeout=1s period=10s #success=1 #failure=3" },
          ],
          command: ["/docker-entrypoint.sh"],
          // As the backend sends it: the token already masked.
          args: [
            "nginx",
            "-g",
            "daemon off; worker_processes 2; error_log /dev/stderr info; pid /tmp/nginx.pid;",
            "--token=••••",
          ],
          secrets_hidden: true,
          mounts: [
            {
              name: "config",
              path: "/etc/nginx/conf.d",
              sub_path: "",
              read_only: true,
              source: "configmap nginx-conf",
            },
            {
              name: "kube-api-access-x7k2p",
              path: "/var/run/secrets/kubernetes.io/serviceaccount",
              sub_path: "",
              read_only: true,
              source: "projected (service account token)",
            },
          ],
          env: [
            { name: "MODE", source: "" },
            { name: "DB_PASSWORD", source: "secret:db-creds/password" },
          ],
        }),
        container("sidecar", "busybox:1.36"),
      ],
      log_containers: [
        { name: "init-db", init: true },
        { name: "app", init: false },
        { name: "sidecar", init: false },
      ],
    },
  });
  const crashed = detail(pods, "demo", "crashed", {
    conditions: [{ type: "Ready", status: "False", reason: "ContainersNotReady", message: "containers with unready status: [app]", age: "14h" }],
    events: [{ type: "Warning", reason: "BackOff", message: "Back-off restarting failed container app", count: 168, age: "2m", time: 0 }],
    pod: {
      ...NO_POD,
      phase: "Running",
      node: "node-2",
      pod_ips: ["10.244.1.5"],
      qos_class: "BestEffort",
      service_account: "default",
      containers: [
        container("app", "busybox:1.36", {
          ready: false,
          restarts: 12,
          state: { ...NO_STATE, state: "waiting", reason: "CrashLoopBackOff", message: "back-off 5m0s restarting failed container" },
          last_state: { state: "terminated", reason: "OOMKilled", message: "", exit_code: 137, since: "3m" },
        }),
      ],
      log_containers: [{ name: "app", init: false }],
    },
  });
  return { "v1/pods|demo/web-1": web1, "v1/pods|demo/crashed": crashed };
}
