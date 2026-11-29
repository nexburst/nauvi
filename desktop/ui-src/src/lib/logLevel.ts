// The level of a structured log line (#616): JSON (`"level":"error"`,
// `"severity":"WARNING"`, pino's numeric `"level":50`) and logfmt
// (`level=warn msg=...`). The log viewer marks error and warn lines and
// can hide the rest ("Level ≥ warn" in Options). Plain lines have no level.

export type LogLevel = "error" | "warn";

const ERROR = new Set(["error", "err", "fatal", "panic", "dpanic", "critical", "crit", "alert", "emerg", "emergency"]);
const WARN = new Set(["warn", "warning"]);

// The key, then its value: a string, or a number (pino and bunyan).
const JSON_LEVEL = /"(?:level|severity|lvl|loglevel|log\.level)"\s*:\s*(?:"([A-Za-z]+)"|(\d+))/i;
// A key at the start of the line or after a space, its value bare or quoted.
const LOGFMT_LEVEL = /(?:^|\s)(?:level|severity|lvl)=(?:"([A-Za-z]+)"|([A-Za-z]+))(?=\s|$)/i;

function fromName(name: string): LogLevel | null {
  const n = name.toLowerCase();
  if (ERROR.has(n)) return "error";
  if (WARN.has(n)) return "warn";
  return null;
}

/** pino and bunyan: 40 warn, 50 error, 60 fatal. */
function fromNumber(n: number): LogLevel | null {
  if (n >= 50) return "error";
  if (n >= 40) return "warn";
  return null;
}

/** The level of `line` if it is error or warn; null for others and plain lines. */
export function lineLevel(line: string): LogLevel | null {
  // A JSON object, maybe after a timestamp (Timestamps on) or a prefix.
  const brace = line.indexOf("{");
  if (brace >= 0 && brace < 64) {
    const m = JSON_LEVEL.exec(line);
    if (m) return m[1] !== undefined ? fromName(m[1]) : fromNumber(Number(m[2]));
  }
  if (line.indexOf("=") < 0) return null;
  const m = LOGFMT_LEVEL.exec(line);
  return m ? fromName(m[1] ?? m[2]) : null;
}
