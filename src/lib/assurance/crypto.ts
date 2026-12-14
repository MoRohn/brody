import { blankLines } from "../analysis/rules";
import type { Control, Loc } from "./types";
import type { ScanFile } from "./controls";
import type { Architecture } from "../discover/types";

// Offline policy snapshot. These are evaluation criteria, never a provider support matrix.
export const policy = [
  ["FIPS 203 (2024, final)", "ML-KEM key establishment", "https://csrc.nist.gov/pubs/fips/203/final"],
  ["FIPS 204 (2024, final)", "ML-DSA signatures", "https://csrc.nist.gov/pubs/fips/204/final"],
  ["FIPS 205 (2024, final)", "SLH-DSA signatures", "https://csrc.nist.gov/pubs/fips/205/final"],
  ["NIST SP 800-227 (2025, final)", "KEM usage and shared secrets", "https://csrc.nist.gov/pubs/sp/800/227/final"],
  [
    "NIST IR 8547 (October 2026, final)",
    "Public-key transition planning, subject to applicable policy",
    "https://doi.org/10.6028/NIST.IR.8547",
  ],
  [
    "NIST CSWP 39 upd1 (June 2026, final)",
    "Crypto agility, inventory and staged changes",
    "https://csrc.nist.gov/pubs/cswp/39/upd1/considerations-for-achieving-crypto-agility/final",
  ],
  ["CycloneDX CBOM", "Asset and dependency inventory concepts only", "https://cyclonedx.org/capabilities/cbom/"],
] as const;

interface Asset {
  purpose: string;
  algorithm: string;
  stage: "declared" | "configured" | "observed";
  provider: string;
  version: string;
  asset: string;
  consumer: string;
  evidence: Loc;
  lifetime: string;
  requirement?: Loc;
  unknowns: string[];
}
interface Recommendation {
  decision: string;
  reason: string;
  prerequisites: string;
  change: string;
  tests: string;
  rollout: string;
  rollback: string;
  closure: string;
  retained?: string;
}
export interface CryptoReview {
  inventory: Asset[];
  recommendations: Recommendation[];
  policy: typeof policy;
}

const prerequisites =
  "Obtain the provider’s versioned capability matrix, approved format profile and support list for every reader and verifier. Confirm applicable policy and current errata.";
const tests =
  "Test old and new readers, malformed records and mixed versions. Prove legacy archives remain readable and existing signatures verifiable.";
const rollout = "Upgrade consumers first. Canary new writes, monitor read and verification errors, then expand.";
const rollback =
  "Pause new writes on failure. Retain old and new read and verification paths and required key access. Never silently downgrade or discard keys.";
const closure = "Attach the provider profile, peer matrix, compatibility results, rollback rehearsal and owner sign-off.";
const gates = { prerequisites, tests, rollout, rollback, closure };

/** Only algorithm identifiers, roles and locations leave this scan. Never retain arguments, keys or configuration values. */
export function reviewCrypto(files: ScanFile[], arch: Architecture, controls: Control[]): CryptoReview {
  const inventory: Asset[] = [];
  for (const o of controls.find((c) => c.key === "encryption")?.observations ?? []) {
    if (o.stage !== "declared") continue;
    const version = arch.dependencies.find((d) => d.name === o.scope && d.manifest === o.location.path)?.version;
    inventory.push({
      purpose: "Crypto dependency",
      algorithm: "unknown",
      stage: o.stage,
      provider: o.scope,
      version: version && /^[~^<>=\d.* -]{1,32}$/.test(version) ? version : "unknown",
      asset: "unknown",
      consumer: "unknown",
      evidence: o.location,
      lifetime: "unknown",
      unknowns: ["Supply an actual call site, algorithm and protection policy."],
    });
  }
  for (const f of files) {
    if (
      f.isExcluded ||
      f.isGenerated ||
      f.isTest ||
      !f.text ||
      f.text.length > 1_500_000 ||
      !["source", "infra", "config"].includes(f.classification) ||
      !/AES-256-GCM|RSA-OAEP|ECDSA/i.test(f.text)
    )
      continue;
    const raw = f.text.split("\n");
    const code = blankLines(raw);
    const terms = code.flatMap((l, i) => {
      const m = l.match(/^\s*(?:export\s+)?const\s+confidentialityYears\s*=\s*([1-9]\d{0,2})\s*;?\s*$/);
      return m ? [{ years: m[1], line: i + 1 }] : [];
    });
    for (let i = 0; i < raw.length && inventory.length < 100; i++) {
      if (raw[i].length > 2000 || /^\s*(?:\/\/|#|\/\*|\*)/.test(raw[i])) continue;
      const config = f.classification !== "source";
      const setting =
        config &&
        raw[i].match(
          /^\s*["']?(?:algorithm|cipher|signatureAlgorithm|keyAlgorithm)["']?\s*[:=]\s*["']?(AES-256-GCM|RSA-OAEP|ECDSA)\b/i,
        );
      const operation = !config && code[i].match(/\b(?:crypto\.)?(createCipheriv|subtle\.(?:encrypt|wrapKey|sign|verify))\s*\(/);
      if (!setting && !operation) continue;
      const op = operation ? operation[1] : "";
      // Bind the identifier to the operation's algorithm argument, never an unrelated literal on the line.
      const args = operation && raw[i].split(/\/\/|\/\*/)[0].split(new RegExp(op.replace(".", "\\.") + "\\s*\\("))[1];
      const literal = args ? args.split(",")[op === "subtle.wrapKey" ? 3 : 0] : undefined;
      const alg = setting
        ? setting[1].toUpperCase()
        : literal?.match(/^\s*(?:\{\s*name\s*:\s*)?['"](AES-256-GCM|RSA-OAEP|ECDSA)['"]/i)?.[1].toUpperCase();
      if (!alg) continue;
      const signature = alg === "ECDSA";
      const key = alg === "RSA-OAEP";
      if (
        !config &&
        (signature
          ? !/^subtle\.(sign|verify)$/.test(op)
          : key
            ? op !== "subtle.wrapKey"
            : !["createCipheriv", "subtle.encrypt"].includes(op))
      )
        continue;
      const term = !config && !signature && terms.length === 1 ? terms[0] : undefined;
      const binding = code[i].match(/\b(?:const|let|var)\s+(payload|dataKey|manifest)\s*=/)?.[1];
      inventory.push({
        purpose: config
          ? "Algorithm setting"
          : signature
            ? op.endsWith("verify")
              ? "Verification"
              : "Signing"
            : key
              ? "Data-key protection"
              : "Payload encryption",
        algorithm: alg,
        stage: config ? "configured" : "observed",
        provider: "unknown",
        version: "unknown",
        asset: binding ?? "unknown",
        consumer: op || "unknown",
        evidence: { path: f.path, line: i + 1 },
        lifetime: term ? `${term.years} years` : "unknown",
        requirement: term && { path: f.path, line: term.line },
        unknowns: [
          "Provider, deployed version, negotiated behavior and peers unverified.",
          ...(term ? ["Confirm the module lifetime applies to this asset."] : ["Obtain the asset lifetime policy."]),
        ],
      });
    }
  }
  const observed = inventory.filter((x) => x.stage === "observed");
  const recommendations: Recommendation[] = [];
  const keys = observed.filter((x) => x.algorithm === "RSA-OAEP");
  if (keys.length) {
    const lifetime = keys.map((k) => k.lifetime).filter((x) => x !== "unknown");
    recommendations.push({
      ...gates,
      decision: "Prioritize public-key protection of data keys",
      reason: `${lifetime.length ? "Declared confidentiality period of " + [...new Set(lifetime)].join(", ") : "Confirm how long confidentiality is required"}. Retained ciphertext may remain sensitive through a public-key transition.`,
      change:
        "Evaluate a supported, versioned envelope with ML-KEM (FIPS 203) for key establishment. A KEM alone cannot wrap the existing data key. Use the provider’s supported envelope and key protection mechanism.",
      retained:
        "Assess copies already retained outside the system separately. Inventory recipients, retention and deletion evidence. Changing local envelopes cannot protect earlier copies.",
    });
  }
  if (observed.some((x) => x.algorithm === "AES-256-GCM"))
    recommendations.push({
      ...gates,
      decision: "Keep AES-256-GCM separate",
      reason: "The symmetric payload cipher has a distinct role from public-key establishment.",
      change:
        "Trace how this payload’s data key is protected. Preserve the cipher when policy permits and test the envelope independently.",
    });
  if (observed.some((x) => x.algorithm === "ECDSA"))
    recommendations.push({
      ...gates,
      decision: "Plan the signature transition separately",
      reason:
        "Establish the signing period and verification lifetime independently. Existing manifests may need verification long after signing ends.",
      change:
        "Evaluate ML-DSA (FIPS 204) or SLH-DSA (FIPS 205) only in a supported signature profile. Check size limits, archives, trust anchors and verifier support before enabling signing.",
    });
  return { inventory, recommendations, policy };
}
