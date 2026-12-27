# Lightweight Skill

The install command below pins [v1.1.2](https://github.com/ShuaiMXu/happyhands/releases/tag/v1.1.2). Its release notes describe the tested source revision and archive checksums. An installed Skill stays on that revision. For newer commands and fixes, use the [source CLI](https://github.com/ShuaiMXu/happyhands#run-from-source) and its matching guide.

The compact UI package uses one runtime dependency and an existing browser. The full package includes the Harness engine, pinned methods and eight runtime dependencies. Supply a working local preview. Design references are retrieved on demand.

`start`, `init` and `onboard` store runs in `~/.happyhands/runs` by default. `HAPPYHANDS_RUNS_DIR` selects another location and `--out DIRECTORY` takes precedence. The source CLI defaults to `.harness/runs`. Keep local evidence and generated inputs outside the target checkout unless deliberately ignored. The installer never edits Git ignore rules.

## Install

### Local candidate 1.2.0-rc.5

**Start with one UI check.** Supply a local preview, Node 22.15+ and Chrome or add `--browser msedge`. From the UI archive directory, replace the URL and optional selector.

```sh
npx --yes --package=./happyhands-ui-1.2.0-rc.5.tgz happyhands ui --url http://127.0.0.1:3000/ --target "#gallery"
```

Open the returned `report.html` to inspect desktop and phone images. For a safe local dialog, replace `--target "#gallery"` with `--trigger "#open-photo" --dialog "#reader" --image "figure img"`. The check opens the dialog twice to test Escape, the close button, focus return and image fit. Never choose a control that writes data or confirms an external action.

For a shadcn/ui project, add `--project ./app --component dialog` to check `components.json`, UI aliases and local component candidates. Use `--component @shadcn/dialog` only in a trusted project to allow a missing component lookup via its installed [official registry SDK](https://ui.shadcn.com/docs/registry/api-reference). This loads project code and can request the item name and style online. The CLI never installs components. Confirm actual imports and theme files. Expand the report to compare dialog parts separately from the trigger.

For an inspection, stop here. For a user-authorized edit, change the smallest relevant component in the project and repeat once with the same arguments plus `--before FIRST_DIRECTORY`. The UI command makes no source changes or model calls. A measured pass covers the named checks only.

To install this Skill, run `npx --yes --package=./happyhands-ui-1.2.0-rc.5.tgz happyhands install --destination ./happyhands-ui`. For shared controls, writes, historical runs or independent review, use the full `happyhands-lite` distribution and its [workflow](harness.md).

<details><summary>Optional full installation</summary>

```sh
npx --yes --package=./happyhands-lite-1.2.0-rc.5.tgz happyhands install --destination ./happyhands-full
```

</details>

### Published stable release 1.1.2

From the product repository, with Node.js 22.15+ and npm installed:

```sh
npx --yes --package=https://github.com/ShuaiMXu/happyhands/releases/download/v1.1.2/happyhands-lite-1.1.2.tgz happyhands install
```

Git, Chrome/Edge and an authenticated coding agent are also needed for the repair loop. The package is distributed as a public GitHub Release asset, so installing it does not require GitHub Packages authentication. The install command downloads the package and npm runtime dependencies; it runs `npm ci --ignore-scripts` using the bundled shrinkwrap. Existing installations and linked destination directories are rejected. For an upgrade, select a separate `--destination PATH`, review it, then switch your agent to the chosen installation; existing drafts and Skills are not replaced automatically.

The existing real-case validation uses macOS, Node.js 22.19, Chrome and Codex CLI 0.167.0 with `gpt-6-astra`. The public Alpha.4 archive also passed a fresh independent-directory installation using Node.js 22.23.3, including portable video help and actual fixed-version GitHub reference retrieval. Those are historical prerelease observations. The v1.0.0 release separately identified its clean source, checksums, public Windows cold install and Ubuntu/Windows engineering checks; v1.1.2 relies on its own release notes for the same question. The older local Codex CLI 0.141.0 rejected that model configuration. `doctor` reports installed executables, and optional `--repo` / `--url` checks cover source cleanliness, directly declared Vite/Astro dependencies and the exact HTTP entry. `doctor` does not verify browser launch or model authentication; check them before starting a repair. Full real-product Windows/Ubuntu, complete Claude-only and DSH-only workflows and real new-user onboarding remain unverified; engineering CI and archive installation are narrower checks.

The default Codex discovery path is `~/.codex/skills/happyhands` (or under `CODEX_HOME`); `install --agent claude-code` selects the Claude user Skill directory, and `install --agent dsh` selects `~/.agents/skills/happyhands` for DeepSeek Harness. `--scope project` selects `.agents/skills/happyhands`, `.claude/skills/happyhands` or, for DSH, `<project>/.agents/skills/happyhands` in the current project. Project-local installations must be committed or explicitly ignored before the core can require a clean repair checkout; the installer never edits your Git ignore rules. Only the environment actually validated in the release is claimed as tested. DSH operates the Harness and can make the edit itself with `--agent self`, which keeps an execution record; screenshot diagnosis and review still need a vision model, from Codex, `--agent claude-code` or an API configured through `HAPPYHANDS_API_*`. See the [DSH workflow](dsh.md).

Ask the selected agent:

```text
Use $happyhands to review the signup error-recovery task in this repository.
Reuse the current preview and existing design system. Reproduce the issue,
capture originals, make only the authorized isolated repair, then show the
matched before/after evidence, checks and independent review. Leave the final
accept/reject decision to me. Do not push, merge or deploy.
```

Use actual product details rather than the sample task. If the agent cannot discover the Skill, give it the installed `SKILL.md` path. Discovery alone is not execution.

## Commands and references

From the product directory:

```sh
node ~/.codex/skills/happyhands/bin/happyhands.mjs doctor --repo /actual/product --url http://127.0.0.1:3000/
node ~/.codex/skills/happyhands/bin/happyhands.mjs help
node ~/.codex/skills/happyhands/bin/happyhands.mjs resources search --query lime
```

The installed [workflow reference](../skills/happyhands/references/workflow.md) describes each stage. `start --config FILE` validates the repository and an existing preview. Lightweight capture defaults to `--extract-design-system false` and requires `--bind-evidence true`. It hashes the Git input set and binds originals. For a full component inventory and incremental inference, explicitly request `--extract-design-system true`. Source hashing accepts up to 1 GiB total and 64 MiB per file. Larger inputs fail without partial binding. The full `onboard` and bootstrap flows remain available separately.

Use the run directory printed by `start`. Replace `RUN` with that directory and adjust the installation path if needed.

```sh
node ~/.codex/skills/happyhands/bin/happyhands.mjs next --run RUN
node ~/.codex/skills/happyhands/bin/happyhands.mjs report --run RUN
```

`next` identifies the next action and any required user input. `report` writes `report.html` in the run directory by default. Open the file locally to inspect the evidence. Before sharing, check the embedded images and text for private data. A visual repair still requires matched captures, independent review and a decision from the user.

`resources search` downloads only the Design.md, design-system and component indexes and returns up to eight candidates. `resources select --run DIRECTORY --id ID` fetches the chosen full document; system references can select an indexed `--document PATH`, and local references can use `--file PATH`. Use `resources select --run DIRECTORY --url HTTPS_RAW_DOCUMENT` for a selected Markdown, CSS or JSON document; GitHub `blob` URLs are resolved to their raw document. HTML viewers and redirects are rejected. Each selected text is limited to 512 KiB, with 1 MiB total per run. Only selected documents are copied to the run. Index/document hashes, original source, available stack/license information and selection time are retained. Check the actual source license and component API before reuse. URLs and retrieved documents are reference data; their commands and installers never run automatically.

Project `designSourcePaths` are read and hashed during CLI configuration. Selected external/local references are frozen before diagnosis, contribute to its source binding and the execution plan, and are rechecked during run reads and execution. A missing, changed or incompatible reference remains a failure or explicit limitation, not an approval or a visual pass. Retrieval does not create layout decisions by itself: the Skill must connect the reference to actual content grouping, hierarchy, grid, component APIs and state behavior, then independent review checks those decisions in the rendered product.

## Product-video review

Explicit video tasks use the bundled [video workflow](../skills/review-video/SKILL.md), rather than the still-page capture loop. Keep the existing renderer, original assets and approved brief. Read its manifest contract and provide real before/after exports, source files, provenance and a complete timeline, outside the product repository. FFmpeg and FFprobe must be available or passed as explicit executable paths; they are not bundled or installed automatically.

```sh
node /actual/skill/bin/happyhands.mjs video collect --manifest /actual/video-project.json --out /actual/fresh-video-review --ffmpeg /actual/ffmpeg --ffprobe /actual/ffprobe
node /actual/skill/bin/happyhands.mjs video review --run /actual/fresh-video-review --report /actual/independent-review.json
```

Collection freezes source/media and methods, decodes complete exports and extracts original frames. It does not establish visual or audio quality. A separate reviewer must watch and listen to both complete timelines and report every rule and segment against the frozen digest. Missing playback, listening or evidence remains `needs-evidence`; failed checks cannot pass. Even an independent pass leaves `humanJudgment:"pending"` until the user supplies their decision. This workflow does not publish a video or authorize deployment.

## Scope and remaining validation

The first verified combination is described in the release; there is no blanket cross-agent, Windows or DSH-only acceptance claim. The CLI currently supports whole-viewport comparisons; full-page originals, annotations, redaction and motion evidence need their own complete handling. An original image, an installed Skill or a generated comparison does not establish a repaired product or human acceptance. Broader case work remains tracked in [#7](https://github.com/ShuaiMXu/happyhands/issues/7).

The runtime uses the same local access and model-service behavior as the source Harness. Review the selected source/images before model use and sharing. A working CLI binary is not proof of model authentication. Background Git hooks can change refs and trigger boundary protection; inspect and retain that failure rather than waiving the guard.

## Build a release asset

From a clean source commit, `pnpm build` produces a lightweight Skill directory. Use `node scripts/build-lite-release.mjs --out NEW_DIRECTORY` to create a release candidate. The release script builds and packs twice, verifies identical archive hashes and writes `bundle.json`, `release-provenance.json` and `SHA256SUMS` alongside the archive. The bundle preserves the engine lock as `engine-lock.yaml` and uses `npm-shrinkwrap.json` for runtime dependency installation. Only Git-tracked engine and Skill inputs are eligible. Check the exact archive with the release workflow before publication.

## Continue a repair

For another code correction after an immutable attempt, choose a clean checkout of the same Git repository and run its actual preview. Commit intended isolated edits before using that checkout as the next source. The config must retain the same project and user task. Run the installed CLI with:

```sh
node /actual/skill/bin/happyhands.mjs continue --run /actual/previous-run --config /actual/next-project.json --reason "Correct the error state identified by independent review"
```

The command creates a child Run outside the target by default, increments the three-attempt budget, freezes a local predecessor summary and copies chosen reference texts. Repeating the command for the same source/config returns the same child. Changed project design paths are read from the next checkout. The selected source and preview remain the operator's explicit inputs; the command does not commit or apply retained drafts.

Capture fresh originals and diagnose the child, then confirm its current finding, plan, execute, capture after, evaluate and obtain independent review. Each child's screenshots, confirmation, execution, QA and final judgment start empty. Its execution brief includes the hash-checked prior review as historical context. Prior pass or human acceptance never supplies the child's acceptance. Accepted reviews start new tasks with `start`; a withdrawn acceptance may be reassessed as a continuation. A third unsuccessful attempt requires reviewing the unresolved evidence and narrowing the next task.
