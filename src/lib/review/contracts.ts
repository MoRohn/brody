import path from "node:path";
import { config } from "../config";
import { parseWithTreeSitter, type Node } from "../parse/treesitter";
import { cite } from "./investigate";
import type { FindingDraft } from "./types";
import type { VerifyContext } from "./verify";
import type { Control } from "../assurance/types";

const controls = new Map([
  ["requireAuthorization", "authz"],
  ["encryptionAtRest", "encryption"],
  ["redactPersonalData", "log-redaction"],
]);

/** Only direct, unique members. In particular, never resolve remote or recursive schemas. */
function member(obj: Node | null, key: string) {
  if (obj?.type !== "object") return null;
  const pairs = obj.namedChildren.filter((p) => p.type === "pair" && JSON.parse(p.childForFieldName("key")!.text) === key);
  return pairs.length === 1 ? pairs[0].childForFieldName("value") : null;
}

// Descend only explicit object properties. Never evaluate extensions or dereference
// anything outside the current pair. Avoid describing arbitrary values in findings.
function mismatches(obj: Node, schema: Node) {
  const found: { name: string; rule: Node; value: Node; boolean: boolean }[] = [];
  let remaining = 100;
  function walk(instance: Node, constraint: Node, prefix: string, depth: number) {
    const props = member(constraint, "properties");
    if (depth > 5 || props?.type !== "object" || instance.type !== "object") return;
    for (const pair of props.namedChildren) {
      if (--remaining < 0) return;
      if (pair.type !== "pair") continue;
      const key = JSON.parse(pair.childForFieldName("key")!.text) as string;
      if (!/^[a-zA-Z][\w-]{0,64}$/.test(key) || /token|password|secret|key|credential|private/i.test(key)) continue;
      const property = member(props, key),
        value = member(instance, key);
      if (!property || !value) continue;
      const name = prefix + key;
      if (value.type === "object") {
        walk(value, property, name + ".", depth + 1);
        continue;
      }
      const rule = member(property, "const");
      if (!rule || ![rule, value].every((n) => ["true", "false", "number", "string", "null"].includes(n.type))) continue;
      const a: unknown = JSON.parse(value.text),
        b: unknown = JSON.parse(rule.text);
      if ([a, b].some((x) => typeof x === "number" && !Number.isSafeInteger(x))) continue;
      if (a !== b) found.push({ name, rule, value, boolean: typeof a === "boolean" && typeof b === "boolean" });
    }
  }
  walk(obj, schema, "", 0);
  return found;
}

/** A local JSON Schema const disagreement is a configuration defect. It says nothing about the deployed service. */
export async function configurationContracts(ctx: VerifyContext, scoped: Control[], cancelled?: () => boolean) {
  const out: FindingDraft[] = [];
  let remaining = config.ai.contextCharBudget;
  for (const f of ctx.filesByPath.values()) {
    if (cancelled?.() || remaining <= 0 || out.length >= config.ai.maxFindingsVerified) break;
    if (f.isTest || f.isGenerated || f.language !== "JSON" || !f.text?.includes('"$schema"') || f.text.length > remaining)
      continue;
    let link: unknown;
    try {
      link = JSON.parse(f.text)?.$schema;
    } catch {
      continue;
    }
    if (typeof link !== "string" || !/^\.\.?\/[^:#?\\]+\.json$/.test(link)) continue;
    const schema = ctx.filesByPath.get(path.posix.join(path.posix.dirname(f.path), link));
    if (!schema?.text || schema.isTest || schema.isGenerated || schema.text.length + f.text.length > remaining) continue;
    remaining -= schema.text.length + f.text.length;
    try {
      JSON.parse(schema.text);
    } catch {
      continue;
    }
    const fileTree = await parseWithTreeSitter("JSON", f.text);
    if (!fileTree) continue;
    try {
      const schemaTree = await parseWithTreeSitter("JSON", schema.text);
      if (!schemaTree) continue;
      try {
        if (fileTree.rootNode.hasError || schemaTree.rootNode.hasError) continue;
        const obj = fileTree.rootNode.firstNamedChild;
        const ref = member(obj, "$schema");
        const root = schemaTree.rootNode.firstNamedChild;
        const dialect = member(root, "$schema");
        if (!ref || !dialect || !/^"https:\/\/json-schema\.org\/draft\/(?:2019-09|2020-12)\/schema#?"$/.test(dialect.text))
          continue;
        if (!obj || !root) continue;
        for (const { name, rule, value, boolean } of mismatches(obj, root)) {
          if (cancelled?.() || out.length >= config.ai.maxFindingsVerified) break;
          const control = boolean ? scoped.find((c) => c.key === controls.get(name)) : undefined;
          const at = value.startPosition.row + 1,
            from = rule.startPosition.row + 1;
          const claim = !boolean
            ? `${name} differs from the constant required by the referenced schema.`
            : `${name} is ${value.text} in ${f.path}. The referenced schema requires ${rule.text}.`;
          const correction = !boolean
            ? `Reconcile ${name} with the constant at ${schema.path}:${from} after checking which contract is current.`
            : `Set ${name} to ${rule.text} in this configuration if its schema is current.`;
          const support = [cite(f, ref.startPosition.row + 1), cite(f, at), cite(schema, from)];
          // String constants may be personal or sensitive even without a recognizable field name.
          for (const part of support) if (!boolean || /:\s*"/.test(part.quote)) part.quote = "[value withheld]";
          out.push({
            title: `${name} contradicts its configuration contract`,
            origin: "static",
            analyzer: "brody-contracts/schema",
            category: control?.domain === "privacy" ? "Privacy" : control ? "Security" : "Correctness",
            severity: "Medium",
            confidence: "High",
            verification: "verified",
            filePath: f.path,
            startLine: at,
            endLine: at,
            whatHappens: claim,
            whyItMatters:
              "A validator enforcing the referenced schema would reject this configuration. Runtime enforcement is unknown.",
            remediation: correction,
            evidence: support.map((x) => `${x.path}:${x.startLine} ${x.quote}`).join("\n"),
            investigation: {
              version: 1,
              cause: `schema/${name}`,
              claim,
              expected: !boolean ? `${name} must equal its schema constant.` : `${name} must equal ${rule.text}.`,
              source: `${schema.path}:${from}`,
              match: "exact",
              support,
              contrary: [],
              context: [],
              edges: [{ kind: "$schema", from: f.path, to: schema.path, line: ref.startPosition.row + 1, confidence: 1 }],
              alternative: "An obsolete schema link could explain the mismatch. Confirm which schema the consumer enforces.",
              assumptions: ["Deployment and environment overrides are unknown."],
              verdict: "defect",
              opinions: [],
              proofs: [],
              correction,
              assertion: !boolean
                ? `Assert that ${name} matches the referenced constant.`
                : `Assert that ${f.path} sets ${name} to ${rule.text} and passes the referenced schema.`,
            },
          });
          if (control) {
            control.status = "gap";
            control.exceptions?.push(claim);
            control.detail = `${claim} Runtime enforcement is unknown. ${control.detail}`;
            control.evidence.unshift({ path: f.path, line: at }, { path: schema.path, line: from });
          }
        }
      } finally {
        schemaTree.delete();
      }
    } finally {
      fileTree.delete();
    }
  }
  return out;
}
