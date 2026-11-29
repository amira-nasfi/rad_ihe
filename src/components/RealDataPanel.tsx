import { useEffect, useState } from 'react';
import type { Study } from '../../shared/domain';
import { Badge, Button, Panel } from '../ui';

type Source = { id: string; modality: string; count: number; provenance: { source: string; license: string; sampleOnly?: boolean } };

export function RealDataPanel({ baseUrl, studies }: { baseUrl: string; studies: Study[] }) {
  const [sources, setSources] = useState<Source[]>([]);
  const [sourceId, setSourceId] = useState('');
  const [studyId, setStudyId] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const response = await fetch(`${baseUrl}/api/data/series`);
      if (!response.ok) throw new Error(await response.text());
      const items = (await response.json()) as Source[];
      const sorted = [...items].sort((a, b) => b.count - a.count);
      setSources(sorted);
      if (!sourceId && sorted.length > 0) {
        setSourceId(sorted[0].id);
      }
    } catch (error) {
      setMessage((error as Error).message);
    }
  }

  useEffect(() => {
    void refresh();
  }, [baseUrl]);

  const available = studies.filter((s) => ['REQUESTED', 'SCHEDULED'].includes(s.status));

  useEffect(() => {
    if (!studyId && available.length > 0) {
      setStudyId(available[0].id);
    } else if (studyId && !available.some((s) => s.id === studyId)) {
      setStudyId(available[0]?.id ?? '');
    }
  }, [available, studyId]);

  const activeSource = sources.find((s) => s.id === sourceId);

  return (
    <Panel
      title="Link Scan Dataset to Exam"
      description="Choose which 3D scan dataset (e.g., 218-slice CT volume) will be acquired for this patient’s exam."
      actions={
        activeSource ? (
          <Badge tone={activeSource.count > 1 ? 'ok' : 'info'}>
            {activeSource.modality} · {activeSource.count} {activeSource.count > 1 ? 'slices (3D Sequence)' : 'slice'}
          </Badge>
        ) : undefined
      }
    >
      <div className="row">
        <label className="row" style={{ gap: 6 }}>
          <strong>Scan Dataset</strong>
          <select
            className="ui-input"
            aria-label="Source DICOM series"
            value={sourceId}
            onChange={(e) => setSourceId(e.target.value)}
          >
            <option value="">Select dataset</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.modality} — {s.count} {s.count > 1 ? 'slices (Full 3D Sequence)' : 'slice (Single Sample)'}
              </option>
            ))}
          </select>
        </label>
        <label className="row" style={{ gap: 6 }}>
          <strong>Patient Exam</strong>
          <select
            className="ui-input"
            aria-label="Attach source to prescription"
            value={studyId}
            onChange={(e) => setStudyId(e.target.value)}
          >
            <option value="">Select pending exam</option>
            {available.map((s) => (
              <option key={s.id} value={s.id}>
                {s.examType} ({s.modality}) · Patient {s.patientId} · {s.id}
              </option>
            ))}
          </select>
        </label>
        <Button
          size="sm"
          variant="primary"
          disabled={!sourceId || !studyId || busy}
          onClick={async () => {
            setBusy(true);
            setMessage('');
            try {
              const response = await fetch(`${baseUrl}/api/data/attach`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sourceId, studyId }),
              });
              const data = await response.json();
              if (!response.ok) throw new Error(data.error);
              setMessage(`Linked ${data.instances.length} slices to this exam. Ready to schedule and scan!`);
            } catch (error) {
              setMessage((error as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Link Dataset to Exam
        </Button>
      </div>
      {message && (
        <p role="status" style={{ marginTop: 8, fontWeight: 600, color: 'var(--brand-ink)' }}>
          {message}
        </p>
      )}
    </Panel>
  );
}
