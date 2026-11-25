import { completeStudy } from './seed';
import { deviceFor } from './ids';
import type { Action, ActionMeta, InteropEvent, PerformedStep, Protocol, State, Status, Study } from './types';

const eventId = () => crypto.randomUUID();

type EmitArgs = {
  operation: string;
  protocol: Protocol;
  from: string;
  to: string;
  transaction?: string;
  payload: unknown;
  studyId?: string;
  failed?: boolean;
};

function makeEmitter(state: State, meta: ActionMeta | undefined) {
  return (a: EmitArgs) => {
    const event: InteropEvent = {
      id: eventId(),
      timestamp: new Date().toISOString(),
      actorFrom: a.from,
      actorTo: a.to,
      operation: a.operation,
      protocol: meta?.protocol ?? a.protocol,
      status: a.failed ? 'FAILED' : 'SUCCESS',
      studyId: a.studyId,
      transaction: meta?.transaction ?? a.transaction,
      mode: meta?.mode ?? 'simulated',
      raw: meta?.raw,
      remote: meta?.remote,
      payload: JSON.stringify({ simulated: (meta?.mode ?? 'simulated') === 'simulated', ...(a.payload as object), ...meta?.payload }, null, 2),
    };
    state.events.unshift(event);
  };
}

function expectStatus(study: Study, status: Status) {
  if (study.status !== status) throw new Error(`This action requires ${status}. Current state: ${study.status}.`);
}

/**
 * Pure state transition for every workflow action. Throws a user-readable Error for invalid input.
 * `action.meta` lets protocol adapters mark an event as network traffic and attach the raw message.
 */
export function transition(previous: State, action: Action): State {
  const s: State = structuredClone(previous);
  const emit = makeEmitter(s, action.meta);

  switch (action.type) {
    case 'inject': {
      s[action.kind] = action.value;
      if (!action.value) {
        const marker = action.kind === 'mismatch' ? 'Identity' : 'C-STORE';
        s.events.filter((e) => e.status === 'FAILED' && e.operation.includes(marker)).forEach((e) => (e.resolved = true));
      }
      return s;
    }

    case 'verify': {
      if (!s.patients.some((p) => p.id === action.patientId)) throw new Error('Patient not found.');
      emit({ operation: 'Existing fictional identity verified', protocol: 'internal simulation', from: 'ADT Patient Registration', to: 'DSS/Order Filler', payload: { patientId: action.patientId } });
      return s;
    }

    case 'register': {
      const p = { issuer: 'RADFLOW', ...action.patient };
      if (!p.id.trim() || !p.name.trim() || !p.dob || !Number.isFinite(Date.parse(p.dob)) || Date.parse(p.dob) > Date.now()) {
        throw new Error('Enter a valid ID, name and birth date.');
      }
      if (s.patients.some((x) => x.id === p.id)) throw new Error('Patient ID already exists.');
      s.patients.push(p);
      emit({ operation: 'Patient registration', protocol: 'HL7 v2-style', from: 'ADT Patient Registration', to: 'DSS/Order Filler', transaction: 'RAD-1', payload: { example: 'ADT-style registration', patient: p } });
      return s;
    }

    case 'order': {
      const o = action.study;
      if (!s.patients.some((p) => p.id === o.patientId) || !o.examType.trim() || !o.indication.trim()) {
        throw new Error('Select a patient and enter an exam and indication.');
      }
      if (s.studies.some((x) => x.id === o.id)) throw new Error('Study ID already exists.');
      const study = completeStudy({ ...o, status: 'REQUESTED' }, s.studies);
      s.studies.push(study);
      emit({ operation: 'Imaging order', protocol: 'HL7 v2-style', from: 'Order Placer', to: 'DSS/Order Filler', transaction: 'RAD-2', payload: { example: 'ORM-style order', order: study }, studyId: study.id });
      return s;
    }

    case 'query': {
      const matches = s.studies.filter((x) => x.status === 'SCHEDULED' && x.assignedDevice === action.device);
      emit({ operation: 'Modality Worklist query', protocol: 'DICOM MWL', from: 'Acquisition Modality', to: 'DSS/Order Filler', transaction: 'RAD-5', payload: { device: action.device, service: 'C-FIND (educational approximation)', matches: matches.map((x) => x.id) } });
      return s;
    }
  }

  const study = s.studies.find((x) => x.id === action.id);
  if (!study) throw new Error('Study not found.');

  switch (action.type) {
    case 'view': {
      expectStatus(study, 'ARCHIVED');
      emit({ operation: 'Synthetic study retrieved', protocol: 'internal simulation', from: 'Image Display', to: 'Image Archive', transaction: 'RAD-16', payload: { imageId: study.imageId }, studyId: study.id });
      return s;
    }

    case 'schedule': {
      expectStatus(study, 'REQUESTED');
      if (action.device !== deviceFor(study.modality) || !Number.isFinite(Date.parse(action.at))) {
        throw new Error('Choose a matching device and a valid appointment.');
      }
      study.status = 'SCHEDULED';
      study.assignedDevice = action.device;
      study.scheduledAt = action.at;
      study.scheduledSteps = [{ id: `SPS-${study.id}`, modality: study.modality, device: action.device, scheduledAt: action.at, description: study.examType }];
      emit({ operation: 'Appointment scheduled', protocol: 'HL7 v2-style', from: 'DSS/Order Filler', to: 'Image Manager', transaction: 'RAD-4', studyId: study.id, payload: { educationalNotice: 'Procedure Scheduled goes to the Image Manager; the modality learns of it by querying the worklist (RAD-5)', device: action.device, at: action.at, accessionNumber: study.accessionNumber } });
      return s;
    }

    case 'start': {
      expectStatus(study, 'SCHEDULED');
      if (s.mismatch) {
        emit({ operation: 'Identity verification failed', protocol: 'internal simulation', from: 'Acquisition Modality', to: 'ADT Patient Registration', studyId: study.id, failed: true, payload: { reason: 'Injected patient-ID mismatch', expected: study.patientId, received: 'RAD-MISMATCH', recovery: 'Resolve patient-ID mismatch, then retry Start Acquisition.' } });
        return s;
      }
      const step: PerformedStep = { uid: `${study.studyInstanceUid}.${study.performedSteps.length + 1}`, scheduledStepId: study.scheduledSteps[0]?.id ?? `SPS-${study.id}`, status: 'IN PROGRESS', startedAt: new Date().toISOString(), instances: [] };
      study.status = 'IN_PROGRESS';
      study.performedSteps.push(step);
      emit({ operation: 'MPPS in progress', protocol: 'DICOM MPPS', from: 'Acquisition Modality', to: 'PPS Manager', transaction: 'RAD-6', studyId: study.id, payload: { service: 'N-CREATE', performedProcedureStepStatus: 'IN PROGRESS', ppsUid: step.uid, forwardedTo: ['DSS/Order Filler', 'Image Manager'] } });
      return s;
    }

    case 'complete': {
      expectStatus(study, 'IN_PROGRESS');
      study.status = 'ACQUIRED';
      study.imageId = `SYNTH-${study.id}`;
      study.acquiredAt = new Date().toISOString();
      const step = study.performedSteps[study.performedSteps.length - 1];
      if (step) {
        step.status = 'COMPLETED';
        step.endedAt = study.acquiredAt;
        step.instances = [study.imageId];
      }
      emit({ operation: 'MPPS completed', protocol: 'DICOM MPPS', from: 'Acquisition Modality', to: 'PPS Manager', transaction: 'RAD-7', studyId: study.id, payload: { service: 'N-SET', performedProcedureStepStatus: 'COMPLETED', syntheticImage: study.imageId, forwardedTo: ['DSS/Order Filler', 'Image Manager'] } });
      return s;
    }

    case 'store': {
      expectStatus(study, 'ACQUIRED');
      if (s.pacsFailure) {
        emit({ operation: 'C-STORE transfer failed', protocol: 'DICOM C-STORE', from: 'Acquisition Modality', to: 'Image Archive', transaction: 'RAD-8', studyId: study.id, failed: true, payload: { reason: 'Injected PACS transfer failure', recovery: 'Resolve PACS failure, then retry Send to PACS.' } });
        return s;
      }
      study.status = 'STORED';
      emit({ operation: 'C-STORE image stored', protocol: 'DICOM C-STORE', from: 'Acquisition Modality', to: 'Image Archive', transaction: 'RAD-8', studyId: study.id, payload: { imageId: study.imageId, studyInstanceUid: study.studyInstanceUid, synthetic: true, nextStep: 'Request Storage Commitment [RAD-10]' } });
      return s;
    }

    case 'commit': {
      if (study.status !== 'STORED' && study.status !== 'ACQUIRED') {
        throw new Error(`This action requires STORED (or ACQUIRED). Current state: ${study.status}.`);
      }
      if (s.pacsFailure) {
        emit({ operation: 'Storage Commitment failed', protocol: 'DICOM Storage Commitment', from: 'Image Manager', to: 'Acquisition Modality', transaction: 'RAD-10', studyId: study.id, failed: true, payload: { reason: 'Injected PACS commitment failure', recovery: 'Resolve PACS failure, then retry Storage Commitment.' } });
        return s;
      }
      study.status = 'ARCHIVED';
      emit({ operation: 'Storage Commitment confirmed', protocol: 'DICOM Storage Commitment', from: 'Image Manager', to: 'Acquisition Modality', transaction: 'RAD-10', studyId: study.id, payload: { service: 'N-ACTION / N-EVENT-REPORT Push Model', transactionUid: `${study.studyInstanceUid}.99`, referencedSopInstanceUid: study.imageId, commitmentStatus: 'SUCCESS' } });
      return s;
    }

    case 'archive': {
      if (study.status !== 'ACQUIRED' && study.status !== 'STORED') {
        throw new Error(`This action requires ACQUIRED or STORED. Current state: ${study.status}.`);
      }
      if (s.pacsFailure) {
        emit({ operation: 'C-STORE transfer failed', protocol: 'DICOM C-STORE', from: 'Acquisition Modality', to: 'Image Archive', transaction: 'RAD-8', studyId: study.id, failed: true, payload: { reason: 'Injected PACS transfer failure', recovery: 'Resolve PACS failure, then retry Send to PACS.' } });
        return s;
      }
      study.status = 'ARCHIVED';
      emit({ operation: 'C-STORE image stored', protocol: 'DICOM C-STORE', from: 'Acquisition Modality', to: 'Image Archive', transaction: 'RAD-8', studyId: study.id, payload: { imageId: study.imageId, studyInstanceUid: study.studyInstanceUid, storageCommitment: 'Implicitly confirmed in one-step archive mode', synthetic: true } });
      return s;
    }
  }
}
