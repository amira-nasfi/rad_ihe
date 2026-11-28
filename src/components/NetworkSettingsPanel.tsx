import { useEffect, useState } from 'react';
import { CheckCircle2, Network, Play, RefreshCw, Server } from 'lucide-react';
import { Badge, Banner, Button, Code, Panel, SelectField, TextField, useToast } from '../ui';

type NetworkConfigResponse = {
  dicom: {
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
  };
  hl7: {
    host: string;
    port: number;
    sendingFacility: string;
    receivingFacility: string;
  };
  storedObjects: Array<{
    sopInstanceUid: string;
    studyId: string;
    patientId: string;
    accessionNumber: string;
    modality: string;
    committed: boolean;
    storedAt: string;
  }>;
  deadLetters: Array<{
    id: string;
    timestamp: string;
    transaction: string;
    attempts: number;
    lastError: string;
  }>;
};

export function NetworkSettingsPanel({
  serverBaseUrl,
  mode,
  onToggleMode,
}: {
  serverBaseUrl: string;
  mode: 'simulator' | 'server';
  onToggleMode: (next: 'simulator' | 'server') => void;
}) {
  const { notify } = useToast();
  const [config, setConfig] = useState<NetworkConfigResponse | null>(null);
  const [serverReachable, setServerReachable] = useState(false);
  const [diagnosticLog, setDiagnosticLog] = useState<string>(
    'Click one of the test buttons above to send a real message and see the response here.',
  );
  const [busy, setBusy] = useState(false);

  async function refreshConfig() {
    try {
      const res = await fetch(`${serverBaseUrl}/api/network/config`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as NetworkConfigResponse;
      setConfig(data);
      setServerReachable(true);
    } catch {
      setServerReachable(false);
    }
  }

  useEffect(() => {
    refreshConfig();
  }, [serverBaseUrl, mode]);

  async function updateConfig(patch: { dicom?: Record<string, unknown>; hl7?: Record<string, unknown> }) {
    try {
      const res = await fetch(`${serverBaseUrl}/api/network/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await refreshConfig();
      notify('Settings saved.', 'success');
    } catch (err) {
      notify(`Could not update settings: ${(err as Error).message}`, 'error');
    }
  }

  async function runEcho(target: 'ris' | 'orthanc') {
    setBusy(true);
    try {
      const res = await fetch(`${serverBaseUrl}/api/network/echo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      });
      const data = await res.json();
      setDiagnosticLog(
        `What happened: Sent a DICOM C-ECHO ("Are you online?" ping) to ${target.toUpperCase()}.\nResult: ${data.ok ? 'Connected & responded!' : 'Failed'} (${data.latencyMs} ms)\n\n${data.raw || ''}`,
      );
      notify(data.ok ? `DICOM Ping (C-ECHO) succeeded (${data.latencyMs} ms)` : 'DICOM Ping failed', data.ok ? 'success' : 'error');
    } catch (err) {
      setDiagnosticLog(`Error: ${(err as Error).message}\nMake sure the server is running (npm run dev:server).`);
      notify('DICOM Ping failed — is the server running?', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runMwlTest() {
    setBusy(true);
    try {
      const res = await fetch(`${serverBaseUrl}/api/network/mwl`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device: 'CT-01' }),
      });
      const data = await res.json();
      setDiagnosticLog(
        `What happened: Scanner CT-01 asked the RIS for today's scheduled patients (RAD-5 Worklist Query / DICOM C-FIND).\nResult: Found ${data.matches?.length ?? 0} scheduled exam(s).\n\n${data.raw || ''}`,
      );
      notify(`Worklist query returned ${data.matches?.length ?? 0} scheduled exam(s)`, 'success');
    } catch (err) {
      setDiagnosticLog(`Worklist Query Error: ${(err as Error).message}`);
      notify('Worklist query failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runHl7Ping() {
    setBusy(true);
    try {
      const res = await fetch(`${serverBaseUrl}/api/network/hl7/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      setDiagnosticLog(
        `What happened: Sent a test HL7 v2.5.1 patient message wrapped in MLLP to port 12575.\nResult: Receiver replied with acknowledgment code "${data.ackCode}" (AA = Application Accept).\n\n${data.combinedRaw || ''}`,
      );
      notify(`HL7 message accepted (ACK code: ${data.ackCode})`, data.ok ? 'success' : 'error');
    } catch (err) {
      setDiagnosticLog(`HL7 Test Error: ${(err as Error).message}`);
      notify('HL7 test failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runWiaDicomWebTest() {
    setBusy(true);
    try {
      const res = await fetch(`${serverBaseUrl}/api/dicomweb/studies`);
      const data = await res.json();
      setDiagnosticLog(
        `What happened: Queried PACS over RESTful DICOMweb QIDO-RS [IHE WIA Profile — GET /api/dicomweb/studies].\nResult: Returned ${Array.isArray(data) ? data.length : 0} archived DICOM study JSON metadata object(s).\n\n${JSON.stringify(data, null, 2)}`,
      );
      notify(`IHE WIA QIDO-RS returned ${Array.isArray(data) ? data.length : 0} studies`, 'success');
    } catch (err) {
      setDiagnosticLog(`WIA DICOMweb Error: ${(err as Error).message}`);
      notify('WIA DICOMweb query failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runPixPdqTest() {
    setBusy(true);
    try {
      const res = await fetch(`${serverBaseUrl}/api/iti/pix-pdq?name=Alex`);
      const data = await res.json();
      setDiagnosticLog(
        `What happened: Executed IHE ITI Patient Demographics Query [PDQ ITI-21 / PIX ITI-9 — GET /api/iti/pix-pdq?name=Alex].\nResult: Matched ${data.matches?.length ?? 0} patient record(s) across assigning authorities.\n\n${JSON.stringify(data, null, 2)}`,
      );
      notify(`IHE PDQ [ITI-21] returned ${data.matches?.length ?? 0} match(es)`, 'success');
    } catch (err) {
      setDiagnosticLog(`PIX/PDQ Error: ${(err as Error).message}`);
      notify('PIX/PDQ query failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <Panel
        title="How Systems Talk in RadFlow"
        description="A hospital uses two standard languages: HL7 for text paperwork (registration, orders, scheduling) and DICOM for scanner worklists, status updates, and images."
      >
        <div className="kpis" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
          <div className="ui-panel" style={{ padding: 14 }}>
            <Badge tone="info">1. HL7 over MLLP (Port 12575)</Badge>
            <strong style={{ display: 'block', margin: '8px 0 4px' }}>Hospital Paperwork</strong>
            <p style={{ fontSize: 13 }}>
              Used by Registration, Order Entry, and the RIS Scheduler to send patient details and exam orders (`RAD-1`, `RAD-2`, `RAD-4`).
            </p>
          </div>
          <div className="ui-panel" style={{ padding: 14 }}>
            <Badge tone="brand">2. DICOM DIMSE (Port 10404)</Badge>
            <strong style={{ display: 'block', margin: '8px 0 4px' }}>Scanner & Image Commands</strong>
            <p style={{ fontSize: 13 }}>
              Scanners don’t speak HL7. They use DICOM to ask for their worklist (`RAD-5`), report scan progress (`RAD-6/7`), and store images (`RAD-8/10`).
            </p>
          </div>
          <div className="ui-panel" style={{ padding: 14 }}>
            <Badge tone="ok">3. IHE Scheduled Workflow (SWF.b)</Badge>
            <strong style={{ display: 'block', margin: '8px 0 4px' }}>The Traffic Rulebook</strong>
            <p style={{ fontSize: 13 }}>
              Connects HL7 and DICOM together so patient IDs and order numbers stay consistent from registration to PACS archive.
            </p>
          </div>
        </div>
      </Panel>

      <Panel
        title="Simulation Mode vs. Live Network Server"
        description="Choose whether actions run purely inside your browser or send real HL7 and DICOM packets through the local Node server."
        actions={
          <div className="row">
            <Badge tone={serverReachable ? 'ok' : 'warn'}>
              {serverReachable ? 'Local Protocol Server Online (:3001)' : 'Server Offline'}
            </Badge>
            <Button variant="ghost" size="sm" onClick={refreshConfig}>
              <RefreshCw size={14} /> Refresh Status
            </Button>
          </div>
        }
      >
        <div className="row">
          <Button
            variant={mode === 'simulator' ? 'primary' : 'default'}
            onClick={() => onToggleMode('simulator')}
          >
            Browser Simulator (Offline)
          </Button>
          <Button
            variant={mode === 'server' ? 'primary' : 'default'}
            onClick={() => onToggleMode('server')}
          >
            <Network size={15} /> Live Network Server (Real HL7 + DICOM)
          </Button>
        </div>
      </Panel>

      <div className="overview-grid">
        <Panel
          title="DICOM Server Settings (Scanner ↔ RIS & PACS)"
          description="In DICOM, every system has an AE Title (a short call-sign like RADFLOW_RIS or CT-01) and a TCP port."
        >
          {config ? (
            <div className="stack">
              <div className="ui-form">
                <TextField
                  label="RIS Call-Sign (AE Title)"
                  value={config.dicom.risAeTitle}
                  hint="Answers worklist (RAD-5) & MPPS (RAD-6/7)"
                  onChange={(e) => updateConfig({ dicom: { risAeTitle: e.target.value } })}
                />
                <TextField
                  label="DICOM Port"
                  type="number"
                  value={config.dicom.risPort}
                  disabled
                  hint="Listening for DIMSE commands"
                />
                <SelectField
                  label="Where to Store Images (RAD-8)"
                  value={config.dicom.pacsTargetMode}
                  hint="Built-in archive or external Orthanc container"
                  onChange={(e) => updateConfig({ dicom: { pacsTargetMode: e.target.value } })}
                >
                  <option value="internal">Built-in RadFlow PACS Archive</option>
                  <option value="orthanc">External Orthanc Docker PACS (:4242)</option>
                </SelectField>
                <SelectField
                  label="PPS Manager Relay (RAD-6 / RAD-7)"
                  value={config.dicom.ppsManagerEnabled ? 'enabled' : 'disabled'}
                  hint="Forwards scan start/finish to both RIS and PACS"
                  onChange={(e) => updateConfig({ dicom: { ppsManagerEnabled: e.target.value === 'enabled' } })}
                >
                  <option value="enabled">Enabled (Notify RIS + PACS)</option>
                  <option value="disabled">Disabled (RIS only)</option>
                </SelectField>
              </div>
              <div className="row">
                <Badge tone="neutral">Images Stored in PACS: {config.storedObjects.length}</Badge>
              </div>
            </div>
          ) : (
            <p className="muted">Connect to the server to view or edit DICOM settings.</p>
          )}
        </Panel>

        <Panel
          title="HL7 Server Settings (Registration & Orders)"
          description="HL7 text messages are wrapped in an MLLP envelope so the receiver knows where each message starts and ends."
        >
          {config ? (
            <div className="stack">
              <div className="ui-form">
                <TextField
                  label="Sending Facility (MSH-4)"
                  value={config.hl7.sendingFacility}
                  hint="Hospital name in HL7 header"
                  onChange={(e) => updateConfig({ hl7: { sendingFacility: e.target.value } })}
                />
                <TextField
                  label="Receiving Department (MSH-6)"
                  value={config.hl7.receivingFacility}
                  hint="Radiology department name"
                  onChange={(e) => updateConfig({ hl7: { receivingFacility: e.target.value } })}
                />
                <TextField
                  label="HL7 MLLP Port"
                  type="number"
                  value={config.hl7.port}
                  disabled
                  hint="Listening for HL7 messages"
                />
              </div>
              <div className="row">
                <Badge tone="ok"><CheckCircle2 size={12} /> Standard: HL7 v2.5.1 (auto-acknowledges with MSA|AA)</Badge>
              </div>
            </div>
          ) : (
            <p className="muted">Connect to the server to view or edit HL7 settings.</p>
          )}
        </Panel>
      </div>

      <Panel
        title="Test the Live Connections"
        description="Click any button below to send a real message to the server and read a plain-English summary + the technical message."
        actions={
          <div className="row">
            <Button size="sm" variant="primary" disabled={busy} onClick={() => runEcho('ris')}>
              <Play size={13} /> 1. Test DICOM Ping (C-ECHO)
            </Button>
            <Button size="sm" disabled={busy} onClick={runMwlTest}>
              2. Test Scanner Worklist [RAD-5]
            </Button>
            <Button size="sm" disabled={busy} onClick={runHl7Ping}>
              3. Test HL7 Message (MLLP)
            </Button>
            <Button size="sm" disabled={busy} onClick={runWiaDicomWebTest}>
              4. Test WIA DICOMweb (QIDO-RS)
            </Button>
            <Button size="sm" disabled={busy} onClick={runPixPdqTest}>
              5. Test ITI PIX / PDQ Query
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => runEcho('orthanc')}>
              <Server size={13} /> Optional: Ping External Orthanc (:4242)
            </Button>
          </div>
        }
      >
        <Banner tone="info">
          <strong>Tip:</strong> Buttons 1, 2, and 3 test the built-in RadFlow server and always work out of the box. The optional Orthanc button only connects if you have an external Orthanc Docker container running on port 4242.
        </Banner>
        <div style={{ marginTop: 12 }}>
          <Code label="Test result">{diagnosticLog}</Code>
        </div>
      </Panel>
    </div>
  );
}
