// TEMPORARY (#662): fails on its first attempt and passes on the retry, to
// show that qa.sh re-runs a failed file and report.md lists it as flaky.
// QA_662_FAIL=always makes it fail both times. Remove before merging.

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const marker = join(process.env.QA_RUN_DIR || "/nonexistent", "zz-662-flaky-ran");

describe("zz-662 flaky on purpose", () => {
  it("fails once, then passes", () => {
    const first = !existsSync(marker);
    if (first) writeFileSync(marker, "1");
    assert.ok(!first || process.env.QA_662_FAIL === "never", "first attempt fails on purpose (#662)");
    assert.notEqual(process.env.QA_662_FAIL, "always", "fails every time on purpose (#662)");
  });
  it("passes", () => {});
});
