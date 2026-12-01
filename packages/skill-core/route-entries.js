// Deterministic filesystem route-to-sourceEntries derivation (#56 Phase 2).
//
// Maps a Capture Plan state's static URL pathname to repository-relative entry
// modules for Astro, Next.js (App & Pages Router, including route groups and
// ancestor layouts), and Vite HTML module scripts.
//
// Conservative by design: dynamic route parameters (`[id]`, `[...slug]`),
// multi-hop navigate actions, or repository-wide middleware return `null` so
// incremental capture safely falls back to a full baseline rather than guessing.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sourceFiles } from './scan.js';

const ENTRY_EXTS = ['astro', 'tsx', 'jsx', 'ts', 'js', 'mjs', 'vue', 'svelte'];
const SUPPORTED_ENTRY_RE = /\.(?:[cm]?[jt]sx?|astro|vue|svelte)$/;

function normalizePathname(url) {
  const parsed = new URL(url);
  const cleaned = parsed.pathname.replace(/\/+$/, '');
  return cleaned === '' ? '/' : cleaned;
}

function stripRouteGroups(segments) {
  return segments.filter(seg => !(seg.startsWith('(') && seg.endsWith(')')));
}

function hasDynamicSegment(path) {
  return /\[[^\]]+\]/.test(path);
}

/**
 * Derive static repository-relative `sourceEntries` for a single URL pathname
 * given a list of repository file paths (and optional HTML file map for Vite).
 */
export function deriveSourceEntriesForRoute(pathname, repoPaths, htmlContents = new Map()) {
  const fileSet = new Set(repoPaths.map(p => p.replaceAll('\\', '/')));
  // Global Next.js/Astro middleware affects every route; do not claim narrow entry isolation.
  for (const mw of ['middleware.ts', 'middleware.js', 'src/middleware.ts', 'src/middleware.js']) {
    if (fileSet.has(mw)) return null;
  }

  const routeSegments = pathname === '/' ? [] : pathname.slice(1).split('/').filter(Boolean);
  if (routeSegments.some(hasDynamicSegment)) return null;

  // 1. Next.js App Router (`src/app` or `app`), supporting `(group)` folders and ancestor layouts.
  for (const appRoot of ['src/app', 'app']) {
    const appFiles = [...fileSet].filter(f => f.startsWith(`${appRoot}/`) && !hasDynamicSegment(f));
    if (!appFiles.length) continue;
    const matchedPages = [];
    const matchedLayouts = new Set();
    for (const file of appFiles) {
      const rel = file.slice(appRoot.length + 1);
      const parts = rel.split('/');
      const filename = parts.pop();
      const baseMatch = /^(page|layout|template)\.(tsx|jsx|ts|js|mjs)$/.exec(filename);
      if (!baseMatch) continue;
      const effectiveSegments = stripRouteGroups(parts);
      const kind = baseMatch[1];
      if (kind === 'page') {
        if (effectiveSegments.length === routeSegments.length && effectiveSegments.every((seg, i) => seg === routeSegments[i])) {
          matchedPages.push(file);
        }
      } else if (
        effectiveSegments.length <= routeSegments.length &&
        effectiveSegments.every((seg, i) => seg === routeSegments[i])
      ) {
        matchedLayouts.add(file);
      }
    }
    if (matchedPages.length === 1) {
      return [...new Set([...matchedLayouts, matchedPages[0]])].sort();
    }
    if (matchedPages.length > 1) return null;
  }

  // 2. Astro & Next.js Pages Router (`src/pages` or `pages`).
  for (const pagesRoot of ['src/pages', 'pages']) {
    const candidates = [];
    const relRoute = routeSegments.join('/');
    for (const ext of ENTRY_EXTS) {
      if (routeSegments.length === 0) {
        const idx = `${pagesRoot}/index.${ext}`;
        if (fileSet.has(idx)) candidates.push(idx);
      } else {
        const direct = `${pagesRoot}/${relRoute}.${ext}`;
        const nested = `${pagesRoot}/${relRoute}/index.${ext}`;
        if (fileSet.has(direct)) candidates.push(direct);
        if (fileSet.has(nested)) candidates.push(nested);
      }
    }
    if (candidates.length === 1) {
      const globals = [];
      for (const special of ['_app', '_document']) {
        for (const ext of ['tsx', 'jsx', 'ts', 'js']) {
          const g = `${pagesRoot}/${special}.${ext}`;
          if (fileSet.has(g)) globals.push(g);
        }
      }
      return [...new Set([...globals, candidates[0]])].filter(f => SUPPORTED_ENTRY_RE.test(f)).sort();
    }
    if (candidates.length > 1) return null;
  }

  // 3. Vite HTML entry (`<route>/index.html`, `<route>.html`, or root `index.html` for `/`).
  const htmlCandidates = routeSegments.length === 0
    ? ['index.html']
    : [`${routeSegments.join('/')}/index.html`, `${routeSegments.join('/')}.html`];
  for (const htmlPath of htmlCandidates) {
    if (!fileSet.has(htmlPath)) continue;
    const html = htmlContents.get(htmlPath);
    if (!html) continue;
    const scripts = [];
    for (const match of html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
      const rawSrc = match[1].split('?')[0].replace(/^\.\//, '').replace(/^\/+/, '');
      if (fileSet.has(rawSrc) && SUPPORTED_ENTRY_RE.test(rawSrc)) scripts.push(rawSrc);
    }
    if (scripts.length > 0) return [...new Set(scripts)].sort();
  }

  return null;
}

/**
 * Populate missing `state.sourceEntries` on a Capture Plan from a local repository
 * when every state's entry can be resolved unambiguously. Leaves explicit
 * `sourceEntries` untouched.
 */
export async function populateCapturePlanSourceEntries(plan, repo) {
  if (!plan?.states?.length || !repo) return { plan, derivedStateIds: [] };
  const snapshot = await sourceFiles(repo, { includeDesignDocs: false });
  if (snapshot.truncated) return { plan, derivedStateIds: [] };
  const repoPaths = snapshot.files.map(f => f.path.replaceAll('\\', '/'));
  const htmlContents = new Map();
  for (const file of snapshot.files) {
    const normalized = file.path.replaceAll('\\', '/');
    if (normalized.endsWith('.html')) {
      const text = typeof file.content === 'string'
        ? file.content
        : Buffer.isBuffer(file.content)
          ? file.content.toString('utf8')
          : await readFile(join(repo, normalized), 'utf8').catch(() => '');
      htmlContents.set(normalized, text);
    }
  }

  const next = structuredClone(plan);
  const derivedStateIds = [];
  for (const state of next.states) {
    if (state.sourceEntries?.length) continue;
    if ((state.actions || []).some(action => action.type === 'navigate')) continue;
    const pathname = normalizePathname(state.start.url);
    const derived = deriveSourceEntriesForRoute(pathname, repoPaths, htmlContents);
    if (derived?.length) {
      state.sourceEntries = derived;
      derivedStateIds.push(state.id);
    }
  }
  return { plan: next, derivedStateIds };
}
