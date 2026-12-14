import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,mkdir,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {collectDesignSources,designSourceContext} from '../packages/harness-core/design-sources.js';
import {createRun,saveCapture,saveOnboarding,confirmFinding,savePlan,loadRun,verifiedExecutionBrief} from '../packages/harness-core/store.js';
import sample from '../examples/happyclaw-site/experience.json' with {type:'json'};
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'design-source-binding-'));t.after(()=>rm(root,{recursive:true,force:true}));await writeFile(join(root,'DESIGN.md'),'Keep commands single-line.');return root;}
test('selected design sources retain complete text and hashes; missing, changed, linked or excessive files fail closed',async t=>{
 const root=await fixture(t),refs=await collectDesignSources(root,['DESIGN.md']);
 const run={manifest:{onboarding:{config:{repo:root,designSources:refs}}}};
 assert.equal((await designSourceContext(run))[0].content,'Keep commands single-line.');
 await writeFile(join(root,'DESIGN.md'),'Changed');await assert.rejects(designSourceContext(run),/changed/);
 await assert.rejects(collectDesignSources(root,['missing.md']),/ENOENT/);await assert.rejects(collectDesignSources(root,['../secret.md']),/relative/);
 // Directory junctions exercise the same canonical-path guard without requiring
 // Windows file-symlink privileges; POSIX still checks a direct file symlink.
 if(process.platform==='win32'){
  await mkdir(join(root,'link-source'));await writeFile(join(root,'link-source','DESIGN.md'),'Linked reference');
  await symlink(join(root,'link-source'),join(root,'linked'),'junction');
  await assert.rejects(collectDesignSources(root,['linked/DESIGN.md']),/symlink/);
 }else{
  await symlink(join(root,'DESIGN.md'),join(root,'linked.md'));await assert.rejects(collectDesignSources(root,['linked.md']),/symlink/);
 }
 await mkdir(join(root,'components'));
 for(let i=0;i<15;i++)await writeFile(join(root,'components',i+'.tsx'),'export const Button'+i+'=()=>null;');
 const many=await collectDesignSources(root,['components']);
 assert.equal((await designSourceContext({manifest:{onboarding:{config:{repo:root,designSources:many}}}})).length,15);
 await mkdir(join(root,'empty'));await assert.rejects(collectDesignSources(root,['empty']),/no supported files/);
 await writeFile(join(root,'large.md'),'x'.repeat(256001));await assert.rejects(collectDesignSources(root,['large.md']),/budget/);
});
test('the human-confirmed execution brief includes selected design text and blocks substitution or source changes',async t=>{
 const root=await fixture(t),refs=await collectDesignSources(root,['DESIGN.md']);
 await mkdir(join(root,'runs'));
 const {directory}=await createRun({spec:structuredClone(sample),url:'http://localhost',outputRoot:join(root,'runs')});
 await saveOnboarding(directory,{status:'ready',config:{repo:root,designSources:refs}});
 await saveCapture(directory,'before',{at:new Date().toISOString(),url:'http://localhost',viewports:{desktop:{width:1280,height:800,status:200,screenshot:'before/desktop.png',dom:{h1:['HappyClaw'],actions:[],horizontalOverflow:false}}}});
 await confirmFinding(directory,'F1','supported','Only the approved scope.');await savePlan(directory,'F1');
 const run=await loadRun(directory);assert.match(await verifiedExecutionBrief(run),/Keep commands single-line/);
 const changed=structuredClone(run);changed.manifest.onboarding.config.designSources=[];await assert.rejects(verifiedExecutionBrief(changed),/changed after planning/);
 await writeFile(join(root,'DESIGN.md'),'Different rule');await assert.rejects(verifiedExecutionBrief(run),/changed/);
});
