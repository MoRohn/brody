/**
 * Fixed, public correctness benchmark. See docs/validation/PUBLIC_REVIEW.md.
 * No checkout, imports, commands or tests from either subject repository.
 * Network calls are opt-in. Only the reliability review and its verifier run live.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { analyze, freshDb, fromStrings } from "../tests/helpers/index";
import { getAIProvider, UsageLedger, UsageMeter, withUsageLedger } from "../src/lib/ai";
import { closeDatabase, projectRows, schema } from "../src/lib/db/client";
import { applyUnifiedDiff } from "../src/lib/review/patch";
import { runReview } from "../src/lib/review";
import { REVIEW_PASSES } from "../src/lib/review/ai";
import { discoverArchitecture } from "../src/lib/discover";
import { config } from "../src/lib/config";

const revisions = { date: "313b902b9a72c64501074db9bc2b9897d2db5140", ease: "a0919680efc6f8e667275ba1d6330bf6a4cc9301" };
const root = process.argv[2];
if (!root || config.formal.enabled || config.databasePath !== ":memory:")
  throw Error("Supply clone directory, DATABASE_PATH=:memory: and FORMAL_VERIFICATION=off.");
const live = process.argv.includes("--live");
const provider = live ? getAIProvider() : null;
if (live && !provider) throw Error("No live provider available.");
// Limit this standalone process to correctness. Keep the same production code on both revisions.
const pass = REVIEW_PASSES.find((p) => p.key === "reliability")!;
REVIEW_PASSES.splice(0, REVIEW_PASSES.length, pass);
const cases = [
  [
    "date",
    "src/minutesToMilliseconds/index.ts",
    "src/minutesToMilliseconds/test.ts",
    "src/constants/index.ts",
    "minutes *",
    "minutes /",
  ],
  ["ease", "src/cubic.js", "test/cubic-test.js", "src/index.js", "t * t * t;", "t * t + t;"],
  [
    "date",
    "src/hoursToMilliseconds/index.ts",
    "src/hoursToMilliseconds/test.ts",
    "src/constants/index.ts",
    "hours *",
    "hours +",
  ],
  ["ease", "src/quad.js", "test/quad-test.js", "src/index.js", "t * t;", "t + t;"],
] as const;
// Reproduce a real regression with each revision's own test and constants.
// Index 0 is the fixed commit, index 1 its parent. No mutation is used here.
const historical = process.argv.includes("--history");
const pair = ["882ced61c692c7c4a79eaaec6eb07cb9c8c9195b", "5068cfb94ca177ef9c0f92588436f9aa57fdc18b"];
const historyCases = [
  ["date", "src/daysToWeeks/index.ts", "src/daysToWeeks/test.ts", "src/constants/index.ts", "", ""],
] as const;
let errors = 0;
for (const [repo, source, test, dependency, from, to] of historical ? historyCases : cases) {
  let pristine = "";
  for (const changed of [false, true]) {
    const revision = historical ? pair[Number(changed)] : revisions[repo];
    const files: Record<string, string> = {};
    for (const file of [source, test, dependency]) {
      files[file] = execFileSync(
        "git",
        ["--no-replace-objects", "-C", path.resolve(root, repo), "cat-file", "blob", revision + ":" + file],
        { encoding: "utf8", maxBuffer: 100_000 },
      );
    }
    if (!files[source].includes(from)) throw Error("Mutation anchor missing");
    if (!changed) pristine = files[source];
    if (changed && !historical) files[source] = files[source].replace(from, to);
    freshDb();
    const { projectId, job } = await analyze(fromStrings(files));
    if (job.status !== "succeeded") throw Error("Indexing failed.");
    const arch = await discoverArchitecture(projectId);
    const meter = new UsageMeter(),
      ledger = new UsageLedger();
    const start = performance.now();
    const result = await withUsageLedger(ledger, () => runReview({ projectId, arch, provider, meter }));
    const ms = Math.round(performance.now() - start);
    const rows = projectRows(schema.findings, projectId).filter(
      (f) => f.origin === "ai" || f.analyzer?.startsWith("brody-contracts/"),
    );
    const metrics = ledger.snapshot();
    const quotes = rows.flatMap((r) => r.investigation?.support ?? []);
    const exact = quotes.filter(
      (q) =>
        files[q.path]
          ?.split("\n")
          .slice(q.startLine - 1, q.endLine)
          .join("\n") === q.quote,
    ).length;
    const decisions = rows.filter((f) => f.filePath === source && f.verification === "verified");
    const defect = decisions.some((r) => r.investigation?.verdict === "defect");
    const correct = decisions.some((r) => r.investigation?.verdict === "correct");
    const patches = decisions.filter((r) => r.patch);
    const restored = patches.filter((r) => applyUnifiedDiff(files[source], r.patch!).result === pristine).length;
    const ok =
      restored === patches.length &&
      (changed ? defect && !correct : correct && !defect) &&
      exact === quotes.length &&
      !meter.failures.length &&
      (!live || (metrics.calls > 0 && result.ai.passes.every((p) => p.failed === 0)));
    if (!ok) errors++;
    console.log(
      JSON.stringify({
        repo,
        revision,
        source,
        changed,
        ok,
        defect,
        correct,
        patches: patches.length,
        restored,
        ms,
        peakKiB: process.resourceUsage().maxRSS,
        calls: metrics.calls,
        models: metrics.models.map((m) => m.model),
        input: metrics.inputTokens,
        output: metrics.outputTokens,
        cost: metrics.costUsd,
        failures: meter.failures.length,
        aiCandidates: result.ai.passes[0]?.findings,
        rejected: result.rejected,
        exact,
        quotes: quotes.length,
        rows: rows.map((r) => ({
          path: r.filePath,
          line: r.startLine,
          title: r.title,
          verdict: r.investigation?.verdict,
          match: r.investigation?.match,
          assertion: r.investigation?.assertion,
          patch: r.investigation?.patch?.staticCheck,
          opinions: r.investigation?.opinions.length,
        })),
      }),
    );
    if (meter.failures.length) throw Error("Live request failed for " + meter.failures[0].task);
  }
}
closeDatabase();
if (errors) process.exitCode = 1;
