import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {componentContext} from '../packages/harness-core/ui-component.js';
import {uiReport} from '../packages/harness-core/ui-report.js';

async function project(t,config) {
  const root=await mkdtemp(join(tmpdir(),'hh-shadcn-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
  if (config) await writeFile(join(root,'components.json'),JSON.stringify(config));
  return root;
}
const config={style:'radix-nova',aliases:{ui:'@/primitives'},tailwind:{css:'app/theme.css'},
  registries:{'@test':{url:'https://example.invalid/{name}',headers:{Authorization:'hidden-test-string'}}}};
test('shadcn uses the app alias before any registry access, with independent source hints',async t=>{
  const root=await project(t,config);
  await writeFile(join(root,'tsconfig.json'),JSON.stringify({compilerOptions:{paths:{'@/*':['app/*']}}}));
  await mkdir(join(root,'app/primitives'),{recursive:true});
  await writeFile(join(root,'app/primitives/dialog.tsx'),'import { Dialog } from "radix-ui"');
  let calls=0;
  const info=await componentContext(root,'@shadcn/dialog',async()=>{calls++});
  assert.equal(calls,0);
  assert.deepEqual(info,{name:'dialog',style:config.style,importPath:'@/primitives/dialog',theme:config.tailwind.css,
    path:'app/primitives/dialog.tsx',source:'project',primitives:['radix-ui']});
});
test('only explicit official names can query, only name and style are passed as lookup data',async t=>{
  const root=await project(t,config),calls=[];
  const sdk=async (...args)=>{calls.push(args);return {dependencies:['<script>'],primitives:['radix-ui']};};
  assert.equal((await componentContext(root,'dialog',sdk)).source,'unresolved');
  for(const name of ['../x','@other/x','https://example.invalid','@shadcn/../x'])
    await assert.rejects(componentContext(root,name,sdk),/component/);
  const component=await componentContext(root,'@shadcn/dialog',sdk);
  assert.equal(component.source,'registry');
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].slice(1),['dialog','radix-nova']);
  const report=uiReport({component,scope:{},views:[],result:'checks-passed'});
  assert.doesNotMatch(report,/<script>|hidden-test-string/);
  assert.match(report,/&lt;script&gt;/);
  assert.match(report,/radix-nova/);
  const failed=await componentContext(root,'@shadcn/dialog',async()=>{throw Error('hidden-test-string');});
  assert.equal(failed.source,'unresolved');
  assert.doesNotMatch(JSON.stringify(failed),/hidden-test-string/);
});
test('an unknown project style, broken config or missing project metadata never starts a lookup',async t=>{
  const root=await project(t);
  let calls=0;
  for (const raw of [null,'{',JSON.stringify({...config,style:'../../outside'})]) {
    if (raw) await writeFile(join(root,'components.json'),raw);
    const info=await componentContext(root,'@shadcn/dialog',async()=>{calls++});
    assert.equal(info.source,'unresolved');
  }
  assert.equal(calls,0);
});
