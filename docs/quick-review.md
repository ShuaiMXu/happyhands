# Quick review and scoped verification

For a local UI question, first try `happyhands ui --url URL` from the current package. Add `--target CSS` for component geometry and styles, or `--trigger CSS` to open a safe local modal and check focus, keyboard return and image fit. Repeat once with `--before DIRECTORY` after an authorized change. This path uses no Git history or models. Use the following commands when you need a source-bound read-only record that can enter the full workflow.

Start with the user's task and a running preview in a Git repository. For an installed Skill replace `pnpm harness` with `node <skill-directory>/bin/happyhands.mjs`. No model configuration or repair authorization is required for this command.

```sh
pnpm harness quick-review --repo ../app --url http://127.0.0.1:4321/setup --task "Does the command block make the whole page scroll sideways?"
```

The command captures desktop and phone originals, prints JSON and creates an offline HTML report. Open the returned `report` path. The `run` and hash-named `record` remain local. It uses `HAPPYHANDS_RUNS_DIR` or `~/.happyhands/runs` by default. Use `--out DIRECTORY` outside the target checkout for another location. Chrome is the default. Edge users can add `--browser msedge`.

## Interpret the answer

The built-in check measures horizontal layout in the reached states. The output says `scope: horizontal-layout`. A successful command only means a report was produced.

- `not-issue` means the document fits in the sampled viewport. A horizontally scrollable code block can be appropriate.
- `defect` records observed page overflow with text or a control crossing the edge outside a local scroller. Inspect the original and reproduce the impact before proposing a fix.
- `needs-evidence` identifies missing or conflicting evidence, including an unreachable planned state, a missing original or excess width without observed task content crossing the edge.

Each result records how to reproduce the observation, the affected state, the impact where established, and untested behavior. The quick result cannot admit a formal defect, authorize an edit or certify product quality. A normal result for horizontal layout says nothing about an untested form, keyboard action or recovery flow. Use the original actions and user context to assess those.

## Review another task

For an interactive task, capture the relevant states with a [Capture Plan](harness.md) using `capture --phase before --bind-evidence true`. Reuse that run without recapturing or calling a model.

```sh
pnpm harness quick-review --run RUN
pnpm harness quick-review --run RUN --input assessment.json
```

The second command records the operator's assessment of the task independently of the horizontal check. Inspect original images and action records first. Replace all example details with actual evidence from the run.

```json
{
  "verdict": "needs-evidence",
  "observation": "Only the initial setup page was captured.",
  "expected": "The copy button confirms success.",
  "impact": "I could not verify that users can tell when copying succeeded.",
  "reproduction": ["Open setup", "Locate the copy button"],
  "alternativesChecked": "No post-click state was supplied.",
  "untested": ["Clicking Copy", "Clipboard permission denied"],
  "screenshotRefs": ["before/page--desktop.png", "before/page--phone.png"]
}
```

Use `defect`, `not-issue` or `needs-evidence`. Cite actual original paths. A no-issue task assessment requires every planned state. A missing state keeps the overall result inconclusive. A conflicting conclusion must be resolved separately. The operator alone is responsible for truthful observation and interpretation.

## From review to repair

The quick command ends with no edit action. To investigate a formal finding, retain the baseline and follow the [audit and diagnosis workflow](harness.md). A read-only audit accepts a goal like this.

```json
{
  "version": "design-goal@1",
  "kind": "review",
  "requestQuote": "Check the installation label",
  "criteria": ["Does the label describe the action?"]
}
```

Use a verbatim excerpt from the actual request. `task.scope` and `task.outOfScope` describe the investigation. Omit `allowedChanges`. A review goal carries no editing authority. After diagnosis, `next` proposes delivery of the report and then stops, including when the diagnosis has candidates.

If the user later authorizes a specific repair, assess that diagnosis candidate under [the admission policy](finding-admission-policy.md). Keep unsupported measurements and excluded candidates outside repairs. Use `next --run RUN --authorized-finding ID` to get the current diagnosis-bound command, then supply the user's actual authorization.

```sh
pnpm harness repair-scope --run RUN --finding ID --authorization "Only change the setup label from Download now to Install"
```

For reviews started read-only, batch approval and `confirm --verdict supported` cannot substitute for a single explicit authorization. A recorded scope is an operator assertion. It does not establish that the observed behavior was a defect or that the user accepted a later change.

## Which checks run

For a verified local substitution, include these properties in the design decision alongside its existing fields.

```json
{
  "repairImpact": "local",
  "targetedChange": {"kind": "copy", "from": "Download now", "to": "Install"}
}
```

Use `kind: link` for an exact raw `href` change. State the actual component and its consumers. For a shared component, cross-page flow, data write, conflicting evidence or unknown impact, set `risk` to `shared`, `cross-page`, `write`, `conflict` or `unknown`. The planner also checks for multiple consumers, multiple authorized candidates, ambiguous substitutions, affected pages and missing baseline states. Uncertain scope defaults to full verification. Expanding the checks never authorizes broader changes.

After `plan`, inspect `next` for `repairRoute`, including why it was chosen and which pages, languages and states it covers. Follow the regular isolated execution and matched capture steps. For targeted cases, `evaluate` compares the exact rendered value and corresponding route, language, configuration and actions. Other captured states remain regression controls. The report lists checks, outcomes, limitations and reasons for skips. A failed or mismatched replay blocks acceptance. A link comparison checks the sampled href without visiting it. Use a separately authorized browser check to verify its destination. Preserve configured checks, independent review, and the user's final decision.
