import { expect, it } from "vitest";
import { projectRows, schema } from "@/lib/db/client";
import { analyze, freshDb, fromStrings } from "./helpers";

async function review(body: string, checks = "expect(scale(2)).toBe(120); expect(scale(-3)).toBe(-180);", prefix = "") {
  freshDb();
  const { projectId, job } = await analyze(
    fromStrings({
      "src/amount.ts": "export const factor = 60;",
      "src/convert.ts":
        "import { factor as n } from './amount.js';\nexport function convert(x: number) {\n  " + body + "\n}",
      "src/index.ts": "export {convert as duration} from './convert.js';",
      "src/test.ts":
        "import {it, expect} from 'vitest';\nimport {duration as scale} from './index.js';\nit('value', () => {\n" +
        prefix +
        "\n" +
        checks +
        "\n});",
    }),
  );
  expect(job.status).toBe("succeeded");
  return projectRows(schema.findings, projectId).filter((f) => f.analyzer === "brody-contracts/examples");
}

it("follows a JS extension to TS, renamed re-exports and a constant behind an upstream example", async () => {
  const [r] = await review("return Math.trunc(x / n);");
  expect(r?.investigation?.verdict).toBe("defect");
  expect(new Set(r.investigation!.support.map((e) => e.path))).toEqual(
    new Set(["src/test.ts", "src/convert.ts", "src/index.ts", "src/amount.ts"]),
  );
  expect(r.patch).toContain("+  return Math.trunc(x * n);");
  expect(r.investigation?.patch).toMatchObject({ staticCheck: "passed", behaviorTested: false });
  expect(r.investigation?.patch?.reason).toContain("2");
});
it("checks only the stated numeric examples", async () => {
  const [r] = await review("return x * n;");
  expect(r?.investigation?.verdict).toBe("correct");
  expect(r.patch).toBeNull();
});
it("asks about contradictory examples without editing the source", async () => {
  const [r] = await review("return x * n;", "expect(scale(2)).toBe(120); expect(scale(2)).toBe(121);");
  expect(r?.investigation?.verdict).toBe("unresolved");
  expect(r.patch).toBeNull();
});
it("never follows a shadowed binding or evaluates an effectful expression", async () => {
  expect(await review("return x * n;", undefined, "const scale = () => 12;")).toEqual([]);
  expect(await review("return globalThis.sideEffect(x);")).toEqual([]);
  expect(await review("return x * n;", "// expect(scale(1)).toBe(12);")).toEqual([]);
});
it("withholds an ambiguous single-example edit", async () => {
  const [r] = await review("return x + n;", "expect(scale(1)).toBe(60);");
  expect(r?.investigation?.verdict).toBe("defect");
  expect(r.patch).toBeNull();
});

it("identifies nested scalar contract mismatches without copying string values or conflating scopes", async () => {
  freshDb();
  const { projectId } = await analyze(
    fromStrings({
      "index.ts": "export const version=1;",
      "config.json": JSON.stringify({
        $schema: "./schema.json",
        writer: { mode: "unpublished-name", limit: 12 },
        reader: { limit: 10 },
      }),
      "schema.json": JSON.stringify({
        $schema: "https://json-schema.org/draft/2020-12/schema",
        properties: {
          writer: { properties: { mode: { const: "other-name" }, limit: { const: 10 } } },
          reader: { properties: { limit: { const: 10 } } },
        },
      }),
    }),
  );
  const rows = projectRows(schema.findings, projectId).filter((r) => r.analyzer === "brody-contracts/schema");
  expect(rows.map((r) => r.investigation?.cause).sort()).toEqual(["schema/writer.limit", "schema/writer.mode"]);
  expect(JSON.stringify(rows)).not.toMatch(/unpublished-name|other-name/);
});

it("compares the generated patch byte for byte with a trusted implementation and exercises that implementation", async () => {
  // This is Brody-owned code compiled with the test. Never evaluate a string, diff or imported project.
  function scale(x: number) {
    return x * 60;
  }
  const trusted = "export " + scale.toString();
  const altered = trusted.replace("*", "/");
  expect(altered).not.toBe(trusted);
  freshDb();
  const { projectId } = await analyze(
    fromStrings({
      "lib.js": altered,
      "lib.test.js":
        "import assert from 'node:assert';\nimport {scale} from './lib.js';\nassert.strictEqual(scale(1),60);\nassert.strictEqual(scale(-3),-180);",
    }),
  );
  const r = projectRows(schema.findings, projectId).find((f) => f.analyzer === "brody-contracts/examples");
  expect(r?.patch).toBeTruthy();
  const { applyUnifiedDiff } = await import("@/lib/review/patch");
  expect(applyUnifiedDiff(altered, r!.patch!).result).toBe(trusted);
  expect([scale(1), scale(-3), scale(0), scale(1.75)]).toEqual([60, -180, 0, 105]);
});

it("keeps an independent opinion and a contract together only for an identical correction", async () => {
  const { MockProvider, setAIProvider } = await import("./helpers");
  freshDb();
  const caller =
    "import {scale} from './scale.js';\nimport {expect} from 'vitest';\nexpect(scale(2)).toBe(120);\nexpect(scale(3)).toBe(180);";
  const provider = new MockProvider(({ task }) => {
    if (task === "review:reliability")
      return {
        findings: [
          {
            title: "Incorrect conversion",
            category: "Correctness",
            confidence: "High",
            severity: "Medium",
            path: "scale.js",
            startLine: 3,
            endLine: 3,
            evidenceQuote: "  return x / 60;",
            whatHappens: "Division disagrees with the examples.",
            whyItMatters: "Incorrect output",
            businessImpact: "",
            remediation: "Multiply.",
            suggestedPatch: "@@ -3 +3 @@\n-  return x / 60;\n+  return x * 60;",
            relatedSymbols: ["scale"],
          },
        ],
      };
    if (task === "review:verify")
      return {
        verdicts: [
          {
            index: 0,
            verdict: "confirmed",
            reason: "The product matches both expected values.",
            adjustedSeverity: "unchanged",
          },
        ],
      };
    if (task.startsWith("review:")) return { findings: [] };
    return undefined;
  });
  setAIProvider(provider);
  try {
    const { projectId } = await analyze(
      fromStrings({ "scale.js": "// units\nexport function scale(x) {\n  return x / 60;\n}\n", "scale.test.js": caller }),
    );
    const rows = projectRows(schema.findings, projectId).filter(
      (r) => r.analyzer === "brody-contracts/examples" || r.origin === "ai",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].investigation?.opinions.join(" ")).toContain("Division");
    expect(rows[0].investigation?.patch?.staticCheck).toBe("passed");
    for (const task of ["review:reliability", "review:verify"])
      expect(provider.calls.find((c) => c.task === task)?.prompt).toContain("expect(scale(2)).toBe(120);");
  } finally {
    setAIProvider(null);
  }
});

it("uses JS strict equality for a branch and Object.is for the test contract, preserving signed zero", async () => {
  const examples = "expect(scale(-6)).toBe(0); expect(scale(14)).toBe(2);";
  const before = await review("const y = x / 7; return Math.trunc(y);", examples);
  expect(before[0].investigation?.verdict).toBe("defect");
  expect(before[0].whatHappens).toContain("-0");
  const after = await review("const y = x / 7; const z = Math.trunc(y); return z === 0 ? 0 : z;", examples);
  expect(after[0].investigation?.verdict).toBe("correct");
  expect(await review("const y = y; return y;", examples)).toEqual([]);
  expect(await review("const y = n; const n = x; return y;", examples)).toEqual([]);
  expect(await review("let y = x / 7; return y;", examples)).toEqual([]);
});

it("distinguishes floor from truncation on fractional negative values", async () => {
  const checks = "expect(scale(-1.11)).toBe(-66); expect(scale(1.11)).toBe(66);";
  expect((await review("return Math.floor(x * n);", checks))[0].investigation?.verdict).toBe("defect");
  expect((await review("return Math.trunc(x * n);", checks))[0].investigation?.verdict).toBe("correct");
});
