// A bounded read-only report. It never writes findings, a diagnosis, an edit
// scope or a passing attestation. Formal repairs still use the admission gate.
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {captureEntries, captureOriginals} from './capture-state.js';
import {loadRun, withRunLock, writeJson} from './store.js';
import {readVerificationFile, verificationHash} from './verification.js';
import {pngDimensions} from './whole-page.js';
import {evidenceLevel} from './evidence-policy.js';

const missing = reason => ({verdict:'needs-evidence', reason});
const positive = value => Number.isSafeInteger(value) && value > 0;

export function horizontalReview(entry) {
  const layout = entry.dom?.horizontalLayout;
  if (!layout || !positive(layout.content) || !positive(layout.viewport) || !positive(entry.documentSize?.width) ||
      !Array.isArray(layout.crossing) || !Array.isArray(layout.local)) {
    return missing('The original capture lacks document and local scroll measurements.');
  }
  const {content, viewport, local, crossing} = layout;
  if (content < viewport || viewport > entry.width || !positive(entry.width) ||
      entry.dom.horizontalOverflow !== (content > entry.width + 1) ||
      (content > viewport + 1 && entry.documentSize.width !== content)) {
    return missing('Document dimensions disagree across the screenshot boundary.');
  }
  if (content <= viewport + 1) {
    const reason = local.length
      ? 'The document fits. Horizontal scrolling stays inside ' + local.map(x => x.tag + ' (' + x.content + ' px in ' + x.viewport + ' px)').join(', ') + '.'
      : 'The document fits its ' + viewport + ' px viewport.';
    return {verdict:'not-issue', reason, impact:'No document-level horizontal scrolling required in this state.'};
  }
  const item = crossing.find(x => x.left < -1 || x.right > viewport + 1);
  if (!item) return missing('The document is wider than the viewport, but no visible text or control was shown to cross its edge. Inspect intent and clipping.');
  return {
    verdict:'defect',
    reason:'The ' + content + ' px document exceeds its ' + viewport + ' px viewport. A visible ' + item.tag +
      ' spans x=' + item.left + ' to ' + item.right + ' outside a local scroll container.',
    impact:'Part of the text or control is outside the initial view. Check access to it before proposing a repair.'
  };
}

async function inspectEntry(run, entry, capture) {
  const state = {
    state:entry.stateId, configuration:entry.configurationId, language:entry.dom?.language || null,
    page:entry.finalUrl || entry.start?.url || run.manifest.url, screenshot:entry.screenshot || null,
    reproduction:['Open ' + (entry.start?.url || run.manifest.url) + ' at ' + entry.width + 'x' + entry.height,
      ...(entry.actions || []).map(action => action.type + (action.selector ? ' ' + action.selector : ''))]
  };
  if (!entry.reached || entry.status < 200 || entry.status >= 400 || !Number.isInteger(entry.status) ||
      !entry.dom || !entry.screenshot || (entry.completedActions ?? 0) !== (entry.actions || []).length) {
    return {...state, ...missing(entry.error || 'The planned state was not reached.')};
  }
  const hashes = {};
  try {
    for (const file of captureOriginals({states:[entry]})) {
      const bytes = await readVerificationFile(run.directory, file, 24*1024*1024);
      const hash = verificationHash(bytes);
      if (!capture.verificationOriginalHashes?.[file] || hash !== capture.verificationOriginalHashes[file]) {
        return {...state, ...missing('No matching capture-time image hash for ' + file + '.')};
      }
      const image = pngDimensions(bytes);
      if (file === entry.screenshot && (image.width !== entry.screenshotSize?.width || image.height !== entry.screenshotSize?.height)) {
        return {...state, ...missing('Original dimensions disagree with the recorded screenshot.')};
      }
      hashes[file] = hash;
    }
  } catch {
    return {...state, ...missing('A bound original is missing or unreadable.')};
  }
  return {...state, originals:hashes, ...horizontalReview(entry)};
}

function checkAssessment(input, states) {
  if (input === undefined) return;
  const text = value => typeof value === 'string' && value.trim() && value.length <= 4000;
  const list = values => Array.isArray(values) && values.length <= 100 && values.every(text);
  const fields = ['verdict','observation','expected','impact','reproduction','alternativesChecked','untested','screenshotRefs'];
  if (!input || !['defect','not-issue','needs-evidence'].includes(input.verdict) ||
      Object.keys(input).some(key => !fields.includes(key)) ||
      ![input.observation,input.expected,input.impact,input.alternativesChecked].every(text) ||
      ![input.reproduction,input.untested,input.screenshotRefs].every(list) || !input.reproduction.length ||
      (input.verdict !== 'needs-evidence' && !input.screenshotRefs.length) ||
      (input.verdict === 'needs-evidence' && !input.untested.length)) {
    throw Error('Invalid quick assessment. Supply verdict, observation, expected, impact, reproduction[], alternativesChecked, untested[] and screenshotRefs[].');
  }
  if (input.screenshotRefs.some(path => !states.some(state => Object.hasOwn(state.originals || {}, path)))) {
    throw Error('Quick assessment must cite an available, bound original.');
  }
  if (input.verdict === 'not-issue' && states.some(state => !input.screenshotRefs.includes(state.screenshot))) {
    throw Error('A no-issue task assessment needs every planned state. Report missing evidence instead.');
  }
}

export async function quickReview(run, assessment) {
  const {manifest, spec} = run, capture = manifest.captures?.before;
  const states = [];
  for (const entry of captureEntries(capture)) states.push(await inspectEntry(run, entry, capture));
  checkAssessment(assessment, states);
  const untested = states.filter(row => !row.originals).map(row => row.state + '/' + row.configuration + ' - ' + row.reason);
  if (!states.length) untested.push('Missing baseline captures.');
  if (capture?.scrollSurfaceCoverage?.some(row => row.inconsistent || row.missing?.length)) untested.push('Incomplete scroll-surface coverage.');
  const incomplete = untested.length > 0;
  const results = states.map(row => row.verdict);
  const layoutVerdict = incomplete ? 'needs-evidence' : results.includes('defect') ? 'defect' :
    results.includes('needs-evidence') ? 'needs-evidence' : 'not-issue';
  if (assessment) untested.push(...assessment.untested);
  else untested.push('Only horizontal layout was checked. Task completion, other interactions and other visual defects remain unassessed.');
  if (assessment?.verdict === 'not-issue' && layoutVerdict === 'defect') untested.push('The operator conclusion conflicts with the measured overflow. Resolve the discrepancy before repair.');
  return {
    version:'quick-review@1', runId:manifest.id, task:spec.project.task, readOnly:true,
    baselineHash:verificationHash(capture || null), scope:assessment ? 'task' : 'horizontal-layout',
    verdict:incomplete || (assessment?.verdict === 'not-issue' && layoutVerdict === 'defect') ?
      'needs-evidence' : assessment?.verdict ?? layoutVerdict,
    layoutVerdict, states, ...(assessment ? {assessment} : {}), untested
  };
}

export async function saveQuickReview(directory, assessment) {
  return withRunLock(directory, async () => {
    const run = await loadRun(directory);
    const m = run.manifest;
    if (m.mode !== 'review' || evidenceLevel(m.evidencePolicy) !== 'visual' || m.confirmation || m.plan ||
        m.execution || m.judgment || m.captures.after || m.diagnosis) {
      throw Error('Quick review requires a visual baseline before diagnosis or repair.');
    }
    if (m.quickReview && assessment === undefined && !(m.quickReview.empty && m.captures.before)) return readQuickReview(run);
    const record = await quickReview(run, assessment);
    const hash = verificationHash(record), path = 'quick-review-' + hash + '.json';
    if (Buffer.byteLength(JSON.stringify(record, null, 2)) >= 2*1024*1024) throw Error('Quick review exceeds 2 MiB. Narrow the task.');
    await writeJson(join(run.directory, path), record);
    m.quickReview = {path, hash, empty:!m.captures.before};
    delete m.quickReport;
    await writeJson(join(run.directory, 'run.json'), m);
    return record;
  });
}

export async function deliverQuickReport(directory, html, hash) {
  return withRunLock(directory, async () => {
    const run = await loadRun(directory);
    const m = run.manifest;
    if (m.quickReview?.hash !== hash || m.experienceAudit || m.diagnosis || m.confirmation) {
      throw Error('The quick review changed during delivery. Rebuild the report.');
    }
    await readQuickReview(run);
    await writeFile(join(run.directory, 'report.html'), html, 'utf8');
    m.quickReport = {hash, sha256:verificationHash(html)};
    await writeJson(join(run.directory,'run.json'), m);
  });
}

export async function readQuickReview(run) {
  const ref = run.manifest.quickReview;
  if (!ref || !/^[a-f0-9]{64}$/.test(ref.hash) || ref.path !== 'quick-review-' + ref.hash + '.json') throw Error('Invalid quick review reference.');
  const record = JSON.parse(await readVerificationFile(run.directory, ref.path, 2*1024*1024));
  if (verificationHash(record) !== ref.hash || record.runId !== run.manifest.id || record.task !== run.spec.project.task ||
      record.baselineHash !== verificationHash(run.manifest.captures.before || null)) throw Error('Quick review or baseline changed.');
  const current = await quickReview(run);
  if (verificationHash(record.states) !== verificationHash(current.states)) throw Error('Quick review originals changed. Recheck the baseline.');
  return record;
}
