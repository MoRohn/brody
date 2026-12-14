import type { LoadedFile } from "../graph/build";
import type { FormalReport } from "../formal/types";
import { redactSecrets } from "../ingest/secrets";
import { detectPiiValues } from "../assurance/pii";
import { search } from "../retrieval";
import type { Investigation, Excerpt } from "./evidence";
import type { FindingDraft } from "./types";
import type { VerifyContext } from "./verify";

export function masked(text: string) {
  return redactSecrets(text)
    .split("\n")
    .map((line) =>
      line.length > 2000 ||
      detectPiiValues(line).length ||
      /-----BEGIN |(?:privateKey|secretKey|dataKey|apiKey)\s*[:=]\s*["']/i.test(line)
        ? "[redacted]"
        : line,
    )
    .join("\n");
}

export function cite(f: LoadedFile, start: number, end = start): Excerpt {
  const lines = f.text!.split("\n").slice(start - 1, end);
  return { path: f.path, startLine: start, endLine: start + lines.length - 1, quote: masked(lines.join("\n")) };
}

export function causeOf(d: FindingDraft) {
  if (d.investigation) return d.investigation.cause;
  if (d.analyzer?.startsWith("brody-rules/")) return d.analyzer;
  const claim = d.title + " " + d.whatHappens;
  if (d.category === "Security" && /\beval\b/.test(claim) && /\beval\s*\(/.test(d.evidence ?? "")) return "brody-rules/eval";
  if (d.category === "Security" && /SQL/i.test(claim) && /inject|interpolat|concat/i.test(claim)) return "brody-rules/sql-concat";
  return d.category + "/" + d.title.toLowerCase().trim();
}

export function record(d: FindingDraft, ctx: VerifyContext, match?: Investigation["match"]): Investigation {
  const file = ctx.filesByPath.get(d.filePath ?? "");
  const line = d.startLine;
  const cited =
    file?.text && line && line > 0 && line <= file.lines && (!match || match === "exact")
      ? [cite(file, line, Math.max(line, Math.min(d.endLine ?? line, line + (match === "exact" ? 300 : 8))))]
      : [];
  const security = d.category === "Security" || d.category === "Privacy";
  const unresolved = d.origin === "ai" || security || d.verification === "needs_verification";
  const location = d.relatedComponents?.[0] ?? (d.filePath ? `${d.filePath}:${line ?? 1}` : d.title);
  const requirement =
    d.analyzer === "brody-rules/eval"
      ? "whether the value can come from an untrusted caller or is restricted to a closed set"
      : d.analyzer === "brody-rules/sql-concat"
        ? "whether the interpolated part is constrained or bound separately by the database driver"
        : /secret|credential/i.test(d.title)
          ? "whether the value is a live credential or a nonfunctional fixture, without disclosing it"
          : /authentication check/.test(d.title)
            ? "the route access policy and gateway or middleware bindings"
            : /password/i.test(d.title)
              ? "the password write path and password hashing configuration"
              : /encryption/.test(d.title)
                ? "the field protection policy, writer and storage configuration"
                : /logs|logging/i.test(d.title)
                  ? "the logging policy and redaction applied before the log reaches its sink"
                  : security
                    ? "the applicable data or access policy and enforcement at this operation"
                    : "the caller input and expected result in the implementation or a regression test";
  return {
    version: 1,
    cause: causeOf(d),
    claim: masked(d.whatHappens),
    expected: d.origin === "ai" ? "Proposed expectation pending a source contract. " + masked(d.remediation) : masked(d.remediation),
    source: d.origin === "ai" ? "model hypothesis" : (d.analyzer ?? "review rule"),
    match: match ?? "indexed",
    support: cited,
    context: [],
    contrary: [],
    edges: [],
    alternative: d.alternative
      ? masked(d.alternative)
      : security
        ? "An upstream guard, transformation or external policy may change the outcome."
        : "A caller precondition or intentionally different contract may explain this behavior.",
    assumptions: unresolved ? [`Missing evidence for ${requirement}.`] : [],
    question: d.missingFact ? masked(d.missingFact) : unresolved ? `For ${location}, what establishes ${requirement}?` : undefined,
    verdict: unresolved ? "unresolved" : "observation",
    opinions: [],
    proofs: [],
    correction: unresolved ? undefined : masked(d.remediation),
  };
}

/** Follow one direct edge before falling back to a lexical hit. A retrieval hit is context, never proof. */
export async function investigate(d: FindingDraft, projectId: string, ctx: VerifyContext) {
  const e = d.investigation!;
  if (!e.question || !d.filePath || !d.startLine) return;
  const symbol = ctx.symbols
    .filter((s) => s.filePath === d.filePath && s.startLine <= d.startLine! && s.endLine >= d.startLine!)
    .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0];
  const ids = new Set([symbol?.id, ctx.filesByPath.get(d.filePath)?.id]);
  const incoming = ctx.rels
    .filter(
      (r) =>
        ids.has(r.targetId) &&
        r.filePath &&
        r.filePath !== d.filePath &&
        r.line &&
        ["TESTS", "CALLS", "ROUTES_TO", "USES", "IMPORTS"].includes(r.kind),
    )
    .sort((a, b) => Number(b.kind === "CALLS") - Number(a.kind === "CALLS") || b.confidence - a.confidence);
  for (const r of incoming) {
    const f = ctx.filesByPath.get(r.filePath!);
    if (!f?.text || !r.line || r.line > f.lines) continue;
    e.edges.push({
      from: f.path,
      to: symbol?.id === r.targetId ? symbol.qualifiedName : d.filePath,
      line: r.line,
      kind: r.kind,
      confidence: r.confidence,
    });
    e.context.push(cite(f, Math.max(1, r.line - 1), r.line + 1));
    return;
  }
  const hits = await search(
    projectId,
    [symbol?.name, ...(d.relatedComponents ?? []), d.missingFact ?? d.title].join(" ").slice(0, 200),
    { kinds: ["symbol", "file"], limit: 8, lexicalOnly: true },
  );
  for (const h of hits) {
    const f = h.path && ctx.filesByPath.get(h.path);
    if (
      !f ||
      !f.text ||
      f.path === d.filePath ||
      !h.signals.lexical ||
      (!h.line && !f.isTest && !["config", "schema"].includes(f.classification))
    )
      continue;
    const start = h.line ?? 1;
    e.context.push(cite(f, start, Math.min(h.endLine ?? start + 3, start + 5)));
    return;
  }
}

export function addProof(d: FindingDraft, report: FormalReport) {
  if (!d.formalRef) return;
  const e = d.investigation!;
  for (const t of report.targets)
    for (const p of t.properties) {
      if (
        `${t.id}/${p.theorem}` !== d.formalRef ||
        !p.proved ||
        !t.modelFaithful ||
        !p.audit?.statementMatchesClaim ||
        !p.audit.hypothesesRealistic
      )
        continue;
      e.proofs.push({
        ref: d.formalRef,
        model: `${t.filePath}:${t.startLine} ${t.symbol} (${t.id})`,
        property: masked(p.claim),
        assumptions: [...t.assumptions, ...t.divergences, ...p.axioms].map(masked),
        audit: masked(p.audit.note),
      });
      e.verdict = "model_property";
      e.expected = p.claim;
      e.source = d.formalRef;
      e.assumptions = ["The audit compares a model with source. Deployment and behavior outside those assumptions remain open."];
      e.question = undefined;
      e.correction = masked(d.remediation);
    }
}
