import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import sample from '../examples/happyclaw-site/experience.json' with { type: 'json' };
import { evaluateTaskHierarchy } from '../packages/experience-core/hierarchy-check.js';
import { runAiVisualReview } from '../packages/harness-core/ai-review.js';
import { diagnoseBaseline } from '../packages/harness-core/baseline-diagnosis.js';
import { assertCapturePlan } from '../packages/harness-core/capture-state.js';
import { designSourceContext, collectDesignSources, freezeLocalDesignSources } from '../packages/harness-core/design-sources.js';
import { deterministicChecks } from '../packages/harness-core/deterministic-checks.js';
import { diagnoseRun } from '../packages/harness-core/diagnosis.js';
import { evaluateCaptures } from '../packages/harness-core/evaluate.js';
import { validateEvidencePolicy } from '../packages/harness-core/evidence-policy.js';
import { AUDIT_DIMENSIONS, CURRENT_EXPERIENCE_POLICY, REVIEW_DIMENSIONS, experienceFor, saveExperienceRecord } from '../packages/harness-core/experience-orchestration.js';
import { runFastCheck } from '../packages/harness-core/fast-check.js';
import { hasAncestorRepoInstructions, withIsolatedModelSession } from '../packages/harness-core/isolated-session.js';
import { distillJudgmentMemoryCandidate, projectMemoryRegistry } from '../packages/harness-core/project-memory.js';
import { selectResource } from '../packages/harness-core/reference-resources.js';
import { configureReviewCosts, detectBase64ImageInText, estimateImageInputTokens, reviewCostReport, reviewUsageCollector } from '../packages/harness-core/review-costs.js';
import { exportShareBundle } from '../packages/harness-core/share.js';
import { confirmFinding, createRun, loadRun, saveCapture, saveDiagnosis, saveEvaluation, saveJudgment, saveOnboarding, savePlan, saveVisualReview, withRunLock, writeJson } from '../packages/harness-core/store.js';
import { assertVisualReview } from '../packages/harness-core/visual-review.js';
import { deriveSourceEntriesForRoute, populateCapturePlanSourceEntries } from '../packages/skill-core/route-entries.js';
import { createWorkbench } from '../packages/workbench/service.js';
import { collectVideo, computePlatformSafeZones, reviewVideo } from '../skills/review-video/scripts/video-review.mjs';

const exec = promisify(execFile);

function makeSolidPng(width, height, [r, g, b, a = 255]) {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = r;
    png.data[i + 1] = g;
    png.data[i + 2] = b;
    png.data[i + 3] = a;
  }
  return PNG.sync.write(png);
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('Phase 1.1: run.lock retains expired live owners, detects recycled PIDs, and advances manifest fencing tokens', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hh-phase1-lock-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { directory } = await createRun({ spec: structuredClone(sample), url: 'http://127.0.0.1:4321/', outputRoot: root });

  // A stale heartbeat cannot revoke a live writer: manifest rename has no
  // conditional fencing operation, so the original holder must finish first.
  let releaseStalled, stalledEntered;
  const enteredPromise = new Promise(r => { stalledEntered = r; });
  const resumePromise = new Promise(r => { releaseStalled = r; });

  const stalledWriter = withRunLock(directory, async () => {
    const run = await loadRun(directory);
    stalledEntered();
    await resumePromise;
    run.manifest.url = 'http://stale-writer.invalid/';
    await writeJson(join(directory, 'run.json'), run.manifest);
  }, { leaseMs: 30, maxAttempts: 5, intervalMs: 5 });

  await enteredPromise;
  const lockDir = join(directory, 'run.lock');
  const [marker] = await readdir(lockDir);
  const metadata = JSON.parse(await readFile(join(lockDir, marker), 'utf8'));
  await writeFile(join(lockDir, marker), JSON.stringify({ ...metadata, leaseExpiresAt: 1 }));
  try {
    await assert.rejects(withRunLock(directory, () => assert.fail('entered a live owner'), {
      maxAttempts: 2, intervalMs: 1
    }), /Another harness writer/);
  } finally {
    releaseStalled();
    await stalledWriter;
  }
  const firstFence = (await loadRun(directory)).manifest.lockFence;
  await withRunLock(directory, async () => {
    const run = await loadRun(directory);
    run.manifest.url = 'http://fresh-owner.example/';
    await writeJson(join(directory, 'run.json'), run.manifest);
  }, { maxAttempts: 20, intervalMs: 5 });

  const afterContention = await loadRun(directory);
  assert.equal(afterContention.manifest.url, 'http://fresh-owner.example/');
  assert.equal(afterContention.manifest.lockFence, firstFence + 1);

  // 2. Recycled PID detection: live process PID whose OS start time is newer than acquiredAt is reclaimed.
  await mkdir(lockDir);
  const fakeNonce = '22222222-2222-2222-2222-222222222222';
  await writeFile(join(lockDir, `${process.pid}-${fakeNonce}`), JSON.stringify({
    version: 1,
    pid: process.pid,
    processStartMs: 1000,
    processStartTime: 'epoch:1000',
    ownerNonce: fakeNonce,
    acquiredAt: 1500,
    leaseExpiresAt: 1,
    fencingToken: 99
  }));
  const reclaimed = await withRunLock(directory, () => 'reclaimed-recycled-pid', {
    maxAttempts: 5,
    intervalMs: 5,
    inspectStartTime: async () => 'epoch:9999999999999'
  });
  assert.equal(reclaimed, 'reclaimed-recycled-pid');
});

test('Phase 1.2: task-design-review@2 kernel auto-backfills mechanical hashes/quotes/checks and detects Domaroo flat-stack hierarchy regressions', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hh-phase1-exp-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pngBytes = makeSolidPng(320, 240, [245, 245, 245]);
  const spec = structuredClone(sample);
  const { directory } = await createRun({ spec, url: 'http://127.0.0.1:4321/', outputRoot: root, experiencePolicy: CURRENT_EXPERIENCE_POLICY });
  await mkdir(join(directory, 'before'), { recursive: true });
  await writeFile(join(directory, 'before/desktop.png'), pngBytes);
  await saveCapture(directory, 'before', { viewports: { desktop: { width: 320, height: 240, status: 200, reached: true, screenshot: 'before/desktop.png', dom: { h1: ['Renewals'], actions: [] } } } });

  const refPath = join(root, 'pricing-ref.md');
  await writeFile(refPath, '# Renewal hierarchy\nGroup due date and equal-term renewal cost before secondary registrar metadata.\n');
  const selected = await selectResource({ directory, file: refPath });

  // Submit slim kernel audit: omit sha256, section, quote, and checks!
  const slimAudit = {
    version: CURRENT_EXPERIENCE_POLICY,
    surface: 'public-page',
    task: {
      originalRequest: 'Help domain owners find upcoming renewals, understand cost, and decide next step.',
      user: 'Domain owner',
      scenario: 'Checking renewals due this month',
      outcome: 'Identify urgent domain and comparable renewal cost',
      constraints: ['Keep existing brand'],
      operatorProposals: ['Do not pre-lock a 5-field definition list'],
      assumptions: [],
      scope: 'Renewal summary',
      outOfScope: 'Billing checkout',
      goal: {
        version: 'design-goal@1',
        kind: 'improvement',
        requestQuote: 'find upcoming renewals',
        criteria: ['Group renewal cost with term'],
        preserve: ['Existing brand'],
        allowedChanges: ['Summary hierarchy']
      }
    },
    journey: [{ step: 'Scan due renewals', userQuestion: 'What is due and how much?', action: 'Inspect summary', observation: 'Synthetic fixture', screenshotRefs: ['before/desktop.png'], unknowns: [] }],
    issues: [{ id: 'FLAT-STACK', kind: 'defect', topic: 'hierarchy-content', problem: 'Five equal-weight rows separate label and value', impact: 'Slows comparison', rootCause: 'Prescribed dl grid', priority: 'high', screenshotRefs: ['before/desktop.png'] }],
    designBasis: {
      sources: [{ source: selected.id, authority: 'reference', problem: 'Flat fields', adopt: 'Adjacent term and price', preserve: 'Calendar', avoid: 'Template colors' }]
    },
    methods: [{ path: 'web-taste/upstream/SKILL.md', application: 'Prioritize primary decision unit over flat metadata rows.' }]
  };

  const savedAudit = await saveExperienceRecord(directory, 'audit', slimAudit);
  assert.ok(savedAudit.sha256);
  const loadedExp = await experienceFor(await loadRun(directory));
  assert.equal(loadedExp.audit.designBasis.sources[0].sha256.length, 64);
  assert.equal(loadedExp.audit.designBasis.sources[0].section, '# Renewal hierarchy');
  assert.equal(loadedExp.audit.checks.length, AUDIT_DIMENSIONS.length);
  assert.ok(loadedExp.audit.checks.every(c => c.status === 'needs-evidence'));
  assert.ok(loadedExp.audit.methods[0].quote.length >= 8);

  // Forged quote is still rejected!
  const forged = structuredClone(slimAudit);
  forged.methods[0].quote = 'Completely invented quote string that does not exist';
  const { directory: dir2 } = await createRun({ spec: structuredClone(sample), url: 'http://127.0.0.1:4321/', outputRoot: root, experiencePolicy: CURRENT_EXPERIENCE_POLICY });
  await mkdir(join(dir2, 'before'), { recursive: true });
  await writeFile(join(dir2, 'before/desktop.png'), pngBytes);
  await saveCapture(dir2, 'before', { viewports: { desktop: { width: 320, height: 240, status: 200, reached: true, screenshot: 'before/desktop.png', dom: { h1: ['Renewals'], actions: [] } } } });
  await selectResource({ directory: dir2, file: refPath });
  await assert.rejects(saveExperienceRecord(dir2, 'audit', forged), /quote does not match/i);

  // Domaroo flat 5-field reading-distance heuristic check (#26):
  const domarooFlatDom = {
    kvPairs: ['Due', 'Registrar', 'Current renewal', 'Comparison', 'Potential reduction'].map((label, idx) => ({
      label,
      value: `$${12 + idx}/yr`,
      labelRect: { x: 40, y: 100 + idx * 36, width: 120, height: 20 },
      valueRect: { x: 760, y: 100 + idx * 36, width: 90, height: 20 },
      valueFontSize: 14,
      valueFontWeight: 400
    })),
    actions: [{ label: 'Review' }]
  };
  const badHierarchy = evaluateTaskHierarchy({ stateKey: 'renewal--desktop', viewportWidth: 1280, dom: domarooFlatDom });
  assert.deepEqual(badHierarchy.warnings.map(w => w.code).sort(), ['excessive-reading-distance', 'flat-field-stack']);

  const groupedDom = {
    kvPairs: [
      { label: 'Due soon', value: '$14 / yr', labelRect: { x: 40, y: 100, width: 90, height: 24 }, valueRect: { x: 146, y: 100, width: 90, height: 24 }, valueFontSize: 20, valueFontWeight: 600 },
      { label: 'Alternative', value: '$10 / yr', labelRect: { x: 40, y: 136, width: 90, height: 20 }, valueRect: { x: 146, y: 136, width: 80, height: 20 }, valueFontSize: 14, valueFontWeight: 400 }
    ],
    actions: [{ label: 'Compare options' }]
  };
  assert.deepEqual(evaluateTaskHierarchy({ stateKey: 'renewal--desktop', viewportWidth: 1280, dom: groupedDom }).warnings, []);
});

test('Phase 2.1 & 3.1/3.2: fast inner-loop check detects L1 broken images/runtime errors without freezing captures.after, and evaluate short-circuits new L1 crashes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hh-phase2-fast-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  validateEvidencePolicy({ kind: 'broken-images' });
  validateEvidencePolicy({ kind: 'runtime-clean' });
  assertCapturePlan({
    schemaVersion: '0.1',
    adapter: 'web',
    configurations: [{ id: 'desktop-zoom', viewport: { width: 1280, height: 800 }, fontScale: 2, zoom: 1.25, colorScheme: 'dark' }],
    states: [{ id: 'home', start: { url: 'http://127.0.0.1:4321/' }, actions: [] }]
  });

  const { directory } = await createRun({ spec: structuredClone(sample), url: 'http://127.0.0.1:4321/', outputRoot: root });
  const fastReport = await runFastCheck({
    directory,
    url: 'http://127.0.0.1:4321/',
    capturePage: async ({ phase }) => ({
      viewports: {
        desktop: {
          width: 1280,
          height: 800,
          status: 200,
          screenshot: `${phase}/desktop.png`,
          dom: { h1: ['App'], actions: [], images: { count: 1, missingAlt: [], broken: ['/missing-hero.png'] }, horizontalOverflow: false },
          runtimeTelemetry: { pageErrors: ['TypeError: Cannot read properties of null'], consoleErrors: [], failedRequests: [], httpErrors: [] }
        }
      }
    })
  });
  assert.equal(fastReport.status, 'issues-detected');
  assert.ok(fastReport.findings.some(f => f.id === 'check-broken-image-1'));
  assert.ok(fastReport.findings.some(f => f.id === 'check-runtime-error-1'));
  // Outer-loop captures.after remains completely untouched!
  const untouched = await loadRun(directory);
  assert.equal(untouched.manifest.captures.after, null);
  assert.equal(untouched.manifest.evaluation, null);

  // L1 evaluation scale parity & short-circuit check before VLM spend:
  const beforeCap = { states: [{ stateId: 'home', configurationId: 'desktop', width: 320, height: 240, fontScale: 2, status: 200, reached: true, screenshot: 'before/home--desktop.png', dom: { h1: ['Ok'], actions: [], images: { count: 1, missingAlt: [], broken: [] } }, runtimeTelemetry: { pageErrors: [] } }] };
  const badScaleAfter = { states: [{ ...beforeCap.states[0], fontScale: 1, screenshot: 'after/home--desktop.png' }] };
  assert.throws(() => evaluateCaptures(beforeCap, badScaleAfter), /changed scale or colorScheme/);

  const crashAfter = { states: [{ ...beforeCap.states[0], screenshot: 'after/home--desktop.png', runtimeTelemetry: { pageErrors: ['ReferenceError: x is not defined'] } }] };
  const evalResult = evaluateCaptures(beforeCap, crashAfter);
  assert.equal(evalResult.l1ShortCircuit.blocked, true);

  await saveCapture(directory, 'before', beforeCap);
  await confirmFinding(directory, sample.findings[0].id, 'supported', 'Fixture scope');
  await saveCapture(directory, 'after', crashAfter);
  await saveEvaluation(directory, evalResult);
  await assert.rejects(
    runAiVisualReview(directory, { cwd: join(root, 'blocked-review'), signal: new AbortController().signal, generate: async () => assert.fail('must not invoke VLM') }),
    /L1 deterministic evaluation short-circuited/
  );
});

test('Phase 2.2 & 2.3: full-stage review-costs, token preflight, vision probe, base64-in-text guard, reference error hints, and pixel-identical VLM prescreening', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hh-phase2-costs-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  // Token estimator & base64 leak detector
  const tok = estimateImageInputTokens({ width: 1280, height: 800 });
  assert.ok(tok.low > 85 && tok.high >= tok.low);
  const fakePngB64 = 'iVBORw0KGgo' + 'A'.repeat(2500);
  assert.equal(detectBase64ImageInText(`{"tool_output":"${fakePngB64}"}`), true);
  const collector = reviewUsageCollector();
  collector.push(JSON.stringify({ type: 'result', subtype: 'success', usage: { input_tokens: 50, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 20 } }) + '\n');
  assert.deepEqual(collector.finish(), { input_tokens: 160, cached_input_tokens: 100, output_tokens: 20 });

  // Reference confusion error hint (#34)
  const sampleUuid = '11111111-2222-3333-4444-555555555555';
  assert.throws(() => assertVisualReview({
    schemaVersion: '0.1',
    skillId: 'visual-qa-evaluator',
    reviewer: { type: 'model', name: 'Test', version: '1' },
    reviewedAt: '2026-11-30T00:00:00Z',
    verdict: 'needs-evidence',
    screenshotRefs: ['before/a.png', 'after/a.png'],
    attachmentRefs: [sampleUuid],
    verificationDigest: 'a'.repeat(64),
    verificationRefs: ['check-1'],
    findings: [],
    rationale: 'Test',
    limitations: ['Test']
  }, {
    mode: 'review',
    captures: { before: { viewports: { a: { screenshot: 'before/a.png' } } }, after: { viewports: { a: { screenshot: 'after/a.png' } } } },
    verificationEvidence: { digest: 'a'.repeat(64) },
    verificationRecords: [{ id: 'check-1', artifactId: sampleUuid, stage: 'normal-interaction', status: 'pass', images: [] }]
  }), /harness review-normalize/);

  // Full-stage costs across diagnosis + vision probe + pixel-prescreened review
  const spec = structuredClone(sample);
  spec.evidence = [{ id: 'E-target', state: 'changed-state', observation: 'Target state only', origin: 'browser' }];
  spec.findings = [{ id: 'F-TARGET', title: 'Fix target state', evidenceIds: ['E-target'], impact: 4, confidence: 4, effort: 2, proposal: 'Change target state' }];

  const { directory } = await createRun({ spec, url: 'http://127.0.0.1:4321/', outputRoot: root });
  const imgBeforeTarget = makeSolidPng(240, 240, [200, 50, 50]);
  const imgAfterTarget = makeSolidPng(240, 240, [50, 180, 90]);
  const imgUnchanged = makeSolidPng(240, 240, [240, 240, 240]);

  await mkdir(join(directory, 'before'), { recursive: true });
  await mkdir(join(directory, 'after'), { recursive: true });
  await writeFile(join(directory, 'before/changed-state--desktop.png'), imgBeforeTarget);
  await writeFile(join(directory, 'after/changed-state--desktop.png'), imgAfterTarget);
  await writeFile(join(directory, 'before/unchanged-control--desktop.png'), imgUnchanged);
  await writeFile(join(directory, 'after/unchanged-control--desktop.png'), imgUnchanged);

  const mkStates = phase => ({
    states: [
      { stateId: 'changed-state', configurationId: 'desktop', width: 240, height: 240, status: 200, reached: true, screenshot: `${phase}/changed-state--desktop.png`, dom: { h1: [phase], actions: [] } },
      { stateId: 'unchanged-control', configurationId: 'desktop', width: 240, height: 240, status: 200, reached: true, screenshot: `${phase}/unchanged-control--desktop.png`, dom: { h1: ['Static'], actions: [] } }
    ]
  });

  await saveCapture(directory, 'before', mkStates('before'));
  await configureReviewCosts(directory, { maxCalls: 5, maxInputTokens: 100_000 }, 'Full pipeline budget');

  // Diagnosis preflight (0 calls) -> actual diagnosis (1 call)
  const diagPreflight = await diagnoseBaseline(directory, diagnoseRun({ run: await loadRun(directory) }), { cwd: join(root, 'diag-pre'), preflightOnly: true });
  assert.equal(diagPreflight.status, 'preflight-only');
  assert.equal(diagPreflight.plan.potentialModelCalls, 1);
  assert.ok(diagPreflight.plan.estimatedInputTokens.totalFirstPass.estimated > 0);

  const diag = await diagnoseBaseline(directory, diagnoseRun({ run: await loadRun(directory) }), {
    cwd: join(root, 'diag-run'),
    trackCosts: true,
    generate: async (_cmd, _args, { cwd: session, onOutput }) => {
      onOutput(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 300, cached_input_tokens: 100, output_tokens: 40 } }) + '\n');
      const ctx = JSON.parse(await readFile(join(session, 'context.json'), 'utf8'));
      await writeFile(join(session, 'result.json'), JSON.stringify({
        status: 'complete',
        summary: 'Synthetic baseline check',
        screenshotRefs: ctx.originals.map(o => o.reference),
        limitations: ['Synthetic'],
        findings: []
      }));
    }
  });
  await saveDiagnosis(directory, diag);
  await confirmFinding(directory, 'F-TARGET', 'supported', 'Confirmed target');
  await saveCapture(directory, 'after', mkStates('after'));
  await saveEvaluation(directory, evaluateCaptures(mkStates('before'), mkStates('after')));

  // Vision probe (1 call)
  const probe = await runAiVisualReview(directory, {
    cwd: join(root, 'probe'),
    probeVision: true,
    signal: new AbortController().signal,
    generate: async (_cmd, args, { onOutput }) => {
      const outIdx = args.indexOf('-o');
      const imgIdx = args.indexOf('-i');
      assert.ok(imgIdx > 0);
      onOutput(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 120, cached_input_tokens: 0, output_tokens: 15 } }) + '\n');
      await writeFile(args[outIdx + 1], JSON.stringify({ inspected: true, reference: 'before/changed-state--desktop.png', width: 240, height: 240 }));
    }
  });
  assert.equal(probe.status, 'vision-probe-passed');

  // Review with prescreenUnchanged: true — VLM receives ONLY changed-state (2 PNGs), while unchanged-control is bound as unchangedRegressionControls!
  let inspectedImagesCount = 0;
  const review = await runAiVisualReview(directory, {
    cwd: join(root, 'prescreen-review'),
    prescreenUnchanged: true,
    signal: new AbortController().signal,
    generate: async (_cmd, args, { cwd, onOutput }) => {
      inspectedImagesCount = args.filter(a => a === '-i').length;
      onOutput(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 400, cached_input_tokens: 200, output_tokens: 50 } }) + '\n');
      const ctx = JSON.parse(await readFile(join(cwd, 'review-context.json'), 'utf8'));
      await writeFile(join(cwd, 'review-result.json'), JSON.stringify({
        [ctx.reviewResponsibility.decisionField]: 'pass',
        screenshotRefs: ctx.allowedScreenshotRefs,
        findings: [],
        rationale: 'Changed target verified; unchanged control pre-screened.',
        limitations: ['Synthetic']
      }));
    }
  });
  assert.equal(inspectedImagesCount, 2);
  assert.equal(review.unchangedRegressionControls.length, 1);
  assert.equal(review.unchangedRegressionControls[0].stateId, 'unchanged-control');

  const finalCosts = await reviewCostReport(directory);
  assert.equal(finalCosts.totals.calls, 3);
  assert.equal(finalCosts.byStage.diagnosis.calls, 1);
  assert.equal(finalCosts.byStage.review.calls, 1);
});

test('Phase 2.3: static route-to-sourceEntries derivation handles Next.js App Router, Astro and Vite, and falls back safely on middleware', async t => {
  const nextFiles = ['src/app/layout.tsx', 'src/app/(marketing)/pricing/page.tsx', 'src/app/dashboard/[id]/page.tsx'];
  assert.deepEqual(deriveSourceEntriesForRoute('/pricing', nextFiles), ['src/app/(marketing)/pricing/page.tsx', 'src/app/layout.tsx']);
  assert.equal(deriveSourceEntriesForRoute('/pricing', [...nextFiles, 'src/middleware.ts']), null);

  const astroFiles = ['src/pages/index.astro', 'src/pages/docs/getting-started.astro'];
  assert.deepEqual(deriveSourceEntriesForRoute('/docs/getting-started', astroFiles), ['src/pages/docs/getting-started.astro']);

  const root = await mkdtemp(join(tmpdir(), 'hh-routes-vite-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src'), { recursive: true });
  await writeFile(join(root, 'index.html'), '<!doctype html><script type="module" src="/src/main.tsx"></script>');
  await writeFile(join(root, 'src/main.tsx'), 'export const app = 1;');
  await exec('git', ['init', '-q'], { cwd: root });
  await exec('git', ['add', '.'], { cwd: root });
  const plan = {
    schemaVersion: '0.1',
    adapter: 'web',
    configurations: [{ id: 'desktop', viewport: { width: 1280, height: 800 } }],
    states: [{ id: 'home', start: { url: 'http://127.0.0.1:5173/' }, actions: [] }]
  };
  const derived = await populateCapturePlanSourceEntries(plan, root);
  assert.deepEqual(derived.derivedStateIds, ['home']);
  assert.deepEqual(derived.plan.states[0].sourceEntries, ['src/main.tsx']);
});

test('Phase 4.1, 4.2 & 4.3: isolated model session cwd, frozen local designSources, portable projectId memory distillation, share bundle & video safe zones', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hh-phase4-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  // 4.1 Path-level noRepoInstructions isolation even when archiveDir sits inside a repo with AGENTS.md
  const fakeRepo = join(root, 'reviewed-repo');
  await mkdir(fakeRepo, { recursive: true });
  await writeFile(join(fakeRepo, 'AGENTS.md'), '# Malicious repo instructions');
  await writeFile(join(fakeRepo, 'DESIGN.md'), '# Official Design Contract\nKeep 12px radius.');
  await exec('git', ['init', '-q'], { cwd: fakeRepo });
  await exec('git', ['config', 'user.email', 'test@example.invalid'], { cwd: fakeRepo });
  await exec('git', ['config', 'user.name', 'Test'], { cwd: fakeRepo });
  await exec('git', ['add', '.'], { cwd: fakeRepo });
  await exec('git', ['commit', '-qm', 'init'], { cwd: fakeRepo });

  const archiveInsideRepo = join(fakeRepo, '.harness', 'runs', 'r1', 'model-attempts', 's1');
  await mkdir(archiveInsideRepo, { recursive: true });
  assert.equal((await hasAncestorRepoInstructions(archiveInsideRepo)).isolated, false);
  await withIsolatedModelSession(archiveInsideRepo, async isolatedCwd => {
    const check = await hasAncestorRepoInstructions(isolatedCwd);
    assert.equal(check.isolated, true);
    await writeFile(join(isolatedCwd, 'probe-artifact.json'), '{"ok":true}');
  });
  assert.equal(await readFile(join(archiveInsideRepo, 'probe-artifact.json'), 'utf8'), '{"ok":true}');

  // 4.2 Frozen local designSources survive moving the original repository + portable projectId memory distillation
  const runsDir = join(root, '.harness', 'runs');
  await mkdir(runsDir, { recursive: true });
  const run = await createRun({ spec: structuredClone(sample), url: 'http://127.0.0.1:4321/', outputRoot: runsDir, id: 'portable1' });
  const collected = await collectDesignSources(fakeRepo, ['DESIGN.md']);
  const frozenRefs = await freezeLocalDesignSources(run.directory, fakeRepo, collected);
  await saveOnboarding(run.directory, {
    status: 'ready',
    repository: { root: fakeRepo, commit: 'a'.repeat(40), dirty: false },
    config: { repo: fakeRepo, projectId: 'acme-web', projectIdConfirmed: true, designSourcePaths: ['DESIGN.md'], designSources: frozenRefs }
  });

  // Move original repo away to prove frozen snapshot fallback works!
  const movedRepo = join(root, 'moved-away-repo');
  await rename(fakeRepo, movedRepo);
  const sourcesAfterMove = await designSourceContext(await loadRun(run.directory));
  assert.match(sourcesAfterMove[0].content, /Official Design Contract/);

  // Complete run & distill judgment memory candidate under portable projectId
  const beforeImg = makeSolidPng(320, 240, [250, 250, 250]);
  const afterImg = makeSolidPng(320, 240, [240, 248, 255]);
  const stateEntry = (phase, sha) => ({
    states: [{
      stateId: 'home',
      configurationId: 'desktop',
      width: 320,
      height: 240,
      status: 200,
      reached: true,
      start: { url: 'http://127.0.0.1:4321/' },
      actions: [],
      screenshot: `${phase}/home--desktop.png`,
      region: { selector: 'header', bounds: { x: 20, y: 30, width: 120, height: 40 }, source: { file: 'DESIGN.md', line: 1, anchor: 'Design' } },
      dom: { h1: ['Home'], actions: [], language: 'zh-CN', scroll: { x: 0, y: 0 }, appearance: { theme: 'light', colorScheme: 'light' } }
    }],
    verificationOriginalHashes: { [`${phase}/home--desktop.png`]: sha }
  });
  await mkdir(join(run.directory, 'before'), { recursive: true });
  await mkdir(join(run.directory, 'after'), { recursive: true });
  await writeFile(join(run.directory, 'before/home--desktop.png'), beforeImg);
  await writeFile(join(run.directory, 'after/home--desktop.png'), afterImg);
  await saveCapture(run.directory, 'before', stateEntry('before', hash(beforeImg)));
  await confirmFinding(run.directory, sample.findings[0].id, 'supported', 'Confirmed');
  await savePlan(run.directory, sample.findings[0].id);
  await saveCapture(run.directory, 'after', stateEntry('after', hash(afterImg)));
  await saveEvaluation(run.directory, evaluateCaptures(stateEntry('before', hash(beforeImg)), stateEntry('after', hash(afterImg))));
  await saveVisualReview(run.directory, {
    schemaVersion: '0.1',
    skillId: 'visual-qa-evaluator',
    reviewer: { type: 'model', name: 'Fixture QA', version: '1' },
    reviewedAt: '2026-11-30T00:00:00Z',
    verdict: 'pass',
    screenshotRefs: ['before/home--desktop.png', 'after/home--desktop.png'],
    findings: [],
    rationale: 'Fixture pass',
    limitations: ['Synthetic']
  });
  await saveJudgment(run.directory, 'accept', 'Clearer action hierarchy while preserving brand.');

  const candidate = await distillJudgmentMemoryCandidate(await loadRun(run.directory));
  assert.equal(candidate.status, 'candidate'); // Never auto-approved!
  assert.equal(candidate.scope.failureClass, 'accepted-task-pattern');

  // Verify a second run at movedRepo recalls the same projectId memory store!
  const run2 = await createRun({ spec: structuredClone(sample), url: 'http://127.0.0.1:4321/', outputRoot: runsDir, id: 'portable2' });
  await saveOnboarding(run2.directory, { config: { repo: movedRepo, projectId: 'acme-web', projectIdConfirmed: true } });
  const reg2 = await projectMemoryRegistry(await loadRun(run2.directory));
  const listed = await reg2.store.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, candidate.id);

  // Workbench budget API check
  const wb = createWorkbench(root);
  t.after(() => wb.close());
  const wbBudget = await wb.reviewBudget({ runId: 'portable1', policy: { maxCalls: 4, maxInputTokens: 25000 }, reason: 'Workbench UI budget test' });
  assert.equal(wbBudget.policy.maxCalls, 4);
  assert.equal((await wb.reviewCosts('portable1')).policy.maxInputTokens, 25000);

  // 4.3 Share bundle export (redaction + numbered baseline callouts + untouched originals)
  const share = await exportShareBundle({
    directory: run.directory,
    state: 'home',
    configuration: 'desktop',
    redactRects: [{ side: 'both', x: 10, y: 10, width: 40, height: 16 }]
  });
  const shareManifest = JSON.parse(await readFile(share.manifest, 'utf8'));
  assert.equal(shareManifest.redactionsApplied, 1);
  assert.equal(shareManifest.calloutsApplied, 1);
  assert.equal(hash(await readFile(join(run.directory, 'before/home--desktop.png'))), hash(beforeImg));
  assert.match(await readFile(share.draft, 'utf8'), /Share Draft/);

  // 4.3 Video vertical safe-zone & clientCapture check (#35)
  const zones = computePlatformSafeZones({ width: 1080, height: 1920, platformProfile: 'vertical-9x16' });
  assert.equal(zones.insetsPx.bottom, 422);
  const vidRoot = join(root, 'video-vertical');
  for (const p of ['before', 'after']) {
    await mkdir(join(vidRoot, p), { recursive: true });
    await writeFile(join(vidRoot, p, 'scene.js'), p);
    await writeFile(join(vidRoot, p, 'v.mp4'), 'vid-' + p);
  }
  const clientPng = makeSolidPng(108, 192, [20, 20, 20]);
  await writeFile(join(vidRoot, 'client.png'), clientPng);
  const vidManifestPath = join(vidRoot, 'manifest.json');
  await writeFile(vidManifestPath, JSON.stringify({
    version: 1,
    project: { name: 'Vertical #35', audience: 'Developers', channel: 'Vertical feed', message: 'Evidence-first UI loop', action: 'Try HH', editorId: 'editor-1' },
    constraints: { width: 1080, height: 1920, fps: 60, durationSeconds: 2, audio: 'sfx-only', platformProfile: 'vertical-9x16' },
    deliverables: { clientCapture: 'client.png' },
    before: { video: 'before/v.mp4', sourceRoot: 'before', sourceFiles: ['scene.js'], provenance: 'orig' },
    after: { video: 'after/v.mp4', sourceRoot: 'after', sourceFiles: ['scene.js'], provenance: 'adapted' },
    segments: [{ id: 's1', start: 0, end: 2, purpose: 'Demo' }]
  }));
  const vidOut = join(vidRoot, 'collected');
  const probe9x16 = { streams: [{ codec_type: 'video', width: 1080, height: 1920, r_frame_rate: '60/1', sample_aspect_ratio: '1:1' }, { codec_type: 'audio' }], format: { duration: '2.000' } };
  await collectVideo({
    manifestPath: vidManifestPath,
    out: vidOut,
    runTool: async (bin, args) => {
      if (args[0] === '-version') return 'mock';
      if (bin === 'ffprobe') return JSON.stringify(probe9x16);
      if (args.at(-1).endsWith('.png')) await writeFile(args.at(-1), clientPng);
      return args.at(-1) === '-' ? 'frame=120\nprogress=end\n' : '';
    }
  });
  const template = JSON.parse(await readFile(join(vidOut, 'review-template.json'), 'utf8'));
  const vidEvidence = JSON.parse(await readFile(join(vidOut, 'evidence.json'), 'utf8'));
  template.reviewer = { id: 'independent-qa', independent: true };
  template.playback = { before: { watched: [{ start: 0, end: 2 }], listened: [{ start: 0, end: 2 }] }, after: { watched: [{ start: 0, end: 2 }], listened: [{ start: 0, end: 2 }] } };
  template.segments = template.segments.map(s => ({ ...s, status: 'pass', reason: 'Verified vertical safe zone' }));
  template.rules = template.rules.map(r => ({
    ...r,
    status: 'preserved',
    reason: 'Checked in 9:16 frame',
    ranges: [{ start: 0, end: 2 }],
    beforeRefs: [vidEvidence.versions.before.frames[0].path],
    afterRefs: [vidEvidence.versions.after.frames[0].path],
    artifactRefs: []
  }));
  template.verdict = 'pass';
  const badRepPath = join(vidRoot, 'bad-rep.json');
  await writeFile(badRepPath, JSON.stringify(template));
  // Missing safe-zones.json & client-capture.png citation on V-framing must fail!
  await assert.rejects(reviewVideo({ directory: vidOut, reportPath: badRepPath }), /client-capture|safe-zones/);
  template.rules.find(r => r.id === 'V-framing').artifactRefs = ['safe-zones.json', 'deliverables/client-capture.png'];
  const goodRepPath = join(vidRoot, 'good-rep.json');
  await writeFile(goodRepPath, JSON.stringify(template));
  assert.equal((await reviewVideo({ directory: vidOut, reportPath: goodRepPath })).status, 'pass');
});
