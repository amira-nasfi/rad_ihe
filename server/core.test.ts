import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { seed } from '../shared/domain';
import { applyInboundHl7 } from './inboundHl7';
import { DEFAULT_HL7_CONFIG, Hl7MllpEngine, buildAdtMessage, buildOrderMessage, parseHl7Message, wrapMllp, extractMllpMessages } from './hl7Engine';
import { writeJsonAtomic, readJson } from './stateStore';
import { measurementMm, sortSlices, windowPixel } from '../shared/dicomGeometry';

test('External MLLP admission changes application state, duplicate is idempotent, conflict rejected', async () => {
  let state = seed();
  const engine = new Hl7MllpEngine(() => DEFAULT_HL7_CONFIG, message => { state = applyInboundHl7(state, message); });
  const port = await engine.start(0);
  const send = (raw: string) => new Promise<string>((resolve, reject) => {
    const socket = net.createConnection({host:'127.0.0.1',port}); let acc = Buffer.alloc(0);
    socket.on('error', reject); socket.setTimeout(2000, () => { socket.destroy(); reject(new Error('Timeout')); });
    socket.on('connect', () => { const bytes = wrapMllp(raw); socket.write(bytes.subarray(0, 10)); socket.write(bytes.subarray(10)); });
    socket.on('data', chunk => { acc = Buffer.concat([acc, chunk]); const {messages} = extractMllpMessages(acc); if(messages[0]) { socket.destroy(); resolve(messages[0]); } });
  });
  try {
    const person = {id:'EXT-REAL',issuer:'DEMO',name:'Patient Example',dob:'1980-01-01',sex:'F'};
    const raw = buildAdtMessage(person, 'A04', 'EXTERNAL-1');
    assert.match(await send(raw), /MSA\|AA\|EXTERNAL-1/);
    assert.equal(state.patients.filter(p => p.id === person.id).length, 1);
    assert.match(await send(raw), /MSA\|AA\|EXTERNAL-1/);
    assert.equal(state.patients.filter(p => p.id === person.id).length, 1);
    assert.match(await send(raw.replace('EXAMPLE', 'CHANGED').replace('Example', 'Changed')), /MSA\|AR\|/);
    assert.match(await send(buildAdtMessage({...person,issuer:'WRONG'}, 'A08', 'EXT-WRONG')), /MSA\|AE\|/);
    assert.equal(state.patients.find(p => p.id === person.id)?.issuer, 'DEMO');
    assert.match(await send(raw.replace('|2.5.1', '|2.2').replace('EXTERNAL-1', 'INVALID')), /MSA\|AE\|INVALID/);
  } finally { await engine.stop(); }
});
test('Inbound prescription creates an exam for the registered patient', () => {
  let state = seed(); const person = state.patients[0];
  const study = {...state.studies[0], placerOrderNumber:'EXT-PLACER',fillerOrderNumber:'EXT-FILLER',modality:'MR' as const};
  const raw = buildOrderMessage(study, person, {transaction:'RAD-2',orderControl:'NW',controlId:'ORDER-1'});
  state = applyInboundHl7(state, parseHl7Message(raw));
  assert.equal(state.studies.find(s => s.placerOrderNumber === 'EXT-PLACER')?.modality, 'MR');
});
test('Geometry uses slice normals and anisotropic PixelSpacing; CT window uses DICOM threshold', () => {
  const image = (z: number) => ({'00200037': {Value:[1,0,0,0,1,0]},'00200032':{Value:[0,0,z]}});
  const sorted = sortSlices([image(3), image(-1), image(1)]);
  assert.equal(sorted[0]['00200032'].Value[2], -1);
  assert.equal(measurementMm(3,4,[2,1]), Math.sqrt(73));
  assert.equal(windowPixel(-1024,40,400),0); assert.equal(windowPixel(1000,40,400),255);
  assert.throws(() => measurementMm(1,1,[0,1])); assert.throws(() => sortSlices([{}]));
});
test('Atomic persistence survives reload and refuses corrupt JSON', () => {
  const directory = mkdtempSync(join(tmpdir(),'radflow-test-')); const path = join(directory,'state.json');
  try {
    writeJsonAtomic(path,{uid:'2.25.123',accepted:12}); assert.deepEqual(readJson(path,()=>null),{uid:'2.25.123',accepted:12});
    writeFileSync(path, '{broken'); assert.throws(() => readJson(path,()=>null));
  }
  finally { rmSync(directory,{recursive:true,force:true}); }
});

test('MLLP transport timeout does not produce an application success and enters dead-letter queue', async () => {
  const sockets = new Set<net.Socket>();
  const peer = net.createServer(socket => { sockets.add(socket); socket.on('error',()=>{}); socket.on('close',()=>sockets.delete(socket)); });
  await new Promise<void>(resolve => peer.listen(0,'127.0.0.1',resolve));
  const address = peer.address() as net.AddressInfo;
  const engine = new Hl7MllpEngine(() => ({...DEFAULT_HL7_CONFIG,timeoutMs:50,maxRetries:1}));
  try {
    await assert.rejects(engine.sendMllp(buildAdtMessage({id:'TIMEOUT',issuer:'DEMO',name:'Test Person',dob:'1980-01-01',sex:'O'}),{port:address.port}),/timeout/);
    assert.equal(engine.deadLetters.length,1);
  } finally { for(const socket of sockets)socket.destroy();await new Promise<void>(resolve=>peer.close(()=>resolve())); }
});

test('HL7 builders leave deprecated ORC-7 empty and preserve IPC-9 station', async () => {
  const {buildProcedureScheduledMessage,validateHl7Message}=await import('./hl7Engine');
  const state=seed();const study={...state.studies[0],assignedDevice:'MR-01',scheduledAt:new Date().toISOString()};
  const message=parseHl7Message(buildProcedureScheduledMessage(study,state.patients[1]));
  assert.equal(message.segments.find(s=>s.name==='ORC')!.fields[6],'');
  assert.equal(message.segments.find(s=>s.name==='IPC')!.fields[8],'MR-01');
  assert.equal(validateHl7Message(buildAdtMessage(state.patients[0],'A08')).valid,true);
  assert.equal(validateHl7Message(buildAdtMessage(state.patients[0],'A08').replace('ADT_A08','ADT_A39')).valid,false);
});
