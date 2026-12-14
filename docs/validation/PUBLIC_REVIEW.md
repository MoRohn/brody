# Review decisions on public repositories

Measured on 14 December 2026, macOS arm64, Node 26.13.0. The baseline is [35057c5](https://github.com/MoRohn/brody/commit/35057c57729a318f97f25153dfd6c0e5f3eb4c39), the previous review implementation. The candidate was committed as [d5fe856](https://github.com/MoRohn/brody/commit/d5fe8561384256f1e7c6dbf33ba39d6cc8cb95ab). [Per-case measurements](public-review-results.json) include the revisions, example verdicts, model activity, supporting citation counts, timing and memory.

## What changed

The live reviewer identified all five target defects on the baseline. Brody kept each as a hypothesis. With the new checks, Brody could independently verify each contradiction against the repository's numeric examples and identify all five corresponding good cases. The measured improvement is in **verification**. These results give no evidence that the model itself got better at spotting errors.

### One historical defect

The [original date-fns implementation](https://github.com/date-fns/date-fns/blob/5068cfb94ca177ef9c0f92588436f9aa57fdc18b/src/daysToWeeks/index.ts#L27-L30) converts days to weeks and truncates the result. For a value of −6 days the result is negative zero. The [test](https://github.com/date-fns/date-fns/blob/5068cfb94ca177ef9c0f92588436f9aa57fdc18b/src/daysToWeeks/test.ts) expects positive zero. The comparison used by this assertion distinguishes the two. The [upstream correction](https://github.com/date-fns/date-fns/commit/882ced61c692c7c4a79eaaec6eb07cb9c8c9195b) returns positive zero for either sign of zero. The test blob is identical on both commits, `afdb37e1fd965af47c66ef837834ce534bb2a1ef`.

Brody followed the local import, the constant in the third file, immutable bindings, the rounding step and the equality guard. It reported the contradictory example on the parent and matched all 16 literal examples after the upstream correction. It withheld a patch because an operator substitution could not establish a unique repair.

### Live paired results

Each input comprised an implementation, its test, and a dependency or re-export. The historical pair uses the actual parent and corrected commits. The other four pairs use unmodified upstream sources and a single, controlled arithmetic edit in memory. The four edits are benchmark inputs only. They do not describe upstream bugs.

| Target | Labeled error | Baseline on error / good version | Candidate on error / good version | Repair check |
| --- | --- | --- | --- | --- |
| date-fns daysToWeeks | Real signed-zero regression | Unresolved / no decision on signed zero | Defect / 16 examples match | Withheld |
| date-fns minutesToMilliseconds | Division substituted for multiplication | Unresolved / no decision | Defect / 7 examples match | Original bytes restored |
| date-fns hoursToMilliseconds | Addition substituted for multiplication | Unresolved / no decision | Defect / 7 examples match | Original bytes restored |
| D3 Ease cubicIn | Final multiplication changed to addition | Unresolved / no decision | Defect / 2 endpoints match | Withheld as ambiguous |
| D3 Ease quadIn | Addition substituted for multiplication | Unresolved / no decision | Defect / 2 endpoints match | Original bytes restored |

A correct decision means the supported examples match. It makes no claim about untested inputs. Other opinions about rounding, constants and non-finite inputs were not scored as answers to the target questions.

| Measure over ten cases | Baseline | Candidate |
| --- | ---: | ---: |
| Correct explicit decisions | 0/10 | 10/10 |
| Verified true positives | 0 | 5 |
| Verified false positives on the five good versions | 0 | 0 |
| Missed confirmations | 5 | 0 |
| Verified precision | Undefined | 5/5 |
| Verified recall | 0/5 | 5/5 |
| Exact supporting excerpts / all supporting excerpts | 9/9 | 111/111 |
| Corrections restoring the original source byte for byte | 0 | 3 |
| AI candidates / rejected | 12 / 3 | 12 / 2 |
| Unresolved rows, including secondary claims | 9 | 7 |
| Live requests / failures | 19 / 0 | 18 / 0 |
| Input / output tokens | 66,838 / 32,555 | 70,661 / 28,886 |
| Estimated cost in USD | 1.1481 | 1.0755 |
| Sum of review times including model latency | 450.157 s | 388.756 s |
| Peak process RSS | 322,896 KiB | 318,528 KiB |

Anthropic `claude-opus-5` served both runs. The [benchmark](../../scripts/review-public.mts) indexed each input offline, then ran Brody's reliability and correctness pass and its adversarial verifier against the live provider. Formal modeling, embeddings and unrelated passes were outside the paired comparison. Actual requests vary with the number of candidates. There was no extra model pass, change to the default production review limits, or relaxation of the validation budgets. The output of the first pass and the checks are stochastic. The live timing difference is a single observation. It cannot establish a speedup. RSS includes the Node process and SQLite. Pricing uses Brody's built-in estimate.

The candidate's arithmetic comparison also passed all ten cases offline on three alternating trials. Summed review times were 61, 56 and 62 ms on baseline and 66, 64 and 63 ms on candidate. Each process reused its in-memory database infrastructure. Import and indexing time are outside those measurements. The example matches are the deterministic contribution. The model supplies hypotheses and alternatives.

The four edited pairs were selected during development. The signed-zero bug was added after examining release history and drove additional support for local bindings and equality guards. The primary live run predates that last grammar extension. The historical live pair used the extended grammar. All ten cases were repeated offline on the final grammar. These are focused regression measurements with known labels. No blind study or general accuracy estimate was performed. An earlier development run on the eight controlled cases used 14 additional requests, 51,993 input and 24,905 output tokens, estimated at $0.8826. The table excludes that run, the provider health check and the sample-shop checks.

## Wider evidence

* [date-fns 4.1.0](https://github.com/date-fns/date-fns/tree/313b902b9a72c64501074db9bc2b9897d2db5140) supplied 1,553 tracked JS/TS files. Brody included 1,537 after normalization, including 270 test files. The bounded numeric checker matched 171 literal examples across 21 functions.
* [D3 Ease 3.0.1](https://github.com/d3/d3-ease/tree/a0919680efc6f8e667275ba1d6330bf6a4cc9301) supplied 25 tracked JS/TS files, including 12 tests. The checker matched four exact endpoints across two functions. Approximate assertions using a custom tolerance helper are outside the supported grammar. For the cubic error, more than one edit fits the endpoints.
* The [independent check](../../tools/check-review-oracle.mjs) reads only numeric assertions. It uses integer ratios for conversions and integer powers for easing, separate from Brody's floating-point model. It confirmed 175/175 expected values and the 16 historical expectations on each commit. It independently checks the labels. It cannot demonstrate arbitrary runtime behavior.
* The original [invoice and KMS regression](../../tests/review-comparison.test.ts) retained 7/7 correct invoice decisions, three confirmed defects, two correct abstentions, no false confirmations, 29/29 exact excerpts and partial coverage for a declaration alone on both revisions.

The full-tree probe is offline and covers only supported arithmetic examples. Neither the model nor the static checker reviewed every function. Unsupported tests, branches, dynamic dispatch and code outside the parser budget can receive no decision. The corpus contained no private repositories. No imported code, installed packages from the subjects, project tests or build scripts were run.

## What reviewers can rely on

* Brody reads literal `toBe` and `strictEqual` contracts through named ES module imports, aliases and re-exports. It models single-argument numeric functions with up to eight straight-line constant declarations, arithmetic, selected rounding functions and strict equality guards. This is bounded static reasoning under normal built-in semantics. A disagreement among examples leaves the question open.
* The verifier can cite only complete excerpts visible to that candidate. If an AI edit and the deterministic correction produce the same file, the finding retains the opinion and the checked edit. The historical and cubic cases still have a separate, unresolved model row alongside the verified mismatch. Their repairs could not be tied to an identical verified edit.
* A proposed operator substitution must be unique, use multiple inputs, survive parsing and satisfy the same assertions on a fresh copy. The comparison additionally checks restoration against the untouched upstream file. A [trusted fixture](../../tests/numeric-contracts.test.ts) checks a generated edit against compiled Brody-owned code and exercises it on four inputs. Imported behavior remains explicitly untested.
* The configuration checker handles explicit nested objects and local scalar `const` constraints under the supported JSON Schema dialects. It omits sensitive values, leaves external enforcement unknown and never resolves a remote schema. Arrays, general schema evaluation and arbitrary data flow remain outside scope.

## Crypto and environment checks

`npm run verify:crypto` used Node 26.13.0 with OpenSSL 4.1.0 and a separate OpenSSL 3.5.9 command-line process. It read a synthetic RSA-OAEP and AES-256-GCM record across Web Crypto and Node, rejected tampering and verified an ECDSA signature with the peer. It checked ML-KEM-768 encapsulation across the two processes and detected that a modified ciphertext yielded a different secret. It verified an ML-DSA-65 signature and rejected a modified message. The original record and signature remained readable afterward. The test uses ephemeral synthetic keys, prints no key material and makes no change to any account or application key.

These local primitive checks establish neither a production archive format nor managed KMS interoperability. No external provider deployment, legacy customer archive, remote peer, SLH-DSA implementation or FIPS validation was tested. See the [Node crypto API](https://nodejs.org/api/crypto.html) and [OpenSSL pkeyutl options](https://docs.openssl.org/3.5/man1/openssl-pkeyutl/).

The fresh Manim installation previously failed its first import under a 20-second general probe. Installation now checks both imports and the version in one process with a two-minute limit within the existing installer allowance. Normal startup probes retain their 20-second limit. The real eSpeak NG 1.52.0 sentence-timing test ran from a temporary Homebrew bottle using `ESPEAK_BIN` and `ESPEAK_DATA_PATH`. No system-wide installation was made. The [Windows job for the starting revision](https://github.com/MoRohn/brody/actions/runs/49276285225/job/151607178943) passed the native speech timing test in 50.76 seconds. That provider and test file are unchanged. The [candidate CI run](https://github.com/MoRohn/brody/actions/runs/49280754620) records the Windows, macOS and Linux results separately from the local measurements below.

## Validation on the local checkout

The [prior run](REVIEW_INTELLIGENCE.md) recorded 542 passes and three skips. Both the standalone `npm test` and validation's test stage now pass **554 tests across 43 files**, with one Windows-only skip. This adds ten regression tests, the opt-in Manim installation and the eSpeak timing test. The standalone suite took 159.79 seconds. Validation's test stage took 151.52 seconds. The fix-prompt regression now checks that the matched `toCents(1.99)` example stays out of the prompt and every open finding remains present.

The full `npm run validate` command passed. All 43 Playwright tests passed in 4.9 minutes, covering the review and migration views, four viewport widths, accessibility at five brightness levels, keyboard controls and the full import-to-export workflow. The lockfile check passed with Node 24's npm. Type checking, ESLint with zero allowed warnings, Webpack, Turbopack, the parse worker and all performance budgets passed.

| Validation measurement | 200 source files | 1,000 source files |
| --- | ---: | ---: |
| Previous pipeline / candidate in ms | 673 / 685 | 1,385 / 1,607 |
| Pipeline limit in ms | 4,200 | 9,000 |
| Previous peak RSS / candidate in MB | 481 / 464 | 1,496 / 1,490 |
| RSS limit in MB | 1,580 | 1,900 |
| Candidate impact / limit in ms | 2 / 250 | 5 / 250 |
| Candidate warm search / limit in ms | 3 / 250 | 5 / 250 |
| Candidate PDF / limit in ms | 299 / 5,000 | 199 / 5,000 |

Additional paired benchmarks using the same dependencies and the baseline archive all stayed under budget. The first repeat used Node's tsx import hook, the second the tsx CLI. For 200 files, baseline times were 684 and 664 ms and candidate times were 656 and 804 ms. For 1,000 files, baseline times were 1,465 and 1,339 ms and candidate times were 1,315 and 1,375 ms. The machine was also running other validation work. No consistent direction for a timing change is established.

### Additional live provider check

`npm run verify:ai` passed on Brody's sample shop with Anthropic `claude-haiku-4-5-20251001`. The final run took 256 seconds for analysis, with six review requests, two verification requests, four formal-model requests and 18 documentation requests. The ledger recorded 75,970 input and 48,303 output tokens, an estimated $0.3175 and no provider failures. Ask Repository returned an AI answer with three source citations using another 7,987 input and 479 output tokens. The model marked all four formal targets as dependent on external I/O. No theorem was checked or proved in that live run. The regression suite separately required the local Lean toolchain.

The development sample run also passed with 26 analysis requests, 66,908 input and 45,759 output tokens, estimated at $0.2957. Its separate Ask used 7,707 input and 417 output tokens. Across the paired runs, the intermediate run, both sample runs and their Ask responses, reported input and output totaled 348,064 and 181,304 tokens respectively. The combined list-price estimate was about $3.74, excluding the initial health check. The invoice from the provider is authoritative.


## Reproduction

Use a temporary directory for the public clones. The scripts read pinned Git blobs and ignore the working files in those clones. Both the original and corrected revisions of the historical case are required. The commands below run from the Brody checkout.

```sh
subjects=$(mktemp -d)
git clone --quiet --no-checkout --depth 1 --branch v4.1.0 https://github.com/date-fns/date-fns.git "$subjects/date"
git -C "$subjects/date" fetch --quiet --depth 1 origin 5068cfb94ca177ef9c0f92588436f9aa57fdc18b 882ced61c692c7c4a79eaaec6eb07cb9c8c9195b
git clone --quiet --no-checkout --depth 1 --branch v3.0.1 https://github.com/d3/d3-ease.git "$subjects/ease"

node tools/check-review-oracle.mjs "$subjects"
DATABASE_PATH=:memory: AI_PROVIDER=none node --import tsx scripts/review-tree.mts "$subjects"
DATABASE_PATH=:memory: FORMAL_VERIFICATION=off AI_PROVIDER=none node --import tsx scripts/review-public.mts "$subjects"
DATABASE_PATH=:memory: FORMAL_VERIFICATION=off AI_PROVIDER=none node --import tsx scripts/review-public.mts "$subjects" --history
```

For live runs, credentials belong in the environment or a local ignored file. The following calls are billable. Run them once from each revision. To reproduce the baseline, extract `git archive 35057c5` into a separate temporary directory, link the same dependencies there and copy only `scripts/review-public.mts` into its scripts directory. Set `envfile` to the absolute path of the configured Brody environment file. A baseline comparison intentionally exits nonzero after emitting the results for the missing decisions. A provider error also fails the check and must be investigated separately.

```sh
envfile="$PWD/.env.local"
export DATABASE_PATH=:memory: AI_PROVIDER=anthropic ANTHROPIC_MODEL=claude-opus-5 FORMAL_VERIFICATION=off PARSE_WORKERS=0
node --env-file="$envfile" --import tsx scripts/review-public.mts "$subjects" --live
node --env-file="$envfile" --import tsx scripts/review-public.mts "$subjects" --live --history
```

Run validation in a fresh shell to restore the normal formal and parser settings. For an isolated eSpeak installation, set its executable and data paths first. `BRODY_OPENSSL` can point to a compatible local OpenSSL binary when the system default lacks the post-quantum algorithms.

```sh
npm run lockfile:check
npm run verify:crypto
EXPLAINER_SETUP_INSTALL_TEST=1 REQUIRE_LEAN=1 AI_PROVIDER=none npm test -- --reporter=verbose
EXPLAINER_SETUP_INSTALL_TEST=1 REQUIRE_LEAN=1 AI_PROVIDER=none npm run validate
DATABASE_PATH=:memory: AI_PROVIDER=anthropic ANTHROPIC_MODEL=claude-haiku-4-5-20251001 npm run verify:ai
```
