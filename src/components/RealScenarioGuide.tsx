import { useEffect, useState } from 'react';
import type { Action, State, Study } from '../../shared/domain';
import { Badge, Button, Panel } from '../ui';

export function RealScenarioGuide({
  modality,
  baseUrl,
  act,
  onView,
}: {
  modality: 'CT' | 'MR';
  baseUrl: string;
  act: (action: Action, options?: { silent?: boolean }) => Promise<boolean>;
  onView: (study: Study) => void;
}) {
  const [sources, setSources] = useState<
    Array<{ id: string; modality: string; count: number; provenance?: { sampleOnly?: boolean } }>
  >([]);
  const [sourceId, setSourceId] = useState('');
  const [runId, setRunId] = useState(() => `${modality}-${Date.now()}`);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState('');

  async function refresh() {
    try {
      const response = await fetch(`${baseUrl}/api/data/series`);
      if (!response.ok) throw new Error(await response.text());
      const filtered = ((await response.json()) as typeof sources)
        .filter((s) => s.modality === modality)
        .sort((a, b) => b.count - a.count);
      setSources(filtered);
      if (filtered.length > 0 && (!sourceId || !filtered.some((s) => s.id === sourceId))) {
        setSourceId(filtered[0].id);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    void refresh();
  }, [baseUrl, modality]);

  async function run() {
    setBusy(true);
    setError('');
    setLog([]);
    const patientId = `P-${runId}`;
    const studyId = `S-${runId}`;
    const current = async () => {
      const response = await fetch(`${baseUrl}/api/state`);
      if (!response.ok) throw new Error(await response.text());
      return (await response.json()) as State;
    };
    const step = async (action: Action, explanation: string) => {
      if (!(await act(action, { silent: true })))
        throw new Error(`${explanation}: blocked. Inspect IHE Monitor, resolve the fault and resume.`);
      setLog((previous) => [...previous, explanation]);
    };
    try {
      let state = await current();
      if (!state.patients.some((p) => p.id === patientId))
        await step(
          {
            type: 'register',
            patient: { id: patientId, issuer: 'RADFLOW', name: `Demo ${modality} Patient`, dob: '1980-01-01', sex: 'O' },
          },
          'RAD-1: MLLP patient registration and correlated application ACK',
        );
      state = await current();
      if (!state.studies.some((s) => s.id === studyId))
        await step(
          {
            type: 'order',
            study: {
              id: studyId,
              patientId,
              modality,
              examType: `${modality} authorized acquisition`,
              indication: 'Fictional teaching scenario',
              priority: 'ROUTINE',
            },
          },
          'RAD-2 / RAD-3: prescription and filler notification',
        );
      let study = (await current()).studies.find((s) => s.id === studyId)!;
      if (['REQUESTED', 'SCHEDULED'].includes(study.status)) {
        const response = await fetch(`${baseUrl}/api/data/attach`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ studyId, sourceId }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        setLog((previous) => [
          ...previous,
          `Prepared ${data.instances.length} authorized instances with fictional identity`,
        ]);
      }
      if (study.status === 'REQUESTED')
        await step(
          { type: 'schedule', id: studyId, device: `${modality}-01`, at: new Date().toISOString() },
          'RAD-4: Image Manager received procedure schedule',
        );
      await step({ type: 'query', device: `${modality}-01` }, 'RAD-5: actual MWL C-FIND response');
      study = (await current()).studies.find((s) => s.id === studyId)!;
      if (study.status === 'SCHEDULED')
        await step({ type: 'start', id: studyId }, 'RAD-6: MPPS IN PROGRESS accepted');
      study = (await current()).studies.find((s) => s.id === studyId)!;
      if (study.status === 'IN_PROGRESS')
        await step({ type: 'complete', id: studyId }, 'RAD-7: MPPS COMPLETED accepted');
      study = (await current()).studies.find((s) => s.id === studyId)!;
      if (study.status === 'ACQUIRED')
        await step(
          { type: 'store', id: studyId },
          'RAD-8: all instances transferred and independently verified in Orthanc',
        );
      study = (await current()).studies.find((s) => s.id === studyId)!;
      if (study.status === 'STORED')
        await step(
          { type: 'commit', id: studyId },
          'RAD-10: archive N-EVENT-REPORT confirmed every SOP Instance UID',
        );
      await step({ type: 'view', id: studyId }, 'WIA: archive metadata verified; opening real WADO-RS pixels');
      onView((await current()).studies.find((s) => s.id === studyId)!);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const activeSource = sources.find((s) => s.id === sourceId);

  return (
    <Panel
      title={`${modality === 'MR' ? 'IRM' : 'CT'} de bout en bout (Real Orthanc PACS Pipeline)`}
      description="Executes real HL7 v2.5.1 MLLP and DICOM DIMSE transactions with an authorized acquisition dataset and opens the study in the WADO-RS PACS viewer."
      actions={
        activeSource ? (
          <Badge tone={activeSource.count > 1 ? 'ok' : 'info'}>
            {activeSource.count} {activeSource.count > 1 ? 'slices (3D Volume)' : 'slice (Sample)'}
          </Badge>
        ) : undefined
      }
    >
      <div className="row">
        <label className="row" style={{ gap: 6 }}>
          <strong>Series</strong>
          <select
            className="ui-input"
            aria-label={`${modality} demo source`}
            disabled={busy}
            value={sourceId}
            onChange={(e) => setSourceId(e.target.value)}
          >
            <option value="">Select validated {modality} series</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} · {s.count} {s.count > 1 ? 'instances (Full 3D Series)' : 'instance (Reference Sample)'}
              </option>
            ))}
          </select>
        </label>
        <Button size="sm" disabled={busy} onClick={() => void refresh()}>
          Refresh
        </Button>
        <Button size="sm" variant="primary" disabled={busy || !sourceId} onClick={() => void run()}>
          {busy ? 'Running…' : 'Run / resume scenario'}
        </Button>
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            setRunId(`${modality}-${Date.now()}`);
            setLog([]);
            setError('');
          }}
        >
          New examination
        </Button>
      </div>
      <small style={{ display: 'block', marginTop: 8 }}>
        Exam: S-{runId}. For PACS failure recovery, inject PACS failure in Modality before running; resolve it, then resume the same scenario.
      </small>
      {activeSource?.provenance?.sampleOnly && (
        <p style={{ fontSize: 13, marginTop: 6 }}>
          Real acquisition reference sample. This demonstration uses a limited number of original images, not a complete examination.
        </p>
      )}
      {!sources.length && (
        <p style={{ fontSize: 13, marginTop: 6 }}>
          Import an authorized {modality} series or an explicitly labelled reference sample before running.
        </p>
      )}
      {log.length > 0 && <ol style={{ marginTop: 10 }}>{log.map((entry, index) => <li key={index}>{entry}</li>)}</ol>}
      {error && (
        <p role="alert" style={{ color: '#ef4444', marginTop: 8 }}>
          {error}
        </p>
      )}
    </Panel>
  );
}
