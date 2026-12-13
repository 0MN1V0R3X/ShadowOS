# ![UndoAI](brand/UndoAI-logo.png)

**Version 2.1** · [UndoAI app icon](brand/UndoAI-symbol.svg)
### Local-First Time Machine, ShadowOS Behavioral Sandbox & IntentGuard Approval Gate for Coding Agents

[![Node.js](https://img.shields.io/badge/Node.js-v24+-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Playwright](https://img.shields.io/badge/Playwright-1.66-2EAD33?style=for-the-badge&logo=playwright&logoColor=white)](https://playwright.dev/)
[![QuickJS WASM](https://img.shields.io/badge/QuickJS-WASM_Sandbox-654FF0?style=for-the-badge&logo=webassembly&logoColor=white)](https://bellard.org/quickjs/)
[![SQLite](https://img.shields.io/badge/SQLite-Native_Node-003B57?style=for-the-badge&logo=sqlite&logoColor=white)](https://nodejs.org/api/sqlite.html)
[![Ollama](https://img.shields.io/badge/Ollama-Local_AI-000000?style=for-the-badge&logo=ollama&logoColor=white)](https://ollama.com/)
[![Release](https://img.shields.io/badge/Release-v2.1.0-087C69?style=for-the-badge)](https://github.com/0MN1V0R3X/UndoAI)

---

## 🌟 Overview

**UndoAI** (*Test the edit. Then decide.*) is a local-first recovery timeline, pre-write proposal gate, and behavioral regression sandbox engineered for AI coding agents and developers.

When an agent modifies code—such as turning a checkout button teal (`#087c69`) while silently collapsing a ⦻850 subtotal and ⦻750 coupon receipt to ⦻0—**ShadowOS** executes the baseline and proposed code side-by-side inside isolated environments while **IntentGuard** blocks server-side approval until every declared assertion passes. Every direct edit on disk is simultaneously captured in an external SQLite timeline for instant, conflict-checked recovery.

![Application comparison showing IntentGuard blocking the ⦻750 to ⦻0 checkout regression](app-regression.png)

> **Live Cloud & Submission Links**: **Live Demo**: `[LIVE_DEMO_URL]` · **Walkthrough Video**: `[WALKTHROUGH_VIDEO_URL]`
>
> **Local Downloads & Artifacts**: [Download Native Windows Demo (`UndoAI-Native.zip`)](UndoAI-Native.zip) · [Watch V1 Recovery Walkthrough (`UndoAI-Walkthrough.mp4`)](UndoAI-Walkthrough.mp4) · [Browser Simulation (`UndoAI-Demo.html`)](UndoAI-Demo.html) · [Product Showcase (`index.html`)](index.html)

---

## 🚀 Key Highlights & Capabilities

- 🧪 **ShadowOS Application Comparisons (`application.cjs`)**: Executes real customer journeys (up to 40 `click`, `fill`, and `wait` steps) across baseline and proposed snapshots in fresh, offline headless Chromium or Edge contexts over an in-memory virtual origin (`https://shop.undoai.invalid`), capturing checkpoint and final screenshots alongside optional synchronous `handle(request)` API mocks in QuickJS.
- 🧩 **ShadowOS Function Sandboxing (`shadow.cjs`)**: Evaluates standalone JavaScript functions from baseline and replacement proposals inside separate `quickjs-emscripten` WebAssembly contexts on a bounded worker thread (`12 MiB` memory limit, `256 KiB` stack, `80 ms` per-eval interrupt, `7 s` worker timeout) with zero Node, browser, disk, or network APIs.
- 🛡️ **IntentGuard Contract Enforcement (`.undoai-intent.json`)**: Validates developer-controlled acceptance contracts (1–20 assertions) separating `preserve: true` invariants from `preserve: false` intended changes. Automatically invalidates stale comparison reports on disk edits and blocks `POST /approve/:id` at the server until all checks pass cleanly.
- ⏪ **2-Second Snapshot Timeline & Atomic Recovery (`undoai.cjs`)**: Polls tracked UTF-8 source files every 2 seconds into an external SQLite database (`node:sqlite`), renders a logarithmic-scale timeline rail (`dashboard.html`) for the latest 150 events, runs disk conflict verification prior to every write, and records each restore as its own reversible event.
- 📋 **Pre-Write Proposal Review Queue (`propose.cjs`)**: Lets coding agents stage complete replacement files into a persistent SQLite queue without touching project files until reviewed. Displays side-by-side and unified diffs, heuristic risk flags (file deletion, empty output, >50% size reduction, sensitive filenames, new `return 0`), and up to 10 filename-stem cross-references.
- 🤖 **Local AI Diff Review & Acceptance Check Generation (`ai.cjs`, `intent-generate.cjs`)**: Optionally queries local **Ollama** (`127.0.0.1:11434`, default `granite4.2:8b` via `UNDOAI_MODEL`) for structured JSON diff reviews and natural-language acceptance checks, plus supports deterministic offline check syntax (`After step N, keep|expect #id ...`).
- ⚖️ **All-in-One Desktop Hub, Checkout Judge Lab & Simulation (`hub.cjs`, `launcher.cjs`, `judge.cjs`)**: Unified `undoai` CLI (`bin/undoai.cjs`) and standalone Chrome/Edge `--app` window (`UndoAI.cmd`) combining **Watch Project**, **App Demo**, **Function Demo**, **AI Review**, **Checkout Judge Lab** (`judge.cjs`), **Check Generator**, and **Offline Simulation** (`UndoAI-Demo.html`) behind one authenticated loopback server.

---

## 📸 Visual Walkthrough & Demos

| Mode | Regression Blocked | Correction Passed |
| :--- | :---: | :---: |
| **Application Mode** (Playwright Virtual Origin · 9 Checks) | ![Application regression blocked 6/9](app-regression.png) | ![Application correction passed 9/9](app-corrected.png) |
| **Function Mode** (QuickJS WASM Sandbox · 5 Checks) | ![ShadowOS function check failed 3/5](shadow-fail.png) | ![ShadowOS function check passed 5/5](shadow-pass.png) |
| **Session Timeline & Local AI** (SQLite + Ollama `granite4.2:8b`) | ![Session timeline capturing return 0](timeline.png) | ![Local Ollama AI review recommending restore](analysis.png) |

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    User["Developer / Coding Agent"]

    subgraph Surfaces["Unified CLI & Standalone App Window"]
        CLI["Unified CLI (bin/undoai.cjs) & UndoAI.cmd"]
        Launcher["App Window & Folder Picker (launcher.cjs)"]
        HubUI["All-in-One Hub Shell (hub.html)"]
        Dash["Workspace Timeline & ShadowOS (dashboard.html)"]
        Judge["Checkout Judge Lab (judge.html / judge.cjs)"]
        Sim["Standalone Browser Simulation (UndoAI-Demo.html)"]
    end

    subgraph Core["UndoAI Hub & Core Companion (Node.js 24+)"]
        Hub["Hub Orchestrator (hub.cjs)"]
        Watcher["2s File Watcher & HTTP API (undoai.cjs)"]
        Guard["ShadowOS & IntentGuard Engine (shadow.cjs)"]
        AppRunner["Virtual-Origin Browser Runner (application.cjs)"]
        Gen["Acceptance Check Generator (intent-generate.cjs)"]
        AI["Local Review Client (ai.cjs)"]
    end

    subgraph RuntimeAndStore["Sandboxes, Persistence & AI"]
        SQLite[("External SQLite History (history.sqlite)")]
        QuickJS["QuickJS WASM Worker (12 MiB / 80 ms)"]
        Chrome["Offline Headless Chromium / Edge"]
        Ollama["Local Ollama (127.0.0.1:11434)"]
        Featherless["Featherless API (Optional, Judge Lab)"]
    end

    User -->|CLI / Double-click| CLI
    CLI --> Hub
    Hub --> Launcher
    Launcher --> HubUI
    HubUI --> Dash
    HubUI --> Judge
    HubUI --> Sim
    Hub <-->|Bearer Token + Loopback HTTP| Watcher
    Watcher --> SQLite
    Watcher --> Guard
    Watcher --> AI
    Guard -->|Function Mode| QuickJS
    Guard -->|Application Mode| AppRunner
    AppRunner --> Chrome
    AppRunner -->|Synchronous /api/*| QuickJS
    AI -->|Diff Excerpts| Ollama
    Gen -->|HTML + Steps| Ollama
    Judge -.->|Optional Hosted Mode| Featherless
    Watcher -->|Disk Content Verify + Atomic Rename| User
```

---

## 🛠️ Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Runtime & Core APIs** | [Node.js 24+](https://nodejs.org/) (CommonJS `.cjs`, `node:sqlite`, `node:worker_threads`, `node:http`, `node:crypto`) |
| **Browser Sandbox** | [Playwright Core 1.66](https://playwright.dev/) (Offline Chromium / MS Edge virtual-origin runner & screenshot capture) |
| **JS Execution VM** | [QuickJS Emscripten 0.31](https://github.com/justjake/quickjs-emscripten) (Bounded WebAssembly sandbox for functions & `/api/*` mocks) |
| **Persistence Engine** | Native [`node:sqlite`](https://nodejs.org/api/sqlite.html) (`DatabaseSync` stored outside watched project directories) |
| **Frontend Dashboards** | Vanilla HTML5, CSS3, ES2024 JavaScript (`dashboard.html`, `judge.html`, `UndoAI-Demo.html`, `index.html`) |
| **Local & Optional AI** | [Ollama](https://ollama.com/) (`127.0.0.1:11434`, default `granite4.2:8b`), Optional [Featherless](https://featherless.ai/) (`judge.cjs`) |
| **Testing & Launchers** | Node `assert/strict` suites, Playwright UI checks, Windows `.cmd` one-click launchers |

---

## 📁 Project Directory Structure

```text
UndoAI/
├── store/                     # Sample Fieldnotes store & reference application manifest
│   ├── .undoai-intent.json    # Application-mode IntentGuard contract (8 steps, 9 checks)
│   ├── index.html             # Storefront page
│   ├── pricing.js             # Synchronous handle(request) pricing & button color logic
│   ├── receipt.html           # Order confirmation view
│   ├── receipt.js             # Order confirmation renderer
│   ├── shop.css               # Storefront stylesheet
│   └── shop.js                # Cart, coupon & checkout navigation handlers
├── bin/
│   └── undoai.cjs             # Unified CLI (hub, watch, demo, propose, generate, doctor, test)
├── hub.cjs                    # All-in-One loopback server orchestrating watch, demos, Judge Lab & checks
├── hub.html                   # All-in-One Hub desktop shell UI
├── launcher.cjs               # Standalone Chrome/Edge --app window & native OS folder picker
├── undoai.cjs                 # Core 2s file watcher, SQLite store & authenticated HTTP server
├── shadow.cjs                 # ShadowOS QuickJS WASM worker & IntentGuard policy enforcer
├── application.cjs            # Offline Chromium virtual-origin runner & screenshot capture
├── ai.cjs                     # Diff excerpt clipper & local Ollama structured review client
├── intent-generate.cjs        # Natural-language & explicit syntax acceptance check generator
├── propose.cjs                # CLI utility to stage agent replacements into review JSON
├── judge.cjs                  # Multi-session Checkout Judge Lab server (127.0.0.1:4277)
├── judge.html                 # Checkout Judge Lab web interface
├── judge.js                   # Checkout Judge Lab client controller
├── judge.css                  # Checkout Judge Lab styling
├── dashboard.html             # Session timeline, split/unified diff viewer & ShadowOS UI
├── index.html                 # Product landing page & walkthrough portal
├── UndoAI-Demo.html           # Standalone zero-backend browser recovery simulation
├── app-demo.cjs               # Scripted application-mode regression/correction demo
├── shadow-demo.cjs            # Scripted function-mode QuickJS regression/correction demo
├── demo.cjs                   # Scripted scratch workspace demo & --test AI smoke runner
├── test.cjs                   # Watcher, proposal, restore, conflict & offline recovery suite
├── shadow-test.cjs            # Function-mode ShadowOS, IntentGuard & runtime bound suite
├── app-test.cjs               # Application-mode comparison, dependency invalidation & asset suite
├── app-ui-test.cjs            # End-to-end Playwright dashboard interaction suite
├── intent-generate-test.cjs   # Acceptance check generator & conflict guard test
├── hub-test.cjs               # Unified CLI, Hub API, temp cleanup & Playwright Hub UI suite
├── intent-example.json        # Starter function-mode .undoai-intent.json contract
├── UndoAI.cmd                 # Windows one-click launcher for the All-in-One Hub window
├── App-Demo.cmd               # Windows launcher for application comparison demo
├── ShadowOS.cmd               # Windows launcher for function-mode ShadowOS demo
├── AI-Demo.cmd                # Windows launcher for local Ollama review demo
├── Judge-Demo.cmd             # Windows launcher for Checkout Judge Lab (loads .env)
├── Start-UndoAI.cmd           # Windows launcher for watching a chosen project folder
├── UndoAI-Native.zip          # Packaged Windows native demo archive (includes dependencies)
├── UndoAI-Walkthrough.mp4     # Recorded V1 checkout recovery walkthrough video
├── *.png                      # UI & comparison captures (app-*, shadow-*, timeline, analysis, fixed)
└── package.json               # Node >=24 engine constraint, dependencies & npm scripts
```

---

## ⚙️ Quick Start & Installation

### Prerequisites
- **Node.js**: `v24.0.0` or higher (required for built-in `node:sqlite`)
- **Browser** *(for Application mode)*: **Google Chrome** installed, or **Microsoft Edge** with `UNDOAI_BROWSER=msedge`
- **Ollama** *(Optional, for AI review & free-form check generation)*: Local Ollama running on `127.0.0.1:11434` with `granite4.2:8b` (or set `UNDOAI_MODEL`)

### 1. Clone the Repository
```bash
git clone https://github.com/0MN1V0R3X/UndoAI.git
cd UndoAI
```

### 2. Install Dependencies
```bash
npm ci --ignore-scripts
```

### 3. Launch the All-in-One Hub & Standalone App Window
Double-click [`UndoAI.cmd`](UndoAI.cmd) on Windows or launch via npm/CLI:
```bash
npm run hub
# Or link globally once so `undoai` works from any folder:
npm link
undoai
```
This opens the **UndoAI 2.1 Hub** inside a dedicated Chrome/Edge `--app` window (pass `--browser` for a normal tab or `--no-open` for headless URL output). From the Hub you can pick any project folder, switch between **App Demo**, **Function Demo**, **AI Review**, **Checkout Judge Lab**, **Check Generator**, and **Offline Sim**, and inspect environment readiness (`undoai doctor`).

### 4. Unified CLI & Direct Demo Launchers
- **Application Comparison Demo (ShadowOS + Chrome)**:
  ```bash
  npx undoai demo app   # or: npm run app
  ```
  *(Or extract [`UndoAI-Native.zip`](UndoAI-Native.zip) and double-click `App-Demo.cmd` on Windows.)*
  1. Click **Run comparison** on **01 · Regression** — 3 of 9 assertions fail (`⦻750` collapses to `⦻0`) and approval is blocked.
  2. Switch to **Final screen · Step 8** or click any screenshot to inspect and zoom.
  3. Select **02 · Corrected** and run again — all 9 checks pass, unlocking **Approve & apply** and timeline recovery.

- **Function Sandbox Demo (ShadowOS + QuickJS WASM)**:
  ```bash
  npx undoai demo shadow   # or: npm run demo
  ```
  *(Or double-click `ShadowOS.cmd`.)* Compares **01 · Regression** (3/5 checks, approval blocked) vs **02 · Corrected** (5/5 checks pass).

- **Local AI Review Demo (`AI-Demo.cmd` / `demo.cjs`)**:
  With Ollama serving `granite4.2:8b`, run `npx undoai demo ai` (or `AI-Demo.cmd` / `node demo.cjs`) to inspect a scratch project regression, preview the clipped diff, and run **✦ AI review**.

- **Checkout Judge Lab (`Judge-Demo.cmd` / `judge.cjs`)**:
  Run `npx undoai demo judge`, double-click `Judge-Demo.cmd`, or run `node --env-file-if-exists=.env judge.cjs` (binds locally on loopback port `4277`). Supports resetting isolated temporary workspaces, testing regressions/corrections, injecting bugs + CSS edits, and generating new acceptance checks.

- **Browser-Only Simulation (`UndoAI-Demo.html`)**:
  Open [`UndoAI-Demo.html`](UndoAI-Demo.html) directly in any browser (or via the **Offline Sim** tab) for a zero-backend simulation (no disk writes, no model calls).

### 5. Track Your Own Project & Stage Agent Proposals
Start watching a trusted project folder inside the Hub (or use `Start-UndoAI.cmd` / `npm start`):
```bash
undoai watch "C:\path\to\project" "Checkout refactor"
# Or direct standalone watcher:
npm start -- "C:\path\to\project" "Checkout refactor"
```
To review an AI agent's edit **before** it touches disk, have the agent write its complete replacement to a scratch file and package a proposal from your watched project root:
```bash
undoai propose Agent src/cart.ts C:\scratch\replacement.ts C:\scratch\review.json
```
Click **＋ Import proposal** on the dashboard, inspect the diff, ShadowOS report, or local AI review, and click **Approve & apply** or **Reject**.

### 6. Run Verification Suites
```bash
# Run all suites via unified CLI
undoai test all

# Or individually:
npm test                       # Core recovery, proposals & QuickJS ShadowOS tests
npm run test:app               # Application comparisons, assets & Playwright UI tests
npm run test:hub               # Unified CLI, Hub API, cleanup & embedded UI tests
npm run test:web               # Web workbench sandbox, blast-radius, AI retry & security tests
npm run eval                   # 8-case coding-agent regression evaluation suite
npm run lint                   # TypeScript typecheck (tsc --noEmit)
npm run build                  # Build Web Workbench bundle into dist/
node intent-generate-test.cjs  # Acceptance check generator & conflict protection test
node demo.cjs --test           # Live local Ollama AI review & restore smoke test
```

### 7. Web Workbench & Cloud Sandbox (`server.ts`, Blast Radius & Docker)
The integrated Express + Vite/React web workbench (`workbench.html`, `server.ts`, `src/`, `evals/`) binds to `0.0.0.0` on `PORT` (`3000` default) and exposes:
- **Ephemeral Public Sandbox (`SANDBOX_MODE=true`)**: Real disposable `node:sqlite` workspace seeded with the checkout scenario (`src/cart.ts` regression + `#14B8A6` teal CTA styling in `src/theme.css`), conflict-checked atomic restores, one-click reset, and static public GitHub repository import (`src/server/githubImport.ts`).
- **Blast-Radius Intelligence (`src/server/blastRadius.ts`)**: Reads `graphify-out/graph.json` when available or scans JS/TS/CSS imports statically to trace direct and transitive dependents.
- **Dual AI Reviewer & ArgosX Security Hardening (`src/server/aiReviewer.ts`, `src/server/security.ts`)**: Local Ollama → optional Featherless/Gemini fallback with strict JSON validation, retry on malformed JSON, graceful deterministic rule-based fallback (`HTTP 200`, never 500 when keys are unset), strict CSP/CORS/rate limiting (`64KB` body cap), and `GET /health`.
```bash
cp .env.example .env   # optional AI provider keys and ALLOWED_ORIGIN
npm run web            # local dev workbench on port 3000
npm run build && NODE_ENV=production SANDBOX_MODE=true npm run web:start
```
Docker deployment (`Dockerfile` + `.dockerignore` on `node:24-alpine`, runtime **Docker** on Render/Railway with `NODE_ENV=production` and `SANDBOX_MODE=true`):
```bash
docker build -t undoai-workbench .
docker run -p 3000:3000 -e NODE_ENV=production -e SANDBOX_MODE=true undoai-workbench
```

---

## 🧪 ShadowOS & IntentGuard Modes

Place `.undoai-intent.json` in your project root before launching UndoAI to enforce automated behavioral checks on proposals targeting a declared file:

### 1. Application Mode (`mode: "application"`)
Reference manifest: [`store/.undoai-intent.json`](store/.undoai-intent.json)
- **Explicit Asset Snapshot**: Declares up to `120` local `.html`, `.js`, `.mjs`, `.css`, `.json`, or `.svg` assets (`<= 256 KiB` each, relative forward-slash paths). No build scripts or package installs are executed.
- **Virtual Origin & Network Isolation**: Routes requests exclusively from an in-memory snapshot under `https://shop.undoai.invalid`, aborts unlisted/external resources, disables service workers, blocks WebSockets, and isolates cookies/storage per context (`35 s` total budget; keeps up to 4 recent screenshot sets in memory).
- **Optional Synchronous API Handler**: `api` points to a JS file (e.g., [`store/pricing.js`](store/pricing.js)) exporting `handle(request)` (`method`, `path`, `query`, `body`) executed inside a fresh bounded QuickJS context per `/api/*` request.
- **Steps & Assertions**: Supports up to `40` `click`, `fill`, or `wait` actions and `1–20` assertions checking `text`, `value`, `color`, `background`, or `visible` at checkpoint `at` (`0` = initial load) with `preserve: true` (must match baseline & expectation) or `preserve: false` (intentional change).

### 2. Function Mode (`mode: "function"` or omitted)
Reference manifest: [`intent-example.json`](intent-example.json)
- Evaluates standalone JavaScript function declarations (optionally `export function ...`) in separate QuickJS WASM contexts inside a worker thread (`12 MiB` memory, `256 KiB` stack, `80 ms` per evaluation).
- Tests `1–20` deterministic calls with JSON `args` and scalar expected values (`string`, `number`, `boolean`, or `null`).

> **Contract Invariants**: When `.undoai-intent.json` is enabled, proposals for unrelated files are blocked, direct editor writes invalidate cached reports, and deleting or altering the contract blocks approval until restarted and re-verified.

---

## 🤖 Local AI Review & Acceptance Check Generation

### Generating Acceptance Checks (`intent-generate.cjs`)
Generate draft application checks from natural language (via local Ollama) or deterministic offline syntax, inspect the JSON output, and merge approved checks into `.undoai-intent.json`:

```bash
# Natural-language generation via local Ollama (UNDOAI_MODEL, default granite4.2:8b)
node intent-generate.cjs ./store "On the receipt, the paid amount should still read ⦻750 after checkout."

# Deterministic offline generation (no LLM required)
node intent-generate.cjs ./store "After step 8, keep #paid text at ⦻750"
```

Explicit offline pattern: `After step N, keep|expect #id text|value|color|background|visible at|to be VALUE` (`keep` sets `preserve: true`; `expect` sets `preserve: false`). Existing checks are preserved and conflicting expectations fail fast.

### Advisory AI Diff Review & Optional Judge Lab Provider
- **Local Privacy (`ai.cjs`)**: Contacts only `http://127.0.0.1:11434/api/*` and enforces that `UNDOAI_MODEL` is a local model (rejecting cloud/remote tags). Sends only the relative file path and clipped before/after excerpts (`180 s` timeout), keeps results in tab memory only, and treats recommendations strictly as advisory.
- **Optional Hosted Inference (`judge.cjs`)**: Setting `FEATHERLESS_API_KEY` and `FEATHERLESS_MODEL` in a local `.env` file enables the **Featherless · hosted** dropdown option inside the Checkout Judge Lab (`hosted` generation supports text checks only; idle demo sessions expire after 15 minutes).

---

## 🔒 Security Boundaries & Operational Scope

- **Authenticated Loopback Server**: Binds strictly to `127.0.0.1` on an ephemeral port (`0`), protects endpoints with a random 256-bit Bearer token in the URL `#fragment`, validates `Host` and `Origin` headers, enforces `Cache-Control: no-store`, and applies a strict Content Security Policy (`default-src 'none'`). Keep printed URLs private.
- **Trusted Projects Only**: Browser contexts and QuickJS limits protect against accidental regressions on **trusted, backed-up projects**—they are not VM-level isolation against hostile code. Always inspect diffs and `.undoai-intent.json` changes manually.
- **Watcher Coverage & Skips**: Tracks UTF-8 source files (`<= 256 KiB` each, up to `4,000` files / `32 MiB` total). Automatically skips hidden paths, `node_modules`, `dist`, `build`, `target`, `vendor`, `coverage`, `out`, `__pycache__`, `venv`, symlinks, binaries, `.min.` files, `lock.json`, and common secret/credential filenames (`.gitignore` rules are not applied).
- **Conflict Checks & History Hygiene**: Verifies current disk contents before every restore or approval and writes via temporary file + atomic rename; stop competing writers prior to applying. SQLite databases (stored outside the project under `%LOCALAPPDATA%\.undoai`) and review JSON files contain plaintext source code—delete the printed history folder after stopping UndoAI to permanently discard snapshots.

---

## 📜 License & Acknowledgments

- **Repository**: [0MN1V0R3X/UndoAI](https://github.com/0MN1V0R3X/UndoAI) (`private: true`)
- **Built With**: Node.js `node:sqlite` & `node:worker_threads`, [Playwright](https://playwright.dev/), [QuickJS Emscripten](https://github.com/justjake/quickjs-emscripten), and [Ollama](https://ollama.com/)

---

<p align="center">
  <b>Test the edit. Then decide. — Time-machine recovery & behavioral gates for coding agents.</b>
</p>

## Compare committed branches on your own project

From the target repository, run the installed UndoAI CLI (or invoke the companion’s bin/undoai.cjs by absolute path).

    undoai check --base main --candidate HEAD --test tests/checkout.spec.ts

Use a trusted npm application with a committed package-lock.json, a project-local @playwright/test runner, installed browsers and one root Playwright configuration with a local webServer. The fixture must reset its own disposable data. Each side receives a separate UNDOAI_TEST_STATE_DIR for applications that accept a state directory. Both installs and test suites run with your local account and environment.

UndoAI installs each revision into a detached temporary worktree, runs the selected file serially, and compares the observed tests. Use identical test inputs across revisions. The checker guards the selected file, its test directory and conventionally named test, fixture and configuration paths. Keep imported test helpers under those directories. Dependency setup and test execution each have a five-minute limit per revision.

Exit 0 means the selected journey passed on both commits. Exit 1 means a candidate assertion failed after the baseline passed. Exit 2 means the comparison was inconclusive. The CLI prints the evidence directory containing summary.json, runner logs, Playwright JSON reports and retained failure traces. View a trace with your project’s Playwright show-trace command. Remove the evidence directory when finished.

To draft a new test, supply a nearby existing test as an example. Review the printed code, save it alongside the example, and run it against your baseline before adopting it.

    undoai generate . --playwright tests/checkout.spec.ts "Check that applying SAVE100 leaves the receipt at ₹750."

To run the standalone multi-commit browser pilot, use undoai test branch. It requires npm package availability and installed Chrome.

## Gemini fallback for reviews and test generation

In the companion folder’s ignored .env file, set UNDOAI_GEMINI_FALLBACK=1 and GEMINI_API_KEY to your Google AI Studio key. Restart UndoAI. The doctor command reports configuration status. UNDOAI_GEMINI_MODEL optionally overrides the default gemini-3.5-flash-lite.

UndoAI tries local Ollama first. If local inference is unavailable, Google receives the selected diff and review prompt, the instruction with declared HTML and steps, or the instruction and example Playwright file, depending on the action. Offline rule parsing and ShadowOS test execution stay local. Set UNDOAI_GEMINI_FALLBACK=0 to disable hosted fallback.

### Check my changes on the desktop

Open UndoAI.cmd, choose your app, select a check file, and click **Check my changes**. UndoAI compares committed versions. Use **Change comparison** to choose two branches or commit IDs. The result shows which journeys ran and offers local evidence for investigation. **More tools** opens project history, recovery and the example workspaces.
