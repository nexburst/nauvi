// The stripe of a row that needs attention (#614): in the colour of the
// row's own status, so a Deployment that is Scaling (amber) does not read
// like one that Failed (red). Only rows with a `problem` get one; there is
// no background tint at rest.
import { rolloutLook } from "./rolloutStatus";
import { lookState, phaseState, stateTone } from "./stateGlyph";
import { NO_CTX, type Column, type Row } from "./columns";

export type Stripe = "bad" | "warn" | null;

/** The stripe of `row` in a table of `columns` (all the kind's columns, so
 *  hiding Status does not change it): red when its status is an error or
 *  a failure, or says nothing; amber otherwise (waiting, scaling, running
 *  but not ready). */
export function rowStripe(columns: readonly Column[], row: Row): Stripe {
  if (!row.problem) return null;
  for (const col of columns) {
    const state =
      col.draw === "rollout"
        ? lookState(rolloutLook(col.text(row, NO_CTX)))
        : col.cls
          ? phaseState(col.cls(row))
          : null;
    // Waiting, or running while the backend says it is not right (not
    // ready yet): amber. Failed and errors: red.
    if (state) return stateTone(state) === "bad" ? "bad" : "warn";
  }
  return "bad";
}
