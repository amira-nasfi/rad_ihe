import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { seed, transition, type Action, type ActionMeta, type State } from '../shared/domain';
import { DicomServiceHub, DEFAULT_DICOM_CONFIG, type DicomNetworkConfig } from './dicomHub';
import {
  Hl7MllpEngine,
  DEFAULT_HL7_CONFIG,
  buildAdtMessage,
  buildOrderMessage,
  buildProcedureScheduledMessage,
  validateHl7Message,
  type Hl7Config,
} from './hl7Engine';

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
  async function executeNetworkAction(action: Action): Promise<State> {
    let meta: ActionMeta = { mode: 'network', ...action.meta };

    switch (action.type) {
      case 'register': {
        const patient = { issuer: 'RADFLOW', ...action.patient };
        const er7 = buildAdtMessage(patient, 'A04');
        const mllpRes = await hl7Engine.sendMllp(er7, { transaction: 'RAD-1' });
        meta = {
          mode: 'network',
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

      case 'order': {
        const patient = state.patients.find((p) => p.id === action.study.patientId);
        if (patient) {
          // Preview identifiers via a dry-run transition so the MLLP ORM/OMG message carries the exact Accession/Placer/Filler numbers
          const preview = transition(state, action);
          const created = preview.studies.find((s) => s.id === action.study.id);
          if (created) {
            const omgPlacer = buildOrderMessage(created, patient, { transaction: 'RAD-2', orderControl: 'NW' });
            const rad2Res = await hl7Engine.sendMllp(omgPlacer, { transaction: 'RAD-2' });
            const omgFiller = buildOrderMessage(created, patient, { transaction: 'RAD-3', orderControl: 'SC', orderStatus: 'SC' });
            const rad3Res = await hl7Engine.sendMllp(omgFiller, { transaction: 'RAD-3' });
            meta = {
              mode: 'network',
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
            mode: 'network',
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

      case 'query': {
        const mwlRes = await dicomHub.queryModalityWorklist({ device: action.device });
        meta = {
          mode: 'network',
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
            mode: 'network',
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
            mode: 'network',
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

      case 'store': {
        const study = state.studies.find((s) => s.id === action.id);
        const patient = study ? state.patients.find((p) => p.id === study.patientId) : undefined;
        if (study && patient) {
          const cstoreRes = await dicomHub.sendCStore(study, patient);
          meta = {
            mode: 'network',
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
            mode: 'network',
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
              mode: 'network',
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
              mode: 'network',
              protocol: 'DICOM C-STORE',
              transaction: 'RAD-8',
              raw: cstoreRes.raw,
              remote: cstoreRes.targetLabel,
            };
          }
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
  }));

  app.get('/api/state', async () => state);

  app.post<{ Body: Action }>('/api/actions', async (req, reply) => {
    try {
      const next = await executeNetworkAction(req.body);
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
    storedObjects: [...dicomHub.storedObjects.values()],
    deadLetters: hl7Engine.deadLetters,
  }));

  app.put<{ Body: { dicom?: Partial<DicomNetworkConfig>; hl7?: Partial<Hl7Config> } }>('/api/network/config', async (req) => {
    if (req.body.dicom) dicomConfig = { ...dicomConfig, ...req.body.dicom };
    if (req.body.hl7) hl7Config = { ...hl7Config, ...req.body.hl7 };
    return { dicom: dicomConfig, hl7: hl7Config };
  });

  app.post<{ Body?: { target?: 'ris' | 'orthanc'; host?: string; port?: number; calledAe?: string } }>('/api/network/echo', async (req) => {
    const target = req.body?.target ?? 'ris';
    const host = req.body?.host ?? (target === 'orthanc' ? dicomConfig.orthancHost : dicomConfig.risHost);
    const port = req.body?.port ?? (target === 'orthanc' ? dicomConfig.orthancDicomPort : dicomConfig.risPort);
    const calledAe = req.body?.calledAe ?? (target === 'orthanc' ? dicomConfig.orthancAeTitle : dicomConfig.risAeTitle);
    const res = await dicomHub.sendCEcho({ host, port, calledAe });
    return res;
  });

  app.post<{ Body?: { device?: string; modality?: 'CT' | 'MR' | 'XR'; patientId?: string; patientName?: string } }>('/api/network/mwl', async (req) => {
    const device = req.body?.device ?? 'CT-01';
    const res = await dicomHub.queryModalityWorklist({
      device,
      modality: req.body?.modality,
      patientId: req.body?.patientId,
      patientName: req.body?.patientName,
    });
    return res;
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
    stopAll,
  };
}

// Entrypoint when launched directly via `tsx server/index.ts`
const isMain = process.argv[1]?.replace(/\\/g, '/').endsWith('server/index.ts');
if (isMain) {
  const port = Number(process.env.PORT ?? 3001);
  createRadFlowServer().then(async (ctx) => {
    await ctx.app.listen({ port, host: '127.0.0.1' });
    console.log(`RadFlow server listening on http://127.0.0.1:${port} (DIMSE :${ctx.getDicomConfig().risPort}, MLLP :${ctx.getHl7Config().port})`);
  });
}
