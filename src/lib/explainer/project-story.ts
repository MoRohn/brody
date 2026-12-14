import type { DocReport } from "../docs/types";
import type { FindingRow } from "../db/schema";
import type { DurationMode, VisualLayout } from "./types";
import type { GroundedResult } from "./compile";
import { redactSecrets } from "../ingest/secrets";
import { splitSentences } from "./speech";

export interface Chapter {
  title: string;
  objective: string;
  visual: VisualLayout;
  lines: { text: string; evidence: string[]; step?: string }[];
}

const lineRef = /:\d+(?:-\d+)?$/;

/** Select evidence before writing a script. A sparse project can have a short story even at the highest depth. */
export function projectStory(docs: DocReport, findings: FindingRow[], tier: DurationMode, name: string, manifest?: string): GroundedResult {
  const deep = tier === "deep", short = tier === "quick";
  const chapters: Chapter[] = [];
  const seen = new Set<string>();
  const add = (title: string, objective: string, visual: VisualLayout, lines: Chapter["lines"], limit = 4) => {
    const kept: Chapter["lines"] = [];
    for (const { text, evidence, step } of lines) {
      const refs = evidence.filter(x => lineRef.test(x));
      if (!refs.length) continue;
      for (const sentence of step ? [text] : splitSentences(text.replace(/(\d+) ([a-z ]+)\(s\)/gi, (_, n, label) => n + " " + label + (n === "1" ? "" : "s")))) {
        const key = sentence.toLowerCase().replace(/\s+/g, " ").trim();
        if (key.length < 8 || seen.has(key) || kept.length >= limit) continue;
        seen.add(key);
        kept.push({ text: sentence, evidence: refs.slice(0, 6), step });
      }
      if (kept.length >= limit) break;
    }
    if (kept.length) chapters.push({ title, objective, visual, lines: kept });
  };

  const description = manifest?.split(/\r?\n/).findIndex(line => /^\s*"description"\s*:/.test(line)) ?? -1;
  const intro: Chapter["lines"] = [];
  if (manifest && description >= 0) {
    try {
      const value: unknown = JSON.parse(manifest).description;
      if (typeof value === "string" && value.length <= 300 && manifest.split(/\r?\n/)[description].includes(JSON.stringify(value))) {
        intro.push({ text: `The project describes its purpose as “${redactSecrets(value).replace(/\.$/, "")}”.`, evidence: [`package.json:${description + 1}`] });
      }
    } catch { /* A partial or malformed manifest is not a source for the introduction. */ }
  }
  const examples = findings.flatMap(f => {
    const i = f.investigation;
    if (f.analyzer !== "brody-contracts/examples" || f.verification !== "verified" || i?.match !== "exact" || i.verdict !== "correct") return [];
    const evidence = i.support.map(s => `${s.path}:${s.startLine}-${s.endLine}`);
    const example = i.expected.replace(/^([\w$]+\(-?[\d.]+\)) should return (-?[\d.]+)\.$/, "The test expects $2 from $1.");
    const result = i.claim.replace("matches all 1 supported numeric examples.", "matches the one supported example.");
    return [{ text: example, evidence }, { text: `The static model for ${result}`, evidence }];
  });
  // A fallback list of entry points has no edges and must not be drawn as a call sequence.
  const traced = docs.runtimeFlow.narrative.some(s => s.evidence.some(x => lineRef.test(x)));
  const flow = (traced ? docs.runtimeFlow.steps : []).filter(s => s.evidence.some(x => lineRef.test(x))).slice(0, short ? 3 : deep ? 8 : 5);
  const areas = docs.areas.filter(a => a.evidence.some(x => lineRef.test(x))).slice(0, 6);
  const first = flow[0];
  add("What the system does", "Identify the work this project handles.", "statement", [
    ...intro, ...docs.executiveSummary, ...docs.architectureOverview.paragraphs,
    ...docs.files.slice(0, 5).map(f => ({ text: f.purpose, evidence: f.evidence })),
  ], short || intro.length ? 1 : 2);
  if (examples.length) add("A worked example", "Compare the expected value with the implementation.", "code", examples.slice(0, 2), 3);
  if (flow.length >= 2) {
    add("Follow the trace", "Follow the path found by static analysis.", "process", flow.map((s, i) => {
      const place = s.evidence.find(x => lineRef.test(x))!.replace(lineRef, "").split("/").pop();
      const label = s.label.replace(/^(writes|reads) /, verb => verb.startsWith("writes") ? "a write to " : "a read from ");
      const text = i === 0 ? `Begin at ${label} in ${place}.`
        : i === flow.length - 1 ? `The last step shown here is ${label} in ${place}.`
        : i % 2 ? `Follow ${label} into ${place}.` : `In ${place}, look for ${label}.`;
      return { text, evidence: s.evidence, step: s.label };
    }), 8);
  }
  if (deep && first) {
    const file = first.evidence.find(x => lineRef.test(x))!.replace(lineRef, "");
    const doc = docs.files.find(f => f.path === file);
    add("Inside the entry point", "Locate the first handoff in the source.", "code", [
      { text: `Start with ${first.label} in ${file}.`, evidence: first.evidence },
      ...(doc ? [doc.purpose, doc.howItOperates].map(text => ({ text, evidence: doc.evidence })) : []),
    ], 3);
  }
  if (!short) {
    add("How the parts fit", "Connect each responsibility to its owner.", "architecture",
      areas.map(a => ({ text: `${a.name} handles ${a.purpose.replace(/^[A-Z](?=[a-z])/, c => c.toLowerCase())}`, evidence: a.evidence })), deep ? 6 : 3);
    add("Where data lives", "Trace the stored information and relationships.", "statement", docs.dataArchitecture.paragraphs, deep ? 4 : 2);
    if (deep || chapters.length < 5) add("Outside dependencies", "Show which integrations warrant a failure check.", "architecture",
      docs.integrations.map(x => ({ text: `The repository references ${x.name}. Check what happens to ${x.why} if ${x.name} is unavailable.`, evidence: x.where })), deep ? 6 : 2);
  }
  if (deep) {
    if (examples.length > 2) add("Another contract", "Check where the next example applies.", "code", examples.slice(2, 4), 3);
    add("What the tests cover", "Locate tests and gaps visible to static analysis.", "statement", docs.testing.paragraphs);
    add("Deployment clues", "Separate repository configuration from the live environment.", "statement", docs.infrastructure.paragraphs, 3);
  }
  if (chapters.length < (short ? 2 : deep ? 6 : 4) && docs.symbols.length) {
    const documented = docs.symbols.filter(s => s.kind === "function" && s.purpose && !/no doc comment|inferred from name/i.test(s.purpose));
    add("Inside the library", "Read an operation at its definition.", "code",
      documented.slice(0, 8).map(s => ({ text: s.purpose, evidence: s.evidence })), short ? 2 : deep ? 4 : 3);
  }

  const levels = ["Critical", "High", "Medium", "Low"];
  const priority = findings.filter(f => f.verification !== "rejected" && f.filePath && f.startLine && levels.includes(f.severity))
    .sort((a, b) => levels.indexOf(a.severity) - levels.indexOf(b.severity) || Number(b.verification === "verified") - Number(a.verification === "verified"))[0];
  if (priority) {
    const evidence = [`${priority.filePath}:${priority.startLine}-${priority.endLine ?? priority.startLine}`];
    const verified = priority.verification === "verified";
    const label = verified ? "The static review reports" : "One finding needs confirmation";
    const testGap = priority.category === "Testing" && /no tests|untested|test coverage/i.test(priority.title);
    const check = testGap ? [
      "Brody could not trace a test to this file. Indirect coverage is still possible.",
      "Check which tests exercise the relevant behavior before adding a regression case.",
    ] : verified ? [`${label} — ${priority.title.replace(/[.?!]+$/, "")}.`, priority.whyItMatters, priority.remediation]
      : [`${label} — ${priority.title.replace(/[.?!]+$/, "")}.`, `Check the evidence for ${priority.code} before making a change.`];
    add(verified && !testGap ? "What to address" : "What to verify", "Distinguish a finding from a hypothesis.", "statement",
      check.map(text => ({ text, evidence })), short ? 2 : 3);
  }
  const statements = chapters.flatMap(c => c.lines);
  return {
    kind: "system", title: name, sourceRunId: "system", chapters,
    prose: statements.map(s => s.text).join(" "), statements, citations: [], notes: [],
    confidence: "medium", insufficient: !statements.length,
    components: areas.map(a => ({ name: a.name, kind: "area" })),
    edges: areas.flatMap(a => a.dependencies.filter(to => areas.some(b => b.name === to)).map(to => ({ from: a.name, to, label: "uses" }))),
    steps: statements.flatMap(s => s.step ? [{ label: s.step }] : []),
  };
}
