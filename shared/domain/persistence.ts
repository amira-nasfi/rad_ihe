import { completeStudy } from './seed';
import { DEFAULT_ISSUER } from './ids';
import type { Patient, State, Study } from './types';

const STATUSES = [
  'REQUESTED',
  'SCHEDULED',
  'IN_PROGRESS',
  'ACQUIRED',
  'STORED',
  'ARCHIVED',
  'CANCELLED',
  'DISCONTINUED',
  'REJECTED',
];
const MODALITIES = ['CT', 'MR', 'XR'];

/** Upgrade a version 1 (V0) state to version 2 by adding issuers and SWF.b identifiers. */
export function migrateV1(old: { patients: Patient[]; studies: Study[]; events: State['events']; mismatch: boolean; pacsFailure: boolean }): State {
  const patients = old.patients.map((p) => ({ ...p, issuer: p.issuer ?? DEFAULT_ISSUER }));
  const studies: Study[] = [];
  for (const s of old.studies) studies.push(completeStudy(s as Study, studies));
  return { version: 2, patients, studies, events: old.events, audits: [], mismatch: old.mismatch, pacsFailure: old.pacsFailure };
}

/** Parse persisted state. Invalid or unknown-version data falls back to `fallback()`. */
export function loadState(raw: string | null, fallback: () => State): State {
  try {
    const s = JSON.parse(raw || 'null');
    if (!s || (s.version !== 1 && s.version !== 2)) return fallback();
    const valid =
      Array.isArray(s.patients) &&
      Array.isArray(s.studies) &&
      Array.isArray(s.events) &&
      typeof s.mismatch === 'boolean' &&
      typeof s.pacsFailure === 'boolean' &&
      !s.patients.some((p: Patient) => !p.id || !p.name || !p.dob) &&
      !s.studies.some(
        (x: Study) =>
          !s.patients.some((p: Patient) => p.id === x.patientId) || !MODALITIES.includes(x.modality) || !STATUSES.includes(x.status),
      );
    if (!valid) return fallback();
    if (s.version === 1) return migrateV1(s);
    if (!Array.isArray(s.audits)) s.audits = [];
    return s as State;
  } catch {
    return fallback();
  }
}
