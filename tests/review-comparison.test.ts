import { expect, it } from "vitest";
import { analyze, freshDb, fromStrings } from "./helpers";
import { projectRows, schema } from "@/lib/db/client";
import { loadAssurance } from "@/lib/assurance";

// Frozen paired contracts. The formatter and its contract never change.
const formatter = [
  "export type Cents = number;",
  "export function display(amount: Cents) {",
  "  return '$' + (amount / 100).toFixed(2);",
  "}",
].join("\n");
const cases = [
  ["direct", "const total: Cents = 12_500;", "total", "correct", "$125.00"],
  ["converted", "const total: Cents = 12_500;", "total / 100", "defect", "$1.25"],
  ["opaque", "const total = upstream();", "total", "unresolved", ""],
  // Held out: rename, intermediate conversion, unrelated edit, unknown producer behind a division.
  ["rename", "const n: Cents = 12500;", "n / 100", "defect", "$1.25"],
  ["intermediate", "const x: Cents = 12500;\nconst part = x / 100;", "part", "defect", "$1.25"],
  ["unrelated", "const total: Cents = 12_500;", "total", "correct", "$125.00"],
  ["opaque-scale", "const cents = upstream();", "cents / 100", "unresolved", ""],
] as const;

it("compares stored decisions at equal offline budgets", async () => {
  const started = performance.now();
  freshDb();
  const results = [];
  let tp = 0,
    fp = 0,
    fn = 0,
    abstentions = 0,
    citations = 0,
    exact = 0,
    calls = 0;
  for (const [name, binding, arg, expected, amount] of cases) {
    const files: Record<string, string> = {
      "src/display.ts": formatter,
      "src/export.ts": `import { display, type Cents } from './display';\n${binding}\nexport const invoice = display(${arg});`,
      "src/other.ts": name === "unrelated" ? "export const unrelated = 42;" : "export const unrelated = 1;",
    };
    const { projectId, job } = await analyze(fromStrings(files), name);
    expect(job.status).toBe("succeeded");
    calls += (job.summary as { usage: { calls: number } }).usage.calls;
    // Search by behavior, including legacy findings without structured evidence.
    const relevant = projectRows(schema.findings, projectId).filter(f =>
      f.category === "Correctness" && /cents?\b|dollar|conversion|unit|display/i.test(f.title + " " + f.whatHappens));
    const row = relevant[0];
    const e = row?.investigation;
    const actual = e?.verdict ?? "absent";
    const positive = relevant.some(f => f.verification === "verified" && (!f.investigation || f.investigation.verdict === "defect"));
    if (expected === "defect") {
      if (positive) tp++;
      else fn++;
    } else if (positive) fp++;
    if (expected === "unresolved" && actual === expected && !row?.patch && !e?.correction && e?.question?.includes("unit"))
      abstentions++;
    for (const s of e?.support ?? []) {
      citations++;
      if (
        files[s.path]
          ?.split("\n")
          .slice(s.startLine - 1, s.endLine)
          .join("\n") === s.quote
      )
        exact++;
    }
    results.push({
      name,
      actual,
      amount: !!row?.whatHappens.includes(amount),
      both: new Set(e?.support.map((s) => s.path)).size === 2,
      patch: expected !== "defect" || !!(row?.patch && e?.patch?.staticCheck === "passed" && !e.patch.behaviorTested),
    });
  }
  const { projectId, job: kmsJob } = await analyze(
    fromStrings({
      "index.ts": "export const version = 1;",
      "package.json": JSON.stringify({ dependencies: { "@aws-sdk/client-kms": "3.0.0" } }),
    }),
    "kms",
  );
  calls += (kmsJob.summary as { usage: { calls: number } }).usage.calls;
  const kms = loadAssurance(projectId).security.controls.find((c) => c.key === "encryption")!;
  if (kms.status === "present") fp++;
  console.log(
    JSON.stringify({
      results,
      kms: kms.status,
      tp,
      fp,
      fn,
      abstentions,
      citations,
      exact,
      calls,
      ms: Math.round(performance.now() - started),
      peakKiB: process.resourceUsage().maxRSS,
    }),
  );
  expect(results.map((r) => r.actual)).toEqual(cases.map((c) => c[3]));
  expect(results.every((r) => r.both && r.amount && r.patch)).toBe(true);
  expect([tp, fp, fn, abstentions, exact]).toEqual([3, 0, 0, 2, citations]);
});

it("preserves the decision in reports, fix instructions, offline Ask and a bundle round trip", async () => {
  const { buildBundle, importBundle } = await import("@/lib/bundle");
  const { buildFixPrompt } = await import("@/lib/review/fixprompt");
  const { askRepository } = await import("@/lib/ask");
  const { buildMarkdown } = await import("@/lib/export");
  freshDb();
  const { projectId } = await analyze(
    fromStrings({
      "display.ts": formatter,
      "caller.ts":
        "import {display,type Cents} from './display';\nconst charge: Cents = 25000;\nexport const amount = display(charge / 100);",
    }),
  );
  const row = projectRows(schema.findings, projectId).find((f) => f.analyzer === "brody-contracts/units")!;
  const imported = await importBundle((await buildBundle(projectId)).body);
  expect(projectRows(schema.findings, imported.projectId).find((f) => f.code === row.code)?.investigation).toEqual(row.investigation);
  const answer = await askRepository(imported.projectId, "Explain " + row.code);
  expect(new Set(answer.citations.map((c) => c.path))).toEqual(new Set(["display.ts", "caller.ts"]));
  for (const text of [answer.answer, buildFixPrompt(projectId).markdown, buildMarkdown(projectId)]) {
    expect(text).toContain("$2.50");
    expect(text).toContain("$250.00");
  }
});
