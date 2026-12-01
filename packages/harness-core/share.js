// Shareable, redacted before/after export & baseline problem callout copy (#7).
//
// Builds on the pixel-preserving comparison contract:
// 1. Never modifies original screenshots inside `before/` or `after/`.
// 2. Produces an independent `baseline-annotated.png` copy with numbered callout
//    boxes (`1`, `2`, ...) mapped to diagnosed/confirmed findings in `annotations.json`.
// 3. Applies explicit deterministic solid-color redaction rectangles (`redactRects`)
//    to `before-redacted.png`, `after-redacted.png` and `comparison.png` — zero AI
//    retouching or synthetic redrawing.
// 4. Emits bilingual (ZH/EN) social share draft copy (`share-draft.md`) that
//    distinguishes observed repairs from unmeasured business metrics.

import { PNG } from 'pngjs';
import { mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { captureEntries, captureKey, capturedTaskContext } from './capture-state.js';
import { loadRun, withRunLock } from './store.js';
import { readVerificationFile, verificationHash as hash } from './verification.js';
import { pngDimensions } from './whole-page.js';

const LIMIT = 24 * 1024 * 1024;
const MAX_PIXELS = 6_000_000;
const GAP = 24;

// Minimal 3x5 bitmap glyphs for digits 0–9 so numbered callout badges render
// deterministically without external font dependencies.
const DIGIT_GLYPHS = {
  '0': [0b111, 0b101, 0b101, 0b101, 0b111],
  '1': [0b010, 0b110, 0b010, 0b010, 0b111],
  '2': [0b111, 0b001, 0b111, 0b100, 0b111],
  '3': [0b111, 0b001, 0b111, 0b001, 0b111],
  '4': [0b101, 0b101, 0b111, 0b001, 0b001],
  '5': [0b111, 0b100, 0b111, 0b001, 0b111],
  '6': [0b111, 0b100, 0b111, 0b101, 0b111],
  '7': [0b111, 0b001, 0b001, 0b010, 0b010],
  '8': [0b111, 0b101, 0b111, 0b101, 0b111],
  '9': [0b111, 0b101, 0b111, 0b001, 0b111]
};

function setPixel(png, x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) return;
  const idx = (png.width * y + x) << 2;
  png.data[idx] = r;
  png.data[idx + 1] = g;
  png.data[idx + 2] = b;
  png.data[idx + 3] = a;
}

function fillRect(png, x, y, width, height, [r, g, b, a = 255]) {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(png.width, Math.round(x + width));
  const y1 = Math.min(png.height, Math.round(y + height));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      setPixel(png, px, py, r, g, b, a);
    }
  }
}

function strokeRect(png, x, y, width, height, thickness, color) {
  fillRect(png, x, y, width, thickness, color);
  fillRect(png, x, y + height - thickness, width, thickness, color);
  fillRect(png, x, y, thickness, height, color);
  fillRect(png, x + width - thickness, y, thickness, height, color);
}

function drawNumberBadge(png, x, y, number) {
  const label = String(number);
  const scale = 2;
  const pad = 4;
  const glyphW = 3 * scale;
  const glyphH = 5 * scale;
  const totalW = label.length * (glyphW + scale) - scale + pad * 2;
  const totalH = glyphH + pad * 2;
  const bx = Math.max(0, Math.min(png.width - totalW, Math.round(x)));
  const by = Math.max(0, Math.min(png.height - totalH, Math.round(y)));
  fillRect(png, bx, by, totalW, totalH, [214, 54, 41, 255]);
  for (let i = 0; i < label.length; i++) {
    const rows = DIGIT_GLYPHS[label[i]] || DIGIT_GLYPHS['0'];
    const ox = bx + pad + i * (glyphW + scale);
    const oy = by + pad;
    for (let ry = 0; ry < 5; ry++) {
      for (let rx = 0; rx < 3; rx++) {
        if ((rows[ry] >> (2 - rx)) & 1) {
          fillRect(png, ox + rx * scale, oy + ry * scale, scale, scale, [255, 255, 255, 255]);
        }
      }
    }
  }
}

function clonePng(source) {
  const copy = new PNG({ width: source.width, height: source.height });
  source.data.copy(copy.data);
  return copy;
}

async function plannedDirectory(path) {
  const segments = [];
  for (let current = path; ; current = dirname(current)) {
    try { return join(await realpath(current), ...segments.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT' || dirname(current) === current) throw error;
      segments.push(basename(current));
    }
  }
}

async function loadVerifiedViewportPng(run, phase, state, configuration) {
  const capture = run.manifest.captures[phase];
  const matches = captureEntries(capture).filter(entry => entry.stateId === state && entry.configurationId === configuration);
  if (matches.length !== 1) throw new Error(`Expected one ${phase} capture for ${state}/${configuration}.`);
  const entry = matches[0];
  if (entry.reached === false || !entry.dom || !entry.screenshot || !entry.status || entry.status >= 400) {
    throw new Error(`${phase} state was not reached successfully.`);
  }
  const bytes = await readVerificationFile(run.directory, entry.screenshot, LIMIT);
  const sha256 = hash(bytes);
  if (capture.verificationOriginalHashes?.[entry.screenshot] && capture.verificationOriginalHashes[entry.screenshot] !== sha256) {
    throw new Error('Original screenshot changed since capture.');
  }
  const size = pngDimensions(bytes);
  if (size.width * size.height > MAX_PIXELS || size.width !== entry.width || size.height !== entry.height) {
    throw new Error('Original PNG must match recorded viewport dimensions within the 6MP limit.');
  }
  const decoded = PNG.sync.read(bytes, { checkCRC: true });
  return { entry, bytes, sha256, decoded };
}

function validateRect(rect, width, height, label) {
  if (!rect || typeof rect !== 'object') throw new Error(`Invalid ${label} entry.`);
  const { x, y, width: w, height: h } = rect;
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > width || y + h > height) {
    throw new Error(`${label} rectangle (${x},${y},${w},${h}) must fit inside the ${width}x${height} viewport.`);
  }
}

export async function exportShareBundle({
  directory,
  state,
  configuration,
  outputRoot,
  redactRects = [],
  callouts = []
}) {
  const key = captureKey(state, configuration);
  return withRunLock(directory, async () => {
    const run = await loadRun(directory);
    if (run.manifest.mode === 'bootstrap' || !run.manifest.captures.before || !run.manifest.captures.after) {
      throw new Error('Share export requires both original before and after captures.');
    }
    const before = await loadVerifiedViewportPng(run, 'before', state, configuration);
    const after = await loadVerifiedViewportPng(run, 'after', state, configuration);
    if (before.entry.width !== after.entry.width || before.entry.height !== after.entry.height) {
      throw new Error('Before and after viewport sizes differ.');
    }
    if (before.entry.start?.url && after.entry.start?.url && !isDeepStrictEqual(capturedTaskContext(before.entry), capturedTaskContext(after.entry))) {
      throw new Error('Before and after route, actions, theme, language or scroll context differ.');
    }
    const width = before.entry.width;
    const height = before.entry.height;

    const redactedBefore = clonePng(before.decoded);
    const redactedAfter = clonePng(after.decoded);
    for (const rect of redactRects) {
      validateRect(rect, width, height, 'Redaction');
      const side = rect.side || 'both';
      if (!['before', 'after', 'both'].includes(side)) throw new Error('Redaction side must be before, after or both.');
      if (side === 'before' || side === 'both') fillRect(redactedBefore, rect.x, rect.y, rect.width, rect.height, [24, 24, 27, 255]);
      if (side === 'after' || side === 'both') fillRect(redactedAfter, rect.x, rect.y, rect.width, rect.height, [24, 24, 27, 255]);
    }

    // Build numbered callout copy from explicit callouts or captured region bounds.
    const effectiveCallouts = callouts.length
      ? callouts
      : (before.entry.region?.bounds ? [{
          id: run.manifest.findingId || 'F1',
          title: run.spec.findings.find(f => f.id === run.manifest.findingId)?.title || run.spec.project.task,
          bounds: before.entry.region.bounds,
          status: run.manifest.judgment?.decision === 'accept' ? 'accepted' : 'pending-review'
        }] : []);

    const annotatedBaseline = clonePng(redactedBefore);
    const annotationRecords = effectiveCallouts.map((item, idx) => {
      validateRect(item.bounds, width, height, 'Callout');
      const index = idx + 1;
      strokeRect(annotatedBaseline, item.bounds.x, item.bounds.y, item.bounds.width, item.bounds.height, 2, [214, 54, 41, 255]);
      const badgeY = item.bounds.y >= 22 ? item.bounds.y - 20 : Math.min(height - 18, item.bounds.y + item.bounds.height + 2);
      drawNumberBadge(annotatedBaseline, item.bounds.x, badgeY, index);
      return {
        number: index,
        id: item.id || `CALLOUT-${index}`,
        title: String(item.title || '').slice(0, 240),
        basis: item.basis ? String(item.basis).slice(0, 500) : null,
        proposedChange: item.proposedChange ? String(item.proposedChange).slice(0, 500) : null,
        status: item.status || 'pending-verification',
        bounds: item.bounds,
        sourceOriginal: before.entry.screenshot,
        sourceSha256: before.sha256
      };
    });

    const comparisonPng = new PNG({ width: width * 2 + GAP, height });
    comparisonPng.data.fill(255);
    PNG.bitblt(redactedBefore, comparisonPng, 0, 0, width, height, 0, 0);
    PNG.bitblt(redactedAfter, comparisonPng, 0, 0, width, height, width + GAP, 0);

    const comparisonBytes = PNG.sync.write(comparisonPng, { colorType: 6, bitDepth: 8 });
    const annotatedBytes = PNG.sync.write(annotatedBaseline, { colorType: 6, bitDepth: 8 });
    const beforeOutBytes = PNG.sync.write(redactedBefore, { colorType: 6, bitDepth: 8 });
    const afterOutBytes = PNG.sync.write(redactedAfter, { colorType: 6, bitDepth: 8 });

    // Re-verify originals untouched on disk.
    for (const item of [before, after]) {
      if (hash(await readVerificationFile(run.directory, item.entry.screenshot, LIMIT)) !== item.sha256) {
        throw new Error('Original screenshot changed while building share bundle.');
      }
    }

    const finding = run.spec.findings.find(f => f.id === run.manifest.findingId) || run.spec.findings[0] || null;
    const changedCount = run.manifest.execution?.changedFiles?.length ?? 0;
    const qaVerdict = run.manifest.visualReviews?.find(r => r.skillId === 'visual-qa-evaluator')?.verdict || 'not-run';
    const humanDecision = run.manifest.judgment?.decision || 'pending';

    const shareDraft = `# Share Draft (Review Before Posting)

## 中文草稿 (X / 社交分享)
围绕「${run.spec.project.task}」完成一轮隔离 UI 与体验修复：
- 问题：${finding?.title || '基线界面任务阻塞/层级问题'}
- 修复：在隔离 Git worktree 修改 ${changedCount} 个源文件，同状态 1:1 视口复拍对比（左：修改前，右：修改后）
- 验证：独立视觉复核 ${qaVerdict}，人工决定 ${humanDecision}

注：对比图由原始浏览器截图等比拼接${redactRects.length ? `（已执行 ${redactRects.length} 处显式脱敏遮罩）` : ''}，未经 AI 重绘；仅代表当前已验证状态，不作转化率或全站承诺。

## English Draft (X / Social)
Scoped UI & product-experience repair for "${run.spec.project.task}":
- Issue: ${finding?.title || 'Baseline task flow / hierarchy defect'}
- Change: ${changedCount} file(s) updated in an isolated Git worktree, verified with matched 1:1 viewport captures (left: before, right: after)
- Status: Independent Visual QA = ${qaVerdict}, Human decision = ${humanDecision}

Note: Deterministic 1:1 browser capture comparison${redactRects.length ? ` with ${redactRects.length} explicit redaction mask(s)` : ''}; no AI redrawing or unmeasured conversion claims.
`;

    const manifest = {
      version: 1,
      kind: 'redacted-share-and-callout-bundle',
      runId: run.manifest.id,
      stateId: state,
      configurationId: configuration,
      viewport: { width, height },
      redactionsApplied: redactRects.length,
      calloutsApplied: annotationRecords.length,
      qaVerdict,
      humanDecision,
      originalsRetainedUntouched: {
        before: { path: before.entry.screenshot, sha256: before.sha256 },
        after: { path: after.entry.screenshot, sha256: after.sha256 }
      },
      outputs: {
        comparison: { file: 'comparison.png', sha256: hash(comparisonBytes) },
        baselineAnnotated: { file: 'baseline-annotated.png', sha256: hash(annotatedBytes) },
        beforeRedacted: { file: 'before-redacted.png', sha256: hash(beforeOutBytes) },
        afterRedacted: { file: 'after-redacted.png', sha256: hash(afterOutBytes) }
      },
      limitations: [
        'Originals inside the Run remain untouched; only declared redactRects were masked.',
        'Inspect all images for remaining private data before publishing externally.',
        'Publication remains a manual human decision; no post or push was executed.'
      ]
    };

    const digest = hash(manifest);
    const root = resolve(outputRoot || join(run.directory, 'shares'));
    const realRoot = await plannedDirectory(root);
    const realRun = await realpath(run.directory);
    for (const protectedName of ['before', 'after', 'worktree']) {
      const p = join(realRun, protectedName);
      const rel = relative(p, realRoot);
      if (rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))) {
        throw new Error('Share output cannot be written inside before/, after/ or worktree/.');
      }
    }
    const target = join(root, key, digest);
    const temp = join(root, key, `.tmp-${randomUUID()}`);
    await mkdir(temp, { recursive: true });
    try {
      await writeFile(join(temp, 'comparison.png'), comparisonBytes, { flag: 'wx' });
      await writeFile(join(temp, 'baseline-annotated.png'), annotatedBytes, { flag: 'wx' });
      await writeFile(join(temp, 'before-redacted.png'), beforeOutBytes, { flag: 'wx' });
      await writeFile(join(temp, 'after-redacted.png'), afterOutBytes, { flag: 'wx' });
      await writeFile(join(temp, 'annotations.json'), JSON.stringify(annotationRecords, null, 2) + '\n', { flag: 'wx' });
      await writeFile(join(temp, 'share-draft.md'), shareDraft, { flag: 'wx' });
      await writeFile(join(temp, 'share-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
      await rename(temp, target);
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
    }
    return {
      directory: target,
      comparison: join(target, 'comparison.png'),
      baselineAnnotated: join(target, 'baseline-annotated.png'),
      draft: join(target, 'share-draft.md'),
      manifest: join(target, 'share-manifest.json'),
      digest
    };
  });
}
