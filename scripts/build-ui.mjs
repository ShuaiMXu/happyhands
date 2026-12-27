import {chmod,mkdir,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {filesUnder,sha256,verifyBundle} from '../skills/happyhands/lib/integrity.mjs';
import {execute,npmCli,options} from './lite-release-utils.mjs';

const root=await realpath(fileURLToPath(new URL('../',import.meta.url)));
const json=value=>JSON.stringify(value,null,2)+'\n';
const git=async(...args)=>(await execute('git',args,{cwd:root})).stdout.trim();

async function stage(target){
 const source=async path=>{
  const file=join(root,path);
  if(await realpath(file)!==file)throw Error('Bundle source cannot use symbolic links: '+path);
  return (await readFile(file,'utf8')).replace(/\r\n/g,'\n');
 };
 // Keep the installer's npm ci path and the existing dependency pin, without a second lockfile.
 const {version,engines,license,dependencies}=JSON.parse(await source('package.json'));
 const lock=JSON.parse(await source('distribution/lite/package-lock.json'));
 const key='node_modules/playwright-core',browser=lock.packages[key];
 if(!browser?.integrity||browser.version!==dependencies['playwright-core']||browser.dependencies||browser.optionalDependencies)throw Error('Expected one locked, dependency-free playwright-core matching package.json.');
 const pkg={name:'happyhands-ui',version,license,engines,bin:lock.packages[''].bin,dependencies:{'playwright-core':browser.version}};
 await writeFile(join(target,'package.json'),json({...pkg,type:'module'}));
 await writeFile(join(target,'npm-shrinkwrap.json'),json({name:pkg.name,version,lockfileVersion:lock.lockfileVersion,requires:true,packages:{'':pkg,[key]:browser}}));

 const skill=await source('skills/happyhands/SKILL.md'),advanced=skill.search(/^## Advanced\b/m);
 if(advanced<0)throw Error('Missing ## Advanced boundary in the HappyHands Skill.');
 await writeFile(join(target,'SKILL.md'),skill.slice(0,advanced).trimEnd()+'\n');
 const core='packages/harness-core';
 for(const folder of ['bin','lib',core])await mkdir(join(target,folder),{recursive:true});
 for(const path of ['bin/happyhands.mjs','lib/install.mjs','lib/integrity.mjs'])await writeFile(join(target,path),await source('skills/happyhands/'+path));
 await chmod(join(target,'bin/happyhands.mjs'),0o755);
 await writeFile(join(target,'LICENSE'),await source('LICENSE'));
 // Keep the dynamically loaded dialog helper, and never ship unrelated local files.
 for(const file of ['ui-check.js','ui-width.js','ui-component.js','ui-dialog.js','ui-report.js','report-style.js'])await writeFile(join(target,core,file),await source(core+'/'+file));

 const files=await Promise.all((await filesUnder(target)).map(async path=>{
  const bytes=await readFile(join(target,path));
  return {path,bytes:bytes.length,sha256:sha256(bytes)};
 }));
 const manifest={schemaVersion:'0.1',name:pkg.name,version,sourceRevision:await git('rev-parse','HEAD'),sourceDirty:Boolean(await git('status','--porcelain')),files};
 await writeFile(join(target,'bundle.json'),json(manifest));
 return verifyBundle(target);
}

export async function buildUI(output){
 const directory=resolve(output),temporary=await mkdtemp(join(tmpdir(),'hh-ui-'));
 try{
  const bundle=join(temporary,'package');await mkdir(bundle);
  const manifest=await stage(bundle);
  const {stdout}=await execute(process.execPath,[await npmCli(),'pack',bundle,'--offline','--ignore-scripts','--json'],{cwd:temporary});
  const [packed]=JSON.parse(stdout),paths=new Set(packed.files.map(file=>file.path));
  if(!paths.has('bundle.json')||paths.size!==manifest.files.length+1||manifest.files.some(row=>!paths.has(row.path)))throw Error('Unexpected npm package contents.');
  const tarball=await readFile(join(temporary,packed.filename)),metadata=await readFile(join(bundle,'bundle.json'));
  const archive={filename:packed.filename,bytes:tarball.length,sha256:sha256(tarball)};
  await mkdir(directory);
  await writeFile(join(directory,archive.filename),tarball);
  await writeFile(join(directory,'bundle.json'),metadata);
  await writeFile(join(directory,'SHA256SUMS'),archive.sha256+'  '+archive.filename+'\n'+sha256(metadata)+'  bundle.json\n');
  return {directory,version:manifest.version,sourceRevision:manifest.sourceRevision,sourceDirty:manifest.sourceDirty,archive};
 }finally{await rm(temporary,{recursive:true,force:true,maxRetries:5});}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 const {out}=options(process.argv.slice(2),['out']);
 console.log(JSON.stringify(await buildUI(out),null,2));
}
