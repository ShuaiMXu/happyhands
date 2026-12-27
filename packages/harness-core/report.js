import {escapeHtml, figure} from './ui-report.js';
export {escapeHtml};
import {technicalWorkflow} from './evidence-policy.js';
import {reportStyle} from './report-style.js';
// One self-contained HTML file per run: no server, no build step, no network.
//
// A finished run already holds everything a reviewer needs, but it is spread over
// a 100 KB manifest, several JSON records and a folder of screenshots. This module
// folds it into one file a person can open, attach to a message or archive next to
// the release. It reports state; it never decides acceptance.

import {readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extname, join, resolve} from 'node:path';
import {loadRun, saveDiagnosisReport} from './store.js';
import {isReportableFinding} from './finding-admission.js';
import {readFindingAssessments,findingIsExcluded,findingIsAssessedDefect} from './finding-assessments.js';
import {captureEntries} from './capture-state.js';
import {matchedCriterionStates} from './criterion-evidence.js';
import {criterionSourceChanges} from './criterion-source-evidence.js';
import {experienceFor} from './experience-orchestration.js';
import {readVisualReviewBinding} from './visual-review-binding.js';
import {visualReviewFor, workflowState} from './workflow.js';
import {memoryChecks} from './memory-checks.js';
import {deliverQuickReport,readQuickReview} from './quick-review.js';

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MIME = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif'};

function stageLine(manifest) {
  const technical = technicalWorkflow(manifest, {});
  if (technical) return technical.stage;
  if (['review','quick-review'].includes(workflowState(manifest).completionKind)) return 'read-only review';
  if (workflowState(manifest).completionKind === 'diagnosis') return 'diagnostic report — no reportable candidates';
  if (manifest.judgment) return 'judged';
  if (manifest.visualReviews?.length) return 'visual QA recorded';
  if (manifest.evaluation) return 'evaluated';
  if (manifest.captures?.after) return 'after capture recorded';
  if (manifest.execution) return 'executed';
  if (manifest.plan) return 'planned';
  if (manifest.confirmation) return 'confirmed';
  if (manifest.diagnosis) return 'diagnosed';
  if (manifest.captures?.before) return 'baseline captured';
  return 'started';
}

async function inlineImage(directory, relativePath) {
  if (!relativePath) return null;
  const mime = MIME[extname(relativePath).toLowerCase()];
  if (!mime) return null;
  try {
    const bytes = await readFile(join(directory, relativePath));
    if (bytes.length > MAX_IMAGE_BYTES) return {src: null, path: relativePath, hash: createHash('sha256').update(bytes).digest('hex'), skipped: 'Image is larger than 12 MB; open it from the run folder.'};
    return {src: `data:${mime};base64,${bytes.toString('base64')}`, path: relativePath, hash: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length};
  } catch (error) {
    if (error.code === 'ENOENT') return {src: null, path: relativePath, hash: null, skipped: 'Screenshot is recorded but missing from the run folder.'};
    throw error;
  }
}

function findingsTable(findings,confirmation) {
  if (!findings.length) return '<p class="muted">No reportable repair candidates were recorded for this captured scope.</p>';
  const rows = findings.map(finding => `<tr>
    <td><strong>${escapeHtml(finding.title)}</strong><br><span class="muted">${escapeHtml(finding.id)}</span></td>
    <td data-label="Status">${escapeHtml(confirmation?.verdict==='supported'&&confirmation.findingId===finding.id?'supported':finding.verificationStatus)}</td>
    <td data-label="Priority">${Number(finding.priority).toFixed(1)}</td>
    <td data-label="Proposal">${escapeHtml(finding.proposal || '')}</td>
  </tr>`).join('');
  return `<table><thead><tr><th>Finding</th><th>Status</th><th>Priority</th><th>Proposal</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function gateList(run) {
  const m = run.manifest;
  const technical = technicalWorkflow(m, {});
  const diagnostic = workflowState(m).completionKind === 'diagnosis';
  const rows = diagnostic ? [
    ['Baseline capture', 'recorded'],
    ['Diagnosis', 'complete — no reportable repair candidates in the captured scope'],
    ['Repair execution', 'not required — no candidate selected'],
    ['Independent visual QA', 'not assessed — diagnostic completion is not a quality pass'],
    ['Human judgment', 'not requested — no change submitted for acceptance']
  ] : technical ? [
    ['Evidence level', technical.level],
    ['Declared check', m.evidencePolicy.kind],
    ['Before', m.technicalEvidence?.before?.status || 'missing'],
    ['After', m.technicalEvidence?.after?.status || 'missing'],
    ['Independent visual QA', technical.visual],
    ['Human judgment', 'not recorded']
  ] : [
    ['Baseline capture', m.captures?.before ? 'recorded' : 'missing'],
    ['Diagnosis', m.diagnosis ? 'recorded' : 'missing'],
    ['User confirmation', m.confirmation ? `${m.confirmation.verdict} — ${m.confirmation.note}` : 'missing'],
    ['Plan', m.plan?.path ? `${m.plan.kind || 'plan'} — ${m.plan.path}` : 'missing'],
    ['Execution', m.execution ? `${m.execution.agent?.id || 'agent'} exited ${m.execution.exitCode}${m.execution.boundaryBreaches?.length ? ` — ${m.execution.boundaryBreaches.length} boundary breach(es)` : ''}` : 'missing'],
    ['After capture', m.captures?.after ? 'recorded' : 'missing'],
    ['Evaluation', m.evaluation ? 'recorded (structural checks only)' : 'missing'],
    ['Independent visual QA', m.visualReviews?.length ? `${m.visualReviews.length} review(s)` : 'missing'],
    ['Human judgment', m.judgmentWithdrawal ? `withdrawn — ${m.judgmentWithdrawal.reason}` : m.judgment ? `${m.judgment.decision} — ${m.judgment.reason}` : 'pending']
  ];
  return `<table class="gates"><tbody>${rows.map(([name, value]) => `<tr><th>${escapeHtml(name)}</th><td>${escapeHtml(value)}</td></tr>`).join('')}</tbody></table>`;
}

const items = values => values.map(escapeHtml).join('<br>');

function status(verdict) {
  const path = verdict === 'not-issue' ? 'M6 10l3 3 5-6' :
    verdict === 'defect' ? 'M10 5.5v5M10 14v.5' : 'M6 10h8';
  return `<span class="status" data-verdict="${escapeHtml(verdict)}">
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="8.5"/><path d="${path}"/></svg>
    ${escapeHtml(verdict)}</span>`;
}

function quickSummary(review) {
  const assessment = review.assessment;
  const observed = assessment ? `<dl>
    <dt>Observed</dt><dd>${escapeHtml(assessment.observation)}</dd>
    <dt>Expected</dt><dd>${escapeHtml(assessment.expected)}</dd>
    <dt>Impact</dt><dd>${escapeHtml(assessment.impact)}</dd>
    <dt>Reproduction</dt><dd>${items(assessment.reproduction)}</dd>
    <dt>Alternatives checked</dt><dd>${escapeHtml(assessment.alternativesChecked)}</dd>
    <dt>Originals</dt><dd>${items(assessment.screenshotRefs)}</dd>
    </dl>` : '';
  const answer = {
    'not-issue':assessment ? 'No issue in the tested task' : 'The page fits the tested viewports',
    'defect':assessment ? 'A defect was observed' : 'Content extends beyond the viewport',
    'needs-evidence':'More evidence is needed'
  };
  return `<section aria-label="Quick review">
    <h2 class="result">${answer[review.verdict]} <small>${status(review.verdict)}</small></h2>
    ${observed}
    ${assessment ? '<h3>Horizontal layout by state</h3>' : ''}
    ${review.states.map((row,i) => `<div class="observation">
      <h3>${escapeHtml(row.state)} / ${escapeHtml(row.configuration)}<br>${status(row.verdict)}</h3>
      <div><p>${escapeHtml(row.reason)}${row.verdict==='not-issue' ? '' : ' '+escapeHtml(row.impact)}</p>
        <p class="muted">${items(row.reproduction)}</p></div>
      ${row.screenshot && row.originals ? `<a href="#capture-${i}" aria-label="View ${escapeHtml(row.state)} ${escapeHtml(row.configuration)} screenshot">View image</a>` : ''}
    </div>`).join('')}
    <div class="coverage">${review.untested.length ? `<h3>Untested or unresolved</h3><p>${items(review.untested)}</p>` : ''}
    <p>This check grants no repair authority. A formal finding requires separate evidence review.</p></div>
  </section>`;
}

function repairSummary(manifest) {
  const route = manifest.plan?.repairRoute;
  if (!route) return '';
  const replay = manifest.evaluation?.targeted;
  const checks = replay?.checks.map(row => row.key + ' — ' + row.status + '. ' + row.reason) || [];
  return `<h2>${route.mode === 'targeted' ? 'Targeted' : 'Full'} verification</h2>
    <p>${escapeHtml(route.reason)}</p>
    <dl>
      <dt>Baseline scope</dt><dd>${items(route.scope.map(row => [row.key,row.page || 'Unknown page',row.language || 'Unknown language'].join(' / ')))}</dd>
      <dt>Planned</dt><dd>${items(route.checks)}</dd>
      ${checks.length ? '<dt>Replay</dt><dd>' + items(checks) + '<br>' + escapeHtml(replay.limitations) + '</dd>' : ''}
      ${route.skipped.length ? '<dt>Skipped</dt><dd>' + items(route.skipped.map(row => row.key + ' — ' + row.check + '. ' + row.reason)) + '</dd>' : ''}
    </dl>`;
}

function technicalTrace(manifest) {
  const policy = manifest.evidencePolicy;
  const {before, after} = manifest.technicalEvidence || {};
  const target = {
    'node-syntax': () => `${policy.file} parses successfully`,
    'button-name': () => `${policy.selector} has the accessible name “${policy.name}”`,
    'horizontal-overflow': () => 'The document fits the viewport without horizontal overflow'
  }[policy.kind]();
  const key = check => check.key ?? check.file;
  const old = new Map((before?.checks || []).map(check => [key(check), check]));
  const current = new Map((after?.checks || []).map(check => [key(check), check]));
  const both = [...new Set([...old.keys(), ...current.keys()])];
  const results = both.map(state => {
    const a = old.get(state), b = current.get(state);
    const details = b || a;
    const dimensions = details.viewport ? ` — ${details.viewport.width}×${details.viewport.height}` : '';
    const route = details.route ? ` — ${details.route}` : '';
    if (a && b && (a.route !== b.route || a.viewport?.width !== b.viewport?.width || a.viewport?.height !== b.viewport?.height)) return `${state}: before and after did not match`;
    return `${state}${dimensions}${route}: ${a?.status ?? 'missing'} → ${b?.status ?? 'missing'}`;
  });
  return `<h2>Requirement evidence</h2><dl>
  <dt>Declared requirement</dt><dd>${escapeHtml(target)}</dd>
  <dt>Changed files in the candidate</dt><dd>${after?.changedFiles ? items(after.changedFiles) : 'No source delta recorded.'}</dd>
  <dt>Before and after checks</dt><dd>${results.length ? items(results) : 'No checks recorded.'}</dd>
  <dt>Technical result</dt><dd>${escapeHtml(technicalWorkflow(manifest, {}).stage)}${after?.diagnostic ? ` — ${escapeHtml(after.diagnostic)}` : ''}</dd>
  </dl>`;
}

async function visualTrace(run) {
  const {manifest} = run;
  if (!manifest.experienceAudit?.goal) return '';
  let criteria;
  try { criteria = (await experienceFor(run, manifest.designDecision ? 'decision' : 'audit')).audit.task.goal.criteria; }
  catch { return '<h2>Requirement evidence</h2><p>Bound task evidence is missing or changed.</p>'; }
  if (!manifest.captures.after && !manifest.execution && !manifest.plan && !manifest.confirmation) {
    return `<h2>Review criteria</h2><ul>${criteria.map(text=>`<li>${escapeHtml(text)}</li>`).join('')}</ul>
      <p class="muted">These are the requested checks. Only the recorded observations establish what was tested.</p>`;
  }
  let independent = '';
  let assessments = [], sourceChanges, qaStatus = 'not-reviewed';
  try {
    sourceChanges = await criterionSourceChanges(run);
    const reference = visualReviewFor(manifest, 'visual-qa-evaluator');
    if (reference) {
      const {review} = await readVisualReviewBinding(run, reference, {requireBound:true});
      assessments = review.criterionAssessments || [];
      const comparison = review.designComparison;
      const dimensions = review.experienceAssessments || [];
      if (comparison || dimensions.length) {
        independent = `<h2>Independent design review</h2>
          ${comparison ? `<p><strong>${escapeHtml(comparison.verdict)}</strong> — ${escapeHtml(comparison.reason)}</p>` : ''}
          <dl>${dimensions.map(row=>`<dt>${escapeHtml(row.dimension)} — ${escapeHtml(row.verdict)}</dt><dd>${escapeHtml(row.reason)}</dd>`).join('')}</dl>`;
      }
      if (!assessments.length) qaStatus = 'no criterion-level assessment recorded';
    } else if (manifest.visualReviews?.some(row => row.skillId === 'visual-qa-evaluator')) qaStatus = 'review is stale';
  } catch { qaStatus = 'review or source evidence is missing or changed'; }
  const rows = criteria.map((requirement, index) => {
    const result = assessments.find(row => row.criterion === index + 1);
    const states = result ? matchedCriterionStates(manifest, result.screenshotRefs).map(row => row.state) : [];
    return `<article><h3>${escapeHtml(requirement)}</h3><dl>
      <dt>Changed files</dt><dd>${result?.changedFiles.length ? items(result.changedFiles) : sourceChanges ? 'No changed files associated with this criterion.' : 'No captured source delta available.'}</dd>
      <dt>Matched states</dt><dd>${states.length ? items(states) : 'No matching before and after state cited.'}</dd>
      <dt>Originals and checks</dt><dd>${items([...(result?.screenshotRefs || []), ...(result?.verificationRefs || [])]) || 'No evidence cited.'}</dd>
      <dt>Independent result</dt><dd>${escapeHtml(result ? `${result.verdict} — ${result.reason}` : qaStatus)}</dd>
    </dl></article>`;
  });
  return independent + `<h2>Requirement evidence</h2>${rows.join('\n')}`;
}

async function imageRows(run) {
  const manifest = run.manifest;
  const before = manifest.captures?.before ? captureEntries(manifest.captures.before) : [];
  const after = manifest.captures?.after ? captureEntries(manifest.captures.after) : [];
  const keyOf = entry => JSON.stringify([entry.stateId,entry.configurationId]);
  const beforeByKey = new Map(before.map(entry => [keyOf(entry), entry]));
  const afterByKey = new Map(after.map(entry => [keyOf(entry), entry]));
  const rows = [];
  const both = Boolean(manifest.captures?.before && manifest.captures?.after);
  for (const key of new Set([...beforeByKey.keys(),...afterByKey.keys()])) {
    const original = beforeByKey.get(key), candidate = afterByKey.get(key);
    const entry = original || candidate;
    const name = entry.legacy ? entry.configurationId : `${entry.stateId} / ${entry.configurationId}`;
    const dimensions = row => row?.width && row.height ? `${row.width}×${row.height}` : '';
    const sizes = [...new Set([dimensions(original),dimensions(candidate)].filter(Boolean))];
    const beforeImage = await inlineImage(run.directory, original?.screenshot);
    const afterImage = await inlineImage(run.directory, candidate?.screenshot);
    const mismatch = original && candidate && (sizes.length>1 || original.reached===false || candidate.reached===false);
    const pictures = [
      original || both ? figure(beforeImage, 'before', both ? 'Before' : 'Original', name) : '',
      candidate || both ? figure(afterImage, 'after', both ? 'After' : 'First render', name) : ''
    ];
    rows.push(`<section class="capture" id="capture-${rows.length}" tabindex="-1">
      <div class="view-bar"><h3>${escapeHtml(name)} <span class="muted">${escapeHtml(sizes.join(' → '))}</span></h3>
      <a class="jump" href="#overview">Back to summary</a></div>
      ${mismatch ? '<p>These captures do not show the same reached viewport. Inspect each separately.</p>' : ''}
      <div class="pair">${pictures.join('')}</div></section>`);
  }
  if (!rows.length) rows.push('<p class="muted">This run has no screenshots to show.</p>');
  return rows.join('\n');
}

export async function buildRunReport({directory, outputPath} = {}) {
  if (!directory) throw Error('A run directory is required.');
  const run = await loadRun(directory);
  const manifest = run.manifest;
  let diagnosis = null;
  const quick = manifest.quickReview ? await readQuickReview(run) : null;
  const completion = workflowState(manifest).completionKind;
  const readOnly = ['review','quick-review'].includes(completion);
  if (manifest.diagnosis?.path) {
    try { diagnosis = JSON.parse(await readFile(join(directory, manifest.diagnosis.path), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const project = run.spec.project || {};
  const assessments=diagnosis?await readFindingAssessments(run,diagnosis):[];
  const reportFindings=(diagnosis?.findings||[]).filter(item=>!findingIsExcluded(item,assessments)&&(isReportableFinding(item)||findingIsAssessedDefect(item,assessments)||manifest.confirmation?.verdict==='supported'&&manifest.confirmation.authority!=='user-delegated'&&manifest.confirmation.findingId===item.id));
  const title = project.name || manifest.id;
  const images = await imageRows(run);
  const trace = technicalWorkflow(manifest, {}) ? technicalTrace(manifest) : await visualTrace(run);
  const regressions = await memoryChecks(run);
  const execution = manifest.execution;
  const ledger = [
    ['Run', manifest.id],
    ['Stage', stageLine(manifest)],
    ['Policy', manifest.experiencePolicy || 'default'],
    ['Preview', manifest.url || '—'],
    ['Created', manifest.createdAt || '—'],
    ['Brief', manifest.plan?.path || '—'],
    ['Brief hash', manifest.plan?.briefHash ? `${manifest.plan.briefHash.slice(0, 16)}…` : '—'],
    ['Diff', execution?.diffStat || '—'],
    ['Independent review', visualReviewFor(manifest, 'visual-qa-evaluator')?.path || '—'],
    ['Specialist check index', manifest.verificationEvidence?.path || '—'],
    ['Changed files', execution?.changedFiles?.join(', ') || '—']
  ];
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — run ${escapeHtml(manifest.id)}</title>
<style>${reportStyle}</style>
</head>
<body>
<header id="overview" tabindex="-1">
  <div class="signature"><strong>HappyHands</strong>
    <div class="meta"><span>${escapeHtml(title)}</span><span>${escapeHtml(stageLine(manifest))}</span><code>Run ${escapeHtml(manifest.id)}</code></div>
  </div>
  <h1>${escapeHtml(project.task || project.goal || title)}</h1>
</header>
<main>

${quick ? quickSummary(quick) : ''}
${repairSummary(manifest)}
${readOnly ? '' : '<h2>Gates</h2>' + gateList(run)}
${completion === 'review' ? '<p>Read-only diagnosis. No edits or independent acceptance decisions were made.</p><p>' + escapeHtml(manifest.diagnosisState?.reason) + '</p>' : ''}

${manifest.diagnosisState?.summary ? `<h2>Baseline diagnosis</h2><p>${escapeHtml(manifest.diagnosisState.summary)}</p><p class="muted">${escapeHtml((manifest.diagnosisState.limitations || []).join(' '))}</p>` : ''}
${workflowState(manifest).completionKind === 'diagnosis' ? '<p>Diagnosis is complete for the captured scope. This report does not establish a quality pass, an absence of issues outside that scope, or human acceptance.</p>' : ''}

${trace}
${regressions.length ? `<h2>Historical regression checks</h2><dl>${regressions.map(row=>`<dt>${escapeHtml(row.failureClass || row.id)}</dt><dd>${escapeHtml([row.status,row.result,row.reason].filter(Boolean).join(' — '))}${row.evidence?.path ? ` — ${escapeHtml(row.evidence.path)}` : ''}</dd>`).join('')}</dl>` : ''}
${manifest.technicalEvidence ? `<h2>Technical verification</h2><pre>${escapeHtml(JSON.stringify(manifest.technicalEvidence, null, 2))}</pre>` : ''}
${completion === 'quick-review' ? '' : '<h2>Findings</h2>' + findingsTable(reportFindings,manifest.confirmation)}
${assessments.length?`<h2>Candidate judgments</h2><p>The original diagnosis is retained. Operator assessments do not grant human acceptance.</p><dl>${assessments.map(item=>`<dt>${escapeHtml(item.findingId)} — ${escapeHtml(item.verdict)}</dt><dd>${escapeHtml(item.note)} — evidence: ${escapeHtml(item.evidenceRefs.join(', '))}</dd>`).join('')}</dl>`:''}

<h2>Screenshots</h2>
${images}

<details class="ledger"><summary>Run details</summary>
<table class="gates"><tbody>${ledger.filter(([,value]) => value && value !== '—').map(([name, value]) => `<tr><th>${escapeHtml(name)}</th><td>${escapeHtml(value)}</td></tr>`).join('')}</tbody></table>
</details>
</main>
<footer>
  Generated by <code>happyhands report</code> at ${escapeHtml(new Date().toISOString())}.
  Only a person can accept a change. Missing evidence leaves a check unresolved.
</footer>
</body>
</html>
`;
  const target = resolve(outputPath || join(directory, 'report.html'));
  if (['diagnosis','review','quick-review'].includes(completion)) {
    if (completion === 'quick-review') await deliverQuickReport(directory, html, manifest.quickReview.hash);
    else await saveDiagnosisReport(directory, {html, diagnosisHash:manifest.diagnosisState.hash});
    if (target !== join(run.directory, 'report.html')) await writeFile(target, html, 'utf8');
  } else await writeFile(target, html, 'utf8');
  return {path: target, bytes: Buffer.byteLength(html), findings:reportFindings.length, images: (html.match(/data:image\//g) || []).length};
}
