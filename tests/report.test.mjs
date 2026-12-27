import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {reportFixture as fixture} from './helpers/report.mjs';
import {join} from 'node:path';
import {buildRunReport, escapeHtml} from '../packages/harness-core/report.js';

test('escapeHtml neutralises markup from run content', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
});

test('the report is one self-contained file with gates, findings and inline screenshots', async t => {
  const directory = await fixture(t);
  const result = await buildRunReport({directory});
  assert.equal(result.path, join(directory, 'report.html'));
  assert.equal(result.findings, 1);
  assert.equal(result.images, 2);
  const html = await readFile(result.path, 'utf8');
  assert.match(html, /data:image\/png;base64/);
  assert.match(html, /check-contrast-1/);
  assert.match(html, /Human judgment/);
  assert.match(html, /pending/, 'an unjudged run must say so rather than imply acceptance');
  assert.match(html, /index\.html/, 'the changed file is part of the ledger');
  assert.doesNotMatch(html, /<script>alert/, 'finding text must be escaped');
  assert.match(html, /&lt;script&gt;alert/, 'the escaped text is still readable');
  assert.doesNotMatch(html, /src="http/, 'no remote asset may be required to read the report');
});

test('a report can be written outside the run directory', async t => {
  const directory = await fixture(t);
  const target = join(directory, 'public', 'run.html');
  await mkdir(join(directory, 'public'));
  const result = await buildRunReport({directory, outputPath: target});
  assert.equal(result.path, target);
  assert.match(await readFile(target, 'utf8'), /report-test/);
});

test('a first render shows the after capture without asking for a baseline', async t => {
  const directory = await fixture(t);
  const path = join(directory, 'run.json');
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  delete manifest.captures.before;
  await writeFile(path, JSON.stringify(manifest));
  const result = await buildRunReport({directory});
  const html = await readFile(result.path, 'utf8');
  assert.equal(result.images, 1);
  assert.match(html, /First render/);
  assert.match(html, /alt="after"/);
  assert.doesNotMatch(html, /<div class="missing"|alt="before"/);
});

test('an unmatched state on either side remains visible and is never paired across states', async t => {
  const directory = await fixture(t);
  const path = join(directory, 'run.json');
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  manifest.captures.after.states[0].stateId = 'saved';
  await writeFile(path, JSON.stringify(manifest));
  const result = await buildRunReport({directory});
  const html = await readFile(result.path, 'utf8');
  assert.equal(result.images, 2);
  assert.equal(html.match(/No screenshot recorded for this state/g)?.length, 2);
  assert.match(html, /id="capture-0"[\s\S]*?alt="before"[\s\S]*?id="capture-1"[\s\S]*?alt="after"/);
});
