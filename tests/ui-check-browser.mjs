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
import {measureHorizontalLayout,pageWidthCheck} from '../packages/harness-core/ui-width.js';
import {horizontalReview} from '../packages/harness-core/quick-review.js';

test('compact and full reviews separate local scroll, actual overflow and missing evidence',async t=>{
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},offline:true});
  const command='<pre style="overflow:auto"><code style="display:block;width:800px">npm install '+'a'.repeat(100)+'</code></pre>';
  for(const [extra,status] of [
    ['','pass'],
    ['<div aria-hidden="true" style="width:620px;height:1px"></div>','needs-evidence'],
    ['<p style="width:620px">Short</p>','needs-evidence'],
    ['<div style="opacity:0"><button style="width:620px">Copy</button></div>','needs-evidence'],
    ['<span>'+'a'.repeat(130)+'</span>','fail'],
    ['<button style="width:620px">Copy</button>','fail'],
  ]) {
    await page.setContent('<!doctype html><h1>Install</h1>'+command+extra);
    const layout=await page.evaluate(measureHorizontalLayout);
    const result=pageWidthCheck(layout);
    assert.equal(result.status,status,JSON.stringify(layout));
    assert.equal(layout.local[0].tag,'pre');
    if (status==='pass') assert.match(result.detail,/pre.*800/);
    const full=horizontalReview({width:390,documentSize:{width:layout.content},
      dom:{horizontalLayout:layout,horizontalOverflow:layout.content>391}});
    assert.equal(full.verdict,({pass:'not-issue',fail:'defect'})[status]||status);
  }
  await page.locator('button').scrollIntoViewIfNeeded();
  assert.equal(pageWidthCheck(await page.evaluate(measureHorizontalLayout)).status,'fail');
});

test('a zero-width grid title needs review even when the page fits; ignore hidden and decorative text',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hh-grid-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const entry=fileURLToPath(new URL('../skills/happyhands/bin/happyhands.mjs',import.meta.url));
  let fixed=false;
  const server=createServer((req,res)=>{
    res.setHeader('content-type','text/html;charset=utf-8');
    res.end(`<!doctype html><style>
      section{display:grid;grid-template-columns:160px minmax(0,1fr);overflow-wrap:anywhere}
      @media(max-width:500px){section{grid-template-columns:minmax(0,1fr) auto}p{grid-column:${fixed?'1/-1':'2'};grid-row:${fixed?'2':'1'}}}
      aside h3{width:0}
      </style><main><section><h3>页面宽度</h3><p>${'请核对可见文字和相邻按钮的间距。'.repeat(6)}</p></section>
      <aside><h3 aria-hidden="true">Decoration</h3><h3 style="opacity:0">Hidden</h3>
      <h3 style="overflow:hidden">Clipped</h3><h3></h3></aside></main>`);
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(()=>server.close());
  const args=[entry,'ui','--out',root,'--url','http://127.0.0.1:'+server.address().port,'--target','main'];
  const cli=async(...extra)=>JSON.parse((await promisify(execFile)(process.execPath,[...args,...extra])).stdout);
  const first=await cli();
  assert.equal(first.result,'needs-evidence');
  assert.deepEqual(first.issues.map(x=>[x.viewport,x.id]),[['phone','collapsed-text']]);
  assert.match(first.issues[0].detail,/h3 的布局宽度为 0 px/);
  fixed=true;
  const next=await cli('--before',first.directory);
  assert.equal(next.modelCalls,0);
  assert.equal(next.result,'checks-passed');
  assert.match(await readFile(next.report,'utf8'),/待确认 → 通过/);
});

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
  const widthRow=page.locator('#phone .observation').first();
  assert.ok(await widthRow.locator('h3').isVisible());
  assert.ok(await widthRow.evaluate(row=>row.querySelector('p').getBoundingClientRect().top >=
    row.querySelector('strong').getBoundingClientRect().bottom));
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
  assert.match(missing.issues[0].detail,/#missing/);
  assert.equal(writes,0);
});
