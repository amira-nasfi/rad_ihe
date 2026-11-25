/**
 * Generates and uploads synthetic DICOM instances to a running local Orthanc test PACS
 * (or the embedded RadFlow DIMSE SCP) so Phase 1 / Phase 2 can be verified quickly.
 *
 * Usage:
 *   npm run seed:orthanc
 */
import { seed } from '../shared/domain/seed';
import { DicomServiceHub, DEFAULT_DICOM_CONFIG } from '../server/dicomHub';

async function main() {
  const state = seed();
  const targetMode = process.env.PACS_TARGET === 'orthanc' ? 'orthanc' : 'internal';
  const cfg = {
    ...DEFAULT_DICOM_CONFIG,
    pacsTargetMode: targetMode as 'internal' | 'orthanc',
  };

  const hub = new DicomServiceHub({
    getState: () => state,
    getConfig: () => cfg,
  });

  if (targetMode === 'internal') {
    await hub.start(cfg.risPort);
  }

  try {
    console.log(`Seeding synthetic DICOM studies via DIMSE C-STORE (target=${targetMode})...`);
    for (const study of state.studies) {
      const patient = state.patients.find((p) => p.id === study.patientId);
      if (!patient) continue;
      const res = await hub.sendCStore(study, patient);
      console.log(`  [${res.ok ? 'OK' : 'FAIL'}] ${study.id} (${study.modality} ${study.examType}) -> SOPInstanceUID=${res.synthetic.sopInstanceUid}`);
    }
  } finally {
    hub.stop();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exitCode = 1;
});
