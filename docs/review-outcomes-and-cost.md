# Goal-bound review, recovery and measured review cost

## First diagnosis

Use the same agent, model and language for preview and execution. This example allows one new model call.

```sh
pnpm harness model-diagnose --run RUN --model MODEL --preflight-only true --max-model-calls 0
pnpm harness model-diagnose --run RUN --model MODEL --max-model-calls 1
pnpm harness review-costs --run RUN
```

The free preview shows the assignment for each batch, eligible completed batches in `reusableBatches`, the remaining new calls in `plannedModelCalls` and any call or token limits in `budget`. The zero ceiling in the example reports which calls would be blocked. `potentialModelCalls` is the full count before reuse. The token estimate covers only batches still requiring inference. An unsupported or unknown adapter can still preview the scope. In that case only a previously verified complete diagnosis can be counted as reusable.

New goal-bound tasks require an explicit ceiling for paid diagnosis and review. A cumulative ceiling set via `review-budget` or `--max-total-calls` also qualifies. If the complete diagnosis exceeds either ceiling, execution stops before the first model call. Input and output limits use observed totals and can stop later batches as receipts arrive. A missing receipt remains unknown.

To test the image channel before a large job, run `pnpm harness model-diagnose --run RUN --model MODEL --probe-vision true --max-model-calls 1`. The probe spends one separately recorded call, checks the first original's reference and unprompted dimensions, and leaves diagnosis and review unchanged. A review probe also tests verification and attachment IDs when a specialist record exists. These probes can expose missing or misrouted images and accidental encoded payloads. Correct metadata alone cannot establish visual inspection.

Diagnosis batches contain at most 24 originals. Recovery checks the prepared input, task, plan, runtime, raw result and completed reservation again. A changed local image invalidates its batch. A changed common task or model invalidates all affected batches. Source-bound original hash failures stop inspection. A previously published complete diagnosis is checked as a whole and never silently revised. Use `--retry-reason TEXT` for an intentional fresh diagnosis or a metered failed attempt.

## A. Task goals and deterministic preparation

New lightweight start/continue runs use task-design-review@2. Their audit.task.goal is mandatory: version design-goal@1, kind repair/improvement/mixed, an exact quote from originalRequest, criteria, preservation and allowed changes. The audit and decision must use the same policy; a new run cannot downgrade. Existing @1 records remain valid without fabricated goals or retrospective acceptance.

Final independent QA for improvement/mixed cannot pass without an explicit improved designComparison with an explanation and inspected matched before/after originals. Repair tasks may preserve appearance. Regional assessments cannot certify a whole-task goal. Operator-authored requests still require real authorization; the schema cannot prove user intent or visual improvement.

Native review validates all planned PNG files and cross-region capacity/dimensions before regional calls. Every later call rechecks complete original hashes, rejecting drift before another model invocation. Native visual evidence is supplied as checked PNG files via CLI -i; source data URIs remain untrusted source literals and never prove image inspection. This prepares native CLI -i delivery; it does not certify visual perception, external MCP delivery, or actual human inspection.

Use `model-review --run RUN --preflight-only true` to record image hashes, planned calls, policy and measured costs in `native-review-plan.json` without reserving or spending a call. The separate `--probe-vision true` mode spends one call to check a PNG reference and its dimensions. Visual review remains pending. New @2 runs require an explicit call ceiling before either a probe or a review.

review-normalize --run RUN --input RAW.json --out NEW.json supports only exact unique verification UUID→record-ID conversion and removal of misplaced verification UUID attachment refs when their record and original images are already cited. All semantic fields remain unchanged. The original is retained; separate provenance records object and byte hashes and field conversions. Unknown/ambiguous or missing-evidence references are rejected, not guessed. Normalization does not attest or claim inspection.

## B. Same-run raw batch recovery

Use model-review --run RUN --model MODEL --resume-review true. Runtime identity includes explicit model, observed CLI version/executable, hashed config/layered instruction files and environment; config/credential bytes are not copied. A changed identity disables reuse. This binds request configuration, not immutable remote model weights or arbitrary external tool state.

Each raw batch result is hash-addressed and referenced by the current run. A region binds its assigned images, shared task originals, full plan, scope, decision, methods, prompt, context, verification and model identity. The final cross-region review additionally binds every original and the regional results. Every reused result is parsed and validated again. Failures and missing evidence remain visible. After an exact reference conversion the original model response remains in `review-result.json`, alongside `review-normalized.json` and its provenance. Unknown references fail validation. Regional output cannot replace the final cross-region review or human decision.

A later failure retains completed batches and raw logs; rerun performs only missing/invalidated work. Same-key pending calls cannot double-spend. Known failed-call retries require --retry-reason. Uncertain execution requires call-specific receipt reconciliation first. A still-live pending local owner cannot be declared not-started by reconciliation; unknown owner liveness remains blocked. A completed call whose original output is missing is blocked for recovery, rather than silently duplicated. Reconciliation is explicitly operator-supplied evidence, not a machine-certified provider receipt.

The existing accepted-parent source-incremental route and its human-acceptance requirement remain unchanged. This same-run recovery does not permit unaccepted parents to qualify for that route.

## C. Native visual-review accounting and cumulative policy

All native visual-review model invocations reserve and settle under the existing Run lock. Immutable review-cost snapshots preserve hash-linked history, original failures and reconciliations. Calls, total/cached/uncached input, output, unknown usage, pending/uncertain execution and policy changes are reported separately.

Codex JSONL parsing handles split chunks, exact duplicate terminal summaries and bounded lines. Conflicting, missing or truncated receipts are unknown. `byStage` lists measured and cached tokens, planned image references, probes, failed attempts, retry reasons counted and elapsed reservation time for this run. A reservation cannot prove delivery. Totals include inherited usage. Uninstrumented external sessions and provider charges remain unknown.

- --max-model-calls N: hard ceiling for new calls in this invocation. Bound cache hits do not spend it.
- --max-total-calls N: reservation ceiling for measured native visual-review attempts across this continuation chain. Failed/cancelled reservations are not automatically refunded.
- --max-input-tokens N / --max-output-tokens N: observed cumulative thresholds checked before the next call; NOT hard per-call token caps. A single call can exceed a threshold because no reliable worst-case input/output ceiling is available.
- Missing usage blocks subsequent token-budgeted calls. Pending/uncertain execution blocks new spending, even without token limits. A later reconciliation requires a bound call-specific receipt, measured usage (or explicit not-started zero usage), provider reference and reason. These are operator assertions with retained hashes, not proof fabricated by the Harness.

review-costs --run RUN reads the report. review-budget --run RUN --input POLICY.json --reason TEXT explicitly revises policy, preserving usage and history. POLICY supports maxCalls/maxInputTokens/maxOutputTokens. review-reconcile --run RUN --input INPUT.json expects {callId,reason,evidencePath}; evidencePath is within the Run and contains {callId,execution:completed|not-started,usage:{input_tokens,cached_input_tokens,output_tokens},providerReceipt}. Readback rechecks receipt bytes. It cannot substitute for final human acceptance.

Continuation freezes complete source cost records, totals and policy without resetting them. Pending/uncertain execution must be reconciled before creating a successor. A predecessor with a successor cannot spend or revise its active policy. The source-bound lossless 0.2 gzip snapshot uses the earlier isolated fix: 2 MiB stored, 16 MiB expanded, hashes/byte counts, bounded decompression and old 0.1 compatibility. Evidence is not omitted to fit.

Older unmeasured histories remain explicit and cannot claim a complete-task cumulative budget. Token precision required for an inherited history must be established before it is frozen in a continuation; inherited unknown values are not reclassified as zero. Cost history has bounded readers (2 MiB current snapshot, 32 MiB hash-linked history); writes check the next reader bound and model reservations leave room for terminal settlement before invocation. Policy changes wait for pending calls to settle. Exceeding a bound retains the prior readable head rather than truncating history.

Export adds a sanitized cost summary plus per-review outcome display copies. Repair verification, comparative design, regression, model QA and the actual separate human record remain distinct. Old passes do not become design improvement.

## Windows recovery comparison

[Measured results](verification/review-recovery-windows-2026-12-27.json) use a fixed Chrome fixture with 36 states, 72 matched screenshots and 8 check frames. A Codex session read each frame's code and button text. Both retry strategies started after the same three completed batches. Both covered all 80 frames and returned all 80 codes and labels exactly.

| Stage | Native calls | Images sent | Cached input | Uncached input | Output | Wall time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Probe | 1 | 1 | 3,840 | 11,966 | 26 | 13.39 s |
| Shared initial batches | 3 | 60 | 7,680 | 43,347 | 606 | 49.91 s |
| Restart all batches | 4 | 80 | 3,840 | 68,843 | 747 | 69.47 s |
| Resume missing batch | 1 | 20 | 3,840 | 12,248 | 180 | 21.57 s |

The probe time uses the reservation interval. The other times include preparation and reuse checks. All nine Codex calls returned usage. There were no additional external calls or provider failures. The interruption was controlled. Billing, human judgment and effects on design quality remain unmeasured. The original macOS product evidence was unavailable. This comparison measures recovery on a separate Windows fixture.

Run `node scripts/benchmark-review-costs.mjs --offline` with Chrome installed to exercise the comparison without model calls. The offline branch simulates responses and leaves receipts unknown. The explicitly selected `--live-codex MODEL` mode requires a ChatGPT login and reserves up to nine calls. The printed local evidence folder contains the original PNG files, responses, comparison, frame hashes and cost ledger. Keep that folder private.
