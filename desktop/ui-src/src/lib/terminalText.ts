// Cluster and kubeconfig text written into a terminal by the app itself
// (#655), such as a start error: an API-server or webhook deny message,
// a container's waiting message. Whoever can write to the cluster controls
// it, so it must not restyle, move, retitle or hide what the terminal
// shows. Same rules as `multi_line` in `src/text.rs`.

/** C0/C1 control characters (every escape sequence starts with one). */
const CONTROL = /\p{Cc}/gu;

/** Bidi marks, embeddings, overrides and isolates; zero-width space,
 *  joiners, word joiner, invisible operators, byte order mark; soft hyphen,
 *  combining grapheme joiner, Mongolian vowel separator, Hangul filler,
 *  interlinear annotation marks and tag characters. */
const INVISIBLE =
  /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;

/** `s` for a terminal: its lines kept (every line break becomes `\r\n`),
 *  tabs, vertical tabs and form feeds turned into a space, and every other
 *  control, bidi and zero-width character dropped. */
export function terminalText(s: string): string {
  return s
    .replace(/\r\n/g, "\n")
    .split(/[\n\r\u0085\u2028\u2029]/)
    .map((line) => line.replace(/[\t\v\f]/g, " ").replace(CONTROL, "").replace(INVISIBLE, ""))
    .join("\r\n");
}

/** `s` on one line for a terminal, such as a context or namespace name in
 *  an intro the app writes (#659): every control character (line breaks
 *  included) becomes a space, every bidi and zero-width character is
 *  dropped, and whitespace runs become one space. Same rules as
 *  `single_line` in `src/text.rs`. */
export function terminalLine(s: string): string {
  return s.replace(CONTROL, " ").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
}
