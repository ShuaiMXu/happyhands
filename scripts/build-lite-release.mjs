import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {buildLite} from './build-lite.mjs';
import {sha256,verifyBundle} from '../skills/happyhands/lib/integrity.mjs';
import {execute,npmCli,options} from './lite-release-utils.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const json=async path=>JSON.parse(await readFile(path,'utf8'));

export async function buildLiteRelease(output){
 const directory=resolve(output),temporary=await realpath(await mkdtemp(join(tmpdir(),'hh-release-'))),npm=await npmCli();
 try{
  const archives=[];let manifest,bundleRoot;
  for(let attempt=0;attempt<2;attempt++){
   const bundle=join(temporary,'bundle-'+attempt),packed=join(temporary,'pack-'+attempt);
   await buildLite(bundle);const verified=await verifyBundle(bundle);
   assert.equal(verified.sourceDirty,false,'Release packages require a clean source checkout.');
   if(manifest)assert.deepEqual(verified,manifest,'Repeated builds must have the same complete file manifest.');
   else{manifest=verified;bundleRoot=bundle;}
   await mkdir(packed);
   const result=JSON.parse((await execute(process.execPath,[npm,'pack',bundle,'--pack-destination',packed,'--ignore-scripts','--json'],{cwd:temporary})).stdout)[0];
   assert.ok(manifest.files.every(row=>result.files.some(file=>file.path===row.path)),'npm pack omitted a declared bundle file.');
   const archive=join(packed,result.filename),bytes=await readFile(archive);
   archives.push({archive,filename:result.filename,sha256:sha256(bytes),bytes:bytes.length,integrity:result.integrity});
  }
  assert.equal(archives[0].sha256,archives[1].sha256,'Repeated npm packs must be byte-for-byte reproducible.');
  const packageJson=await json(join(bundleRoot,'package.json')),lock=await json(join(bundleRoot,'npm-shrinkwrap.json'));
  assert.equal(packageJson.version,manifest.version);assert.equal(lock.version,manifest.version);assert.equal(lock.packages[''].version,manifest.version);
  assert.deepEqual(lock.packages[''].dependencies,packageJson.dependencies);
  const skills=[];
  for(const row of manifest.files.filter(row=>/^skills\/product-design\/[^/]+\/skill\.json$/.test(row.path))){
   const {id,version,role,maturity}=await json(join(bundleRoot,row.path));skills.push({id,version,role,maturity});
  }
  const guidance=[];
  for(const id of ['impeccable','web-taste']){
   const bytes=await readFile(join(bundleRoot,'skills/vendor',id,'source.json')),source=JSON.parse(bytes);
   guidance.push({id,revision:source.revision,files:source.files.length,inventorySha256:sha256(bytes)});
  }
  assert.ok(manifest.files.some(row=>row.path==='packages/experience-core/component-lineage.js'));
  assert.ok(!manifest.files.some(row=>/^skills\/vendor\/ojo(?:\/|$)/i.test(row.path)));
  const {archive,...packed}=archives[0],bundleBytes=await readFile(join(bundleRoot,'bundle.json'));
  const provenance={schemaVersion:'happyhands-lite-release@1',name:manifest.name,version:manifest.version,sourceRevision:manifest.sourceRevision,sourceDirty:manifest.sourceDirty,archive:packed,bundle:{sha256:sha256(bundleBytes),files:manifest.files.length},reproducibility:{builds:2,identicalArchiveSha256:packed.sha256},dependencies:packageJson.dependencies,skills,guidance,build:{node:process.version,npm:(await execute(process.execPath,[npm,'--version'],{cwd:root})).stdout.trim(),platform:process.platform,workflowRun:process.env.GITHUB_RUN_ID?`${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`:null,workflowAttempt:process.env.GITHUB_RUN_ATTEMPT||null}};
  await mkdir(directory,{recursive:false});
  await copyFile(archive,join(directory,packed.filename));await writeFile(join(directory,'bundle.json'),bundleBytes);
  await writeFile(join(directory,'release-provenance.json'),JSON.stringify(provenance,null,2)+'\n');
  const checksums=[];
  for(const name of [packed.filename,'bundle.json','release-provenance.json'])checksums.push(`${sha256(await readFile(join(directory,name)))}  ${name}`);
  await writeFile(join(directory,'SHA256SUMS'),checksums.join('\n')+'\n');
  return {directory,version:manifest.version,sourceRevision:manifest.sourceRevision,archive:packed};
 }finally{await rm(temporary,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 const args=options(process.argv.slice(2),['out']);console.log(JSON.stringify(await buildLiteRelease(args.out),null,2));
}
