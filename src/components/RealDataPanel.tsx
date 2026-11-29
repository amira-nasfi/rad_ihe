import { useEffect, useState } from 'react';
import type { Study } from '../../shared/domain';
import { Button, Panel } from '../ui';

type Source = { id: string; modality: string; count: number; provenance: { source: string; license: string; sampleOnly?: boolean } };
export function RealDataPanel({ baseUrl, studies }: { baseUrl: string; studies: Study[] }) {
  const [sources, setSources] = useState<Source[]>([]);
  const [sourceId, setSourceId] = useState(''); const [studyId, setStudyId] = useState('');
  const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  async function refresh() {
    try {
      const response = await fetch(`${baseUrl}/api/data/series`);
      if (!response.ok) throw new Error(await response.text());
      setSources(await response.json());
    } catch (error) { setMessage((error as Error).message); }
  }
  useEffect(() => { void refresh(); }, [baseUrl]);
  const available = studies.filter(s => ['REQUESTED', 'SCHEDULED'].includes(s.status));
  return <Panel title="Real CT / MR data" description="Attach an authorized series or an explicitly labelled reference sample to a fictional prescription before acquisition.">
    <p>Import command: <code>npm run data:import -- "path/to/series" "provenance.json"</code></p>
    <div className="row">
      <label>Source <select aria-label="Source DICOM series" value={sourceId} onChange={e => setSourceId(e.target.value)}>
        <option value="">Select validated source</option>{sources.map(s => <option key={s.id} value={s.id}>{s.modality} · {s.count} instances · {s.id}</option>)}
      </select></label>
      <label>Prescription <select aria-label="Attach source to prescription" value={studyId} onChange={e => setStudyId(e.target.value)}>
        <option value="">Select prescription</option>{available.map(s => <option key={s.id} value={s.id}>{s.id} · {s.modality} · {s.patientId}</option>)}
      </select></label>
      <Button disabled={busy} onClick={() => void refresh()}>Refresh sources</Button>
      <Button disabled={!sourceId || !studyId || busy} onClick={async () => {
        setBusy(true); setMessage('');
        try {
          const response = await fetch(`${baseUrl}/api/data/attach`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({sourceId, studyId}) });
          const data = await response.json(); if (!response.ok) throw new Error(data.error);
          setMessage(`Prepared ${data.instances.length} instances for Study UID ${data.studyUid}. Continue in Schedule / Modality.`);
        } catch (error) { setMessage((error as Error).message); } finally { setBusy(false); }
      }}>Attach validated series</Button>
    </div>
    {sources.some(s => s.provenance.sampleOnly) && <p>Reference samples contain real acquisition pixels, but do not represent a complete examination or volume.</p>}
    {!sources.length && <p>No validated source series. Import CT and MR folders first; the network workflow never generates substitute images.</p>}
    {message && <p role="status">{message}</p>}
  </Panel>;
}
