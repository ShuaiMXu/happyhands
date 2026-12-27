import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {inspectDialog} from '../packages/harness-core/ui-dialog.js';
import {uiReport} from '../packages/harness-core/ui-report.js';

const photo = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300"/></svg>';
const html = `
  <style>dialog{width:100vw;max-width:none;padding:0;border:0}dialog img{display:block;width:100%;height:420px;object-fit:contain}</style>
  <button id="open" onclick="dlg.showModal()"><img width="60" src='${photo}'></button>
  <dialog id="dlg" aria-labelledby="title">
    <button id="close" aria-label="Close photograph 关闭照片" autofocus onclick="dlg.close()">Close</button>
    <button id="edit" onclick="window.wrong=true">Edit</button>
    <h2 id="title">照片</h2>
    <img src='${photo}'>
  </dialog>
  <script>
    dlg.onkeydown = e => {
      if(e.key!=='Tab') return;
      e.preventDefault();
      (document.activeElement===edit?document.getElementById('close'):edit).focus();
    };
  </script>`;

// Use the existing open/close runs for both style samples. Two headings
// distinguish the marked title from a first-heading fallback.
const reader = html
  .replace('<dialog id="dlg"', `<div data-slot="dialog-overlay" style="position:fixed;inset:0;pointer-events:none;background:#080808;opacity:.8"></div>
    <dialog id="dlg" data-slot="dialog-content" style="background:#101010;border-radius:6px"`)
  .replace('<h2 id="title">照片</h2>', `<h3>展览</h3><h2 id="title" data-slot="dialog-title" style="font-size:21px">照片</h2>
    <figure style="margin:0">`)
  .replace('</dialog>', `<figcaption style="font-size:13px"><span data-slot="dialog-description" style="line-height:19px">图注</span></figcaption>
    </figure></dialog>`);

async function checkStyleReport(browser,good,cropped) {
  const styles=good.styles;
  assert.equal(styles.弹窗内容.背景,'rgb(16, 16, 16)');
  assert.equal(styles.遮罩.不透明度,'0.8');
  assert.equal(styles.标题.字号,'21px');
  assert.equal(styles.图注.字号,'13px');
  assert.equal(styles.说明.行高,'19px');
  assert.equal(styles.主图.适应方式,'contain');
  assert.equal(cropped.styles.主图.适应方式,'cover');
  const record=(sample,openStyles)=>({
    scope:{trigger:'#open',target:'#open',task:'照片'},result:'checks-passed',
    views:[{name:'phone',width:390,height:844,images:{},checks:Object.values(sample.rows),styles:{尺寸:'60 × 45'},openStyles}],
  });
  const tag='<script>window.injected=true</script>';
  const report=uiReport(record(good,{...styles,[tag]:{[tag]:tag}}),
    record(cropped,{...cropped.styles,[tag]:{[tag]:'<img src=x>'}}));
  const page=await browser.newPage({viewport:{width:320,height:760},offline:true});
  try {
    await page.setContent(report);
    await page.locator('#phone summary').click();
    assert.equal(await page.locator('script,img').count(),0);
    assert.equal(await page.getByText(tag,{exact:true}).count(),2);
    assert.ok(await page.getByText('<img src=x> → '+tag,{exact:true}).isVisible());
    const table=name=>page.getByRole('table',{name,exact:true});
    assert.ok(await table('主图').getByText('cover → contain',{exact:true}).isVisible());
    assert.ok(await table('图注').getByText('13px',{exact:true}).isVisible());
    assert.ok(await table('触发按钮').getByText('60 × 45',{exact:true}).isVisible());
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  } finally { await page.close(); }
}

test('local dialog inspection exercises real keyboard paths, image geometry and safety stops', async t=>{
  const browser = await chromium.launch({channel:process.env.HH_TEST_BROWSER || 'chrome'});
  t.after(()=>browser.close());
  const run = async (doc,options={}) => {
    const page = await browser.newPage({viewport:{width:390,height:844},offline:true});
    await page.setContent(doc);
    const shots = [];
    const shot = async id => shots.push([id,await page.locator('#dlg').isVisible()]);
    const rows = await inspectDialog(page,{trigger:'#open',shot,...options});
    assert.ok(!await page.evaluate(()=>window.wrong));
    await page.close();
    return {rows:Object.fromEntries(rows.map(row=>[row.id,row])),shots};
  };
  const sample = async (doc,options) => {
    const captures=[];
    const result=await run(doc,{...options,onStyles:parts=>captures.push(parts)});
    assert.equal(captures.length,1);
    return {...result,styles:captures[0]};
  };
  const good = await sample(reader);
  assert.deepEqual(good.shots,[['open',true],['return',false]]);
  for (const id of ['open','focus','title','tab','shift-tab','image','width','escape','return','close'])
    assert.equal(good.rows[id]?.status,'pass',JSON.stringify(good));
  assert.match(good.rows.width.detail,/390.*100%/);
  assert.equal(good.rows['button-return'].status,'pass');
  const custom = {dialog:'#dlg',image:'img',close:'#close'};
  const cropped = await sample(reader.replace('contain','cover').replace('aria-labelledby="title"',''),custom);
  assert.equal(cropped.rows.title.status,'fail');
  assert.equal(cropped.rows.image.status,'fail');
  assert.match(cropped.rows.image.detail,/裁切/);
  assert.equal(cropped.rows.close.status,'pass');
  await checkStyleReport(browser,good,cropped);
  const narrow = await run(html.replace('height:420px','height:150px'));
  assert.equal(narrow.rows.image.status,'pass');
  assert.equal(narrow.rows.width.status,'needs-evidence');
  assert.match(narrow.rows.width.detail,/200.*51%/);
  const lost = await run(html.replace('<script>','<script>dlg.onclose=()=>document.activeElement.blur();'));
  assert.equal(lost.rows.return.status,'fail');
  assert.equal(lost.rows['button-return'].status,'fail');
  assert.equal(lost.rows.close.status,'pass');
  const motion = html.replace('width="60"','width="180"').replace('<script>',`<script>dlg.onclose=()=>document.getElementById('open').style.transform='translateY(2px)';`);
  const drift = await run(motion);
  assert.equal(drift.rows.return.status,'pass');
  assert.match(drift.rows.return.detail,/2\.0 px/);
  const shift = await run(motion.replace('translateY(2px)','translateY(22px)'));
  assert.equal(shift.rows.return.status,'needs-evidence');
  assert.equal(shift.rows.close.status,'pass');
  const scroll = await run(html.replace('<script>','<div style="height:110vh"></div><script>dlg.onclose=()=>scrollBy(0,2);'));
  assert.equal(scroll.rows.return.status,'fail');
  assert.equal(scroll.rows.close.status,'pass');
  const inner = await run(html.replace('<button id="open"','<div id="wrap" style="overflow:auto;height:80px"><button id="open"')
    .replace('<dialog','<div style="height:100px"></div></div><dialog').replace('<script>','<script>dlg.onclose=()=>wrap.scrollTop=2;'));
  assert.equal(inner.rows.return.status,'fail');
  assert.match(inner.rows.return.detail,/容器滚动变化/);
  const changed = await run(html.replace('<script>',`<script>dlg.onclose=()=>document.querySelector('#open img').src+='#changed';`));
  assert.equal(changed.rows.return.status,'fail');
  assert.equal(changed.rows.close.status,'needs-evidence');
  const submit = await run(html.replace('<dialog','<form id="submit"></form><dialog').replace('id="close"','id="close" form="submit"').replace('dlg.close()','window.wrong=true'),custom);
  assert.equal(submit.rows.close.status,'needs-evidence');
  const missing = await run(html.replace('Close photograph 关闭照片','Close and delete').replace('dlg.close()','window.wrong=true'));
  assert.equal(missing.rows.close.status,'needs-evidence');
  const duplicate = await run(html.replace('<h2','<button aria-label="关闭" onclick="window.wrong=true">×</button><h2'));
  assert.equal(duplicate.rows.close.status,'needs-evidence');
  const outside = await run(html.replace('dlg.showModal()', 'dlg.show()').replace('<script>','<button>Outside</button><script>').replace('dlg.onkeydown','window.ignore'));
  assert.equal(outside.rows.tab.status,'fail');
  assert.equal(outside.rows['shift-tab'].status,'fail');
  assert.equal(outside.rows.escape.status,'fail');
  const unsafe = await run('<form><button id="open" onclick="window.wrong=true">Submit</button></form>');
  assert.equal(unsafe.rows.open.status,'needs-evidence');
  assert.deepEqual(unsafe.shots,[]);
  const ambiguous = await run('<button id="open" onclick="window.wrong=true">Open</button><button id="open">Other</button>');
  assert.equal(ambiguous.rows.open.status,'needs-evidence');
});
