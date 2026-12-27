import {readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const [dest, runJSON, expected, expectedAgent] = process.argv.slice(2);
assert(dest && runJSON && ['checks-passed','needs-evidence','defect'].includes(expected),
  'usage: node verify-smoke.mjs INSTALL_DIR CLI_STDOUT_JSON EXPECTED_RESULT [EXPECTED_AGENT]');
const read = name => readFileSync(name);
const json = name => JSON.parse(read(name).toString('utf8').replace(/^\uFEFF/,''));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const manifestPath=join(dest,'bundle.json');
const hash=digest(read(manifestPath));
assert.equal(hash,'b3bd653888e674f4387a4af834bff928996c8f70a22e47ae983b18a1a9d5b735');
const bundle=json(manifestPath);
assert.equal(bundle.sourceRevision,'53a0bfc0faaa840b2e73b4f954b2c448c1334856');
assert.equal(bundle.sourceDirty,false);
for(const entry of bundle.files)assert.equal(digest(read(join(dest,entry.path))),entry.sha256);
const record=json(join(dest,'installation.json'));
assert.equal(record.bundleHash,hash);
assert.equal(record.version,bundle.version);
assert.equal(record.sourceRevision,bundle.sourceRevision);
if(expectedAgent)assert.equal(record.agent,expectedAgent);
const result=json(runJSON);
assert.equal(result.modelCalls,0);
assert.equal(result.result,expected);
assert.equal(resolve(result.report),resolve(result.directory,'report.html'));
const html=read(result.report).toString('utf8');
const ui=json(join(result.directory,'ui.json'));
assert.equal(ui.result,expected);
assert.equal(ui.views.length,2);
for(const [device,w,h] of [['desktop',1280,800],['phone',390,844]]){
  const view=ui.views.find(v=>v.name===device);
  assert.equal(view?.width,w);assert.equal(view?.height,h);
  assert.ok(view.checks.length>0 && !view.checks.some(c=>c.id==='capture'||c.id==='blocked'));
  const image=read(join(result.directory,device+'-page.png'));
  assert.equal(digest(image),view.shots.page);
  assert.ok(html.includes('data:image/png;base64,'+image.toString('base64')));
}
console.log(JSON.stringify({agent:record.agent,version:bundle.version,revision:bundle.sourceRevision,files:bundle.files.length,views:ui.views.map(v=>v.name),expected,modelCalls:result.modelCalls,scope:'CLI evidence only, host loading and user acceptance not verified'}));