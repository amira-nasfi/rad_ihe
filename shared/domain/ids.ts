import type { Modality, Patient, Study } from './types';

/** UUID-derived DICOM UID (PS3.5 B.2): "2.25." + the 128-bit UUID as a decimal integer. */
export function newUid(): string {
  const hex = crypto.randomUUID().replace(/-/g, '');
  return `2.25.${BigInt(`0x${hex}`).toString()}`;
}

export const DEFAULT_ISSUER = 'RADFLOW';

export function deviceFor(modality: Modality): string {
  return `${modality}-01`;
}

/** Next unused number with the given prefix, for example ACC-1007. */
export function nextNumber(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let n = used.size + 1001;
  while (used.has(`${prefix}-${n}`)) n += 1;
  return `${prefix}-${n}`;
}

type Numbered = Pick<Study, 'accessionNumber' | 'placerOrderNumber' | 'fillerOrderNumber' | 'requestedProcedureId'>;

/** Fill in every SWF.b identifier a study needs, keeping any the caller already set. */
export function withIdentifiers<T extends Partial<Study> & Pick<Study, 'id'>>(study: T, existing: Study[]): T & Numbered & Pick<Study, 'studyInstanceUid'> {
  const accession = study.accessionNumber ?? nextNumber('ACC', existing.map((s) => s.accessionNumber));
  return {
    ...study,
    accessionNumber: accession,
    placerOrderNumber: study.placerOrderNumber ?? nextNumber('PLC', existing.map((s) => s.placerOrderNumber)),
    // IHE requires a single Placer Order to correspond to one and only one Filler Order.
    fillerOrderNumber: study.fillerOrderNumber ?? nextNumber('FIL', existing.map((s) => s.fillerOrderNumber)),
    requestedProcedureId: study.requestedProcedureId ?? `RP-${study.id}`,
    studyInstanceUid: study.studyInstanceUid ?? newUid(),
  };
}

export function patientName(patients: Patient[], id: string): string {
  return patients.find((p) => p.id === id)?.name ?? id;
}
