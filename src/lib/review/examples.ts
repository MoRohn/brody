import ts from "typescript";
import path from "node:path";
import { resolveImport } from "../graph/resolve";
import type { LoadedFile } from "../graph/build";
import { config } from "../config";
import type { VerifyContext } from "./verify";
import type { FindingDraft } from "./types";
import { cite, masked } from "./investigate";
import type { Investigation } from "./evidence";

type Module = { file: LoadedFile; ast: ts.SourceFile };
type Binding = { mod: Module; name: string; refs: Investigation["support"]; edges: Investigation["edges"] };
type Example = { input: number; expected: number; quote: Investigation["support"][number] };
const line = (m: Module, n: ts.Node) => m.ast.getLineAndCharacterOfPosition(n.getStart(m.ast)).line + 1;
const excerpt = (m: Module, n: ts.Node) => cite(m.file, line(m, n), m.ast.getLineAndCharacterOfPosition(n.end).line + 1);
const exported = (n: ts.FunctionDeclaration | ts.VariableStatement) =>
  n.modifiers?.some((k) => k.kind === ts.SyntaxKind.ExportKeyword) &&
  !n.modifiers.some((k) => k.kind === ts.SyntaxKind.DefaultKeyword);
function numeric(n: ts.Expression): number | undefined {
  if (ts.isNumericLiteral(n) && Number.isFinite(Number(n.text))) return Number(n.text);
  if (
    ts.isPrefixUnaryExpression(n) &&
    n.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(n.operand) &&
    Number.isFinite(Number(n.operand.text))
  )
    return -Number(n.operand.text);
}

/** Only unconditional statements in ordinary, parameterless test callbacks qualify. */
function examples(m: Module) {
  const rows: { call: ts.CallExpression; sample: Example }[] = [];
  const imports = m.ast.statements.filter(ts.isImportDeclaration);
  const vitest = imports.some((i) => {
    const b = i.importClause?.namedBindings;
    return (
      ts.isStringLiteral(i.moduleSpecifier) &&
      ["vitest", "@jest/globals"].includes(i.moduleSpecifier.text) &&
      !i.importClause?.isTypeOnly &&
      b &&
      ts.isNamedImports(b) &&
      b.elements.some((s) => !s.isTypeOnly && !s.propertyName && s.name.text === "expect")
    );
  });
  const node = imports.some(
    (i) =>
      ts.isStringLiteral(i.moduleSpecifier) &&
      /^(node:)?assert(\/strict)?$/.test(i.moduleSpecifier.text) &&
      !i.importClause?.isTypeOnly &&
      i.importClause?.name?.text === "assert",
  );
  function visit(list: ts.NodeArray<ts.Statement>, depth: number) {
    if (depth > 4 || list.some((s) => !ts.isExpressionStatement(s) && !ts.isImportDeclaration(s) && !ts.isEmptyStatement(s)))
      return;
    for (const s of list) {
      if (rows.length > 100 || !ts.isExpressionStatement(s) || !ts.isCallExpression(s.expression)) continue;
      const outer = s.expression,
        callee = outer.expression,
        args = outer.arguments;
      if (
        ts.isIdentifier(callee) &&
        ["describe", "test", "it"].includes(callee.text) &&
        args.length === 2 &&
        ts.isStringLiteral(args[0])
      ) {
        const cb = args[1];
        if (
          (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) &&
          !cb.parameters.length &&
          !cb.name &&
          ts.isBlock(cb.body)
        )
          visit(cb.body.statements, depth + 1);
        continue;
      }
      if (!ts.isPropertyAccessExpression(callee) || outer.questionDotToken || callee.questionDotToken) continue;
      let call: ts.Expression | undefined, value: ts.Expression | undefined;
      const receiver = callee.expression;
      if (
        vitest &&
        callee.name.text === "toBe" &&
        ts.isCallExpression(receiver) &&
        ts.isIdentifier(receiver.expression) &&
        receiver.expression.text === "expect" &&
        receiver.arguments.length === 1 &&
        args.length === 1
      ) {
        call = receiver.arguments[0];
        value = args[0];
      } else if (
        node &&
        ts.isIdentifier(receiver) &&
        receiver.text === "assert" &&
        callee.name.text === "strictEqual" &&
        args.length === 2
      ) {
        [call, value] = args;
      }
      if (
        !call ||
        !value ||
        !ts.isCallExpression(call) ||
        call.questionDotToken ||
        call.arguments.length !== 1 ||
        !ts.isIdentifier(call.expression)
      )
        continue;
      const input = numeric(call.arguments[0]),
        expected = numeric(value);
      if (input !== undefined && expected !== undefined)
        rows.push({ call, sample: { input, expected, quote: excerpt(m, s) } });
    }
  }
  visit(m.ast.statements, 0);
  return rows;
}

function resolver(ctx: VerifyContext) {
  const paths = new Set(ctx.filesByPath.keys()),
    cache = new Map<string, Module>();
  let left = config.ai.contextCharBudget;
  function read(file?: LoadedFile) {
    if (!file || file.isGenerated || file.isExcluded || !file.text || !/\.[cm]?[jt]s$/.test(file.path)) return;
    const known = cache.get(file.path);
    if (known) return known;
    if (file.text.length > left) return;
    left -= file.text.length;
    const ast = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, false);
    if ((ast as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics?.length) return;
    const entry = { file, ast };
    cache.set(file.path, entry);
    return entry;
  }
  function imported(m: Module, local: string): Binding | undefined {
    const refs: Binding["refs"] = [],
      edges: Binding["edges"] = [];
    let name = local;
    for (let depth = 0; depth < 5; depth++) {
      const choices = [];
      for (const s of m.ast.statements) {
        const imp = ts.isImportDeclaration(s);
        if (imp ? depth !== 0 || s.importClause?.isTypeOnly : !ts.isExportDeclaration(s) || !depth || s.isTypeOnly) continue;
        if (!ts.isImportDeclaration(s) && !ts.isExportDeclaration(s)) continue;
        const spec = s.moduleSpecifier,
          members = ts.isImportDeclaration(s) ? s.importClause?.namedBindings : s.exportClause;
        if (!members || !(ts.isNamedImports(members) || ts.isNamedExports(members)) || !spec || !ts.isStringLiteral(spec))
          continue;
        for (const el of members.elements)
          if (!el.isTypeOnly && el.name.text === name)
            choices.push({ s, spec: spec.text, original: (el.propertyName ?? el.name).text });
      }
      if (!choices.length && depth) return { mod: m, name, refs, edges };
      if (choices.length !== 1) return;
      const { s, spec, original } = choices[0];
      if (!/^\.{1,2}\//.test(spec)) return;
      const direct = path.posix.join(path.posix.dirname(m.file.path), spec);
      if (direct.startsWith("../")) return;
      const target = resolveImport(m.file.path, spec, m.file.language, paths);
      if (!target || (paths.has(direct) && target !== direct)) return;
      const next = read(ctx.filesByPath.get(target));
      if (!next || next.file.isTest) return;
      refs.push(excerpt(m, s));
      edges.push({ from: m.file.path, to: target, kind: depth ? "REEXPORTS" : "IMPORTS", confidence: 1, line: line(m, s) });
      name = original;
      m = next;
    }
  }
  return { read, imported };
}

type Formula = (x: number, edit?: { at: number; op: string }) => number;
const ops = new Map<string, (x: number, y: number) => number>([
  ["+", (x, y) => x + y],
  ["-", (x, y) => x - y],
  ["*", (x, y) => x * y],
  ["/", (x, y) => x / y],
]);

/** Translate a closed expression grammar to numeric operations owned by Brody.
 * No JS interpreter, dynamic calls, property reads, user functions or module loading. */
function formula(b: Binding, imported: ReturnType<typeof resolver>["imported"]) {
  const m = b.mod;
  const decls = m.ast.statements.filter(ts.isFunctionDeclaration).filter((s) => s.name?.text === b.name);
  if (decls.length !== 1) return;
  const fn = decls[0];
  if (
    !exported(fn) ||
    fn.asteriskToken ||
    fn.modifiers?.some((k) => k.kind === ts.SyntaxKind.AsyncKeyword) ||
    fn.parameters.length !== 1 ||
    !fn.body ||
    !fn.body.statements.length ||
    fn.body.statements.length > 9
  )
    return;
  const p = fn.parameters[0],
    stmt = fn.body.statements[fn.body.statements.length - 1];
  if (!ts.isIdentifier(p.name) || p.dotDotDotToken || !ts.isReturnStatement(stmt) || !stmt.expression) return;
  const param = p.name.text;
  const tokens: ts.BinaryOperatorToken[] = [];
  const variables = new Map<string, number>();
  const initializers: Formula[] = [];
  const slots: number[] = [];
  let remaining = 40;
  function lower(n: ts.Expression): Formula | undefined {
    if (--remaining < 0) return;
    const v = numeric(n);
    if (v !== undefined) return () => v;
    if (ts.isParenthesizedExpression(n)) return lower(n.expression);
    if (ts.isIdentifier(n)) {
      if (n.text === param) return (x) => x;
      const slot = variables.get(n.text);
      if (slot !== undefined) return slot < initializers.length ? () => slots[slot] : undefined;
      const binding = imported(m, n.text);
      if (!binding) return;
      const constants = binding.mod.ast.statements
        .filter(ts.isVariableStatement)
        .filter(
          (s) =>
            exported(s) &&
            s.declarationList.flags & ts.NodeFlags.Const &&
            s.declarationList.declarations.length === 1 &&
            s.declarationList.declarations[0].name.getText(binding.mod.ast) === binding.name,
        );
      if (constants.length !== 1) return;
      const init = constants[0].declarationList.declarations[0].initializer;
      const value = init && numeric(init);
      if (value === undefined) return;
      b.refs.push(...binding.refs, excerpt(binding.mod, constants[0]));
      b.edges.push(...binding.edges);
      return () => value;
    }
    // A strict numeric equality guard can normalize signed zero. Equality
    // here has JS === semantics. The assertion outside uses Object.is.
    if (
      ts.isConditionalExpression(n) &&
      ts.isBinaryExpression(n.condition) &&
      n.condition.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
    ) {
      const a = lower(n.condition.left),
        b = lower(n.condition.right);
      const yes = lower(n.whenTrue),
        no = lower(n.whenFalse);
      if (a && b && yes && no) return (x, edit) => (a(x, edit) === b(x, edit) ? yes(x, edit) : no(x, edit));
      return;
    }
    if (ts.isBinaryExpression(n)) {
      const op = n.operatorToken.getText(m.ast);
      if (!ops.has(op)) return;
      const l = lower(n.left),
        r = lower(n.right);
      if (!l || !r) return;
      const at = tokens.push(n.operatorToken) - 1;
      return (x, edit) => ops.get(edit?.at === at ? edit.op : op)!(l(x, edit), r(x, edit));
    }
    if (
      ts.isCallExpression(n) &&
      n.arguments.length === 1 &&
      /^Math\.(?:trunc|floor|ceil|round)$/.test(n.expression.getText(m.ast)) &&
      !n.questionDotToken &&
      param !== "Math" &&
      !/\b(?:as|const|let|var|class|function|import)\s+Math\b|\bimport\s*\{[^}]*\bMath\b/.test(m.ast.text)
    ) {
      const f = lower(n.arguments[0]);
      const rounding = new Map([
        ["Math.trunc", Math.trunc],
        ["Math.floor", Math.floor],
        ["Math.ceil", Math.ceil],
        ["Math.round", Math.round],
      ]).get(n.expression.getText(m.ast));
      if (f && rounding) return (x, edit) => rounding(f(x, edit));
    }
  }
  // Straight-line immutable bindings. Cache once per input to keep fan-out linear.
  const declarations = fn.body.statements.slice(0, -1);
  const expressions: ts.Expression[] = [];
  for (const s of declarations) {
    if (
      !ts.isVariableStatement(s) ||
      !(s.declarationList.flags & ts.NodeFlags.Const) ||
      s.declarationList.declarations.length !== 1
    )
      return;
    const d = s.declarationList.declarations[0];
    if (!ts.isIdentifier(d.name) || !d.initializer || d.name.text === param || variables.has(d.name.text)) return;
    variables.set(d.name.text, expressions.length);
    expressions.push(d.initializer);
  }
  for (const expression of expressions) {
    const init = lower(expression);
    if (!init) return;
    initializers.push(init);
  }
  const result = lower(stmt.expression);
  if (!result) return;
  const evaluate: Formula = (x, edit) => {
    for (const [i, f] of initializers.entries()) slots[i] = f(x, edit);
    return result(x, edit);
  };
  return { evaluate, fn, tokens };
}

function proposedEdit(m: Module, tokens: ts.BinaryOperatorToken[], evaluate: Formula, samples: Example[]) {
  if (new Set(samples.map((s) => s.input)).size < 2) return;
  const edits: string[] = [];
  for (const [at, t] of tokens.entries()) {
    for (const op of ops.keys()) {
      if (op === t.getText(m.ast) || !samples.every((s) => Object.is(evaluate(s.input, { at, op }), s.expected))) continue;
      const row = line(m, t),
        col = m.ast.getLineAndCharacterOfPosition(t.getStart(m.ast)).character;
      const old = m.ast.text.split("\n")[row - 1];
      edits.push(`@@ -${row} +${row} @@\n-${old}\n+${old.slice(0, col)}${op}${old.slice(col + 1)}`);
    }
  }
  return edits.length === 1 ? edits[0] : undefined;
}

export function exampleDecisions(ctx: VerifyContext, cancelled?: () => boolean) {
  const { read, imported } = resolver(ctx);
  const out: FindingDraft[] = [];
  const groups = new Map<string, { binding: Binding; samples: Example[]; truncated?: boolean }>();
  for (const file of ctx.filesByPath.values()) {
    if (cancelled?.()) break;
    // Avoid spending parser budget on object, date and snapshot assertions.
    // Only the AST below can establish an example.
    if (!file.isTest || !file.text || !/(?:\bexpect|\bassert\.strictEqual)\s*\(\s*[\w$]+\s*\(\s*-?\s*[.\d]/.test(file.text))
      continue;
    const m = read(file);
    if (!m) continue;
    for (const { call, sample } of examples(m)) {
      const b = imported(m, call.expression.getText(m.ast));
      if (!b) continue;
      const key = JSON.stringify([b.mod.file.path, b.name]);
      const group = groups.get(key);
      if (group) {
        if (group.samples.length >= 100) {
          group.truncated = true;
          continue;
        }
        group.binding.refs.push(...b.refs);
        group.binding.edges.push(...b.edges);
        group.samples.push(sample);
      } else if (groups.size < config.ai.maxFindingsVerified) groups.set(key, { binding: b, samples: [sample] });
    }
  }
  for (const { binding: b, samples, truncated } of groups.values()) {
    if (cancelled?.()) break;
    if (truncated) continue;
    const model = formula(b, imported);
    if (!model) continue;
    const { fn, evaluate, tokens } = model,
      m = b.mod;
    const conflict = samples.some((s) =>
      samples.some((t) => Object.is(t.input, s.input) && !Object.is(s.expected, t.expected)),
    );
    const bad = samples.find((s) => !Object.is(evaluate(s.input), s.expected));
    const witness = bad ?? samples[0];
    const verdict = conflict ? "unresolved" : bad ? "defect" : "correct";
    const asText = (x: number) => (Object.is(x, -0) ? "-0" : String(x));
    const expression = `${b.name}(${asText(witness.input)})`;
    const expectation = `${expression} should return ${asText(witness.expected)}.`;
    const question = `Which conflicting expected value is authoritative for ${b.name}?`;
    const claim = conflict
      ? question
      : bad
        ? `The numeric model gives ${asText(evaluate(bad.input))} for ${expression}. ${expectation}`
        : `${b.name} matches all ${samples.length} supported numeric examples. Other inputs remain unchecked.`;
    const patch = verdict === "defect" ? proposedEdit(m, tokens, evaluate, samples) : undefined;
    const correction =
      bad && !conflict
        ? `Check the arithmetic in ${b.name} against all ${samples.length} examples. ${expectation}`
        : undefined;
    const unique = <T>(rows: T[]) => [...new Map(rows.map((row) => [JSON.stringify(row), row])).values()];
    const support = unique([excerpt(m, fn), witness.quote, ...b.refs, ...samples.map((s) => s.quote)]);
    const start = line(m, fn);
    out.push({
      analyzer: "brody-contracts/examples",
      origin: "static",
      category: "Correctness",
      title: `${b.name} · numeric examples ${conflict ? "conflict" : bad ? "disagree" : "match"}`,
      filePath: m.file.path,
      startLine: start,
      endLine: support[0].endLine,
      whatHappens: claim,
      whyItMatters: "The examples specify a result that callers may rely on.",
      verification: conflict ? "needs_verification" : "verified",
      severity: verdict === "defect" ? "Medium" : "Informational",
      confidence: conflict ? "Low" : "High",
      evidence: masked(support.map((s) => `${s.path}:${s.startLine}-${s.endLine}\n${s.quote}`).join("\n")),
      remediation: correction ?? (conflict ? question : "No change for these examples."),
      patch,
      investigation: {
        version: 1,
        cause: `examples/${b.name}`,
        source: `${witness.quote.path}:${witness.quote.startLine}`,
        claim,
        expected: conflict ? "Conflicting test contracts." : expectation,
        match: "exact",
        support,
        context: [],
        contrary: conflict ? samples.map((s) => s.quote) : [],
        edges: unique(b.edges),
        verdict,
        proofs: [],
        opinions: [],
        alternative: "The example could be obsolete. Check its intended scope before changing the implementation.",
        assumptions: ["Standard numeric built-ins and local ES module bindings. No project code was executed."],
        question: conflict ? question : undefined,
        correction,
        assertion: conflict ? undefined : `Check ${samples.length} literal cases. ${expectation}`,
      },
    });
  }
  return out;
}
