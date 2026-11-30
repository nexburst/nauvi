// What a terminal tab does when its session ends (#646). Like Lens and
// editor terminals, a shell that exits on its own (`exit`, Ctrl-D, any exit
// code) closes its tab. A session that dropped, failed to start or was
// closed by the app keeps the tab open, with its message.

import type { TermEvent } from "./bindings";

/** The kinds of terminal whose tab closes when their shell exits. Not an
 *  attach (the container's main process ended: its last words matter) and
 *  not Ask AI (the AI CLI's output is what the tab is for). */
const CLOSE_ON_EXIT = new Set(["pod", "local", "debug", "nodeShell"]);

/** Whether this `closed` event of a terminal of `kind` closes its tab. */
export function closesTab(kind: string, event: TermEvent): boolean {
  return event.type === "closed" && event.exited && CLOSE_ON_EXIT.has(kind);
}
