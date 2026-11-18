import {test} from 'node:test';
import assert from 'node:assert/strict';
import {transition,loadState} from './workflow.ts';
import {seed} from '../data/seed.ts';
test('manual and guided domain path registers, orders, schedules, acquires, archives and retrieves',()=>{
 let s=seed();const original=structuredClone(s);
 s=transition(s,{type:'register',patient:{id:'RAD-TEST',name:'Fictional Test',dob:'2000-01-01',sex:'X'}});
 s=transition(s,{type:'order',study:{id:'ST-TEST',patientId:'RAD-TEST',modality:'CT',examType:'CT Head',indication:'Teaching only',priority:'ROUTINE',status:'REQUESTED'}});
 s=transition(s,{type:'schedule',id:'ST-TEST',device:'CT-01',at:new Date().toISOString()});
 s=transition(s,{type:'query',device:'CT-01'});assert.match(s.events[0].payload,/ST-TEST/);
 s=transition(s,{type:'start',id:'ST-TEST'});s=transition(s,{type:'complete',id:'ST-TEST'});
 assert.ok(s.studies.find(x=>x.id==='ST-TEST')?.imageId);
 s=transition(s,{type:'archive',id:'ST-TEST'});s=transition(s,{type:'view',id:'ST-TEST'});
 assert.equal(s.studies.find(x=>x.id==='ST-TEST')?.status,'ARCHIVED');assert.equal(s.events.length,8);
 assert.ok(s.events.every(e=>JSON.parse(e.payload).simulated));assert.equal(original.studies.some(x=>x.id==='ST-TEST'),false);

 assert.equal(original.patients.length,4);assert.equal(original.studies.length,5);assert.equal(original.events.length,0);
});
test('identity failure blocks acquisition and resolve then retry continues',()=>{
 let s=seed();s=transition(s,{type:'inject',kind:'mismatch',value:true});s=transition(s,{type:'start',id:'ST-2001'});
 assert.equal(s.studies[0].status,'SCHEDULED');assert.equal(s.events[0].status,'FAILED');
 s=transition(s,{type:'inject',kind:'mismatch',value:false});assert.ok(s.events[0].resolved);
 s=transition(s,{type:'start',id:'ST-2001'});assert.equal(s.studies[0].status,'IN_PROGRESS');
});
test('PACS failure retains acquired image; resolve and retry archives',()=>{
 let s=seed();s=transition(s,{type:'inject',kind:'pacsFailure',value:true});s=transition(s,{type:'archive',id:'ST-2004'});
 assert.equal(s.studies.find(x=>x.id==='ST-2004')?.status,'ACQUIRED');assert.equal(s.events[0].status,'FAILED');
 s=transition(s,{type:'inject',kind:'pacsFailure',value:false});s=transition(s,{type:'archive',id:'ST-2004'});
 assert.equal(s.studies.find(x=>x.id==='ST-2004')?.status,'ARCHIVED');assert.equal(s.events.filter(e=>e.status==='FAILED'&&!e.resolved).length,0);
});
test('invalid transitions, wrong device, duplicate identity are rejected',()=>{
 const s=seed();assert.throws(()=>transition(s,{type:'complete',id:'ST-2002'}));assert.throws(()=>transition(s,{type:'schedule',id:'ST-2002',device:'CT-01',at:new Date().toISOString()}));assert.throws(()=>transition(s,{type:'register',patient:s.patients[0]}));assert.throws(()=>transition(s,{type:'view',id:'ST-2002'}));
});
test('stale, malformed storage resets; valid storage round-trips',()=>{
 assert.equal(loadState('{broken',seed).patients.length,4);assert.equal(loadState('{"version":0}',seed).studies.length,5);const s=seed();assert.deepEqual(loadState(JSON.stringify(s),seed),s);
});

