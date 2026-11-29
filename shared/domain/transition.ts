import { completeStudy } from './seed';
import { deviceFor, newUid } from './ids';
import type { Action, ActionMeta, AtnaAuditRecord, InteropEvent, PerformedStep, Protocol, State, Status, Study } from './types';

const eventId = () => crypto.randomUUID();

type EmitArgs = {
  operation: string;
  protocol: Protocol;
  from: string;
  to: string;
  transaction?: string;
  payload: unknown;
  studyId?: string;
  patientId?: string;
  studyInstanceUid?: string;
  actionCode?: 'C' | 'R' | 'U' | 'D' | 'E';
  failed?: boolean;
};

function buildAtnaSyslogXml(args: {
  timestamp: string;
  eventIdCode: string;
  eventIdDisplay: string;
  actionCode: 'C' | 'R' | 'U' | 'D' | 'E';
  outcome: '0' | '4' | '8';
  userId: string;
  userRole: string;
  sourceNode: string;
  destinationNode: string;
  patientId?: string;
  studyInstanceUid?: string;
  transaction?: string;
}): string {
  return [
    `<14>1 ${args.timestamp} radflow-node radflow-atna - ID2026 [IHE+RFC-3881]`,
    `<AuditMessage>`,
    `  <EventIdentification EventActionCode="${args.actionCode}" EventDateTime="${args.timestamp}" EventOutcomeIndicator="${args.outcome}">`,
    `    <EventID csd-code="${args.eventIdCode}" codeSystemName="DCM" originalText="${args.eventIdDisplay}"/>`,
    ...(args.transaction ? [`    <EventTypeCode csd-code="${args.transaction}" codeSystemName="IHE" originalText="${args.eventIdDisplay}"/>`] : []),
    `  </EventIdentification>`,
    `  <ActiveParticipant UserID="${args.userId}" UserIsRequestor="true" NetworkAccessPointID="127.0.0.1" NetworkAccessPointTypeCode="2">`,
    `    <RoleIDCode csd-code="${args.userRole}" codeSystemName="IHE" originalText="${args.userRole}"/>`,
    `  </ActiveParticipant>`,
    `  <AuditSourceIdentification AuditSourceID="${args.sourceNode}" AuditEnterpriseSiteID="RADFLOW_TEACHING_HOSP"/>`,
    ...(args.patientId
      ? [
          `  <ParticipantObjectIdentification ParticipantObjectID="${args.patientId}" ParticipantObjectTypeCode="1" ParticipantObjectTypeCodeRole="1">`,
          `    <ParticipantObjectIDTypeCode csd-code="2" codeSystemName="RFC-3881" originalText="Patient Number"/>`,
          `  </ParticipantObjectIdentification>`,
        ]
      : []),
    ...(args.studyInstanceUid
      ? [
          `  <ParticipantObjectIdentification ParticipantObjectID="${args.studyInstanceUid}" ParticipantObjectTypeCode="2" ParticipantObjectTypeCodeRole="3">`,
          `    <ParticipantObjectIDTypeCode csd-code="110180" codeSystemName="DCM" originalText="Study Instance UID"/>`,
          `  </ParticipantObjectIdentification>`,
        ]
      : []),
    `</AuditMessage>`,
  ].join('\n');
}

function makeEmitter(state: State, meta: ActionMeta | undefined) {
  if (!Array.isArray(state.audits)) state.audits = [];
  return (a: EmitArgs) => {
    const timestamp = new Date().toISOString();
    const id = eventId();
    const transaction = meta?.transaction ?? a.transaction;
    const event: InteropEvent = {
      id,
      timestamp,
      actorFrom: a.from,
      actorTo: a.to,
      operation: a.operation,
      protocol: meta?.protocol ?? a.protocol,
      status: a.failed ? 'FAILED' : 'SUCCESS',
      studyId: a.studyId,
      transaction,
      mode: meta?.mode ?? 'simulated',
      raw: meta?.raw,
      remote: meta?.remote,
      payload: JSON.stringify(
        { simulated: (meta?.mode ?? 'simulated') === 'simulated', ...(a.payload as object), ...meta?.payload },
        null,
        2,
      ),
    };
    state.events.unshift(event);

    // Phase 6: Emit IHE ATNA (ITI-20) Audit Record for every clinical/interoperability event
    const studyObj = a.studyId ? state.studies.find((st) => st.id === a.studyId) : undefined;
    const patientId = a.patientId ?? studyObj?.patientId;
    const studyInstanceUid = a.studyInstanceUid ?? studyObj?.studyInstanceUid;
    const actionCode = a.actionCode ?? 'E';
    const outcome: '0' | '8' = a.failed ? '8' : '0';
    const userId = meta?.userId ?? 'clinician@radflow.local';
    const userRole = meta?.userRole ?? a.from;
    const eventIdCode =
      transaction === 'RAD-1' || transaction === 'RAD-12' || transaction === 'ITI-30'
        ? '110110' // Patient Record
        : transaction === 'RAD-5' || transaction === 'RAD-11' || transaction === 'RAD-14'
          ? '110112' // Query
          : transaction === 'RAD-8' || transaction === 'RAD-10'
            ? '110107' // DICOM Instances Transferred
            : transaction === 'RAD-16'
              ? '110104' // DICOM Study Viewed
              : '110100'; // Application Activity

    const audit: AtnaAuditRecord = {
      id: `ATNA-${id.slice(0, 8)}`,
      timestamp,
      eventIdCode,
      eventIdDisplay: a.operation,
      actionCode,
      outcome,
      userId,
      userRole,
      sourceNode: a.from,
      destinationNode: a.to,
      patientId,
      studyInstanceUid,
      transaction,
      syslogXml: buildAtnaSyslogXml({
        timestamp,
        eventIdCode,
        eventIdDisplay: a.operation,
        actionCode,
        outcome,
        userId,
        userRole,
        sourceNode: a.from,
        destinationNode: a.to,
        patientId,
        studyInstanceUid,
        transaction,
      }),
    };
    state.audits!.unshift(audit);
  };
}

function expectStatus(study: Study, status: Status) {
  if (study.status !== status) throw new Error(`This action requires ${status}. Current state: ${study.status}.`);
}

/**
 * Pure state transition for every workflow action (Phases 0–6).
 * Throws a user-readable Error for invalid input.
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
      emit({
        operation: 'Existing fictional identity verified',
        protocol: 'internal simulation',
        from: 'ADT Patient Registration',
        to: 'DSS/Order Filler',
        patientId: action.patientId,
        actionCode: 'R',
        payload: { patientId: action.patientId },
      });
      return s;
    }

    case 'register': {
      const p = { issuer: 'RADFLOW', ...action.patient };
      if (!p.id.trim() || !p.name.trim() || !p.dob || !Number.isFinite(Date.parse(p.dob)) || Date.parse(p.dob) > Date.now()) {
        throw new Error('Enter a valid ID, name and birth date.');
      }
      if (s.patients.some((x) => x.id === p.id)) throw new Error('Patient ID already exists.');
      s.patients.push(p);
      emit({
        operation: 'Patient registration',
        protocol: 'HL7 v2-style',
        from: 'ADT Patient Registration',
        to: 'DSS/Order Filler',
        transaction: 'RAD-1',
        patientId: p.id,
        actionCode: 'C',
        payload: { example: 'ADT-style registration', patient: p },
      });
      return s;
    }

    case 'registerTrauma': {
      const num = s.patients.filter((p) => p.temporary).length + 1;
      const tempId = action.tempId?.trim() || `TRAUMA-${100 + num}`;
      if (s.patients.some((x) => x.id === tempId)) throw new Error('Temporary Patient ID already exists.');
      const alias = action.alias?.trim() || `UNIDENTIFIED TRAUMA #${num}`;
      const traumaPatient = {
        id: tempId,
        issuer: 'RADFLOW_ER',
        name: alias,
        dob: '1990-01-01',
        sex: 'X',
        temporary: true,
      };
      s.patients.push(traumaPatient);
      emit({
        operation: 'Emergency trauma identity registered (PIR)',
        protocol: 'HL7 v2-style',
        from: 'ADT Patient Registration',
        to: 'DSS/Order Filler',
        transaction: 'RAD-1',
        patientId: traumaPatient.id,
        actionCode: 'C',
        payload: {
          pirScenario: 'Unidentified trauma patient registered under temporary ID for immediate imaging before official identification',
          patient: traumaPatient,
        },
      });
      return s;
    }

    case 'updatePatient': {
      const idx = s.patients.findIndex((x) => x.id === action.patient.id);
      if (idx === -1) throw new Error('Patient not found.');
      const updated = { ...s.patients[idx], ...action.patient, issuer: action.patient.issuer || s.patients[idx].issuer };
      s.patients[idx] = updated;
      emit({
        operation: 'Patient demographics updated',
        protocol: 'HL7 v2-style',
        from: 'ADT Patient Registration',
        to: 'DSS/Order Filler & Image Manager',
        transaction: 'RAD-12',
        patientId: updated.id,
        actionCode: 'U',
        payload: { messageType: 'ADT^A08^ADT_A08', patient: updated },
      });
      return s;
    }

    case 'mergePatients': {
      if (action.survivingId === action.subsumedId) {
        throw new Error('Choose two different patient records to merge.');
      }
      const surviving = s.patients.find((x) => x.id === action.survivingId);
      const subsumed = s.patients.find((x) => x.id === action.subsumedId);
      if (!surviving || !subsumed) throw new Error('Both surviving and subsumed patients must exist.');

      // Reconcile all studies belonging to subsumedId under survivingId (PIR / PAM Merge Option)
      const reconciledStudies: string[] = [];
      for (const st of s.studies) {
        if (st.patientId === subsumed.id) {
          st.patientId = surviving.id;
          reconciledStudies.push(st.id);
        }
      }
      subsumed.mergedInto = surviving.id;
      surviving.otherIds = [...(surviving.otherIds ?? []), { id: subsumed.id, issuer: subsumed.issuer }];

      emit({
        operation: 'Patient records merged & studies reconciled (PIR / PAM)',
        protocol: 'HL7 v2-style',
        from: 'ADT Patient Registration',
        to: 'DSS/Order Filler & Image Manager',
        transaction: 'RAD-12',
        patientId: surviving.id,
        actionCode: 'U',
        payload: {
          messageType: 'ADT^A40^ADT_A39 (ITI-30 / RAD-12 Patient Merge)',
          survivingPatientId: surviving.id,
          subsumedPatientId: subsumed.id,
          reconciledStudies,
        },
      });
      return s;
    }

    case 'order': {
      const o = action.study;
      if (!s.patients.some((p) => p.id === o.patientId) || !o.examType.trim() || !o.indication.trim()) {
        throw new Error('Select a patient and enter an exam and indication.');
      }
      if (s.studies.some((x) => x.id === o.id)) throw new Error('Study ID already exists.');
      const study = completeStudy({ ...o, status: 'REQUESTED' }, s.studies);
      if (action.steps && action.steps.length > 0) {
        study.scheduledSteps = action.steps.map((desc, idx) => ({
          id: `SPS-${study.id}-${idx + 1}`,
          modality: study.modality,
          device: deviceFor(study.modality),
          scheduledAt: '',
          description: desc.trim() || study.examType,
        }));
      }
      s.studies.push(study);
      emit({
        operation: 'Imaging order',
        protocol: 'HL7 v2-style',
        from: 'Order Placer',
        to: 'DSS/Order Filler',
        transaction: 'RAD-2',
        studyId: study.id,
        actionCode: 'C',
        payload: { example: 'ORM-style order', order: study },
      });
      return s;
    }

    case 'query': {
      const matches = s.studies.filter((x) => x.status === 'SCHEDULED' && x.assignedDevice === action.device);
      emit({
        operation: 'Modality Worklist query',
        protocol: 'DICOM MWL',
        from: 'Acquisition Modality',
        to: 'DSS/Order Filler',
        transaction: 'RAD-5',
        actionCode: 'E',
        payload: { device: action.device, service: 'C-FIND (educational approximation)', matches: matches.map((x) => x.id) },
      });
      return s;
    }
  }

  const study = s.studies.find((x) => x.id === action.id);
  if (!study) throw new Error('Study not found.');

  switch (action.type) {
    case 'view': {
      if (study.status !== 'ARCHIVED') {
        throw new Error(`This action requires ARCHIVED. Current state: ${study.status}.`);
      }
      emit({
        operation: action.meta?.mode === 'network' ? 'Archive study verified for viewing' : 'Synthetic study retrieved',
        protocol: 'internal simulation',
        from: 'Image Display',
        to: 'Image Archive',
        transaction: 'RAD-16',
        studyId: study.id,
        actionCode: 'R',
        payload: { imageId: study.imageId },
      });
      return s;
    }

    case 'availabilityQuery': {
      const available = study.status === 'STORED' || study.status === 'ARCHIVED';
      emit({
        operation: 'Image Availability Query',
        protocol: 'DICOM Q/R',
        from: 'DSS/Order Filler',
        to: 'Image Manager',
        transaction: 'RAD-11',
        studyId: study.id,
        actionCode: 'E',
        payload: {
          service: 'C-FIND Study Root (Image Availability Option)',
          studyInstanceUid: study.studyInstanceUid,
          available,
          instancesCount: available ? 1 : 0,
        },
      });
      return s;
    }

    case 'cancelOrder': {
      if (!['REQUESTED', 'SCHEDULED'].includes(study.status)) {
        throw new Error(`Only REQUESTED or SCHEDULED orders can be cancelled. Current state: ${study.status}.`);
      }
      study.status = 'CANCELLED';
      study.cancelReason = action.reason.trim() || 'Cancelled by ordering clinician';
      emit({
        operation: 'Order cancelled',
        protocol: 'HL7 v2-style',
        from: 'Order Placer',
        to: 'DSS/Order Filler & Image Manager',
        transaction: 'RAD-2',
        studyId: study.id,
        actionCode: 'D',
        payload: {
          orderControl: 'CA (Cancel order request)',
          placerOrderNumber: study.placerOrderNumber,
          fillerOrderNumber: study.fillerOrderNumber,
          reason: study.cancelReason,
        },
      });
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
      if (study.scheduledSteps.length > 0) {
        study.scheduledSteps = study.scheduledSteps.map((sp) => ({
          ...sp,
          device: action.device,
          scheduledAt: action.at,
        }));
      } else {
        study.scheduledSteps = [
          { id: `SPS-${study.id}`, modality: study.modality, device: action.device, scheduledAt: action.at, description: study.examType },
        ];
      }
      emit({
        operation: 'Appointment scheduled',
        protocol: 'HL7 v2-style',
        from: 'DSS/Order Filler',
        to: 'Image Manager',
        transaction: 'RAD-4',
        studyId: study.id,
        actionCode: 'U',
        payload: {
          educationalNotice: 'Procedure Scheduled goes to the Image Manager; the modality learns of it by querying the worklist (RAD-5)',
          device: action.device,
          at: action.at,
          accessionNumber: study.accessionNumber,
          scheduledStepsCount: study.scheduledSteps.length,
        },
      });
      return s;
    }

    case 'reschedule': {
      if (!['SCHEDULED', 'DISCONTINUED'].includes(study.status)) {
        throw new Error(`Only SCHEDULED or DISCONTINUED studies can be rescheduled. Current state: ${study.status}.`);
      }
      if (action.device !== deviceFor(study.modality) || !Number.isFinite(Date.parse(action.at))) {
        throw new Error('Choose a matching device and a valid appointment.');
      }
      study.status = 'SCHEDULED';
      study.assignedDevice = action.device;
      study.scheduledAt = action.at;
      study.scheduledSteps = study.scheduledSteps.map((sp) => ({
        ...sp,
        device: action.device,
        scheduledAt: action.at,
      }));
      emit({
        operation: 'Procedure updated / rescheduled',
        protocol: 'HL7 v2-style',
        from: 'DSS/Order Filler',
        to: 'Image Manager',
        transaction: 'RAD-13',
        studyId: study.id,
        actionCode: 'U',
        payload: {
          orderControl: 'XO (Change order/procedure update)',
          device: action.device,
          at: action.at,
          studyInstanceUid: study.studyInstanceUid,
        },
      });
      return s;
    }

    case 'start': {
      expectStatus(study, 'SCHEDULED');
      if (s.mismatch) {
        emit({
          operation: 'Identity verification failed',
          protocol: 'internal simulation',
          from: 'Acquisition Modality',
          to: 'ADT Patient Registration',
          studyId: study.id,
          failed: true,
          payload: {
            reason: 'Injected patient-ID mismatch',
            expected: study.patientId,
            received: 'RAD-MISMATCH',
            recovery: 'Resolve patient-ID mismatch, then retry Start Acquisition.',
          },
        });
        return s;
      }
      const step: PerformedStep = {
        uid: `${study.studyInstanceUid}.${study.performedSteps.length + 1}`,
        scheduledStepId: study.scheduledSteps[0]?.id ?? `SPS-${study.id}`,
        status: 'IN PROGRESS',
        startedAt: new Date().toISOString(),
        instances: [],
      };
      study.status = 'IN_PROGRESS';
      study.performedSteps.push(step);
      emit({
        operation: 'MPPS in progress',
        protocol: 'DICOM MPPS',
        from: 'Acquisition Modality',
        to: 'PPS Manager',
        transaction: 'RAD-6',
        studyId: study.id,
        actionCode: 'C',
        payload: {
          service: 'N-CREATE',
          performedProcedureStepStatus: 'IN PROGRESS',
          ppsUid: step.uid,
          forwardedTo: ['DSS/Order Filler', 'Image Manager'],
        },
      });
      return s;
    }

    case 'complete': {
      expectStatus(study, 'IN_PROGRESS');
      study.status = 'ACQUIRED';
      const actualInstances = action.meta?.payload?.instanceUids as string[] | undefined;
      study.imageId = actualInstances ? `DICOM-${study.studyInstanceUid}` : `SYNTH-${study.id}`;
      study.acquiredAt = new Date().toISOString();
      const step = study.performedSteps[study.performedSteps.length - 1];
      if (step) {
        step.status = 'COMPLETED';
        step.endedAt = study.acquiredAt;
        step.instances = actualInstances ?? [study.imageId];
      }
      emit({
        operation: 'MPPS completed',
        protocol: 'DICOM MPPS',
        from: 'Acquisition Modality',
        to: 'PPS Manager',
        transaction: 'RAD-7',
        studyId: study.id,
        actionCode: 'U',
        payload: {
          service: 'N-SET',
          performedProcedureStepStatus: 'COMPLETED',
          syntheticImage: study.imageId,
          forwardedTo: ['DSS/Order Filler', 'Image Manager'],
        },
      });
      return s;
    }

    case 'discontinue': {
      expectStatus(study, 'IN_PROGRESS');
      const endedAt = new Date().toISOString();
      study.status = 'DISCONTINUED';
      study.discontinueReason = action.reason.trim() || 'Patient movement / scan aborted';
      const step = study.performedSteps[study.performedSteps.length - 1];
      if (step) {
        step.status = 'DISCONTINUED';
        step.endedAt = endedAt;
        step.discontinueReason = study.discontinueReason;
      }
      emit({
        operation: 'MPPS discontinued (PPS Exception Management)',
        protocol: 'DICOM MPPS',
        from: 'Acquisition Modality',
        to: 'PPS Manager',
        transaction: 'RAD-7',
        studyId: study.id,
        actionCode: 'U',
        payload: {
          service: 'N-SET',
          performedProcedureStepStatus: 'DISCONTINUED',
          discontinuationReason: study.discontinueReason,
          forwardedTo: ['DSS/Order Filler', 'Image Manager'],
        },
      });
      return s;
    }

    case 'store': {
      expectStatus(study, 'ACQUIRED');
      if (s.pacsFailure) {
        emit({
          operation: 'C-STORE transfer failed',
          protocol: 'DICOM C-STORE',
          from: 'Acquisition Modality',
          to: 'Image Archive',
          transaction: 'RAD-8',
          studyId: study.id,
          failed: true,
          payload: { reason: 'Injected PACS transfer failure', recovery: 'Resolve PACS failure, then retry Send to PACS.' },
        });
        return s;
      }
      study.status = 'STORED';
      emit({
        operation: 'C-STORE image stored',
        protocol: 'DICOM C-STORE',
        from: 'Acquisition Modality',
        to: 'Image Archive',
        transaction: 'RAD-8',
        studyId: study.id,
        actionCode: 'C',
        payload: {
          imageId: study.imageId,
          studyInstanceUid: study.studyInstanceUid,
          synthetic: true,
          nextStep: 'Request Storage Commitment [RAD-10]',
        },
      });
      return s;
    }

    case 'commit': {
      if (study.status !== 'STORED' && study.status !== 'ACQUIRED') {
        throw new Error(`This action requires STORED (or ACQUIRED). Current state: ${study.status}.`);
      }
      if (s.pacsFailure) {
        emit({
          operation: 'Storage Commitment failed',
          protocol: 'DICOM Storage Commitment',
          from: 'Image Manager',
          to: 'Acquisition Modality',
          transaction: 'RAD-10',
          studyId: study.id,
          failed: true,
          payload: { reason: 'Injected PACS commitment failure', recovery: 'Resolve PACS failure, then retry Storage Commitment.' },
        });
        return s;
      }
      study.status = 'ARCHIVED';
      emit({
        operation: 'Storage Commitment confirmed',
        protocol: 'DICOM Storage Commitment',
        from: 'Image Manager',
        to: 'Acquisition Modality',
        transaction: 'RAD-10',
        studyId: study.id,
        actionCode: 'E',
        payload: {
          service: 'N-ACTION / N-EVENT-REPORT Push Model',
          transactionUid: `${study.studyInstanceUid}.99`,
          referencedSopInstanceUid: study.imageId,
          commitmentStatus: 'SUCCESS',
        },
      });
      return s;
    }

    case 'archive': {
      if (study.status !== 'ACQUIRED' && study.status !== 'STORED') {
        throw new Error(`This action requires ACQUIRED or STORED. Current state: ${study.status}.`);
      }
      if (s.pacsFailure) {
        emit({
          operation: 'C-STORE transfer failed',
          protocol: 'DICOM C-STORE',
          from: 'Acquisition Modality',
          to: 'Image Archive',
          transaction: 'RAD-8',
          studyId: study.id,
          failed: true,
          payload: { reason: 'Injected PACS transfer failure', recovery: 'Resolve PACS failure, then retry Send to PACS.' },
        });
        return s;
      }
      study.status = 'ARCHIVED';
      emit({
        operation: 'C-STORE image stored',
        protocol: 'DICOM C-STORE',
        from: 'Acquisition Modality',
        to: 'Image Archive',
        transaction: 'RAD-8',
        studyId: study.id,
        actionCode: 'C',
        payload: {
          imageId: study.imageId,
          studyInstanceUid: study.studyInstanceUid,
          storageCommitment: 'Implicitly confirmed in one-step archive mode',
          synthetic: true,
        },
      });
      return s;
    }

    case 'rejectImage': {
      if (!['ACQUIRED', 'STORED', 'ARCHIVED'].includes(study.status)) {
        throw new Error(`Only ACQUIRED, STORED, or ARCHIVED studies can be rejected via IOCM. Current state: ${study.status}.`);
      }
      const kosUid = newUid();
      const note = {
        kosSopInstanceUid: kosUid,
        reasonCode: action.reasonCode || '113001',
        reasonTitle: action.reasonTitle || 'Rejected for Quality Reasons',
        comment: action.comment?.trim() || 'Rejected via IHE IOCM Key Object Selection document',
        rejectedAt: new Date().toISOString(),
      };
      study.status = 'REJECTED';
      study.rejection = note;
      emit({
        operation: 'Imaging Object Rejected (IOCM KOS)',
        protocol: 'DICOM KOS (IOCM)',
        from: 'Acquisition Modality / Image Display',
        to: 'Image Manager / Image Archive',
        transaction: 'RAD-66',
        studyId: study.id,
        actionCode: 'D',
        payload: {
          profile: 'IHE Imaging Object Change Management (IOCM)',
          sopClassUid: '1.2.840.10008.5.1.4.1.1.88.59 (Key Object Selection Document)',
          kosSopInstanceUid: kosUid,
          documentTitle: `${note.reasonCode} — ${note.reasonTitle}`,
          referencedStudyInstanceUid: study.studyInstanceUid,
          comment: note.comment,
        },
      });
      return s;
    }
  }
}
