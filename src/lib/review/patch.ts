import { exampleDecisions } from "./examples";
import { scanText } from "../analysis/rules";
import type { LoadedFile } from "../graph/build";
import { grammarKeyFor, parseWithTreeSitter } from "../parse/treesitter";
import type { Investigation } from "./evidence";
import type { FindingDraft } from "./types";
import { masked } from "./investigate";
import { unitDecisions } from "./units";
import type { VerifyContext } from "./verify";

/**
 * Minimal unified-diff applier used to validate AI-suggested patches against
 * the real file before they are shown. A patch that does not apply cleanly is
 * discarded rather than presented as fact.
 */
export interface PatchResult {
  ok: boolean;
  result?: string;
  reason?: string;
}

interface Hunk {
  /** 1-based line the hunk starts at, or null for a header without line numbers ("@@"), as some models write them. */
  oldStart: number | null;
  lines: { op: " " | "-" | "+"; text: string }[];
}

function parseHunks(diff: string): Hunk[] {
  const hunks: Hunk[] = [];
  let cur: Hunk | null = null;
  for (const raw of diff.replace(/\n$/, "").split("\n")) {
    const h = raw.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@/);
    if (h || /^@@(\s*@@)?(\s.*)?$/.test(raw)) {
      cur = { oldStart: h ? Number(h[1]) : null, lines: [] };
      hunks.push(cur);
      continue;
    }
    if (!cur) continue;
    // File headers, and the envelope of the "*** Begin Patch" format, carry no content.
    if (raw.startsWith("--- ") || raw.startsWith("+++ ") || raw.startsWith("*** ")) continue;
    if (raw.startsWith("\\")) continue;
    const op = raw[0];
    if (op === " " || op === "-" || op === "+") cur.lines.push({ op, text: raw.slice(1) });
    else if (raw === "") cur.lines.push({ op: " ", text: "" });
  }
  return hunks.filter((x) => x.lines.length > 0);
}

export function applyUnifiedDiff(original: string, diff: string): PatchResult {
  const hunks = parseHunks(diff);
  if (hunks.length === 0) return { ok: false, reason: "no hunks found" };
  const lines = original.split("\n");
  let offset = 0;
  for (const h of hunks) {
    const oldLines = h.lines.filter((l) => l.op !== "+").map((l) => l.text);
    const newLines = h.lines.filter((l) => l.op !== "-").map((l) => l.text);
    if (!oldLines.some((l) => l.trim())) return { ok: false, reason: "hunk has no anchoring context" };
    const matches = (at: number) => at >= 0 && at + oldLines.length <= lines.length && oldLines.every((l, i) => lines[at + i] === l);
    if (h.oldStart === null) {
      // No line numbers: the removed and context lines must occur exactly once, so the patch cannot land in the wrong place.
      const at: number[] = [];
      for (let i = 0; i + oldLines.length <= lines.length && at.length < 2; i++) if (matches(i)) at.push(i);
      if (at.length === 0) return { ok: false, reason: "hunk does not match the file" };
      if (at.length > 1) return { ok: false, reason: "hunk without line numbers matches more than one place" };
      lines.splice(at[0], oldLines.length, ...newLines);
      offset += newLines.length - oldLines.length;
      continue;
    }
    let pos = h.oldStart - 1 + offset;
    if (!matches(pos)) {
      let found = -1;
      for (let d = 1; d <= 40; d++) {
        for (const at of [pos-d,pos+d]) if (matches(at)) {
          if (found !== -1) return {ok:false,reason:"ambiguous drifted hunk"};
          found = at;
        }
      }
      if (found < 0) return { ok: false, reason: `hunk at line ${h.oldStart} does not match the file` };
      pos = found;
    }
    lines.splice(pos, oldLines.length, ...newLines);
    offset += newLines.length - oldLines.length;
  }
  return { ok: true, result: lines.join("\n") };
}

/** Static validation operates exclusively on a copy, with Brody's own parser and rules. */
export async function checkPatch(d: FindingDraft, file: LoadedFile, ctx?: VerifyContext): Promise<NonNullable<Investigation["patch"]>> {
  const diff = d.patch ?? "";
  const unknown = (reason:string, applies=false) => ({applies, staticCheck:"unknown" as const, behaviorTested:false as const, reason});
  const headers = [...diff.matchAll(/^(?:--- |\+\+\+ |\*\*\* Update File: )(.+)$/gm)];
  if (headers.length > 2 || headers.some(h => h[1].replace(/^[ab]\//,"") !== file.path) ||
      /^(?:diff --git|\*\*\* (?:Add|Delete|Move) File)/m.test(diff) || masked(diff) !== diff) return unknown("Unsupported target or sensitive diff.");
  const applied = applyUnifiedDiff(file.text!,diff);
  if (!applied.ok) return unknown(applied.reason!);
  const text = applied.result!;
  const fail = (reason:string) => ({applies:true, staticCheck:"failed" as const, behaviorTested:false as const, reason});
  const key = grammarKeyFor(file.language,file.path);
  if (!key) return unknown("No grammar available.",true);
  const parsed = await parseWithTreeSitter(key,text);
  if (!parsed) return unknown("Parser unavailable.",true);
  try {
    if (parsed.rootNode.hasError) return fail("Changed file has syntax errors.");
  } finally { parsed.delete(); }
  if (!text.trim() || text === file.text || /brody-ignore/.test(diff)) return fail("No reviewable correction.");
  const before = scanText(file.path,file.language,file.text!,file.isTest);
  const after = scanText(file.path,file.language,text,file.isTest);
  if (after.some(a => !before.some(b => b.analyzer === a.analyzer))) return fail("Another rule was triggered.");
  if (d.analyzer === "brody-contracts/units" && ctx) {
    const results = await unitDecisions(ctx,undefined,{...file,text});
    if (!results.some(r => r.investigation?.cause === d.investigation?.cause && r.investigation?.verdict === "correct" &&
      r.investigation?.assertion === d.investigation?.assertion)) return fail("The original unit contract did not pass.");
  } else if (d.analyzer === "brody-contracts/examples" && ctx) {
    const filesByPath = new Map(ctx.filesByPath);
    filesByPath.set(file.path, {...file,text});
    const result = exampleDecisions({...ctx,filesByPath}).find(r => r.filePath === file.path &&
      r.investigation?.cause === d.investigation?.cause);
    const examples = (e?: Investigation) => e?.support.filter(s => ctx.filesByPath.get(s.path)?.isTest)
      .map(s => JSON.stringify(s)).sort();
    if (result?.investigation?.verdict !== "correct" ||
        JSON.stringify(examples(result.investigation)) !== JSON.stringify(examples(d.investigation)))
      return fail("The correction did not satisfy the same numeric examples.");
    return {applies:true, staticCheck:"passed", behaviorTested:false, reason:result.whatHappens};
  } else if (d.analyzer?.startsWith("brody-rules/")) {
    if (!before.some(b => b.analyzer === d.analyzer && b.startLine === d.startLine) || after.some(a => a.analyzer === d.analyzer))
      return fail("The original rule did not clear.");
  } else return unknown("Syntax passed. No independent static rule resolves this claim.",true);
  return {applies:true, staticCheck:"passed", behaviorTested:false, reason:"Reparsed the copy and repeated the applicable rule."};
}
