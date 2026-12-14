import type { LoadedFile } from "../graph/build";
import type { RelationshipRow } from "../db/schema";
import { parseWithTreeSitter, type Node } from "../parse/treesitter";
import type { VerifyContext } from "./verify";
import type { FindingDraft } from "./types";
import { cite } from "./investigate";
import { config } from "../config";

const line = (n: Node) => n.startPosition.row + 1;
const span = (f: LoadedFile, n: Node) => cite(f, line(n), n.endPosition.row + 1);
const field = (n: Node, name: string) => n.childForFieldName(name);
const ungroup = (n: Node) => (n.type === "parenthesized_expression" ? n.namedChildren[0] : n);
function hundredth(n: Node) {
  return n.type === "binary_expression" && field(n, "operator")?.text === "/" && field(n, "right")?.text === "100"
    ? field(n, "left")
    : null;
}

// Require a typed input and a single, side-effect-free return. Comments and identifier names are insufficient.
function contract(fn: Node) {
  const params = field(fn, "parameters")?.namedChildren;
  const body = field(fn, "body")?.namedChildren.filter((n) => n.type !== "comment");
  if (
    params?.length !== 1 ||
    field(params[0], "type")?.namedChildren[0]?.text !== "Cents" ||
    body?.length !== 1 ||
    body[0].type !== "return_statement"
  )
    return;
  const name = field(params[0], "pattern")?.text;
  const result = body[0].namedChildren[0];
  if (!name || !result) return;
  const fmt = result.text.match(/^(?:["']\$["']\s*\+\s*)?\(\s*([\w$]+)\s*\/\s*100\s*\)\.toFixed\(\s*2\s*\)$/);
  if (fmt?.[1] === name) return { prefix: result.text.startsWith("(") ? "" : "$" };
}

function topLevel(n: Node) {
  return n.parent?.type === "program" || (n.parent?.type === "export_statement" && n.parent.parent?.type === "program");
}

function decision(
  caller: LoadedFile,
  target: LoadedFile,
  edge: RelationshipRow,
  fn: Node,
  call: Node,
  bindings: Node[],
  prefix: string,
): FindingDraft | undefined {
  const args = field(call, "arguments")?.namedChildren;
  if (args?.length !== 1) return;
  const support = [span(target, fn), cite(caller, edge.line!), span(caller, call)];
  let expr = ungroup(args[0]);
  let conversion: Node | undefined;
  let cents: number | undefined;
  let producer = "this argument";
  let before = call.startIndex;
  for (let depth = 0; depth < 8; depth++) {
    const left = hundredth(expr);
    if (left) {
      if (conversion) break;
      conversion = expr;
      expr = ungroup(left);
      continue;
    }
    if (expr.type !== "identifier") break;
    producer = expr.text;
    const defs = bindings.filter((b) => field(b, "name")?.text === producer);
    if (defs.length !== 1 || defs[0].endIndex >= before) break;
    const def = defs[0],
      value = field(def, "value");
    if (!value || !def.parent || !topLevel(def.parent) || def.parent.firstChild?.type !== "const") break;
    support.push(span(caller, def));
    before = def.startIndex;
    if (field(def, "type")?.namedChildren[0]?.text === "Cents" && value.type === "number" && /^[\d_]+$/.test(value.text)) {
      const valueInCents = Number(value.text.replaceAll("_", ""));
      if (Number.isSafeInteger(valueInCents)) cents = valueInCents;
      break;
    }
    expr = ungroup(value);
  }
  const name = field(fn, "name")!.text;
  const verdict = cents === undefined ? "unresolved" : conversion ? "defect" : "correct";
  const expected = cents === undefined ? "a value in cents" : prefix + (cents / 100).toFixed(2);
  const question = `What unit does the producer of ${producer.slice(0, 80)} guarantee before ${name} is called? Supply its unit contract.`;
  const actual = cents === undefined ? undefined : prefix + ((conversion ? cents / 100 : cents) / 100).toFixed(2);
  const claim =
    actual === undefined
      ? question
      : `${name} displays ${actual} for ${cents} cents. ${conversion ? "Both caller and formatter divide by 100." : "Only the formatter converts to dollars."}`;
  const correction =
    verdict === "defect" ? `Remove the redundant division by 100 in the caller. Pass cents directly to ${name}.` : undefined;
  let patch: string | undefined;
  if (
    correction &&
    conversion &&
    conversion.startPosition.row === conversion.endPosition.row &&
    (conversion.parent?.type === "arguments" ||
      (conversion.parent?.type === "variable_declarator" &&
        conversion.tree.rootNode.descendantsOfType("identifier").filter((n) => n.text === field(conversion!.parent!, "name")?.text)
          .length === 2))
  ) {
    const old = caller.text!.split("\n")[line(conversion) - 1];
    const next =
      old.slice(0, conversion.startPosition.column) + field(conversion, "left")!.text + old.slice(conversion.endPosition.column);
    patch = `@@ -${line(conversion)} +${line(conversion)} @@\n-${old}\n+${next}`;
  }
  return {
    category: "Correctness",
    analyzer: "brody-contracts/units",
    origin: "static",
    filePath: caller.path,
    startLine: line(call),
    endLine: call.endPosition.row + 1,
    severity: correction ? "High" : "Informational",
    verification: verdict === "unresolved" ? "needs_verification" : "verified",
    confidence: verdict === "unresolved" ? "Low" : "High",
    title: correction
      ? `Double conversion before ${name}`
      : verdict === "correct"
        ? `Correct conversion in ${name}`
        : `Confirm the input unit for ${name}`,
    evidence: support.map((s) => `${s.path}:${s.startLine}-${s.endLine}\n${s.quote}`).join("\n"),
    whatHappens: claim,
    whyItMatters: correction
      ? `The expected display is ${expected}. A second division reduces the amount by a factor of 100.`
      : "The exported amount depends on the producer’s unit.",
    remediation: correction ?? (verdict === "correct" ? "No change needed." : question),
    patch,
    investigation: {
      version: 1,
      cause: `units/${name}/${line(call)}/${call.startPosition.column}`,
      claim,
      expected: `${name} consumes cents and converts once. Expected ${expected}.`,
      source: `${target.path}:${line(fn)} and caller type declarations`,
      match: "exact",
      support,
      contrary: [],
      context: [],
      edges: [{ from: caller.path, to: target.path, kind: edge.kind, line: edge.line!, confidence: edge.confidence }],
      alternative:
        "A dollar-valued producer would change the unit analysis. Check the original declaration before removing any conversion.",
      assumptions: cents === undefined ? ["Producer unit is undocumented or outside the supported constant expressions."] : [],
      question: cents === undefined ? question : undefined,
      verdict,
      correction,
      opinions: [],
      proofs: [],
      assertion: cents === undefined ? undefined : `For ${cents} cents assert that this caller exports "${expected}".`,
    },
  };
}

/** Evaluate only the recognized expression grammar. Never load the imported module. */
async function inspectPair(caller: LoadedFile, target: LoadedFile, edge: RelationshipRow) {
  const out: FindingDraft[] = [];
  const impl = await parseWithTreeSitter("TypeScript", target.text!);
  if (!impl) return out;
  try {
    const src = await parseWithTreeSitter("TypeScript", caller.text!);
    if (!src) return out;
    try {
      if (src.rootNode.hasError || impl.rootNode.hasError) return out;
      const imp = src.rootNode.namedChildren.find((n) => n.type === "import_statement" && line(n) === edge.line);
      if (!imp || /^import\s+type\b/.test(imp.text)) return out;
      const specs = imp.descendantsOfType("import_specifier");
      const bindings = src.rootNode.descendantsOfType("variable_declarator");
      if (
        !specs.some((s) => s.text.replace(/^type\s+/, "") === "Cents") ||
        !impl.rootNode
          .descendantsOfType("type_alias_declaration")
          .some(
            (n) => n.parent?.type === "export_statement" && field(n, "name")?.text === "Cents" && field(n, "value")?.text === "number",
          )
      )
        return out;
      const calls = src.rootNode.descendantsOfType("call_expression");
      for (const fn of impl.rootNode.descendantsOfType("function_declaration")) {
        if (fn.parent?.type !== "export_statement" || !topLevel(fn) || /\basync\b/.test(fn.text)) continue;
        const rule = contract(fn);
        if (!rule) continue;
        const spec = specs.find((s) => field(s, "name")?.text === field(fn, "name")?.text && !s.text.startsWith("type "));
        if (!spec) continue;
        const local = (field(spec, "alias") ?? field(spec, "name"))!.text;
        for (const call of calls) {
          if (
            field(call, "function")?.text !== local ||
            call.parent?.type !== "variable_declarator" ||
            !call.parent.parent ||
            !topLevel(call.parent.parent)
          )
            continue;
          const result = decision(caller, target, edge, fn, call, bindings, rule.prefix);
          if (result) out.push(result);
          if (out.length >= 20) return out;
        }
      }
      return out;
    } finally {
      src.delete();
    }
  } finally {
    impl.delete();
  }
}

export async function unitDecisions(ctx: VerifyContext, cancelled?: () => boolean, only?: LoadedFile) {
  const byId = new Map([...ctx.filesByPath.values()].map((f) => [f.id, f]));
  const out: FindingDraft[] = [];
  let remaining = config.ai.contextCharBudget;
  for (const edge of ctx.rels) {
    if (cancelled?.() || remaining <= 0 || out.length >= config.ai.maxFindingsVerified) break;
    if (edge.kind !== "IMPORTS" || !edge.line || (only && edge.sourceId !== only.id)) continue;
    const caller = only ?? byId.get(edge.sourceId),
      target = byId.get(edge.targetId);
    if (
      !caller?.text ||
      !target?.text ||
      caller.isTest ||
      target.isTest ||
      caller.language !== "TypeScript" ||
      target.language !== "TypeScript" ||
      !target.text.includes("Cents") ||
      !target.text.includes("toFixed")
    )
      continue;
    const size = caller.text.length + target.text.length;
    if (size > remaining) continue;
    remaining -= size;
    out.push(...(await inspectPair(caller, target, edge)));
  }
  return out.slice(0, config.ai.maxFindingsVerified);
}
