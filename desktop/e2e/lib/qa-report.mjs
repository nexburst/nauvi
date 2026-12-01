// Turn a qa.sh output dir into a short Markdown report (stdout): a summary
// table per scenario, the failures, and the screenshots each one took.
// A file qa.sh re-ran after a failure (attempt 2) counts with its retry;
// one that passed on retry is listed as flaky, with its first failure.
//
// Usage: node lib/qa-report.mjs <out-dir>
//        node lib/qa-report.mjs --failed <out-dir>   (the files that failed,
//                                                     one per line, for qa.sh)
// --failed exits with 3 when a failure of the first attempt names no file
// (node:test reports some, such as a file that does not load, without one):
// a retry of the listed files cannot clear it, so qa.sh keeps the first
// attempt's exit code.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";

const failedOnly = process.argv[2] === "--failed";
const out = process.argv[failedOnly ? 3 : 2];
if (!out) {
  console.error("usage: node qa-report.mjs [--failed] <out-dir>");
  process.exit(2);
}

const resultsPath = join(out, "results.jsonl");
const results = existsSync(resultsPath)
  ? readFileSync(resultsPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l))
  : [];
const attemptOf = (r) => r.attempt ?? 1;

if (failedOnly) {
  // The last attempt of each file decides.
  const last = new Map();
  for (const r of results) last.set(r.file, Math.max(last.get(r.file) ?? 1, attemptOf(r)));
  const failed = new Set(results.filter((r) => r.file && r.status === "fail" && attemptOf(r) === last.get(r.file)).map((r) => r.file));
  for (const f of failed) console.log(f);
  const unattributed = results.some((r) => !r.file && r.status === "fail" && attemptOf(r) === 1);
  process.exit(unattributed ? 3 : 0);
}

// The tests of each scenario file, per attempt.
function group(records) {
  const byFile = new Map();
  for (const r of records.filter((r) => !r.suite)) {
    const key = basename(r.file || "?", ".test.mjs");
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key).push(r);
  }
  // A skipped suite, or one whose before() failed, reports only the suite.
  for (const r of records.filter((r) => r.suite && r.status !== "pass")) {
    const key = basename(r.file || "?", ".test.mjs");
    if (!byFile.has(key)) byFile.set(key, [{ ...r, name: r.status === "fail" ? `${r.name} (set-up)` : r.name }]);
  }
  return byFile;
}
const firstTry = group(results.filter((r) => attemptOf(r) === 1));
const retried = group(results.filter((r) => attemptOf(r) > 1));
// Each file's final result: its retry if it had one.
const byFile = new Map([...firstTry, ...retried]);
const files = readdirSync(out);

const icon = { pass: "✅", fail: "❌", skip: "⏭️", todo: "🐞" };
const count = (rs, s) => rs.filter((r) => r.status === s).length;
const cell = (s) => String(s).replace(/\|/g, "\\|");

const lines = ["# nauvi QA run", ""];
const all = [...byFile.values()].flat();
lines.push(
  `${count(all, "pass")} passed, ${count(all, "fail")} failed, ${count(all, "skip")} skipped, ${count(all, "todo")} known bugs (todo), in ${byFile.size} scenario file(s).`,
  "",
  "| scenario | passed | failed | skipped | known bugs | time |",
  "| --- | --- | --- | --- | --- | --- |",
);
const flaky = [...retried].filter(([, rs]) => count(rs, "fail") === 0).map(([name]) => name);
const failedTwice = [...retried].filter(([, rs]) => count(rs, "fail") > 0).map(([name]) => name);
if (flaky.length) {
  lines.splice(
    2,
    0,
    `**Passed on retry (flaky), ${flaky.length} file(s):** each failed once, then passed when qa.sh re-ran it. File an issue for each.`,
    "",
    ...flaky.flatMap((name) =>
      (firstTry.get(name) ?? []).filter((r) => r.status === "fail").map((r) => `- ${cell(name)}: ${r.name}: ${r.error}`),
    ),
    "",
  );
}
if (failedTwice.length) lines.splice(2, 0, `**Failed again on retry:** ${failedTwice.join(", ")}.`, "");
for (const [name, rs] of byFile) {
  const secs = Math.round(rs.reduce((a, r) => a + r.ms, 0) / 1000);
  const note = flaky.includes(name) ? " (passed on retry)" : failedTwice.includes(name) ? " (failed twice)" : "";
  lines.push(`| ${cell(name)}${note} | ${count(rs, "pass")} | ${count(rs, "fail")} | ${count(rs, "skip")} | ${count(rs, "todo")} | ${secs} s |`);
}

const item = (r) => {
  const extra =
    r.status === "fail"
      ? `: ${r.error}`
      : r.status === "todo"
        ? ` (known bug ${r.skipReason}): ${r.error}`
        : r.status === "skip" && r.skipReason
          ? ` (${r.skipReason})`
          : "";
  return `- ${icon[r.status]} ${r.name} (${Math.round(r.ms / 1000)} s)${extra}`;
};
for (const [name, rs] of byFile) {
  lines.push("", `## ${name}`, "");
  if (retried.has(name)) {
    lines.push("First attempt:", "", ...(firstTry.get(name) ?? []).map(item), "", "Retry:", "");
  }
  lines.push(...rs.map(item));
  const shots = files.filter((f) => f.startsWith(`${name}-`) && f.endsWith(".png"));
  if (shots.length) lines.push("", `Screenshots: ${shots.map((f) => `\`${f}\``).join(", ")}`);
  if (retried.has(name)) lines.push("", "The retry's screenshots and logs are in `retry/`; the ones above are from the first attempt.");
}

if (!results.length) lines.push("", "No results: the run did not get to the tests. See run.log.");
console.log(lines.join("\n"));
