import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Action, State } from '../shared/domain';
import { dicomDataRoot, listSeries } from '../server/realDicom';
import { writeJsonAtomic } from '../server/stateStore';

const base = process.env.RADFLOW_API || 'http://127.0.0.1:3001';
async function request(path: string, body?: unknown) {
  const response = await fetch(`${base}${path}`, {method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(120000)});
  const result=await response.json(); if(!response.ok)throw new Error(`${path}: ${JSON.stringify(result)}`); return result;
}
async function act(action: Action): Promise<State> {
  const state=await request('/api/actions',action) as State;
  if(action.type !== 'inject') assert.notEqual(state.events[0]?.status,'FAILED',JSON.stringify(state.events[0]));return state;
}
const health=await request('/api/health');assert.equal(health.pacsMode,'orthanc','Use the Orthanc backend, not the internal synthetic lab.');
await act({type:'inject',kind:'pacsFailure',value:false});
const results: Array<Record<string,unknown>>=[];
for(const modality of ['CT','MR'] as const){
  const source=listSeries().find(s=>s.modality===modality);if(!source)throw new Error(`No authorized ${modality} series imported.`);
  const id=`VERIFY-${modality}-${Date.now()}`;const patientId=`P-${id}`;
  await act({type:'register',patient:{id:patientId,issuer:'RADFLOW',name:`Demo ${modality} Patient`,dob:'1980-01-01',sex:'O'}});
  let state=await act({type:'order',study:{id,patientId,modality,examType:`${modality} ${source.provenance.sampleOnly ? 'reference sample' : 'complete series'} demo`,indication:'Authorized acquisition, fictional patient',priority:'ROUTINE'}});
  const uid=state.studies.find(s=>s.id===id)!.studyInstanceUid;
  const prepared=await request('/api/data/attach',{studyId:id,sourceId:source.id});assert.equal(prepared.studyUid,uid);
  await act({type:'schedule',id,device:`${modality}-01`,at:new Date().toISOString()});
  const mwl=await request('/api/network/mwl',{device:`${modality}-01`,modality,patientId});
  assert.ok(mwl.matches.some((m:any)=>m.StudyInstanceUID===uid && m.PatientID===patientId));
  await act({type:'start',id});await act({type:'complete',id});
  // A fault must preserve acquisition state; retry the same prepared SOP UIDs.
  await act({type:'inject',kind:'pacsFailure',value:true});
  const blocked=await fetch(`${base}/api/actions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'store',id})});
  // Domain rejections return state with a FAILED event, while protocol exceptions return HTTP 400.
  const blockedResult=await blocked.json();
  if(blocked.ok)assert.equal(blockedResult.events[0]?.status,'FAILED','Injected failure must never report a successful transfer');
  else assert.equal(blocked.status,400);
  state=await request('/api/state');assert.equal(state.studies.find(s=>s.id===id)!.status,'ACQUIRED');
  await act({type:'inject',kind:'pacsFailure',value:false});
  await act({type:'store',id});
  const progress=await request(`/api/data/progress/${id}`);assert.equal(progress.expected,source.instances.length);assert.equal(progress.verified,progress.expected);
  const metadata=await request(`/api/dicomweb/studies/${uid}/metadata`);
  const actual=new Set(metadata.map((m:any)=>m['00080018'].Value[0]));assert.equal(actual.size,prepared.instances.length);
  for(const instance of prepared.instances)assert.ok(actual.has(instance.sopInstanceUid));
  await act({type:'commit',id});state=await act({type:'view',id});assert.equal(state.studies.find(s=>s.id===id)!.status,'ARCHIVED');
  const retrieved=await request('/api/network/retrieve',{studyId:id});assert.equal(retrieved.ok,true);assert.equal(retrieved.received.length,prepared.instances.length);
  const first=prepared.instances[0];
  const pixels=await fetch(`${base}/api/dicomweb/studies/${uid}/series/${prepared.seriesUid}/instances/${first.sopInstanceUid}`,{headers:{Accept:'multipart/related; type="application/dicom"'}});
  assert.equal(pixels.status,200);assert.ok((await pixels.arrayBuffer()).byteLength>1024);
  results.push({modality,studyId:id,studyInstanceUid:uid,instances:prepared.instances.length,result:'PASSED network API; browser review still required'});
}
writeJsonAtomic(join(dicomDataRoot(),'last-demo-verification.json'),{at:new Date().toISOString(),results});
console.log(JSON.stringify(results,null,2));
