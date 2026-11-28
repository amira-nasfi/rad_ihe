import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transition, loadState, seed, type State } from './index.ts';

const find = (s: State, id: string) => s.studies.find((x) => x.id === id)!;
const order = (id: string, patientId: string) => ({ id, patientId, modality: 'CT' as const, examType: 'CT Head', indication: 'Teaching only', priority: 'ROUTINE' as const });

test('manual and guided domain path registers, orders, schedules, acquires, archives and retrieves', () => {
  let s = seed();
  const original = structuredClone(s);
  s = transition(s, { type: 'register', patient: { id: 'RAD-TEST', name: 'Fictional Test', dob: '2000-01-01', sex: 'X' } });
  s = transition(s, { type: 'order', study: order('ST-TEST', 'RAD-TEST') });
  s = transition(s, { type: 'schedule', id: 'ST-TEST', device: 'CT-01', at: new Date().toISOString() });
  s = transition(s, { type: 'query', device: 'CT-01' });
  assert.match(s.events[0].payload, /ST-TEST/);
  s = transition(s, { type: 'start', id: 'ST-TEST' });
  s = transition(s, { type: 'complete', id: 'ST-TEST' });
  assert.ok(find(s, 'ST-TEST').imageId);
  s = transition(s, { type: 'archive', id: 'ST-TEST' });
  s = transition(s, { type: 'view', id: 'ST-TEST' });
  assert.equal(find(s, 'ST-TEST').status, 'ARCHIVED');
  assert.equal(s.events.length, 8);
  assert.ok(s.events.every((e) => JSON.parse(e.payload).simulated));
  assert.equal(original.studies.some((x) => x.id === 'ST-TEST'), false);
  assert.equal(original.patients.length, 4);
  assert.equal(original.studies.length, 5);
  assert.equal(original.events.length, 0);
});

test('identity failure blocks acquisition and resolve then retry continues', () => {
  let s = seed();
  s = transition(s, { type: 'inject', kind: 'mismatch', value: true });
  s = transition(s, { type: 'start', id: 'ST-2001' });
  assert.equal(find(s, 'ST-2001').status, 'SCHEDULED');
  assert.equal(s.events[0].status, 'FAILED');
  s = transition(s, { type: 'inject', kind: 'mismatch', value: false });
  assert.ok(s.events[0].resolved);
  s = transition(s, { type: 'start', id: 'ST-2001' });
  assert.equal(find(s, 'ST-2001').status, 'IN_PROGRESS');
});

test('PACS failure retains acquired image; resolve and retry archives', () => {
  let s = seed();
  s = transition(s, { type: 'inject', kind: 'pacsFailure', value: true });
  s = transition(s, { type: 'archive', id: 'ST-2004' });
  assert.equal(find(s, 'ST-2004').status, 'ACQUIRED');
  assert.equal(s.events[0].status, 'FAILED');
  s = transition(s, { type: 'inject', kind: 'pacsFailure', value: false });
  s = transition(s, { type: 'archive', id: 'ST-2004' });
  assert.equal(find(s, 'ST-2004').status, 'ARCHIVED');
  assert.equal(s.events.filter((e) => e.status === 'FAILED' && !e.resolved).length, 0);
});

test('invalid transitions, wrong device, duplicate identity are rejected', () => {
  const s = seed();
  assert.throws(() => transition(s, { type: 'complete', id: 'ST-2002' }));
  assert.throws(() => transition(s, { type: 'schedule', id: 'ST-2002', device: 'CT-01', at: new Date().toISOString() }));
  assert.throws(() => transition(s, { type: 'register', patient: s.patients[0] }));
  assert.throws(() => transition(s, { type: 'view', id: 'ST-2002' }));
});

test('stale, malformed storage resets; valid storage round-trips', () => {
  assert.equal(loadState('{broken', seed).patients.length, 4);
  assert.equal(loadState('{"version":0}', seed).studies.length, 5);
  const s = seed();
  assert.deepEqual(loadState(JSON.stringify(s), seed), s);
});

test('every study carries SWF.b identifiers and unique accession, order and study UIDs', () => {
  let s = seed();
  s = transition(s, { type: 'order', study: order('ST-NEW', 'RAD-1001') });
  for (const key of ['accessionNumber', 'placerOrderNumber', 'fillerOrderNumber', 'studyInstanceUid'] as const) {
    const values = s.studies.map((x) => x[key]);
    assert.ok(values.every(Boolean), `${key} present`);
    assert.equal(new Set(values).size, values.length, `${key} unique`);
  }
  assert.match(find(s, 'ST-NEW').studyInstanceUid, /^2\.25\.\d+$/);
});

test('procedure steps are recorded: scheduled step on schedule, performed step on start and complete', () => {
  let s = seed();
  s = transition(s, { type: 'schedule', id: 'ST-2002', device: 'XR-01', at: new Date().toISOString() });
  assert.equal(find(s, 'ST-2002').scheduledSteps.length, 1);
  s = transition(s, { type: 'start', id: 'ST-2002' });
  assert.equal(find(s, 'ST-2002').performedSteps[0].status, 'IN PROGRESS');
  s = transition(s, { type: 'complete', id: 'ST-2002' });
  const pps = find(s, 'ST-2002').performedSteps[0];
  assert.equal(pps.status, 'COMPLETED');
  assert.deepEqual(pps.instances, ['SYNTH-ST-2002']);
});

test('events name the IHE transaction; RAD-4 goes to the Image Manager and MPPS to the PPS Manager', () => {
  let s = seed();
  s = transition(s, { type: 'schedule', id: 'ST-2002', device: 'XR-01', at: new Date().toISOString() });
  assert.equal(s.events[0].transaction, 'RAD-4');
  assert.equal(s.events[0].actorTo, 'Image Manager');
  s = transition(s, { type: 'start', id: 'ST-2002' });
  assert.equal(s.events[0].transaction, 'RAD-6');
  assert.equal(s.events[0].actorTo, 'PPS Manager');
});

test('network metadata marks events as real traffic and carries the raw message', () => {
  const s = transition(seed(), { type: 'query', device: 'MR-01', meta: { mode: 'network', raw: '(C-FIND dump)', remote: 'MODALITY@127.0.0.1' } });
  assert.equal(s.events[0].mode, 'network');
  assert.equal(s.events[0].raw, '(C-FIND dump)');
  assert.equal(JSON.parse(s.events[0].payload).simulated, false);
});

test('two-step store (RAD-8) and storage commitment (RAD-10) transitions ACQUIRED -> STORED -> ARCHIVED', () => {
  let s = seed();
  s = transition(s, { type: 'store', id: 'ST-2004' });
  assert.equal(find(s, 'ST-2004').status, 'STORED');
  assert.equal(s.events[0].transaction, 'RAD-8');
  s = transition(s, { type: 'commit', id: 'ST-2004' });
  assert.equal(find(s, 'ST-2004').status, 'ARCHIVED');
  assert.equal(s.events[0].transaction, 'RAD-10');
});

test('a version 1 (V0) state migrates to version 2 with identifiers and issuers', () => {

  const v2 = seed();
  const v1 = {
    version: 1,
    patients: v2.patients.map(({ issuer: _i, ...p }) => p),
    studies: v2.studies.map((x) => ({
      id: x.id, patientId: x.patientId, modality: x.modality, examType: x.examType, indication: x.indication,
      priority: x.priority, status: x.status, assignedDevice: x.assignedDevice, scheduledAt: x.scheduledAt,
      imageId: x.imageId, acquiredAt: x.acquiredAt,
    })),
    events: [], mismatch: false, pacsFailure: false,
  };
  const migrated = loadState(JSON.stringify(v1), seed);
  assert.equal(migrated.version, 2);
  assert.ok(migrated.patients.every((p) => p.issuer === 'RADFLOW'));
  assert.ok(migrated.studies.every((x) => x.accessionNumber && x.studyInstanceUid));
  assert.equal(migrated.studies.find((x) => x.id === 'ST-2003')?.performedSteps[0].status, 'COMPLETED');
});

test('Phase 5 & 6 domain workflows: trauma registration, PIR/PAM patient merge, order cancel, MPPS discontinue, reschedule, IOCM reject, and ATNA audit trail', () => {
  let s = seed();
  s = transition(s, { type: 'registerTrauma', tempId: 'TRAUMA-101', alias: 'UNIDENTIFIED TRAUMA #1' });
  assert.ok(s.patients.find((p) => p.id === 'TRAUMA-101')?.temporary);

  s = transition(s, { type: 'order', study: order('ST-TRAUMA', 'TRAUMA-101'), steps: ['CT Head Trauma', 'CT C-Spine'] });
  assert.equal(find(s, 'ST-TRAUMA').scheduledSteps.length, 2);
  s = transition(s, { type: 'schedule', id: 'ST-TRAUMA', device: 'CT-01', at: new Date().toISOString() });

  s = transition(s, { type: 'start', id: 'ST-TRAUMA' });
  s = transition(s, { type: 'discontinue', id: 'ST-TRAUMA', reason: 'Patient unstable on table' });
  assert.equal(find(s, 'ST-TRAUMA').status, 'DISCONTINUED');
  assert.equal(find(s, 'ST-TRAUMA').performedSteps[0].status, 'DISCONTINUED');

  s = transition(s, { type: 'reschedule', id: 'ST-TRAUMA', device: 'CT-01', at: new Date().toISOString() });
  assert.equal(find(s, 'ST-TRAUMA').status, 'SCHEDULED');

  s = transition(s, { type: 'mergePatients', survivingId: 'RAD-1001', subsumedId: 'TRAUMA-101' });
  assert.equal(find(s, 'ST-TRAUMA').patientId, 'RAD-1001');
  assert.equal(s.patients.find((p) => p.id === 'TRAUMA-101')?.mergedInto, 'RAD-1001');

  s = transition(s, { type: 'cancelOrder', id: 'ST-TRAUMA', reason: 'Duplicate order after merge' });
  assert.equal(find(s, 'ST-TRAUMA').status, 'CANCELLED');

  s = transition(s, {
    type: 'rejectImage',
    id: 'ST-2003',
    reasonCode: '113001',
    reasonTitle: 'Rejected for Quality Reasons',
    comment: 'Motion artifact',
  });
  assert.equal(find(s, 'ST-2003').status, 'REJECTED');
  assert.ok(find(s, 'ST-2003').rejection?.kosSopInstanceUid);

  assert.ok((s.audits?.length ?? 0) >= 8);
  assert.match(s.audits![0].syslogXml, /<AuditMessage>/);
});
