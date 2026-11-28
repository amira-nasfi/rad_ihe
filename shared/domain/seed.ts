import { DEFAULT_ISSUER, withIdentifiers } from './ids';
import type { Patient, State, Study } from './types';

const now = () => new Date().toISOString();

const patients = (): Patient[] => [
  { id: 'RAD-1001', issuer: DEFAULT_ISSUER, name: 'Alex Morgan', dob: '1988-04-12', sex: 'X' },
  { id: 'RAD-1002', issuer: DEFAULT_ISSUER, name: 'Camille Laurent', dob: '1975-08-21', sex: 'F' },
  { id: 'RAD-1003', issuer: DEFAULT_ISSUER, name: 'Sam Rivera', dob: '1996-02-16', sex: 'M' },
  { id: 'RAD-1004', issuer: DEFAULT_ISSUER, name: 'Noor Bennett', dob: '1962-11-03', sex: 'F' },
];

type SeedStudy = Pick<Study, 'id' | 'patientId' | 'modality' | 'examType' | 'priority' | 'status'> & Partial<Study>;

const seedStudies = (): SeedStudy[] => [
  { id: 'ST-2001', patientId: 'RAD-1002', modality: 'MR', examType: 'MR Knee', priority: 'ROUTINE', status: 'SCHEDULED', assignedDevice: 'MR-01', scheduledAt: now() },
  { id: 'ST-2002', patientId: 'RAD-1003', modality: 'XR', examType: 'Chest X-ray', priority: 'ROUTINE', status: 'REQUESTED' },
  { id: 'ST-2003', patientId: 'RAD-1004', modality: 'CT', examType: 'CT Abdomen', priority: 'URGENT', status: 'ARCHIVED', imageId: 'SYNTH-2003', acquiredAt: now() },
  { id: 'ST-2004', patientId: 'RAD-1002', modality: 'XR', examType: 'Wrist X-ray', priority: 'ROUTINE', status: 'ACQUIRED', assignedDevice: 'XR-01', imageId: 'SYNTH-2004', acquiredAt: now() },
  { id: 'ST-2005', patientId: 'RAD-1003', modality: 'MR', examType: 'MR Shoulder', priority: 'ROUTINE', status: 'IN_PROGRESS', assignedDevice: 'MR-01' },
];

/** Build a complete v2 study from a partial one, including its procedure-step records. */
export function completeStudy(partial: SeedStudy, existing: Study[]): Study {
  const base = withIdentifiers({ indication: 'Fictional teaching case', ...partial }, existing);
  const study: Study = { scheduledSteps: [], performedSteps: [], ...base } as Study;
  if (study.assignedDevice && study.scheduledSteps.length === 0 && study.status !== 'REQUESTED') {
    study.scheduledSteps = [
      {
        id: `SPS-${study.id}`,
        modality: study.modality,
        device: study.assignedDevice,
        scheduledAt: study.scheduledAt ?? now(),
        description: study.examType,
      },
    ];
  }
  if (study.performedSteps.length === 0 && ['IN_PROGRESS', 'ACQUIRED', 'STORED', 'ARCHIVED'].includes(study.status)) {
    const done = study.status !== 'IN_PROGRESS';
    study.performedSteps = [
      {
        uid: `${study.studyInstanceUid}.1`,
        scheduledStepId: `SPS-${study.id}`,
        status: done ? 'COMPLETED' : 'IN PROGRESS',
        startedAt: study.acquiredAt ?? now(),
        ...(done ? { endedAt: study.acquiredAt } : {}),
        instances: study.imageId ? [study.imageId] : [],
      },
    ];
  }
  return study;
}

export function seed(): State {
  const studies: Study[] = [];
  for (const s of seedStudies()) studies.push(completeStudy(s, studies));
  return { version: 2, patients: patients(), studies, events: [], audits: [], mismatch: false, pacsFailure: false };
}
