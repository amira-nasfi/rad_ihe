import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRadFlowServer } from './index';
import { validateHl7Message, buildAdtMessage, buildAdtMergeMessage } from './hl7Engine';
import { newUid } from '../shared/domain/ids';

test('Phase 2 & 3 integration: real DIMSE (C-ECHO, MWL, MPPS, C-STORE, Storage Commitment) and HL7 v2.5.1 MLLP engine', async () => {
  const ctx = await createRadFlowServer({ dicomPort: 11404, hl7Port: 13575 });
  try {
    // 1. Real DICOM C-ECHO Verification
    const echo = await ctx.dicomHub.sendCEcho();
    assert.equal(echo.ok, true, 'C-ECHO should succeed');
    assert.match(echo.raw, /DIMSE C-ECHO/);

    // 2. Real HL7 v2.5.1 MLLP RAD-1 Patient Registration via Fastify API
    const regRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/actions',
      payload: {
        type: 'register',
        patient: { id: 'RAD-NET1', name: 'Elena Vance', dob: '1985-06-15', sex: 'F' },
      },
    });
    assert.equal(regRes.statusCode, 200);
    let state = regRes.json();
    assert.equal(state.events[0].mode, 'network');
    assert.equal(state.events[0].protocol, 'HL7 v2.5.1');
    assert.equal(state.events[0].transaction, 'RAD-1');
    assert.match(state.events[0].raw, /MSH\|\^~\\&\|RADFLOW_ADT/);
    assert.match(state.events[0].raw, /MSA\|AA\|/);

    // 3. Real HL7 v2.5.1 MLLP RAD-2 Placer Order + RAD-3 Filler Order confirmation
    const ordRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/actions',
      payload: {
        type: 'order',
        study: {
          id: 'ST-NET1',
          patientId: 'RAD-NET1',
          modality: 'CT',
          examType: 'CT Chest',
          indication: 'Synthetic network test',
          priority: 'URGENT',
        },
      },
    });
    assert.equal(ordRes.statusCode, 200);
    state = ordRes.json();
    assert.equal(state.events[0].transaction, 'RAD-2');
    assert.match(state.events[0].raw, /OMG\^O19\^OMG_O19/);

    // 4. Real HL7 v2.5.1 MLLP RAD-4 Procedure Scheduled (DSS/OF -> Image Manager)
    const schRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/actions',
      payload: {
        type: 'schedule',
        id: 'ST-NET1',
        device: 'CT-01',
        at: new Date().toISOString(),
      },
    });
    assert.equal(schRes.statusCode, 200);
    state = schRes.json();
    assert.equal(state.events[0].transaction, 'RAD-4');
    assert.equal(state.events[0].actorTo, 'Image Manager');
    assert.match(state.events[0].raw, /OMI\^O23\^OMI_O23/);
    assert.match(state.events[0].raw, /IPC\|/);

    // 5. Real DICOM MWL C-FIND [RAD-5] (Broad & Patient-Based options)
    const mwlBroad = await ctx.dicomHub.queryModalityWorklist({ device: 'CT-01' });
    assert.equal(mwlBroad.queryType, 'BROAD');
    assert.equal(mwlBroad.matches.length, 1);
    assert.equal(mwlBroad.matches[0].PatientID, 'RAD-NET1');

    const mwlPatient = await ctx.dicomHub.queryModalityWorklist({ device: 'CT-01', patientId: 'RAD-NET1' });
    assert.equal(mwlPatient.queryType, 'PATIENT_BASED');
    assert.equal(mwlPatient.matches.length, 1);

    // 6. Real DICOM MPPS N-CREATE [RAD-6] and N-SET [RAD-7]
    const startRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/actions',
      payload: { type: 'start', id: 'ST-NET1' },
    });
    assert.equal(startRes.statusCode, 200);
    state = startRes.json();
    assert.equal(state.events[0].transaction, 'RAD-6');
    assert.match(state.events[0].raw, /N-CREATE-RQ \[RAD-6 MPPS IN PROGRESS\]/);

    const compRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/actions',
      payload: { type: 'complete', id: 'ST-NET1' },
    });
    assert.equal(compRes.statusCode, 200);
    state = compRes.json();
    assert.equal(state.events[0].transaction, 'RAD-7');
    assert.match(state.events[0].raw, /N-SET-RQ \[RAD-7 MPPS COMPLETED\]/);

    // 7. Real DICOM C-STORE [RAD-8] followed by Storage Commitment [RAD-10]
    const storeRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/actions',
      payload: { type: 'store', id: 'ST-NET1' },
    });
    assert.equal(storeRes.statusCode, 200);
    state = storeRes.json();
    assert.equal(state.studies.find((s: { id: string }) => s.id === 'ST-NET1').status, 'STORED');
    assert.equal(ctx.dicomHub.storedObjects.size, 1);

    const commitRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/actions',
      payload: { type: 'commit', id: 'ST-NET1' },
    });
    assert.equal(commitRes.statusCode, 200);
    state = commitRes.json();
    assert.equal(state.studies.find((s: { id: string }) => s.id === 'ST-NET1').status, 'ARCHIVED');
    assert.equal(state.events[0].transaction, 'RAD-10');
    assert.match(state.events[0].raw, /N-EVENT-REPORT-RQ/);
    const storedItem = [...ctx.dicomHub.storedObjects.values()][0];
    assert.equal(storedItem.committed, true);
  } finally {
    await ctx.stopAll();
  }
});

test('HL7 v2.5.1 validator accepts valid ADT/Merge messages and returns AE/AR for malformed payloads', () => {
  const validAdt = buildAdtMessage({ id: 'RAD-1001', issuer: 'RADFLOW', name: 'Alex Morgan', dob: '1988-04-12', sex: 'O' }, 'A04');
  const res1 = validateHl7Message(validAdt);
  assert.equal(res1.valid, true);
  assert.equal(res1.ackCode, 'AA');

  const validMerge = buildAdtMergeMessage({ id: 'RAD-1001', issuer: 'RADFLOW', name: 'Alex Morgan', dob: '1988-04-12', sex: 'O' }, 'RAD-TEMP');
  const resMerge = validateHl7Message(validMerge);
  assert.equal(resMerge.valid, true);

  const badHeader = validateHl7Message('NOT_AN_MSH|123');
  assert.equal(badHeader.valid, false);
  assert.equal(badHeader.ackCode, 'AR');

  const badVersion = validateHl7Message('MSH|^~\\&|A|B|C|D|20260101120000||ADT^A04|CTRL1|P|2.2\rEVN|A04|20260101120000\rPID|1||RAD-1^^^RADFLOW||DOE^JOHN');
  assert.equal(badVersion.valid, false);
  assert.equal(badVersion.ackCode, 'AE');
});

test('Archive responder reports partial Storage Commitment and business state remains STORED', async () => {
  const context = await createRadFlowServer({dicomPort:11412,hl7Port:14580});
  try {
    const stored = await context.app.inject({method:'POST',url:'/api/actions',payload:{type:'store',id:'ST-2004'}});
    assert.equal(stored.statusCode,200);
    const study=context.getState().studies.find(s=>s.id==='ST-2004')!;
    const instance=[...context.dicomHub.storedObjects.values()].find(i=>i.studyInstanceUid===study.studyInstanceUid)!;
    const missing=newUid();
    const result=await context.dicomHub.sendStorageCommitment(study,instance.sopClassUid,instance.sopInstanceUid,[
      {sopClassUid:instance.sopClassUid,sopInstanceUid:instance.sopInstanceUid},
      {sopClassUid:instance.sopClassUid,sopInstanceUid:missing},
    ]);
    assert.equal(result.ok,false);assert.match(result.raw,/FailedSOPSequence/);assert.ok(result.raw.includes(missing));
    assert.equal(context.getState().studies.find(s=>s.id===study.id)!.status,'STORED');
  } finally {await context.stopAll();}
});

test('Phase 5 & 6 server integration: Study Root C-FIND (RAD-11/14), IOCM KOS C-STORE (RAD-66), WIA DICOMweb (QIDO/WADO), PIX/PDQ, CT [ITI-1], ATNA [ITI-20], and IUA [ITI-71/102]', async () => {
  const ctx = await createRadFlowServer({ dicomPort: 11408, hl7Port: 13579 });
  try {
    // 1. IHE IUA [ITI-71] Get Access Token & [ITI-102] Introspect Token
    const tokRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/iua/token',
      payload: { username: 'dr.vance@radflow.local', role: 'ALL' },
    });
    assert.equal(tokRes.statusCode, 200);
    const { access_token } = tokRes.json();
    assert.ok(access_token);

    const introRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/iua/introspect',
      payload: { token: access_token },
    });
    assert.equal(introRes.json().active, true);

    // 2. IHE CT [ITI-1] Maintain Time sync
    const ctRes = await ctx.app.inject({ method: 'POST', url: '/api/security/ct/sync' });
    assert.equal(ctRes.json().educational, true);
    assert.equal(ctRes.json().ntpExecuted, false);

    // 3. RAD-11 Image Availability Query via real Study Root C-FIND
    const availRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/actions',
      headers: { authorization: `Bearer ${access_token}` },
      payload: { type: 'availabilityQuery', id: 'ST-2003' },
    });
    assert.equal(availRes.statusCode, 200);
    assert.equal(availRes.json().events[0].transaction, 'RAD-11');

    // 4. IHE WIA DICOMweb QIDO-RS (/api/dicomweb/studies) & WADO-RS (/api/dicomweb/studies/ST-2003)
    const qidoRes = await ctx.app.inject({ method: 'GET', url: '/api/dicomweb/studies' });
    assert.equal(qidoRes.statusCode, 503, 'Internal lab must not masquerade as Orthanc QIDO-RS');

    const wadoRes = await ctx.app.inject({ method: 'GET', url: '/api/dicomweb/studies/ST-2003' });
    assert.equal(wadoRes.statusCode, 503, 'No JSON pixel sample may be presented as WADO-RS');

    // 5. IHE PIX / PDQ [ITI-9 / ITI-21]
    const pdqRes = await ctx.app.inject({ method: 'GET', url: '/api/iti/pix-pdq?name=Alex' });
    assert.equal(pdqRes.json().matches.length, 1);

    // 6. IHE IOCM [RAD-66] Key Object Selection Rejection over DIMSE C-STORE
    const rejRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/actions',
      headers: { authorization: `Bearer ${access_token}` },
      payload: {
        type: 'rejectImage',
        id: 'ST-2003',
        reasonCode: '113001',
        reasonTitle: 'Rejected for Quality Reasons',
        comment: 'Severe motion artifact',
      },
    });
    assert.equal(rejRes.statusCode, 200);
    assert.equal(rejRes.json().events[0].transaction, 'RAD-66');

    // 7. IHE ATNA [ITI-20] Audit Repository & FHIR AuditEvent Bundle
    const fhirAudit = await ctx.app.inject({ method: 'GET', url: '/api/fhir/AuditEvent' });
    assert.equal(fhirAudit.statusCode, 200);
    assert.equal(fhirAudit.json().resourceType, 'Bundle');
    assert.ok(fhirAudit.json().total >= 2);
  } finally {
    await ctx.stopAll();
  }
});
