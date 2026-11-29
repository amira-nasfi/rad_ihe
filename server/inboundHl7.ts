import { transition, type Action, type State } from '../shared/domain';
import type { ParsedHl7Message } from './hl7Engine';

/** Restricted inbound application adapter. Unsupported commands fail before any state mutation. */
export function applyInboundHl7(state: State, message: ParsedHl7Message): State {
  const segment = (name: string) => message.segments.find(s => s.name === name)?.fields ?? [];
  const pid = segment('PID'); const cx = (pid[2] || '').split('^');
  const patient = { id: cx[0], issuer: cx[3], name: (pid[4] || '').split('^').filter(Boolean).reverse().join(' '),
    dob: (pid[6] || '').replace(/^(\d{4})(\d{2})(\d{2}).*$/, '$1-$2-$3'), sex: pid[7] || 'U' };
  const existing = state.patients.find(p => p.id === patient.id);
  if (existing && existing.issuer !== patient.issuer) throw new Error('Patient ID assigning authority conflicts with existing record.');
  let action: Action;
  if (message.messageType.startsWith('ADT^A04')) action = { type: 'register', patient };
  else if (message.messageType.startsWith('ADT^A08')) action = { type: 'updatePatient', patient };
  else if (message.messageType.startsWith('ADT^A40')) {
    const old = segment('MRG')[0]?.split('^');
    const subsumed = state.patients.find(p => p.id === old?.[0]);
    if (!subsumed || subsumed.issuer !== old?.[3]) throw new Error('Unknown subsumed identity/authority.');
    action = { type: 'mergePatients', survivingId: patient.id, subsumedId: subsumed.id };
  } else {
    if (!existing || existing.mergedInto) throw new Error('Register an active patient before ordering.');
    const orc = segment('ORC'); const obr = segment('OBR'); const ipc = segment('IPC');
    const placer = (orc[1] || '').split('^')[0]; const filler = (orc[2] || '').split('^')[0];
    if (!placer) throw new Error('ORC-2 Placer Order Number required.');
    const study = state.studies.find(s => s.placerOrderNumber === placer);
    if (study && study.patientId !== patient.id) throw new Error('Order identity mismatch.');
    if (message.messageType.startsWith('OMG^') && orc[0] === 'NW') {
      const modality = obr[23];
      if (!['CT', 'MR', 'XR'].includes(modality)) throw new Error('OBR-24 must identify CT, MR or XR.');
      action = { type: 'order', study: { id: `EXT-${placer}`, patientId: patient.id,
        placerOrderNumber: placer, ...(filler ? { fillerOrderNumber: filler } : {}), modality: modality as 'CT' | 'MR' | 'XR',
        examType: obr[3]?.split('^')[1] || 'External imaging request', indication: obr[12] || 'External authorized demo', priority: 'ROUTINE' } };
    } else if (study && orc[0] === 'CA') action = { type: 'cancelOrder', id: study.id, reason: 'External HL7 cancellation' };
    else if (study && message.messageType.startsWith('OMI^')) {
      if (ipc[2] !== study.studyInstanceUid || ipc[0]?.split('^')[0] !== study.accessionNumber) throw new Error('IPC Study UID/Accession mismatch.');
      const timestamp = segment('TQ1')[6] || '';
      const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(timestamp);
      if (!match) throw new Error('TQ1-7 schedule time required.');
      const at = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`;
      action = { type: study.status === 'REQUESTED' ? 'schedule' : 'reschedule', id: study.id, device: ipc[8] || `${study.modality}-01`, at };
    } else if (study && orc[0] === 'SC') {
      // A status notification changes no acquisition state; it is still a received application event.
      return { ...state, events: [{ id: crypto.randomUUID(), timestamp: new Date().toISOString(), actorFrom: message.sendingApp,
        actorTo: message.receivingApp, operation: 'Filler status received', protocol: 'HL7 v2.5.1', status: 'SUCCESS',
        studyId: study.id, transaction: 'RAD-3', mode: 'network', raw: message.raw, payload: JSON.stringify({ controlId: message.controlId, status: orc[4] }) }, ...state.events] };
    } else throw new Error('Unsupported order command or unknown order.');
  }
  return transition(state, { ...action, meta: { mode: 'network', protocol: 'HL7 v2.5.1', raw: message.raw,
    payload: { direction: 'received', controlId: message.controlId, sendingApp: message.sendingApp, receivingApp: message.receivingApp } } });
}
