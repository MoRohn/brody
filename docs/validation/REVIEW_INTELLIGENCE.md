# Review evidence and migration readiness

Measured locally on 14 December 2026. The baseline was `a3f1a65765cf8fe2257a2bb6ceebee4644eafad7`. The candidate is the working tree containing migration `0003_review_evidence`.

## What changed for a reviewer

Open a Code Review item and expand **Evidence, alternatives and verification**. Each excerpt carries its own path and range. An exact match establishes what the file says. The verdict describes what the checker could establish about behavior. A second model's agreement remains an opinion. A Lean result links to the theorem and model, with the audit and assumptions recorded separately. An observation reports an analyzer result. An unresolved claim includes a question to settle before editing.

Ask Repository accepts a finding code such as `COR-001` offline. It reads the stored decision directly. The fix prompt omits correct conversions and asks for missing evidence on unresolved ones. Security & Privacy separates the current control assessment from future cryptographic migration. A dependency alone leaves effective coverage unknown. A source binding identifies the field or operation where the pattern occurs. Its implementation, other writers, production negotiation and external enforcement still require evidence.

## Comparison

The ordered fixtures in [review-comparison.test.ts](../../tests/review-comparison.test.ts) were specified before the implementation. The formatter stayed fixed. The last four variants test stability outside the three primary examples. Their contracts were visible to the implementer. This is a small synthetic regression set, with no independent blind evaluation.

| Caller or control | Baseline | Candidate |
| --- | --- | --- |
| Typed 12,500 cents | No decision | Correct, $125.00 |
| Divided by 100 in caller | Missed | Defect, $1.25 instead of $125.00 |
| Undocumented producer | No decision | Requests producer unit, no patch |
| Renamed binding | Missed | Defect, $1.25 |
| Conversion through an intermediate | Missed | Defect, $1.25 |
| Edit only in another file | No decision | Correct, $125.00 |
| Undocumented producer with division | No decision | Requests producer unit, no patch |
| Only the AWS KMS dependency | Storage encryption present | Declaration only, field protection unknown |

For the converted case, `src/export.ts:2` establishes the amount in cents. Line 3 divides it to 125 before calling the function imported on line 1. The implementation in `src/display.ts:2-4` divides again and formats 1.25. Remove the first division. The proposed regression assertion checks that the caller exports "$125.00". The analyzer reevaluates the patched copy without running the project.

| Measure | Baseline | Candidate |
| --- | ---: | ---: |
| Confirmed conversion defects, true positives | 0 | 3 |
| Missed conversion defects | 3 | 0 |
| False defect confirmations on other invoice cases | 0 | 0 |
| Unsupported storage assurance claims | 1 | 0 |
| Defect precision | Undefined, no predictions | 3/3 |
| Defect recall | 0/3 | 3/3 |
| Explicit correct abstentions on unknown units | 0/2 | 2/2 |
| Exact invoice excerpts | No excerpts | 29/29 |
| Static corrections passing the same unit check | 0 | 3 |
| Imported behaviors independently executed | 0 | 0 |
| Model calls and billed tokens | 0 | 0 |
| Elapsed time in ms, three runs | 293, 286, 316 | 343, 333, 295 |
| Worker peak RSS in KiB, three runs | 306736, 309792, 310704 | 313168, 310672, 310944 |

The fixture log's `fp` includes the KMS assurance error. The table separates that from defect precision. A missing answer earns no abstention credit. Citation accuracy compares complete lines against the unchanged input. The elapsed median increased from 293 to 333 ms. RSS is the process high-water mark including Vitest and SQLite. These short runs shared the machine with other test work and are unsuitable for a general performance claim.

After freezing the implementation, I ran a separate held-out variation on both revisions. To reproduce it, import `display as render` and call `render` in every invoice fixture. Change 12,500 cents to 45,600 cents, with expected displays of $456.00 and $4.56. In the intermediate case insert `const copy = x;` and compute `part` from `copy / 100`. The baseline returned no decisions and still credited KMS. The candidate matched all seven decisions, cited 30 of 30 excerpts exactly, checked all three corrections and withheld both unknown-unit fixes. The one additional baseline and candidate run took 291 and 286 ms respectively, with peak RSS of 314,368 and 308,048 KiB and zero model calls. These measurements are separate from the table.

For reproduction, use the same dependencies and copy the candidate comparison test into a clean archive of the baseline. Run the following in each tree, alternating baseline and candidate three times. The baseline emits JSON before failing the new assertions. Both used Node 26.13.0 on macOS arm64, in-memory databases, no provider, in-process parsing and formal verification off for the comparison.

```sh
AI_PROVIDER=none npm test -- tests/review-comparison.test.ts -t 'compares stored decisions' --reporter=verbose
```

The isolated quote probes in [review.test.ts](../../tests/review.test.ts) accepted the changed second-line operator, ambiguous repetition and changed string spacing on the baseline. All three are rejected on the candidate. Both revisions resolve the correct shifted quote. An applicable edit that leaves the same rule hit is withheld. [assurance.test.ts](../../tests/assurance.test.ts) covers the declaration, field binding, competing write, route scope, masked log field, schema mismatch, configuration-only cipher and synthetic archive.

## Pipeline and limits

- The graph and lexical index precede review. Static checks and six AI passes feed deterministic verification, optional Lean, adversarial model review and cause-based merging. The surviving patch is checked against the current snapshot before the transactional finding write. The assessment uses those rows plus the original control scan. A nullable JSON column preserves older projects. Schema validation runs on new writes and imports. Reanalyze older projects to get new evidence.
- Defaults remain 60 reviewed files, 40 verifier candidates, 60,000 context characters, three concurrent model calls, six candidates per verifier batch, 12,000 output tokens per review request and 6,000 per verifier request. Lean defaults remain ten targets, three repairs, two concurrent checks, 60 seconds, 2,048 MB and 400,000 heartbeats. Retrieval for follow-up evidence uses the existing index without requesting embeddings. No new model pass was added.
- Deterministic unit analysis supports direct TypeScript imports of an explicit numeric `Cents` alias, a simple formatter, module-level constant expressions and short chains of immutable bindings. It does not model arbitrary control flow, other currencies, dynamic dispatch, undocumented units or runtime mutation. Unsupported shapes may yield no candidate. Local JSON Schema validation covers direct boolean `const` constraints in referenced 2019-09 or 2020-12 schemas. No remote references or plugins are loaded.
- Generic investigation retrieves a nearby caller or a lexical match within bounds. A hit alone cannot decide a claim. Rule matches and control bindings are source heuristics. A name cannot establish effective enforcement. Patches are single-file, in-memory checks limited to supported grammars and repeatable rules. A clean static result cannot establish a behavioral fix.
- Archive recognition covers selected literal AES-256-GCM, RSA-OAEP and ECDSA calls and configuration forms. The module's explicit confidentiality period is a planning input. Confirm its applicability with the data owner. The inventory is inspired by [CycloneDX CBOM](https://cyclonedx.org/capabilities/cbom/) and does not certify a product or export a complete CycloneDX document. No keys are changed and provider support is unverified.
- [ASVS 5.0.0](https://github.com/OWASP/ASVS/releases/tag/v5.0.0) supplies review criteria for function access, password storage, data protection and logging. Policy metadata and applicability are embedded in [crypto.ts](../../src/lib/assurance/crypto.ts). See [NIST IR 8547](https://doi.org/10.6028/NIST.IR.8547) for transition planning, [SP 800-227](https://csrc.nist.gov/pubs/sp/800/227/final) for KEM use and [CSWP 39 upd1](https://csrc.nist.gov/pubs/cswp/39/upd1/considerations-for-achieving-crypto-agility/final) for crypto agility. Review errata and peer support before migration.


## Local validation

`npm run validate` passed type checking, lint with zero warnings, 542 unit and integration tests with three skips, both production builds (Webpack and Turbopack), the worker build, all performance budgets and all 43 Playwright tests in the browser suite. Playwright took 5.1 minutes and covered four viewport widths, five brightness levels, accessibility, keyboard navigation and the import-to-export workflow.

The default `npm test` run passed 542 cases across 42 files in 132.59 seconds. The three default skips were the Windows speech engine, unavailable eSpeak NG and the opt-in empty-environment Manim installation. The Manim test failed twice with the default cold install. A standalone cold import took 23.6 seconds against the setup script's 20-second probe. An isolated retry using a warmed uv hardlink cache passed all ten setup tests, including installation in an empty virtual environment. The default cold-start issue remains. The default timeouts and budgets are unchanged.

The formal tests used the local Lean toolchain with scripted model responses. No live reviewer model, remote KMS or archive provider was validated. A separate SQLite check migrated a database created using the baseline migrations, verified the legacy finding retained all values with a null investigation, applied migration again and obtained a clean integrity check.

| Validation benchmark | 200 source files | 1,000 source files |
| --- | ---: | ---: |
| Pipeline elapsed / budget (ms) | 673 / 4,200 | 1,385 / 9,000 |
| Reported peak RSS / budget (MB) | 481 / 1,580 | 1,496 / 1,900 |
| Change impact / budget (ms) | 2 / 250 | 4 / 250 |
| Warm search / budget (ms) | 2 / 250 | 6 / 250 |
| PDF export / budget (ms) | 228 / 5,000 | 191 / 5,000 |

The [browser regression](../../e2e/review-evidence.spec.ts) uploads a synthetic archive through Brody's UI. It checks the amount, patch status and both cited files in Code Review, then opens the migration recommendation in Security & Privacy. It passed on the local production build.
