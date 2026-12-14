import { z } from "zod";

const line = z.number().int().positive();
const excerpt = z
  .object({ path: z.string(), startLine: line, endLine: line, quote: z.string() })
  .refine((s) => s.startLine <= s.endLine && s.quote.split("\n").length === s.endLine - s.startLine + 1);
const edge = z.object({
  from: z.string(),
  to: z.string(),
  kind: z.string(),
  confidence: z.number().min(0).max(1),
  line: line.optional(),
});

export const investigationSchema = z
  .object({
    version: z.literal(1),
    cause: z.string(),
    claim: z.string(),
    expected: z.string(),
    source: z.string(),
    match: z.enum(["exact", "ambiguous", "missing", "indexed"]),
    support: z.array(excerpt),
    contrary: z.array(excerpt),
    context: z.array(excerpt),
    edges: z.array(edge),
    alternative: z.string(),
    assumptions: z.array(z.string()),
    question: z.string().optional(),
    verdict: z.enum(["correct", "defect", "unresolved", "observation", "model_property"]),
    opinions: z.array(z.string()),
    proofs: z.array(
      z.object({ ref: z.string(), property: z.string(), model: z.string(), assumptions: z.array(z.string()), audit: z.string() }),
    ),
    correction: z.string().optional(),
    assertion: z.string().optional(),
    patch: z
      .object({
        applies: z.boolean(),
        staticCheck: z.enum(["passed", "failed", "unknown"]),
        behaviorTested: z.literal(false),
        reason: z.string(),
      })
      .optional(),
  })
  .refine((i) => i.verdict !== "unresolved" || !!i.question)
  .refine((i) => i.verdict !== "defect" || (i.match === "exact" && i.support.length > 0))
  .refine((i) => i.verdict !== "model_property" || i.proofs.length > 0);
export type Investigation = z.infer<typeof investigationSchema>;
export type Excerpt = z.infer<typeof excerpt>;

export function describeDecision(e: Investigation): string[] {
  return [
    `Decision · ${e.verdict.replace("_", " ")}. ${e.claim}`,
    `Expected · ${e.expected} (${e.source})`,
    `Source match · ${e.match}`,
    `Alternative · ${e.alternative}`,
    ...e.assumptions.map((a) => `Unresolved · ${a}`),
    ...(e.question ? [`Next question · ${e.question}`] : []),
    ...e.edges.map((r) => `${r.from}${r.line ? ":" + r.line : ""} → ${r.to} (${r.kind}, confidence ${r.confidence})`),
    ...e.opinions.map((x) => `Model opinion · ${x}`),
    ...e.proofs.map(
      (p) =>
        `Lean · ${p.ref} proves only ${p.property} in ${p.model}. Assumptions · ${p.assumptions.join(", ") || "none recorded"}. Audit · ${p.audit}`,
    ),
    ...(e.assertion ? [`Regression assertion · ${e.assertion}`] : []),
    ...(e.patch
      ? [
          `Patch · ${e.patch.applies ? "applies" : "does not apply"}. Static check ${e.patch.staticCheck}. ${e.patch.reason} Behavior has not been independently tested.`,
        ]
      : []),
  ];
}

export function citations(e: Investigation) {
  return (["support", "contrary", "context"] as const).flatMap((role) => e[role].map((s) => ({ ...s, role })));
}
