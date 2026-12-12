# UndoAI 2.1 · Application comparisons

Run the same customer journey against the current application and a proposed change. In the sample store, both proposals turn the checkout button teal. Only one preserves the ₹750 receipt after applying a ₹100 coupon.

![Checkout comparison showing the ₹750 to ₹0 regression](app-regression.png)

## Start the app demo

Use **Node.js 24+ and Chrome**. For installed Edge, set UNDOAI_BROWSER to msedge. Extract the complete native ZIP and open App-Demo.cmd. From a source checkout run these commands instead.

    npm ci --ignore-scripts
    npm run app

1. Click **Run comparison**. Chrome runs both versions in fresh headless contexts. Check the subtotal and discount, then select **Final screen** to compare receipts. Select any screenshot to enlarge it.
2. **01 · Regression** fails three of nine checks. Both the dashboard and server block approval.
3. Select **02 · Corrected** and run again. All nine checks should pass. Scroll down to inspect the diff and approve the change. Restore it from the timeline.
4. The temporary shop is disposable. No real order is placed. Stop with Ctrl+C. The demo proposals are scripted. The results and screenshots are collected at runtime.

## Use your application

Start from [the store manifest](store/.undoai-intent.json). Place a copy named .undoai-intent.json in the project root before launch. Run the companion against that folder, then import a proposal for one declared file. The proposal workflow is documented below. **Review inputs and only use trusted projects.** The browser contexts are not VM isolation for arbitrary code.

- Set mode to application. List every required local HTML, JS, MJS, CSS, JSON or SVG file in assets, including entry and the target file. Use paths relative to the project root with forward slashes. Up to 120 tracked files of 256 KiB each. Bring already-built browser assets. UndoAI does not execute install scripts or arbitrary build commands.
- Each browser uses a virtual origin. Reads come from an in-memory snapshot. Only the proposal version substitutes the new file. The runner intercepts requests, blocks unlisted resources, disables service workers and rejects WebSockets. Third-party assets must be local. A fresh context separates cookies and storage. This is for local testing, not a network security boundary.
- Optional api names a JS asset defining a synchronous handle(request) function. For /api/ paths it receives method, path, query and raw body. Return a JSON string. Each request uses a fresh bounded QuickJS context, with no Node APIs, persistent database, or real external services. See store/pricing.js. Browser state can persist across pages in one run.
- Define up to 40 click, fill or wait actions using CSS selectors. Use wait with a visible readiness marker after asynchronous changes. Each of 1–20 assertions checks a selector after action number at (zero means initial load). Read text, value, color, background, or visible. Expected values are strings except visible, which is boolean. Use preserve for behavior that must already work. Set it false for a new requirement. The intent sentence is descriptive.
- Screenshots cover the final step and optional capture checkpoint. Up to four recent pairs of runs are kept in process memory. The assertions decide approval. Screenshots are for inspection. Runtime errors, blocked resource requests, missing assets and stale inputs can prevent approval. Reports are bound to the declared files and proposal. Direct editor writes are still observed after they occur.
- Test with npm test for recovery and function checks, and npm run test:app for the application and dashboard suites. Chrome-mode tests require Chrome or the Edge setting above. Browser comparisons have a 35-second budget after launch.

## Function mode and recovery


UndoAI checks proposed JavaScript edits before they reach your project. In the checkout example, a button redesign quietly changes an ₹850 order to ₹0. Two tests catch the regression and block approval.

[Download the Windows demo](https://github.com/0MN1V0R3X/UndoAI/raw/refs/heads/main/UndoAI-Native.zip) · [Passing comparison](shadow-pass.png) · [Recovery walkthrough](UndoAI-Walkthrough.mp4)

![Approval blocked after two checkout regressions](shadow-fail.png)

## Run from source

Use Node.js 24 or later.

    git clone https://github.com/0MN1V0R3X/UndoAI.git
    cd UndoAI
    npm ci --ignore-scripts
    npm test
    npm run demo

For a project of your own, run `npm start -- "path/to/project"`. A detected edit invalidates the last comparison even when you later restore identical contents.

## Packaged demo

**Run the checkout demo** with Node.js 24+. Extract the complete native ZIP and double-click ShadowOS.cmd on Windows, or run `node shadow-demo.cjs`. From a source checkout run `npm ci --ignore-scripts` first. No model required.

1. Open the private local URL printed by the launcher. The demo creates a temporary shop with two scripted proposals.
2. Run comparison for **01 · Regression**. The button becomes teal, but totals of 850 and 750 collapse to zero. Three of five checks pass. Approval is disabled on the dashboard and refused by the server.
3. Choose **02 · Corrected** and run again. With all five checks passing, approve and inspect the on-disk change. Use Restore file to recover the original. Stop the companion with Ctrl+C.

## Check your own proposal

Copy `intent-example.json` to `.undoai-intent.json` at the root of the project before launching Start-UndoAI.cmd. Edit it to match the one file you want to protect. Keep this contract under developer control. Import the replacement using the proposal workflow below.

ShadowOS loads baseline and replacement text into separate QuickJS WebAssembly contexts for every example, inside a bounded worker. The companion supplies no Node, browser, disk or network API to the evaluated script. Each call is synchronous. Use standalone JavaScript function declarations, optionally prefixed with export, JSON arguments and scalar expected results. No imports, JSX, async calls, build steps or full application rendering. Use trusted projects and review code manually. Tests do not prove arbitrary code safe.

IntentGuard applies the examples you write. The intent sentence is for human review. With preserve set to true, both versions must equal the expected value. With false, only the proposed result must match, allowing intentional improvements. Execution errors block approval. Provide 1 to 20 tests. The dashboard displays measured results, not a model prediction.

With a contract enabled, unrelated targets are blocked. The contract applies to imported proposals only. Direct editor writes are observed after the fact. A project without a contract retains manual review. If a previously enabled contract disappears, approvals stay blocked. Restart after changing requirements and rerun checks. Reports live in memory and are tied to the exact proposal and contract. Stop competing writers before approval.

## Verification

Run `node shadow-test.cjs` for the gate and `node test.cjs` for recovery. POST /shadow/:id follows the same private loopback authorization and origin requirements as approval. GET /proposal/:id includes guard state. The existing browser simulation and narrated video cover the earlier recovery workflow.



# UndoAI Native Companion

Use Node.js 24 or newer. The packaged native ZIP includes dependencies. On Windows extract all files together and double-click Start-UndoAI.cmd, then paste a project folder. Or run

    node undoai.cjs "C:\path\to\project" "Checkout refactor"

Open the printed private loopback URL. Keep the terminal open. Ctrl+C stops tracking. Start again with the same path to resume. Each launch gets a session ID. Anyone with the local URL and access to your machine can read and restore snapshots. Keep it private.

## Demo in a scratch project

Create a folder containing cart.ts with 'return subtotal;' before launching. After startup change that line to 'return 0;' and create theme.css. Wait four seconds. Choose cart.ts and restore it. Show the repaired file and unaffected theme. Select Restore to reverse the recovery. Delete theme.css and wait for its deletion event, then recover it.

## Scope

Every two seconds the companion reads supported UTF-8 source and text files recursively. It records all writers together. Fast saves can merge. Renames appear as deletion and creation. Offline events show net changes since shutdown. The dashboard shows the newest 150 events and exports metadata. Only the newest event per file can be reversed. Stop all writers before restoring. Disk checks reduce conflicts but concurrent writes can race. Requires existing parent directories. File contents only, no permissions, directory trees, external actions or database rollback.

Use trusted backed-up projects. Hidden paths, typical generated folders, links, common secret filenames, binary files and files over 256 KiB are skipped. See skip and source in undoai.cjs for exact coverage. Git ignore rules are not applied. Max 4,000 supported files and 32 MiB total source content.

History includes plaintext source code and may include secrets. It grows until manually removed. The exact history folder is printed on startup. After stopping UndoAI, deleting that specific history folder permanently discards the snapshots. Browser-only UndoAI.html sessions are separate.

Run node test.cjs from a scratch directory for the integration tests. Test fixtures are retained there.
## Proposal review

Launch the native companion with a session label such as "Codex checkout". Direct saves from any editor are observed after the fact. For approval before writing, have the agent prepare the complete replacement in a separate scratch folder. From the watched project root run, adjusting paths as needed

    node C:\UndoAI\propose.cjs Codex src/cart.ts C:\scratch\replacement.ts C:\scratch\review.json

Use Import proposal on the dashboard. Review the complete diff and approve or reject. Only existing tracked files can be proposed. The companion checks the original content again at approval. Rejected proposals leave the file untouched. Pending proposals survive restart. Agent labels are self-reported. Review JSON and SQLite include plaintext originals and replacements. Keep these private.

Flags are local heuristics for deletion, empty output, size reductions, sensitive filenames and new return-zero statements. Possible references list up to ten files containing the filename stem. Neither analysis understands program semantics.

## Phase 5 dashboard

Open UndoAI-Demo.html for a repeatable browser-only simulation. No files are touched. Restore cart.ts, see the simulated checkout total change to 850 rupees, and review the theme proposal. Replay resets the entire demo. The simulated total uses known snapshot matching and sample prices. It never executes project code.

Start-UndoAI.cmd opens the live version for your selected project. Stop any previous companion first. Scrub the timeline to inspect snapshots without modifying files. Time runs from left to right in event order. Bar height represents absolute net byte change on a logarithmic scale. Colors indicate risk rules or restores. Filter by session, filename, flagged events or restores. The first and last differing lines bound the highlighted region, so unchanged interior lines may be highlighted. Sessions are limited to the most recent 150 events in the dashboard.

## Local AI review

Windows quick start: run Ollama with granite4.2:8b installed. Double-click AI-Demo.cmd to launch a real companion in a newly generated scratch project under the system temporary folder. Select cart.js, choose AI review, inspect the excerpts and choose Run local review. Compare the recommendation with the diff. Restore the file yourself and verify that theme.css remains. Stop the server with Ctrl+C. Each launch creates a new folder. The browser-only HTML simulation does not call a model.

For your own project use Start-UndoAI.cmd. For another installed local model supporting JSON schemas, set UNDOAI_MODEL to its full tag before launching. The companion contacts only Ollama at 127.0.0.1 port 11434 for inference. Trust your local service and model configuration. No API key. AI review is optional. The rest of the dashboard works without Ollama.

The preview includes the relative path and excerpts from both snapshots. Omitted context, instructions embedded in code and model errors can affect the result. Never treat the recommendation as authorization. No commands or generated code run. Reviews are stored in tab memory only. Model requests time out after three minutes.

Run node demo.cjs --test for the live model smoke test.

## Architecture

```mermaid
flowchart LR
  F[Project files] -->|2 second scans| N[Node companion]
  N --> S[(Local SQLite)]
  S --> N
  P[Proposal JSON] --> D[Browser dashboard]
  D <-->|Loopback HTTP| N
  N <-->|Optional excerpts and advice| O[Local Ollama]
  D -->|Human approval or restore| C[Check current contents]
  C -->|Match| F
  C -->|Conflict| B[Block write]
```

The Node companion performs disk checks. The standalone simulation is separate. Open index.html in the full repository for the product page and walkthrough.


### Generate acceptance checks from instructions

From the companion directory, run the following command with an application workspace and a sentence. The generator prints a draft application manifest. Review its assertions and copy approved checks into the workspace’s existing .undoai-intent.json before running ShadowOS. Existing checks are retained and conflicting expectations are reported.

    node intent-generate.cjs ./store "On the receipt, the paid amount should still read ₹750 after checkout."

Free-form instructions use the installed local Ollama model (UNDOAI_MODEL). Include the expected observable outcome. The generator uses the existing browser steps and declared HTML pages. For offline generation without a model, specify the checkpoint, selector and expected reading directly. Step zero is the initial page. Use keep for a preserved result or expect for a requested change.

    node intent-generate.cjs ./store "After step 8, keep #paid text at ₹750"

Run the browser regression with node intent-generate-test.cjs.
