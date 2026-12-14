// One command instead of three hand-written JSON files. From a repository, a
// running preview URL and the user's task in their own words, build the minimum
// valid Experience Spec, a desktop + phone Capture Plan for that page, and the
// project config `start` reads. The files go outside the product repository so
// the checkout stays clean for isolated execution.

import {basename, resolve} from 'node:path';

export const QUICKSTART_CONFIGURATIONS = Object.freeze([
  {id: 'desktop', viewport: {width: 1280, height: 800}},
  {id: 'phone', viewport: {width: 390, height: 844}}
]);

function requestFinding(request) {
  return {id: 'REQUEST', title: request.slice(0, 120), evidenceIds: ['E-request'], impact: 3, confidence: 3, effort: 2, proposal: `Requested change, not an observed defect: ${request}`};
}

// Legacy quickstart used authored-sample for both requests and observations.
// Only the exact generated pair identifies a request in these older specs.
export function requestEvidence(spec, finding) {
  return spec.evidence.filter(row => {
    if (finding && !finding.evidenceIds.includes(row.id)) return false;
    if (row.origin === 'user-request') {
      if (!row.observation.trim()) return false;
      if (!finding) return true;
      // A hand-authored request must be dedicated to this change. A shared
      // reference is useful context but cannot exempt other observations.
      if (row.id !== 'E-request') return finding.evidenceIds.length === 1 &&
        !spec.findings.some(other => other.id !== finding.id && other.evidenceIds.includes(row.id));
    } else if (row.origin !== 'authored-sample') return false;
    if (row.id !== 'E-request' || row.state !== 'page') return false;
    const request = row.observation.match(/^User request: ([\s\S]+)$/)?.[1];
    if (!request || request !== request.trim()) return false;
    const expected = requestFinding(request);
    const declared = finding ?? spec.findings.find(item => item.id === expected.id);
    return declared?.id === expected.id && declared.title === expected.title && declared.proposal === expected.proposal &&
      declared.evidenceIds.length === 1 && declared.evidenceIds[0] === row.id;
  });
}

export function buildQuickstartInputs({repo, url, task, name, request}) {
  if (!repo || !url || !task?.trim()) throw Error('quickstart needs --repo PATH, --url PREVIEW_URL and --task "what the user is trying to do".');
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw Error('--url must be an HTTP(S) preview URL without credentials.');
  const root = resolve(repo);
  const projectName = name?.trim() || basename(root);
  const evidence = [], findings = [];
  // A concrete change the user asked for is kept as a requested change, not
  // relabelled as a defect (see SKILL.md "Starting a run").
  if (request?.trim()) {
    evidence.push({id: 'E-request', state: 'page', observation: `User request: ${request.trim()}`, origin: 'user-request'});
    findings.push(requestFinding(request.trim()));
  }
  const spec = {
    version: '0.1',
    project: {
      name: projectName,
      goal: task.trim(),
      audience: 'People using this product',
      task: task.trim(),
      source: 'Created by happyhands quickstart from the user\'s own description of the task.'
    },
    evidence,
    findings,
    review: {status: 'not-started', before: '', after: '', judgment: 'pending', reason: ''}
  };
  const capturePlan = {
    schemaVersion: '0.1',
    adapter: 'web',
    configurations: QUICKSTART_CONFIGURATIONS,
    states: [{id: 'page', start: {url: parsed.href}, actions: []}]
  };
  const config = {version: '0.1', spec: 'experience.json', repo: root, url: parsed.href, mode: 'review', capturePlan: 'capture-plan.json'};
  return {spec, capturePlan, config};
}
