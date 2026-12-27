import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execute} from './lite-release-utils.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Load the actual installed package from an unrelated working directory. Keep
// this verifier usable in release CI without installing workspace dependencies.
export async function verifyInstalledFirstReport({installed, workspace, consumer, env, run = execute}) {
  const {chromium} = createRequire(join(installed, 'package.json'))('playwright-core');
  const cli = join(installed, 'bin/happyhands.mjs');
  const invoke = async (...args) => JSON.parse((await run(process.execPath, [cli, ...args], {cwd:consumer, env})).stdout);
  const repo = join(workspace, 'first-report-product');
  await mkdir(repo);
  const git = async (...args) => (await run('git', args, {cwd:repo, env})).stdout.trim();
  const source = '<!doctype html><html lang="en"><title>Setup</title><h1>Install the app</h1>' +
    '<pre style="overflow-x:auto">npm install ' + 'example-package '.repeat(18) + '</pre></html>';
  await writeFile(join(repo, 'index.html'), source);
  await git('init', '-q');
  await git('add', 'index.html');
  await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Local setup page');
  const revision = await git('rev-parse', 'HEAD');
  const channel = env.BROWSER_CHANNEL || 'chrome';
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html;charset=utf-8');
    response.end(source);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let review, elapsedMs;
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    const start = Date.now();
    review = await invoke('quick-review', '--repo', repo, '--url', url, '--task', 'Check installation command scrolling',
      '--browser', channel, '--out', join(workspace, 'first-report-runs'));
    elapsedMs = Date.now() - start;
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  assert.equal(review.capture.status, 'captured');
  assert.equal(review.readOnly, true);
  assert.equal(review.scope, 'horizontal-layout');
  assert.equal(review.verdict, 'not-issue');
  assert.deepEqual(review.states.map(row => row.configuration), ['desktop','phone']);
  const next = await invoke('next', '--run', review.run);
  assert.equal(next.stage, 'complete');
  assert.equal(next.completionKind, 'quick-review');
  assert.deepEqual(next.cli.steps, []);
  const costs = await invoke('review-costs', '--run', review.run);
  assert.equal(costs.totals.calls, 0);
  const ledger = JSON.parse(await readFile(join(review.run, 'run.json'), 'utf8'));
  for (const key of ['confirmation','repair','plan','execution','judgment']) assert.ok(!ledger[key], 'Unexpected ' + key);
  assert.equal(await git('rev-parse', 'HEAD'), revision);
  assert.equal(await git('status', '--porcelain', '--ignored', '--untracked-files=all'), '');
  assert.equal(await readFile(join(repo, 'index.html'), 'utf8'), source);
  const originals = [];
  for (const row of review.states) {
    assert.equal(row.verdict, 'not-issue');
    assert.equal(row.screenshot, 'before/page--' + row.configuration + '.png');
    const bytes = await readFile(join(review.run, row.screenshot));
    assert.equal(sha256(bytes), row.originals[row.screenshot]);
    const [width,height] = row.configuration === 'desktop' ? [1280,800] : [390,844];
    assert.equal(bytes.readUInt32BE(16), width);
    assert.equal(bytes.readUInt32BE(20), height);
    originals.push({configuration:row.configuration, width, height, sha256:sha256(bytes)});
  }

  // Open the report by itself, with the preview stopped and every network
  // request blocked. Compare the embedded bytes to each retained PNG.
  const offline = join(workspace, 'standalone-report.html');
  await copyFile(review.report, offline);
  const browser = await chromium.launch({channel, headless:true});
  try {
    const page = await browser.newPage({offline:true, viewport:{width:390,height:844}});
    const requests = [];
    page.on('request', request => {
      if (/^https?:/.test(request.url())) requests.push(request.url());
    });
    await page.goto(pathToFileURL(offline).href);
    const images = await page.locator('figure img').evaluateAll(nodes => nodes.map(node => ({
      width:node.naturalWidth, height:node.naturalHeight, src:node.getAttribute('src'), alt:node.alt
    })));
    assert.equal(images.length, originals.length);
    for (const [i, image] of images.entries()) {
      assert.equal(image.alt, 'before');
      assert.equal(image.width, originals[i].width);
      assert.equal(image.height, originals[i].height);
      assert.match(image.src, /^data:image\/png;base64,/);
      assert.equal(sha256(Buffer.from(image.src.split(',')[1],'base64')), originals[i].sha256);
    }
    assert.match(await page.locator('h2').first().textContent(), /not-issue/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(requests, []);
    return {status:'passed', scope:'Installed CLI, synthetic loopback preview and offline HTML only',
      channel, browserVersion:browser.version(), elapsedMs, originals, verdict:review.verdict,
      offlineReport:true, networkRequests:requests.length, unchangedCheckout:true, modelCalls:costs.totals.calls};
  } finally {
    await browser.close();
  }
}
