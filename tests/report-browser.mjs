import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {rm} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {reportFixture} from './helpers/report.mjs';

test('CLI report shows both captures and pending human judgment offline', async t => {
  const directory = await reportFixture(t);
  const cli = fileURLToPath(new URL('../scripts/harness.mjs', import.meta.url));
  const {stdout} = await promisify(execFile)(process.execPath, [cli, 'report', '--run', directory]);
  const report = JSON.parse(stdout);
  assert.equal(report.images, 2);
  // The exported file must remain usable without the original capture folders.
  for (const phase of ['before', 'after']) await rm(join(directory, phase), {recursive: true});
  const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'chrome'});
  t.after(() => browser.close());
  const page = await browser.newPage({offline: true});
  const requests = [];
  page.on('request', request => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await page.goto(pathToFileURL(report.path).href);
  assert.deepEqual(await page.locator('figure img').evaluateAll(images =>
    images.map(image => image.complete && image.naturalWidth > 0 && image.alt)
  ), ['before', 'after']);
  assert.match(await page.getByRole('row', {name: /Human judgment/}).innerText(), /pending/);
  assert.deepEqual(requests, []);
});
