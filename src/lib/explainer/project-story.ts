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

// Accept only a complete, single-return power expression. The comparison is
// arithmetic on the visible factors, never execution of imported source.
function powerExample(source: string, name: string) {
  const match = source.trim().match(/^export\s+function\s+(\w+)\s*\(\s*(\w+)\s*\)\s*\{\s*return\s+([\w\s*]+);?\s*\}$/);
  if (!match || match[1] !== name) return;
  const factors = match[3].trim().split(/\s*\*\s*/);
  if (factors.length < 2 || factors.length > 5 || factors.some(f => f !== match[2])) return;
  return { power: factors.length, half: 0.5 ** factors.length };
}

type AddChapter = (title: string, objective: string, visual: VisualLayout, lines: Chapter["lines"], limit?: number) => void;

// Turn the dependency graph into review exercises. Distinguish static references
// from calls and cite both ends when they resolve to source locations.
function changeImpact(docs: DocReport, add: AddChapter, deep: boolean) {
  const functions = docs.symbols.filter(s => s.kind === "function" && s.evidence.some(e => lineRef.test(e)) && /^[\w$.]+$/.test(s.name));
  const locate = (name: string) => docs.files.find(f => f.path === name) ?? functions.find(s => s.name === name);
  const label = (path: string) => path.replace(/\/index\.[^/]+$/, "").split("/").pop()!.replace(/\.[jt]sx?$/, "");
  for (const shared of functions.slice(0, 30)) {
    if (shared.usedBy.length < 2) continue;
    const refs = shared.usedBy.flatMap(name => {
      const doc = locate(name);
      return doc ? [{ label: label(name), evidence: doc.evidence }] : [];
    }).filter((r, i, all) => r.label && r.label !== shared.name && all.findIndex(v => v.label === r.label) === i);
    const [a, b] = refs;
    if (a && b) {
      const evidence = [...shared.evidence, ...a.evidence, ...b.evidence];
      const doc = shared.purpose.split("@summary ").pop()!.split("@")[0].trim().replace(/\.$/, "");
      const lines = [
        `What would you check before changing ${shared.name}?`,
        ...(doc.length > 10 && doc.length < 130 && !/no doc comment/i.test(doc) ? [`Its documentation says “${doc}”.`] : []),
        `The source graph links both ${a.label} and ${b.label} to ${shared.name}.`,
        `Start at ${a.label} and find the reference. Is it a call, an import or a re-export?`,
        ...(deep ? [`Compare that with ${b.label}. A change to the signature can affect both even when only one path runs in a test.`,
          `Trace each reference to a concrete use before deciding which tests to rerun.`] : []),
      ];
      add("Who depends on this?", "Check the impact of changing a shared function.", "statement", lines.map(text => ({ text, evidence })), 8);
      break;
    }
  }
  if (!deep) return;
  const complexity = (s: typeof functions[number]) => Number(s.process.match(/^Contains (\d+) independent execution paths/)?.[1] ?? 0);
  const branches = functions.filter(s => complexity(s) > 1).sort((a,b) => complexity(b) - complexity(a));
  const complex = branches[0], simple = functions.find(s => complexity(s) === 1 && s.name !== complex?.name);
  if (complex) {
    const evidence = complex.evidence;
    const lines = [
      { text: `Brody counts ${complexity(complex)} independent paths through ${complex.name}.`, evidence },
      ...(simple ? [{ text: `Compare that with ${simple.name}, where the same analysis finds one path.`, evidence: [...evidence, ...simple.evidence] }] : []),
      { text: `This count describes the structure of the code. It cannot tell us which branches the test suite reaches.`, evidence },
      { text: `Find a condition in ${complex.name} and pick inputs on opposite sides of it.`, evidence },
      { text: "Predict which result each input should produce. Then check whether the tests would catch a change to that condition.", evidence },
    ];
    add("Which branches need tests?", "Contrast control paths with observed coverage.", "code", lines, 8);
  }
  for (const caller of functions) {
    const dependency = functions.find(s => s.name !== caller.name && caller.dependencies.includes(s.name) && s.usedBy.includes(caller.name));
    if (!dependency) continue;
    const evidence = [...caller.evidence, ...dependency.evidence];
    add("One dependency in detail", "Separate a caller's contract from the helper's contract.", "statement", [
      `The graph records a dependency from ${caller.name} to ${dependency.name}.`,
      `Read the two definitions side by side. What does ${caller.name} pass along, and what does it do with the result?`,
      `To isolate a regression, start with a direct check of ${dependency.name}.`,
      `Keep that input fixed and repeat the check through ${caller.name} wherever the interface permits it.`,
      `If only the second check fails, inspect the handoff before editing the shared code.`,
    ].map(text => ({ text, evidence })), 7);
    break;
  }
}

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
    const name = i.expected.split("(")[0];
    const formula = powerExample(i.support[0]?.quote ?? "", name);
    const lines = [{ text: example, evidence }, { text: `The static model for ${result}`, evidence }];
    if (formula) {
      lines.push({ text: `Look at the return expression. It multiplies ${formula.power} copies of the input together.`, evidence });
      if (!short) lines.push({ text: `Try the arithmetic at the midpoint. With an input of 0.5, those ${formula.power} factors give ${formula.half}.`, evidence });
    } else if (!short) {
      const operation = i.support[0]?.quote.match(/\bMath\.trunc\(\s*(\w+)\s*([*/])\s*(\w+)\s*\)/);
      if (operation) {
        const [, input, operator, factor] = operation;
        lines.push({ text: `In ${name}, look for the ${operator === "/" ? "division by" : "multiplication by"} ${factor}.`, evidence });
        lines.push({ text: `The code uses Math.trunc on that expression. It discards the fractional part, rounding toward zero.`, evidence });
        if (deep) lines.push({ text: `What if the value of ${input} is negative? Compare truncation with rounding down, which moves toward negative infinity.`, evidence });
      } else lines.push({ text: `Compare the argument passed to ${name} with the expected result. Which operation in the return path accounts for the change?`, evidence });
    }
    return [{ lines, name, evidence, formula }];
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
  if (examples.length) add("A worked example", "Compare the expected value with the implementation.", "code", examples[0].lines, 9);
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
  if (!short && (deep || chapters.length < 4)) changeImpact(docs, add, deep);
  if (deep) {
    const [a, b] = examples;
    if (b) {
      add("Another contract", "Check where the next example applies.", "code", b.lines, 9);
      const evidence = [...a.evidence.slice(0, 2), ...b.evidence.slice(0, 2)];
      const lines = a.formula && b.formula && a.formula.power !== b.formula.power ? [
        `Compare ${a.name} and ${b.name}. Both expressions give zero at zero and one at one.`,
        "A test at either endpoint alone cannot distinguish these implementations.",
        `At the midpoint, ${a.name} gives ${a.formula.half} while ${b.name} gives ${b.formula.half}.`,
        "Those results follow from the expressions. They are separate from the examples Brody verified.",
        "Check whether the suite already asserts an interior value. If it does, compare the tolerance with the difference between these results.",
      ] : [
        `Put the tests for ${a.name} and ${b.name} side by side.`,
        "Write down what each argument represents and what the caller expects in return.",
        "A change can preserve the example in one test while changing a boundary case in the other.",
        "Try a fractional argument where the contract allows it. Check the expected rounding rule before treating any difference as a defect.",
      ];
      add("A test that tells them apart", "Design a discriminating test from the two contracts.", "statement", lines.map(text => ({ text, evidence })), 8);
    }
    add("What the tests cover", "Locate tests and gaps visible to static analysis.", "statement", docs.testing.paragraphs);
    add("Deployment clues", "Separate repository configuration from the live environment.", "statement", docs.infrastructure.paragraphs.filter(p => p.text.split(/\s+/).length > 6), 3);
  }
  if (chapters.length < (short ? 2 : deep ? 5 : 4) && docs.symbols.length) {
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
      `Brody could not trace a test to ${priority.filePath!.split("/").pop()}. Indirect coverage is still possible.`,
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
