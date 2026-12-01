// Names from the kubeconfig or the cluster (contexts, clusters, namespaces,
// objects) as the UI shows them (#676). Whoever writes the kubeconfig or
// can create objects chooses them, so a name must not reorder the text
// next to it (a right-to-left override), hide part of itself or break the
// line. Only what is shown goes through here: lookups, IPC and the values
// a user types to confirm keep the name as it is.

/** C0/C1 control characters (line breaks, tabs, escapes). */
export const CONTROL = /\p{Cc}/gu;

/** What shows nothing as written: every format character (general
 *  category Cf: bidi marks, embeddings, overrides and isolates, zero-width
 *  space and joiners, word joiner, invisible operators, byte order mark,
 *  soft hyphen, prepended concatenation marks...), plus the combining
 *  grapheme joiner, the Hangul fillers and the whole tag block. The same
 *  set as `is_invisible_format` in `src/text.rs`; both are checked against
 *  `src/text_hidden.txt`. */
export const INVISIBLE = /[\p{Cf}\u034F\u115F\u1160\u3164\uFFA0\u{E0000}-\u{E007F}]/gu;

/** `s` on one line as the UI shows it: every control character (line
 *  breaks included) becomes a space, every bidi and zero-width character
 *  is dropped, and whitespace runs become one space. Same rules as
 *  `single_line` in `src/text.rs`. */
export function shownName(s: string): string {
  return s.replace(CONTROL, " ").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
}

/** `s` with its lines kept (for a tooltip): each line as `shownName`
 *  leaves it, without collapsing spaces. */
export function shownLines(s: string): string {
  return s
    .split(/\r\n|[\n\r\u0085\u2028\u2029]/)
    .map((line) => line.replace(CONTROL, " ").replace(INVISIBLE, ""))
    .join("\n");
}
