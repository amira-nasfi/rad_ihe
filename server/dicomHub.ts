import dcmjsDimse, { type association, type Dataset as DatasetType, type Server as ServerType } from 'dcmjs-dimse';
import { newUid } from '../shared/domain/ids';
import type { Modality, Patient, State, Study } from '../shared/domain/types';
import { buildSyntheticDicomDataset, type SyntheticDicomResult } from './syntheticDicom';

const {
  Client,
  Dataset,
  Scp,
  Server,
  constants,
  requests,
  responses,
} = dcmjsDimse;

const {
  SopClass,
  StorageClass,
  TransferSyntax,
  Status: DimseStatus,
  PresentationContextResult,
} = constants;

const {
  CEchoRequest,
  CFindRequest,
  CStoreRequest,
  NCreateRequest,
  NSetRequest,
  NActionRequest,
  NEventReportRequest,
  CMoveRequest,
} = requests;

const {
  CEchoResponse,
  CFindResponse,
  CStoreResponse,
  NCreateResponse,
  NSetResponse,
  NActionResponse,
  NEventReportResponse,
} = responses;

export const STORAGE_COMMITMENT_PUSH_UID = '1.2.840.10008.1.20.1';
export const STORAGE_COMMITMENT_PUSH_INSTANCE_UID = '1.2.840.10008.1.20.1.1';
export const MPPS_SOP_CLASS_UID = SopClass.ModalityPerformedProcedureStep; // 1.2.840.10008.3.1.2.3.3
export const MWL_SOP_CLASS_UID = SopClass.ModalityWorklistInformationModelFind; // 1.2.840.10008.5.1.4.31
export const STUDY_ROOT_FIND_UID = SopClass.StudyRootQueryRetrieveInformationModelFind; // 1.2.840.10008.5.1.4.1.2.2.1
export const KOS_STORAGE_UID = '1.2.840.10008.5.1.4.1.1.88.59'; // Key Object Selection Document Storage (IOCM)

export type DicomNetworkConfig = {
  risAeTitle: string;
  risHost: string;
  risPort: number;
  pacsAeTitle: string;
  pacsHost: string;
  pacsPort: number;
  pacsTargetMode: 'internal' | 'orthanc';
  orthancHost: string;
  orthancDicomPort: number;
  orthancHttpUrl: string;
  orthancAeTitle: string;
  ppsManagerEnabled: boolean;
  connectTimeoutMs: number;
  associationTimeoutMs: number;
  pduTimeoutMs: number;
  maxRetries: number;
};

export const DEFAULT_DICOM_CONFIG: DicomNetworkConfig = {
  risAeTitle: 'RADFLOW_RIS',
  risHost: '127.0.0.1',
  risPort: 10404,
  pacsAeTitle: 'RADFLOW_PACS',
  pacsHost: '127.0.0.1',
  pacsPort: 10404,
  pacsTargetMode: 'internal',
  orthancHost: '127.0.0.1',
  orthancDicomPort: 4242,
  orthancHttpUrl: 'http://127.0.0.1:8042',
  orthancAeTitle: 'ORTHANC',
  ppsManagerEnabled: true,
  connectTimeoutMs: 3000,
  associationTimeoutMs: 3000,
  pduTimeoutMs: 5000,
  maxRetries: 2,
};

export type StoredDicomObject = {
  sopInstanceUid: string;
  sopClassUid: string;
  studyInstanceUid: string;
  seriesInstanceUid: string;
  studyId: string;
  patientId: string;
  accessionNumber: string;
  modality: Modality;
  storedAt: string;
  committed: boolean;
  commitmentTransactionUid?: string;
  tagsSummary: Record<string, unknown>;
};

const ACCEPTED_SYNTAXES = [
  TransferSyntax.ImplicitVRLittleEndian,
  TransferSyntax.ExplicitVRLittleEndian,
];

const ACCEPTED_ABSTRACT_SYNTAXES = new Set<string>([
  SopClass.Verification,
  MWL_SOP_CLASS_UID,
  MPPS_SOP_CLASS_UID,
  STORAGE_COMMITMENT_PUSH_UID,
  KOS_STORAGE_UID,
  StorageClass.CtImageStorage,
  StorageClass.MrImageStorage,
  StorageClass.ComputedRadiographyImageStorage,
  StorageClass.DigitalXRayImageStorageForPresentation,
  StorageClass.SecondaryCaptureImageStorage,
  SopClass.StudyRootQueryRetrieveInformationModelFind,
]);

export type DicomHubHooks = {
  getState: () => State;
  getConfig: () => DicomNetworkConfig;
  onStoredObject?: (obj: StoredDicomObject) => void;
};

/**
 * Formats a human-readable DIMSE command + dataset dump for display in the IHE Monitor v2.
 */
export function formatDimseDump(
  service: string,
  callingAe: string,
  calledAe: string,
  sopClassUid: string,
  elements: Record<string, unknown>,
): string {
  const lines = [
    `DIMSE ${service} (${callingAe} -> ${calledAe})`,
    `SOP Class UID : ${sopClassUid}`,
    `TransferSyntax: 1.2.840.10008.1.2 (Implicit VR Little Endian)`,
    '--- Dataset Elements ---',
  ];
  for (const [k, v] of Object.entries(elements)) {
    if (k === 'PixelData' || k === '_vrMap' || k === '_meta') continue;
    const val = typeof v === 'object' ? JSON.stringify(v) : String(v);
    lines.push(`${k.padEnd(32, ' ')} = ${val}`);
  }
  return lines.join('\n');
}

/**
 * Embedded multi-service DIMSE Server (SCP) and SCU Client supporting:
 * - C-ECHO Verification
 * - RAD-5 Modality Worklist C-FIND (Broad & Patient-Based queries)
 * - RAD-6 / RAD-7 MPPS N-CREATE & N-SET with PPS Manager forwarding
 * - RAD-8 C-STORE (Modality Images Stored)
 * - RAD-10 Storage Commitment Push Model (N-ACTION & N-EVENT-REPORT)
 */
export class DicomServiceHub {
  private server: ServerType | null = null;
  private listeningPort: number | null = null;
  public readonly storedObjects = new Map<string, StoredDicomObject>();
  public readonly mppsInstances = new Map<string, Record<string, unknown>>();
  public readonly receivedInstanceCounts = new Map<string, number>();
  private readonly pendingCommitments = new Map<string, {
    expected: Array<{ sopClassUid: string; sopInstanceUid: string }>;
    calledAe: string;
    resolve: (report: Record<string, any>) => void;
  }>();

  constructor(private readonly hooks: DicomHubHooks) {}

  start(port = this.hooks.getConfig().risPort): Promise<number> {
    if (this.server && this.listeningPort !== null) {
      return Promise.resolve(this.listeningPort);
    }
    const hub = this;

    class RadFlowDimseScp extends Scp {
      private callingAe = 'UNKNOWN_SCU';
      private calledAe = 'RADFLOW_RIS';

      associationRequested(assoc: association.Association) {
        this.callingAe = assoc.getCallingAeTitle() || 'UNKNOWN_SCU';
        this.calledAe = assoc.getCalledAeTitle() || 'RADFLOW_RIS';
        const contexts = assoc.getPresentationContexts();
        contexts.forEach((c: { id: number }) => {
          const pc = assoc.getPresentationContext(c.id);
          const abstractUid = pc.getAbstractSyntaxUid();
          if (ACCEPTED_ABSTRACT_SYNTAXES.has(abstractUid)) {
            const syntaxes = pc.getTransferSyntaxUids();
            const chosen = syntaxes.find((s) => ACCEPTED_SYNTAXES.includes(s));
            if (chosen) pc.setResult(PresentationContextResult.Accept, chosen);
            else pc.setResult(PresentationContextResult.RejectTransferSyntaxesNotSupported);
          } else {
            pc.setResult(PresentationContextResult.RejectAbstractSyntaxNotSupported);
          }
        });
        this.sendAssociationAccept();
      }

      associationReleaseRequested() {
        this.sendAssociationReleaseResponse();
      }

      cEchoRequest(request: InstanceType<typeof CEchoRequest>, callback: (res: InstanceType<typeof CEchoResponse>) => void) {
        const res = CEchoResponse.fromRequest(request);
        res.setStatus(DimseStatus.Success);
        callback(res);
      }

      cFindRequest(request: InstanceType<typeof CFindRequest>, callback: (res: Array<InstanceType<typeof CFindResponse>>) => void) {
        const sopUid = request.getAffectedSopClassUid();
        const queryDs = request.getDataset();
        const q = (queryDs?.getElements() ?? {}) as Record<string, unknown>;
        const state = hub.hooks.getState();

        // Phase 5: RAD-11 (Image Availability Query) & RAD-14 (Query Images) via Study Root C-FIND
        if (sopUid === STUDY_ROOT_FIND_UID) {
          const qStudyUid = typeof q.StudyInstanceUID === 'string' && q.StudyInstanceUID.trim() ? q.StudyInstanceUID.trim() : undefined;
          const qPatientId = typeof q.PatientID === 'string' && q.PatientID.trim() ? q.PatientID.trim() : undefined;
          const archivedStudies = state.studies.filter((st) => {
            if (!['STORED', 'ARCHIVED'].includes(st.status)) return false;
            if (qStudyUid && st.studyInstanceUid !== qStudyUid) return false;
            if (qPatientId && st.patientId !== qPatientId) return false;
            return true;
          });

          const pending: Array<InstanceType<typeof CFindResponse>> = archivedStudies.map((st) => {
            const p = state.patients.find((px) => px.id === st.patientId);
            const ds = new Dataset({
              QueryRetrieveLevel: 'STUDY',
              StudyInstanceUID: st.studyInstanceUid,
              StudyID: st.id,
              AccessionNumber: st.accessionNumber,
              PatientID: st.patientId,
              PatientName: (p?.name ?? st.patientId).replace(/\s+/g, '^'),
              Modality: st.modality,
              ModalitiesInStudy: st.modality,
              StudyDescription: st.examType,
              NumberOfStudyRelatedSeries: 1,
              NumberOfStudyRelatedInstances: 9,
              RetrieveAETitle: hub.hooks.getConfig().pacsAeTitle,
              InstanceAvailability: 'ONLINE',
            });
            const r = CFindResponse.fromRequest(request);
            r.setDataset(ds);
            r.setStatus(DimseStatus.Pending);
            return r;
          });
          const done = CFindResponse.fromRequest(request);
          done.setStatus(DimseStatus.Success);
          callback([...pending, done]);
          return;
        }

        const filterPatientId = typeof q.PatientID === 'string' && q.PatientID.trim() && q.PatientID !== '*' ? q.PatientID.trim() : undefined;
        const filterPatientName = typeof q.PatientName === 'string' && q.PatientName.trim() && q.PatientName !== '*' ? q.PatientName.replace(/\^/g, ' ').toLowerCase() : undefined;
        const spsSeq = Array.isArray(q.ScheduledProcedureStepSequence)
          ? (q.ScheduledProcedureStepSequence[0] as Record<string, unknown> | undefined)
          : (q.ScheduledProcedureStepSequence as Record<string, unknown> | undefined);
        const filterDevice = typeof spsSeq?.ScheduledStationAETitle === 'string' && spsSeq.ScheduledStationAETitle.trim()
          ? spsSeq.ScheduledStationAETitle.trim()
          : typeof q.ScheduledStationAETitle === 'string' && q.ScheduledStationAETitle.trim()
            ? q.ScheduledStationAETitle.trim()
            : undefined;
        const filterModality = typeof spsSeq?.Modality === 'string' && spsSeq.Modality.trim()
          ? spsSeq.Modality.trim()
          : typeof q.Modality === 'string' && q.Modality.trim()
            ? q.Modality.trim()
            : undefined;

        const matchingStudies = state.studies.filter((st) => {
          if (st.status !== 'SCHEDULED') return false;
          if (filterDevice && st.assignedDevice !== filterDevice) return false;
          if (filterModality && st.modality !== filterModality) return false;
          if (filterPatientId && st.patientId !== filterPatientId) return false;
          if (filterPatientName) {
            const p = state.patients.find((px) => px.id === st.patientId);
            if (!p || !p.name.toLowerCase().includes(filterPatientName)) return false;
          }
          return true;
        });

        const pendingResponses: Array<InstanceType<typeof CFindResponse>> = matchingStudies.map((st) => {
          const p = state.patients.find((px) => px.id === st.patientId);
          const dt = (st.scheduledAt ?? new Date().toISOString());
          const spsDate = dt.slice(0, 10).replace(/-/g, '');
          const spsTime = dt.slice(11, 19).replace(/:/g, '') || '090000';
          const ds = new Dataset({
            SpecificCharacterSet: 'ISO_IR 192',
            AccessionNumber: st.accessionNumber,
            PatientName: (p?.name ?? st.patientId).replace(/\s+/g, '^'),
            PatientID: st.patientId,
            IssuerOfPatientID: p?.issuer ?? 'RADFLOW',
            PatientBirthDate: (p?.dob ?? '1980-01-01').replace(/-/g, ''),
            PatientSex: p && ['M', 'F', 'O'].includes(p.sex) ? p.sex : 'O',
            StudyInstanceUID: st.studyInstanceUid,
            RequestedProcedureDescription: st.examType,
            RequestedProcedureID: st.requestedProcedureId,
            RequestedProcedurePriority: st.priority === 'URGENT' ? 'STAT' : 'ROUTINE',
            PlacerOrderNumberImagingServiceRequest: st.placerOrderNumber,
            FillerOrderNumberImagingServiceRequest: st.fillerOrderNumber,
            ScheduledProcedureStepSequence: [
              {
                Modality: st.modality,
                ScheduledStationAETitle: st.assignedDevice ?? `${st.modality}-01`,
                ScheduledProcedureStepStartDate: spsDate,
                ScheduledProcedureStepStartTime: spsTime,
                ScheduledProcedureStepDescription: st.examType,
                ScheduledProcedureStepID: st.scheduledSteps[0]?.id ?? `SPS-${st.id}`,
              },
            ],
          });
          const pending = CFindResponse.fromRequest(request);
          pending.setDataset(ds);
          pending.setStatus(DimseStatus.Pending);
          return pending;
        });

        const finalRes = CFindResponse.fromRequest(request);
        finalRes.setStatus(DimseStatus.Success);
        callback([...pendingResponses, finalRes]);
      }

      nCreateRequest(request: InstanceType<typeof NCreateRequest>, callback: (res: InstanceType<typeof NCreateResponse>) => void) {
        const state = hub.hooks.getState();
        const res = NCreateResponse.fromRequest(request);
        if (state.mismatch) {
          res.setStatus(DimseStatus.ProcessingFailure);
          callback(res);
          return;
        }
        const ds = (request.getDataset()?.getElements() ?? {}) as Record<string, unknown>;
        const uid = request.getAffectedSopInstanceUid() || newUid();
        hub.mppsInstances.set(uid, { ...ds, SOPInstanceUID: uid, callingAe: this.callingAe });
        res.setAffectedSopInstanceUid(uid);
        res.setStatus(DimseStatus.Success);
        callback(res);
      }

      nSetRequest(request: InstanceType<typeof NSetRequest>, callback: (res: InstanceType<typeof NSetResponse>) => void) {
        const res = NSetResponse.fromRequest(request);
        const uid = request.getRequestedSopInstanceUid();
        const ds = (request.getDataset()?.getElements() ?? {}) as Record<string, unknown>;
        const existing = hub.mppsInstances.get(uid);
        if (!existing || existing.PerformedProcedureStepStatus !== 'IN PROGRESS') {
          res.setStatus(DimseStatus.ProcessingFailure); callback(res); return;
        }
        hub.mppsInstances.set(uid, { ...existing, ...ds });
        res.setStatus(DimseStatus.Success);
        callback(res);
      }

      cStoreRequest(request: InstanceType<typeof CStoreRequest>, callback: (res: InstanceType<typeof CStoreResponse>) => void) {
        const state = hub.hooks.getState();
        const res = CStoreResponse.fromRequest(request);
        if (state.pacsFailure) {
          res.setStatus(DimseStatus.ProcessingFailure);
          callback(res);
          return;
        }
        const ds = (request.getDataset()?.getElements() ?? {}) as Record<string, unknown>;
        const sopInstanceUid = String(ds.SOPInstanceUID || request.getAffectedSopInstanceUid() || newUid());
        const sopClassUid = String(ds.SOPClassUID || request.getAffectedSopClassUid() || StorageClass.CtImageStorage);
        const studyInstanceUid = String(ds.StudyInstanceUID || '');
        const seriesInstanceUid = String(ds.SeriesInstanceUID || '');
        const studyId = String(ds.StudyID || '');
        const patientId = String(ds.PatientID || '');
        const accessionNumber = String(ds.AccessionNumber || '');
        const modality = (String(ds.Modality || 'CT') as Modality);

        const stored: StoredDicomObject = {
          sopInstanceUid,
          sopClassUid,
          studyInstanceUid,
          seriesInstanceUid,
          studyId,
          patientId,
          accessionNumber,
          modality,
          storedAt: new Date().toISOString(),
          committed: false,
          tagsSummary: {
            SOPClassUID: sopClassUid,
            SOPInstanceUID: sopInstanceUid,
            StudyInstanceUID: studyInstanceUid,
            SeriesInstanceUID: seriesInstanceUid,
            AccessionNumber: accessionNumber,
            PatientID: patientId,
            PatientName: ds.PatientName,
            Modality: modality,
            Rows: ds.Rows,
            Columns: ds.Columns,
          },
        };
        hub.storedObjects.set(sopInstanceUid, stored);
        hub.receivedInstanceCounts.set(sopInstanceUid, (hub.receivedInstanceCounts.get(sopInstanceUid) ?? 0) + 1);
        hub.hooks.onStoredObject?.(stored);
        res.setStatus(DimseStatus.Success);
        callback(res);
      }

      nActionRequest(request: InstanceType<typeof NActionRequest>, callback: (res: InstanceType<typeof NActionResponse>) => void) {
        const state = hub.hooks.getState();
        const res = NActionResponse.fromRequest(request);
        if (state.pacsFailure) {
          res.setStatus(DimseStatus.ProcessingFailure);
          callback(res);
          return;
        }
        const ds = (request.getDataset()?.getElements() ?? {}) as Record<string, unknown>;
        const txUid = String(ds.TransactionUID || newUid());
        const refSeq = Array.isArray(ds.ReferencedSOPSequence)
          ? (ds.ReferencedSOPSequence as Array<Record<string, unknown>>)
          : ds.ReferencedSOPSequence
            ? [ds.ReferencedSOPSequence as Record<string, unknown>]
            : [];
        res.setStatus(DimseStatus.Success);
        callback(res);
        // The archive responder generates the report, independently of the requesting SCU.
        const successful = refSeq.filter(item => {
          const stored = hub.storedObjects.get(String(item.ReferencedSOPInstanceUID));
          return stored?.sopClassUid === item.ReferencedSOPClassUID;
        });
        const failed = refSeq.filter(item => !successful.includes(item)).map(item => ({ ...item, FailureReason: 0x0112 }));
        const report = { TransactionUID: txUid, ReferencedSOPSequence: successful, FailedSOPSequence: failed };
        const calledAe = this.callingAe;
        const callingAe = this.calledAe;
        setImmediate(() => {
          const client = new Client();
          const event = new NEventReportRequest(STORAGE_COMMITMENT_PUSH_UID, STORAGE_COMMITMENT_PUSH_INSTANCE_UID, failed.length ? 2 : 1);
          event.setDataset(new Dataset(report));
          client.on('networkError', () => { /* requester times out; no fabricated confirmation */ });
          client.addRequest(event);
          client.send('127.0.0.1', hub.listeningPort ?? hub.hooks.getConfig().risPort, callingAe, calledAe);
        });
      }

      nEventReportRequest(request: InstanceType<typeof NEventReportRequest>, callback: (res: InstanceType<typeof NEventReportResponse>) => void) {
        const res = NEventReportResponse.fromRequest(request);
        const report = (request.getDataset()?.getElements() ?? {}) as Record<string, any>;
        const pending = hub.pendingCommitments.get(String(report.TransactionUID));
        if (!pending || this.callingAe !== pending.calledAe) {
          res.setStatus(DimseStatus.ProcessingFailure); callback(res); return;
        }
        const references = [...(report.ReferencedSOPSequence ?? []), ...(report.FailedSOPSequence ?? [])];
        if (references.some((r: Record<string, any>) => !pending.expected.some(i => i.sopInstanceUid === r.ReferencedSOPInstanceUID && i.sopClassUid === r.ReferencedSOPClassUID))) {
          res.setStatus(DimseStatus.ProcessingFailure); callback(res); return;
        }
        pending.resolve(report);
        res.setStatus(DimseStatus.Success);
        callback(res);
      }
    }

    return new Promise((resolve) => {
      this.server = new Server(RadFlowDimseScp);
      this.server.listen(port);
      this.listeningPort = port;
      resolve(port);
    });
  }

  stop() {
    if (this.server) {
      this.server.close();
      this.server = null;
      this.listeningPort = null;
    }
  }

  /**
   * Executes a real DICOM C-ECHO Verification SCU association to a target host/port.
   */
  async sendCEcho(opts?: { host?: string; port?: number; callingAe?: string; calledAe?: string }): Promise<{ ok: boolean; status: number; raw: string; latencyMs: number }> {
    const cfg = this.hooks.getConfig();
    const host = opts?.host ?? cfg.risHost;
    const port = opts?.port ?? (this.listeningPort ?? cfg.risPort);
    const callingAe = opts?.callingAe ?? 'RADFLOW_SCU';
    const calledAe = opts?.calledAe ?? cfg.risAeTitle;
    const t0 = Date.now();

    return new Promise((resolve, reject) => {
      const client = new Client();
      const req = new CEchoRequest();
      let status = -1;

      req.on('response', (res: InstanceType<typeof CEchoResponse>) => {
        status = res.getStatus();
      });
      client.on('networkError', (err: Error) => {
        reject(new Error(`DIMSE C-ECHO network error (${host}:${port}): ${err.message}`));
      });
      client.on('closed', () => {
        const latencyMs = Date.now() - t0;
        const raw = formatDimseDump('C-ECHO', callingAe, calledAe, SopClass.Verification, {
          Status: status === DimseStatus.Success ? '0x0000 (Success)' : `0x${status.toString(16)}`,
          Endpoint: `${host}:${port}`,
          LatencyMs: latencyMs,
        });
        resolve({ ok: status === DimseStatus.Success, status, raw, latencyMs });
      });
      client.addRequest(req);
      client.send(host, port, callingAe, calledAe, {
        connectTimeout: cfg.connectTimeoutMs,
        associationTimeout: cfg.associationTimeoutMs,
        pduTimeout: cfg.pduTimeoutMs,
      });
    });
  }

  /**
   * Executes RAD-5: Query Modality Worklist (DICOM MWL C-FIND SCU -> RIS MWL SCP).
   */
  async queryModalityWorklist(query: {
    device: string;
    modality?: Modality;
    patientId?: string;
    patientName?: string;
  }): Promise<{ matches: Array<Record<string, unknown>>; raw: string; queryType: 'BROAD' | 'PATIENT_BASED' }> {
    const cfg = this.hooks.getConfig();
    const port = this.listeningPort ?? cfg.risPort;
    const callingAe = query.device || 'CT-01';
    const calledAe = cfg.risAeTitle;
    const queryType = query.patientId || query.patientName ? 'PATIENT_BASED' : 'BROAD';

    const queryElements: Record<string, unknown> = {
      SpecificCharacterSet: 'ISO_IR 192',
      AccessionNumber: '',
      PatientName: query.patientName ?? '',
      PatientID: query.patientId ?? '',
      PatientBirthDate: '',
      PatientSex: '',
      StudyInstanceUID: '',
      RequestedProcedureDescription: '',
      RequestedProcedureID: '',
      ScheduledProcedureStepSequence: [
        {
          Modality: query.modality ?? '',
          ScheduledStationAETitle: query.device,
          ScheduledProcedureStepStartDate: '',
          ScheduledProcedureStepStartTime: '',
          ScheduledProcedureStepDescription: '',
          ScheduledProcedureStepID: '',
        },
      ],
    };

    return new Promise((resolve, reject) => {
      const client = new Client();
      const req = CFindRequest.createWorklistFindRequest(queryElements);
      const matches: Array<Record<string, unknown>> = [];
      let finalStatus = -1;

      req.on('response', (res: InstanceType<typeof CFindResponse>) => {
        if (res.getStatus() !== DimseStatus.Pending) finalStatus = res.getStatus();
        if (res.getStatus() === DimseStatus.Pending && res.hasDataset()) {
          const ds = res.getDataset();
          if (ds) matches.push(ds.getElements());
        }
      });
      client.on('networkError', (err: Error) => {
        reject(new Error(`RAD-5 MWL C-FIND network error: ${err.message}`));
      });
      client.on('closed', () => {
        if (finalStatus !== 0) { reject(new Error(`MWL C-FIND failed or missing final response: ${finalStatus}`)); return; }
        const raw = [
          formatDimseDump(`C-FIND-RQ [RAD-5 ${queryType}]`, callingAe, calledAe, MWL_SOP_CLASS_UID, queryElements),
          `--- C-FIND-RSP (${matches.length} Pending Matches, Final Status 0x0000 Success) ---`,
          ...matches.map((m, idx) =>
            `[Match #${idx + 1}] PatientID=${m.PatientID} PatientName=${m.PatientName} Accession=${m.AccessionNumber} StudyUID=${m.StudyInstanceUID}`,
          ),
        ].join('\n');
        resolve({ matches, raw, queryType });
      });

      client.addRequest(req);
      client.send(cfg.risHost, port, callingAe, calledAe);
    });
  }

  /**
   * Executes RAD-6: Modality Procedure Step In Progress (DICOM MPPS N-CREATE SCU -> PPS Manager SCP).
   */
  async sendMppsInProgress(study: Study, patient: Patient): Promise<{ ok: boolean; ppsUid: string; status: number; raw: string; forwardedTo: string[] }> {
    const cfg = this.hooks.getConfig();
    const port = this.listeningPort ?? cfg.risPort;
    const callingAe = study.assignedDevice ?? `${study.modality}-01`;
    const calledAe = cfg.risAeTitle;
    const ppsUid = `${study.studyInstanceUid}.${study.performedSteps.length + 1}`;
    const now = new Date().toISOString();
    const startDate = now.slice(0, 10).replace(/-/g, '');
    const startTime = now.slice(11, 19).replace(/:/g, '');

    const mppsCreateElements: Record<string, unknown> = {
      SpecificCharacterSet: 'ISO_IR 192',
      PerformedProcedureStepStatus: 'IN PROGRESS',
      PerformedProcedureStepID: `PPS-${study.id}`,
      PerformedStationAETitle: callingAe,
      PerformedStationName: callingAe,
      PerformedProcedureStepStartDate: startDate,
      PerformedProcedureStepStartTime: startTime,
      PerformedProcedureStepDescription: study.examType,
      Modality: study.modality,
      PatientName: patient.name.replace(/\s+/g, '^'),
      PatientID: patient.id,
      IssuerOfPatientID: patient.issuer || 'RADFLOW',
      PatientBirthDate: patient.dob.replace(/-/g, ''),
      PatientSex: ['M', 'F', 'O'].includes(patient.sex) ? patient.sex : 'O',
      ScheduledStepAttributesSequence: [
        {
          StudyInstanceUID: study.studyInstanceUid,
          AccessionNumber: study.accessionNumber,
          PlacerOrderNumberImagingServiceRequest: study.placerOrderNumber,
          FillerOrderNumberImagingServiceRequest: study.fillerOrderNumber,
          RequestedProcedureID: study.requestedProcedureId,
          RequestedProcedureDescription: study.examType,
          ScheduledProcedureStepID: study.scheduledSteps[0]?.id ?? `SPS-${study.id}`,
          ScheduledProcedureStepDescription: study.examType,
        },
      ],
    };

    return new Promise((resolve, reject) => {
      const client = new Client();
      const req = new NCreateRequest(MPPS_SOP_CLASS_UID, ppsUid);
      req.setDataset(new Dataset(mppsCreateElements));
      let status = -1;

      req.on('response', (res: InstanceType<typeof NCreateResponse>) => {
        status = res.getStatus();
      });
      client.on('networkError', (err: Error) => {
        reject(new Error(`RAD-6 MPPS N-CREATE network error: ${err.message}`));
      });
      client.on('closed', () => {
        const forwardedTo = cfg.ppsManagerEnabled ? ['PPS Manager + DSS/Order Filler (grouped); Image Manager forwarding not implemented'] : ['DSS/Order Filler (PPSM forwarding disabled)'];
        const raw = [
          formatDimseDump('N-CREATE-RQ [RAD-6 MPPS IN PROGRESS]', callingAe, calledAe, MPPS_SOP_CLASS_UID, {
            AffectedSOPInstanceUID: ppsUid,
            ...mppsCreateElements,
          }),
          `--- N-CREATE-RSP Status: 0x${Math.max(0, status).toString(16).padStart(4, '0')} ---`,
          `PPS Manager Forwarding: ${forwardedTo.join(', ')}`,
        ].join('\n');
        resolve({ ok: status === DimseStatus.Success, ppsUid, status, raw, forwardedTo });
      });

      client.addRequest(req);
      client.send(cfg.risHost, port, callingAe, calledAe);
    });
  }

  /**
   * Executes RAD-7: Modality Procedure Step Completed / Discontinued (DICOM MPPS N-SET SCU -> PPS Manager SCP).
   */
  async sendMppsCompleted(
    study: Study,
    ppsStatus: 'COMPLETED' | 'DISCONTINUED' = 'COMPLETED',
    realSeries?: { seriesUid: string; instances: Array<{ sopClassUid: string; sopInstanceUid: string }> },
  ): Promise<{ ok: boolean; ppsUid: string; status: number; raw: string; forwardedTo: string[] }> {
    const cfg = this.hooks.getConfig();
    const port = this.listeningPort ?? cfg.risPort;
    const callingAe = study.assignedDevice ?? `${study.modality}-01`;
    const calledAe = cfg.risAeTitle;
    const latestStep = study.performedSteps[study.performedSteps.length - 1];
    const ppsUid = latestStep?.uid ?? `${study.studyInstanceUid}.1`;
    const now = new Date().toISOString();
    const endDate = now.slice(0, 10).replace(/-/g, '');
    const endTime = now.slice(11, 19).replace(/:/g, '');

    const mppsSetElements: Record<string, unknown> = {
      PerformedProcedureStepStatus: ppsStatus,
      PerformedProcedureStepEndDate: endDate,
      PerformedProcedureStepEndTime: endTime,
      PerformedSeriesSequence: [
        {
          PerformingPhysicianName: 'DR^SYNTHETIC^TEACHING',
          ProtocolName: `${study.modality}_${realSeries ? 'AUTHORIZED_DEMO' : 'SYNTHETIC'}`,
          SeriesInstanceUID: realSeries?.seriesUid ?? `${study.studyInstanceUid}.10`,
          SeriesDescription: `${study.examType} ${realSeries ? 'demonstration copy' : 'synthetic series'}`,
          RetrieveAETitle: cfg.pacsTargetMode === 'orthanc' ? cfg.orthancAeTitle : cfg.pacsAeTitle,
          ...(realSeries ? { ReferencedImageSequence: realSeries.instances.map(i => ({ ReferencedSOPClassUID: i.sopClassUid, ReferencedSOPInstanceUID: i.sopInstanceUid })) } : {}),
        },
      ],
    };

    return new Promise((resolve, reject) => {
      const client = new Client();
      const req = new NSetRequest(MPPS_SOP_CLASS_UID, ppsUid);
      req.setDataset(new Dataset(mppsSetElements));
      let status = -1;

      req.on('response', (res: InstanceType<typeof NSetResponse>) => {
        status = res.getStatus();
      });
      client.on('networkError', (err: Error) => {
        reject(new Error(`RAD-7 MPPS N-SET network error: ${err.message}`));
      });
      client.on('closed', () => {
        const forwardedTo = cfg.ppsManagerEnabled ? ['PPS Manager + DSS/Order Filler (grouped); Image Manager forwarding not implemented'] : ['DSS/Order Filler (PPSM forwarding disabled)'];
        const raw = [
          formatDimseDump(`N-SET-RQ [RAD-7 MPPS ${ppsStatus}]`, callingAe, calledAe, MPPS_SOP_CLASS_UID, {
            RequestedSOPInstanceUID: ppsUid,
            ...mppsSetElements,
          }),
          `--- N-SET-RSP Status: 0x${Math.max(0, status).toString(16).padStart(4, '0')} ---`,
          `PPS Manager Forwarding: ${forwardedTo.join(', ')}`,
        ].join('\n');
        resolve({ ok: status === DimseStatus.Success, ppsUid, status, raw, forwardedTo });
      });

      client.addRequest(req);
      client.send(cfg.risHost, port, callingAe, calledAe);
    });
  }

  /**
   * Executes RAD-8: Modality Images Stored (DICOM C-STORE SCU -> Image Archive SCP or Orthanc).
   */
  async sendCStore(study: Study, patient: Patient): Promise<{ ok: boolean; status: number; synthetic: SyntheticDicomResult; raw: string; targetLabel: string }> {
    const cfg = this.hooks.getConfig();
    const useOrthanc = cfg.pacsTargetMode === 'orthanc';
    const host = useOrthanc ? cfg.orthancHost : cfg.pacsHost;
    const port = useOrthanc ? cfg.orthancDicomPort : (this.listeningPort ?? cfg.pacsPort);
    const callingAe = study.assignedDevice ?? `${study.modality}-01`;
    const calledAe = useOrthanc ? cfg.orthancAeTitle : cfg.pacsAeTitle;
    const synthetic = buildSyntheticDicomDataset(study, patient, 0);

    return new Promise((resolve, reject) => {
      const client = new Client();
      const req = new CStoreRequest(synthetic.dataset);
      let status = -1;

      req.on('response', (res: InstanceType<typeof CStoreResponse>) => {
        status = res.getStatus();
      });
      client.on('networkError', (err: Error) => {
        reject(new Error(`RAD-8 C-STORE network error (${host}:${port}): ${err.message}`));
      });
      client.on('closed', () => {
        const targetLabel = `${calledAe}@${host}:${port}`;
        const raw = [
          formatDimseDump('C-STORE-RQ [RAD-8 Modality Images Stored]', callingAe, calledAe, synthetic.sopClassUid, synthetic.tagsSummary),
          `--- C-STORE-RSP Status: 0x${Math.max(0, status).toString(16).padStart(4, '0')} (${status === DimseStatus.Success ? 'Success' : 'Failed'}) ---`,
          `Target Archive: ${targetLabel}`,
        ].join('\n');
        resolve({ ok: status === DimseStatus.Success, status, synthetic, raw, targetLabel });
      });

      client.addRequest(req);
      client.send(host, port, callingAe, calledAe);
    });
  }

  /**
   * Executes RAD-10: Storage Commitment Push Model (N-ACTION request followed by N-EVENT-REPORT confirmation).
   */
  async sendStorageCommitment(
    study: Study, sopClassUid: string, sopInstanceUid: string,
    instances = [{ sopClassUid, sopInstanceUid }],
  ): Promise<{ ok: boolean; transactionUid: string; status: number; raw: string }> {
    const cfg = this.hooks.getConfig();
    const external = cfg.pacsTargetMode === 'orthanc';
    const host = external ? cfg.orthancHost : cfg.pacsHost;
    const port = external ? cfg.orthancDicomPort : (this.listeningPort ?? cfg.pacsPort);
    const calledAe = external ? cfg.orthancAeTitle : cfg.pacsAeTitle;
    // Stable callback AE registered with Orthanc, independent of scanner station.
    const callingAe = 'RADFLOW_SCU';
    const transactionUid = newUid();
    const elements = { TransactionUID: transactionUid, ReferencedSOPSequence: instances.map(i => ({
      ReferencedSOPClassUID: i.sopClassUid, ReferencedSOPInstanceUID: i.sopInstanceUid,
    })) };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let complete: (report: Record<string, any>) => void = () => {};
    const reportPromise = new Promise<Record<string, any>>(resolve => { complete = resolve; });
    this.pendingCommitments.set(transactionUid, { expected: instances, calledAe, resolve: complete });
    try {
      const status = await new Promise<number>((resolve, reject) => {
        const client = new Client();
        const req = new NActionRequest(STORAGE_COMMITMENT_PUSH_UID, STORAGE_COMMITMENT_PUSH_INSTANCE_UID, 1);
        req.setDataset(new Dataset(elements));
        let observed = -1;
        req.on('response', (res: InstanceType<typeof NActionResponse>) => { observed = res.getStatus(); });
        client.on('networkError', reject);
        client.on('closed', () => resolve(observed));
        client.addRequest(req);
        client.send(host, port, callingAe, calledAe, { connectTimeout: cfg.connectTimeoutMs, associationTimeout: cfg.associationTimeoutMs, pduTimeout: cfg.pduTimeoutMs });
      });
      const requestRaw = formatDimseDump('N-ACTION-RQ [RAD-10]', callingAe, calledAe, STORAGE_COMMITMENT_PUSH_UID, elements);
      if (status !== 0) return { ok: false, transactionUid, status, raw: requestRaw + '\nN-ACTION rejected: ' + status };
      const report = await Promise.race([reportPromise, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Storage Commitment pending: N-ACTION accepted, no correlated archive N-EVENT-REPORT received. Sources retained.')), Math.max(cfg.pduTimeoutMs, 10000));
      })]);
      const success = Array.isArray(report.ReferencedSOPSequence) ? report.ReferencedSOPSequence : [];
      const failed = Array.isArray(report.FailedSOPSequence) ? report.FailedSOPSequence : [];
      const ok = !failed.length && instances.every(i => success.some((r: Record<string, any>) =>
        r.ReferencedSOPInstanceUID === i.sopInstanceUid && r.ReferencedSOPClassUID === i.sopClassUid));
      for (const item of instances) {
        const obj = this.storedObjects.get(item.sopInstanceUid);
        if (obj && success.some((r: Record<string, any>) => r.ReferencedSOPInstanceUID === item.sopInstanceUid && r.ReferencedSOPClassUID === item.sopClassUid)) {
          obj.committed = true; obj.commitmentTransactionUid = transactionUid;
        }
      }
      return { ok, transactionUid, status: ok ? 0 : 0x0112, raw: requestRaw + '\nN-ACTION-RSP: 0x0000 (request accepted only)\n' +
        formatDimseDump('N-EVENT-REPORT-RQ [RAD-10 archive result]', calledAe, callingAe, STORAGE_COMMITMENT_PUSH_UID, report) };
    } finally {
      if (timer) clearTimeout(timer);
      this.pendingCommitments.delete(transactionUid);
    }
  }

  /**
   * Executes RAD-11 (Image Availability Query) or RAD-14 (Query Images) via Study Root C-FIND.
   */
  async queryStudyRoot(
    query: { studyInstanceUid?: string; patientId?: string; transaction?: 'RAD-11' | 'RAD-14' },
  ): Promise<{ matches: Array<Record<string, unknown>>; raw: string }> {
    const cfg = this.hooks.getConfig();
    const external = cfg.pacsTargetMode === 'orthanc';
    const port = external ? cfg.orthancDicomPort : (this.listeningPort ?? cfg.pacsPort);
    const tx = query.transaction ?? 'RAD-14';
    const callingAe = tx === 'RAD-11' ? cfg.risAeTitle : 'RADFLOW_DISPLAY';
    const calledAe = external ? cfg.orthancAeTitle : cfg.pacsAeTitle;

    const queryElements: Record<string, unknown> = {
      QueryRetrieveLevel: 'STUDY',
      StudyInstanceUID: query.studyInstanceUid ?? '',
      PatientID: query.patientId ?? '',
      AccessionNumber: '',
      StudyDescription: '',
      ModalitiesInStudy: '',
      NumberOfStudyRelatedInstances: '',
      InstanceAvailability: '',
    };

    return new Promise((resolve, reject) => {
      const client = new Client();
      const req = CFindRequest.createStudyFindRequest(queryElements);
      const matches: Array<Record<string, unknown>> = [];
      let finalStatus = -1;

      req.on('response', (res: InstanceType<typeof CFindResponse>) => {
        if (res.getStatus() !== DimseStatus.Pending) finalStatus = res.getStatus();
        if (res.getStatus() === DimseStatus.Pending && res.hasDataset()) {
          const ds = res.getDataset();
          if (ds) matches.push(ds.getElements());
        }
      });
      client.on('networkError', (err: Error) => {
        reject(new Error(`${tx} Study Root C-FIND network error: ${err.message}`));
      });
      client.on('closed', () => {
        if (finalStatus !== 0) { reject(new Error(`Study C-FIND failed or missing final response: ${finalStatus}`)); return; }
        const raw = [
          formatDimseDump(`C-FIND-RQ [${tx} Study Root Query]`, callingAe, calledAe, STUDY_ROOT_FIND_UID, queryElements),
          `--- C-FIND-RSP (${matches.length} Study Matches, Final Status 0x0000 Success) ---`,
          ...matches.map((m, idx) =>
            `[Study #${idx + 1}] StudyUID=${m.StudyInstanceUID} Accession=${m.AccessionNumber} Availability=${m.InstanceAvailability} Instances=${m.NumberOfStudyRelatedInstances}`,
          ),
        ].join('\n');
        resolve({ matches, raw });
      });

      client.addRequest(req);
      client.send(external ? cfg.orthancHost : cfg.pacsHost, port, callingAe, calledAe);
    });
  }

  async retrieveStudy(study: Study, expectedUids: string[]) {
    const cfg = this.hooks.getConfig();
    if (cfg.pacsTargetMode !== 'orthanc') throw new Error('C-MOVE retrieval requires Orthanc.');
    const before = new Map(expectedUids.map(uid => [uid, this.receivedInstanceCounts.get(uid) ?? 0]));
    const query = await this.queryStudyRoot({studyInstanceUid: study.studyInstanceUid, transaction: 'RAD-14'});
    if (!query.matches.length) throw new Error('Study not found by archive C-FIND.');
    const status = await new Promise<number>((resolve, reject) => {
      const client = new Client();
      const req = CMoveRequest.createStudyMoveRequest('RADFLOW_DISPLAY', study.studyInstanceUid);
      let finalStatus = -1;
      req.on('response', response => { if (response.getStatus() !== DimseStatus.Pending) finalStatus = response.getStatus(); });
      client.on('networkError', reject); client.on('closed', () => resolve(finalStatus));
      client.addRequest(req); client.send(cfg.orthancHost, cfg.orthancDicomPort, 'RADFLOW_SCU', cfg.orthancAeTitle,
        { connectTimeout: cfg.connectTimeoutMs, associationTimeout: cfg.associationTimeoutMs, pduTimeout: cfg.pduTimeoutMs });
    });
    const received = expectedUids.filter(uid => (this.receivedInstanceCounts.get(uid) ?? 0) > (before.get(uid) ?? 0));
    return { ok: status === 0 && received.length === expectedUids.length, status, received,
      raw: query.raw + '\nC-MOVE-RQ [RAD-16] Destination=RADFLOW_DISPLAY StudyInstanceUID=' + study.studyInstanceUid +
        '\nC-MOVE-RSP final=' + status + '\nC-STORE callbacks observed=' + JSON.stringify(received) };
  }

  /**
   * Executes IHE IOCM (RAD-66) by storing a DICOM Key Object Selection (KOS) Rejection Note via C-STORE.
   */
  async sendIocmKosRejection(
    study: Study,
    patient: Patient,
    reasonCode: string,
    reasonTitle: string,
    comment: string,
  ): Promise<{ ok: boolean; kosUid: string; status: number; raw: string }> {
    const cfg = this.hooks.getConfig();
    const port = this.listeningPort ?? cfg.pacsPort;
    const callingAe = study.assignedDevice ?? 'RADFLOW_DISPLAY';
    const calledAe = cfg.pacsAeTitle;
    const kosUid = newUid();
    const now = new Date().toISOString();
    const dt = now.slice(0, 10).replace(/-/g, '');
    const tm = now.slice(11, 19).replace(/:/g, '');

    const kosElements: Record<string, unknown> = {
      SOPClassUID: KOS_STORAGE_UID,
      SOPInstanceUID: kosUid,
      StudyDate: dt,
      StudyTime: tm,
      ContentDate: dt,
      ContentTime: tm,
      AccessionNumber: study.accessionNumber,
      Modality: 'KO',
      PatientName: patient.name.replace(/\s+/g, '^'),
      PatientID: patient.id,
      IssuerOfPatientID: patient.issuer || 'RADFLOW',
      PatientBirthDate: patient.dob.replace(/-/g, ''),
      PatientSex: ['M', 'F', 'O'].includes(patient.sex) ? patient.sex : 'O',
      StudyInstanceUID: study.studyInstanceUid,
      SeriesInstanceUID: `${study.studyInstanceUid}.88`,
      StudyID: study.id,
      SeriesNumber: 88,
      InstanceNumber: 1,
      ValueType: 'CONTAINER',
      ContinuityOfContent: 'SEPARATE',
      ConceptNameCodeSequence: [
        {
          CodeValue: reasonCode,
          CodingSchemeDesignator: 'DCM',
          CodeMeaning: reasonTitle,
        },
      ],
      TextValue: comment,
    };

    const dataset = new Dataset(kosElements, TransferSyntax.ImplicitVRLittleEndian);

    return new Promise((resolve, reject) => {
      const client = new Client();
      const req = new CStoreRequest(dataset);
      let status = -1;

      req.on('response', (res: InstanceType<typeof CStoreResponse>) => {
        status = res.getStatus();
      });
      client.on('networkError', (err: Error) => {
        reject(new Error(`IOCM KOS C-STORE network error: ${err.message}`));
      });
      client.on('closed', () => {
        const raw = [
          formatDimseDump('C-STORE-RQ [RAD-66 IOCM Key Object Selection Rejection]', callingAe, calledAe, KOS_STORAGE_UID, kosElements),
          `--- C-STORE-RSP Status: 0x${Math.max(0, status).toString(16).padStart(4, '0')} ---`,
        ].join('\n');
        resolve({ ok: status === DimseStatus.Success, kosUid, status, raw });
      });

      client.addRequest(req);
      client.send(cfg.pacsHost, port, callingAe, calledAe);
    });
  }
}
