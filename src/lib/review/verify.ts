import { z } from "zod";
import { config } from "../config";
import type { SymbolRow, RelationshipRow } from "../db/schema";
import type { LoadedFile } from "../graph/build";
import { renderEvidence, SAFETY_PREAMBLE, tryAnalyze, untrusted, UsageMeter, type AIProvider } from "../ai";
import { mapLimit } from "../util/concurrency";
import { sliceLines } from "../util/text";
import { applyUnifiedDiff } from "./patch";
import { CATEGORY_PREFIX, SEVERITY_ORDER, type Category, type FindingDraft, type Severity } from "./types";

import { record, masked, causeOf } from "./investigate";

export interface VerifyContext {
  filesByPath: Map<string, LoadedFile>;
  symbols: SymbolRow[];
  rels: RelationshipRow[];
}

/**
 * Deterministic verification of an AI candidate against the real source.
 * Rejects findings that cite files or code that do not exist, re-anchors line
 * numbers to where the quoted evidence actually appears, and validates any
 * suggested patch by applying it to the real file.
 */
export function verifyDeterministic(d: FindingDraft, ctx: VerifyContext): FindingDraft | null {
  if (d.origin !== "ai") return d;
  const notes: string[] = [];
  const file = d.filePath ? ctx.filesByPath.get(d.filePath) : undefined;
  if (!file || !file.text) {
    return null; // cites a file that does not exist in the repository
  }
  const text = file.text;
  const lines = text.replace(/\r\n/g,"\n").split("\n");
  const raw = (d.evidence ?? "").replace(/\r\n/g,"\n").split("\n");
  const numbered = raw.every(l => /^\d+: /.test(l));
  const quote = numbered ? raw.map(l => l.replace(/^\d+: /, "")) : raw;
  const positions: number[] = [];
  // Only allow omitted indentation on the first line. Never fold internal whitespace.
  if (quote.join("").trim()) for (let i = 0; i <= lines.length - quote.length; i++) {
    if (quote.every((l,j) => lines[i+j] === l || (!j && !numbered && lines[i].trimStart() === l))) positions.push(i+1);
  }
  const named = positions.length > 1 ? positions.filter(n => ctx.symbols.some(s => s.filePath === file.path &&
    s.startLine <= n && s.endLine >= n+quote.length-1 && (d.relatedComponents?.includes(s.qualifiedName) || d.relatedComponents?.includes(s.name)))) : positions;
  if (named.length !== 1) {
    if (d.confidence === "High" || d.severity === "Critical" || d.severity === "High") return null;
    const match = positions.length ? "ambiguous" : "missing";
    return {...d, evidence:undefined, patch:undefined, confidence:"Low", verification:"needs_verification",
      verificationNote: match === "missing" ? "quoted evidence was not found verbatim in the file" : "ambiguous repeated excerpt",
      investigation:record(d,ctx,match)};
  }
  const start = named[0], end = start + quote.length - 1;
  if (start !== d.startLine) notes.push(`line range re-anchored from ${d.startLine} to ${start}`);
  const evidence = masked(lines.slice(start-1,end).join("\n")).split("\n").map((l,i) => `${start+i}: ${l}`).join("\n");

  // Reachability: are there callers of the enclosing symbol?
  const enclosing = ctx.symbols.filter((s) => s.filePath === file.path && s.startLine <= start && s.endLine >= end).sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0];
  if (enclosing) {
    const callers = ctx.rels.filter((r) => r.targetId === enclosing.id && ["CALLS", "ROUTES_TO", "USES", "INSTANTIATES"].includes(r.kind)).length;
    if (callers === 0 && !enclosing.exported && enclosing.kind !== "endpoint") notes.push(`enclosing ${enclosing.kind} ${enclosing.qualifiedName} has no known callers in the repository (possibly dead code)`);
    else if (callers > 0) notes.push(`enclosing ${enclosing.kind} ${enclosing.qualifiedName} has ${callers} known caller(s)`);
    const related = new Set(d.relatedComponents ?? []);
    related.add(enclosing.qualifiedName);
    d = { ...d, relatedComponents: [...related].slice(0, 8) };
  }
  if (file.isTest) { notes.push("finding is in a test file"); d = { ...d, severity: downgrade(d.severity) }; }

  // Patch validation.
  let patch = d.patch;
  if (patch) {
    const applied = applyUnifiedDiff(text, patch);
    if (!applied.ok) { notes.push(`suggested patch discarded: ${applied.reason}`); patch = undefined; }
    else notes.push("suggested patch applies cleanly to the current file");
  }
  const v: FindingDraft = { ...d, startLine:start, endLine:end, evidence, patch, verification:"needs_verification", confidence:d.confidence === "High" ? "Medium" : d.confidence, verificationNote:notes.join("; ") || undefined };
  v.investigation = record(v, ctx, "exact");
  if (d.patch && !patch) v.investigation.patch = {applies:false, staticCheck:"unknown", behaviorTested:false, reason:"Diff did not match the snapshot."};
  return v;
}

function downgrade(s: Severity): Severity {
  const i = SEVERITY_ORDER.indexOf(s);
  return SEVERITY_ORDER[Math.min(SEVERITY_ORDER.length - 1, i + 1)];
}

const VerdictSchema = z.object({
  verdicts: z.array(z.object({
    index: z.number(),
    verdict: z.enum(["confirmed", "needs_verification", "rejected"]),
    reason: z.string(),
    contract: z.object({path:z.string(), quote:z.string(), expectation:z.string()}).optional(),
    counterEvidence: z.object({path:z.string(), quote:z.string()}).optional(),
    adjustedSeverity: z.enum(["Critical", "High", "Medium", "Low", "Informational", "unchanged"]),
  })),
});

/** AI verification pass: a second, adversarial look at each candidate with the surrounding code and callers. */
export async function verifyWithAI(opts: {
  provider: AIProvider;
  meter: UsageMeter;
  candidates: FindingDraft[];
  ctx: VerifyContext;
  isCancelled?: () => boolean;
}): Promise<FindingDraft[]> {
  const { provider, meter, ctx } = opts;
  const budget = config.ai.contextCharBudget;
  const ranked = opts.candidates.map((c, i) => ({ c, i })).sort((a, b) => SEVERITY_ORDER.indexOf(a.c.severity) - SEVERITY_ORDER.indexOf(b.c.severity));
  const toCheck = ranked.slice(0, config.ai.maxFindingsVerified);
  const batches: typeof toCheck[] = [];
  let cur: typeof toCheck = [];
  let used = 0;
  for (const item of toCheck) {
    const size = 1800;
    if (cur.length && (used + size > budget || cur.length >= 6)) { batches.push(cur); cur = []; used = 0; }
    cur.push(item);
    used += size;
  }
  if (cur.length) batches.push(cur);
  const result = [...opts.candidates];
  await mapLimit(batches, config.ai.concurrency, async (batch) => {
    if (opts.isCancelled?.()) return;
    const visible = batch.map(({ c }, n) => {
      const f = ctx.filesByPath.get(c.filePath ?? "");
      const start = Math.max(1, (c.startLine ?? 1) - 12);
      const end = Math.min(f?.lines ?? 1, (c.endLine ?? 1) + 20);
      const enclosing = ctx.symbols.filter((s) => s.filePath === c.filePath && s.startLine <= (c.startLine ?? 0) && s.endLine >= (c.endLine ?? 0)).sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0];
      const callers = enclosing ? ctx.rels.filter((r) => r.targetId === enclosing.id && ["CALLS", "ROUTES_TO", "USES"].includes(r.kind)).slice(0, 6).map((r) => `${r.kind} from ${r.filePath ?? "?"}:${r.line ?? "?"}`) : [];
      const ev = renderEvidence([...(c.investigation?.context ?? []).map(x => ({...x,text:x.quote})), { path: c.filePath ?? "", startLine: start, endLine: end, text: f?.text ? sliceLines(f.text, start, end) : "" }], Math.min(6000, Math.floor(budget / batch.length)));
      const text = `### Candidate ${n}\nTitle: ${c.title}\nCategory: ${c.category}; claimed severity: ${c.severity}; confidence: ${c.confidence}\nClaim: ${c.whatHappens}\nDecisive question: ${c.investigation?.question ?? "Which contract applies?"}\nConsider: ${c.investigation?.alternative ?? "Caller preconditions"}\nWhy it matters: ${c.whyItMatters}\nCited lines: ${c.filePath}:${c.startLine}-${c.endLine}\nKnown callers of the enclosing code: ${callers.length ? callers.join("; ") : "none found in repository index"}\n${ev.text}`;
      return {text, included:ev.included};
    });
    const blocks = visible.map(x=>x.text).join("\n\n");
    const prompt = `You are auditing candidate code-review findings produced by another reviewer. Be sceptical: your job is to remove false positives.

For each candidate decide:
- "confirmed": the code shown definitely behaves as claimed, and the consequence follows from it.
- "needs_verification": plausible, but depends on facts not visible (untrusted input reaching the code, deployment settings, behaviour elsewhere).
- "rejected": the claim is wrong, already mitigated in the shown code, or purely speculative.
Also set adjustedSeverity if the claimed severity is too high or too low, otherwise "unchanged".
Return one verdict per candidate using its index number. When visible, supply the explicit contract and the strongest counterEvidence, quoting complete lines verbatim. Distinguish omitted context from evidence against a claim.

${untrusted(blocks)}`;
    if (prompt.length > budget || opts.isCancelled?.()) return;
    const res = await tryAnalyze(provider, meter, { task: "review:verify", system: SAFETY_PREAMBLE, prompt, schema: VerdictSchema, maxTokens: 6000 });
    if (!res) return;
    for (const v of res.verdicts) {
      const item = batch[v.index];
      if (!item) continue;
      const cur = result[item.i];
      const note = `AI verification (${v.verdict}): ${v.reason.slice(0, 300)}`;
      const investigation = cur.investigation ?? record(cur,ctx);
      for (const ref of [v.contract,v.counterEvidence]) {
        if (!ref?.quote || ref.quote.length > 1000) continue;
        const found = verifyDeterministic({...cur, confidence:"High", filePath:ref.path, evidence:ref.quote,patch:undefined},ctx);
        const excerpt = found?.investigation?.support[0];
        if (!excerpt || !visible[v.index].included.some(e => e.path === excerpt.path && e.startLine <= excerpt.startLine &&
            e.endLine >= excerpt.endLine && e.text.split("\n").slice(excerpt.startLine-e.startLine,excerpt.endLine-e.startLine+1).join("\n") === excerpt.quote)) continue;
        if ("expectation" in ref && typeof ref.expectation === "string") {
          investigation.expected = masked(ref.expectation);
          investigation.source = `${excerpt.path}:${excerpt.startLine} (model interpretation)`;
          investigation.context.push(excerpt);
        } else investigation.contrary.push(excerpt);
      }
      result[item.i] = {
        ...cur,
        verification: v.verdict === "rejected" ? "rejected" : "needs_verification",
        investigation: {...investigation, opinions:[masked(note)]},
        severity: v.adjustedSeverity !== "unchanged" ? (v.adjustedSeverity as Severity) : cur.severity,
        verificationNote: [cur.verificationNote, masked(note)].filter(Boolean).join("; "),
      };
    }
  });
  return result;
}

/** Shared cause and overlapping location are both required. Recheck inherited patches after this step. */
export function dedupe(drafts: FindingDraft[]): FindingDraft[] {
  // Deterministic results win, then proofs, then model judgement.
  const rank = (d: FindingDraft) => (d.origin === "static" ? 0 : d.origin === "formal" ? 1 : 2);
  const sorted = [...drafts].sort((a, b) => rank(a) - rank(b) || SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  const kept: FindingDraft[] = [];
  for (const d of sorted) {
    const dup = kept.find((k) => {
      if (k.filePath !== d.filePath) return false;
      if (causeOf(k) !== causeOf(d) || k.category !== d.category) return false;
      if (!k.startLine || !d.startLine) return k.title === d.title;
      return d.startLine <= (k.endLine ?? k.startLine) && (d.endLine ?? d.startLine) >= k.startLine;
    });
    if (dup) {
      // Enrich the kept finding with a suggested patch or business impact from the duplicate.
      const a = dup.investigation, b = d.investigation;
      if (a && b) {
        for (const key of ["support","contrary","context","edges","proofs","opinions","assumptions"] as const) {
          for (const x of b[key]) if (!a[key].some(y => JSON.stringify(x) === JSON.stringify(y))) (a[key] as unknown[]).push(x);
        }
        if (b.verdict === "model_property" && a.verdict === "unresolved") {
          a.verdict = b.verdict;
          a.question = undefined;
          dup.verification = "verified";
        }
      }
      if (d.formalRef) dup.formalRef ??= d.formalRef;
      if (!dup.patch && d.patch) dup.patch = d.patch;
      if (!dup.businessImpact && d.businessImpact) dup.businessImpact = d.businessImpact;
      if (d.origin !== dup.origin) dup.verificationNote = [dup.verificationNote, `Also reported by ${d.origin === "ai" ? "AI review" : d.origin === "formal" ? "formal verification (Lean 4)" : d.analyzer}.`].filter(Boolean).join(" ");
      continue;
    }
    kept.push({ ...d, investigation:d.investigation && structuredClone(d.investigation) });
  }
  return kept;
}

export function assignCodes(drafts: FindingDraft[]): (FindingDraft & { code: string })[] {
  const sorted = [...drafts].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || (a.filePath ?? "").localeCompare(b.filePath ?? "") || (a.startLine ?? 0) - (b.startLine ?? 0));
  const counters = new Map<Category, number>();
  return sorted.map((d) => {
    const n = (counters.get(d.category) ?? 0) + 1;
    counters.set(d.category, n);
    return { ...d, code: `${CATEGORY_PREFIX[d.category]}-${String(n).padStart(3, "0")}` };
  });
}
