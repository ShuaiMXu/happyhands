import assert from 'node:assert/strict';
import {access,lstat,mkdir,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {dirname,isAbsolute,join,relative,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {execute,npmCli,options} from './lite-release-utils.mjs';
import {verifyInstalledFirstReport} from './verify-installed-first-report.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=async path=>JSON.parse(await readFile(path,'utf8'));
const within=(parent,path)=>{const delta=relative(parent,path);return delta!==''&&!delta.startsWith('..')&&!isAbsolute(delta);};
async function absent(path){try{await access(path);return false;}catch(error){if(error.code==='ENOENT')return true;throw error;}}

export async function verifyLiteColdInstall(artifactDirectory,output){
 const artifact=resolve(artifactDirectory),reportPath=resolve(output),npm=await npmCli(),workspace=await realpath(await mkdtemp(join(tmpdir(),'hh-cold-')));let transcript='';
 const log=value=>{transcript+=value;},run=(command,args,settings={})=>execute(command,args,{log,...settings});
 await mkdir(dirname(reportPath),{recursive:true});
 try{
  assert.ok(await absent(join(root,'node_modules')),'Cold-install proof requires a checkout without source node_modules.');
  const provenance=await json(join(artifact,'release-provenance.json'));
  assert.equal(provenance.schemaVersion,'happyhands-lite-release@1');assert.equal(provenance.sourceDirty,false);
  assert.equal(provenance.sourceRevision,(await run('git',['rev-parse','HEAD'],{cwd:root})).stdout.trim(),'Artifact must come from this exact tested revision.');
  assert.equal(provenance.reproducibility.builds,2);assert.equal(provenance.reproducibility.identicalArchiveSha256,provenance.archive.sha256);
  assert.match(provenance.version,/^\d+\.\d+\.\d+(?:-rc\.[1-9]\d*)?$/);
  assert.equal(provenance.archive.filename,'happyhands-lite-'+provenance.version+'.tgz');
  const expectedNames=[provenance.archive.filename,'bundle.json','release-provenance.json'];
  const checksumLines=(await readFile(join(artifact,'SHA256SUMS'),'utf8')).trim().split('\n');
  assert.equal(checksumLines.length,expectedNames.length);
  for(const [index,name] of expectedNames.entries())assert.equal(checksumLines[index],`${hash(await readFile(join(artifact,name)))}  ${name}`,'Published SHA256SUMS must match '+name);
  const archive=join(artifact,provenance.archive.filename);
  assert.equal(hash(await readFile(archive)),provenance.archive.sha256);assert.equal((await lstat(archive)).size,provenance.archive.bytes);
  const bootstrap=join(workspace,'npm-consumer'),project=join(workspace,'skill-project'),consumer=join(workspace,'unrelated-consumer');
  for(const directory of [bootstrap,project,consumer])await mkdir(directory);
  const npmrc=join(workspace,'empty.npmrc');await writeFile(npmrc,'');
  const baseEnv={...process.env,npm_config_userconfig:npmrc,npm_config_update_notifier:'false'};
  // This must reach installSkill's default npm ci implementation, including its
  // native npm.cmd/shell branch on Windows, rather than a test callback or npm's
  // injected npm_execpath fast path. NODE_PATH cannot point back at the source.
  for(const key of Object.keys(baseEnv))if(['npm_execpath','npm_node_execpath','node_path','node_options','npm_config_cache'].includes(key.toLowerCase()))delete baseEnv[key];
  const bootstrapCache=join(workspace,'bootstrap-cache'),skillCache=join(workspace,'skill-cache');
  assert.ok(await absent(bootstrapCache));assert.ok(await absent(skillCache));
  await writeFile(join(bootstrap,'package.json'),JSON.stringify({name:'happyhands-cold-consumer',version:'1.0.0',private:true})+'\n');
  await run(process.execPath,[npm,'install',archive,'--ignore-scripts','--no-audit','--no-fund'],{cwd:bootstrap,env:{...baseEnv,npm_config_cache:bootstrapCache}});
  const packageRoot=await realpath(join(bootstrap,'node_modules/happyhands-lite'));
  assert.ok(within(bootstrap,packageRoot),'npm must install a physical package from the tgz.');
  const integrity=await import(pathToFileURL(join(packageRoot,'lib/integrity.mjs')).href);
  const packedManifest=await integrity.verifyBundle(packageRoot),bundleHash=hash(await readFile(join(packageRoot,'bundle.json')));
  assert.equal(bundleHash,provenance.bundle.sha256);assert.equal(bundleHash,hash(await readFile(join(artifact,'bundle.json'))));
  assert.equal(packedManifest.version,provenance.version);assert.equal(packedManifest.sourceRevision,provenance.sourceRevision);assert.equal(packedManifest.sourceDirty,false);
  assert.ok(!packedManifest.files.some(row=>/^skills\/vendor\/ojo(?:\/|$)/i.test(row.path)));
  assert.ok(packedManifest.files.some(row=>row.path==='packages/experience-core/component-lineage.js'));
  for(const path of ['skills/review-video/SKILL.md','skills/review-video/rules.json','skills/review-video/references/evidence-contract.md','skills/review-video/scripts/video-review.mjs'])assert.ok(packedManifest.files.some(row=>row.path===path),'Missing bundled video workflow: '+path);
  await run(process.execPath,[join(packageRoot,'bin/happyhands.mjs'),'install','--scope','project'],{cwd:project,env:{...baseEnv,npm_config_cache:skillCache}});
  const installed=await realpath(join(project,'.agents/skills/happyhands'));
  assert.ok(within(project,installed));assert.ok(await absent(join(consumer,'node_modules')));
  assert.ok(!((await lstat(join(installed,'node_modules'))).isSymbolicLink()),'Skill dependencies must be installed, not linked from another checkout.');
  const installedIntegrity=await import(pathToFileURL(join(installed,'lib/integrity.mjs')).href),manifest=await installedIntegrity.verifyBundle(installed);
  assert.deepEqual(manifest,packedManifest);assert.equal(hash(await readFile(join(installed,'bundle.json'))),bundleHash);
  const installation=await json(join(installed,'installation.json'));
  assert.deepEqual(installation,{version:provenance.version,sourceRevision:provenance.sourceRevision,bundleHash,agent:'codex',scope:'project'});
  const pkg=await json(join(installed,'package.json')),dependencies=[];
  assert.equal(pkg.version,provenance.version);assert.deepEqual(pkg.dependencies,provenance.dependencies);
  for(const [name,version] of Object.entries(pkg.dependencies)){
   const dependency=await realpath(join(installed,'node_modules',name));assert.ok(within(join(installed,'node_modules'),dependency),'Dependency escaped the installed Skill: '+name);
   const actual=await json(join(dependency,'package.json'));assert.equal(actual.name,name);assert.equal(actual.version,version);
   dependencies.push({name,version:actual.version,location:'installed-skill/node_modules/'+name});
  }
  const env={...baseEnv,npm_config_cache:skillCache},cli=join(installed,'bin/happyhands.mjs');
  const help=await run(process.execPath,[cli,'--help'],{cwd:consumer,env});assert.match(help.stdout,/HappyHands lightweight Skill/);
  const skills=JSON.parse((await run(process.execPath,[cli,'skills'],{cwd:consumer,env})).stdout).map(({id,version,role,maturity})=>({id,version,role,maturity}));
  assert.deepEqual(skills,provenance.skills);assert.ok(skills.some(skill=>skill.id==='component-state-auditor'));
  const video=JSON.parse((await run(process.execPath,[cli,'video','help'],{cwd:consumer,env})).stdout);assert.equal(video.status,'help');assert.equal(video.independentReview,'required');
  const {COMPONENT_LINEAGE_CRITERION}=await import(pathToFileURL(join(installed,'packages/experience-core/component-lineage.js')).href);assert.match(COMPONENT_LINEAGE_CRITERION,/Component lineage:/);
  const {stageDesignGuidance,verifyDesignGuidanceSnapshot}=await import(pathToFileURL(join(installed,'packages/skill-core/design-guidance.js')).href);
  const staged=await stageDesignGuidance(consumer,'review',{taste:'public-page'});await verifyDesignGuidanceSnapshot(consumer,staged);
  assert.deepEqual(staged.packs.map(pack=>pack.metadata.id),['impeccable','web-taste']);
  for(const expected of provenance.guidance){
   const pack=staged.packs.find(pack=>pack.metadata.id===expected.id);assert.equal(pack.metadata.revision,expected.revision);assert.equal(pack.documents.length,expected.files);
   assert.equal(hash(await readFile(join(installed,'skills/vendor',expected.id,'source.json'))),expected.inventorySha256);
  }
  assert.ok(await absent(join(installed,'skills/vendor/ojo')));assert.ok(await absent(join(consumer,'ojo-guidance')));
  const firstReport = await verifyInstalledFirstReport({installed,workspace,consumer,env,run});
  assert.ok(await absent(join(root,'node_modules')),'The proof must leave source dependencies absent.');
  const report={schemaVersion:'happyhands-lite-cold-install@1',status:'passed',platform:process.platform,node:process.version,npm:(await run(process.execPath,[npm,'--version'],{cwd:consumer,env})).stdout.trim(),version:provenance.version,sourceRevision:provenance.sourceRevision,sourceDirty:false,archive:provenance.archive,bundleHash,bundleFiles:manifest.files.length,isolation:{sourceNodeModulesAbsent:true,emptyIndependentCaches:['bootstrap','skill'],artifactInstalledByNpm:true,realInstallSkillDependencies:true,npmExecpathUnset:true,nodePathUnset:true,unrelatedConsumer:true,dependencyLinksAbsent:true},dependencies,skills,guidance:staged.packs.map(pack=>pack.metadata),componentLineageImported:true,ojoVendorPresent:false,commands:['installed-cli --help','installed-cli skills','installed-cli video help','installed stageDesignGuidance public-page + verifyDesignGuidanceSnapshot'],modelCalls:0};
  report.firstReport = firstReport;
  report.commands.push('installed-cli quick-review', 'installed-cli next', 'installed-cli review-costs', 'offline browser report');
  await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');return report;
 }catch(error){await writeFile(reportPath,JSON.stringify({schemaVersion:'happyhands-lite-cold-install@1',status:'failed',platform:process.platform,node:process.version,error:error.message},null,2)+'\n');throw error;}
 finally{await writeFile(reportPath+'.log',transcript);await rm(workspace,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 const args=options(process.argv.slice(2),['artifact-dir','out']),report=await verifyLiteColdInstall(args['artifact-dir'],args.out);
 console.log(JSON.stringify({status:report.status,version:report.version,sourceRevision:report.sourceRevision,archiveSha256:report.archive.sha256,platform:report.platform,node:report.node,skills:report.skills.length},null,2));
}
