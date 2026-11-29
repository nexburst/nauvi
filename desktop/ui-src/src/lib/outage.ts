// What a view says while its cluster does not answer (#462, #618): which
// cluster, what failed in plain words, and what to check. It says it in the
// view, where the eye is, instead of pointing at the banner; the raw error
// stays below it for whoever needs the details.
//
// The messages come from `src/auth.rs` ("Cannot reach the cluster for
// `ctx` (server): <error chain>"), `src/reconnect.rs` ("Lost the connection
// to the cluster (server); retrying."), `src/liveness.rs` ("The API server
// is not answering …") and the UI's own retry texts (`lib/retry.ts`).

import { withoutBackticks } from "./codeSpans";

export interface Outage {
  /** "Can't reach kind-dev". */
  title: string;
  /** The cause in plain words: "Connection refused at 127.0.0.1:6443." */
  cause: string;
  /** What to check, or "" when the cause says it. */
  hint: string;
  /** The raw error, for the details line ("" when the cause is the whole message). */
  detail: string;
}

/** What to check when the cluster does not answer at all. */
export const RUNNING_HINT = "Is the cluster running, or is a VPN needed?";

/**
 * The address to name: `host:port` of `server` (`https://127.0.0.1:6443`
 * gives `127.0.0.1:6443`; without a port, the host), or `server` itself if
 * it is not a URL.
 */
export function serverAddress(server: string): string {
  const s = server.trim();
  if (!s) return "";
  try {
    return new URL(s).host || s;
  } catch {
    return s;
  }
}

/** The server named in a message: "(https://…)" after the context, or `dial tcp HOST:PORT`. */
function serverIn(message: string): string {
  const url = /\((https?:\/\/[^\s)]+)\)/.exec(message);
  if (url) return url[1];
  const dial = /dial tcp ([^\s:]+:\d+)/.exec(message);
  return dial ? dial[1] : "";
}

/** The host of `address` without its port, for a name that does not resolve. */
function hostOf(address: string): string {
  return address.replace(/:\d+$/, "");
}

/** The cause of a failed connection, from the words of the error chain. */
export function reachCause(message: string, address: string): { cause: string; hint: string } {
  const m = message.toLowerCase();
  const at = address ? ` at ${address}` : "";
  const target = address || "The cluster";
  if (m.includes("connection refused")) return { cause: `Connection refused${at}.`, hint: RUNNING_HINT };
  if (
    m.includes("dns error") ||
    m.includes("failed to lookup address") ||
    m.includes("no such host") ||
    m.includes("name or service not known") ||
    m.includes("nodename nor servname")
  ) {
    const name = address ? hostOf(address) : "the cluster's address";
    return {
      cause: `The name ${name} does not resolve.`,
      hint: "Check the server in the kubeconfig, or connect to the VPN or network it needs.",
    };
  }
  if (m.includes("no route to host") || m.includes("network is unreachable") || m.includes("host is unreachable")) {
    return { cause: `No route to ${address || "the cluster"}.`, hint: "Is a VPN needed, or is the network down?" };
  }
  if (
    m.includes("timed out") ||
    m.includes("deadline has elapsed") ||
    m.includes("no answer within") ||
    m.includes("not answering") ||
    m.includes("no reply within")
  ) {
    return { cause: `${target} did not answer in time.`, hint: RUNNING_HINT };
  }
  if (m.includes("lost the connection") || m.includes("connection reset") || m.includes("broken pipe")) {
    return { cause: `The connection to ${address || "the cluster"} was lost.`, hint: RUNNING_HINT };
  }
  return { cause: `${target} did not answer.`, hint: RUNNING_HINT };
}

/**
 * The out-of-reach state of `cluster` (its name as the sidebar shows it):
 * `status` is the header's word ("Cluster unreachable", "Reconnecting…",
 * "Login failed", "Certificate problem", "Not connected"), `error` the
 * banner's message, `server` the context's API server.
 */
export function describeOutage(status: string, error: string, cluster: string, server: string): Outage {
  const name = cluster || "the cluster";
  const message = error.trim();
  // A table with several namespaces adds which ones: "Reconnecting… (a, b)".
  const word = status.replace(/\s*\([^)]*\)$/, "");
  if (REACH.includes(word)) {
    const address = serverAddress(serverIn(message) || server);
    const { cause, hint } = reachCause(message, address);
    const title = word === "Reconnecting…" ? `Reconnecting to ${name}…` : `Can't reach ${name}`;
    return { title, cause, hint, detail: withoutBackticks(message) };
  }
  // A failed login, a certificate or a kubeconfig problem says itself what
  // to do: the message is the cause.
  if (word === "Login failed") return { title: `Can't log in to ${name}`, cause: message, hint: "", detail: "" };
  if (word === "Certificate problem") {
    return { title: `Certificate problem with ${name}`, cause: message, hint: "", detail: "" };
  }
  return { title: status, cause: message, hint: "", detail: "" };
}

/** The header words of a cluster that does not answer (`lib/clusterError.ts`, the feeds). */
const REACH = ["Cluster unreachable", "Reconnecting…", "Not connected"];
