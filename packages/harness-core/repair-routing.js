import {captureEntries, captureKey, entriesByKey, capturedTaskContext} from './capture-state.js';
import {captureRouteKey} from './whole-page.js';

// Only very specific, reproducible edits may use the focused check. A broad
// route expands verification, never permission to edit more pages.
const keyOf = entry => captureKey(entry.stateId, entry.configurationId);
function samples(entry, kind) {
  const dom = entry.dom || {};
  const controls = dom.controls || [];
  return kind === 'link'
    ? controls.filter(item => item.tag === 'a').map(item => item.href)
    : [...(dom.visibleCopy || []), ...controls.map(item => item.label)];
}

export function repairRoute(manifest, experience) {
  const {decision, audit} = experience;
  const {targetedChange:change, components, repairImpact, problemIds} = decision;
  const entries = captureEntries(manifest.captures.before);
  const scope = entries.map(entry => ({
    key:keyOf(entry), page:captureRouteKey(entry), language:entry.dom?.language || null,
    state:entry.stateId, configuration:entry.configurationId
  }));
  const full = reason => ({mode:'full', reason, scope,
    checks:['Reproduce the original task and affected states.', 'Check affected consumers, error recovery and any writes in an authorized test environment.',
      'Retain configured checks, independent review and human judgment.'], skipped:[]});
  if (manifest.confirmation?.verdict !== 'supported') throw Error('Record the user-authorized repair before choosing checks.');
  if (components.some(item => item.consumers.length > 1) || decision.risk === 'shared') return full('A shared component can affect multiple consumers.');
  if (decision.risk === 'write') return full('A data write needs safe test data and recovery checks.');
  if (decision.risk === 'cross-page') return full('A cross-page task requires checking the other affected routes.');
  if (decision.risk === 'conflict') return full('Conflicting evidence needs independent verification.');
  if (decision.risk === 'unknown' || repairImpact !== 'local') return full('Impact is broad or not confined to a single usage.');
  if (!['review','repair'].includes(audit.task.goal?.kind) || problemIds.length !== 1 ||
      components.length !== 1 || (manifest.repair && manifest.repair.findingIds.length !== 1)) return full('Multiple changes or a design goal require complete review.');
  if (!change) return full('No exact copy or link substitution was specified.');
  if (change.from === change.to) throw Error('A scoped substitution must change the value.');
  if (!scope.length || entries.some((entry,i) => !entry.reached || !entry.screenshot || !scope[i].page || !scope[i].language)) {
    return full('A page, language or baseline state is missing.');
  }
  const count = (entry,value) => samples(entry,change.kind).filter(item => item === value).length;
  const targets = entries.filter(entry => count(entry,change.from));
  if (!targets.length || targets.some(entry => count(entry,change.from) !== 1 || count(entry,change.to))) {
    return full('The baseline does not identify one unambiguous occurrence per affected state.');
  }
  if (new Set(targets.map(captureRouteKey)).size > 1) return full('The original value appears on more than one page.');
  const affected = targets.map(keyOf);
  return {
    mode:'targeted', reason:'One authorized local ' + change.kind + ' change on a single page with reproducible baseline evidence.',
    scope, affected, change,
    checks:['Replay the original actions in each affected configuration.', 'Check the exact replacement, language and layout against the baseline.',
      'Keep configured tests, independent review and human judgment.'],
    skipped:scope.filter(item => !affected.includes(item.key)).map(item => ({
      key:item.key, check:'Exact substitution', reason:'No matching original in this state. Retain as a regression control.'
    }))
  };
}

export function replayTargetedChange(manifest, route) {
  if (route?.mode !== 'targeted') return null;
  const before = entriesByKey(manifest.captures.before), after = entriesByKey(manifest.captures.after);
  const {kind, from, to} = route.change;
  const checks = route.scope.map(({key, page, language}) => {
    const first = before.get(key), last = after.get(key);
    const result = (status, reason) => ({key, page, language, status, reason, before:first?.screenshot || null, after:last?.screenshot || null});
    if (!first || !last?.reached || !last.screenshot || !last.dom || !Number.isInteger(last.status) || last.status < 200 || last.status >= 400 ||
        !page || page !== captureRouteKey(last) || language !== last.dom.language ||
        first.width !== last.width || first.height !== last.height ||
        JSON.stringify(capturedTaskContext(first)) !== JSON.stringify(capturedTaskContext(last)) ||
        (last.completedActions ?? 0) !== (first.actions || []).length) return result('needs-evidence','Page, language, viewport or task replay is incomplete or mismatched.');
    const original = samples(first,kind), observed = samples(last,kind);
    const affected = route.affected.includes(key);
    const index = original.indexOf(from);
    if (affected && index < 0) return result('needs-evidence','Baseline text is missing.');
    const expected = original.map(item => affected && item === from ? to : item);
    if (JSON.stringify(expected) !== JSON.stringify(observed)) return result('fail','The exact substitution or preservation of other sampled values failed.');
    if (last.dom.horizontalOverflow && !first.dom.horizontalOverflow) return result('fail','New document overflow after the change.');
    return result('pass',affected ? 'Expected value in the same sampled position.' : 'Unchanged sampled values in a regression control.');
  });
  return {status:checks.some(row => row.status === 'fail') ? 'fail' : checks.every(row => row.status === 'pass') ? 'pass' : 'needs-evidence',
    checks, skipped:route.skipped, limitations:'Sampled rendered values only. Link checks compare href without visiting the destination.'};
}
