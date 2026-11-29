import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
const checks = [];
checks.push({check:'Node >= 24 (native fallback tests)',ok:Number(process.versions.node.split('.')[0]) >= 24,detail:process.version});
checks.push({check:'npm dependencies',ok:existsSync('node_modules/typescript/bin/tsc') && existsSync('node_modules/dcmjs-dimse/package.json'),detail:'Run npm ci --cache .npm-cache --no-audit --no-fund'});
const docker = spawnSync('docker', ['version'], {encoding:'utf8',timeout:15000});
checks.push({check:'Docker engine',ok:docker.status===0,detail:(docker.stderr || docker.stdout || docker.error?.message || '').trim()});
for(const [name,url] of [['Orthanc','http://127.0.0.1:8042/system'],['DICOMweb','http://127.0.0.1:8042/dicom-web/studies'],['RadFlow API','http://127.0.0.1:3001/api/health']]){
  try { const response=await fetch(url,{signal:AbortSignal.timeout(3000)});checks.push({check:name,ok:response.ok,detail:`HTTP ${response.status}`}); }
  catch(e){checks.push({check:name,ok:false,detail:e.message});}
}
let sources=[];const dataRoot=process.env.RADFLOW_DATA_DIR || '.radflow-data';
if(existsSync(`${dataRoot}/series.json`)) sources=JSON.parse(readFileSync(`${dataRoot}/series.json`,'utf8'));
for(const modality of ['CT','MR']) checks.push({check:`Authorized ${modality} series`,ok:sources.some(s=>s.modality===modality),detail:`npm run data:import -- <${modality}-folder> <provenance.json>`});
console.log(JSON.stringify(checks,null,2));
if(checks.some(c=>!c.ok))process.exitCode=1;
