import assert from 'node:assert/strict';
import {test} from 'node:test';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';

test('local UI check compares like states, never auto-edits, and preserves gaps',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hh-ui-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const entry=fileURLToPath(new URL('../skills/happyhands/bin/happyhands.mjs',import.meta.url));
  const exec=promisify(execFile);
  const cli=async(...args)=>JSON.parse((await exec(process.execPath,[entry,'ui','--out',root,...args])).stdout);
  let wide=true, writes=0;
  const server=createServer((req,res)=>{
    if(req.method!=='GET') writes++;
    res.setHeader('content-type','text/html;charset=utf-8');
    res.end(`<!doctype html><button id="open" style="width:${wide?'600px':'95%'};height:44px" onclick="fetch('/write',{method:'POST'})">Review</button>
      <pre style="overflow:auto">${'a'.repeat(124)}</pre>`);
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port;
  const args=['--url',url,'--task','Check <script>','--target','#open'];
  await assert.rejects(cli('--url','https://example.invalid'),/local HTTP/);
  await assert.rejects(cli(...args,'--image','img'),/trigger/);
  const first=await cli(...args);
  assert.equal(first.result,'defect');
  assert.equal(first.issues.find(x=>x.status==='fail').viewport,'phone');
  wide=false;
  await assert.rejects(cli(...args.slice(0,-1),'pre','--before',first.directory),/same URL/);
  const after=await cli(...args,'--before',first.directory);
  assert.equal(after.modelCalls,0);
  assert.equal(after.result,'checks-passed');
  assert.equal(writes,0);
  const html=await readFile(after.report,'utf8');
  assert.match(html,/有问题 → 通过/);
  assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/<script>/);
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,viewport:{width:320,height:760}});
  await page.goto(pathToFileURL(after.report).href);
  assert.ok(await page.getByText('有问题 → 通过').isVisible());
  assert.equal(await page.locator('#desktop .observation:visible').count(),0);
  assert.deepEqual(await page.locator('#phone .observation:visible strong').allTextContents(),[
    '有问题 → 通过','待确认 → 通过',
  ]);
  assert.ok(await page.locator('img').first().evaluate(node=>node.getBoundingClientRect().top<innerHeight));
  await page.locator('#desktop details summary').first().click();
  assert.ok(await page.locator('#desktop .observation').first().isVisible());
  assert.deepEqual(await page.locator('img').evaluateAll(imgs=>imgs.map(i=>i.naturalWidth)),[1280,1280,390,390]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  await writeFile(join(first.directory,'phone-page.png'),'changed');
  await assert.rejects(cli(...args,'--before',first.directory),/Screenshot changed/);
  const missing=await cli('--url',url,'--target','#missing');
  assert.equal(missing.result,'needs-evidence');
});
