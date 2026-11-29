import { join } from 'node:path';
import { readJson, writeJsonAtomic } from './stateStore';
import { applyInboundHl7 } from './inboundHl7';
import { orthancRequest, archiveInstances } from './orthanc';
import { listSeries, dicomDataRoot } from './realDicom';
import { attachSeries, getPrepared, transferSeries, commitSeries } from './seriesTransfer';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { seed, transition, type Action, type ActionMeta, type State } from '../shared/domain';
import { DicomServiceHub, DEFAULT_DICOM_CONFIG, type DicomNetworkConfig } from './dicomHub';
import {
  Hl7MllpEngine,
  DEFAULT_HL7_CONFIG,
  buildAdtMessage,
  buildAdtMergeMessage,
  buildOrderMessage,
  buildProcedureScheduledMessage,
  validateHl7Message,
  parseHl7Message,
  type Hl7Config,
} from './hl7Engine';
import {
  DEFAULT_SECURITY_CONFIG,
  buildDicomWebWadoStudy,
  queryPixPdq,
  signIuaJwt,
  toDicomWebQidoStudy,
  toFhirAuditEvent,
  verifyIuaJwt,
  type IuaUserSession,
  type SecurityConfig,
} from './securityHub';

export type ServerRuntimeOptions = {
  dicomPort?: number;
  hl7Port?: number;
  dataDirectory?: string;
  orthanc?: boolean;
};

export type RadFlowServerContext = {
  app: FastifyInstance;
  dicomHub: DicomServiceHub;
  hl7Engine: Hl7MllpEngine;
  getState: () => State;
  getDicomConfig: () => DicomNetworkConfig;
  getHl7Config: () => Hl7Config;
  getSecurityConfig: () => SecurityConfig;
  stopAll: () => Promise<void>;
};

export async function createRadFlowServer(opts?: ServerRuntimeOptions): Promise<RadFlowServerContext> {
  const snapshotPath = opts?.dataDirectory ? join(opts.dataDirectory, 'state.json') : undefined;
  const snapshot = snapshotPath ? readJson<{ state: State; stored: any[]; mpps: Array<[string, Record<string, unknown>]> } | null>(snapshotPath, () => null) : null;
  let state: State = snapshot?.state ?? seed();
  if (!snapshot && opts?.orthanc) { state.studies = []; state.events = []; state.audits = []; }
  let dicomConfig: DicomNetworkConfig = {
    ...DEFAULT_DICOM_CONFIG,
    ...(opts?.orthanc ? { pacsTargetMode: 'orthanc' as const } : {}),
    ...(opts?.dicomPort ? { risPort: opts.dicomPort, pacsPort: opts.dicomPort } : {}),
  };
  let hl7Config: Hl7Config = {
    ...DEFAULT_HL7_CONFIG,
    ...(opts?.hl7Port ? { port: opts.hl7Port } : {}),
  };
  let securityConfig: SecurityConfig = { ...DEFAULT_SECURITY_CONFIG };

  const sseClients = new Set<(data: string) => void>();
  const broadcastState = () => {
    if (snapshotPath) writeJsonAtomic(snapshotPath, { state, stored: [...dicomHub.storedObjects.values()], mpps: [...dicomHub.mppsInstances.entries()] });
    const payload = JSON.stringify({ type: 'state', state });
    for (const send of sseClients) {
      send(payload);
    }
  };

  const dicomHub = new DicomServiceHub({
    getState: () => state,
    getConfig: () => dicomConfig,
  });

  for (const object of snapshot?.stored ?? []) dicomHub.storedObjects.set(object.sopInstanceUid, object);
  for (const [uid, object] of snapshot?.mpps ?? []) dicomHub.mppsInstances.set(uid, object);
  const internalHl7Controls = new Set<string>();
  const actorInboxes: Record<string, Record<string, unknown>> = {};
  const receiveHl7 = (message: ReturnType<typeof parseHl7Message>) => {
    if (!internalHl7Controls.has(message.controlId)) {
      if (dicomConfig.pacsTargetMode === 'orthanc' && /^ADT\^A(08|40)/.test(message.messageType) &&
          state.studies.some(s => ['ACQUIRED', 'STORED', 'ARCHIVED'].includes(s.status))) {
        throw new Error('PACS identity reconciliation requires an external service; local-only change blocked.');
      }
      state = applyInboundHl7(state, message);
    }
    actorInboxes[message.receivingApp] ??= {};
    actorInboxes[message.receivingApp][message.controlId] = { receivedAt: new Date().toISOString(),
      patientIdentifier: message.segments.find(s => s.name === 'PID')?.fields[2],
      order: message.segments.find(s => s.name === 'ORC')?.fields,
      imaging: message.segments.find(s => s.name === 'IPC')?.fields, raw: message.raw };
    broadcastState();
  };
  const receiptHl7 = (raw: string, ack: string, code: 'AA' | 'AE' | 'AR') => {
    const message = parseHl7Message(raw);
    const trigger = message.messageType.split('^')[1];
    const transaction = trigger === 'A04' ? 'RAD-1' : trigger === 'A08' || trigger === 'A40' ? 'RAD-12' :
      trigger === 'O23' ? (message.segments.find(s => s.name === 'ORC')?.fields[0] === 'XO' ? 'RAD-13' : 'RAD-4') :
      message.receivingApp === 'RADFLOW_OP' ? 'RAD-3' : 'RAD-2';
    state.events.unshift({ id: crypto.randomUUID(), timestamp: new Date().toISOString(), actorFrom: message.sendingApp || 'External HL7 client',
      actorTo: message.receivingApp || 'MLLP receiver', operation: 'MLLP received / application ACK ' + code,
      protocol: 'HL7 v2.5.1', transaction, status: code === 'AA' ? 'SUCCESS' : 'FAILED', mode: 'network',
      raw: raw.replace(/\r/g, '\n') + '\n--- Application response ---\n' + ack.replace(/\r/g, '\n'),
      correlationId: message.controlId, payload: JSON.stringify({controlId:message.controlId,ackCode:code,receiver:message.receivingApp}) });
    broadcastState();
  };
  const hl7Engine = new Hl7MllpEngine(() => hl7Config, receiveHl7, receiptHl7);
  const orderPlacerEngine = new Hl7MllpEngine(() => ({...hl7Config, port: hl7Config.port + 1}), receiveHl7, receiptHl7);
  const imageManagerEngine = new Hl7MllpEngine(() => ({...hl7Config, port: hl7Config.port + 2}), receiveHl7, receiptHl7);
  async function sendHl7(raw: string, options: {transaction: string}) {
    const message = parseHl7Message(raw);
    const offset = message.receivingApp === 'RADFLOW_IM' ? 2 : message.receivingApp === 'RADFLOW_OP' ? 1 : 0;
    internalHl7Controls.add(message.controlId);
    try { return await hl7Engine.sendMllp(raw, {...options, port: hl7Config.port + offset}); }
    finally { internalHl7Controls.delete(message.controlId); }
  }

  await dicomHub.start(dicomConfig.risPort);
  await hl7Engine.start(hl7Config.port);
  await orderPlacerEngine.start(hl7Config.port + 1);
  await imageManagerEngine.start(hl7Config.port + 2);

  const app = Fastify({ logger: false, forceCloseConnections: true });
  await app.register(cors, { origin: /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/ });

  /**
   * Executes a domain action while transmitting real HL7 v2.5.1 MLLP or DICOM DIMSE messages over TCP,
   * attaching the raw wire transcript and protocol metadata to the resulting InteropEvent.
   */
  async function executeNetworkAction(requestedAction: Action, userSession?: IuaUserSession): Promise<State> {
    // Validate before sending and freeze generated order/Study UIDs used on the wire.
    const preview = transition(state, requestedAction);
    if (preview.events[0]?.status === 'FAILED') { state = preview; broadcastState(); return state; }
    const orderedId = requestedAction.type === 'order' ? requestedAction.study.id : undefined;
    const action: Action = requestedAction.type === 'order'
      ? { ...requestedAction, study: preview.studies.find(s => s.id === orderedId)! } : requestedAction;
    let meta: ActionMeta = {
      ...action.meta,
      mode: 'network',
      userId: userSession?.sub ?? 'clinician@radflow.local',
      userRole: userSession?.role ?? 'ALL',
    };

    if (dicomConfig.pacsTargetMode === 'orthanc') {
      if (action.type === 'mergePatients' || action.type === 'updatePatient') {
        const affected = action.type === 'mergePatients' ? action.subsumedId : action.patient.id;
        if (state.studies.some(s => s.patientId === affected && ['ACQUIRED', 'STORED', 'ARCHIVED'].includes(s.status))) {
          throw new Error('PACS identity reconciliation not implemented: update blocked to preserve identity consistency.');
        }
      }
      if (action.type === 'rejectImage') throw new Error('Orthanc IOCM rejection propagation is not validated. Use the labelled internal teaching mode.');
      if (['store', 'commit', 'archive', 'view'].includes(action.type) && 'id' in action) {
        const study = state.studies.find(s => s.id === action.id)!;
        const patient = state.patients.find(p => p.id === study.patientId)!;
        if (state.pacsFailure) throw new Error('PACS failure injected: no archive operation executed.');
        if (action.type === 'view') {
          const actual = await archiveInstances(dicomConfig, study.studyInstanceUid);
          const prepared = getPrepared(study);
          if (!prepared.instances.every(i => actual.some(a => a.sopInstanceUid === i.sopInstanceUid && a.patientId === patient.id && a.issuer === patient.issuer))) throw new Error('PACS instance or identity verification failed.');
          meta = { ...meta, protocol: 'DICOMweb (WIA)', transaction: 'RAD-107', raw: JSON.stringify(actual, null, 2),
            payload: { studyInstanceUid: study.studyInstanceUid, instances: actual.length, service: 'Orthanc WADO-RS metadata verification; pixels retrieved on viewer open' } };
        } else {
          if (action.type === 'store' || action.type === 'archive') {
            const transfer = await transferSeries(study, patient, dicomConfig);
            if (transfer.verified !== transfer.expected || transfer.refused) throw new Error('Partial transfer: sources retained. Inspect transfer counters and retry.');
            meta = { ...meta, protocol: 'DICOM C-STORE', transaction: 'RAD-8', raw: JSON.stringify(transfer, null, 2), payload: { ...transfer } };
            state = transition(state, { type: 'store', id: study.id, meta }); broadcastState();
            if (action.type === 'store') return state;
          }
          const commitment = await commitSeries(study, patient, dicomConfig, dicomHub);
          if (!commitment.ok) throw Object.assign(new Error('Storage Commitment incomplete: archive did not confirm every instance.'), { raw: commitment.raw });
          meta = { ...meta, protocol: 'DICOM Storage Commitment', transaction: 'RAD-10', raw: commitment.raw,
            payload: { transactionUid: commitment.transactionUid, confirmation: 'archive N-EVENT-REPORT' } };
          state = transition(state, { type: 'commit', id: study.id, meta }); broadcastState(); return state;
        }
        state = transition(state, { ...action, meta }); broadcastState(); return state;
      }
      if (action.type === 'start') {
        const study = state.studies.find(s => s.id === action.id)!; getPrepared(study);
      }
    }
    switch (action.type) {
      case 'register': {
        const patient = { issuer: 'RADFLOW', ...action.patient };
        const er7 = buildAdtMessage(patient, 'A04');
        const mllpRes = await sendHl7(er7, { transaction: 'RAD-1' });
          if (!mllpRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: mllpRes.combinedRaw });
        meta = {
          ...meta,
          protocol: 'HL7 v2.5.1',
          transaction: 'RAD-1',
          raw: mllpRes.combinedRaw,
          remote: `MLLP://${hl7Config.host}:${hl7Config.port}`,
          payload: {
            mllpAckCode: mllpRes.ackCode,
            latencyMs: mllpRes.latencyMs,
            standard: 'HL7 v2.5.1 ADT^A04^ADT_A01',
          },
        };
        break;
      }

      case 'registerTrauma': {
        const preview = transition(state, action);
        const created = preview.patients[preview.patients.length - 1];
        if (created) {
          const er7 = buildAdtMessage(created, 'A04');
          const mllpRes = await sendHl7(er7, { transaction: 'RAD-1' });
          if (!mllpRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: mllpRes.combinedRaw });
          meta = {
            ...meta,
            protocol: 'HL7 v2.5.1',
            transaction: 'RAD-1',
            raw: mllpRes.combinedRaw,
            remote: `MLLP://${hl7Config.host}:${hl7Config.port}`,
            payload: {
              mllpAckCode: mllpRes.ackCode,
              pirScenario: 'Emergency unidentified trauma patient registered (PIR)',
              temporaryId: created.id,
            },
          };
        }
        break;
      }

      case 'updatePatient': {
        const patient = { issuer: 'RADFLOW', ...action.patient };
        const er7 = buildAdtMessage(patient, 'A08');
        const mllpRes = await sendHl7(er7, { transaction: 'RAD-12' });
          if (!mllpRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: mllpRes.combinedRaw });
        meta = {
          ...meta,
          protocol: 'HL7 v2.5.1',
          transaction: 'RAD-12',
          raw: mllpRes.combinedRaw,
          remote: `MLLP://${hl7Config.host}:${hl7Config.port}`,
          payload: {
            mllpAckCode: mllpRes.ackCode,
            standard: 'HL7 v2.5.1 ADT^A08^ADT_A01 (Patient Update)',
          },
        };
        break;
      }

      case 'mergePatients': {
        const surviving = state.patients.find((p) => p.id === action.survivingId);
        if (surviving) {
          const er7 = buildAdtMergeMessage(surviving, action.subsumedId);
          const mllpRes = await sendHl7(er7, { transaction: 'RAD-12' });
          if (!mllpRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: mllpRes.combinedRaw });
          meta = {
            ...meta,
            protocol: 'HL7 v2.5.1',
            transaction: 'RAD-12',
            raw: mllpRes.combinedRaw,
            remote: `MLLP://${hl7Config.host}:${hl7Config.port}`,
            payload: {
              mllpAckCode: mllpRes.ackCode,
              standard: 'HL7 v2.5.1 ADT^A40^ADT_A39 (PIR / PAM Patient Merge)',
              survivingId: action.survivingId,
              subsumedId: action.subsumedId,
            },
          };
        }
        break;
      }

      case 'order': {
        const patient = state.patients.find((p) => p.id === action.study.patientId);
        if (patient) {
          const preview = transition(state, action);
          const created = preview.studies.find((s) => s.id === action.study.id);
          if (created) {
            const omgPlacer = buildOrderMessage(created, patient, { transaction: 'RAD-2', orderControl: 'NW' });
            const rad2Res = await sendHl7(omgPlacer, { transaction: 'RAD-2' });
          if (!rad2Res.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: rad2Res.combinedRaw });
            const omgFiller = buildOrderMessage(created, patient, { transaction: 'RAD-3', orderControl: 'SC', orderStatus: 'SC' });
            const rad3Res = await sendHl7(omgFiller, { transaction: 'RAD-3' });
          if (!rad3Res.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: rad3Res.combinedRaw });
            meta = {
              ...meta,
              protocol: 'HL7 v2.5.1',
              transaction: 'RAD-2',
              raw: `${rad2Res.combinedRaw}\n\n${rad3Res.combinedRaw}`,
              remote: `MLLP://${hl7Config.host}:${hl7Config.port}`,
              payload: {
                mllpAckCode: rad2Res.ackCode,
                fillerAckTransaction: 'RAD-3 (OMG^O19 status notification confirmed)',
                accessionNumber: created.accessionNumber,
                placerOrderNumber: created.placerOrderNumber,
                fillerOrderNumber: created.fillerOrderNumber,
                studyInstanceUid: created.studyInstanceUid,
              },
            };
          }
        }
        break;
      }

      case 'cancelOrder': {
        const study = state.studies.find((s) => s.id === action.id);
        const patient = study ? state.patients.find((p) => p.id === study.patientId) : undefined;
        if (study && patient) {
          const omgCancel = buildOrderMessage(study, patient, { transaction: 'RAD-2', orderControl: 'CA', orderStatus: 'CA' });
          const mllpRes = await sendHl7(omgCancel, { transaction: 'RAD-2' });
          if (!mllpRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: mllpRes.combinedRaw });
          meta = {
            ...meta,
            protocol: 'HL7 v2.5.1',
            transaction: 'RAD-2',
            raw: mllpRes.combinedRaw,
            remote: `MLLP://${hl7Config.host}:${hl7Config.port}`,
            payload: {
              mllpAckCode: mllpRes.ackCode,
              standard: 'HL7 v2.5.1 OMG^O19 (ORC-1=CA Order Cancellation)',
              reason: action.reason,
            },
          };
        }
        break;
      }

      case 'schedule': {
        const study = state.studies.find((s) => s.id === action.id);
        const patient = study ? state.patients.find((p) => p.id === study.patientId) : undefined;
        if (study && patient) {
          const previewStudy = preview.studies.find(s => s.id === study.id)!;
          const omi = buildProcedureScheduledMessage(previewStudy, patient, { transaction: 'RAD-4' });
          const mllpRes = await sendHl7(omi, { transaction: 'RAD-4' });
          if (!mllpRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: mllpRes.combinedRaw });
          meta = {
            ...meta,
            protocol: 'HL7 v2.5.1',
            transaction: 'RAD-4',
            raw: mllpRes.combinedRaw,
            remote: `MLLP://${hl7Config.host}:${hl7Config.port}`,
            payload: {
              mllpAckCode: mllpRes.ackCode,
              latencyMs: mllpRes.latencyMs,
              standard: 'HL7 v2.5.1 OMI^O23^OMI_O23 (DSS/Order Filler -> Image Manager)',
            },
          };
        }
        break;
      }

      case 'reschedule': {
        const study = state.studies.find((s) => s.id === action.id);
        const patient = study ? state.patients.find((p) => p.id === study.patientId) : undefined;
        if (study && patient) {
          const previewStudy = preview.studies.find(s => s.id === study.id)!;
          const omi = buildProcedureScheduledMessage(previewStudy, patient, { transaction: 'RAD-13', orderControl: 'XO' });
          const mllpRes = await sendHl7(omi, { transaction: 'RAD-13' });
          if (!mllpRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: mllpRes.combinedRaw });
          meta = {
            ...meta,
            protocol: 'HL7 v2.5.1',
            transaction: 'RAD-13',
            raw: mllpRes.combinedRaw,
            remote: `MLLP://${hl7Config.host}:${hl7Config.port}`,
            payload: {
              mllpAckCode: mllpRes.ackCode,
              standard: 'HL7 v2.5.1 OMI^O23^OMI_O23 (RAD-13 Procedure Update / Rescheduled)',
            },
          };
        }
        break;
      }

      case 'query': {
        const mwlRes = await dicomHub.queryModalityWorklist({ device: action.device });
        meta = {
          ...meta,
          protocol: 'DICOM MWL',
          transaction: 'RAD-5',
          raw: mwlRes.raw,
          remote: `${dicomConfig.risAeTitle}@${dicomConfig.risHost}:${dicomConfig.risPort}`,
          payload: {
            service: 'DIMSE C-FIND (1.2.840.10008.5.1.4.31)',
            queryOption: mwlRes.queryType,
            returnedWorklistItems: mwlRes.matches.length,
          },
        };
        break;
      }

      case 'start': {
        const study = state.studies.find((s) => s.id === action.id);
        const patient = study ? state.patients.find((p) => p.id === study.patientId) : undefined;
        if (study && patient) {
          const mppsRes = await dicomHub.sendMppsInProgress(study, patient);
          if (!mppsRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: mppsRes.raw });
          meta = {
            ...meta,
            protocol: 'DICOM MPPS',
            transaction: 'RAD-6',
            raw: mppsRes.raw,
            remote: `${dicomConfig.risAeTitle}@${dicomConfig.risHost}:${dicomConfig.risPort}`,
            payload: {
              service: 'DIMSE N-CREATE (1.2.840.10008.3.1.2.3.3)',
              ppsSopInstanceUid: mppsRes.ppsUid,
              dimseStatus: `0x${Math.max(0, mppsRes.status).toString(16).padStart(4, '0')}`,
              forwardedTo: mppsRes.forwardedTo,
            },
          };
        }
        break;
      }

      case 'complete': {
        const study = state.studies.find((s) => s.id === action.id);
        if (study) {
          const realSeries = dicomConfig.pacsTargetMode === 'orthanc' ? getPrepared(study) : undefined;
          const mppsRes = await dicomHub.sendMppsCompleted(study, 'COMPLETED', realSeries);
          if (!mppsRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: mppsRes.raw });
          meta = {
            ...meta,
            protocol: 'DICOM MPPS',
            transaction: 'RAD-7',
            raw: mppsRes.raw,
            remote: `${dicomConfig.risAeTitle}@${dicomConfig.risHost}:${dicomConfig.risPort}`,
            payload: {
              service: 'DIMSE N-SET (1.2.840.10008.3.1.2.3.3)',
              ppsSopInstanceUid: mppsRes.ppsUid,
              dimseStatus: `0x${Math.max(0, mppsRes.status).toString(16).padStart(4, '0')}`,
              forwardedTo: mppsRes.forwardedTo,
              ...(realSeries ? { instanceUids: realSeries.instances.map(i => i.sopInstanceUid) } : {}),
            },
          };
        }
        break;
      }

      case 'discontinue': {
        const study = state.studies.find((s) => s.id === action.id);
        if (study) {
          const mppsRes = await dicomHub.sendMppsCompleted(study, 'DISCONTINUED', dicomConfig.pacsTargetMode === 'orthanc' ? getPrepared(study) : undefined);
          if (!mppsRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: mppsRes.raw });
          meta = {
            ...meta,
            protocol: 'DICOM MPPS',
            transaction: 'RAD-7',
            raw: mppsRes.raw,
            remote: `${dicomConfig.risAeTitle}@${dicomConfig.risHost}:${dicomConfig.risPort}`,
            payload: {
              service: 'DIMSE N-SET DISCONTINUED (PPS Exception Management Option)',
              ppsSopInstanceUid: mppsRes.ppsUid,
              discontinueReason: action.reason,
              forwardedTo: mppsRes.forwardedTo,
            },
          };
        }
        break;
      }

      case 'store': {
        const study = state.studies.find((s) => s.id === action.id);
        const patient = study ? state.patients.find((p) => p.id === study.patientId) : undefined;
        if (study && patient) {
          const cstoreRes = await dicomHub.sendCStore(study, patient);
          if (!cstoreRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: cstoreRes.raw });
          meta = {
            ...meta,
            protocol: 'DICOM C-STORE',
            transaction: 'RAD-8',
            raw: cstoreRes.raw,
            remote: cstoreRes.targetLabel,
            payload: {
              service: 'DIMSE C-STORE',
              sopClassUid: cstoreRes.synthetic.sopClassUid,
              sopInstanceUid: cstoreRes.synthetic.sopInstanceUid,
              studyInstanceUid: cstoreRes.synthetic.studyInstanceUid,
              dimseStatus: `0x${Math.max(0, cstoreRes.status).toString(16).padStart(4, '0')}`,
            },
          };
        }
        break;
      }

      case 'commit': {
        const study = state.studies.find((s) => s.id === action.id);
        if (study) {
          const storedForStudy = [...dicomHub.storedObjects.values()].find((o) => o.studyInstanceUid === study.studyInstanceUid);
          const sopClassUid = storedForStudy?.sopClassUid ?? '1.2.840.10008.5.1.4.1.1.2';
          const sopInstanceUid = storedForStudy?.sopInstanceUid ?? `${study.studyInstanceUid}.100`;
          const cmtRes = await dicomHub.sendStorageCommitment(study, sopClassUid, sopInstanceUid);
          if (!cmtRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: cmtRes.raw });
          meta = {
            ...meta,
            protocol: 'DICOM Storage Commitment',
            transaction: 'RAD-10',
            raw: cmtRes.raw,
            remote: `${dicomConfig.pacsAeTitle}@${dicomConfig.pacsHost}:${dicomConfig.pacsPort}`,
            payload: {
              service: 'DIMSE N-ACTION + N-EVENT-REPORT (1.2.840.10008.1.20.1)',
              transactionUid: cmtRes.transactionUid,
              referencedSopInstanceUid: sopInstanceUid,
            },
          };
        }
        break;
      }

      case 'archive': {
        const study = state.studies.find((s) => s.id === action.id);
        const patient = study ? state.patients.find((p) => p.id === study.patientId) : undefined;
        if (study && patient) {
          const cstoreRes = await dicomHub.sendCStore(study, patient);
          if (!cstoreRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: cstoreRes.raw });
          if (cstoreRes.ok) {
            const cmtRes = await dicomHub.sendStorageCommitment(
              study,
              cstoreRes.synthetic.sopClassUid,
              cstoreRes.synthetic.sopInstanceUid,
            );
            if (!cmtRes.ok) throw Object.assign(new Error('Storage Commitment incomplete'), { raw: cmtRes.raw });
            meta = {
              ...meta,
              protocol: 'DICOM C-STORE',
              transaction: 'RAD-8 + RAD-10',
              raw: `${cstoreRes.raw}\n\n${cmtRes.raw}`,
              remote: cstoreRes.targetLabel,
              payload: {
                service: 'DIMSE C-STORE [RAD-8] + Storage Commitment [RAD-10]',
                sopClassUid: cstoreRes.synthetic.sopClassUid,
                sopInstanceUid: cstoreRes.synthetic.sopInstanceUid,
                commitmentTransactionUid: cmtRes.transactionUid,
              },
            };
          } else {
            meta = {
              ...meta,
              protocol: 'DICOM C-STORE',
              transaction: 'RAD-8',
              raw: cstoreRes.raw,
              remote: cstoreRes.targetLabel,
            };
          }
        }
        break;
      }

      case 'availabilityQuery': {
        const study = state.studies.find((s) => s.id === action.id);
        if (study) {
          const qrRes = await dicomHub.queryStudyRoot({ studyInstanceUid: study.studyInstanceUid, transaction: 'RAD-11' });
          meta = {
            ...meta,
            protocol: 'DICOM Q/R',
            transaction: 'RAD-11',
            raw: qrRes.raw,
            remote: `${dicomConfig.pacsAeTitle}@${dicomConfig.pacsHost}:${dicomConfig.pacsPort}`,
            payload: {
              service: 'DIMSE Study Root C-FIND (1.2.840.10008.5.1.4.1.2.2.1)',
              matchesFound: qrRes.matches.length,
            },
          };
        }
        break;
      }

      case 'view': {
        const study = state.studies.find((s) => s.id === action.id);
        if (study) {
          const qrRes = await dicomHub.queryStudyRoot({ studyInstanceUid: study.studyInstanceUid, transaction: 'RAD-14' });
          meta = {
            ...meta,
            protocol: 'DICOM Q/R',
            transaction: 'RAD-14 / RAD-16',
            raw: qrRes.raw,
            remote: `${dicomConfig.pacsAeTitle}@${dicomConfig.pacsHost}:${dicomConfig.pacsPort}`,
            payload: {
              service: 'DIMSE Study Root C-FIND [RAD-14] + WIA WADO-RS Retrieve [RAD-16]',
              matchesFound: qrRes.matches.length,
            },
          };
        }
        break;
      }

      case 'rejectImage': {
        const study = state.studies.find((s) => s.id === action.id);
        const patient = study ? state.patients.find((p) => p.id === study.patientId) : undefined;
        if (study && patient) {
          const kosRes = await dicomHub.sendIocmKosRejection(
            study,
            patient,
            action.reasonCode || '113001',
            action.reasonTitle || 'Rejected for Quality Reasons',
            action.comment || 'IOCM Rejection',
          );
          meta = {
            ...meta,
            protocol: 'DICOM KOS (IOCM)',
            transaction: 'RAD-66',
            raw: kosRes.raw,
            remote: `${dicomConfig.pacsAeTitle}@${dicomConfig.pacsHost}:${dicomConfig.pacsPort}`,
            payload: {
              service: 'DIMSE C-STORE Key Object Selection Document (1.2.840.10008.5.1.4.1.1.88.59)',
              kosSopInstanceUid: kosRes.kosUid,
            },
          };
        }
        break;
      }
    }

    if (['verify', 'inject'].includes(action.type)) meta.mode = 'simulated';
    state = transition(state, { ...action, meta });
    broadcastState();
    return state;
  }

  app.get('/api/health', async () => ({
    ok: true,
    dicomPort: dicomConfig.risPort,
    hl7Port: hl7Config.port,
    actorEndpoints: { orderFiller: hl7Config.port, orderPlacer: hl7Config.port + 1, imageManager: hl7Config.port + 2 },
    pacsMode: dicomConfig.pacsTargetMode,
    storedDicomObjects: dicomHub.storedObjects.size,
    mppsInstances: dicomHub.mppsInstances.size,
    deadLetterCount: hl7Engine.deadLetters.length,
    auditCount: state.audits?.length ?? 0,
  }));

  app.get('/api/state', async () => state);
  let actionTail: Promise<unknown> = Promise.resolve();
  function serializeAction<T>(job: () => Promise<T>): Promise<T> {
    const result = actionTail.then(job); actionTail = result.catch(() => {}); return result;
  }
  app.get('/api/traces', async () => ({ mode: dicomConfig.pacsTargetMode === 'orthanc' ? 'network-orthanc' : 'internal-synthetic-lab', events: state.events }));
  app.get('/api/data/series', async () => listSeries().map(s => ({ id: s.id, modality: s.modality, count: s.instances.length, provenance: s.provenance })));
  app.post<{ Body: { studyId: string; sourceId: string } }>('/api/data/attach', async (req, reply) => {
    try {
      return await serializeAction(async () => {
        const study = state.studies.find(s => s.id === req.body.studyId);
        const patient = state.patients.find(p => p.id === study?.patientId);
        if (!study || !patient) throw new Error('Unknown study/patient');
        return attachSeries(study, patient, req.body.sourceId);
      });
    } catch (error) { return reply.code(400).send({ error: (error as Error).message }); }
  });
  app.get<{ Params: { studyId: string } }>('/api/data/progress/:studyId', async (req) => {
    const study = state.studies.find(s => s.id === req.params.studyId);
    if (!study) throw new Error('Unknown study');
    return readJson(join(dicomDataRoot(), 'prepared', study.studyInstanceUid, 'transfer.json'), () => ({ expected: 0, accepted: 0, refused: 0, remaining: 0, verified: 0 }));
  });

  app.post<{ Body: Action }>('/api/actions', {
    schema: { body: { type: 'object', required: ['type'], properties: { type: { type: 'string' } } } },
  }, async (req, reply) => {
    let userSession: IuaUserSession | undefined;
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const verified = verifyIuaJwt(authHeader.slice(7));
      if (verified.active) userSession = verified.session;
      else if (securityConfig.enforceIuaTokens) {
        reply.code(401);
        return { error: `IHE IUA [ITI-72] Unauthorized: ${verified.error}` };
      }
    } else if (securityConfig.enforceIuaTokens) {
      reply.code(401);
      return { error: 'IHE IUA [ITI-72] Bearer JWT Access Token is required when strict IUA enforcement is active.' };
    }

    try {
      const next = await serializeAction(() => executeNetworkAction({ ...req.body, meta: undefined }, userSession));
      return next;
    } catch (err) {
      state.events.unshift({ id: crypto.randomUUID(), timestamp: new Date().toISOString(), actorFrom: 'Workflow client', actorTo: 'Network service',
        operation: req.body.type + ' failed', protocol: 'internal simulation', status: 'FAILED', mode: 'network',
        studyId: 'id' in req.body ? req.body.id : undefined, raw: (err as Error & { raw?: string }).raw,
        payload: JSON.stringify({ error: (err as Error).message }) });
      broadcastState(); reply.code(400);
      return { error: (err as Error).message };
    }
  });

  app.post('/api/reset', async () => {
    state = seed();
    if (dicomConfig.pacsTargetMode === 'orthanc') { state.studies = []; state.events = []; state.audits = []; }
    dicomHub.storedObjects.clear();
    dicomHub.mppsInstances.clear();
    broadcastState();
    return state;
  });

  app.get('/api/events/stream', (req, reply) => {
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    const send = (data: string) => {
      reply.raw.write(`data: ${data}\n\n`);
    };
    send(JSON.stringify({ type: 'state', state }));
    sseClients.add(send);
    req.raw.on('close', () => {
      sseClients.delete(send);
    });
  });

  app.get('/api/network/config', async () => ({
    dicom: dicomConfig,
    hl7: hl7Config,
    security: securityConfig,
    storedObjects: [...dicomHub.storedObjects.values()],
    deadLetters: hl7Engine.deadLetters,
    actorInboxes,
  }));

  app.put<{ Body: { dicom?: Partial<DicomNetworkConfig>; hl7?: Partial<Hl7Config>; security?: Partial<SecurityConfig> } }>(
    '/api/network/config',
    async (req) => {
      if (req.body.dicom) dicomConfig = { ...dicomConfig, ...req.body.dicom };
      if (req.body.hl7) hl7Config = { ...hl7Config, ...req.body.hl7 };
      if (req.body.security) securityConfig = { ...securityConfig, ...req.body.security };
      return { dicom: dicomConfig, hl7: hl7Config, security: securityConfig };
    },
  );

  app.post<{ Body?: { target?: 'ris' | 'orthanc'; host?: string; port?: number; calledAe?: string } }>('/api/network/echo', async (req) => {
    const target = req.body?.target ?? 'ris';
    const host = req.body?.host ?? (target === 'orthanc' ? dicomConfig.orthancHost : dicomConfig.risHost);
    const port = req.body?.port ?? (target === 'orthanc' ? dicomConfig.orthancDicomPort : dicomConfig.risPort);
    const calledAe = req.body?.calledAe ?? (target === 'orthanc' ? dicomConfig.orthancAeTitle : dicomConfig.risAeTitle);
    return dicomHub.sendCEcho({ host, port, calledAe });
  });

  app.post<{ Body?: { device?: string; modality?: 'CT' | 'MR' | 'XR'; patientId?: string; patientName?: string } }>('/api/network/mwl', async (req) => {
    const device = req.body?.device ?? 'CT-01';
    return dicomHub.queryModalityWorklist({
      device,
      modality: req.body?.modality,
      patientId: req.body?.patientId,
      patientName: req.body?.patientName,
    });
  });

  app.post<{ Body: { studyId: string } }>('/api/network/retrieve', async (req, reply) => {
    try {
      const study = state.studies.find(s => s.id === req.body.studyId);
      if (!study) throw new Error('Unknown study');
      const prepared = getPrepared(study);
      const result = await dicomHub.retrieveStudy(study, prepared.instances.map(i => i.sopInstanceUid));
      state.events.unshift({ id: crypto.randomUUID(), timestamp: new Date().toISOString(), actorFrom: 'Image Display', actorTo: 'Image Archive',
        operation: 'DIMSE C-FIND + C-MOVE with inbound C-STORE', protocol: 'DICOM Q/R', status: result.ok ? 'SUCCESS' : 'FAILED',
        mode: 'network', transaction: 'RAD-14 / RAD-16', studyId: study.id, raw: result.raw, payload: JSON.stringify(result) });
      broadcastState(); return reply.code(result.ok ? 200 : 502).send(result);
    } catch (error) { return reply.code(502).send({ error: (error as Error).message }); }
  });

  app.post<{ Body?: { rawMessage?: string } }>('/api/network/hl7/send', async (req, reply) => {
    const raw =
      req.body?.rawMessage ??
      buildAdtMessage({ id: 'RAD-PING', issuer: 'RADFLOW', name: 'Ping Synthetic', dob: '1990-01-01', sex: 'O' }, 'A08');
    const validation = validateHl7Message(raw);
    try {
      const mllpRes = await hl7Engine.sendMllp(raw, { transaction: 'HL7-TEST' });
          if (!mllpRes.ok) throw Object.assign(new Error('Network operation rejected; business state preserved.'), { raw: mllpRes.combinedRaw });
      return { ...mllpRes, validation };
    } catch (err) {
      reply.code(502);
      return { ok: false, error: (err as Error).message, validation };
    }
  });

  // ============================================================================
  // Phase 5: IHE WIA (DICOMweb QIDO-RS & WADO-RS) and IHE PIX / PDQ Endpoints
  // ============================================================================
  const proxyDicomWeb = async (req: any, reply: any) => {
    if (dicomConfig.pacsTargetMode !== 'orthanc') return reply.code(503).send({ error: 'DICOMweb requires Orthanc; internal synthetic lab does not implement WADO-RS.' });
    try {
      const started = Date.now();
      const path = req.raw.url.replace(/^\/api\/dicomweb/, '/dicom-web');
      const upstream = await orthancRequest(dicomConfig, path, { headers: { Accept: req.headers.accept || 'application/dicom+json' } });
      const isInstanceBinary = /\/instances\/[^/]+($|\?)/.test(path);
      const transaction = isInstanceBinary || path.includes('/metadata') ? 'RAD-107' : 'RAD-129';
      if (!isInstanceBinary) {
        state.events.unshift({ id: crypto.randomUUID(), timestamp: new Date().toISOString(), actorFrom: 'Image Display', actorTo: 'Orthanc DICOMweb',
          operation: 'DICOMweb ' + transaction, protocol: 'DICOMweb (WIA)', transaction, mode: 'network', status: 'SUCCESS',
          durationMs: Date.now() - started, correlationId: crypto.randomUUID(),
          studyId: state.studies.find(s => path.includes(s.studyInstanceUid))?.id,
          raw: 'GET ' + path + '\nHTTP ' + upstream.status + '\nContent-Type: ' + upstream.headers.get('content-type'), payload: JSON.stringify({path,status:upstream.status}) });
        broadcastState();
      }
      reply.header('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
      reply.header('Cache-Control', isInstanceBinary ? 'public, max-age=3600' : 'no-store');
      return reply.send(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) { return reply.code(502).send({ error: (error as Error).message }); }
  };
  app.get('/api/dicomweb/studies', proxyDicomWeb);
  app.get('/api/dicomweb/studies/*', proxyDicomWeb);

  app.get<{ Querystring: { patientId?: string; name?: string; dob?: string; issuer?: string } }>(
    '/api/iti/pix-pdq',
    async (req) => queryPixPdq(state, req.query),
  );

  // ============================================================================
  // Phase 6: IHE CT [ITI-1], IHE ATNA [ITI-19/20], and IHE IUA [ITI-71/72/102/103]
  // ============================================================================
  app.post('/api/security/ct/sync', async () => {
    securityConfig = {
      ...securityConfig,
      lastSyncedAt: new Date().toISOString(),
    };
    return {
      educational: true, transaction: 'Simulated clock check (not ITI-1 NTP)',
      ntpServer: securityConfig.ntpServer,
      ntpExecuted: false,
      clockSkewMs: null,
      withinIheOneSecondThreshold: null,
      syncedAt: securityConfig.lastSyncedAt,
    };
  });

  app.get('/api/security/audits', async () => ({
    count: state.audits?.length ?? 0,
    audits: state.audits ?? [],
  }));

  app.get('/api/fhir/AuditEvent', async () => ({
    resourceType: 'Bundle',
    type: 'searchset',
    total: state.audits?.length ?? 0,
    entry: (state.audits ?? []).map((a) => ({ resource: toFhirAuditEvent(a) })),
  }));

  // IUA [ITI-103] Get Authorization Server Metadata
  app.get('/api/iua/.well-known/openid-configuration', async () => ({
    issuer: securityConfig.issuerUrl,
    token_endpoint: `${securityConfig.issuerUrl}/token`,
    introspection_endpoint: `${securityConfig.issuerUrl}/introspect`,
    grant_types_supported: ['authorization_code', 'client_credentials', 'password'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'none'],
    scopes_supported: ['openid', 'profile', 'ihe_iua', 'radflow/read', 'radflow/write'],
    id_token_signing_alg_values_supported: ['HS256'],
  }));

  // IUA [ITI-71] Get Access Token
  app.post<{ Body: { username?: string; role?: IuaUserSession['role']; scope?: string } }>('/api/iua/token', async (req) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const role = req.body?.role ?? 'ALL';
    const sub = req.body?.username?.trim() || 'dr.alex.morgan@radflow.local';
    const session: IuaUserSession = {
      sub,
      name: sub.split('@')[0].replace(/\./g, ' '),
      role,
      scope: req.body?.scope ?? 'openid ihe_iua radflow/read radflow/write',
      iat: nowSec,
      exp: nowSec + 3600,
    };
    const accessToken = signIuaJwt(session);
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 3600,
      scope: session.scope,
      session,
    };
  });

  // IUA [ITI-102] Introspect Token
  app.post<{ Body: { token: string } }>('/api/iua/introspect', async (req) => {
    const res = verifyIuaJwt(req.body?.token ?? '');
    return {
      active: res.active,
      ...res.session,
      ...(res.error ? { error: res.error } : {}),
    };
  });

  async function stopAll() {
    await app.close();
    dicomHub.stop();
    await Promise.all([hl7Engine.stop(), orderPlacerEngine.stop(), imageManagerEngine.stop()]);
  }

  return {
    app,
    dicomHub,
    hl7Engine,
    getState: () => state,
    getDicomConfig: () => dicomConfig,
    getHl7Config: () => hl7Config,
    getSecurityConfig: () => securityConfig,
    stopAll,
  };
}

const isMain = process.argv[1]?.replace(/\\/g, '/').endsWith('server/index.ts');
if (isMain) {
  const port = Number(process.env.PORT ?? 3001);
  createRadFlowServer({ dataDirectory: dicomDataRoot(), orthanc: process.env.PACS_TARGET !== 'internal' }).then(async (ctx) => {
    await ctx.app.listen({ port, host: '127.0.0.1' });
    console.log(`RadFlow server listening on http://127.0.0.1:${port} (DIMSE :${ctx.getDicomConfig().risPort}, MLLP :${ctx.getHl7Config().port})`);
  });
}
