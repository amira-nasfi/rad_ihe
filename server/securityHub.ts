import crypto from 'node:crypto';
import type { AtnaAuditRecord, Patient, State, Study } from '../shared/domain/types';
import { generateSyntheticPixels } from './syntheticDicom';

export type IuaUserSession = {
  sub: string;
  name: string;
  role: 'ALL' | 'ADT' | 'ORDER_PLACER' | 'DSS_OF' | 'MODALITY' | 'PACS_DISPLAY';
  scope: string;
  iat: number;
  exp: number;
};

export type SecurityConfig = {
  /** IHE CT (ITI-1): Configured NTP time server & synchronization state */
  ntpServer: string;
  clockSkewMs: number;
  lastSyncedAt: string;
  /** IHE ATNA (ITI-19 / ITI-20): Secure transport & audit repository configuration */
  tlsMode: 'BCP195_TLS_1_3_SIMULATED' | 'NO_SECURE_TRANSPORT';
  auditTransport: 'ATX_TLS_SYSLOG' | 'ATX_FHIR_REST';
  auditRetentionDays: number;
  /** IHE IUA (ITI-71 / ITI-72 / ITI-102 / ITI-103): OAuth 2.0 / JWT enforcement */
  enforceIuaTokens: boolean;
  issuerUrl: string;
};

export const DEFAULT_SECURITY_CONFIG: SecurityConfig = {
  ntpServer: 'pool.ntp.org (ITI-1 Time Server)',
  clockSkewMs: 3,
  lastSyncedAt: new Date().toISOString(),
  tlsMode: 'BCP195_TLS_1_3_SIMULATED',
  auditTransport: 'ATX_TLS_SYSLOG',
  auditRetentionDays: 365,
  enforceIuaTokens: false,
  issuerUrl: 'http://127.0.0.1:3001/api/iua',
};

const JWT_SECRET = process.env.RADFLOW_JWT_SECRET || crypto.randomBytes(32).toString('hex');

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

/**
 * Signs an IHE IUA (ITI-71) JWT Access Token using HMAC-SHA256.
 */
export function signIuaJwt(payload: IuaUserSession): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'at+jwt', kid: 'radflow-iua-key-1' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

/**
 * Verifies and introspects an IHE IUA (ITI-72 / ITI-102) JWT Access Token.
 */
export function verifyIuaJwt(token: string): { active: boolean; session?: IuaUserSession; error?: string } {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return { active: false, error: 'Malformed JWT' };
    const [header, body, sig] = parts;
    const expected = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
    if (sig !== expected) return { active: false, error: 'Invalid JWT signature' };
    const session = JSON.parse(base64UrlDecode(body)) as IuaUserSession;
    const nowSec = Math.floor(Date.now() / 1000);
    if (session.exp < nowSec) return { active: false, error: 'Token expired' };
    return { active: true, session };
  } catch (err) {
    return { active: false, error: (err as Error).message };
  }
}

/**
 * Converts an AtnaAuditRecord into a HL7 FHIR R4 `AuditEvent` resource (RESTful ATNA option).
 */
export function toFhirAuditEvent(rec: AtnaAuditRecord): Record<string, unknown> {
  return {
    resourceType: 'AuditEvent',
    id: rec.id,
    type: {
      system: 'http://dicom.nema.org/resources/ontology/DCM',
      code: rec.eventIdCode,
      display: rec.eventIdDisplay,
    },
    subtype: rec.transaction
      ? [
          {
            system: 'urn:ihe:event-type-code',
            code: rec.transaction,
            display: rec.eventIdDisplay,
          },
        ]
      : [],
    action: rec.actionCode,
    recorded: rec.timestamp,
    outcome: rec.outcome,
    agent: [
      {
        who: { identifier: { value: rec.userId } },
        role: [{ text: rec.userRole }],
        requestor: true,
        network: { address: '127.0.0.1', type: '2' },
      },
    ],
    source: {
      site: 'RADFLOW_TEACHING_HOSP',
      observer: { display: rec.sourceNode },
    },
    entity: [
      ...(rec.patientId
        ? [
            {
              what: { identifier: { value: rec.patientId } },
              type: { system: 'http://terminology.hl7.org/CodeSystem/audit-entity-type', code: '1', display: 'Person' },
            },
          ]
        : []),
      ...(rec.studyInstanceUid
        ? [
            {
              what: { identifier: { value: rec.studyInstanceUid } },
              type: { system: 'http://terminology.hl7.org/CodeSystem/audit-entity-type', code: '2', display: 'System Object' },
            },
          ]
        : []),
    ],
  };
}

/**
 * Converts a Study + Patient into a DICOMweb QIDO-RS JSON study match object (IHE WIA profile).
 */
export function toDicomWebQidoStudy(study: Study, patient?: Patient): Record<string, unknown> {
  const dt = (study.acquiredAt ?? study.scheduledAt ?? new Date().toISOString()).slice(0, 10).replace(/-/g, '');
  const tm = (study.acquiredAt ?? study.scheduledAt ?? new Date().toISOString()).slice(11, 19).replace(/:/g, '');
  return {
    '00080005': { vr: 'CS', Value: ['ISO_IR 192'] },
    '00080020': { vr: 'DA', Value: [dt] },
    '00080030': { vr: 'TM', Value: [tm] },
    '00080050': { vr: 'SH', Value: [study.accessionNumber] },
    '00080061': { vr: 'CS', Value: [study.modality] },
    '00081030': { vr: 'LO', Value: [study.examType] },
    '00100010': { vr: 'PN', Value: [{ Alphabetic: (patient?.name ?? study.patientId).replace(/\s+/g, '^') }] },
    '00100020': { vr: 'LO', Value: [study.patientId] },
    '00100021': { vr: 'LO', Value: [patient?.issuer ?? 'RADFLOW'] },
    '00100030': { vr: 'DA', Value: [(patient?.dob ?? '1988-04-12').replace(/-/g, '')] },
    '00100040': { vr: 'CS', Value: [patient?.sex ?? 'O'] },
    '0020000D': { vr: 'UI', Value: [study.studyInstanceUid] },
    '00200010': { vr: 'SH', Value: [study.id] },
    '00201206': { vr: 'IS', Value: [1] },
    '00201208': { vr: 'IS', Value: [9] },
  };
}

/**
 * Builds a WADO-RS JSON metadata + synthetic 16-bit slice response for a study (IHE WIA profile).
 */
export function buildDicomWebWadoStudy(study: Study, patient?: Patient, sliceIndex = 4): Record<string, unknown> {
  const pixels = generateSyntheticPixels(study.modality, 64, 64, sliceIndex);
  return {
    profile: 'IHE Web-based Image Access (WIA) — WADO-RS RetrieveStudy',
    studyInstanceUid: study.studyInstanceUid,
    seriesInstanceUid: `${study.studyInstanceUid}.10`,
    sopInstanceUid: `${study.studyInstanceUid}.10.${sliceIndex}`,
    modality: study.modality,
    rows: 64,
    cols: 64,
    bitsAllocated: 16,
    photometricInterpretation: 'MONOCHROME2',
    metadata: toDicomWebQidoStudy(study, patient),
    pixelSample16Bit: Array.from(pixels.slice(0, 32)),
  };
}

/**
 * Executes IHE PIX Query [ITI-9] and IHE PDQ Patient Demographics Query [ITI-21] against current state.
 */
export function queryPixPdq(
  state: State,
  params: { patientId?: string; name?: string; dob?: string; issuer?: string },
): { profile: 'PIX [ITI-9]' | 'PDQ [ITI-21]'; matches: Patient[] } {
  const isPix = Boolean(params.patientId && !params.name && !params.dob);
  const matches = state.patients.filter((p) => {
    if (params.patientId && p.id !== params.patientId && !p.otherIds?.some((o) => o.id === params.patientId)) {
      return false;
    }
    if (params.issuer && p.issuer.toLowerCase() !== params.issuer.toLowerCase()) return false;
    if (params.name && !p.name.toLowerCase().includes(params.name.toLowerCase())) return false;
    if (params.dob && p.dob !== params.dob) return false;
    return true;
  });
  return {
    profile: isPix ? 'PIX [ITI-9]' : 'PDQ [ITI-21]',
    matches,
  };
}
