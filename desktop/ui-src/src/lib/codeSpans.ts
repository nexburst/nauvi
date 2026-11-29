/**
 * The backend's messages mark names and commands with backticks
 * (`` Login to `prod` failed ``), written for a terminal. The UI never shows
 * the backticks (#618): it draws the marked parts as code instead.
 */

/** One run of a message: plain text, or a name or command to show as code. */
export interface Span {
  text: string;
  code: boolean;
}

/**
 * `message` split at its backticks. A backtick without its closing one is
 * dropped, and the rest after it is plain text.
 */
export function codeSpans(message: string): Span[] {
  const parts = message.split("`");
  // An odd number of backticks leaves the last part unclosed: plain.
  const closed = parts.length % 2 === 1 ? parts.length : parts.length - 1;
  const spans: Span[] = [];
  parts.forEach((text, i) => {
    if (!text) return;
    const code = i % 2 === 1 && i < closed;
    const last = spans[spans.length - 1];
    if (last && last.code === code) last.text += text;
    else spans.push({ text, code });
  });
  return spans;
}

/** `message` without its backticks, for a tooltip or a single line. */
export function withoutBackticks(message: string): string {
  return message.replaceAll("`", "");
}
