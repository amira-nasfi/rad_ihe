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
  let state: State = seed();
  let dicomConfig: DicomNetworkConfig = {
    ...DEFAULT_DICOM_CONFIG,
    ...(opts?.dicomPort ? { risPort: opts.dicomPort, pacsPort: opts.dicomPort } : {}),
  };
  let hl7Config: Hl7Config = {
    ...DEFAULT_HL7_CONFIG,
    ...(opts?.hl7Port ? { port: opts.hl7Port } : {}),
  };
  let securityConfig: SecurityConfig = { ...DEFAULT_SECURITY_CONFIG };

  const sseClients = new Set<(data: string) => void>();
  const broadcastState = () => {
    const payload = JSON.stringify({ type: 'state', state });
    for (const send of sseClients) {
      send(payload);
    }
  };

  const dicomHub = new DicomServiceHub({
    getState: () => state,
    getConfig: () => dicomConfig,
  });

  const hl7Engine = new Hl7MllpEngine(() => hl7Config);

  await dicomHub.start(dicomConfig.risPort);
  await hl7Engine.start(hl7Config.port);

  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });

  /**
   * Executes a domain action while transmitting real HL7 v2.5.1 MLLP or DICOM DIMSE messages over TCP,
   * attaching the raw wire transcript and protocol metadata to the resulting InteropEvent.
   */
  async function executeNetworkAction(action: Action, userSession?: IuaUserSession): Promise<State> {
    let meta: ActionMeta = {
      mode: 'network',
      userId: userSession?.sub ?? 'clinician@radflow.local',
      userRole: userSession?.role ?? 'ALL',
      ...action.meta,
    };

    switch (action.type) {
      case 'register': {
        const patient = { issuer: 'RADFLOW', ...action.patient };
        const er7 = buildAdtMessage(patient, 'A04');
        const mllpRes = await hl7Engine.sendMllp(er7, { transaction: 'RAD-1' });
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
          const mllpRes = await hl7Engine.sendMllp(er7, { transaction: 'RAD-1' });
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
        const mllpRes = await hl7Engine.sendMllp(er7, { transaction: 'RAD-12' });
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
          const mllpRes = await hl7Engine.sendMllp(er7, { transaction: 'RAD-12' });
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
            const rad2Res = await hl7Engine.sendMllp(omgPlacer, { transaction: 'RAD-2' });
            const omgFiller = buildOrderMessage(created, patient, { transaction: 'RAD-3', orderControl: 'SC', orderStatus: 'SC' });
            const rad3Res = await hl7Engine.sendMllp(omgFiller, { transaction: 'RAD-3' });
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
          const mllpRes = await hl7Engine.sendMllp(omgCancel, { transaction: 'RAD-2' });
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
          const previewStudy = {
            ...study,
            assignedDevice: action.device,
            scheduledAt: action.at,
            scheduledSteps: [{ id: `SPS-${study.id}`, modality: study.modality, device: action.device, scheduledAt: action.at, description: study.examType }],
          };
          const omi = buildProcedureScheduledMessage(previewStudy, patient, { transaction: 'RAD-4' });
          const mllpRes = await hl7Engine.sendMllp(omi, { transaction: 'RAD-4' });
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
          const previewStudy = {
            ...study,
            assignedDevice: action.device,
            scheduledAt: action.at,
          };
          const omi = buildProcedureScheduledMessage(previewStudy, patient, { transaction: 'RAD-13', orderControl: 'XO' });
          const mllpRes = await hl7Engine.sendMllp(omi, { transaction: 'RAD-13' });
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
          const mppsRes = await dicomHub.sendMppsCompleted(study, 'COMPLETED');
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
            },
          };
        }
        break;
      }

      case 'discontinue': {
        const study = state.studies.find((s) => s.id === action.id);
        if (study) {
          const mppsRes = await dicomHub.sendMppsCompleted(study, 'DISCONTINUED');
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
          if (cstoreRes.ok) {
            const cmtRes = await dicomHub.sendStorageCommitment(
              study,
              cstoreRes.synthetic.sopClassUid,
              cstoreRes.synthetic.sopInstanceUid,
            );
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

    state = transition(state, { ...action, meta });
    broadcastState();
    return state;
  }

  app.get('/api/health', async () => ({
    ok: true,
    dicomPort: dicomConfig.risPort,
    hl7Port: hl7Config.port,
    storedDicomObjects: dicomHub.storedObjects.size,
    mppsInstances: dicomHub.mppsInstances.size,
    deadLetterCount: hl7Engine.deadLetters.length,
    auditCount: state.audits?.length ?? 0,
  }));

  app.get('/api/state', async () => state);

  app.post<{ Body: Action }>('/api/actions', async (req, reply) => {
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
      const next = await executeNetworkAction(req.body, userSession);
      return next;
    } catch (err) {
      reply.code(400);
      return { error: (err as Error).message };
    }
  });

  app.post('/api/reset', async () => {
    state = seed();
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

  app.post<{ Body?: { rawMessage?: string } }>('/api/network/hl7/send', async (req, reply) => {
    const raw =
      req.body?.rawMessage ??
      buildAdtMessage({ id: 'RAD-PING', issuer: 'RADFLOW', name: 'Ping Synthetic', dob: '1990-01-01', sex: 'O' }, 'A08');
    const validation = validateHl7Message(raw);
    try {
      const mllpRes = await hl7Engine.sendMllp(raw, { transaction: 'HL7-TEST' });
      return { ...mllpRes, validation };
    } catch (err) {
      reply.code(502);
      return { ok: false, error: (err as Error).message, validation };
    }
  });

  // ============================================================================
  // Phase 5: IHE WIA (DICOMweb QIDO-RS & WADO-RS) and IHE PIX / PDQ Endpoints
  // ============================================================================
  app.get<{ Querystring: { PatientID?: string; Modality?: string; StudyInstanceUID?: string } }>(
    '/api/dicomweb/studies',
    async (req) => {
      const { PatientID, Modality: mod, StudyInstanceUID } = req.query;
      const matches = state.studies.filter((st) => {
        if (!['STORED', 'ARCHIVED'].includes(st.status)) return false;
        if (PatientID && st.patientId !== PatientID) return false;
        if (mod && st.modality !== mod) return false;
        if (StudyInstanceUID && st.studyInstanceUid !== StudyInstanceUID) return false;
        return true;
      });
      return matches.map((st) => toDicomWebQidoStudy(st, state.patients.find((p) => p.id === st.patientId)));
    },
  );

  app.get<{ Params: { studyUid: string }; Querystring: { slice?: string } }>(
    '/api/dicomweb/studies/:studyUid',
    async (req, reply) => {
      const st = state.studies.find((s) => s.studyInstanceUid === req.params.studyUid || s.id === req.params.studyUid);
      if (!st) {
        reply.code(404);
        return { error: 'Study not found in WADO-RS archive' };
      }
      const p = state.patients.find((px) => px.id === st.patientId);
      const slice = Number(req.query.slice ?? 4);
      return buildDicomWebWadoStudy(st, p, slice);
    },
  );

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
      clockSkewMs: Math.floor(Math.random() * 6),
      lastSyncedAt: new Date().toISOString(),
    };
    return {
      transaction: 'ITI-1 Maintain Time (NTP)',
      ntpServer: securityConfig.ntpServer,
      clockSkewMs: securityConfig.clockSkewMs,
      withinIheOneSecondThreshold: securityConfig.clockSkewMs < 1000,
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
    await hl7Engine.stop();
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
  createRadFlowServer().then(async (ctx) => {
    await ctx.app.listen({ port, host: '127.0.0.1' });
    console.log(`RadFlow server listening on http://127.0.0.1:${port} (DIMSE :${ctx.getDicomConfig().risPort}, MLLP :${ctx.getHl7Config().port})`);
  });
}
