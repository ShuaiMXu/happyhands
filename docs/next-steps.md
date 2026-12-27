# HappyHands roadmap

The [CLI](harness.md) and [lightweight Skill](lightweight.md) support local capture, diagnosis, scoped repairs in isolated Git worktrees, HTML reports and independent review. The user decides whether to accept a visual repair. The [public website](https://github.com/ShuaiMXu/happyhands-site) has its own release cycle.

## Current priorities

See the [1.2.0-rc.5 fixes and remaining checks](verification/candidate-1.2.0-rc.5.zh-CN.md). [Quick review](quick-review.md) is available for read-only assessments.

- [Validate the product review loop with new users](https://github.com/ShuaiMXu/happyhands/issues/7). Follow a real product from installation and first preview through the final report. Include Windows and Ubuntu, an independent Claude Code review, and the [DSH workflow](dsh.md). Record missing capabilities separately from product defects.
- [Evaluate the design decision](https://github.com/ShuaiMXu/happyhands/issues/26). Compare a task before and after an authorized change. Check whether the user can complete it, whether approved components and tokens were reused, and whether leaving the page unchanged was a better choice.
- [Measure review costs](https://github.com/ShuaiMXu/happyhands/issues/34). Record image transfer, model calls and token use. Check whether changing a single piece of evidence repeats unrelated work.

[Video delivery](https://github.com/ShuaiMXu/happyhands/issues/35) is archived until a target platform, screen placement, format and device are specified.

## Earlier evidence

The [initial workflow comparison](https://github.com/ShuaiMXu/happyhands/issues/14) concluded with [18 trials](verification/candidate-1.2.0.zh-CN.md). The results include incomplete observations. They support keeping routine checks small and escalating by risk. They do not establish a general quality ranking.

[Lightweight Alpha.2](https://github.com/ShuaiMXu/happyhands/releases/tag/v0.1.0-alpha.2) recorded a source-bound setup repair with independent review and explicit user acceptance. Its scope covered language synchronization, validation errors and keyboard access. The [integration review](integration-review-2026-11-12.md) and [engineering reassessment](engineering-reassessment-2026-11-11.md) document earlier milestones and limitations. Each [release](https://github.com/ShuaiMXu/happyhands/releases) has its own verification record.
