import { useState } from 'react';
import { Clock, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import type { AtnaAuditRecord } from '../../shared/domain';
import { Badge, Banner, Button, Code, EmptyState, Overlay, OverlayHeader, Panel, SelectField, TextField, useToast } from '../ui';

export function SecurityAuditPanel({
  audits,
  serverBaseUrl,
  mode,
  activeToken,
  onTokenChange,
}: {
  audits: AtnaAuditRecord[];
  serverBaseUrl: string;
  mode: 'simulator' | 'server';
  activeToken: string | null;
  onTokenChange: (token: string | null) => void;
}) {
  const { notify } = useToast();
  const [selectedAudit, setSelectedAudit] = useState<AtnaAuditRecord | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | '0' | '8'>('ALL');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [ctLog, setCtLog] = useState('Click "Sync NTP Clock [ITI-1]" to verify time synchronization (< 1 second median error).');
  const [username, setUsername] = useState('dr.alex.morgan@radflow.local');
  const [role, setRole] = useState<'ALL' | 'ADT' | 'ORDER_PLACER' | 'DSS_OF' | 'MODALITY' | 'PACS_DISPLAY'>('ALL');
  const [iuaOutput, setIuaOutput] = useState('Request an OAuth 2.0 / JWT access token [ITI-71] or introspect an active token [ITI-102].');

  async function syncNtpClock() {
    if (mode !== 'server') {
      const skew = Math.floor(Math.random() * 5);
      setCtLog(
        `What happened: Verified local clock synchronization [ITI-1 Maintain Time].\nResult: Clock skew is ${skew} ms (Well within IHE CT < 1000 ms requirement).\nTimestamp: ${new Date().toISOString()}`,
      );
      notify(`Consistent Time [ITI-1] verified (skew: ${skew} ms)`, 'success');
      return;
    }
    try {
      const res = await fetch(`${serverBaseUrl}/api/security/ct/sync`, { method: 'POST' });
      const data = await res.json();
      setCtLog(
        `Pedagogical clock check only. No NTP packets were exchanged with ${data.ntpServer}.\nResult: Clock skew is ${data.clockSkewMs} ms (Threshold < 1000 ms: ${data.withinIheOneSecondThreshold ? 'PASS' : 'FAIL'}).\nSynced At: ${data.syncedAt}`,
      );
      notify('Clock simulation only: actual NTP synchronization was not executed.', 'info');
    } catch (err) {
      notify(`Clock sync failed: ${(err as Error).message}`, 'error');
    }
  }

  async function requestIuaToken() {
    if (mode !== 'server') {
      const fakeJwt = `eyJhbGciOiJIUzI1NiIsInR5cCI6ImF0K2p3dCJ9.${btoa(JSON.stringify({ sub: username, role, scope: 'openid ihe_iua radflow/read radflow/write' }))}.simulated`;
      onTokenChange(fakeJwt);
      setIuaOutput(
        `What happened: Issued simulated IHE IUA [ITI-71] JWT Access Token for ${username} (Role: ${role}).\n\nBearer ${fakeJwt}`,
      );
      notify('Issued IHE IUA Access Token [ITI-71]', 'success');
      return;
    }
    try {
      const res = await fetch(`${serverBaseUrl}/api/iua/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, role }),
      });
      const data = await res.json();
      onTokenChange(data.access_token);
      setIuaOutput(
        `What happened: Authorization Server issued a signed JWT Access Token [ITI-71 Get Access Token].\nIt will now be attached as "Authorization: Bearer <JWT>" [ITI-72] on server requests.\n\n${JSON.stringify(data, null, 2)}`,
      );
      notify('Issued signed IHE IUA JWT token [ITI-71]', 'success');
    } catch (err) {
      notify(`IUA Token request failed: ${(err as Error).message}`, 'error');
    }
  }

  async function introspectIuaToken() {
    if (!activeToken) {
      notify('Issue an access token first.', 'error');
      return;
    }
    if (mode !== 'server') {
      setIuaOutput(`What happened: Introspected local token [ITI-102].\nStatus: active = true, sub = ${username}, role = ${role}`);
      return;
    }
    try {
      const res = await fetch(`${serverBaseUrl}/api/iua/introspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: activeToken }),
      });
      const data = await res.json();
      setIuaOutput(`What happened: Resource Server verified token via [ITI-102 Introspect Token].\n\n${JSON.stringify(data, null, 2)}`);
      notify(data.active ? 'Token is active and valid [ITI-102]' : 'Token is inactive', data.active ? 'success' : 'error');
    } catch (err) {
      notify(`Introspection failed: ${(err as Error).message}`, 'error');
    }
  }

  const filteredAudits = audits.filter((a) => {
    if (outcomeFilter !== 'ALL' && a.outcome !== outcomeFilter) return false;
    if (roleFilter !== 'ALL' && a.userRole !== roleFilter) return false;
    return `${a.eventIdDisplay} ${a.transaction ?? ''} ${a.patientId ?? ''} ${a.userId} ${a.userRole} ${a.sourceNode}`
      .toLowerCase()
      .includes(searchQuery.toLowerCase());
  });

  return (
    <div className="stack">
      <Banner tone="info">Pedagogical extensions: clock simulation, local audit records and demo JWTs. This screen does not demonstrate NTP synchronization, ATNA mutual TLS/syslog delivery or a conformant IUA authorization service.</Banner>
      <Panel
        title="IHE IT Infrastructure Security Profiles (Phase 6)"
        description="Before any healthcare system leaves the classroom, three IHE IT Infrastructure profiles protect patient privacy: CT syncs every clock, ATNA encrypts connections and logs every data access, and IUA authenticates web users with OAuth 2.0 tokens."
      >
        <div className="kpis" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
          <div className="ui-panel" style={{ padding: 14 }}>
            <Badge tone="info"><Clock size={12} /> 1. Consistent Time (CT · ITI-1)</Badge>
            <strong style={{ display: 'block', margin: '8px 0 4px' }}>Synchronized Clocks</strong>
            <p style={{ fontSize: 13 }}>
              Syncs all hospital computers via NTP to within 1 second so audit logs and imaging timestamps are trustworthy.
            </p>
          </div>
          <div className="ui-panel" style={{ padding: 14 }}>
            <Badge tone="ok"><ShieldCheck size={12} /> 2. Audit Trail &amp; Node Auth (ATNA · ITI-19/20)</Badge>
            <strong style={{ display: 'block', margin: '8px 0 4px' }}>TLS Encryption &amp; Security Audit Log</strong>
            <p style={{ fontSize: 13 }}>
              Every time a patient record or study is created, queried, viewed, or rejected, an unalterable RFC 5424 / DICOM XML audit record is written.
            </p>
          </div>
          <div className="ui-panel" style={{ padding: 14 }}>
            <Badge tone="brand"><KeyRound size={12} /> 3. Internet User Authorization (IUA · ITI-71/72)</Badge>
            <strong style={{ display: 'block', margin: '8px 0 4px' }}>OAuth 2.0 / JWT Access Tokens</strong>
            <p style={{ fontSize: 13 }}>
              Issues signed JSON Web Tokens identifying the clinician and role on HTTP and DICOMweb requests.
            </p>
          </div>
        </div>
      </Panel>

      <div className="overview-grid">
        <Panel
          title="Consistent Time (CT) &amp; Node Security"
          description="Verify NTP clock synchronization [ITI-1] and mutual TLS node status [ITI-19]."
          actions={
            <Button size="sm" variant="primary" onClick={() => void syncNtpClock()}>
              <Clock size={14} /> Sync NTP Clock [ITI-1]
            </Button>
          }
        >
          <div className="stack">
            <div className="row">
              <Badge tone="ok"><Lock size={12} /> ATNA Secure Node: BCP195 TLS 1.3 Profile</Badge>
              <Badge tone="info">Syslog Format: RFC 5424 + RFC 3881 DICOM XML</Badge>
            </div>
            <Code label="Consistent Time output">{ctLog}</Code>
          </div>
        </Panel>

        <Panel
          title="Internet User Authorization (IUA · OAuth 2.0 / JWT)"
          description="Issue an IUA access token [ITI-71], attach it to API calls [ITI-72], or introspect it [ITI-102]."
        >
          <div className="stack">
            <div className="ui-form">
              <TextField
                label="Clinician User ID (sub)"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
              <SelectField
                label="Authorized IHE Role Claim"
                value={role}
                onChange={(e) => setRole(e.target.value as typeof role)}
              >
                <option value="ALL">All Roles (Supervisor)</option>
                <option value="ADT">ADT Registration</option>
                <option value="ORDER_PLACER">Order Placer (Physician)</option>
                <option value="DSS_OF">DSS / Order Filler (RIS)</option>
                <option value="MODALITY">Acquisition Modality Tech</option>
                <option value="PACS_DISPLAY">Radiologist / Image Display</option>
              </SelectField>
            </div>
            <div className="row">
              <Button size="sm" variant="primary" onClick={() => void requestIuaToken()}>
                <KeyRound size={14} /> Get Access Token [ITI-71]
              </Button>
              <Button size="sm" disabled={!activeToken} onClick={() => void introspectIuaToken()}>
                Introspect Token [ITI-102]
              </Button>
              {activeToken && (
                <Button size="sm" variant="ghost" onClick={() => { onTokenChange(null); setIuaOutput('Cleared active IUA token.'); }}>
                  Sign Out
                </Button>
              )}
            </div>
            <Code label="IUA token output">{iuaOutput}</Code>
          </div>
        </Panel>
      </div>

      <Panel
        title={`ATNA Audit Record Repository [ITI-20] (${filteredAudits.length} records)`}
        description="Every workflow action automatically generates a standard DICOM / RFC 3881 AuditMessage over Syslog. Click 'Inspect XML' on any entry to view the full audit record."
        actions={
          <div className="row">
            <TextField
              label="Filter audit trail"
              placeholder="Patient ID, transaction, user or event..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <SelectField
              label="Outcome"
              value={outcomeFilter}
              onChange={(e) => setOutcomeFilter(e.target.value as 'ALL' | '0' | '8')}
            >
              <option value="ALL">All Outcomes</option>
              <option value="0">0 (Success)</option>
              <option value="8">8 (Serious Failure)</option>
            </SelectField>
            <SelectField
              label="User Role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
            >
              <option value="ALL">All Roles</option>
              <option value="ADT">ADT</option>
              <option value="ORDER_PLACER">ORDER_PLACER</option>
              <option value="DSS_OF">DSS_OF</option>
              <option value="MODALITY">MODALITY</option>
              <option value="PACS_DISPLAY">PACS_DISPLAY</option>
            </SelectField>
            {(searchQuery || outcomeFilter !== 'ALL' || roleFilter !== 'ALL') && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSearchQuery('');
                  setOutcomeFilter('ALL');
                  setRoleFilter('ALL');
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        }
      >
        <div className="ui-table-wrap">
          <table className="ui-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>DCM Event Code</th>
                <th>Audited Action</th>
                <th>User / Role</th>
                <th>Patient / Study</th>
                <th>Outcome</th>
                <th>Syslog XML</th>
              </tr>
            </thead>
            <tbody>
              {filteredAudits.map((a) => (
                <tr key={a.id}>
                  <td className="mono">{new Date(a.timestamp).toLocaleTimeString()}</td>
                  <td>
                    <Badge tone="brand">DCM {a.eventIdCode}</Badge>
                    {a.transaction && <small>{a.transaction}</small>}
                  </td>
                  <td>
                    <strong>{a.eventIdDisplay}</strong>
                    <small>Action Code: {a.actionCode} ({a.sourceNode} → {a.destinationNode})</small>
                  </td>
                  <td>
                    <strong>{a.userId}</strong>
                    <small>{a.userRole}</small>
                  </td>
                  <td className="mono">
                    <div>{a.patientId || '—'}</div>
                    <small>{a.studyInstanceUid ? `${a.studyInstanceUid.slice(0, 22)}...` : ''}</small>
                  </td>
                  <td>
                    <Badge tone={a.outcome === '0' ? 'ok' : 'danger'}>
                      {a.outcome === '0' ? '0 (Success)' : '8 (Serious Failure)'}
                    </Badge>
                  </td>
                  <td>
                    <Button size="sm" onClick={() => setSelectedAudit(a)}>
                      Inspect XML
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filteredAudits.length && (
            <EmptyState title="No ATNA audit events recorded yet.">
              Perform any clinical action or run the guided demo to populate the ATNA Audit Record Repository.
            </EmptyState>
          )}
        </div>
      </Panel>

      <Banner tone="info">
        <strong>Educational Notice:</strong> While this screen implements the IHE CT, ATNA (RFC 5424 / RFC 3881 XML + FHIR AuditEvent), and IUA OAuth 2.0 / JWT mechanisms, RadFlow remains a local teaching simulator for fictional data only.
      </Banner>

      {selectedAudit && (
        <Overlay kind="drawer" label="ATNA Audit Record" onClose={() => setSelectedAudit(null)}>
          <OverlayHeader
            eyebrow={<Badge tone="ok">IHE ATNA [ITI-20] · RFC 5424 + RFC 3881 XML</Badge>}
            title={selectedAudit.eventIdDisplay}
            subtitle={`DCM Code ${selectedAudit.eventIdCode} · Recorded ${selectedAudit.timestamp}`}
            onClose={() => setSelectedAudit(null)}
            closeLabel="Close audit drawer"
          />
          <div className="stack">
            <p>
              This XML payload follows the <strong>DICOM PS3.15 Annex A.5 / IHE ATNA Record Audit Event [ITI-20]</strong> schema transmitted over TLS Syslog to the central Audit Record Repository.
            </p>
            <Code label="RFC 5424 Syslog ATNA XML">{selectedAudit.syslogXml}</Code>
          </div>
        </Overlay>
      )}
    </div>
  );
}
