import test from 'node:test';
import assert from 'node:assert/strict';
import {assertDesignReviewEvidence} from '../packages/harness-core/design-review-evidence.js';
import {assertCriterionFiles} from '../packages/harness-core/criterion-source-evidence.js';
import {buildDesignSystemExtraction,designSystemBrief} from '../packages/skill-core/design-system.js';

function fixture() {
  const capture=phase=>({
    states:[{stateId:'target',configurationId:'phone',reached:true,width:390,height:844,
      status:200,finalUrl:'http://localhost/task',screenshot:phase+'/target.png'}],
    verificationOriginalHashes:{[phase+'/target.png']:'a'.repeat(64)}
  });
  const manifest={captures:{before:capture('before'),after:capture('after')}};
  const experience={
    audit:{task:{goal:{kind:'repair'}},issues:[{id:'F1',screenshotRefs:['before/target.png']}],designBasis:{sources:[]},methods:[]},
    decision:{problemIds:['F1'],components:[{source:'components/Button.tsx',consumers:['One.tsx']}],
      methods:[],referenceApplications:[],chosen:'Reuse Button',whyBetterForTask:'Enable the shortcut',tradeoffs:'More copy'}
  };
  const row={verdict:'pass',reason:'Synthetic assertion',screenshotRefs:['before/target.png','after/target.png']};
  const review={criterionAssessments:[{...row,changedFiles:[],verificationRefs:[]}],
    experienceAssessments:['task','hierarchy','design-system'].map(dimension=>({...row,dimension})),
    designComparison:{...row,verdict:'preserved'}};
  return {manifest,experience,review,check:(design,changes)=>assertDesignReviewEvidence(manifest,review,experience,design||{},changes)};
}

test('a design reference needs independent evidence on the improved task, even for a local component',()=>{
  const {manifest,review,experience,check}=fixture();
  const system=review.experienceAssessments.find(row=>row.dimension==='design-system');
  const target=system.screenshotRefs;
  review.criterionAssessments[0].changedFiles=['components/Button.tsx'];
  manifest.captures.after.verificationOriginalHashes['after/target.png']='b'.repeat(64);
  for(const [phase,capture] of Object.entries(manifest.captures)) {
    capture.states.push({...capture.states[0],stateId:'settings',screenshot:phase+'/settings.png',finalUrl:'http://localhost/settings'});
  }
  system.verdict='not-applicable';
  system.screenshotRefs=[];
  review.designComparison.verdict='improved';
  assert.doesNotThrow(()=>check(), 'No selected design basis or shared change.');

  const basis={source:'DESIGN.md',section:'## Scannable data',adopt:'Compare annual amounts together',
    preserve:'Keep the renewal action visible',avoid:'Extra summary cards'};
  experience.audit.designBasis.sources=[basis];
  experience.decision.referenceApplications=[{source:basis.source,application:'Group annual costs',verification:'Compare the two rows'}];
  assert.throws(()=>check(),/design-system assessment/);
  system.verdict='pass';
  for(const refs of [['after/target.png'],['before/settings.png','after/settings.png']]) {
    system.screenshotRefs=refs;
    assert.throws(()=>check(),/design-system.*F1/);
  }
  system.screenshotRefs=target;
  system.reason=basis.adopt;
  assert.throws(()=>check(),/planning statement alone/);
  system.reason='The extra overview was omitted. Each annual price now sits beside its renewal control.';
  assert.doesNotThrow(()=>check());
  review.designComparison.verdict='preserved';
  system.verdict='not-applicable';
  system.screenshotRefs=[];
  assert.doesNotThrow(()=>check(), 'A preserved local repair makes no improvement claim.');
});

test('unchanged originals need an independently cited, source-bound task interaction and a changed file',async()=>{
  const {manifest,review,check}=fixture();
  assert.doesNotThrow(()=>check(), 'An ordinary repair may preserve the design.');
  review.designComparison.verdict='improved';
  assert.throws(()=>check(),/captured file change/);
  const criterion=review.criterionAssessments[0];
  criterion.changedFiles=['components/Button.tsx'];
  await assert.rejects(assertCriterionFiles({manifest},review),/without a recorded change/);
  assert.throws(()=>check(),/changed capture-bound target originals/);
  manifest.verificationRecords=[{id:'keyboard',status:'pass',stateIds:['outside'],stage:'normal-interaction'}];
  criterion.verificationRefs=['keyboard'];
  review.verificationRefs=['keyboard'];
  assert.throws(()=>check(),/changed capture-bound target originals/);
  const record=manifest.verificationRecords[0];
  record.stateIds=['target'];
  record.stage='auxiliary';
  assert.throws(()=>check(),/changed capture-bound target originals/);
  record.stage='normal-interaction';
  assert.doesNotThrow(()=>check());
  review.verificationRefs=[];
  assert.throws(()=>check(),/changed capture-bound target originals/);
});

function extract(phase,{styles='red',unrelated='pink',consumers=['One','Two'],remove=false}={}) {
  const files=[
    {path:'components/Button.module.css',content:'.button { color: '+styles+' }'},
    {path:'theme.css',content:'h1 { color: '+unrelated+' }'},
    ...consumers.map(name=>({path:name+'.tsx',content:"import { Button } from './components/Button'; export default () => <Button/>;"}))
  ];
  if(!remove) files.push({path:'components/Button.tsx',content:"import './Button.module.css'; export const Button = () => <button>Next</button>;"});
  const value=buildDesignSystemExtraction({snapshot:{files},capture:{states:[]},phase});
  value.source.binding='capture-scan-match';
  return value;
}

test('design tasks get actionable component, style and consumer paths without extending a scoped repair',()=>{
  const extraction=extract('before');
  const brief=kind=>designSystemBrief(extraction,{
    audit:{task:{goal:{kind}}},
    decision:{components:[{source:'components/Button.tsx',states:['focus']},{source:'Missing.js',states:[]}]}
  });
  const focus=brief('mixed').split('## Design system extraction')[0];
  assert.match(focus,/Component and style implementation/);
  assert.match(focus,/"styleImports":\["components\/Button.module.css"\]/);
  assert.match(focus,/One\.tsx/);
  assert.match(focus,/Two\.tsx/);
  assert.match(focus,/inspect source before editing/);
  assert.doesNotMatch(focus,/theme\.css/);
  for(const kind of ['review','repair']) assert.equal(brief(kind),designSystemBrief(extraction));
});

test('only a resolved style delta linked to shared implementation requires its direct consumers',()=>{
  const {check}=fixture();
  const before=extract('before');
  assert.ok(before.moduleGraph.edges.some(row=>row.file==='components/Button.tsx'&&row.target==='components/Button.module.css'));
  assert.doesNotThrow(()=>check({before,after:extract('after',{unrelated:'navy'})}));
  assert.throws(()=>check({before,after:extract('after',{styles:'blue'})}),/One\.tsx, Two\.tsx/);
  const single={consumers:['One']};
  assert.doesNotThrow(()=>check({before:extract('before',single),after:extract('after',{...single,styles:'blue'})}));
});

test('losing consumer links or removing a shared source cannot erase its prior coverage requirement',()=>{
  const {check}=fixture();
  const before=extract('before');
  assert.throws(()=>check({before,after:extract('after',{consumers:['One']})}),/Two\.tsx/);
  assert.throws(()=>check({before,after:extract('after',{remove:true,consumers:[]})}),/Missing capture-bound shared component source/);
});

test('a narrow repair with one skipped extraction checks actual changes without assuming all shared sources disappeared',()=>{
  const {check}=fixture();
  const design={before:extract('before'),after:null};
  assert.doesNotThrow(()=>check(design,new Set(['theme.css'])));
  for (const path of ['components/Button.tsx','components/Button.module.css']) {
    assert.throws(()=>check(design,new Set([path])),/Missing capture-bound shared component source/);
  }
});
