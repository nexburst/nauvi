// What a cluster that cannot connect yet says while nauvi retries (#680):
// the reason in a few words (where, what went wrong, how long it waited)
// and which attempt comes next. The backend counts the failed attempts and
// sends `ClusterConnectProblem` (`desktop/src/state/connect.rs`).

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

/** The server named in the backend's message: "(https://…)" after the context. */
function serverIn(message: string): string {
  const url = /\((https?:\/\/[^\s)]+)\)/.exec(message);
  return url ? url[1] : "";
}

/** "timed out after 30 s" from the backend's message (`src/connect_timeout.rs`). */
function timeoutIn(message: string): string {
  return /timed out after ([\d.]+ s)/.exec(message)?.[1] ?? "";
}

/**
 * The reason, short: `Cannot reach 10.0.0.1:443: timed out after 30 s.`
 * `server` is the context's API server, used when the message names none.
 * A failed login or a certificate problem says itself what is wrong: its
 * message is the reason.
 */
export function connectReason(error: string, server = ""): string {
  const message = error.trim();
  if (!message.startsWith("Cannot reach the cluster")) return message;
  const address = hostPort(serverIn(message) || server);
  const where = address
    ? `Cannot reach ${address}`
    : "Cannot reach the cluster";
  const m = message.toLowerCase();
  const after = timeoutIn(message);
  let cause: string;
  if (after) cause = `timed out after ${after}`;
  else if (m.includes("connection refused")) cause = "connection refused";
  else if (
    m.includes("dns error") ||
    m.includes("failed to lookup address") ||
    m.includes("name or service not known")
  )
    cause = "the name does not resolve";
  else if (
    m.includes("no route to host") ||
    m.includes("network is unreachable")
  )
    cause = "no route to the host";
  else if (m.includes("timed out") || m.includes("deadline has elapsed"))
    cause = "timed out";
  else cause = "no answer";
  return `${where}: ${cause}.`;
}

/** `Retrying (attempt 3)…` after `failed` failed attempts. */
export function retryingText(failed: number): string {
  return `Retrying (attempt ${failed + 1})…`;
}
