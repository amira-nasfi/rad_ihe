import { useState } from 'react';
import { Copy, Download } from 'lucide-react';
import type { InteropEvent, Study } from '../../shared/domain';
import { Badge, Banner, Button, Code, DefinitionList, Overlay, OverlayHeader, Tabs, useToast } from '../ui';
import { StudyTimeline } from './StudyTimeline';

const HL7_SEGMENT_LABELS: Record<string, { title: string; meaning: string }> = {
  MSH: { title: 'Message Header (MSH)', meaning: 'Who sent the message, who receives it, timestamp, and HL7 version (2.5.1).' },
  EVN: { title: 'Event Type (EVN)', meaning: 'What triggered this message (e.g. A04 = Register Patient).' },
  PID: { title: 'Patient Identification (PID)', meaning: 'Patient ID, Assigning Authority (RADFLOW), full name, birth date, and sex.' },
  PV1: { title: 'Patient Visit (PV1)', meaning: 'Encounter location (Outpatient radiology clinic) and referring doctor.' },
  MRG: { title: 'Merge Patient Information (MRG)', meaning: 'Old temporary Patient ID being merged into the surviving patient record.' },
  ORC: { title: 'Common Order (ORC)', meaning: 'Order control code (NW = New Order, SC = Status Change) and Placer/Filler order numbers.' },
  TQ1: { title: 'Timing / Quantity (TQ1)', meaning: 'Requested appointment time and priority (Routine vs. Urgent/Stat).' },
  OBR: { title: 'Observation Request (OBR)', meaning: 'The requested exam (e.g. CT Head), clinical indication, and Accession Number.' },
  IPC: { title: 'Imaging Procedure Control (IPC)', meaning: 'IHE SWF.b segment carrying the Study Instance UID, Modality, and assigned room (e.g. CT-01).' },
  MSA: { title: 'Message Acknowledgment (MSA)', meaning: 'Receiver confirmation: AA = Application Accept, AE = Error, AR = Reject.' },
  ERR: { title: 'Error Segment (ERR)', meaning: 'Details explaining why a message was rejected.' },
};

export const TRANSACTION_EXPLANATIONS: Record<string, { title: string; summary: string }> = {
  'RAD-1': {
    title: 'RAD-1 · Patient Registration (HL7 ADT^A04)',
    summary: 'Front-desk registration sends the patient’s name, birth date, and ID to the Radiology system (RIS) over HL7 so orders can be placed.',
  },
  'RAD-2': {
    title: 'RAD-2 & RAD-3 · Order Placed & Confirmed (HL7 OMG^O19)',
    summary: 'The ordering physician requests an imaging exam (RAD-2) and the RIS confirms it (RAD-3), linking the doctor’s Placer Order # to Radiology’s Filler Order # and Accession Number.',
  },
  'RAD-4': {
    title: 'RAD-4 · Procedure Scheduled (HL7 OMI^O23)',
    summary: 'When the RIS assigns a room (like CT-01) and time slot, it notifies the PACS Image Manager (not the scanner!) so PACS can prepare a folder for the upcoming images.',
  },
  'RAD-5': {
    title: 'RAD-5 · Query Modality Worklist (DICOM C-FIND)',
    summary: 'Scanners don’t speak HL7. Instead, the scanner asks the RIS over DICOM ("C-FIND") for its checklist of scheduled patients.',
  },
  'RAD-6': {
    title: 'RAD-6 · Scan Started / MPPS In Progress (DICOM N-CREATE)',
    summary: 'The scanner reports that the patient is on the table and acquisition has started. This laboratory groups PPS Manager with the RIS; forwarding to another Image Manager is not yet implemented.',
  },
  'RAD-7': {
    title: 'RAD-7 · Scan Completed / MPPS Completed (DICOM N-SET)',
    summary: 'The scanner reports that image acquisition finished. Note: MPPS Completed only means the scan ended—the image pixels are sent next in RAD-8.',
  },
  'RAD-8': {
    title: 'RAD-8 · Send Images to PACS (DICOM C-STORE)',
    summary: 'The scanner transmits the actual DICOM image dataset (pixel data + patient/study tags) to the PACS Image Archive.',
  },
  'RAD-10': {
    title: 'RAD-10 · Storage Commitment (DICOM N-ACTION / N-EVENT-REPORT)',
    summary: 'The scanner asks PACS to formally confirm the image is safely saved on disk ("N-ACTION") and PACS replies ("N-EVENT-REPORT") so the study is officially Archived.',
  },
  'RAD-8 + RAD-10': {
    title: 'RAD-8 & RAD-10 · Image Stored (C-STORE) + Storage Commitment',
    summary: 'First, the scanner sends the DICOM image file to PACS (RAD-8 C-STORE). Second, PACS confirms permanent archival responsibility (RAD-10 Storage Commitment).',
  },
  'RAD-16': {
    title: 'RAD-16 · Retrieve & View Study',
    summary: 'The Image Display (Viewer) opens the archived study from the PACS Image Archive for review.',
  },
  'RAD-11': {
    title: 'RAD-11 · Image Availability Query (DICOM Study Root C-FIND)',
    summary: 'The RIS queries the PACS Image Manager to verify whether the acquired DICOM instances for a study are stored and available online.',
  },
  'RAD-12': {
    title: 'RAD-12 / ITI-30 · Patient Update & Merge (HL7 ADT^A08 / ADT^A40)',
    summary: 'Updates patient demographics or merges a temporary trauma record (PIR/PAM) into the patient’s permanent identity, reconciling all linked imaging studies.',
  },
  'RAD-13': {
    title: 'RAD-13 · Procedure Update / Reschedule (HL7 OMI^O23)',
    summary: 'The RIS notifies the PACS Image Manager that a previously scheduled procedure has been updated or rescheduled.',
  },
  'RAD-14 / RAD-16': {
    title: 'RAD-14 & RAD-16 · Query & Retrieve Images (DICOM C-FIND / C-MOVE)',
    summary: 'The Image Display queries PACS (RAD-14), then requests C-MOVE and observes incoming C-STORE instances (RAD-16). Web viewing uses RAD-129 / RAD-107 separately.',
  },
  'RAD-66': {
    title: 'RAD-66 · Imaging Object Rejected (IHE IOCM Key Object Selection)',
    summary: 'A technologist or radiologist flags a flawed or misidentified study using a DICOM Key Object Selection (KOS) Rejection Note so PACS hides it from clinical use.',
  },
};

function buildSynthesizedWireText(ev: InteropEvent): string {
  if (ev.raw) return ev.raw;
  let parsedPayload: Record<string, unknown> = {};
  try {
    parsedPayload = JSON.parse(ev.payload);
  } catch {
    return ev.payload;
  }
  const ts = ev.timestamp.slice(0, 19).replace(/[-:T]/g, '');
  if (ev.transaction === 'RAD-1') {
    const p = (parsedPayload.patient as Record<string, string> | undefined) ?? {};
    return [
      `MSH|^~\\&|RADFLOW_ADT|RADFLOW_HOSP|RADFLOW_OF|RADFLOW_DEPT|${ts}||ADT^A04^ADT_A01|SIM-${ev.id.slice(0, 8)}|P|2.5.1`,
      `EVN|A04|${ts}`,
      `PID|1||${p.id ?? 'RAD-1001'}^^^${p.issuer ?? 'RADFLOW'}^PI||${(p.name ?? 'Morgan^Alex').replace(/\s+/g, '^')}||${(p.dob ?? '1988-04-12').replace(/-/g, '')}|${p.sex ?? 'O'}`,
      `PV1|1|O|RAD-CLINIC^^^RADFLOW_HOSP`,
    ].join('\n');
  }
  if (ev.transaction === 'RAD-2' || ev.transaction === 'RAD-4') {
    const ord = (parsedPayload.order as Record<string, string> | undefined) ?? {};
    const msgType = ev.transaction === 'RAD-4' ? 'OMI^O23^OMI_O23' : 'OMG^O19^OMG_O19';
    return [
      `MSH|^~\\&|RADFLOW_OP|RADFLOW_HOSP|RADFLOW_OF|RADFLOW_DEPT|${ts}||${msgType}|SIM-${ev.id.slice(0, 8)}|P|2.5.1`,
      `PID|1||${ord.patientId ?? 'RAD-1001'}^^^RADFLOW^PI`,
      `ORC|NW|${ord.placerOrderNumber ?? 'PLC-1001'}^RADFLOW_OP|${ord.fillerOrderNumber ?? 'FIL-1001'}^RADFLOW_OF||SC`,
      `OBR|1|${ord.placerOrderNumber ?? 'PLC-1001'}|${ord.fillerOrderNumber ?? 'FIL-1001'}|${ord.requestedProcedureId ?? 'RP-1'}^${ord.examType ?? 'CT Head'}|||||||||${ord.indication ?? 'Teaching'}|||||${ord.accessionNumber ?? 'ACC-1001'}`,
      ...(ev.transaction === 'RAD-4'
        ? [`IPC|${ord.accessionNumber ?? 'ACC-1001'}|${ord.requestedProcedureId ?? 'RP-1'}|${ord.studyInstanceUid ?? '2.25.1'}|SPS-1|${ord.modality ?? 'CT'}|${ord.examType ?? 'CT'}|${parsedPayload.device ?? 'CT-01'}`]
        : []),
    ].join('\n');
  }
  return [
    `Protocol Message (${ev.protocol}) [${ev.transaction ?? 'INTERNAL'}]`,
    `Sender   : ${ev.actorFrom}`,
    `Receiver : ${ev.actorTo}`,
    `Status   : ${ev.status}`,
    '--- Structured Data ---',
    ev.payload,
  ].join('\n');
}

export function EventInspectorDrawer({
  event,
  study,
  onClose,
}: {
  event: InteropEvent;
  study?: Study;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'explained' | 'wire' | 'parsed'>('explained');
  const { notify } = useToast();
  const wireText = buildSynthesizedWireText(event);

  const hl7Lines = wireText
    .split(/\r?\n/)
    .filter((l) => /^[A-Z]{2}[A-Z0-9]\|/.test(l.trim()));

  const explanation = (event.transaction && TRANSACTION_EXPLANATIONS[event.transaction]) || {
    title: `${event.operation} (${event.protocol})`,
    summary: `${event.actorFrom} sent this message to ${event.actorTo} as part of the radiology workflow.`,
  };

  function copyPayload() {
    navigator.clipboard?.writeText(tab === 'wire' ? wireText : event.payload);
    notify('Copied message to clipboard.', 'info');
  }

  function downloadPayload() {
    const blob = new Blob([JSON.stringify({ event, wireText }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `radflow-${event.transaction ?? 'event'}-${event.id.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Overlay kind="drawer" label="Transaction details" onClose={onClose}>
      <OverlayHeader
        eyebrow={
          <div className="row" style={{ gap: 8, marginBottom: 6 }}>
            {event.transaction && <Badge tone="info">{event.transaction}</Badge>}
            <Badge tone="brand">{event.protocol}</Badge>
            <Badge tone={event.status === 'FAILED' ? 'danger' : 'ok'}>
              {event.status}
              {event.resolved ? ' · RESOLVED' : ''}
            </Badge>
          </div>
        }
        title={event.operation}
        subtitle={`${event.actorFrom} → ${event.actorTo}`}
        onClose={onClose}
        closeLabel="Close transaction details"
      />

      <div className="stack">
        <Banner tone="info">
          <strong>What this means ({explanation.title}):</strong>
          <div style={{ marginTop: 4 }}>{explanation.summary}</div>
        </Banner>

        {study && (
          <div className="ui-panel" style={{ padding: 14 }}>
            <span className="eyebrow">Where this study is in the 6-step pathway ({study.id} · Accession {study.accessionNumber})</span>
            <div style={{ marginTop: 10 }}>
              <StudyTimeline study={study} compact showTechnical />
            </div>
          </div>
        )}

        <Tabs
          label="Payload views"
          active={tab}
          onChange={(id) => setTab(id as 'explained' | 'wire' | 'parsed')}
          items={[
            { id: 'explained', label: '1. Message Breakdown' },
            { id: 'wire', label: '2. Raw HL7 / DICOM Message' },
            { id: 'parsed', label: '3. JSON Data' },
          ]}
        />

        {tab === 'explained' && (
          <div className="stack">
            <DefinitionList
              items={[
                ['IHE Step Code', event.transaction || 'Internal verification'],
                ['Standard / Language', event.protocol],
                ['Sent From (Actor)', event.actorFrom],
                ['Sent To (Actor)', event.actorTo],
                ['How it ran', event.mode === 'network' ? `Live TCP Network (${event.remote ?? '127.0.0.1'})` : 'Browser Simulator'],
                ['Time', new Date(event.timestamp).toLocaleTimeString()],
                ['Correlation ID', event.correlationId || 'See message identifiers'],
                ['Observed duration', event.durationMs === undefined ? 'Not captured' : `${event.durationMs} ms`],
              ]}
            />

            {hl7Lines.length > 0 && (
              <div className="stack" style={{ marginTop: 8 }}>
                <strong>Line-by-Line HL7 Message Explanation:</strong>
                {hl7Lines.map((line, idx) => {
                  const fields = line.split('|');
                  const seg = fields[0] ?? '';
                  const info = HL7_SEGMENT_LABELS[seg];
                  return (
                    <div key={`${seg}-${idx}`} className="ui-panel" style={{ padding: 12 }}>
                      <div className="row" style={{ marginBottom: 4 }}>
                        <Badge tone="brand">{seg}</Badge>
                        <strong>{info?.title ?? seg}</strong>
                      </div>
                      {info && <p style={{ fontSize: 12, marginBottom: 6 }}>{info.meaning}</p>}
                      <code className="mono" style={{ fontSize: 11, wordBreak: 'break-all', display: 'block' }}>
                        {line}
                      </code>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'wire' && (
          <div className="stack">
            <div className="row">
              <Button size="sm" onClick={copyPayload}>
                <Copy size={14} /> Copy Message
              </Button>
              <Button size="sm" onClick={downloadPayload}>
                <Download size={14} /> Download JSON
              </Button>
            </div>
            <Code label="Raw HL7 or DICOM message">{wireText}</Code>
          </div>
        )}

        {tab === 'parsed' && (
          <div className="stack">
            <div className="row">
              <Button size="sm" onClick={copyPayload}>
                <Copy size={14} /> Copy JSON
              </Button>
            </div>
            <Code label="Parsed JSON payload">{event.payload}</Code>
          </div>
        )}
      </div>
    </Overlay>
  );
}
