// What a cluster that cannot connect yet says while nauvi retries (#680):
// the reason in a few words (where, what went wrong, how long it waited)
// and which attempt comes next. The backend counts the failed attempts and
// sends `ClusterConnectProblem` (`desktop/src/state/connect.rs`).

import { shownName } from "./shownName";

/** `host:port` of `server`, with the scheme's port when it names none
 *  (`https://h` gives `h:443`), or `server` itself if it is not a URL. */
export function hostPort(server: string): string {
  const s = server.trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    if (!u.hostname) return s;
    const port = u.port || (u.protocol === "http:" ? "80" : "443");
    return `${u.hostname}:${port}`;
  } catch {
    return s;
  }
}

/** "30 s" from the backend's "(timed out after 30 s)" at the end (`src/connect_timeout.rs`). */
function timeoutIn(chain: string): string {
  return /\(timed out after ([\d.]+ s)\)$/.exec(chain)?.[1] ?? "";
}

/**
 * The reason, short: `Cannot reach 10.0.0.1:443: timed out after 30 s.`
 * `server` is the context's API server from the catalog: never read from
 * the message, where the context's name (anyone's choice) comes first. Only
 * the error chain after `(server): ` is read for the cause. A failed login
 * or a certificate problem says itself what is wrong: its message, on one
 * line, is the reason.
 */
export function connectReason(error: string, server = ""): string {
  const message = error.trim();
  if (!message.startsWith("Cannot reach the cluster")) return shownName(message);
  const address = hostPort(server);
  const where = address ? `Cannot reach ${shownName(address)}` : "Cannot reach the cluster";
  const after = server ? message.indexOf(`(${server}): `) : -1;
  const chain = after >= 0 ? message.slice(after + server.length + 4) : message;
  const m = chain.toLowerCase();
  const waited = timeoutIn(chain);
  let cause: string;
  if (waited) cause = `timed out after ${waited}`;
  else if (m.includes("connection refused")) cause = "connection refused";
  else if (m.includes("dns error") || m.includes("failed to lookup address") || m.includes("name or service not known"))
    cause = "the name does not resolve";
  else if (m.includes("no route to host") || m.includes("network is unreachable")) cause = "no route to the host";
  else if (m.includes("timed out") || m.includes("deadline has elapsed")) cause = "timed out";
  else cause = "no answer";
  return `${where}: ${cause}.`;
}

/** `Retrying (attempt 3)…` after `failed` failed attempts. */
export function retryingText(failed: number): string {
  return `Retrying (attempt ${failed + 1})…`;
}
