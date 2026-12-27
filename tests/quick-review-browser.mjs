import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, mkdir, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {chromium} from 'playwright-core';
import {pathToFileURL} from 'node:url';
import {captureBrowserPlan} from '../packages/harness-core/browser.js';
import {repairRoute,replayTargetedChange} from '../packages/harness-core/repair-routing.js';
import {verificationHash} from '../packages/harness-core/verification.js';
import {quickReview} from '../packages/harness-core/quick-review.js';

const exec = promisify(execFile);
test('a fresh CLI review distinguishes contained code from escaped controls without editing or launching a model', async t => {
  const root = await mkdtemp(join(tmpdir(),'hh-quick-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const repo = join(root, 'product');
  await mkdir(repo);
  const git = (...args) => exec('git', args, {cwd:repo});
  await git('init','-q');
  const content = '<!doctype html><html lang="en"><title>Setup</title><h1>Setup</h1><pre style="overflow-x:auto">' + 'npm install '.repeat(60) + '</pre>';
  await writeFile(join(repo,'index.html'),content);
  await writeFile(join(repo,'overflow.html'),content + '<button style="width:700px">Copy command</button>');
  await git('add','.');
  await git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Example');
  const server = createServer(async (request,response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/missing') { response.statusCode = 404; response.end('Missing'); return; }
    if (request.url === '/setup') { response.end('<!doctype html><html lang="en"><h1>Install</h1><a href="' + href + '">Download</a>'); return; }
    response.end(await readFile(join(repo, request.url === '/overflow' ? 'overflow.html' : 'index.html')));
  });
  await new Promise(done => server.listen(0,'127.0.0.1',done));
  t.after(() => server.close());
  const channel = process.env.HH_TEST_BROWSER || 'chrome';
  let href = '/old';
  const browser = await chromium.launch({channel,headless:true});
  t.after(() => browser.close());
  const cli = async (...args) => JSON.parse((await exec(process.execPath, [resolve('scripts/harness.mjs'), ...args])).stdout);
  for (const path of ['/','/overflow']) {
    const url = 'http://127.0.0.1:' + server.address().port + path;
    const result = await cli('quick-review','--repo',repo,'--url',url,'--out',join(root,'runs'),'--task','Check horizontal scrolling','--browser',channel);
    assert.equal(result.verdict,path === '/' ? 'not-issue' : 'defect',JSON.stringify(result.states));
    assert.equal(result.states.length,2);
    assert.match(result.states[0].reason,/inside pre/);
    assert.equal(result.readOnly,true);
    const next = await cli('next','--run',result.run);
    assert.equal(next.completionKind,'quick-review');
    assert.deepEqual(next.cli.steps,[]);
    const report = await browser.newPage({viewport:{width:390,height:844},offline:true});
    await report.goto(pathToFileURL(result.report).href);
    assert.equal(await report.locator('img').count(),2);
    assert.equal(await report.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.match(await report.locator('h2').first().textContent(),new RegExp(result.verdict));
    assert.equal(await report.locator('.missing').count(),0);
    assert.equal(await report.locator('.pair > figure:only-child').count(),2);
    await report.keyboard.press('Tab');
    await report.keyboard.press('Enter');
    await report.waitForURL(/#capture-0$/, {timeout:3000});
    await report.keyboard.press('Tab');
    await report.keyboard.press('Tab');
    await report.keyboard.press('Space');
    assert.ok(await report.getByRole('checkbox').first().isChecked());
    assert.equal(await report.locator('img').first().evaluate(img=>img.width),1280);
    assert.equal(await report.evaluate(()=>document.documentElement.scrollWidth),390);
    await report.keyboard.press('Space');
    await report.setViewportSize({width:1280,height:844});
    const [desktop,phone] = await report.locator('img').evaluateAll(images => images.map(img=>img.width));
    assert.ok(desktop>1000);
    assert.ok(phone<=390);
    await report.locator('.jump').first().click();
    await report.waitForURL(/#overview$/, {timeout:3000});
    await report.close();
    const manifest = JSON.parse(await readFile(join(result.run,'run.json'),'utf8'));
    assert.ok(!manifest.execution && !manifest.confirmation && !manifest.plan && !manifest.repair && !manifest.judgment && !manifest.diagnosis);
    assert.equal((await git('status','--porcelain')).stdout,'');
  }
  const origin = 'http://127.0.0.1:' + server.address().port;
  const plan = {schemaVersion:'0.1',adapter:'web',configurations:[{id:'phone',viewport:{width:390,height:844}}],
    states:['setup','missing'].map(id => ({id,start:{url:origin + '/' + id},actions:[]}))};
  const captures = {};
  const manifest = {id:'browser-review',captures};
  const capture = phase => captureBrowserPlan({plan,directory:root,phase,channel});
  const before = captures.before = await capture('before');
  assert.equal(before.states[1].reached,false);
  const file = before.states[0].screenshot;
  before.verificationOriginalHashes = {[file]:verificationHash(await readFile(join(root,file)))};
  const review = await quickReview({directory:root,manifest,spec:{project:{task:'Check the menu'}}});
  assert.equal(review.verdict,'needs-evidence');
  assert.equal(review.states[0].verdict,'not-issue');
  assert.match(review.states[1].reason,/404/);

  // Use a separate complete comparison to verify a real href replacement.
  const comparison = join(root,'comparison');
  plan.states = [plan.states[0]];
  const replay = phase => captureBrowserPlan({plan,directory:comparison,phase,channel});
  const matched = {confirmation:{verdict:'supported'},captures:{before:await replay('before')}};
  const decision = {components:[{consumers:['Setup']}],problemIds:['install'],repairImpact:'local',
    targetedChange:{kind:'link',from:href,to:'/new'}};
  const route = repairRoute(matched,{audit:{task:{goal:{kind:'repair'}}},decision});
  assert.equal(route.mode,'targeted');
  href = '/new';
  matched.captures.after = await replay('after');
  assert.equal(replayTargetedChange(matched,route).status,'pass');
});
