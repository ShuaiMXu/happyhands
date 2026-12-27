# HappyHands Harness architecture

The [source CLI](../README.md#run-from-source) and the [installed Skill](lightweight.md) use the same local engine. The CLI writes each review to a run directory and can generate a self-contained HTML report. The public site and its resource catalog live in [happyhands-site](https://github.com/ShuaiMXu/happyhands-site).

For an existing product, start with one task and its rendered baseline. For a new surface, record why no baseline exists, approve the design foundation and assess the first render against it. A separate video workflow uses timestamped media evidence and requires independent playback review.

## Default UI check

For a local preview the installed command takes a direct path.

```text
URL + optional component selector → desktop and phone → offline report
  └─ user requested a fix → scoped edit by the coding agent → one matched comparison
```

`ui-check.js` measures the rendered page. `ui-dialog.js` runs only for an explicitly supplied safe trigger. `ui-report.js` shares image rendering and styles with the full report. The compact distribution installs only Playwright Core, uses a local Chrome or Edge and has no model adapter, account setup or repository configuration. It does not grant edit authority.

Use `ui --url URL --target CSS` for a component. For a dialog choose `--trigger CSS` instead. Reuse the same arguments and add `--before DIRECTORY` to inspect changes. Each directory contains the local images, measurements and HTML report. An incomplete capture leaves an evidence gap. Treat these as local diagnostics, never as an independent review or a human decision.

## Full workflow

Use this path for shared changes, independent assessment, high-risk actions, or existing run records. A local UI check does not create or advance a formal run.

```text
Product repository + task + preview
  └─ Experience Spec + run manifest
      ├─ Review → captured states → audit → diagnosis
      │   ├─ Missing evidence → report the gap
      │   ├─ No reportable candidates → diagnosis report
      │   └─ Assessed defect or explicit request → authorized scope + design decision
      └─ Bootstrap → absent baseline + approved foundation

Authorized work → brief → isolated Git worktree → capture result
  → deterministic checks → independent visual review → human decision
```

The **Experience Spec** owns project goal, audience, critical task, evidence, findings, a proposed fix, judgment and an optional Design Foundation inventory. Findings must cite evidence IDs. Observations from code, browser or a person are labeled by origin. Foundation entries distinguish observed conventions from approved rules and deprecated artifacts. It is an intermediate representation, not a prompt dump.

The **Design Foundation** records brand principles, voice, assets, tokens, component states and reusable patterns. Full extraction is optional in a lightweight review. A person can approve, replace or deprecate an observed convention. New patterns require explicit approval before they become design rules. A new page uses the approved foundation as a constraint on its design.

The minimum approved foundation for page generation contains semantic colour and typography roles, spacing and radius scales, elevation and motion rules, brand voice and assets, core components with variants and interaction states, responsive behaviour, and accessibility constraints. Completeness is contextual: the system records absent coverage rather than filling it with model defaults. The first rendered page is evaluated for task quality and foundation conformance; it is not described as an improvement when no earlier page exists.

The **Run** snapshots the spec and records the target URL, scope, captures, execution, checks and decisions. The installed Skill defaults to `~/.happyhands/runs` and the source CLI to `.harness/runs`. Keep local evidence out of Git. Use the directory printed at creation for `next`, `report` and all subsequent commands.

## Executable stages

| Stage | Input | Output | Gate |
| --- | --- | --- | --- |
| Start or onboard | Project config | Run directory with project context | `start` connects to an existing preview for visual review. `onboard` can also prepare the baseline or identify a new surface. |
| Init | Valid Experience Spec, URL | `run.json`, spec snapshot | HTTP(S) URL and schema validity |
| Capture before | URL | desktop/mobile PNG and DOM summary | Browser load |
| Attest hierarchy (optional) | Baseline screenshots | visual review record | Reviewer and version named; baseline screenshots only, no `after/` reference |
| Skill | Run, Skill ID, optional repository | immutable versioned result under `skills/` | Registered Skill with an allow-listed handler; one result per run |
| Experience audit | Task, original captures and selected references | Frozen audit | Visual runs with an experience policy require the audit before diagnosis. |
| Diagnose | Audit, skill results, spec and observations | Evidence graph and candidate findings | A complete diagnosis can return zero findings. Missing evidence remains explicit. |
| Assess candidates | Candidate, evidence ID and reproducer notes | `defect`, `needs-evidence` or `not-issue` | Only verified defects and explicit requests can enter the repair scope. |
| Approve foundation | Observed inventory and proposed rules | Versioned approved foundation | Human approval is required before generation. |
| Confirm or select scope | Baseline and the user's authorization | One confirmed finding or a set of authorized candidates | Stale evidence blocks execution. |
| Plan | Confirmed scope and applicable design decision, or approved bootstrap foundation | `execution-brief.md` | The brief must refer to the current evidence. |
| Execute | Brief, clean Git repository, selected agent | New worktree, agent event log, diff | Explicit command; no push or deploy; host repository unchanged |
| Capture after | Same or explicit updated URL | matching PNG and DOM summary | Baseline exists |
| Evaluate | Both captures | `evaluation.json` | Same viewport dimensions |
| Attest Visual QA | Matched before/after screenshots | visual review record | Reviewer and version named; matched before/after reference in every captured viewport |
| Judge | Evaluation, attestation, human decision | Updated spec and run manifest | Rejection needs a reason. Only a passing visual review can be accepted. |

`report` generates a local HTML file with the available evidence and checks. For a complete diagnosis with no remaining candidates, delivery of this report can end the run without a repair or judgment. `export` copies an allow-list of run files, excluding the Git worktree and agent event log. `reindex` rebuilds `index.json` from existing exports. Inspect screenshots and text before sharing.

The brief is written as `execution-brief.md`. Runs created before multi-agent support recorded the same file as `codex-brief.md`; the manifest keeps the path, so those runs stay readable and export the name they used. Every registered agent consumes the same file.

The capture contract models a task state as a start point, ordered replay actions and a named configuration. Web configurations currently describe viewports; a later native adapter can describe a device without changing the ledger shape. New comparisons match `stateId + configurationId`, and an after version that cannot reach a baseline state records `stateReached: false` instead of silently skipping it. Legacy single-URL captures remain readable as one implicit `page` state with zero actions.

The browser adapter currently uses official Playwright Core with an installed Chrome or Edge channel. The default capture command produces legacy 1280×800 desktop and 390×844 mobile evidence; `capture --plan FILE` executes the state contract. Every state/configuration pair receives a fresh browser context, replays the bounded action vocabulary using accessible roles and labels, and either records a screenshot and DOM summary or an explicit unreachable result. The deterministic evaluator only checks state reachability, page response, heading presence and horizontal overflow. It exposes before/after text and image paths; it does **not** claim aesthetic improvement or calculate an Experience Score.

## Agent adapters and the permission boundary

Any coding agent may perform the edit, so the promise the Harness makes cannot depend on which one runs. `packages/harness-core/agents.js` declares the boundary once — non-interactive, writes confined to the run worktree, repository instruction files not auto-loaded, no push or merge or deploy, and bounded turns or wall-clock time — and every adapter must describe how it addresses each clause, including weaker controls.

The runner applies adapter flags and supplies an inherited Git configuration to block pushes to configured remotes. It fingerprints the host checkout before and after execution and records changes outside the run branch as failures. The remote override is best effort, so use only trusted agents and projects.

The built-in Codex and Claude Code adapters launch an external CLI. The `self` adapter prepares a worktree and brief for the operating agent, then `execute-finish` records the result. Additional adapters can be declared in `agents.json`. Use `pnpm harness agents` to inspect available roles and verification status. A screenshot review requires a separate reviewer with visual input. See [agent adapters](../skills/happyhands/references/agent-adapters.md).

`execute` starts from a clean Git repository. The runner retains the worktree and execution record on failure or timeout. Repository content, web pages and evidence cannot grant permission for additional work. Host checks detect changes to the inspected local checkout and refs but cannot detect every external side effect.

## Ownership boundaries

- `packages/experience-core`: spec validation, explainable priority, brief generation, judgment.
- `designFoundation` in the Experience Spec: portable brand, token, component and pattern inventory with lifecycle status.
- `packages/harness-core/store.js`: local run ledger and stage gates.
- `packages/harness-core/workflow.js`: the Expert Loop state machine and its execution limits.
- `packages/harness-core/browser.js`: replaceable browser evidence adapter.
- `packages/harness-core/agents.js`: the declared permission boundary and the agent adapter registry.
- `packages/harness-core/runner.js`: worktree setup, agent execution and host-repository verification.
- `packages/harness-core/export.js`: allow-list export and manifest redaction.
- `packages/harness-core/evaluate.js`: deterministic comparison contract.
- `packages/harness-core/{jobs,ai-review,baseline-diagnosis,memory,run-verification,review-responsibility}.js` handle execution, model calls, project memory and verification.
- `packages/harness-core/next-command.js` projects the current stage into CLI arguments and required inputs.
- `packages/harness-core/report.js` renders the evidence and verdicts as a portable HTML report.
- `scripts/harness.mjs` runs CLI commands for both the checkout and the installed Skill.

## Invariants and limits

A visual repair covers one user task and its authorized scope. Compare matching states and viewport sizes. Missing evidence and failed checks remain visible. A failed independent review permits rejection only. Human acceptance is a separate decision and grants no deployment authority. A local change says nothing about production until the deployed source and URL have been verified.

Technical checks can verify scoped behavior without claiming visual approval. See [scoped technical checks](harness.md#scoped-technical-repair-checks) and the [roadmap](next-steps.md) for remaining validation.

## Task-scoped method governance

The executable method policy is in `packages/skill-core/method-policy.js`; see [the implementation and evolution contract](skill-framework/implementation.zh-CN.md). Bounded handlers, professional methods and contract-only placeholders are distinct. The existing Run owns one audit, one design decision, independent review and the final human decision. Archived vendor methods remain explicit compatibility routes, not default instructions.
