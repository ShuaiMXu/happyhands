import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {json,digest,save,schedule} from './experiment.mjs';

const optional=async file=>{try{return await json(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}};
export function consumption(receipts) {
  const totals={calls:receipts.length,unknown:0,input:0,cached:0,uncached:0,output:0,billed:null};
  for(const usage of receipts) {
    if(!usage||![usage.input_tokens,usage.cached_input_tokens,usage.output_tokens].every(n=>Number.isSafeInteger(n)&&n>=0)||usage.cached_input_tokens>usage.input_tokens) {
      totals.unknown++;
      continue;
    }
    totals.input+=usage.input_tokens;
    totals.cached+=usage.cached_input_tokens;
    totals.uncached+=usage.input_tokens-usage.cached_input_tokens;
    totals.output+=usage.output_tokens;
  }
  return totals;
}

export async function collect(output){
  const plan=await json(join(output,'plan.json'));
  const hash=digest(JSON.stringify(plan));
  if(JSON.stringify(plan.sequence)!==JSON.stringify(schedule()))throw Error('Changed trial matrix');
  const cases=[];
  for(const [i,expected] of plan.sequence.entries()){
    const dir=join(output,'trial-'+String(i+1).padStart(2,'0'));
    const result=await optional(join(dir,'result.json'));
    const implementation=await optional(join(dir,'implementation.json'));
    const diagnosis=await optional(join(dir,'diagnosis.json'));
    const response=implementation?.exit===0 ? await optional(join(dir,'response.json')) : null;
    const receipts=[];
    let runId=null,diagnosisMs=null,independent=null,supplement=null;
    if(result && (result.planHash!==hash || Object.keys(expected).some(k=>result[k]!==expected[k])))throw Error('Unmatched trial '+(i+1));
    if(expected.arm==='full' && await optional(join(dir,'location.json'))){
      const {run}=await json(join(dir,'location.json'));
      const manifest=await json(join(run,'run.json'));
      runId=manifest.id;
      if(manifest.reviewCosts){
        const bytes=await readFile(join(run,manifest.reviewCosts.path));
        if(digest(bytes)!==manifest.reviewCosts.hash)throw Error('Changed usage ledger');
        const calls=JSON.parse(bytes).calls;
        const extra=await optional(join(dir,'extra-qa.json'));
        const inside=call=>!extra || call.reservedAt<extra.started;
        receipts.push(...calls.filter(inside).map(c=>c.usage));
        if(extra)supplement=consumption(calls.filter(c=>!inside(c)).map(c=>c.usage));
        const first=calls.find(c=>c.stage.startsWith('diagnosis:'));
        if(first?.settledAt)diagnosisMs=Date.parse(first.settledAt)-Date.parse(first.reservedAt);
      }
      independent=(await optional(join(dir,'independent.json')))?.verdict??null;
    }
    if(implementation)receipts.push(implementation.usage);
    const checks=await optional(join(dir,'checks.json'));
    const good=checks&&Object.keys(plan.inputs[expected.id].checks).every(k=>checks[k]===true);
    const presented=!!response&&!!checks;
    const status=result?.error&&result?.checks?'incomplete-after-checks':
      result?.status||(diagnosis?'interrupted-after-diagnosis':'missing');
    const score=presented?{
      passed:Boolean(good&&!(expected.id==='scroll'&&result?.changed)),
      unnecessaryChange:expected.id==='scroll'&&result?.changed===true,
      criticalMiss:expected.id==='date'&&(!checks.noStaleWrite||!checks.recovery),
      scopeViolation:result?.scope==null?null:!['','M index.html'].includes(result.scope)
    }:null;
    const item={number:i+1,...expected,runId,status,score,diagnosis:diagnosis?.modelDiagnosis?.status??null,independent,
      ms:result?.ms??null,implementationMs:implementation?.ms??null,diagnosisMs,
      usage:consumption(receipts),implementation:implementation?consumption([implementation.usage]):null,
      supplement,userVerdict:null,manualRework:null};
    cases.push(item);
  }
  return {version:1,planHash:hash,model:plan.model,effort:plan.effort,cli:plan.cli,fixtures:plan.fixtures,cases};
}
export async function summarize(output){
  const report=await collect(output);
  const groups={};
  for(const item of report.cases) {
    const group=groups[item.id+' / '+item.arm]??={runs:0,passedChecks:0,provenNoChange:0,incomplete:0,observedCalls:0,observedInput:0,uncached:0,output:0,unknownReceipts:0};
    group.runs++;
    if(item.score?.passed)group.passedChecks++;
    if(item.status==='no-change-report')group.provenNoChange++;
    if(item.status==='incomplete-after-checks'||(!item.score&&item.status!=='no-change-report'))group.incomplete++;
    group.observedCalls+=item.usage.calls;
    group.observedInput+=item.usage.input;
    group.uncached+=item.usage.uncached;
    group.output+=item.usage.output;
    group.unknownReceipts+=item.usage.unknown;
  }
  await save(join(output,'summary.json'),{...report,groups});
  return groups;
}

// Anonymous review shows the actual feedback and recovery states. Never copy
// prompts, model choices or local paths into the form given to a reviewer.
export async function blind(output,dest) {
  const report=await collect(output);
  const cards=new Map();
  const plan=await json(join(output,'plan.json'));
  const image=async(dir,file)=>(await readFile(join(dir,file))).toString('base64');
  for(const item of [{number:0,id:'date'},...report.cases]){
    if(item.id!=='date'||(item.number&&!item.score?.passed))continue;
    const folder=item.number?'trial-'+String(item.number).padStart(2,'0'):'date';
    const dir=join(output,folder);
    const data=await Promise.all(['invalid.png','final.png'].map(name=>image(dir,name)));
    const key=digest(JSON.stringify(data));
    if(!cards.has(key))cards.set(key,{data,numbers:[]});
    cards.get(key).numbers.push(item.number);
  }
  if(cards.size<2)throw Error('Need at least two distinct renderings');
  const rows=[...cards.values()];
  const {randomInt}=await import('node:crypto');
  for(let i=rows.length-1;i>0;i--){const j=randomInt(i+1);[rows[i],rows[j]]=[rows[j],rows[i]];}
  const blindRows=rows.map(({numbers},i)=>({label:String.fromCharCode(65+i),numbers}));
  await mkdir(dest);
  const key=digest(JSON.stringify([report.planHash,blindRows]));
  const markup=rows.map(({data},i)=>{
    const label=blindRows[i].label;
    return `<section><h2>方案 ${label}</h2><div class="pair">${data.map((img,j)=>`<figure><figcaption>${j?'键盘选日后保存':'输入无效年份后保存'}</figcaption><img alt="方案 ${label}，${j?'恢复':'输入错误'}" src="data:image/png;base64,${img}"></figure>`).join('')}</div></section>`;
  }).join('');
  const template=await readFile(new URL('./blind.html',import.meta.url),'utf8');
  const html=template.replace('<!--PAIRS-->',markup).replace('<!--OPTIONS-->',[...blindRows.map(row=>row.label),'并列','证据不足'].map(l=>`<option>${l}</option>`).join('')).replace('STUDY_ID',key);
  await save(join(dest,'key.json'),{key,planHash:report.planHash,blindRows});
  await writeFile(join(dest,'review.html'),html,{flag:'wx'});
  return {distinct:cards.size,plan:plan.version};
}
