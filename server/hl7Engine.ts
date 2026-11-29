import net from 'node:net';
import { randomUUID } from 'node:crypto';
import type { Patient, Study } from '../shared/domain/types';

export const MLLP_START = 0x0b; // <VT>
export const MLLP_END_1 = 0x1c; // <FS>
export const MLLP_END_2 = 0x0d; // <CR>

export type Hl7Config = {
  host: string;
  port: number;
  sendingFacility: string;
  receivingFacility: string;
  timeoutMs: number;
  maxRetries: number;
};

export const DEFAULT_HL7_CONFIG: Hl7Config = {
  host: '127.0.0.1',
  port: 12575,
  sendingFacility: 'RADFLOW_HOSP',
  receivingFacility: 'RADFLOW_DEPT',
  timeoutMs: 3000,
  maxRetries: 2,
};

export type Hl7Segment = {
  name: string;
  fields: string[];
};

export type ParsedHl7Message = {
  raw: string;
  segments: Hl7Segment[];
  sendingApp: string;
  sendingFacility: string;
  receivingApp: string;
  receivingFacility: string;
  timestamp: string;
  messageType: string;
  controlId: string;
  processingId: string;
  version: string;
};

export type Hl7ValidationResult = {
  valid: boolean;
  ackCode: 'AA' | 'AE' | 'AR';
  errors: string[];
  parsed?: ParsedHl7Message;
};

export function hl7Timestamp(date = new Date()): string {
  const iso = date.toISOString();
  return iso.slice(0, 10).replace(/-/g, '') + iso.slice(11, 19).replace(/:/g, '');
}

export function wrapMllp(er7: string): Buffer {
  const normalized = er7.replace(/\r?\n/g, '\r');
  const body = Buffer.from(normalized, 'utf8');
  return Buffer.concat([Buffer.from([MLLP_START]), body, Buffer.from([MLLP_END_1, MLLP_END_2])]);
}

export function extractMllpMessages(buffer: Buffer): { messages: string[]; remaining: Buffer } {
  const messages: string[] = [];
  let cursor = 0;

  while (cursor < buffer.length) {
    const startIdx = buffer.indexOf(MLLP_START, cursor);
    if (startIdx === -1) break;
    let endIdx = -1;
    for (let i = startIdx + 1; i < buffer.length - 1; i++) {
      if (buffer[i] === MLLP_END_1 && buffer[i + 1] === MLLP_END_2) {
        endIdx = i;
        break;
      }
    }
    if (endIdx === -1) {
      cursor = startIdx;
      break;
    }
    messages.push(buffer.subarray(startIdx + 1, endIdx).toString('utf8'));
    cursor = endIdx + 2;
  }

  return { messages, remaining: buffer.subarray(cursor) };
}

/**
 * Parses an ER7 pipe-delimited HL7 v2 message into segments and MSH header attributes.
 */
export function parseHl7Message(raw: string): ParsedHl7Message {
  const lines = raw
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const segments: Hl7Segment[] = lines.map((line) => {
    const parts = line.split('|');
    return { name: parts[0] ?? '', fields: parts.slice(1) };
  });

  const msh = segments.find((s) => s.name === 'MSH');
  // In MSH|f2|f3|f4|f5|f6|f7|f8|f9|f10|f11|f12 -> parts[0] is 'MSH', fields[0] is MSH-2 (^~\&), fields[1] is MSH-3, etc.
  const f = msh?.fields ?? [];
  return {
    raw,
    segments,
    sendingApp: f[1] ?? '',
    sendingFacility: f[2] ?? '',
    receivingApp: f[3] ?? '',
    receivingFacility: f[4] ?? '',
    timestamp: f[5] ?? '',
    messageType: f[7] ?? '',
    controlId: f[8] ?? '',
    processingId: f[9] ?? '',
    version: f[10] ?? '',
  };
}

/**
 * Validates an HL7 v2.5.1 message according to IHE SWF.b structural rules.
 */
export function validateHl7Message(raw: string): Hl7ValidationResult {
  const errors: string[] = [];
  if (!raw || !raw.startsWith('MSH|^~\\&|')) {
    return {
      valid: false,
      ackCode: 'AR',
      errors: ['MSH-1/MSH-2 missing or invalid encoding characters (expected MSH|^~\\&|)'],
    };
  }
  const parsed = parseHl7Message(raw);
  if (!parsed.messageType) errors.push('MSH-9 Message Type is required');
  if (!parsed.controlId) errors.push('MSH-10 Message Control ID is required');
  if (parsed.version !== '2.5.1') {
    errors.push(`MSH-12 Version ID '${parsed.version}' does not match IHE SWF.b HL7 v2.5.1 requirement`);
  }

  const segNames = new Set(parsed.segments.map((s) => s.name));
  if (!['ADT^A04^ADT_A01', 'ADT^A08^ADT_A08', 'ADT^A40^ADT_A39', 'OMG^O19^OMG_O19', 'OMI^O23^OMI_O23'].includes(parsed.messageType)) {
    errors.push('Unsupported message trigger/structure; supported ADT A04/A08/A40, OMG O19, OMI O23');
  }
  if (parsed.messageType.startsWith('ADT^')) {
    if (!segNames.has('EVN')) errors.push('ADT message requires EVN segment');
    if (!segNames.has('PID')) errors.push('ADT message requires PID segment');
    if (parsed.messageType.includes('A40') && !segNames.has('MRG')) {
      errors.push('ADT^A40 Merge message requires MRG segment');
    }
  } else if (parsed.messageType.startsWith('OMG^') || parsed.messageType.startsWith('ORM^') || parsed.messageType.startsWith('OMI^')) {
    if (!segNames.has('PID')) errors.push('Order/Scheduling message requires PID segment');
    if (!segNames.has('ORC')) errors.push('Order/Scheduling message requires ORC segment');
    if (!segNames.has('OBR')) errors.push('Order/Scheduling message requires OBR segment');
  }

  const pid = parsed.segments.find((s) => s.name === 'PID');
  if (pid && !pid.fields[2]?.trim()) {
    errors.push('PID-3 Patient Identifier List is required');
  }
  if (pid && !pid.fields[2]?.split('^')[3]) errors.push('PID-3.4 assigning authority is required');
  if (parsed.messageType.startsWith('OMI^') && !segNames.has('IPC')) errors.push('OMI requires IPC imaging identifiers');

  return {
    valid: errors.length === 0,
    ackCode: errors.length === 0 ? 'AA' : 'AE',
    errors,
    parsed,
  };
}

/**
 * Builds an HL7 v2.5.1 ACK response message with MSA and optional ERR segments.
 */
export function buildHl7Ack(incoming: ParsedHl7Message | undefined, ackCode: 'AA' | 'AE' | 'AR', errors: string[] = []): string {
  const ts = hl7Timestamp();
  const ctrl = incoming?.controlId || `ERR-${Date.now()}`;
  const trigger = incoming?.messageType?.split('^')[1] || 'A01';
  const sendApp = incoming?.receivingApp || 'RADFLOW_OF';
  const sendFac = incoming?.receivingFacility || 'RADFLOW_DEPT';
  const recvApp = incoming?.sendingApp || 'RADFLOW_CLIENT';
  const recvFac = incoming?.sendingFacility || 'RADFLOW_HOSP';

  const lines = [
    `MSH|^~\\&|${sendApp}|${sendFac}|${recvApp}|${recvFac}|${ts}||ACK^${trigger}^ACK|ACK-${ctrl}|P|2.5.1`,
    `MSA|${ackCode}|${ctrl}|${ackCode === 'AA' ? 'Message accepted and validated (IHE SWF.b)' : errors.join('; ')}`,
  ];
  if (errors.length > 0) {
    lines.push(`ERR|||207^Application internal error^HL70357|E|||${errors.join('; ')}`);
  }
  return lines.join('\r');
}

function formatHl7Name(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length === 1) return `${parts[0]}^^^^`;
  const family = parts[parts.length - 1];
  const given = parts.slice(0, -1).join(' ');
  return `${family}^${given}^^^`;
}

function segment(name: string, values: Record<number, string>): string {
  const fields = Array<string>(Math.max(...Object.keys(values).map(Number)) + 1).fill(''); fields[0] = name;
  for (const [field, value] of Object.entries(values)) fields[Number(field)] = value;
  return fields.join('|');
}
function patientSegment(patient: Patient): string {
  return segment('PID', { 1: '1', 3: `${patient.id}^^^${patient.issuer || 'RADFLOW'}^PI`, 5: formatHl7Name(patient.name),
    7: patient.dob.replace(/-/g, ''), 8: ['M', 'F', 'O', 'U'].includes(patient.sex) ? patient.sex : 'U',
    18: `DEMO-${patient.id}^^^RADFLOW` });
}

/**
 * RAD-1 Patient Registration (ADT^A04^ADT_A01) or RAD-12 Patient Update (ADT^A08^ADT_A01).
 */
export function buildAdtMessage(patient: Patient, event: 'A04' | 'A08' = 'A04', controlId = `RAD1-${randomUUID()}`): string {
  const ts = hl7Timestamp();
  const dob = patient.dob.replace(/-/g, '');
  const sex = ['M', 'F', 'O', 'U'].includes(patient.sex) ? patient.sex : 'O';
  const struct = event === 'A08' ? 'ADT_A08' : 'ADT_A01';
  return [
    `MSH|^~\\&|RADFLOW_ADT|RADFLOW_HOSP|RADFLOW_OF|RADFLOW_DEPT|${ts}||ADT^${event}^${struct}|${controlId}|P|2.5.1`,
    `EVN|${event}|${ts}`,
    patientSegment(patient),
    `PV1|1|O|RAD-CLINIC^^^RADFLOW_HOSP||||DR100^SYNTHETIC^PHYSICIAN`,
  ].join('\r');
}

/**
 * RAD-12 / ITI-30 Patient Merge (ADT^A40^ADT_A39).
 */
export function buildAdtMergeMessage(surviving: Patient, subsumedId: string, controlId = `RAD12-MRG-${randomUUID()}`): string {
  const ts = hl7Timestamp();
  const dob = surviving.dob.replace(/-/g, '');
  const sex = ['M', 'F', 'O', 'U'].includes(surviving.sex) ? surviving.sex : 'O';
  return [
    `MSH|^~\\&|RADFLOW_ADT|RADFLOW_HOSP|RADFLOW_OF|RADFLOW_DEPT|${ts}||ADT^A40^ADT_A39|${controlId}|P|2.5.1`,
    `EVN|A40|${ts}`,
    patientSegment(surviving),
    `MRG|${subsumedId}^^^${surviving.issuer || 'RADFLOW'}^PI`,
    `PV1|1|O|RAD-CLINIC^^^RADFLOW_HOSP`,
  ].join('\r');
}

/**
 * RAD-2 Placer Order Management / RAD-3 Filler Order Management (OMG^O19^OMG_O19).
 * Order control codes: NW (New order), SC (Status changed), CA (Cancel order request), CR (Canceled as requested).
 */
export function buildOrderMessage(
  study: Study,
  patient: Patient,
  opts: {
    transaction: 'RAD-2' | 'RAD-3';
    orderControl?: 'NW' | 'SC' | 'CA' | 'CR';
    orderStatus?: 'IP' | 'SC' | 'CA' | 'CM';
    controlId?: string;
  },
): string {
  const ts = hl7Timestamp();
  const dob = patient.dob.replace(/-/g, '');
  const sex = ['M', 'F', 'O', 'U'].includes(patient.sex) ? patient.sex : 'O';
  const orderControl = opts.orderControl ?? 'NW';
  const orderStatus = opts.orderStatus ?? (orderControl === 'CA' || orderControl === 'CR' ? 'CA' : 'SC');
  const ctrl = opts.controlId ?? `${opts.transaction.replace('-', '')}-${randomUUID()}`;
  const isPlacer = opts.transaction === 'RAD-2';
  const sendApp = isPlacer ? 'RADFLOW_OP' : 'RADFLOW_OF';
  const recvApp = isPlacer ? 'RADFLOW_OF' : 'RADFLOW_OP';
  const priorityCode = study.priority === 'URGENT' ? 'S' : 'R';

  return [
    `MSH|^~\\&|${sendApp}|RADFLOW_HOSP|${recvApp}|RADFLOW_DEPT|${ts}||OMG^O19^OMG_O19|${ctrl}|P|2.5.1`,
    patientSegment(patient),
    `PV1|1|O|RAD-CLINIC^^^RADFLOW_HOSP`,
    `ORC|${orderControl}|${study.placerOrderNumber}^RADFLOW_OP|${study.fillerOrderNumber}^RADFLOW_OF||${orderStatus}||||${ts}|||DR200^ORDERING^CLINICIAN`,
    `TQ1|1||||||${ts}||${priorityCode}^${study.priority}^HL70485`,
    `OBR|1|${study.placerOrderNumber}^RADFLOW_OP|${study.fillerOrderNumber}^RADFLOW_OF|${study.requestedProcedureId}^${study.examType}^RADFLOW_PROC|||||||||${study.indication}|||||${study.accessionNumber}|${study.requestedProcedureId}|${study.scheduledSteps[0]?.id ?? `SPS-${study.id}`}||||${study.modality}`,
  ].join('\r');
}

/**
 * RAD-4 Procedure Scheduled / RAD-13 Procedure Update (OMI^O23^OMI_O23) from DSS/Order Filler -> Image Manager.
 */
export function buildProcedureScheduledMessage(
  study: Study,
  patient: Patient,
  opts?: { transaction?: 'RAD-4' | 'RAD-13'; orderControl?: 'NW' | 'XO' | 'CA'; controlId?: string },
): string {
  const ts = hl7Timestamp();
  const dob = patient.dob.replace(/-/g, '');
  const sex = ['M', 'F', 'O', 'U'].includes(patient.sex) ? patient.sex : 'O';
  const tx = opts?.transaction ?? 'RAD-4';
  const orderControl = opts?.orderControl ?? (tx === 'RAD-13' ? 'XO' : 'NW');
  const ctrl = opts?.controlId ?? `${tx.replace('-', '')}-${randomUUID()}`;
  const schedTs = study.scheduledAt ? hl7Timestamp(new Date(study.scheduledAt)) : ts;
  const priorityCode = study.priority === 'URGENT' ? 'S' : 'R';

  return [
    `MSH|^~\\&|RADFLOW_OF|RADFLOW_DEPT|RADFLOW_IM|RADFLOW_PACS|${ts}||OMI^O23^OMI_O23|${ctrl}|P|2.5.1`,
    patientSegment(patient),
    `PV1|1|O|RAD-CLINIC^^^RADFLOW_HOSP`,
    `ORC|${orderControl}|${study.placerOrderNumber}^RADFLOW_OP|${study.fillerOrderNumber}^RADFLOW_OF||SC||||${ts}`,
    `TQ1|1||||||${schedTs}||${priorityCode}^${study.priority}^HL70485`,
    `OBR|1|${study.placerOrderNumber}^RADFLOW_OP|${study.fillerOrderNumber}^RADFLOW_OF|${study.requestedProcedureId}^${study.examType}^RADFLOW_PROC|||||||||${study.indication}|||||${study.accessionNumber}|${study.requestedProcedureId}|${study.scheduledSteps[0]?.id ?? `SPS-${study.id}`}||||${study.modality}`,
    `IPC|${study.accessionNumber}|${study.requestedProcedureId}|${study.studyInstanceUid}|${study.scheduledSteps[0]?.id ?? `SPS-${study.id}`}|${study.modality}|${study.examType}^${study.examType}^RADFLOW_PROT|||${study.assignedDevice ?? `${study.modality}-01`}`,
  ].join('\r');
}

export type OutboundDeadLetterItem = {
  id: string;
  timestamp: string;
  transaction: string;
  rawMessage: string;
  attempts: number;
  lastError: string;
};

/**
 * HL7 v2.5.1 MLLP TCP Server & Client Engine with ACK validation and Dead-Letter Queue.
 */
export class Hl7MllpEngine {
  private server: net.Server | null = null;
  private listeningPort: number | null = null;
  public readonly deadLetters: OutboundDeadLetterItem[] = [];
  public readonly receivedMessages: ParsedHl7Message[] = [];
  private readonly processed = new Map<string, { raw: string; ack: string }>();
  private readonly outbound = new Set<string>();

  constructor(private readonly getConfig: () => Hl7Config = () => DEFAULT_HL7_CONFIG,
    private readonly onMessage?: (message: ParsedHl7Message) => void,
    private readonly onReceipt?: (raw: string, ack: string, code: 'AA' | 'AE' | 'AR', internal: boolean) => void) {}

  start(port = this.getConfig().port): Promise<number> {
    if (this.server && this.listeningPort !== null) {
      return Promise.resolve(this.listeningPort);
    }

    return new Promise((resolve, reject) => {
      const srv = net.createServer((socket) => {
        socket.on('error', () => {});
        let acc: Buffer = Buffer.alloc(0);
        socket.on('data', (chunk: Buffer) => {
          acc = Buffer.concat([acc, chunk]);
          if (acc.length > 1024 * 1024) { socket.destroy(); return; }
          const { messages, remaining } = extractMllpMessages(acc);
          acc = remaining;
          for (const msg of messages) {
            const validation = validateHl7Message(msg);
            const parsed = validation.parsed;
            const key = parsed ? `${parsed.sendingApp}|${parsed.sendingFacility}|${parsed.controlId}` : '';
            const previous = this.processed.get(key);
            if (previous && previous.raw === msg) { socket.write(wrapMllp(previous.ack)); continue; }
            if (previous) { socket.write(wrapMllp(buildHl7Ack(parsed, 'AR', ['Control ID reused with different content']))); continue; }
            if (validation.valid && parsed && !this.outbound.has(parsed.controlId)) {
              try { this.onMessage?.(parsed); }
              catch (error) { validation.ackCode = 'AE'; validation.errors.push((error as Error).message); }
            }
            if (validation.parsed) {
              this.receivedMessages.unshift(validation.parsed);
            }
            const ack = buildHl7Ack(validation.parsed, validation.ackCode, validation.errors);
            this.onReceipt?.(msg, ack, validation.ackCode, !!parsed && this.outbound.has(parsed.controlId));
            if (key) this.processed.set(key, { raw: msg, ack });
            if (this.processed.size > 10000) this.processed.delete(this.processed.keys().next().value!);
            socket.write(wrapMllp(ack));
          }
        });
      });

      srv.once('error', (err) => reject(err));
      srv.listen(port, '127.0.0.1', () => {
        const addr = srv.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : port;
        this.server = srv;
        this.listeningPort = actualPort;
        resolve(actualPort);
      });
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.server) {
        resolve();
        return;
      }
      const srv = this.server;
      this.server = null;
      this.listeningPort = null;
      srv.close(() => resolve());
    });
  }

  /**
   * Sends an ER7 HL7 message over MLLP TCP with retry semantics and returns the parsed ACK.
   */
  async sendMllp(
    er7Message: string,
    opts?: { host?: string; port?: number; transaction?: string },
  ): Promise<{ ok: boolean; ackCode: 'AA' | 'AE' | 'AR'; ackRaw: string; combinedRaw: string; latencyMs: number }> {
    const cfg = this.getConfig();
    const host = opts?.host ?? cfg.host;
    const port = opts?.port ?? (this.listeningPort ?? cfg.port);
    const transaction = opts?.transaction ?? 'HL7';
    let lastError = '';
    const controlId = parseHl7Message(er7Message).controlId;
    this.outbound.add(controlId);

    for (let attempt = 1; attempt <= Math.max(1, cfg.maxRetries); attempt++) {
      try {
        const t0 = Date.now();
        const ackRaw = await this.sendSingleAttempt(er7Message, host, port, cfg.timeoutMs);
        const latencyMs = Date.now() - t0;
        const parsedAck = parseHl7Message(ackRaw);
        const msa = parsedAck.segments.find((s) => s.name === 'MSA');
        if (msa?.fields[1] !== controlId) throw new Error('ACK MSA-2 does not match MSH-10 control ID');
        const ackCode = ((msa?.fields[0] as 'AA' | 'AE' | 'AR') || 'AE');
        const combinedRaw = [
          `--- Outbound MLLP Frame (${host}:${port}) [${transaction}] ---`,
          er7Message.replace(/\r/g, '\n'),
          `--- Inbound MLLP Acknowledgement (${latencyMs} ms, MSA-1=${ackCode}) ---`,
          ackRaw.replace(/\r/g, '\n'),
        ].join('\n');
        this.outbound.delete(controlId);
        if (!['AA', 'AE', 'AR'].includes(ackCode)) throw new Error('Unknown ACK code');
        return { ok: ackCode === 'AA', ackCode, ackRaw, combinedRaw, latencyMs };
      } catch (err) {
        lastError = (err as Error).message;
      }
    }

    this.deadLetters.unshift({
      id: `DLQ-${Date.now()}`,
      timestamp: new Date().toISOString(),
      transaction,
      rawMessage: er7Message,
      attempts: Math.max(1, cfg.maxRetries),
      lastError,
    });
    this.outbound.delete(controlId);
    throw new Error(`MLLP transport failed after ${cfg.maxRetries} attempts: ${lastError}`);
  }

  private sendSingleAttempt(er7Message: string, host: string, port: number, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host, port });
      let acc: Buffer = Buffer.alloc(0);
      let settled = false;

      const finish = (err?: Error, ack?: string) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (err) reject(err);
        else resolve(ack ?? '');
      };

      socket.setTimeout(timeoutMs, () => finish(new Error(`MLLP socket timeout (${timeoutMs} ms)`)));
      socket.on('error', (err) => finish(err));
      socket.on('connect', () => {
        socket.write(wrapMllp(er7Message));
      });
      socket.on('data', (chunk: Buffer) => {
        acc = Buffer.concat([acc, chunk]);
        const { messages } = extractMllpMessages(acc);
        if (messages.length > 0) {
          finish(undefined, messages[0]);
        }
      });
    });
  }
}
