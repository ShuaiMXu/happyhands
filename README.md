<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/happyhands-logo-paper.png">
    <img src="public/brand/happyhands-logo-ink.png" alt="HappyHands" width="340">
  </picture>
</p>

<h3 align="center">UI review and product experience improvements for coding agents.</h3>

<p align="center">Capture real pages, diagnose what actually breaks the task, fix it in an isolated worktree, and judge the result on before/after evidence.</p>

<p align="center">
  <a href="https://happyhands.cc"><img alt="Website" src="https://img.shields.io/badge/website-happyhands.cc-202020?style=flat"></a>
  <a href="https://github.com/ShuaiMXu/happyhands/releases/tag/v1.1.2"><img alt="v1.1.2" src="https://img.shields.io/badge/release-v1.1.2-F79B60?style=flat"></a>
  <a href="https://github.com/ShuaiMXu/happyhands/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/ShuaiMXu/happyhands?style=flat&amp;label=Stars&amp;color=202020"></a>
  <a href="docs/harness.md"><img alt="Harness guide" src="https://img.shields.io/badge/docs-Harness_guide-202020?style=flat"></a>
</p>

<p align="center">
  <a href="#install">Install</a> · <a href="#how-it-works">How it works</a> · <a href="#use-your-coding-agent">Your agent</a> · <a href="#scope-and-limits">Limits</a> · <a href="https://happyhands.cc">Website</a> · <a href="README.zh-CN.md">简体中文</a>
</p>

HappyHands is a local CLI and Skill for coding agents. Give it a working preview and one user task. It captures the relevant states in Chrome or Edge, checks potential issues against the evidence and writes a report you can open in a browser. If you authorize a repair, the agent edits an isolated Git worktree and a separate reviewer compares the results. You decide whether to accept the change.

## Install

From the product repository you want reviewed, with Node.js 22.15+ and npm:

```sh
npx --yes --package=https://github.com/ShuaiMXu/happyhands/releases/download/v1.1.2/happyhands-lite-1.1.2.tgz happyhands install
```

This installs the lightweight Skill — runtime, pinned methods and eight runtime dependencies — into your Codex user Skill directory (`~/.codex/skills/happyhands`, or under `CODEX_HOME`) and never overwrites an existing install. Add `--agent claude-code`, `--agent dsh` (`~/.agents/skills`), or `--scope project` (`.agents/skills/happyhands`) for another discovery path. Then ask your agent to use `$happyhands` with the preview URL and one user task. Details: [lightweight guide](docs/lightweight.md) · [release notes](https://github.com/ShuaiMXu/happyhands/releases/tag/v1.1.2) · [CLI reference](docs/harness.md).

You also need Git, an installed Chrome or Edge, and model access for the screenshot-aware steps — a signed-in Codex CLI, `--agent claude-code`, or an API configured through `HAPPYHANDS_API_*`. Installing the Skill does not by itself verify a repair; the run has to pass its own gates.

## How it works

1. **Inspect.** Capture the task on desktop and phone. Use `next` to see what evidence or decision the run needs. If the diagnosis finds no supported defect and you have no requested change, finish with a report.
2. **Repair.** Authorize a specific scope. The agent records the design decision, plans the edit and works in a separate Git worktree. New interfaces without a baseline require [Foundation approval](docs/harness.md) first.
3. **Decide.** Capture the same states again, run the applicable checks and obtain independent visual review. Open `report.html` to compare the originals, failures and remaining gaps. Record your decision with `judge`. Acceptance leaves publishing, merging and deployment to you.

### What supports a finding

A reported defect needs a reproducible observation, a specific explanation of what is wrong, and a pointer to the skill snapshot it violates; the Harness checks the cited section, line and quotation. General advice and aesthetic preference do not enter the automatic repair list. An enhancement you asked for is recorded as a user request, not relabelled as an observed defect.

Repairs follow the product's own design sources and approved rules. Original screenshots, earlier failures and excluded suggestions stay in the record, even when new evidence changes the conclusion. See the [finding admission policy](docs/finding-admission-policy.md) and the [HappyClaw counter-evidence case](docs/counter-evidence-review-2026-10-21.md).

## Use your coding agent

Any AI CLI can operate the Harness if it has local terminal, repository and browser access. `harness execute` launches a registered adapter, or with `--agent self` prepares the isolated worktree for the operating agent to edit and records the result through `execute-finish`. Codex is the default adapter.

| Tool | Current role |
| --- | --- |
| Codex CLI | Default implementation adapter; built-in screenshot-aware diagnosis and review. |
| Claude Code | Implementation adapter and read-only diagnosis/review adapter (`--agent claude-code`); `--bare` is added only when `ANTHROPIC_API_KEY` is set. |
| Any other CLI | Declare it in `~/.happyhands/agents.json` (argv template, image flag, boundary statements) and use it for `execute`, `model-diagnose` and `model-review`. See [agent adapters](skills/happyhands/references/agent-adapters.md). |
| Cursor, Kimi Code, WorkBuddy | Drive the loop with `next` and edit with `--agent self`, or declare an adapter as above. |
| DeepSeek Harness | Installs with `install --agent dsh`; edits with `--agent self`, which still leaves an execution record. Screenshot review needs a vision model — [DSH workflow](docs/dsh.md). |

`harness agents` lists what is registered. `--command PATH` only moves an adapter's binary, not its protocol. Changes made outside the Harness have no execution record and must be identified separately during review.

## Scope and limits

HappyHands is **free and open source** (MIT). Coverage follows the capture plan and the checks that actually ran. Untested pages and interactions remain unreviewed. Model and CLI services may need their own accounts or paid plans.

The installed Skill stores runs in `~/.happyhands/runs` by default. The source CLI uses `.harness/runs`. Use `--out` when creating a run to choose another directory. Model-assisted steps send selected context and images to the configured service. Reports can embed original screenshots. Inspect them before sharing. See [local data and execution](docs/local-workbench.md) and [open gaps](docs/remaining-work-2026-11-12.zh-CN.md).

<details>
<summary>Release history and what has been verified</summary>

v1.1.2 is the current regular release; [v1.0.0](https://github.com/ShuaiMXu/happyhands/releases/tag/v1.0.0) and [Alpha.4](https://github.com/ShuaiMXu/happyhands/releases/tag/v0.1.0-alpha.4) remain downloadable. Upgrades use a separate `--destination PATH` and keep the existing installation.

Each release states its own verification in its notes. In short: historical real-product cases ran on macOS with Chrome and Codex; v1.0.0's archive passed a public-download Windows cold install; engineering CI covers Ubuntu and Windows on Node 22 and 24. Still open: full real-product workflows on Windows/Ubuntu, complete Claude-only or DSH-only loops, new-user onboarding, cross-model quality comparison, a real `claude-code` model review, and live Anthropic/OpenAI calls (the API adapters are covered by mock servers). Video review additionally needs explicitly available FFmpeg/FFprobe and an actual full audiovisual review.

</details>

## Run from source

For changes since the published release, use the source CLI with Git, Node.js **22.15+**, pnpm **11.19** and Chrome or Edge. Start the product's preview separately. Substitute its repository path, URL and task below.

```sh
git clone https://github.com/ShuaiMXu/happyhands.git
cd happyhands
pnpm install --frozen-lockfile
pnpm harness quickstart --repo /path/to/product --url http://127.0.0.1:3000/ --task "Find the next renewal date"
```

`quickstart` captures the initial page on desktop and phone. For menus, error recovery or other interactions, use [a capture plan](docs/harness.md). Replace `RUN` with the printed run directory. Follow `next` between stages. To see the evidence collected so far, use `report` and open the HTML file it prints.

```sh
pnpm harness next --run RUN
pnpm harness report --run RUN
```

## Design resources

[happyhands.cc](https://happyhands.cc) publishes Design.md references, design systems and components. The lightweight entry can search those indexes and freeze the selected documents into the run — including explicitly chosen HTTPS Markdown/CSS/JSON and GitHub document links. Selecting a reference does not install a component or approve a new design system; check its source, usage and licensing first.

<details>
<summary>Star growth</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/star-history-dark.svg">
  <img src="assets/readme/star-history-light.svg" width="100%" alt="HappyHands cumulative GitHub star growth, with the weekly trend and snapshot date">
</picture>

GitHub star history grouped by calendar week, including the open week. The chart is a dated snapshot, not the live count above. GitHub Actions refreshes it daily. Run `node scripts/update-star-history.mjs` with GitHub CLI signed in to refresh locally; API or coverage errors retain the previous assets.

</details>

## Development

```sh
pnpm design:check    # verify pinned design methods and documentation links
pnpm test            # unit and integration tests
pnpm test:browser    # CLI browser checks
pnpm regression      # versioned release cases
pnpm build           # build the lightweight Skill
```

The CLI starts in `scripts/harness.mjs`. Capture, execution and run storage live in `packages/harness-core/`. The public site is maintained separately in [happyhands-site](https://github.com/ShuaiMXu/happyhands-site). See [AGENTS.md](AGENTS.md) and the [architecture](docs/architecture.md) before contributing.

## Project links

[Website](https://happyhands.cc) · [Harness guide](docs/harness.md) · [Roadmap](docs/next-steps.md) · [Issues](https://github.com/ShuaiMXu/happyhands/issues) · [Star history](https://www.star-history.com/?repos=ShuaiMXu%2Fhappyhands&type=date) · [Forks](https://github.com/ShuaiMXu/happyhands/forks)

Original HappyHands source is licensed under MIT. Bundled third-party code and dependencies keep their own licenses. See [third-party notices](THIRD_PARTY_NOTICES.md).
