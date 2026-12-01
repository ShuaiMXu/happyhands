import {validateEvidencePolicy,evidenceLevel} from './evidence-policy.js';
import {validateVerificationChecks} from './verification.js';
import {collectDesignSources} from './design-sources.js';
import {designGuidanceProfile} from '../skill-core/design-guidance.js';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { connect } from 'node:net';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { assertCapturePlan } from './capture-state.js';

const execFileAsync = promisify(execFile);

// The preview lifecycle lives next to its validation on purpose. start.command
// is a bare name and start.args reject Windows shell metacharacters precisely
// because spawning a preview needs shell:true on Windows to reach .cmd shims
// like npm. Changing either side without the other would quietly undo the other's
// guarantee; tests pin them together below.
export function spawnPreview(start) {
  const child = spawn(start.command, start.args, {
    cwd: start.cwd,
    env: { ...process.env, ...start.env },
    windowsHide: true,
    stdio: 'ignore',
    shell: process.platform === 'win32',
    detached: process.platform !== 'win32'
  });
  child.unref();
  child.on('error', () => {});
  return child;
}

export function stopPreview(child) {
  if (!child || child.killed || !child.pid) return;
  if (process.platform === 'win32') {
    execFile('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], () => {});
  } else {
    // The child was spawned detached, so it leads its own process group and the
    // negative pid terminates the whole tree — `npm run dev` wraps a dev server
    // that would otherwise survive the death of its wrapper.
    try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* already gone */ } }
  }
}

function resolveFrom(base, value) {
  return isAbsolute(value) ? resolve(value) : resolve(base, value);
}

export async function loadProjectConfig(path) {
  const configPath = resolve(path);
  const base = dirname(configPath);
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  if (config.version !== '0.1') throw new Error('Project config version must be 0.1.');
  for (const key of ['spec', 'repo']) if (!config[key]?.trim()) throw new Error(`Project config requires ${key}.`);
  if (config.projectId !== undefined) {
    if (typeof config.projectId !== 'string' || !/^[a-z0-9][a-z0-9._-]{2,63}$/.test(config.projectId)) {
      throw new Error('projectId must be 3–64 lowercase letters, digits, dots, underscores or hyphens.');
    }
    if (config.projectIdConfirmed !== true) {
      throw new Error('Explicitly set projectIdConfirmed: true to bind portable project memory across checkouts and prevent fork collisions.');
    }
  }
  // CLI onboarding must calculate the same source snapshot as workbench configuration.
  if(config.designSourcePaths!==undefined)config.designSources=await collectDesignSources(resolveFrom(base,config.repo),config.designSourcePaths);
  validateVerificationChecks(config.verificationChecks);
  validateEvidencePolicy(config.evidencePolicy);
  const level = evidenceLevel(config.evidencePolicy);
  if (level !== 'visual' && (config.mode !== 'review' || config.verificationChecks?.length)) {
    throw Error('Use an explicit review config and the start command for technical evidence. Specialist visual checks use the default policy.');
  }
  if (level === 'source' && config.start) throw Error('A source check runs without a preview command.');
  if (level === 'runtime' && (!config.start || config.capturePlan === undefined)) {
    throw Error('Technical runtime verification requires a managed start command and Capture Plan.');
  }

  const mode = config.mode || 'auto';
  if (!['auto', 'review', 'bootstrap'].includes(mode)) throw new Error('Project mode must be auto, review or bootstrap.');
  let capturePlanPath = null;
  let capturePlanDocument = null, capturePlanDigest = null;
  if (config.capturePlan !== undefined) {
    if (typeof config.capturePlan !== 'string' || !config.capturePlan.trim()) throw new Error('capturePlan must be a non-empty file path.');
    capturePlanPath = resolveFrom(base, config.capturePlan);
    const bytes = await readFile(capturePlanPath);
    capturePlanDigest = createHash('sha256').update(bytes).digest('hex');
    capturePlanDocument = assertCapturePlan(JSON.parse(bytes));
    const ids = new Set(capturePlanDocument.states.map(state=>state.id));
    for(const check of config.verificationChecks || []) {
      const missing = check.stateIds.filter(id=>!ids.has(id));
      if(missing.length)throw new Error(`Verification check ${check.id} names states missing from capture plan: ${missing.join(', ')}. Align the verification scope before starting review.`);
    }
  }
  // A surface that has not been built yet has nothing to serve, so url is optional.
  const parsed = config.url?.trim() ? new URL(config.url) : null;
  if (parsed && !['http:', 'https:'].includes(parsed.protocol)) throw new Error('Project URL must use http or https.');
  const planUrl = capturePlanDocument ? new URL(capturePlanDocument.states[0].start.url) : null;
  const effectiveUrl = parsed || planUrl;
  if (!effectiveUrl && mode === 'review' && level !== 'source') throw new Error('Review mode requires url or capturePlan; without a preview there is no baseline to capture.');
  if (!effectiveUrl && config.start) throw new Error('start requires url or capturePlan; the Harness needs an address to wait for.');
  if (config.routes !== undefined) {
    if (!Array.isArray(config.routes) || config.routes.length === 0) throw new Error('routes must be a non-empty array when it is set.');
    if (config.routes.some(value => typeof value !== 'string' || !value.trim())) throw new Error('Every route must be a non-empty string.');
    if (!effectiveUrl) throw new Error('routes requires url or capturePlan; routes are resolved against it.');
  }
  const routes = config.routes || [];
  if (capturePlanDocument && effectiveUrl) {
    const routeKey = value => {
      const url = new URL(value, effectiveUrl);
      return `${url.origin}${url.pathname.replace(/\/+$/, '') || '/'}${url.search}`;
    };
    const planUrls = capturePlanDocument.states.flatMap(state => [state.start.url, ...state.actions.filter(action => action.type === 'navigate').map(action => action.url)]);
    const foreign = planUrls.find(value => new URL(value).origin !== effectiveUrl.origin);
    if (foreign) throw new Error(`Capture plan URL ${foreign} must use the configured preview origin ${effectiveUrl.origin}.`);
    const plannedRoutes = new Set(planUrls.map(routeKey));
    const missingRoutes = routes.map(route => new URL(route, effectiveUrl).href).filter(route => !plannedRoutes.has(routeKey(route)));
    if (missingRoutes.length) throw new Error(`Capture plan is missing configured routes: ${missingRoutes.join(', ')}.`);
  }
  if (config.start) {
    if (!config.start.command?.trim()) throw new Error('start.command is required when start is configured.');
    if (!/^[a-zA-Z0-9_.-]+$/.test(config.start.command)) throw new Error('start.command must be a bare executable name.');
    if (config.start.args && !Array.isArray(config.start.args)) throw new Error('start.args must be an array.');
    if (config.start.args?.some(value => typeof value !== 'string')) throw new Error('Every start argument must be a string.');
    if (config.start.env && (typeof config.start.env !== 'object' || Array.isArray(config.start.env))) throw new Error('start.env must be an object.');
    if (config.start.env && Object.entries(config.start.env).some(([key, value]) => !/^[A-Z_][A-Z0-9_]*$/i.test(key) || typeof value !== 'string')) {
      throw new Error('start.env keys must be environment variable names and values must be strings.');
    }
    if (process.platform === 'win32' && config.start.args?.some(value => /[&|<>^%\r\n]/.test(value))) {
      throw new Error('Start arguments cannot contain Windows shell control characters.');
    }
  }
  return {
    ...config,
    configPath,
    spec: resolveFrom(base, config.spec),
    repo: resolveFrom(base, config.repo),
    url: effectiveUrl ? effectiveUrl.href : null,
    capturePlanPath,
    capturePlanDocument,
    capturePlanDigest,
    mode,
    routes,
    browser: config.browser || 'chrome',
    ...(config.designGuidance !== undefined ? {designGuidance:designGuidanceProfile(config.designGuidance)} : {}),
    start: config.start ? {
      command: config.start.command,
      args: config.start.args || [],
      cwd: resolveFrom(base, config.start.cwd || config.repo),
      env: config.start.env || {}
    } : null
  };
}

export async function inspectRepository(repo) {
  const options = { cwd: repo, windowsHide: true, encoding: 'utf8' };
  const [{ stdout: root }, { stdout: commit }, { stdout: status }] = await Promise.all([
    execFileAsync('git', ['-c', 'safe.directory=*', 'rev-parse', '--show-toplevel'], options),
    execFileAsync('git', ['-c', 'safe.directory=*', 'rev-parse', 'HEAD'], options),
    execFileAsync('git', ['-c', 'safe.directory=*', 'status', '--porcelain'], options)
  ]);
  return { root: root.trim(), commit: commit.trim(), dirty: Boolean(status.trim()) };
}

async function managedPreviewPortOccupied(url, request, signal) {
  const deadline = AbortSignal.timeout(1000);
  const probeSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  if (request === fetch) {
    // Detect a listening socket even if it never sends an HTTP response.
    const host = url.hostname === '[::1]' ? '::1' : url.hostname;
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    return new Promise((resolvePort, reject) => {
      const socket = connect({ host, port, signal: probeSignal });
      socket.once('connect', () => { socket.destroy(); resolvePort(true); });
      socket.once('error', error => {
        if (signal?.aborted) reject(signal.reason);
        else if (error.code === 'ECONNREFUSED') resolvePort(false);
        else reject(new Error('Could not confirm the local preview port is free.', { cause: error }));
      });
    });
  }
  let response;
  try {
    response = await request(url.href, { redirect: 'manual', signal: probeSignal });
  } catch {
    signal?.throwIfAborted();
    return false;
  }
  await response?.body?.cancel().catch(() => {});
  signal?.throwIfAborted();
  return true;
}

export async function assertManagedPreview(config, { request = fetch, signal } = {}) {
  signal?.throwIfAborted();
  const url = new URL(config.url);
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('A managed preview must use a local preview URL.');
  const [repo, cwd] = await Promise.all([realpath(config.repo), realpath(config.start.cwd)]);
  const sub = relative(repo, cwd);
  if (sub === '..' || sub.startsWith(`..${sep}`) || isAbsolute(sub)) throw new Error('Preview directory must be inside the reviewed repository.');
  if (await managedPreviewPortOccupied(url, request, signal)) throw new Error('Preview port is already in use. Stop that preview before starting a new review.');
  return sub;
}

export async function waitForPreview(url, { timeoutMs = 30000, intervalMs = 250, signal } = {}) {
  const deadline = performance.now() + timeoutMs;
  let lastError = 'no response';
  for (let remaining = Math.ceil(deadline - performance.now()); remaining > 0; remaining = Math.ceil(deadline - performance.now())) {
    signal?.throwIfAborted();
    try {
      const requestDeadline = AbortSignal.timeout(Math.min(5000, remaining));
      const response = await fetch(url, { redirect: 'follow', signal: signal ? AbortSignal.any([signal, requestDeadline]) : requestDeadline });
      await response.body?.cancel().catch(() => {});
      signal?.throwIfAborted();
      if (response.status < 400) return { status: response.status, finalUrl: response.url };
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      signal?.throwIfAborted();
      lastError = error.message;
    }
    const pause = Math.min(intervalMs, Math.floor(deadline - performance.now()));
    if (pause > 0) await delay(pause, undefined, { signal }).catch(error => { signal?.throwIfAborted(); throw error; });
  }
  signal?.throwIfAborted();
  throw new Error(`Preview did not become ready within ${timeoutMs}ms (${lastError}).`);
}

export function publicProjectConfig(config) {
  return {
    version: config.version,
    configPath: config.configPath,
    repo: config.repo,
    ...(config.projectId ? { projectId: config.projectId, projectIdConfirmed: true } : {}),
    url: config.url,
    mode: config.mode,
    ...(config.designSources?.length?{designSources:config.designSources,designSourcePaths:config.designSourcePaths}:{}),
    ...(config.siteHandoff?{siteHandoff:config.siteHandoff}:{}),
    routes: config.routes,
    browser: config.browser,
    ...(config.verificationChecks?.length ? {verificationChecks:config.verificationChecks} : {}),
    ...(config.designGuidance ? {designGuidance:config.designGuidance} : {}),
    capturePlan: config.capturePlanPath,
    capturePlanDigest: config.capturePlanDigest,
    ...(config.reviewPlanApproval ? {reviewPlanApproval:config.reviewPlanApproval} : {}),
    // Environment names only. A preview command is often handed tokens, and this
    // object is written into run.json — the file the docs tell people to read and
    // the natural thing to attach to a bug report. The export layer redacts too;
    // this keeps the value out of the run directory in the first place.
    start: config.start ? { command: config.start.command, args: config.start.args, cwd: config.start.cwd, envKeys: Object.keys(config.start.env || {}) } : null
  };
}
