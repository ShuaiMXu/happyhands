# Run the Product Designer Harness

The local Harness turns one evidence-backed finding into a reviewable change. It captures desktop and mobile evidence, checks that the finding still applies, prepares a scoped brief for a coding agent, optionally edits an isolated Git worktree, compares the result, and records a human decision. It does not claim that structural checks measure design quality.

For the installed lightweight Skill, see [lightweight setup](lightweight.md). In the source-checkout command examples below, replace `pnpm harness` with `node /actual/installed/skill/bin/happyhands.mjs` when using that package from your product directory. The narrow entry uses `start --config`, selected references and explicitly source-bound captures, with the same execution and acceptance ledger.

## Start with a question

For horizontal overflow, use [quick review](quick-review.md) to get a read-only HTML report. For an interactive task capture the actual states. A review-only goal can omit edit scope until a specific repair is authorized. For diagnosis, start with `pnpm harness model-diagnose --run RUN --preflight-only true`. Check [calls and reuse](review-outcomes-and-cost.md) before setting `--max-model-calls N`.

## Follow the current run

Use `pnpm harness next --run RUN` after each stage. Replace `RUN` with the directory returned by the entry command. Read `cli.actor`, `cli.steps` and any blocking reason. Fill placeholders from the actual task, evidence and user decisions. The CLI prints proposed commands without running them.

For an existing page, capture the baseline, record an experience audit, diagnose it and assess candidates. Use `next --run RUN --authorized-finding FINDING_ID` for one authorized finding or `repair-scope --run RUN --all true` for an authorized batch. Before execution, repeating the same selection preserves the plan. Start a fresh review to change the scope. Check the evidence, skip false positives and report what was repaired, skipped or left unresolved.

A repair needs a design decision, a scoped plan, isolated execution, matched captures, evaluation and independent review. Record the user's final judgment separately. When the verified diagnosis has no reportable findings, generate a diagnostic report and stop.

## Requirements

- Use the versions in `package.json` and run `pnpm install` at the repository root.
- Browser capture needs Chrome or Edge. Use `--browser msedge` on `quickstart` or `capture` for Edge.
- For an existing page, provide a running HTTP(S) preview or a project config with a preview command. `quickstart` can generate the Experience Spec and Capture Plan.
- Automated diagnosis and visual review need a configured model with image input. For isolated edits, use a clean Git checkout and a registered agent or `--agent self`. List the adapters with `pnpm harness agents`.

## One finding, one run

With a running preview, use `quickstart` to create the inputs and capture the desktop and phone baseline. Check `capture.status` in the JSON response and use the returned `run` path.

```bash
pnpm harness quickstart --repo ../your-app --url http://127.0.0.1:4321/ --task "Create the first task from an empty project"
pnpm harness next --run RUN
```

If you already have a project config, choose one entry point. For an existing visual review, `pnpm harness start --config project.json` checks the running preview and creates a run. Capture the baseline separately as directed by `next`. To launch a configured preview, probe the entry routes and capture the baseline in one operation, use `pnpm harness onboard --config project.json`. It also supports first renders.

The config under `examples/happyclaw-site/` uses case-specific paths, source anchors, states and verification scripts. Adapt them to the actual repository before use. `run.json` records the repository revision, dirty state, preview settings and onboarding result.

To make an interactive task the baseline, add a Capture Plan to the project config. The plan supplies the review start address when `url` is omitted, and onboarding records every reachable and unreachable state:

```json
{
  "version": "0.1",
  "spec": "experience.json",
  "repo": "../your-app",
  "mode": "review",
  "capturePlan": "capture-plan.json"
}
```

The evaluator pairs before and after captures by `stateId + configurationId`, so a checkout state cannot be silently compared with a home-page screenshot. A failed replay stays visible with its action error.

A state may declare an optional source-backed region. This is explicit evidence rather than source inference: `selector` must match exactly one visible DOM element, while `source.file`, `source.line` and `source.anchor` must match a real line inside the reviewed repository. The same anchor must also appear in the matched element's rendered HTML, so the DOM and source checks cannot pass as two unrelated facts. Prefer a stable attribute such as `data-review-region="hero"`. The capture records the element bounds, component name, file hash and verification method. Any mismatch makes that state unreachable instead of publishing a guessed location:

```json
{
  "id": "hero",
  "start": { "url": "http://127.0.0.1:4321/" },
  "actions": [{ "type": "scroll-to", "selector": "#hero", "offset": 80 }],
  "region": {
    "selector": "#hero",
    "source": { "file": "src/components/Hero.astro", "line": 12, "anchor": "id=\"hero\"", "component": "Hero" }
  }
}
```

Project onboarding supplies the reviewed repository automatically. With the manual `capture --plan` command, add `--repo` whenever the plan contains source-backed regions; for an after capture, point it at the changed worktree.

For manual setup, run `pnpm harness init --spec experience.json --url http://127.0.0.1:4321/`, then capture the baseline. Skip this step if `quickstart` or `onboard` already captured it. The example uses a Capture Plan to replay multiple task states.

```bash
pnpm harness capture --run RUN --phase before --plan capture-plan.json --repo ../your-app --bind-evidence true
```

Inspect the original captures and project rules. Choose `app-screen` for a working interface or `public-page` for a website or landing page. Use the method step for the relevant topic if you need guidance. Write `audit.json` against the schema returned by the record step.

```bash
pnpm harness experience --run RUN --phase context --step inspect --surface app-screen
pnpm harness experience --run RUN --phase context --step method --surface app-screen --topic hierarchy-content
pnpm harness experience --run RUN --phase context --step record --surface app-screen
pnpm harness experience --run RUN --phase audit --input audit.json
pnpm harness next --run RUN
```

Run only the relevant checks before diagnosis, for example `pnpm harness skill --run RUN --skill foundation-extractor --repo ../your-app`. Use `model-diagnose` for a screenshot-aware diagnosis or `diagnose` for the deterministic alternative. Follow [the candidate assessment steps](#task-specific-experience-orchestration) before selecting a repair. For a delegated repair, use the finding ID returned by `next` for the decision and plan. It can differ from the original finding ID.

```bash
pnpm harness experience --run RUN --phase context
# Write decision.json against the returned schema for the confirmed scope.
pnpm harness experience --run RUN --phase decision --input decision.json
pnpm harness next --run RUN
pnpm harness plan --run RUN --finding CONFIRMED_ID
```

When authorized to edit, inspect the brief and start the chosen agent. For `self`, make the edit in the returned worktree and record it with `execute-finish`. Other registered agents finish through `execute`.

```bash
pnpm harness execute --run RUN --repo ../your-app --agent self
# Edit only the prepared worktree, then finish the execution.
pnpm harness execute-finish --run RUN
```

Start the changed preview. Keep the original state IDs, configurations and actions, and update the plan's start URLs to the changed preview. Substitute its actual URL and worktree below.

```bash
pnpm harness capture --run RUN --phase after --url http://127.0.0.1:4322/ --plan capture-plan.after.json --repo ../changed-worktree --bind-evidence true
pnpm harness evaluate --run RUN
pnpm harness next --run RUN
```

Follow the returned verification and [independent review](#screenshot-aware-visual-review) steps. Present the originals, results and limitations to the user before recording their decision with `judge`.

A plan names configurations rather than assuming desktop/mobile and names task states independently of URLs. Each state starts fresh and replays `navigate`, accessible-role `click`, labelled-field `fill`, and visible-text `wait-for` actions in order. A failed action records the state as unreachable with its error and action index while the remaining states continue. Evaluation matches `stateId + configurationId`; a missing changed state becomes `stateReached: false` evidence.

First model diagnosis retains the complete capture scope and inspects up to 96 original images in batches of at most 24. Each read-only batch cites every assigned original and records its input hashes and complete result. The aggregate publishes model candidates only after every batch completes against unchanged source, Foundation, memory and capture inputs. Unreached planned states or a batch needing evidence keep the aggregate incomplete, with individual batch results retained. This does not establish cross-batch visual consistency or human acceptance. Larger scopes are rejected explicitly before capture; internal scroll and interaction originals also count toward the actual diagnosis budget.

Read the baseline screenshots before confirming. If the page has already changed, record `--verdict stale` with a note. A stale finding cannot be planned or executed. `execute` is an explicit step; it creates a `pd/RUN_ID` branch in a new Git worktree, retains the agent log and does not push or deploy. You may capture and evaluate a change made outside the Harness, but the run will show no agent execution; identify that change separately when reviewing it.

The default limits are three attempts and a 60-minute execution window. The timer starts at execution, so inspecting the original screenshots beforehand does not consume it. A timed-out agent leaves its worktree and log for inspection. Acceptance requires passing independent Visual QA and an explicit human decision. A rejection requires a reason.

Source checkout commands default to `.harness/runs/RUN_ID/`. The installed CLI uses `HAPPYHANDS_RUNS_DIR` or `~/.happyhands/runs/` unless you specify an output root. `run.json` is the stage ledger, `experience.json` is the run's spec copy, `before/` and `after/` contain screenshots and DOM summaries, `skills/` contains immutable versioned Skill results, `execution-brief.md` is the scoped task handed to whichever agent executes (runs created before multi-agent support recorded it as `codex-brief.md` and still read it through `run.json`), and `evaluation.json` contains deterministic checks and before/after references. A Skill can run once per review run so later output cannot silently replace its evidence. A failed agent run retains its worktree and log. The evaluator checks HTTP response, H1 presence and horizontal overflow at identical viewport sizes; a person must assess the screenshots and user task before accepting a change.

Record a reviewed Design Foundation with `pnpm harness foundation-approve --run RUN --input foundation-approval.json`. The approval writes an immutable `foundation-VERSION.json` and updates the run snapshot. Bootstrap execution checks that the plan still references the approved version.

A fresh review may use an accepted parent only after checking the same canonical repository, active human acceptance, bound passing independent QA and the accepted source input snapshot. The current source delta is recomputed against that snapshot; the previous execution's `changedFiles` is not reused as the current change. Old unbound evidence, withdrawn decisions and unknown source/configuration provenance fall back to full review.

Reduced state capture additionally requires complete before/current module graphs and explicitly declared whole-state `sourceEntries`, with compatible task, actions, configurations and capture contracts. Unknown dependencies, global assets or unclassified changes retain full capture. The immutable capture plan records selected and unreviewed states; code or ignored package configuration drift outside that plan blocks recapture. For a fresh complete baseline, start a new review with the full Capture Plan. See [actual incremental capture](incremental-capture-selection-2026-10-18.md) and [package configuration snapshots](package-config-snapshots-2026-10-18.md). This engine behavior does not promote the contract-only incremental Skill to operational maturity.

Expertise releases are separate from individual Skill results. `pnpm expertise publish` writes an immutable release manifest only after deterministic regression passes without unexplained changes and an independent model review records its reviewer and reason. `activate` and `rollback` point at an existing immutable release and append an activation audit record; they never rewrite the release.

Every command that writes to a run takes a per-run lock (`run.lock` in the run directory), so two harness processes working the same run serialise instead of silently dropping each other's stage records. A lock naming a dead process is reclaimed as stale; a live one blocks the writer, which fails loudly after a short wait. Reads never lock — manifest writes are atomic renames, so a reader always sees a complete file. The lock is advisory and best-effort, matching a single-user CLI; it is not a server-grade coordination mechanism. Artifact paths read back from the ledger (`skills/…`, `diagnosis.json`, the brief) must name a file inside the run directory, so a hand-edited `run.json` cannot point a later command at files outside the run.

The Skill handlers deliberately have narrow authority. `foundation-extractor` inventories CSS custom properties with their declared values — most frequent value per name, an inferred category (name first, value shape second), observed variants, and a light/dark themes pair when declarations inside prefers-color-scheme:dark or data-theme=dark blocks override the base — plus component source files, all as `observed` and promotable into the Experience Spec token shape without re-typing. `brand-foundation-extractor` records referenced visual assets with filename-inferred roles (logo, mark, favicon, icon, og-image, font) and formats, and rendered voice evidence citing the state each sample appeared in, as candidates, while `component-inventory` maps sources, exports and static consumers. `consistency-auditor` flags repeated literal color and radius values for review. `design-system-drift-detector` splits drift into ungoverned values, semantic conflicts and off-scale steps, reports whether snapping a duration would change behaviour, counts how much of the implementation already reads tokens, and records the direction of each fix as unresolved rather than assuming the token file is right. `component-state-auditor` compares documented and observed component states against `rubric.json` beside the Skill, separating what the foundation declares from what the source suggests, and requiring nothing of a component whose class the rubric does not recognise. `token-contrast-auditor` computes WCAG contrast for the colour pairs the token names or the source state, reports which band each ratio falls in rather than a verdict it cannot know without the text size, and skips translucent colours instead of measuring them against a guessed backdrop. The v0.2 information architecture, interaction and content reviewers collect concrete page evidence but retain `needs-evidence` for full task-level judgment. Accessibility and responsive reviewers complete bounded DOM/layout checks while stating the remaining manual coverage. `visual-hierarchy-reviewer` exposes heading/action evidence and returns `needs-evidence` because DOM structure alone cannot prove visual quality. Each skill has a `SKILL.md` for agent guidance and `skill.json` for the machine-readable version, role, inputs and allow-listed handler.

## When the surface does not exist yet

Mode is a property of the surface under review, not of the project. A repository can hold reviewable surfaces and unbuilt ones at the same time, and a run targets one critical user task. `onboard` decides by probing the entry routes before anything else runs:

```json
{ "version": "0.1", "spec": "experience.json", "repo": "../your-app", "url": "http://127.0.0.1:4321/", "routes": ["/jobs"] }
```

A route that returns text is a baseline to review. Automatic bootstrap requires missing (HTTP 404 or 410) or blank routes. Connection failures and other HTTP errors leave the mode undecided, because an existing page may be temporarily unavailable. `url` is optional; without it there is nothing to probe and the run is always a bootstrap run. A route that returns scripts but no server-rendered text is reported as ambiguous rather than guessed: a fetch cannot tell an empty route from a client-rendered one, so the config has to set `"mode": "review"` or `"mode": "bootstrap"` explicitly.

A bootstrap run changes four gates and nothing else:

- **There is no baseline.** `baseline` records why it is absent, with the probe results. The absence stays visible in the ledger; it is never replaced by a placeholder capture.
- **A versioned Foundation Approval replaces the confirmed Finding.** With nothing rendered there is no evidence to confirm. `foundation-approve` records the complete reviewed snapshot, semantic version, reviewer and reason, and updates the run's Experience Spec. Every entry must be explicitly `approved` or `deprecated`; an `observed` candidate cannot constrain generation.
- **The page brief cites the approved version.** `plan` includes the Foundation version and only approved tokens, components and patterns. Anything missing must remain local and return as an update candidate instead of silently becoming shared design-system truth.
- **Evaluation is conformance, not comparison.** `evaluate` runs the same deterministic render checks against the first render alone and states that no improvement can be claimed. A human still decides.

Independent Visual QA is not relaxed, because a first render has less structural evidence than a comparison, not more: with no baseline, the deterministic checks prove less and the human look is most of what stands between a render and an accepted surface. The attestation cannot cite `before/` screenshots that do not exist, so the matched-pair requirement becomes full coverage of what was rendered — every captured viewport has to be cited, and one desktop screenshot cannot stand in for the rest. `judge` still refuses to accept without a passing review. A run that simply has no baseline capture, without having recorded why one is absent, is still rejected.

```bash
pnpm harness onboard --config examples/bootstrap-surface/project.json
pnpm harness foundation-approve --run .harness/runs/RUN_ID --input examples/bootstrap-surface/foundation-approval.json
pnpm harness plan --run .harness/runs/RUN_ID          # no --finding; the approved foundation is the constraint
pnpm harness execute --run .harness/runs/RUN_ID --repo ../your-app
# Start the preview of the worktree printed by execute, then capture the route it built.
pnpm harness capture --run .harness/runs/RUN_ID --phase after --url http://127.0.0.1:4322/jobs
pnpm harness evaluate --run .harness/runs/RUN_ID
pnpm harness next --run .harness/runs/RUN_ID
```

`next` knows the difference: a bootstrap run is pointed at `baseline`, Foundation Approval, then `plan`, and never at a baseline capture it cannot take. The approval is stored as `foundation-VERSION.json`; it is immutable after planning begins and is included in an exported review. `diagnose` is unavailable in a bootstrap run because there is nothing rendered to diagnose. Once the first render is accepted it becomes the baseline of the next run, so a surface passes through bootstrap once and then stays in the normal review loop. Without a project config, `pnpm harness init --spec FILE --mode bootstrap` followed by `pnpm harness baseline --run DIRECTORY --reason TEXT` does the same thing by hand.

## Evidence-backed diagnosis and scoring gate

`diagnose` writes `diagnosis.json`, combining Experience Spec observations, browser captures and completed Skill results into one versioned evidence graph. It also runs three checks over the baseline capture itself, with no model involved: horizontal overflow (document wider than the viewport), text contrast below the WCAG AA threshold for its size, and interactive targets under the 24×24 CSS-pixel minimum. Each of those cites the capture and records the measured numbers, so it can be reproduced from the screenshot; styles come from the sampled elements the capture recorded, and an element with a transparent background is never reported for contrast because its real backdrop is unknown. Every Finding references evidence IDs, identical root causes are merged, and the ordered list retains every source. Authored findings remain `authored-candidate`; deterministic heuristics remain `review-target` until a reviewer or qualified evaluator confirms them. Those labels order the list before any priority number is compared: a finding confirmed against the current baseline leads, then authored candidates, then review targets, then stale ones. Without that, a machine finding wins every contest — it is certain by construction and usually declares a small effort, so a missing landmark at `3 × high / 1` outranks a judged hero problem at `5 × 4 / 2`. The numbers stay visible on every finding, and `prioritize` promotes anything a person decides matters, recording who moved it and why. When the Experience Spec names a baseline commit and onboarding captured a different commit, those findings become `stale-candidate` and are demoted to priority zero instead of being presented as current truth.

```bash
pnpm harness diagnose --run .harness/runs/RUN_ID
pnpm harness prioritize --run .harness/runs/RUN_ID --finding F2 --priority 8 --reason "This blocks the current launch task."
```

Priority overrides require a reason and are appended to the diagnosis. By default `experienceScore.status` is `insufficient-evidence` and `score` is `null`. A score is emitted only when a versioned rubric supplies all six MVP dimensions—hierarchy, information architecture, responsive quality, accessibility, consistency and task friction—with rationales and at least 80% valid evidence coverage. The output always records the evaluator version, dimension results and evidence references.

## Screenshot-aware visual review

Visual hierarchy and independent Visual QA require an actual reviewer to inspect screenshots. Put the review in the versioned `visual-review.schema.json` format, then attach it to the run:

```bash
pnpm harness attest --run .harness/runs/RUN_ID --input visual-review.json
```

An attestation declares whether the reviewer is a human or model, its name/version, a pass/fail/needs-evidence verdict, cited screenshots, findings, confidence, rationale and limitations. The Harness rejects screenshots that are absent from the run. Visual QA additionally requires matched before/after evidence for the planned scope and devices. A passing review cannot contain unresolved findings, and a failing review must contain at least one. Reviews are stored separately under `reviews/`; they do not overwrite the original Skill result or create an Experience Score. Explicit replacement preserves the earlier review and its evidence binding rather than rewriting it.

For a native, screenshot-aware review, use `pnpm harness model-review --run RUN --preflight-only true`. Inspect the planned inputs and calls, then follow the budgeted command returned by `next`. This review covers only the supplied evidence. The deterministic `visual-qa-evaluator` Skill alone does not run the model.

New attestations have a durable binding to their exact review bytes, original screenshot hashes and relevant task/capture context. Acceptance, cached model review and export revalidate this binding. An attestation-time snapshot does not prove an external reviewer actually inspected those bytes. Legacy unbound reviews retain their explicitly documented compatibility path; they are not silently upgraded into bound history for incremental reuse. See [binding guarantees and limits](visual-review-evidence-binding-2026-10-18.md).

## Choosing a coding agent

To coordinate the CLI from DeepSeek Harness, see the [DSH workflow](dsh.md) / [DSH 调用流程](dsh.zh-CN.md). DSH is an external operator here; a dedicated execution adapter and a DSH-only diagnosis/review loop are not available.

Any AI CLI can participate in the external coding-agent workflow when it has the required local access. Codex and Claude Code are built-in adapters for both `execute` and the read-only model calls (`model-diagnose`, `model-review`, selected with `--agent`, or `HAPPYHANDS_MODEL_AGENT` for model calls). Other CLIs can be declared in `~/.happyhands/agents.json`; see [agent adapters](../skills/happyhands/references/agent-adapters.md). Codex remains the default and the only adapter for artifact image generation. Changes made outside the Harness can be captured and evaluated, but have no Harness agent-execution record and must be identified separately.

`execute` runs the registered agent selected for the invocation. `pnpm harness agents` lists what is registered; `--agent ID` picks one and `--command PATH` relocates its binary without changing its flags.

```bash
pnpm harness execute --run .harness/runs/RUN_ID --repo ../your-app --agent claude-code
```

Registered adapters share a declared boundary: an isolated worktree, no push, no merge, no deploy, and a reviewed repository treated as data rather than instructions. These are workflow safeguards with the enforcement limits below, not a security sandbox. The boundary is therefore declared once in `packages/harness-core/agents.js`, and an adapter without a declaration for every clause is refused. A declaration does not prove isolation.

| Clause | Requirement |
|---|---|
| `nonInteractive` | Runs without waiting for a human prompt or approval. |
| `worktreeOnly` | Writes confined to the run worktree. |
| `noRepoInstructions` | Declares how repository instructions are handled: Claude Code uses `--bare`; Codex has no equivalent flag here and relies on the prompt treating repository content as data. |
| `noPublish` | Must declare safeguards against push, merge and deploy; see the best-effort limits below. |
| `bounded` | Turns or wall-clock time are bounded. |

Enforcement is two-layer, and the layers are not equally strong.

**Preventive, best effort.** Each adapter's flags — `-s workspace-write` for Codex, `--permission-mode acceptEdits --bare --disallowed-tools "Bash(git push:*) …"` for Claude Code — plus an environment the runner imposes on every agent, repointing each remote's `pushurl` so `git push` fails before reaching a real host. Child processes inherit it, so a shell the agent spawns is covered too. An agent with shell access can still unset the variable or push to an explicit URL.

**Detective, reliable.** The host repository is fingerprinted (HEAD, refs, remote config) before and after the run. If HEAD moved, a remote was added or repointed, or any ref outside the run's own `pd/RUN_ID` branch changed, the run records `boundaryBreaches`, `execute` fails, and `next` reports stage `boundary-breached` — even when the agent exited zero. This half does not depend on the agent cooperating, so it is what the promise actually rests on.

Adapters record how far they have been verified: `flags` means the invocation was checked against the binary's own `--help`; `shipped` means it predates the registry and has run in practice. Neither means the full loop has been exercised with that agent.

## Export a pixel-preserving comparison

`compare` uses the existing run; it does not create another review or acceptance record. For a selected state/configuration it copies whole viewport originals side by side at **1:1**, before on the left and after on the right. It does not retouch, resize or crop them. The 24-pixel gap is outside the original images.

Capture both phases with source/preview binding enabled. When manually capturing, supply `--repo DIRECTORY --bind-evidence true` to the existing `capture` command. For the after phase, use the changed worktree and its actual preview. Existing specialist verification captures are already bound. Older captures without capture-time image hashes or appearance context need a new run; the exporter will not retrofit provenance onto them.

```sh
pnpm harness compare --run .harness/runs/RUN_ID --state form-error --configuration desktop
```

Use actual IDs from your capture plan. Legacy viewport captures use `--state page --configuration desktop` or `mobile`. Output defaults to `RUN_DIRECTORY/comparisons/STATE--CONFIGURATION/CONTENT_HASH/`; `--out DIRECTORY` changes the parent output root. The bundle contains:

- `comparison.png`: unchanged viewport pixels, with before on the left.
- `comparison.json`: original paths and hashes, recorded source/preview fingerprints, matched-context hash, output hash and explicit limitations.
- `README.md`: orientation and provenance instructions.

Export is refused for a missing baseline, unreachable or ambiguous pair, changed original, missing source binding, mismatched recorded route/actions/theme/language/scroll, unequal viewport geometry, corrupt PNG or an unsafe path. Version 1 supports 8-bit RGB/RGBA viewport PNGs up to 6 megapixels each. Full-page surfaces, crops, annotations, redaction and proof of identical live data require separate work; they are not silently approximated. Re-exporting identical input is idempotent; an altered existing export is not overwritten.

Matching metadata and fingerprints do not establish that a server rendered the intended source, that live data was identical, or that the change improved the task. Inspect the originals, actual preview and applicable checks, and retain independent review plus explicit human judgment. Sharing is a separate action; image contents are not automatically redacted.

## Read a report and archive a run

`report` writes an HTML file you can open locally. It defaults to `RUN/report.html`. Use `--out FILE` for another path. `status` prints the current run ledger and workflow stage as JSON.

```bash
pnpm harness status --run RUN
pnpm harness report --run RUN
pnpm harness export --run RUN --out ../review-archive
pnpm harness reindex --out ../review-archive
```

`export` copies an allow-list of artifacts into the chosen directory and updates `index.json`. It requires a baseline capture, or the first render for bootstrap. Run `reindex` only to rebuild the index after changing the archive's run directories.

The archive can include the run ledger, Experience Spec, original screenshots, Skill results, scoped brief, evaluation and review records. Older runs may use `codex-brief.md` in place of `execution-brief.md`. The export omits the Git worktree and raw agent event log. Inspect the remaining content for private material before sharing. Keep the original run directory for continued work and record the user's decision there with `pnpm harness judge --run RUN --decision DECISION --reason "REASON"`, using their actual `accept` or `reject` decision.

For the HappyClaw case, use the supplied `happyclaw-site` repository as the source of truth. The public `happyclaw.cc` deployment differs from that repository, so a local comparison is not a claim about what is live. See [the case record](happyclaw-case.md) and [the architecture](architecture.md).

## 正常尺寸优先的审阅顺序

计划与实现 brief、完整设计方法的编排提示和每个独立 QA 会话共用 `packages/experience-core/review-order.js`。先查看正常字号的桌面与手机整页及全部计划区域，再核验关键操作，最后才把200%文字放大等压力检查作为辅助诊断。正常界面是否顺畅好看须查看真实原图，不能以“没有溢出”代替视觉判断。

QA 将同一状态的 before/after 原图保留成对，先排列默认整页与区域，再执行交互批次；整页审阅的不同阶段不会混入同一批。没有整页且总计不超过12张的历史局部审阅仍保留原单会话范围，在会话内先布局后交互，避免新增整页门槛。每批最多12张，最终跨区域会话仍核对整页与确认范围原图，任何失败或缺失都不能被后续通过覆盖。每次 `review-context.json` 保存政策版本和当前阶段，其 hash 进入既有审阅凭证。小范围历史单批不会因此宣称全站通过。

当前原生 Capture Plan 记录 viewport 和操作，不具备缩放配置。200%观察需另存真实证据，不能声称流水线自动完成了辅助检查。明确确认的无障碍修复仍须按范围验收；辅助通过不能抵消正常页面的回归。品牌、单词与短标签不应插入任意断词，长命令可在组件内部滚动并保留完整选择/复制能力。不得为压力用例给产品添加缩放控制或改坏默认布局。

官网和落地页以 web-taste 为主，按当前任务的阅读计划使用参考。

## 专项验证自动进入独立复核

项目配置可以声明 `verificationChecks`。用带此配置的 `onboard` 或 `start` 创建 Run，完成改动后的采集和 `evaluate`，再按 `next` 返回的命令运行 `verify`。先验证正常布局与交互，再进行辅助压力检查。独立复核会读取已登记的专项证据。

```json
{
  "verificationChecks": [{
    "id": "menu-keyboard",
    "command": "node",
    "args": ["scripts/verify-menu.mjs", "--url", "{url}", "--out", "{out}"],
    "stage": "normal-interaction",
    "stateIds": ["menu-open", "menu-escape"],
    "method": "Chrome 原生键盘输入，检查焦点循环、Escape、inert 和滚动恢复",
    "limitations": ["未验证实体手机和其他浏览器"],
    "screenshots": ["menu-open-390.png"],
    "timeoutMs": 120000
  }]
}
```

`{url}` 是受管理预览地址，`{out}` 是本次专用输出目录，`{harness}` 是当前 Harness 目录，`{context}` 是绑定当前 Run、capture hash、源码提交和扫描指纹的 JSON。脚本在目标源码目录中执行，参数以数组传入，不经过 shell；完整 Skill 不变，也不会自动安装上游工具。`stateIds` 必须对应 after 已登记状态。脚本输出 `{out}/result.json`，顶层必须包含 `status: pass|fail|needs-evidence`；其余字段完整保留，可记录每个断言、实际剪贴板读回、滚动几何或焦点路径。PNG 必须逐一声明。只输出适合随审阅导出的记录，不把凭证或原始进程日志写入 result。

执行前后校验源码提交、工作区修改状态、源文件扫描指纹和预览入口响应指纹。未提交修改以采集时所有 Git 跟踪及非忽略文件的完整内容指纹绑定（包括 JSON、MJS、图片，不使用设计系统扫描子集代替源码），并记录 dirty 状态；不要求代理自行提交，也不把未提交内容说成提交版本。该响应指纹证明入口响应一致，不等于所有资源或物理设备认证。旧 capture 缺少完整仓库指纹、采集时的原图 hash 或预览响应指纹时，必须重新采集，不能追溯生成绑定。历史结果保持原样。模拟 Clipboard API 拒绝、200% 根字号模拟必须在 method/limitations 中说明，不能被描述成真实系统权限拒绝或浏览器缩放。

最多8份专项 JSON，总计256 KiB，以及12张、每张不超过12 MiB的原始 PNG；超限会报错，不截断或挑选通过记录。索引、结果和原图复制到 Run 的 `verification/`，逐文件保存 hash，并绑定 before/after 原始截图字节；受管理采集在 before 和 after 生成截图时均固化原图 hash，防止事后替换。拒绝路径穿越和符号链接。脚本退出成功但报告缺失、JSON 损坏、PNG 缺失或超限，同样登记为新的缺证版本，使旧通过结论失效。完整仓库指纹不静默截断：单文件超过64 MiB、总输入超过1 GiB，或包含未显式支持的符号链接/子模块时拒绝绑定。独立区域审阅收到对应状态的专项记录，跨区域和小范围单会话收到完整记录；模型必须返回 `verificationRefs` 并引用每张专项原图。正常检查失败或缺证会阻止 pass；辅助记录仍会交给审阅者，但不会自动要求改坏正常布局。专项执行记录不替代视觉审阅或人工判断。

已有符合上述绑定要求的 Run 可以从 `next` 获取补跑命令。已记录启动配置时，Harness 可以在同一源码上启动并收尾本次验证用的预览。此时端口须空闲。命令默认用执行记录中的隔离工作区，其次用连接的仓库。如取证时另行指定了源码目录，可以传入该目录。

```bash
pnpm harness verify --run .harness/runs/RUN_ID --managed true
```

已自行启动与原采集绑定的预览时，可以继续使用原命令：

```bash
pnpm harness verify --run .harness/runs/RUN_ID --config project.json --repo /path/to/retained/worktree
```

运行 `pnpm harness next --run RUN` 查看复核条件。若脚本故障或补充证据缺失，先确认采集后的源码未变，再按原配置补跑受影响的检查。新的专项记录会让旧复核结论失效，原记录保留。正常专项已明确失败时，先处理实际缺陷。修改已采集的源码需要新一轮取证。已做出人工判断的 Run 不再接受补证。

保存人工接受结论前，Harness 会重新检查专项记录、原图和索引。记录被删除或篡改会阻止接受。离线导出只用于查阅历史。

## Disputed visual findings

Keep the original finding and evidence when a review is disputed. Use `status` and `report` to inspect the recorded failure. A failed review cannot be accepted. Record a rejection only if the user chooses it. If the source needs correction, follow [the continuation workflow](#continuing-the-same-task). The [archived counter-evidence case](counter-evidence-review-2026-10-21.md) documents a historical review.

## Strict experience remediation

Projects can explicitly enable the [experience remediation contract](experience-remediation.md). It binds the own execution Skill, AI slop rules and project grid/layout constraints to the existing plan, isolated execution and independent QA. Missing per-rule results, incomplete assigned-state review and altered method evidence cannot be accepted as complete. Legacy runs keep their original contract.

For automatic local positive/negative case collection, explicit admission and historical references in execution plans, see [Experience cases](experience-cases.md).

The operational Skill-to-stage mapping and current-page-first execution order are documented in [Experience orchestration](experience-orchestration.md).

## Continuing the same task

`pnpm harness continue --run PREVIOUS --config NEXT_PROJECT --reason TEXT` creates a fresh review from an explicitly chosen clean checkout and running preview. The config retains the parent project and task. Linked Git worktrees of the same repository are accepted. The child retains a hashed predecessor summary and selected reference texts, increments the maximum three-attempt budget and requires fresh capture, diagnosis, confirmation, implementation and review. Repeating the same continuation is idempotent. Local predecessor artifacts are omitted from public exports. See [the lightweight guide](lightweight.md#continue-a-repair) for the source handoff and limits.


## Task-specific experience orchestration

New lightweight `start` and `continue` reviews use the [audit → design decision → independent experience review](experience-orchestration.md) gates. Older records retain their original policy. For a new review, submit an audit before diagnosis or continue in a new run. Page changes and human acceptance remain separately authorized.

When the user has already authorized repair of one diagnosed finding, call `next --run RUN --authorized-finding FINDING_ID`. Model candidates first require an operator judgment: `finding-assess --run RUN --finding ID --verdict defect|needs-evidence|not-issue --note TEXT --evidence EVIDENCE_ID`. Use actual evidence from that candidate and check normal alternatives and counterevidence. `next` returns this step when missing, then the `repair-scope` command bound to the diagnosis digest. The judgment is not human acceptance or new user approval. Raw measurement candidates remain observations; a `defect` label alone cannot qualify them. `needs-evidence` and `not-issue` decisions block repair, are retained separately from the original diagnosis and appear in reports. If no reportable candidate remains, deliver a diagnostic report without editing. Explicit authored user changes retain their own path. If the underlying evidence changes, reassess the candidates and obtain the current scope before planning. Use ordinary `next` when approval is missing or the proposed change expands the approved scope.

An unchanged, verified complete diagnosis is reused by `model-diagnose` without a new model call. A fresh attempt requires an explicit `--retry-reason` within the recorded budget. Failure preserves the previous valid diagnosis. Once the repair scope is confirmed, start a fresh review to change the diagnosis.

After a batch fails, retry the same run with `--retry-reason TEXT`. With matching originals, methods, task and model runtime, only unfinished batches count toward `--max-model-calls`. Previous attempts still count toward the cumulative budget. Inspect changed inputs before retrying. Uncertain calls require a receipt, and missing usage blocks further calls under a token limit until reconciled. Recover verification faults at the affected stage. Use continuation for immutable capture gaps or changes to product source after capture.

`continue` rejects a parent whose executor started but has not recorded completion. Recover the retained execution or report it as incomplete; creating a child must not bypass that unresolved stage.


## Scoped technical repair checks

The default Run still uses matched captures and independent visual review. Choose a technical criterion at `start` when a narrow defect can be reproduced and verified without a visual judgment. A technical Run records the failure and the result of an already authorized repair. Make the repair in a separate Git worktree of the same repository, then verify its committed candidate.

| Project config `evidencePolicy` | Minimum evidence |
| --- | --- |
| Omitted or `{"kind":"visual"}` | Standard review. Use this for Hero, layout hierarchy, typography, imagery, brand and changes whose visual impact needs assessment. |
| `{"kind":"node-syntax","file":"src/index.mjs"}` | Run Node's syntax check on the same declared JavaScript file before and after. The file is checked without execution. A source-only project config can omit `url`. |
| `{"kind":"button-name","selector":"#save","name":"Save changes"}` | Replay the Capture Plan and check the browser-computed accessible name of one visible button per state. |
| `{"kind":"horizontal-overflow"}` | Replay the Capture Plan and compare document scroll width and viewport width at each matching state and viewport. |

For the two browser checks, configure `capturePlan` with explicit viewports and local URLs, and set `start` to the project's preview command. Leave that port free. Harness starts and stops the preview from the baseline checkout and then from the candidate worktree, using the same configured address, routes and action replay in both phases. A pre-existing server on that port is rejected. The report binds the observed checkout, managed preview and entry-response fingerprint checked around each replay.

```bash
pnpm harness start --config PROJECT.json
pnpm harness verify --run RUN --phase before
# Apply the scoped fix in an isolated worktree and commit it.
pnpm harness verify --run RUN --phase after --repo WORKTREE
pnpm harness report --run RUN
```

The before phase must reproduce the declared failure. The candidate must pass every matching check. `next`, `status` and `report` distinguish technical verification from independent visual QA and human judgment. Technical Runs use `technical-verified` and `visual: not-reviewed`. Browser actions and measurements are retained as JSON. For visual evidence or acceptance, use a visual Run against the actual candidate. A passing overflow check is limited to document overflow and does not establish whether content was clipped or the layout is good.

`report` links the declared requirement to the candidate's Git file delta and the results for each matched state. The file list is the full candidate delta. It does not establish which individual edit caused a runtime result.

## Goal-bound review and measured cost (isolated candidate)

New lightweight start/continue runs adopt task-design-review@2. The visual pre-audit starts with the task and original captures. Use `experience --run RUN --phase context --step record` for the audit schema and its required goal. Repair, design comparison, regression, independent QA and actual human judgment remain separate; old @1 records are not retrospectively upgraded.

Passing independent QA for a newly recorded @2 decision requires a `criterionAssessments` row for each entry of `audit.task.goal.criteria`, including with an external `attest`. Use the criterion's one-based position and cite inspected originals from the same reached route, state and viewport. Cite a specialist check by record ID only when its scope covers one of those states. Cite changed paths from the captured source difference when they support that requirement. A preservation check can leave `changedFiles` empty. Narrow source-bound captures retain this file inventory without running design-system extraction. The complete file inventory supports up to 50,000 input files within an 8 MiB artifact. Above those limits, the source-bound capture retains the complete repository digest and reports file-level comparison as unavailable. `report` shows each criterion's evidence and result alongside the separate execution and human judgment records. Old decisions and reviews remain readable, and absent criterion evidence is shown explicitly.

Use `model-review --run RUN --preflight-only true` with the intended agent and model to check originals, visual input and planned calls without a model turn. Unknown or unsupported image input keeps the originals local and reserves no calls. See [model capability settings](../skills/happyhands/references/agent-adapters.md). New @2 execution requires a chosen call ceiling (`--max-model-calls N` or persisted `maxCalls`). If the Run has no persisted call ceiling, `next` gives both the free preflight command and the review command with a call-limit placeholder. Use the preflight estimate to choose an explicit ceiling. `--model MODEL --resume-review true` enables same-run bound raw-batch recovery. Known failed-call retries require a reason; uncertain execution requires receipt reconciliation. A live pending owner cannot be declared not-started to free spending.

`review-costs --run RUN` reports native visual-review usage; `review-budget --run RUN --input POLICY.json --reason TEXT` changes policy without resetting costs. POLICY accepts maxCalls, maxInputTokens, maxOutputTokens. Call ceilings use atomic reservations. Token thresholds stop the next call after observed usage; they are not hard per-call limits or a complete external-agent bill. `review-normalize` performs only validated reference conversions and never supplies semantic review or human acceptance.

Complete original coverage, existing source binding, accepted-parent incremental conditions, historical failures, continuation attempt budgets and final human judgment remain required. Synthetic protocol tests do not prove design improvement or real model-cost savings.
