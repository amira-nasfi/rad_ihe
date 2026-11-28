import { Check } from 'lucide-react';
import type { Status, Study } from '../../shared/domain';
import { Badge, type Tone } from '../ui';

export const STATUS_TONE: Record<Status, Tone> = {
  REQUESTED: 'neutral',
  SCHEDULED: 'info',
  IN_PROGRESS: 'warn',
  ACQUIRED: 'brand',
  STORED: 'info',
  ARCHIVED: 'ok',
  CANCELLED: 'danger',
  DISCONTINUED: 'warn',
  REJECTED: 'danger',
};

export const TIMELINE_STEPS: Array<{ status: Status; label: string; rad: string; actor: string; summary: string }> = [
  { status: 'REQUESTED', label: 'Ordered', rad: 'RAD-2 / RAD-3', actor: 'Order Placer', summary: 'Exam requested' },
  { status: 'SCHEDULED', label: 'Scheduled', rad: 'RAD-4 / RAD-5', actor: 'DSS / Order Filler', summary: 'Room & time assigned' },
  { status: 'IN_PROGRESS', label: 'In Progress', rad: 'RAD-6 (MPPS)', actor: 'Acquisition Modality', summary: 'Patient being scanned' },
  { status: 'ACQUIRED', label: 'Acquired', rad: 'RAD-7 (MPPS)', actor: 'Acquisition Modality', summary: 'Scan completed' },
  { status: 'STORED', label: 'Transferred', rad: 'RAD-8 (C-STORE)', actor: 'Image Archive', summary: 'Sent to archive' },
  { status: 'ARCHIVED', label: 'Archived', rad: 'RAD-10 (StgCmt)', actor: 'Image Manager', summary: 'Ready for review' },
];

const STATUS_INDEX: Record<Status, number> = {
  REQUESTED: 0,
  SCHEDULED: 1,
  IN_PROGRESS: 2,
  ACQUIRED: 3,
  STORED: 4,
  ARCHIVED: 5,
  CANCELLED: 0,
  DISCONTINUED: 2,
  REJECTED: 4,
};

export function StudyStatusBadge({ status }: { status: Status }) {
  return <Badge tone={STATUS_TONE[status]}>{status.replace('_', ' ')}</Badge>;
}

export function StudyTimeline({
  study,
  compact = false,
  showTechnical = false,
}: {
  study: Study;
  compact?: boolean;
  showTechnical?: boolean;
}) {
  const currentIdx = STATUS_INDEX[study.status] ?? 0;

  if (compact) {
    return (
      <div className="study-timeline-compact" aria-label={`Workflow progress: ${study.status}`}>
        {TIMELINE_STEPS.map((st, idx) => {
          const done = idx < currentIdx || study.status === 'ARCHIVED';
          const active = idx === currentIdx && study.status !== 'ARCHIVED';
          return (
            <span
              key={st.status}
              className="timeline-pip"
              data-done={done || undefined}
              data-active={active || undefined}
              title={showTechnical ? `${st.label} [${st.rad}] (${st.actor})` : `${st.label}: ${st.summary}`}
            >
              {showTechnical ? st.rad.split(' ')[0] : st.label}
            </span>
          );
        })}
      </div>
    );
  }

  return (
    <div className="study-timeline-full">
      {TIMELINE_STEPS.map((st, idx) => {
        const done = idx < currentIdx || (study.status === 'ARCHIVED' && idx === currentIdx);
        const active = idx === currentIdx && study.status !== 'ARCHIVED';
        return (
          <div key={st.status} className="timeline-node" data-done={done || undefined} data-active={active || undefined}>
            <div className="timeline-circle">{done ? <Check size={13} /> : idx + 1}</div>
            <div className="timeline-meta">
              <strong>{st.label}</strong>
              {showTechnical && <span className="mono">{st.rad}</span>}
              <small>{showTechnical ? st.actor : st.summary}</small>
            </div>
          </div>
        );
      })}
    </div>
  );
}
