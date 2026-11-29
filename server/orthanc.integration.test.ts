import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRadFlowServer } from './index';
import { DEFAULT_DICOM_CONFIG } from './dicomHub';
import { orthancRequest } from './orthanc';
import { newUid } from '../shared/domain/ids';
import { seed } from '../shared/domain';

const enabled = process.env.RADFLOW_TEST_ORTHANC === '1';
test('Real Orthanc missing-instance Storage Commitment fails and callback comes from archive', {skip: !enabled}, async () => {
  // Standard callback port is configured in orthanc.json; stop the regular backend for this test.
  await orthancRequest(DEFAULT_DICOM_CONFIG,'/system');
  const context=await createRadFlowServer({orthanc:true,dicomPort:10404,hl7Port:14575});
  try {
    const study=seed().studies[0];
    const result=await context.dicomHub.sendStorageCommitment(study,'1.2.840.10008.5.1.4.1.1.2',newUid());
    assert.equal(result.ok,false);assert.match(result.raw,/FailedSOPSequence/);assert.match(result.raw,/N-EVENT-REPORT/);
  } finally {await context.stopAll();}
});
