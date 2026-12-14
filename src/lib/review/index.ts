import { exampleDecisions } from "./examples";
import { configurationContracts } from "./contracts";
import { eq } from "drizzle-orm";
import type { FileChecks } from "../parse/types";
import { runEslint, runGo, runPython, runTypeScriptSyntax, type AnalyzerStatus } from "../analysis/analyzers";
import { scanText } from "../analysis/rules";
import { structuralFindings } from "../analysis/structural";
import { scanAssurance, type AssuranceScan } from "../assurance";
import { config } from "../config";
import { getDb, schema, projectRows } from "../db/client";
import type { Architecture } from "../discover/types";
import { loadProjectFiles } from "../graph/build";
import { UsageMeter, type AIProvider } from "../ai";
import { formalAvailability, runFormalVerification, type FormalReport } from "../formal";
import { newId } from "../util/ids";
import { investigate, record, addProof, masked } from "./investigate";
import { investigationSchema } from "./evidence";
import { applyUnifiedDiff, checkPatch } from "./patch";
import { unitDecisions } from "./units";
import { runAiReview } from "./ai";
import { assignCodes, dedupe, verifyDeterministic, verifyWithAI } from "./verify";
import { SEVERITY_ORDER, type FindingDraft } from "./types";
import { pushAll } from "../util/arrays";

export * from "./types";

export interface StaticReviewResult {
  drafts: FindingDraft[];
  analyzers: AnalyzerStatus[];
  /** Controls, PII inventory and privacy findings, reused by the security and privacy assessments. */
  assurance: AssuranceScan;
}

/** Deterministic analysis: pattern rules, language analyzers, structural checks. Never uses AI. */
export async function runStaticReview(projectId: string, arch: Architecture, checks?: Map<string, FileChecks>): Promise<StaticReviewResult> {
  const files = loadProjectFiles(projectId).filter((f) => !f.isExcluded);
  const symbols = projectRows(schema.symbols, projectId);
  const drafts: FindingDraft[] = [];
  const analyzers: AnalyzerStatus[] = [];

  let ruleHits = 0;
  for (const f of files) {
    if (!f.text || f.classification === "lockfile" || f.classification === "docs" || f.isGenerated) continue;
    const found = scanText(f.path, f.language, f.text, f.isTest);
    ruleHits += found.length;
    pushAll(drafts, found);
  }
  analyzers.push({ name: "brody-rules", status: "ran", detail: "Built-in deterministic pattern rules (security, reliability, performance, operations).", findings: ruleHits, files: files.length });

  const structural = structuralFindings(files, symbols, arch);
  pushAll(drafts, structural);
  analyzers.push({ name: "brody-structure", status: "ran", detail: "Structural checks over the repository model (size, complexity, tests, operations, dependencies, secrets).", findings: structural.length });

  const assurance = scanAssurance(files, arch);
  pushAll(drafts, assurance.drafts);
  analyzers.push({ name: "brody-privacy", status: "ran", detail: `Personal-data inventory (${assurance.inventory.length} field${assurance.inventory.length === 1 ? "" : "s"}), security and privacy controls, and privacy checks (password storage, sensitive fields, erasure, personal data in source).`, findings: assurance.drafts.length });

  if (config.staticAnalysis.enabled) {
    const tsr = runTypeScriptSyntax(files, checks);
    pushAll(drafts, tsr.findings);
    analyzers.push(tsr.status);
    const es = await runEslint(files, checks);
    pushAll(drafts, es.findings);
    analyzers.push(es.status);
    const py = await runPython(files);
    pushAll(drafts, py.findings);
    pushAll(analyzers, py.statuses);
    const go = await runGo(files);
    pushAll(drafts, go.findings);
    pushAll(analyzers, go.statuses);
  } else {
    analyzers.push({ name: "language-analyzers", status: "skipped", detail: "Disabled by STATIC_ANALYSIS=off.", findings: 0 });
  }
  return { drafts: dedupe(drafts), analyzers, assurance };
}

export interface FullReviewResult {
  findings: number;
  verified: number;
  needsVerification: number;
  rejected: number;
  ai: { ran: boolean; passes: { key: string; label: string; calls: number; findings: number; failed: number }[]; reviewedFiles: number; failures: { task: string; error: string }[] };
  analyzers: AnalyzerStatus[];
  /** Lean 4 formal verification of the most complex functions, with each proof linked to the finding it produced. */
  formal: FormalReport;
  assurance: AssuranceScan;
}

/** The review's pipeline stages, in order. A stage that cannot run is reported with the reason. */
export type ReviewStage = "static" | "review" | "formal" | "verify";

/** Full review: static + AI candidates -> verification -> dedupe -> persisted findings with stable codes. */
export async function runReview(opts: {
  projectId: string;
  arch: Architecture;
  provider: AIProvider | null;
  meter: UsageMeter;
  onProgress?: (msg: string) => void;
  onStage?: (stage: ReviewStage, skipped?: string) => void;
  isCancelled?: () => boolean;
  /** Per-file checks already computed while parsing; the static stage reuses them instead of repeating the work. */
  checks?: Map<string, FileChecks>;
}): Promise<FullReviewResult> {
  const { projectId, arch, provider, meter } = opts;
  const db = getDb();
  opts.onStage?.("static");
  const stat = await runStaticReview(projectId, arch, opts.checks);
  opts.onProgress?.(`Static analysis produced ${stat.drafts.length} findings across ${stat.analyzers.filter((a) => a.status === "ran").length} analyzers`);

  const files = loadProjectFiles(projectId).filter((f) => !f.isExcluded);
  const filesByPath = new Map(files.map((f) => [f.path, f]));
  const symbols = projectRows(schema.symbols, projectId);
  const rels = projectRows(schema.relationships, projectId);
  const ctx = { filesByPath, symbols, rels };

  const decisions = await unitDecisions(ctx,opts.isCancelled);
  decisions.push(...exampleDecisions(ctx, opts.isCancelled));
  decisions.push(...await configurationContracts(ctx,stat.assurance.controls,opts.isCancelled));
  stat.analyzers.push({name:"brody-contracts", status:"ran", findings:decisions.length, detail:"Checked typed unit conversions, numeric test examples and local configuration contracts."});
  stat.drafts.push(...decisions);
  let aiDrafts: FindingDraft[] = [];
  let passes: { key: string; label: string; calls: number; findings: number; failed: number }[] = [];
  let reviewedFiles = 0;
  if (provider && !opts.isCancelled?.()) {
    opts.onStage?.("review");
    const ai = await runAiReview({ provider, meter, projectId, files, arch, contracts: decisions, onProgress: opts.onProgress, isCancelled: opts.isCancelled });
    aiDrafts = ai.drafts;
    passes = ai.passes;
    reviewedFiles = ai.reviewedFiles.length;
  } else opts.onStage?.("review", "No AI provider");

  // Deterministic verification: drops AI findings that cite missing files or quote code that is not there.
  let candidates: FindingDraft[] = [];
  let droppedUngrounded = 0;
  for (const d of aiDrafts) {
    const v = verifyDeterministic(d, ctx);
    if (v) candidates.push(v);
    else droppedUngrounded++;
  }
  if (droppedUngrounded) opts.onProgress?.(`Dropped ${droppedUngrounded} AI candidate(s) whose cited code could not be found in the repository`);

  const ranked = [...candidates,...stat.drafts.filter(d => !d.investigation && (d.category === "Security" || d.category === "Privacy"))]
    .sort((a,b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  for (const d of ranked.slice(0,config.ai.maxFindingsVerified)) {
    if (opts.isCancelled?.()) break;
    d.investigation ??= record(d,ctx);
    const examples = decisions.find(c => c.analyzer === "brody-contracts/examples" && c.filePath === d.filePath &&
      d.startLine && c.startLine! <= d.startLine && c.endLine! >= d.startLine);
    if (examples?.investigation) {
      d.investigation.context.push(...examples.investigation.support.filter(s => s.path !== d.filePath).slice(0,8));
      d.investigation.edges.push(...examples.investigation.edges);
    } else await investigate(d,projectId,ctx);
  }

  // Formal verification: Lean settles the claims it can model (a proof outranks an opinion) and hunts for defects in the
  // most complex functions. Claims it settles skip the AI verifier.
  const avail = opts.isCancelled?.() ? { lean: null, reason: "Cancelled" } : await formalAvailability(provider);
  let formal: FormalReport = { status: "skipped", reason: avail.reason, generatedAt: Date.now(), targets: [], totals: { targets: 0, checked: 0, proved: 0, defects: 0, guarantees: 0, claimsConfirmed: 0, claimsRefuted: 0, disputed: 0, unproven: 0 } };
  let formalDrafts: FindingDraft[] = [];
  const settled = new Set<number>();
  if (provider && avail.lean) {
    opts.onStage?.("formal");
    const run = await runFormalVerification({ provider, meter, lean: avail.lean, files: filesByPath, symbols, rels, candidates, onProgress: opts.onProgress, isCancelled: opts.isCancelled });
    formal = run.report;
    formalDrafts = run.drafts;
    for (const [i, v] of run.verdicts) {
      settled.add(i);
      const c = candidates[i];
      candidates[i] = { ...c, verification: v.verdict === "confirmed" ? "verified" : "rejected", confidence: v.verdict === "confirmed" ? "High" : c.confidence, formalRef: v.formalRef, verificationNote: [c.verificationNote, v.note].filter(Boolean).join("; ") };
    }
  } else opts.onStage?.("formal", avail.reason ?? "Unavailable");

  opts.onStage?.("verify");
  if (provider && candidates.length && !opts.isCancelled?.()) {
    const open = candidates.filter((_, i) => !settled.has(i));
    const checked = open.length ? await verifyWithAI({ provider, meter, candidates: open, ctx, isCancelled: opts.isCancelled }) : [];
    let k = 0;
    candidates = candidates.map((c, i) => (settled.has(i) ? c : checked[k++]));
  }
  const rejected = candidates.filter((c) => c.verification === "rejected").length + droppedUngrounded;
  candidates = candidates.filter((c) => c.verification !== "rejected");
  // AI findings that were never checked by the AI verifier stay flagged "needs verification".
  const all = [...stat.drafts, ...formalDrafts, ...candidates];
  for (const d of all) {
    d.investigation ??= record(d,ctx);
    addProof(d,formal);
    if (d.investigation.verdict === "unresolved") d.verification = "needs_verification";
  }
  // Merge a model hypothesis only when the proposed edit reproduces the
  // exact correction for this contract. Overlapping lines alone are ambiguous.
  for (const c of candidates) {
    if (c.category !== "Correctness" || !c.patch || c.investigation?.match !== "exact" || !c.filePath) continue;
    const original = filesByPath.get(c.filePath)?.text;
    if (!original) continue;
    const proposed = applyUnifiedDiff(original,c.patch);
    if (!proposed.ok) continue;
    const same = decisions.filter(d => d.filePath === c.filePath && d.patch && d.investigation?.verdict === "defect" &&
      d.startLine! <= c.endLine! && c.startLine! <= d.endLine! && applyUnifiedDiff(original,d.patch).result === proposed.result);
    if (same.length === 1) {
      c.investigation.cause = same[0].investigation!.cause;
      c.investigation.opinions.push(masked(c.whatHappens));
    }
  }
  const merged = dedupe(all);
  for (const d of merged) {
    const e = d.investigation!;
    const f = ctx.filesByPath.get(d.filePath ?? "");
    if (d.patch && f?.text && !opts.isCancelled?.()) {
      e.patch = await checkPatch(d,f,ctx);
      if (e.patch.staticCheck === "passed") {
        e.assertion ??= `Assert that ${d.analyzer} reports zero occurrences in ${f.path} and verify the expected output with a regression test.`;
      } else d.patch = undefined;
    } else d.patch = undefined;
    if (d.evidence) d.evidence = masked(d.evidence);
    if (d.origin !== "static") {
      d.title = masked(d.title);
      d.whatHappens = masked(d.whatHappens);
      d.whyItMatters = masked(d.whyItMatters);
      d.businessImpact = d.businessImpact && masked(d.businessImpact);
      d.remediation = masked(d.remediation);
      d.verificationNote = d.verificationNote && masked(d.verificationNote);
    }
    if (e.verdict === "unresolved" && !d.patch) d.remediation = e.question!;
  }
  const coded = assignCodes(merged);
  // Link every proof to the finding it produced or settled, so the report can show the Lean source beside it.
  const codeByRef = new Map(coded.flatMap(f => f.investigation!.proofs.map(p => [p.ref,f.code] as const)));
  for (const t of formal.targets) for (const p of t.properties) p.findingCode = codeByRef.get(`${t.id}/${p.theorem}`);

  // Area assignment for filtering.
  db.transaction((tx) => {
    tx.delete(schema.findings).where(eq(schema.findings.projectId, projectId)).run();
    const rows = coded.map((f) => ({
      id: newId("fnd"), projectId, code: f.code, title: f.title, category: f.category, severity: f.severity, confidence: f.confidence, origin: f.origin, analyzer: f.analyzer ?? null,
      filePath: f.filePath ?? null, startLine: f.startLine ?? null, endLine: f.endLine ?? null, evidence: f.evidence ?? null, whatHappens: f.whatHappens, whyItMatters: f.whyItMatters,
      businessImpact: f.businessImpact ?? null, remediation: f.remediation, patch: f.patch ?? null, relatedComponents: f.relatedComponents ?? [], verification: f.verification ?? "needs_verification",
      investigation: investigationSchema.parse(f.investigation), verificationNote: f.verificationNote ?? null, area: (f.filePath ? filesByPath.get(f.filePath)?.area : null) ?? null,
    }));
    for (let i = 0; i < rows.length; i += 100) tx.insert(schema.findings).values(rows.slice(i, i + 100)).run();
  });

  return {
    findings: coded.length,
    verified: coded.filter((f) => f.verification === "verified").length,
    needsVerification: coded.filter((f) => f.verification !== "verified").length,
    rejected,
    ai: { ran: !!provider, passes, reviewedFiles, failures: meter.failures },
    analyzers: stat.analyzers,
    formal,
    assurance: stat.assurance,
  };
}
