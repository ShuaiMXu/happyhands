<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/happyhands-logo-paper.png">
    <img src="public/brand/happyhands-logo-ink.png" alt="HappyHands" width="340">
  </picture>
</p>

<h3 align="center">Help your coding agent find where users get stuck</h3>

<p align="center">Review a real UI locally. Start with a preview URL and one task, then use the screenshots to decide what to fix.</p>

<p align="center">
  <a href="https://happyhands.cc"><img alt="Website" src="https://img.shields.io/badge/website-happyhands.cc-202020?style=flat"></a>
  <a href="https://github.com/ShuaiMXu/happyhands/releases/tag/v1.1.2"><img alt="v1.1.2" src="https://img.shields.io/badge/release-v1.1.2-F79B60?style=flat"></a>
  <a href="https://github.com/ShuaiMXu/happyhands/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/ShuaiMXu/happyhands?style=flat&amp;label=Stars&amp;color=202020"></a>
</p>

<p align="center">
  <a href="#install">Install</a> · <a href="#your-first-review">First review</a> · <a href="#use-your-coding-agent">Agents</a> · <a href="README.zh-CN.md">简体中文</a>
</p>

https://github.com/user-attachments/assets/19607c8f-3fb4-4db5-826e-ff664980dbce

<sub>HappyHands in 37 seconds · Design references, light and dark previews, and mobile layout checks. Includes footage of the earlier workbench.</sub>

**[Case study from our setup page](https://github.com/ShuaiMXu/happyhands-site/pull/73)** · A missing-folder error stayed on screen after the user entered a valid path. After the fix, the error cleared and keyboard users could Tab to the next action.

## Install

### Local candidate 1.2.0-rc.6

**Start with one UI check.** Supply a local preview, Node 22.15+ and Chrome or add `--browser msedge`. From the UI archive directory, replace the URL and optional selector.

```sh
npx --yes --package=./happyhands-ui-1.2.0-rc.6.tgz happyhands ui --url http://127.0.0.1:3000/ --target "#gallery"
```

Open the returned `report.html` to inspect desktop and phone images. For a safe local dialog, replace `--target "#gallery"` with `--trigger "#open-photo" --dialog "#reader" --image "figure img"`. The check opens the dialog twice to test Escape, the close button, focus return and image fit. Never choose a control that writes data or confirms an external action.

For a shadcn/ui project, add `--project ./app --component dialog` to check `components.json`, UI aliases and local component candidates. Use `--component @shadcn/dialog` only in a trusted project to allow a missing component lookup via its installed [official registry SDK](https://ui.shadcn.com/docs/registry/api-reference). This loads project code and can request the item name and style online. The CLI never installs components. Confirm actual imports and theme files. Expand the report to compare dialog parts separately from the trigger.

For an inspection, stop here. For a user-authorized edit, change the smallest relevant component in the project and repeat once with the same arguments plus `--before FIRST_DIRECTORY`. The UI command makes no source changes or model calls. A measured pass covers the named checks only.

To install this Skill, run `npx --yes --package=./happyhands-ui-1.2.0-rc.6.tgz happyhands install --destination ./happyhands-ui`. For shared controls, writes, historical runs or independent review, use the full `happyhands-lite` distribution and its [workflow](docs/harness.md).

<details><summary>Optional full installation</summary>

```sh
npx --yes --package=./happyhands-lite-1.2.0-rc.6.tgz happyhands install --destination ./happyhands-full
```

</details>

### Published stable release 1.1.2

Run this in the product repository with Node.js 22.15+ and npm. By default, the lightweight Skill installs for your Codex user account.

```sh
npx --yes --package=https://github.com/ShuaiMXu/happyhands/releases/download/v1.1.2/happyhands-lite-1.1.2.tgz happyhands install
```

To upgrade, append `--destination PATH` to install in a fresh directory. Check the new copy before switching. Your existing installation stays in place.

[Installation guide](docs/lightweight.md) · [Run from source](#run-from-source) · [v1.1.2 release notes](https://github.com/ShuaiMXu/happyhands/releases/tag/v1.1.2)

## Your first review

Start your product preview. You’ll need Git, Chrome or Edge, and a model that can read screenshots. Version 1.1.2 retired the workbench and its local server. Existing reviews stay on disk.

Replace the URL and task below with yours, then paste the request into your coding agent.

```text
Use $happyhands to review the project settings page at http://127.0.0.1:3000/.
Using only the keyboard, try to continue with the project folder blank.
Enter a valid path. Does the error clear? Can I continue?
Try desktop and phone widths. List the steps and anything you couldn't test.
Show the original screenshots and the path to report.html. Don't edit the code yet.
```

Open `report.html` in a browser. If the review confirms the stale error, you can authorize just that fix.

```text
Fix only the stale error after a valid folder is entered. Reuse the form components.
Work in an isolated Git worktree and repeat the same steps. Show me the before
and after screenshots, test results and independent review.
Leave acceptance to me. Don't commit, merge or deploy.
```

<details>
<summary>Already installed the Skill? Check progress and open the report</summary>

Use the installer’s `command` as the prefix. These examples assume the default Codex path on macOS or Linux. Replace `RUN` with the run directory from your agent.

```sh
node ~/.codex/skills/happyhands/bin/happyhands.mjs next --run "RUN"
node ~/.codex/skills/happyhands/bin/happyhands.mjs report --run "RUN"
```

</details>

## How it works

- **Check the finding.** A defect needs reproducible steps, an explanation of the impact on the task, and a specific review criterion. HappyHands keeps preferences and feature requests separate from observed defects. If the evidence supports no defect and you requested no change, the review ends with a report.
- **Use the project’s design system.** Once you confirm the scope, the agent follows your components, tokens and approved rules. You can select Design.md files, design systems and components from [happyhands.cc](https://happyhands.cc) as references. Selecting one leaves your dependencies unchanged.
- **Compare the results.** An independent reviewer checks the same steps at the same viewport sizes. The report retains failures and missing evidence. You decide whether to accept or reject the change. The `judge` command records your decision.

[Finding criteria](docs/finding-admission-policy.md) · [Export a before/after comparison](docs/harness.md#export-a-pixel-preserving-comparison) · [Workflow and CLI guide](docs/harness.md)

## Use your coding agent

| Tool | Setup and use |
| --- | --- |
| Codex CLI | The default path is `~/.codex/skills/happyhands`. If you set `CODEX_HOME`, look under its `skills/happyhands` directory. |
| Claude Code | Append `--agent claude-code` at install time. You can also select this adapter separately for edits, diagnosis or review. |
| DeepSeek Harness | Install with `--agent dsh`. Use `--agent self` for edits and a vision model for screenshot review. See the [DSH guide](docs/dsh.md). |
| Cursor, Kimi Code, WorkBuddy and others | With terminal, repository and browser access, follow `next`, edit with `--agent self` and record the result with `execute-finish`. You can also [register an adapter](skills/happyhands/references/agent-adapters.md). |

For screenshot diagnosis and review, use a signed-in Codex CLI, Claude Code or a [configured vision API](skills/happyhands/references/agent-adapters.md). Choose a reviewer independent of the editing session.

For a project installation, append `--scope project`. Codex and DSH use `.agents/skills/happyhands`. Claude Code uses `.claude/skills/happyhands`. If your agent can’t find the Skill, point it to `SKILL.md` under the `directory` printed by the installer.

## Scope and limits

**Data and costs** · The Skill stores runs in `~/.happyhands/runs` by default. The source CLI uses `.harness/runs`. Model steps send selected screenshots and context to your configured service and may incur charges. Reports can embed original screenshots. Check for sensitive data before sharing. [Local data and execution](docs/local-workbench.md)

**Avoid repeat calls** · Add `--preflight-only true` to `model-review` to check images and planned calls without calling the model. After an interrupted diagnosis, you can [retry unfinished batches](docs/harness.md#task-specific-experience-orchestration) in the same run if the originals, methods, task and model environment still match.

**Coverage** · The v1.1.2 installer was tested on Windows, Ubuntu and macOS. Regression tests used simulated model responses, so they provide no live cost measurement. Phone-width captures use a browser viewport. Physical devices and any interactions you didn’t exercise remain unverified. [What still needs testing](docs/next-steps.md)

## Run from source

Use Git, Node.js 22.15+ and pnpm 11.19.0. Start your product preview separately, then substitute your repository path, URL and task.

```sh
git clone https://github.com/ShuaiMXu/happyhands.git
cd happyhands
pnpm install --frozen-lockfile
pnpm harness quickstart --repo "/path/to/product" --url http://127.0.0.1:3000/ --task "Find the field for the project folder"
```

`quickstart` captures the initial page at desktop and phone widths. For Edge, add `--browser msedge`. Check that `capture.status` is `captured`, then replace `RUN` below with the path in `run`.

```sh
pnpm harness next --run "RUN"
pnpm harness report --run "RUN"
```

`next` lists the next steps. `report` generates an HTML report of the evidence so far. Diagnosis is still pending at this stage. To test the error and recovery in the first example, include those actions in a [capture plan](docs/harness.md).

## Development

```sh
pnpm design:check    # verify design methods and documentation links
pnpm test            # unit and integration tests
pnpm test:browser    # browser checks
pnpm regression      # release regression cases
pnpm build           # build the lightweight Skill
```

[Contributor guide](AGENTS.md) · [Architecture](docs/architecture.md) · [Website repository](https://github.com/ShuaiMXu/happyhands-site) · [Issues](https://github.com/ShuaiMXu/happyhands/issues)

<details>
<summary>Star growth</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/star-history-dark.svg">
  <img src="assets/readme/star-history-light.svg" width="100%" alt="HappyHands cumulative GitHub star growth, weekly trend and snapshot date">
</picture>

GitHub Actions refreshes this weekly chart daily. The badge at the top shows the live count.

</details>

Original HappyHands source is [MIT licensed](LICENSE). Bundled third-party code and dependencies retain their own licenses. See [third-party notices](THIRD_PARTY_NOTICES.md).
