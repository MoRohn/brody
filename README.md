<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/masthead-dark.svg">
  <img src="docs/brand/masthead-light.svg" alt="Brody: repo intel and code review, bro" width="100%">
</picture>

**Follow a finding from the call site to the evidence.**

Brody maps a codebase, checks review findings against the source and explains the results.
Run locally with static analysis, or add AI review and Lean 4 proofs.

[![CI](https://github.com/MoRohn/brody/actions/workflows/ci.yml/badge.svg)](https://github.com/MoRohn/brody/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-1B4965)](LICENSE)
[![Website](https://img.shields.io/badge/website-morohn.github.io%2Fbrody-006C96)](https://morohn.github.io/brody)

Next.js 16 · TypeScript · SQLite · Lean 4 · Claude or OpenAI

**[Website](https://morohn.github.io/brody)** · [Source](https://github.com/MoRohn/brody) · [MIT License](LICENSE)

</div>

![Brody traces a double conversion in invoice.ts and suggests passing cents directly to the formatter](docs/screenshots/invoice-review.png)

Give Brody a folder, a ZIP or a GitHub repository. It maps symbols and dependencies, explains the system and produces reports for engineers and leadership. **Brody never executes imported code.** Optional AI passes use graph facts and selected excerpts. The usage gauge shows tokens and estimated cost as requests finish.

**New in review** · [Compare three callers](#one-formatter-three-callers) · [Explore migration planning](#cryptographic-migration-planning) · [See live results on date-fns and D3 Ease](#public-repository-results)

```
INGEST → PARSE → SYMBOL & DEPENDENCY GRAPH → RETRIEVE → ANALYZE → PROVE → VERIFY → EXPLAIN → MAP → REPORT
```

## Contents

[Website](https://morohn.github.io/brody) · [Tour](#tour) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Features](#features) · [Configuration](#configuration) · [Security model](#security-model) · [Testing and validation](#testing-and-validation) · [Known limitations](#known-limitations) · [License](#license)

## Tour

### One formatter, three callers

The `display` function accepts cents and divides by 100. Brody checks what each caller supplies. Open a finding to see the source lines, alternatives and suggested next step, or ask about its ID offline in **Ask Repository**.

| Caller | What Brody can establish | Next step |
| --- | --- | --- |
| `invoice.ts` · `display(total / 100)` | With 12,500 cents, the two divisions produce `$1.25` instead of `$125.00`. | Pass `total` directly. |
| `receipt.ts` · `display(payment)` | The typed amount stays in cents until the formatter converts it. | Keep the call as written. |
| `estimate.ts` · `display(amount)` | The upstream value has no declared unit. | Confirm the unit before editing. |

Brody checks whether a proposed edit applies to a copy of the snapshot. Where a static check can run again, the result is recorded separately. Run your own tests before accepting the change.

### From project to narrated walkthrough

Open **Explainers** on an analyzed project. Choose **Quick brief**, **Guided tour** or **Deep dive** and select **Preview explainer**. Read the story and check its sources for free, without asking a question or starting a render. Choose **Video** when you want narration.

![A worked example pairs the toCents implementation with the test that expects 199 from 1.99](docs/screenshots/kokoro-example.png)

[Watch the 51-second sample with captions](https://morohn.github.io/brody/#explainer)

Run `npm run kokoro:setup` to install or upgrade Kokoro for word timing. Automatic voice selection then prefers **Kokoro Heart**. You can switch narrators in Video. Brody groups Kokoro’s phoneme durations into word timings for captions and animation. [Voice setup and privacy](docs/EXPLAINER.md#kokoro-neural-speech)

### A decision brief for leadership

In **Executive Deck**, choose **Decision brief** for five slides or keep **Full deck** for a broader review. In this sample, the team has checked five findings out of ten. The decision slide identifies the next one to verify, explains the potential impact and lists the evidence to bring back.

![Sample shop decision slide with finding SEC-001 and a verification request](docs/screenshots/decision-brief.png)

[Compare chapters and deck exports](docs/validation/BRIEFINGS.md) · [Check all three tiers on date-fns and D3 Ease](docs/validation/KOKORO.md)

### Cryptographic migration planning

![Security and Privacy separates protection of archive keys from payload encryption and manifest signatures](docs/screenshots/migration.png)

**Security & Privacy** distinguishes a declared control from evidence that it protects a particular field or operation. In this archive example, Brody separates RSA-OAEP key protection, AES-256-GCM payload encryption and ECDSA manifest signatures. The plan lists compatibility checks and rollback steps. Deployed controls and peer support still need confirmation. [Read the review and migration guide](docs/validation/REVIEW_INTELLIGENCE.md).

### Proofs and their assumptions

![Formal Proofs: a function modelled in Lean 4, its modelling assumptions, the divergences the fidelity audit weighed, and guarantees proved with the axioms each rests on](docs/screenshots/proofs.png)

Brody selects functions for modelling in **Lean 4**. Lean checks properties and concrete counterexamples against the model. An AI audit compares the model with the source. Inspect the assumptions and any divergence before using a result. A counterexample gives you a specific input to turn into a regression test.

### Know what every run costs

![The AI usage gauge: live tokens and estimated cost, with the model, a per-step breakdown and the pricing basis](docs/screenshots/usage.png)

A gauge on every project page shows the AI tokens and estimated cost of the latest analysis, **updating live** while it runs, with the model that answered, a per-step breakdown and the prices used. Local or unpriced models show tokens and "cost n/a" rather than a guess.

### See how it fits together

![Code Map: functional areas laid out by layer, with dependencies, risk marks and a change-impact panel](docs/screenshots/map.png)

The **Code Map** goes from functional areas to files to a single symbol, marks risk, and answers "if I change this, what could I affect?". Shown here: Brody mapping its own code.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/overview.png" alt="Overview: an executive summary of the system and the engineering review"><br><b>Overview.</b> What the system is and does, how it is built and where the risk is, in about 30 seconds.</td>
<td width="50%"><img src="docs/screenshots/explain.png" alt="System Explanation at the whole-system level"><br><b>System Explanation.</b> Four zoom levels, from the whole system to groups of files, single files and symbols, every statement linked to its source.</td>
</tr>
<tr>
<td><img src="docs/screenshots/explain-file.png" alt="System Explanation at the file level: what one file does, its responsibilities, key symbols and dependencies"><br><b>One file, explained.</b> What it does, its responsibilities and key symbols, how it operates, what calls it and what it depends on.</td>
<td><img src="docs/screenshots/files.png" alt="Files: tree, source with finding markers and a code-intelligence panel"><br><b>Files.</b> Source with symbol and finding markers, callers, callees, data access, tests and change impact.</td>
</tr>
<tr>
<td><img src="docs/screenshots/architecture.png" alt="Architecture: layers, entry points and functional-area dependencies"><br><b>Architecture.</b> Layers, entry points, API and data-model maps, external services, configuration and CI.</td>
<td><img src="docs/screenshots/ask.png" alt="Ask Repository: a structural question answered exactly from the graph"><br><b>Ask Repository.</b> Structural questions answered exactly from the graph; open questions answered by the model with citations.</td>
</tr>
<tr>
<td><img src="docs/screenshots/deck.png" alt="Executive Deck: a 14-slide leadership briefing"><br><b>Executive Deck.</b> A 14-slide briefing in business language, as PowerPoint, PDF or a web page.</td>
<td><img src="docs/screenshots/progress.png" alt="An analysis in progress: each pipeline step with timers, and the AI cost rising as requests complete"><br><b>Live progress.</b> Every pipeline step with timers, and the AI cost rising as requests complete.</td>
</tr>
<tr>
<td><img src="docs/screenshots/reports.png" alt="Reports and downloads: the executive deck and each report as PDF, Word, Markdown or HTML"><br><b>Reports.</b> Every report as PDF, Word, Markdown or a web page, the deck as PowerPoint, the data as JSON, and a Brody bundle.</td>
<td><img src="docs/screenshots/brightness.png" alt="The brightness control open at the Darkest level, with its five-stop slider"><br><b>Five brightness levels,</b> from Bright to Darkest, all checked for WCAG AA contrast.</td>
</tr>
<tr>
<td><img src="docs/screenshots/home.png" alt="Home: upload files, a folder or a ZIP, import from GitHub, or open a Brody export"><br><b>Start</b> with files, a folder, a ZIP, a GitHub repository or a Brody export.</td>
<td><img src="docs/screenshots/mobile.png" alt="The Overview on a phone-width screen" width="60%"><br><b>Works on a phone,</b> with the same content at 390 pixels wide.</td>
</tr>
</table>

<sub>The invoice and archive screenshots show a small offline example. The rest of the tour uses <code>npm run screenshots</code> at several brightness levels.</sub>

## Quick start

### Docker

```bash
cp .env.example .env        # optional: add ANTHROPIC_API_KEY or OPENAI_API_KEY to enable AI features
scripts/brody.sh up         # or `brody up` once the helper is on your PATH (see below); `brody down` stops it
```

`brody up` is `docker compose up --build` with the usual snags handled: if Docker is installed but not running it starts Docker Desktop (or OrbStack, Colima, or the Docker service on Linux) and waits for the engine; if port 80 is taken it publishes on http://brody.localhost:8080 instead; if a local `start brody` still holds port 3003 it stops it first. It then builds the image, waits for the container's health check and opens http://brody.localhost. Running `docker compose up --build` yourself works just the same once Docker is running.

The image (Node 24, non-root, all capabilities dropped) includes Ruff for Python analysis and a Lean 4 toolchain for formal verification, and keeps its SQLite database in the `brody-data` volume, so rebuilding never loses data.

### Local

Requires Node 24 LTS, the version CI and the Docker image use (`.nvmrc`; with Homebrew: `brew install node@24 && brew link --overwrite --force node@24`). Newer Node works, but its npm can write a `package-lock.json` that CI rejects: `npm run lockfile:check` tests it against CI's npm and `npm run lockfile:fix` rewrites it. Optional: `ruff` and `python3` for Python analysis, and [Lean 4](https://lean-lang.org/install) for formal verification. Brody checks for Lean automatically; if it is missing, the home page offers **Add Lean**, which installs elan and the pinned Lean toolchain into `~/.elan` in one click. Lean installed with elan is found even when no elan default toolchain is set.

```bash
npm install
cp .env.example .env        # optional (.env.local works too and takes precedence)
npm run dev                 # http://brody.localhost:3003
```

Open **http://brody.localhost** with Docker, or **http://brody.localhost:3003** with `npm run dev` and `npm start`. Browsers send every name under `.localhost` to your own machine, so the address needs no setup, and `http://localhost:3003` keeps working too. Docker publishes the branded address on port 80, bound to your machine only; if port 80 is taken, set `BRODY_HTTP_PORT=8080` in the shell or `.env` and open http://brody.localhost:8080. Brody always answers on loopback (`localhost`, any `*.localhost` name, `127.0.0.1`, `[::1]`) and on the names in `ALLOWED_HOSTS` (default `brody`), and refuses any other host name to block DNS rebinding. To use **http://brody:3003** instead, make the name resolve once with `echo "127.0.0.1 brody" | sudo tee -a /etc/hosts`; set `ALLOWED_HOSTS=` (empty) to turn the check off, for example when reaching Brody from another machine by IP.

**Windows** works the same in PowerShell or cmd: `npm install`, then `npm run dev`, or `npm run build` and `npm start` for production (the `start brody` helper below is for macOS and Linux). Every npm script is plain Node, so no bash or WSL is needed. Install Ruff with `pip install ruff` and FFmpeg with `winget install Gyan.FFmpeg` for explainer videos. The repository's `.gitattributes` keeps line endings consistent across systems.

Dependencies install without running their install scripts (`.npmrc`: `ignore-scripts=true`): `better-sqlite3` ships prebuilt binaries for macOS, Windows and Linux, and the tree-sitter grammars are used as WebAssembly, so nothing is compiled and no build tools are needed.

Settings are read from the shell first, then `.env.local`, then `.env`, by `npm run dev`/`start`, the CLI scripts, `start brody` and Docker Compose alike, so `PORT` and `ALLOWED_HOSTS` can live in either file. Then upload `fixtures/sample-shop`, a small, deliberately flawed shop backend, to see the whole workflow.

### One command, in the background

```bash
start brody             # builds if needed, starts in the background and opens the browser
brody stop              # also: brody status | restart | logs | open
brody up                # the same in Docker (starts Docker if needed); brody down stops the container
start brody --no-open   # or set BRODY_OPEN=0
```

On macOS and Linux, `start brody` and `brody` point at `scripts/brody.sh`; install them elsewhere with `ln -s "$(pwd)/scripts/brody.sh" ~/.local/bin/brody`. Inside the repository, `npm run brody` (for example `npm run brody -- up`) does the same. `brody status` and `brody logs` report whichever Brody is running, local or Docker. Local logs are in `data/brody.log`.

### Command line

```bash
npm run analyze -- ./path/to/project --out ./report   # CODEBASE_REPORT.md, report.pdf, report.docx, report.html, report.json
npm run convert -- notes.md                            # any Markdown file to PDF and Word with the same renderers
npm run worker                                         # optional standalone job worker (EMBEDDED_WORKER=off on the web server)
npm run kokoro:setup                                   # install and test Kokoro neural speech (one time)
npm run explainer:setup                                # check FFmpeg and a voice, install Manim (Brody also does this by itself on start)
npm run explainer:mcp                                  # the explainer tools over MCP (stdio), for agents
```

## How it works

**Deterministic first.** Files are classified (source, test, config, docs, schema, CI, infra, manifest, generated, vendor, binary), hashed and language-detected. Tree-sitter grammars (TypeScript/TSX, JavaScript, Python, Go, Java, C#, Ruby, Rust, PHP, CSS, HTML, JSON, Shell) produce symbols, imports, calls and inheritance; SQL, Prisma, GraphQL, Markdown and YAML have purpose-built parsers; other languages fall back to text inspection and are marked as such, never as AST. Imports are resolved to files (including tsconfig path aliases), calls to symbols with a confidence score, and ORM and query calls become `READS_FROM`/`WRITES_TO` edges. Routes, models, entry points, external services, environment variables, tests and infrastructure are detected from those facts, and importance is a PageRank over the graph.

**Review is layered and honest about origin.**

1. **Static:** built-in pattern rules, TypeScript syntax diagnostics, ESLint with a fixed embedded rule set, Python `ast` and Ruff (`--isolated`), `gofmt -e`, plus structural checks (size, complexity, tests, secrets, auth consistency, operations) and privacy checks (a field-level inventory of personal data, password storage, sensitive fields without encryption, card security codes, erasure paths, personal data or secrets in logs and URLs, real personal data committed to the repository).
2. **AI:** six focused passes (security; privacy and personal data; reliability and correctness; performance and data; architecture and API; testing and operations), each over retrieved excerpts plus graph facts (callers, callees, routes, packages).
3. **Formal verification (Lean 4):** the functions that most need it (open AI claims first, then high complexity, arithmetic and comparison density, and names that decide amounts, limits, state or access) are modelled in Lean by the AI and checked by Lean's kernel. Lean's exact errors are fed back for repair rounds, and complex functions get more rounds and more properties. A theorem counts only if Lean proves it with nothing beyond its three standard axioms (`#print axioms`, added by Brody), so `sorry`, custom axioms and compiler-trusted tactics cannot pass. A separate model audit compares assumptions and counterexamples with the source. A proof is scoped to the checked property in that model. Unchanged targets can reuse proofs.
4. **Verification** checks the complete quote, preserves independent source ranges and separates model opinions from deterministic observations. Unknown behavior stays open. A bounded contract pass checks typed conversions, numeric test expectations across JS/TS modules and nested scalar constraints in local schemas. The [public repository comparison](docs/validation/PUBLIC_REVIEW.md) covers supported cases, measured results and limitations. Security & Privacy distinguishes control declarations from field and operation bindings and gives separate migration advice for supported cryptographic roles.

**Documentation is built bottom-up:** symbol → file → functional area → architecture → executive summary. A deterministic baseline is generated from the graph for everything, and AI enriches it with narrative. Statements whose evidence does not resolve to real lines are dropped, contradictions are re-checked against the source, and data-access claims are cross-checked against the graph.

**Incremental.** Parses are cached by content hash and AI explanations and proofs by the content they depend on, so re-analysing a changed repository re-processes only what changed ("18 changed, 242 unchanged, 3 removed, 5 added").

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for design decisions and extension points.

## Features

| Area | What it does |
| --- | --- |
| **Intake** | Upload files, a folder or a ZIP, or import from GitHub (branch, tag, commit, optional token for private repositories). Repository metadata is shown before analysis; long waits show the current step, a moving progress bar and live timers. |
| **Overview** | What the system is, what it does, how it works, its technology, statistics and the engineering review, answerable in about 30 seconds. No meaningless quality score. |
| **Code Review** | Findings with ID (`SEC-004`), severity, confidence, file and lines, evidence, plain-English behaviour, why it matters, business impact, remediation and a proposed patch where available. Filter by severity, category, source, status, confidence and functional area. **AI fix prompt** condenses every open issue (rewordings of one problem merged, ordered by severity) with its fix, validated patch and evidence into one Markdown prompt for Claude Code, Cursor, Copilot or ChatGPT: copy it or download the `.md` (`GET /api/projects/:id/fix-prompt`). |
| **Security & Privacy** | A **security assessment**: overall risk rating with its reasons, attack surface (routes without a visible check, state-changing and sensitive routes, secrets, sensitive configuration), OWASP Top 10 (2021) coverage, CWE-mapped findings, the security controls found in the code (authentication, authorization, validation, rate limiting, headers, CSRF, password hashing, encryption, logging, audit trail, dependency and secret scanning) and a Now / Next / Later remediation plan. A **privacy & PII review**: personal-data status, a field-level inventory classified by category and sensitivity with the protection visible for each field, data subjects, third parties likely to receive personal data, privacy controls (log redaction, response filtering, erasure, data export, consent, retention, privacy notice), regulatory indicators (GDPR, CCPA/CPRA, PCI DSS, HIPAA, BIPA, COPPA) and recommendations. Both use the same stored verdicts as Code Review and download as their own reports. |
| **Formal Proofs** | Lean 4 models of the riskiest functions, with guarantees, counterexamples, confirmed and refuted AI claims, the axioms each proof rests on, the modelling assumptions and the fidelity audit. |
| **AI usage and cost** | Live tokens and estimated cost in the header of every project page and on the progress screen: model and provider, input, output and cache tokens, requests, a per-step breakdown and the pricing basis. Fallback models are listed and priced separately. |
| **System Explanation** | Four zoom levels on separate tabs: the whole system; groups of files (functional areas and folders, or any set you pick); single files; symbols. Evidence links open the code. |
| **Architecture** | Layer map, entry points, API map, data-model map with ER diagram, external services (and what fails if they are down), dependencies, environment variables (names only), ports, feature flags, CI and infrastructure, test map. |
| **Code Map** | Interactive graph at three levels (functional areas → files → one symbol) with drill-down, a consistent legend, risk marks, Mermaid export and a change-impact panel. |
| **Files** | File tree, source with symbol and finding markers, and a code-intelligence panel (purpose, symbols, callers, callees, data access, tests, findings, impact). |
| **Ask Repository** | Structural questions ("who depends on X?", "what writes to `orders`?", "what happens after `POST /checkout`?") answered exactly from the graph; open questions answered by the model from retrieved excerpts. Every answer cites lines and says when the evidence is insufficient. |
| **Search** | ⌘K across files, paths, symbols, code, findings and generated documentation, with filters. |
| **Reports** | Every view downloads as PDF, Word or Markdown, plus a web page and JSON. The main report opens with a business Executive Summary; the Complete Technical Report keeps every finding, file, symbol and map. |
| **Executive Deck** | A five-slide decision brief or a full 14-slide leadership deck, as editable PowerPoint with speaker notes, PDF or a web page you can present from. Every slide names the report section behind it. When the repository has them, the full deck is drawn in the project's own branding: its logo on every slide (a variant for dark backgrounds where there is one), a palette derived from its declared brand colour (CSS variables, Tailwind or theme config, web manifest) or its logo, its social card or a screenshot on the cover, and a "The product" slide of its screenshots. A switch on the Deck page draws it in Brody's style instead. |
| **Explainers** | Start from a project or a specific result. Preview text, a diagram or an interactive explanation, then optionally render a video with captions, sources, chapters and transcript. Brody checks the finished runtime against the selected tier and reports any gaps in word timing. HTML/SVG and Manim render scenes. [Setup, refinement, API and MCP](docs/EXPLAINER.md). |
| **Brody bundle** | Export a whole project as one `.zip` (analysis, source with secrets redacted, reports, one-click launchers) and reopen it in any Brody with the full interface and no re-analysis. |

### Brody bundle

**Export > Brody bundle** downloads one `.zip` with the analysis behind every view, the source (detected secrets redacted), ready-made reports, a README and one-click launchers. Open it from **Open a Brody export** on the home page (or drop it on the ZIP upload); run `Open in Brody.command` (macOS), `open-in-brody.sh` (Linux) or `Open in Brody.bat` (Windows, untested) to send it to a running Brody; or read `reports/Report.html` without Brody at all. Bundles are validated before anything is written, and importing always creates a new project. API: `GET /api/projects/:id/export?format=bundle`, `POST /api/projects/import-bundle`.

### Look and feel

One blue palette family (deep navy `#1B4965`, cerulean `#006C96`), Geist for text, Playfair Display for headings and Lora for long-form documentation. The sun or moon button offers five brightness levels, from Bright to Darkest, remembered and applied before the page paints. Every text and surface pair is checked against WCAG AA at all five levels, and every page is scanned with axe at every level.

## Configuration

All configuration is environment variables; see [`.env.example`](.env.example).

| Variable | Purpose |
| --- | --- |
| `AI_PROVIDER` | `auto` (Anthropic if its key is set, otherwise OpenAI), `anthropic`, `openai-compatible`, `none`. Overridden by the AI settings panel |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | Anthropic access; default model `claude-opus-5` |
| `ANTHROPIC_WORKSPACE_ID` | Needed if your key is not scoped to one workspace |
| `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` | OpenAI or any compatible endpoint (Azure OpenAI v1, vLLM, Ollama, gateways); default model `gpt-4.1`. A local endpoint needs no key |
| `AI_EMBEDDING_MODEL` | Semantic retrieval through an OpenAI-compatible embeddings endpoint |
| `AI_CONCURRENCY`, `AI_MAX_FILES_REVIEWED`, `AI_MAX_MODULES_EXPLAINED`, … | Concurrency and token budgeting |
| `AI_PRICING` | Your own rates for the cost estimate, as JSON in USD per million tokens, e.g. `{"llama3:70b": {"input": 0.5, "output": 1}}`. Overrides the dated list prices in `src/lib/ai/pricing.ts` |
| `FORMAL_VERIFICATION`, `LEAN_BIN`, `FORMAL_MAX_TARGETS`, `FORMAL_MAX_REPAIR_ROUNDS`, `FORMAL_CONCURRENCY`, `FORMAL_TIMEOUT_MS`, `FORMAL_MEMORY_MB`, `FORMAL_MAX_HEARTBEATS`, `FORMAL_SANDBOX` | Lean 4 formal verification. Needs an AI provider and Lean (`lean` on PATH or in `~/.elan/bin`, or `LEAN_BIN`); otherwise the stage is skipped with the reason |
| `GITHUB_TOKEN` | Optional server-wide token; users can also paste a token per import |
| `CREDENTIAL_SECRET` | Encrypts stored GitHub tokens across restarts |
| `DATABASE_PATH`, `MAX_*` | Storage location and hard limits on files, bytes, ZIP entries and compression ratio. `MAX_UPLOAD_BYTES` is 10 GB by default: the browser sends uploads in 16 MB pieces that are staged on disk beside the database (`staging/`), so a large upload needs free disk space, not memory. `MAX_REQUEST_BYTES` (256 MB) caps any single request |
| `STATIC_ANALYSIS`, `RUFF_PATH`, `PYTHON_PATH` | Language analyzer controls |
| `PARSE_WORKERS`, `PARSE_WORKER_MIN_FILES` | Parse worker threads (up to 4 by default, sized to the memory available, from 400 files) |
| `EMBEDDED_WORKER` | `off` to run the job worker separately with `npm run worker` |

### Using Claude or OpenAI

Click the AI chip on the home page to open **AI settings**: choose a provider (Automatic, Anthropic, OpenAI or compatible, or Off) and a model from the provider's own list, then **Save and test** to apply it without a restart and confirm the key, endpoint and model with one small request. Keys are read from `.env` only and are never displayed, returned by the API or stored by the panel. The same is available over HTTP: `GET /api/ai/settings`, `PUT /api/ai/settings[?test=1]`, `GET /api/ai/models?provider=…`.

OpenAI-compatible endpoints differ, so the client adapts and remembers: `max_completion_tokens` or `max_tokens`, `json_schema` structured output falling back to `json_object` and then prompt-only JSON, retries with backoff, and a larger budget when a reasoning model runs out of tokens. Without an AI provider every deterministic stage still runs, and the AI stages say plainly that they were skipped.

## Security model

Imported code is **untrusted data** and is never executed.

* Browser uploads are staged on disk. ZIPs have entry-count, size and compression-ratio limits; `..`, absolute and drive paths are rejected and symlinks skipped.
* Analyzers only parse: TypeScript syntax, ESLint with an embedded config (repository configs are JavaScript and are ignored), Python `ast` in isolated mode, Ruff `--isolated`, `gofmt -e`. `mypy` and `go vet` are deliberately not run because they load plugins or resolve modules. Subprocesses use no shell, a minimal environment and a timeout.
* Lean source is written by a model that read untrusted code, so it is treated as hostile: every construct that can execute code or fake a proof is refused before Lean runs (`#eval` and every `#` command, `import`, `macro`/`syntax`/`elab`, `initialize`, `unsafe`, `extern`/`implemented_by`, `native_decide`, `IO`, `set_option`, `sorry`, `axiom`), and Lean runs with no inherited environment, a private temporary directory, a memory cap, a heartbeat limit and a hard kill. `FORMAL_SANDBOX` can add an isolation wrapper such as bubblewrap without network.
* **Add Lean** only fetches elan's official installer and the pinned Lean toolchain, runs them without the server's environment (no API keys or tokens), and can only be started from Brody's own pages: cross-site and non-JSON requests are refused. It is not offered in Docker, where the image ships Lean.
* Every repository-derived string sent to a model sits inside `<untrusted_repository_content>` tags with embedded delimiters neutralised; a test proves injected text stays inside.
* Secrets are detected before model use and replaced with `[REDACTED_SECRET]`. GitHub tokens are only sent as an `Authorization` header, encrypted at rest with AES-256-GCM, scrubbed from logs and never returned by the API.
* Exports escape all repository-derived content.

**There is no user authentication.** Brody is a single-tenant tool: anyone who can reach the port can read every project. Run it locally or behind an authenticating reverse proxy, not on the open internet.

## Testing and validation

### Public repository results

On 14 December 2026, Brody reviewed focused excerpts from date-fns and D3 Ease with Anthropic `claude-opus-5`. The model flagged all five target errors on the baseline. Brody previously left them unresolved. The new static checks compare the implementation with literal numeric expectations across JS/TS modules.

| Paired review | [Before](https://github.com/MoRohn/brody/commit/35057c57729a318f97f25153dfd6c0e5f3eb4c39) | [After](https://github.com/MoRohn/brody/commit/d5fe8561384256f1e7c6dbf33ba39d6cc8cb95ab) |
| --- | ---: | ---: |
| Target errors verified | 0/5 | 5/5 |
| Good versions explicitly matched | 0/5 | 5/5 |
| Verified false positives on good versions | 0 | 0 |
| Corrections restoring upstream source byte for byte | 0 | 3 |

The cases cover [one historical signed-zero bug](https://github.com/date-fns/date-fns/commit/882ced61c692c7c4a79eaaec6eb07cb9c8c9195b), four deliberately introduced arithmetic errors and five good versions. Two repairs were withheld because the evidence did not identify a unique edit. These are focused regression checks. They cannot estimate accuracy across arbitrary repositories.

A separate offline scan matched 175 numeric examples across 23 functions. See the [method, scope and reproduction commands](docs/validation/PUBLIC_REVIEW.md) and [per-case results](docs/validation/public-review-results.json).

### Run the checks

```bash
npm run validate    # types, lint, tests, production builds and performance budgets
npm test            # unit and integration tests, including Lean checks when installed
npm run test:e2e    # Playwright workflows, downloads, accessibility and performance
npm run benchmark -- --budget 200 1000
npm run verify:crypto  # local interoperability check, requires ML-KEM and ML-DSA support
npm run verify:ai      # live sample-shop analysis, billable
node site/build.mjs    # build and check the GitHub Pages site
```

[GitHub Actions](https://github.com/MoRohn/brody/actions/workflows/ci.yml) runs tests and production builds on Linux, macOS and Windows. Linux runs `npm run validate -- --quick` with Lean required, followed by Playwright in Chromium. Platform and tool availability determine which optional tests run.

For historical measurements, see the [earlier validation report](docs/validation/VALIDATION_REPORT.pdf) and [Brody’s self-analysis](docs/validation/self-analysis).

## Project layout

```
src/lib/ingest      upload, ZIP and GitHub ingestion, classification, secrets, credentials
src/lib/parse       tree-sitter extractors, text fallbacks, parse worker threads
src/lib/graph       import resolution, symbol, call and data-access graph, importance
src/lib/discover    architecture: routes, models, services, env, tests, areas, flows
src/lib/analysis    pattern rules, analyzer adapters, structural checks
src/lib/review      AI review passes, verification, patch validation, dedupe
src/lib/formal      Lean 4 formal verification: targets, models, proof repair, audit, source policy
src/lib/ai          provider abstraction (Anthropic, OpenAI-compatible), prompts, usage and pricing
src/lib/docs        hierarchical documentation, conflict detection, caches
src/lib/retrieval   BM25 + graph + importance (+ optional embeddings) retrieval
src/lib/map         tree, graphs, change impact, diagrams, legend
src/lib/ask         repository Q&A
src/lib/export      Markdown, HTML, PDF, Word, JSON
src/lib/deck        the executive deck (HTML, PowerPoint, PDF)
src/lib/jobs        persisted job pipeline, worker, cancellation, recovery
src/lib/explainer   Explanation IR, router, narration, voices, timing, beats, scenes, renderers, video jobs
src/app             Next.js UI and API routes
site                static GitHub Pages site (`node site/build.mjs`; not part of the Next.js build)
fixtures/sample-shop  the demonstration repository
```

## Known limitations

* **Formal verification proves facts about a model of the code.** Lean guarantees the proofs; whether the model matches the source is judged by an AI audit, so every result lists its modelling assumptions and a proof the audit disputes is never used. Floating-point arithmetic, string processing and IO-heavy code are not modelled. A property Lean could not prove is *unproven*, which says nothing about whether it holds.
* **AI cost and coverage.** Live checks include [Anthropic](docs/validation/PUBLIC_REVIEW.md) and [an earlier OpenAI `gpt-5` run](docs/validation/VALIDATION_REPORT.pdf). Requests, cost and model responses vary. Use `FORMAL_MAX_TARGETS` or `FORMAL_VERIFICATION=off` to limit formal modelling.
* **Static checks have limits.** Numeric comparisons cover supported literal examples and a bounded set of expressions. Nested schema checks cover local scalar constraints. Dynamic inputs, external enforcement and untested branches can remain unresolved.
* Call and data-flow graphs come from static, name-based resolution. Dynamic dispatch, reflection, dependency injection and runtime-registered routes are not visible; edges carry confidence scores.
* Languages without a tree-sitter grammar here (Kotlin, Swift, Scala, C/C++, Dart, …) use text inspection, so their symbols and imports are approximate.
* The security assessment and PII review are static. Controls configured outside the repository (a gateway, the database platform, cloud settings) show as not found, personal data is recognised from field names rather than stored values, dependency CVEs are not looked up (Brody works offline), and regulatory indicators are not legal advice.
* Route and model detection covers the frameworks and ORMs listed in `src/lib/discover/catalog.ts`; others appear as ordinary symbols.
* Storage is SQLite with in-process retrieval, chosen for a one-command install; it suits repositories up to tens of thousands of files.
* The interface is verified in Chrome only.

## License

[MIT](LICENSE). Copyright 2026 Rohn Springfield.
