// Fast inner-loop worktree self-check (#56 Phase 2, #26).
//
// Captures a candidate preview into an ephemeral `fast-checks/<id>/` scratch
// folder inside the Run directory and executes zero-token L1 deterministic
// checks (overflow, contrast, tap target size, broken images, uncaught runtime
// errors) plus geometric task-hierarchy heuristics (label-value reading
// distance, flat field stacking).
//
// Crucially, this command NEVER writes or freezes `captures.after`, `evaluation`
// or `visualReviews`, allowing an operating agent in an isolated worktree to
// iterate 1–3 times at zero token cost before locking the outer-loop capture.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, relative, isAbsolute, sep } from 'node:path';
import { evaluateTaskHierarchy } from '../experience-core/hierarchy-check.js';
import { captureBrowser, captureBrowserPlan, DEFAULT_VIEWPORTS } from './browser.js';
import { assertCapturePlan, captureEntries, captureKey } from './capture-state.js';
import { deterministicChecks } from './deterministic-checks.js';
import { loadRun } from './store.js';

function repointPlanUrl(plan, targetUrl) {
  if (!targetUrl) return plan;
  const parsedTarget = new URL(targetUrl);
  const next = structuredClone(plan);
  for (const state of next.states) {
    const start = new URL(state.start.url);
    start.protocol = parsedTarget.protocol;
    start.host = parsedTarget.host;
    state.start.url = start.href;
    for (const action of state.actions || []) {
      if (action.type === 'navigate') {
        const nav = new URL(action.url);
        nav.protocol = parsedTarget.protocol;
        nav.host = parsedTarget.host;
        action.url = nav.href;
      }
    }
  }
  return assertCapturePlan(next);
}

export async function runFastCheck({
  directory,
  url = null,
  planPath = null,
  states = null,
  browser = 'chrome',
  repo = null,
  signal,
  capturePage = captureBrowser,
  capturePlan = captureBrowserPlan
}) {
  const run = await loadRun(directory);
  const effectiveUrl = url || run.manifest.url || run.manifest.onboarding?.config?.url;
  if (!effectiveUrl) throw new Error('Fast check requires --url or a configured Run preview URL.');
  const checkId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 6)}`;
  const scratchRoot = join(run.directory, 'fast-checks', checkId);
  await mkdir(scratchRoot, { recursive: true });
  const realScratch = await realpath(scratchRoot);
  const realRun = await realpath(run.directory);
  const rel = relative(realRun, realScratch);
  if (!rel.startsWith(`fast-checks${sep}`) || isAbsolute(rel)) {
    throw new Error('Fast-check output cannot escape fast-checks/.');
  }

  let plan = null;
  const resolvedPlanPath = planPath || run.manifest.onboarding?.config?.capturePlan || null;
  if (resolvedPlanPath) {
    plan = assertCapturePlan(JSON.parse(await readFile(resolvedPlanPath, 'utf8')));
    plan = repointPlanUrl(plan, effectiveUrl);
    if (Array.isArray(states) && states.length > 0) {
      const wanted = new Set(states);
      const filtered = plan.states.filter(state => wanted.has(state.id));
      if (!filtered.length) throw new Error(`None of the requested states (${states.join(', ')}) exist in the Capture Plan.`);
      plan = assertCapturePlan({ ...plan, states: filtered });
    }
  }

  const sourceRoot = repo || run.manifest.execution?.worktree || run.manifest.onboarding?.repository?.root || null;
  // Reuse the standard capture functions inside the isolated scratchRoot ('before' slot of scratchRoot).
  const capture = plan
    ? await capturePlan({ plan, directory: scratchRoot, phase: 'before', channel: browser, sourceRoot, signal })
    : await capturePage({ url: effectiveUrl, directory: scratchRoot, phase: 'before', viewports: DEFAULT_VIEWPORTS, channel: browser, signal });

  const entries = captureEntries(capture);
  const unreachable = entries
    .filter(entry => entry.reached === false || !entry.dom)
    .map(entry => ({ state: entry.legacy ? entry.configurationId : captureKey(entry.stateId, entry.configurationId), error: entry.error || 'State was not reached.' }));

  const l1 = deterministicChecks({ phase: 'fast-check', capture, entries });
  const hierarchyWarnings = entries
    .filter(entry => entry.reached !== false && entry.dom)
    .flatMap(entry => {
      const stateKey = entry.legacy ? entry.configurationId : captureKey(entry.stateId, entry.configurationId);
      return evaluateTaskHierarchy({ stateKey, viewportWidth: entry.width || 1280, dom: entry.dom }).warnings;
    });

  const report = {
    version: 'fast-check@1',
    checkId,
    runId: run.manifest.id,
    checkedAt: new Date().toISOString(),
    url: effectiveUrl,
    status: unreachable.length === 0 && l1.findings.length === 0 ? 'clean' : 'issues-detected',
    statesChecked: entries.length,
    unreachable,
    findings: l1.findings,
    evidence: l1.evidence,
    hierarchyWarnings,
    directory: scratchRoot,
    assurance: 'Zero-token inner-loop L1 & geometric self-check only. Does not modify captures.after or substitute for outer-loop independent Visual QA and human judgment.'
  };
  await writeFile(join(scratchRoot, 'fast-check-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  return report;
}
