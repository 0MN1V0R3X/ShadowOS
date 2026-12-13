# ![UndoAI](brand/UndoAI-logo.png)

**Version 2.1** · [UndoAI App Icon](brand/UndoAI-symbol.svg) · [Devfolio Submission](https://devfolio.co/projects/undoai-1774)
### Safe Recovery, Blast-Radius Intelligence & Behavioral Verification for AI Coding Agents

[![Node.js](https://img.shields.io/badge/Node.js-v24.0.0+-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![SQLite](https://img.shields.io/badge/SQLite-Native_Node-003B57?style=for-the-badge&logo=sqlite&logoColor=white)](https://nodejs.org/api/sqlite.html)
[![TypeScript](https://img.shields.io/badge/TypeScript-5%2F7_Vite-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Playwright](https://img.shields.io/badge/Playwright-1.66-2EAD33?style=for-the-badge&logo=playwright&logoColor=white)](https://playwright.dev/)
[![QuickJS WASM](https://img.shields.io/badge/QuickJS-WASM_Sandbox-654FF0?style=for-the-badge&logo=webassembly&logoColor=white)](https://bellard.org/quickjs/)
[![Docker](https://img.shields.io/badge/Docker-node:24--alpine-2496ED?style=for-the-badge&logo=docker&logoColor=white)](Dockerfile)

> **Live Cloud & Submission Links**: **Live Demo**: `[LIVE_DEMO_URL]` · **Walkthrough Video**: `[WALKTHROUGH_VIDEO_URL]` · **HackOdisha 6.0 Page**: [devfolio.co/projects/undoai-1774](https://devfolio.co/projects/undoai-1774)
>
> **Local Artifacts**: [Download Native Windows Demo (`UndoAI-Native.zip`)](UndoAI-Native.zip) · [Watch V1 Recovery Walkthrough (`UndoAI-Walkthrough.mp4`)](UndoAI-Walkthrough.mp4) · [Browser Simulation (`UndoAI-Demo.html`)](UndoAI-Demo.html) · [Product Showcase (`index.html`)](index.html)

---

## 🌟 Why UndoAI Exists

AI coding agents rarely break software cleanly. Instead, they mix **valid changes** (like updating `.checkout-pay-btn` styling to `#14B8A6`) with **silent regressions** in the same turn:
- Collapsing a `⦻850` cart subtotal and `⦻750` `SAVE100` coupon total to `⦻0` (`src/cart.ts`)
- Flipping access middleware fail-open when a session is missing (`src/auth.ts`)
- Dropping invoice tax or webhook signature verification (`src/billing.ts`, `src/payments/webhook.ts`)
- Logging sensitive API keys or removing retry loop caps (`src/payments.ts`, `src/queue.ts`)

**UndoAI 2.1** (*Test the edit. Then decide.*) solves this across both a **cloud-ready Web Workbench (`server.ts`, `workbench.html`)** and a **local CLI + Chrome/Edge Desktop Hub (`bin/undoai.cjs`, `undoai.cjs`)** so builders catch regressions, understand *why* the agent drifted, and roll back **only** the broken file without losing good edits.

---

## 🧭 Achieved Problem-Solving Agenda (Step-by-Step Pipeline)

Every change captured in UndoAI flows through a **6-stage diagnostic & recovery pipeline** inside the **Sandbox & Recovery** workbench (`server.ts`, `src/main.ts`, `src/server/`):

### 01 · Side-by-Side Diff (`VS Code / Git View`) + Workspace Telemetry
- Compares **Original (Before)** vs **Modified (After)** line-by-line in a real `node:sqlite` ephemeral workspace (`SANDBOX_MODE=true`), or lets you **import any public GitHub repository** (`https://github.com/owner/repo`, up to 20 JS/TS/CSS files `<= 32KB` read strictly as static text) or **paste custom Before/After diffs** (`src/server/githubImport.ts`, `src/server/sandbox.ts`).
- Built-in **5 Real-World Prompt Drift Scenarios** let you replay non-deliberate agent mistakes (`checkout-promo-refactor`, `auth-middleware-cleanup`, `invoice-tax-simplification`, `payment-debug-logging`, `retry-loop-optimization`).

### 02 · Dual AI & Schema-Validated Code Review
- Inspects diffs with local **Ollama** (`granite4.2:8b` via `127.0.0.1:11434`), optional hosted **Featherless** inference (`FEATHERLESS_API_KEY`), or server-side **Gemini** structured outputs (`gemini-3.5-flash-lite` / `gemini-4-hydrogen`), enforcing a strict JSON schema (`change`, `impact`, `recommendation`, `reason`, `test`) with **single-retry repair** on malformed replies (`src/server/aiReviewer.ts`).
- When neither Ollama nor hosted API keys are configured (e.g., public zero-key cloud demos), `/api/review` degrades cleanly to **deterministic rule-based findings (`HTTP 200` + advisory, never `500`)** paired with a copy-ready expected answer (`Pass · total === 50`).

### 03 · Live Execution Simulation of Context
- Replays concrete inputs against the Before baseline vs After candidate (`src/diffAndContext.ts`)—demonstrating downstream failure telemetry (`{ subtotal: 850, discount: 100, total: 750 }` vs `total: 0` **FAIL**) and live CSS swatch comparisons (`#434459` → `#14B8A6`) before code reaches production.

### 04 · Commit Severity, Damage Assessment & Downstream Blast Radius
- Computes a numeric risk severity score (e.g., `CRITICAL · 96/100`), explains concrete damage posed, and renders a **3-tier Downstream Blast Radius flow** (`Edited file` → `Direct dependents` → `Transitive dependents`).
- Powered by **`src/server/blastRadius.ts`**: consumes **`graphify-out/graph.json`** knowledge graphs automatically when present in local workspaces or public GitHub imports, and falls back transparently to static JS/TS/CSS import tracing (`source: static-fallback`).

### 05 · Safe Fix, Conflict-Checked Selective Restore & Behavioral Gates
- **Selective Atomic Restore**: Restores *only* the broken file (`src/cart.ts` → `subtotal - discount`) via temp file + atomic rename inside `node:sqlite`, preserving intended edits like `#14B8A6` button CSS in `src/theme.css` intact. Blocks unsafe overwrites on disk divergence with **`HTTP 409 Conflict`**.
- **Check Changes & ShadowOS Gate (`src/sim.ts`, `src/safeJsEval.ts`)**: Runs Playwright regression replays (`Fieldnotes Store`, `Mandir Studio` `Content-Signal` pilot, Recharts pass-rate & coverage chart) plus a 9-point `store/pricing.js` **IntentGuard** comparison using our **CSP-safe JavaScript AST evaluator** (`src/safeJsEval.ts` — zero `eval` / zero `new Function` / zero `'unsafe-eval'`).

### 06 · Prompt Root Cause & Better Prompt Guardrail
- Explains *why* the coding agent drifted non-deliberately (e.g., *Underspecified Business Invariant*, *Fail-Open Drift*, *Literal Over-Simplification*) alongside a copy-ready **Better Prompt** pinning the exact invariant so future agent turns stay safe.

---

## 🧩 Workbench Views & Local Companion Architecture

### Web Workbench Tabs (`workbench.html`)
1. **Sandbox & Recovery**: Interactive `node:sqlite` time machine, public GitHub import, custom diff tester, aligned diff viewer, Dual AI/rule review, live simulation, Graphify/static blast radius, selective restore, and conflict testing.
2. **Check Changes**: Guided `"Check my changes"` flow (`Fieldnotes Store`, `Mandir Studio` `Content-Signal` pilot, first-commit & missing-Playwright edge cases), Recharts telemetry, inline custom Playwright spec runner, and server-side Gemini check drafting (`/api/gemini/draft-check`).
3. **ShadowOS Gate**: Live side-by-side storefront preview (`⦻750` vs `⦻0` blocked while teal CTA passes) executing under strict `script-src 'self'` CSP via `src/safeJsEval.ts`, plus natural-language acceptance check synthesis (`/api/gemini/synthesize-check`).
4. **Evals & CLI**: Live **8-case Regression Eval Scorecard** (`evals/latest-report.json`: `8/8` passed, `100%` precision, `100%` recall, `100%` JSON validity) + Hosted vs Local CLI command guide.
5. **How to Use**: Interactive 5-step walkthrough launcher.

### Native CLI & Desktop Companion (`bin/undoai.cjs`, `*.cjs`)
- **All-in-One Desktop Hub (`hub.cjs`, `launcher.cjs`, `hub.html`)**: Unified `undoai` CLI & authenticated Chrome/Edge `--app` window orchestrating **Watch Project**, **App Demo**, **Function Demo**, **AI Review**, **Checkout Judge Lab** (`judge.cjs`), **Check Generator**, and **Offline Simulation** (`UndoAI-Demo.html`).
- **Real `git worktree` Branch Comparison (`branch-check.cjs`, `project-check.cjs`)**: Isolates baseline and candidate commits in temporary worktrees, validates shared test inputs via `@playwright/test --only-changed`, separates real assertion regressions (`Exit 1`) from inconclusive fixture changes (`Exit 2`), and retains failure traces.
- **Bounded QuickJS WASM Sandboxes (`shadow.cjs`, `application.cjs`)**: Evaluates standalone functions (`12 MiB` RAM, `80 ms` timeout) and offline Chromium virtual-origin storefronts (`https://shop.undoai.invalid`) behind IntentGuard (`.undoai-intent.json`) before approving staged proposals (`propose.cjs`).
- **2-Second Snapshot Watcher (`undoai.cjs`)**: Mirrors tracked UTF-8 project files every 2 seconds into an external SQLite database outside the project directory with conflict-checked atomic restores.

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    User["Developer / Coding Agent"]

    subgraph CloudWorkbench["Web Workbench & Production Server (server.ts + Vite/React)"]
        UI["Workbench UI (workbench.html / src/main.ts)"]
        SafeEval["CSP-Safe JS AST Evaluator (src/safeJsEval.ts)"]
        Sec["Security Middleware (src/server/security.ts)\nCSP · CORS · Rate Limit · Path Guards"]
        Sandbox["Ephemeral Workspace (src/server/sandbox.ts)\nnode:sqlite Prepared Queries · Atomic Restore"]
        Blast["Blast Radius Engine (src/server/blastRadius.ts)\ngraphify-out/graph.json → Static Fallback"]
        GH["Static GitHub Importer (src/server/githubImport.ts)"]
        DualAI["Dual AI Reviewer (src/server/aiReviewer.ts)\nOllama → Featherless / Gemini → Rules"]
        Eval["8-Case Regression Eval (evals/run-eval.mjs)"]
    end

    subgraph LocalCompanion["Local CLI & Desktop Companion (bin/undoai.cjs)"]
        Hub["Desktop Hub & Watcher (hub.cjs / undoai.cjs)"]
        Branch["Detached Worktree Playwright Runner (branch-check.cjs)"]
        Shadow["QuickJS WASM & Virtual-Origin ShadowOS (shadow.cjs / application.cjs)"]
        LocalDB[("External SQLite History")]
    end

    User --> UI
    UI --> SafeEval
    UI -->|JSON <= 64KB| Sec
    Sec --> Sandbox
    Sec --> DualAI
    Sandbox --> Blast
    GH -->|Static Text Only| Sandbox
    Eval --> DualAI
    User -->|CLI / UndoAI.cmd| Hub
    Hub --> Branch
    Hub --> Shadow
    Hub --> LocalDB
```

---

## 🔒 Security Hardening & Invariants

Built for public multi-tenant sandbox demos (**ArgosX-ready**):
- **Zero `'unsafe-eval'` CSP**: Production enforces `Content-Security-Policy: default-src 'self'; script-src 'self'; ...; frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()` ([`src/server/security.ts`](src/server/security.ts)).
- **CORS, Payload & Rate Protection**: Same-origin CORS default with explicit `ALLOWED_ORIGIN` allowlist (trailing-slash normalized), `64KB` JSON body limit, IP rate limiting on AI (`20 req/hr`) and sandbox mutations (`60 req/15m`), and `Cache-Control: no-store` on `/api/*`.
- **Path Confinement & Safe GitHub Reads**: `resolveSafeWorkspacePath()` rejects null bytes, `..` traversal, and Windows drive-letter escapes; `fetchPublicGithubFiles()` reads only public HTTPS `github.com` JS/TS/CSS/Graphify blobs (`<= 32KB`, max `20` files) as inert text without executing imported code.
- **Parameterized `node:sqlite` Queries**: Every read/write SQLite query across [`src/server/sandbox.ts`](src/server/sandbox.ts) and [`undoai.cjs`](undoai.cjs) uses prepared `?` bindings (zero raw SQL string concatenation).

---

## 📁 Project Directory Structure

```text
UndoAI/
├── server.ts                    # Express + Vite/production server (0.0.0.0:${PORT}, /health, /api/*)
├── workbench.html               # 5-tab Web Workbench entry point
├── vite.config.ts               # Vite 8 + React/Tailwind bundler configuration
├── Dockerfile                   # Multi-stage node:24-alpine container image
├── .dockerignore                # Excludes .git, .env, DBs, tests, local artifacts
├── .env.example                 # Documented environment variable placeholders
├── public/
│   ├── undoai-logo.png          # Header brand banner (copied to dist/ during build)
│   ├── undoai-symbol.svg        # Vector app icon
│   └── favicon.ico              # Square app icon
├── src/
│   ├── main.ts                  # Web Workbench client controller & 6-stage inspector
│   ├── safeJsEval.ts            # CSP-safe synchronous + async JS AST interpreter
│   ├── sim.ts                   # ShadowOS Gate & custom Playwright spec simulator
│   ├── diffAndContext.ts        # Aligned diff engine, live context sim, severity/fix profiler
│   ├── scenarios.ts             # Check presets, baseline/buggy/fixed pricing snippets
│   ├── gemini.ts                # Client helpers for /api/gemini/* endpoints
│   ├── CheckMetricsChart.tsx    # Recharts pass-rate & coverage telemetry chart
│   ├── styles.css               # Dark workbench styles
│   └── server/
│       ├── sandbox.ts           # Ephemeral node:sqlite workspace, scenarios, restore & reset
│       ├── blastRadius.ts       # Graphify graph.json parser & static import tracer
│       ├── aiReviewer.ts        # Ollama / Featherless / Rule-based adapter + JSON retry
│       ├── githubImport.ts      # SSRF-guarded public GitHub static file loader
│       └── security.ts          # CSP, CORS allowlist, IP rate limiter & path confinement
├── evals/
│   ├── regressions.json         # 8 coding-agent regression & safe control benchmark cases
│   ├── run-eval.mjs             # Precision, recall, JSON validity & latency evaluator
│   └── latest-report.json       # Verified 8/8 evaluation scorecard
├── tests/
│   └── undoai.test.ts           # 13-test workbench, CSP eval, Blast Radius, AI retry & security suite
├── bin/undoai.cjs               # Unified CLI (`undoai hub|watch|demo|propose|generate|check|eval|web|doctor|test`)
├── store/                       # Sample Fieldnotes store & .undoai-intent.json manifest
├── undoai.cjs                   # 2-second SQLite snapshot watcher & atomic conflict-checked restore
├── shadow.cjs                   # Bounded QuickJS WASM worker & IntentGuard enforcer
├── application.cjs              # Offline Chromium virtual-origin runner
├── branch-check.cjs             # Detached git worktree Playwright branch comparator
├── hub.cjs / hub.html           # All-in-One authenticated desktop Hub server & UI
├── judge.cjs / judge.html       # Checkout Judge Lab multi-session sandbox
├── ai.cjs / ai-provider.cjs     # CLI Ollama review client + optional Gemini fallback
├── intent-generate.cjs          # Deterministic & natural-language acceptance check generator
├── *.test.cjs / test.cjs        # Core, ShadowOS, Hub, App & Branch test suites
├── brand/                       # Source brand assets (`UndoAI-logo.png`, `UndoAI-symbol.svg`)
└── package.json                 # Node >=24.0.0 engine pin & npm scripts
```

---

## ⚙️ Quick Start, Verification & Cloud Deployment

### Prerequisites
- **Node.js**: `v24.0.0` or higher (built-in `node:sqlite` + native TypeScript execution)
- **Browser** *(optional, for local Playwright CLI / Desktop Hub)*: Google Chrome or Microsoft Edge (`UNDOAI_BROWSER=msedge`)
- **AI Providers** *(all optional — deterministic rule-based analysis works out of the box)*: Local Ollama (`granite4.2:8b`), `FEATHERLESS_API_KEY`, or `GEMINI_API_KEY`

### 1. Run the Web Workbench Locally
```bash
git clone https://github.com/0MN1V0R3X/UndoAI.git
cd UndoAI
npm ci --ignore-scripts
cp .env.example .env

# Development mode (Vite middleware on port 3000)
npm run web

# Production mode
npm run build
NODE_ENV=production SANDBOX_MODE=true npm run web:start
```

### 2. Run the Desktop Hub & CLI Companion
```bash
npm run hub                      # launches Chrome/Edge --app window (or: npx undoai hub)
npx undoai doctor                # verify Node, browser, Playwright, QuickJS & Ollama readiness
npx undoai watch "/path/to/repo" # 2-second SQLite timeline watcher + proposal queue
npx undoai check --base main --candidate HEAD --test tests/checkout.spec.ts
```

### 3. Verification Suites
```bash
npm run lint                     # TypeScript check (tsc --noEmit)
npm run build                    # Production Vite bundle -> dist/
npm test                         # Core recovery, proposals & QuickJS ShadowOS tests
npm run test:web                 # 13 Web Workbench sandbox, Graphify, CSP eval & security tests
npm run test:hub                 # Unified CLI, Hub API, cleanup & embedded UI tests
npm run eval                     # 8-case coding-agent regression benchmark (8/8 passed)
npm run test:app                 # Playwright virtual-origin & dashboard UI suite
npx undoai test all              # Full multi-suite CLI test runner
```

### 4. Deploy via Docker (Render / Railway)
- **Runtime:** `Docker` (`node:24-alpine` via [`Dockerfile`](Dockerfile))
- **Health Check Path:** `/health`
- **Environment Variables:** `NODE_ENV=production`, `SANDBOX_MODE=true`, `AI_PROVIDER=auto` (or `off`), `ALLOWED_ORIGIN=<your-public-https-origin>`, plus optional server-only `FEATHERLESS_API_KEY` / `GEMINI_API_KEY`.
```bash
docker build -t undoai-workbench .
docker run -p 3000:3000 -e NODE_ENV=production -e SANDBOX_MODE=true undoai-workbench
```

---

<p align="center">
  <b>UndoAI 2.1 · Test the edit. Then decide.</b>
</p>
