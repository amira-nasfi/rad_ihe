import type { InteropEvent } from '../../shared/domain';
import { Badge, EmptyState } from '../ui';

const ACTOR_LANES = [
  'ADT Patient Registration',
  'Order Placer',
  'DSS/Order Filler',
  'PPS Manager',
  'Acquisition Modality',
  'Image Manager',
  'Image Archive',
  'Image Display',
];

function laneIndex(actor: string): number {
  const idx = ACTOR_LANES.findIndex((a) => actor.toLowerCase().includes(a.toLowerCase()) || a.toLowerCase().includes(actor.toLowerCase()));
  return idx === -1 ? 2 : idx;
}

export function SequenceDiagram({
  events,
  onSelectEvent,
}: {
  events: InteropEvent[];
  onSelectEvent?: (e: InteropEvent) => void;
}) {
  if (events.length === 0) {
    return (
      <EmptyState title="No transactions recorded for this filter">
        Perform a workflow action or run the guided demo to populate the IHE actor sequence diagram.
      </EmptyState>
    );
  }

  // Show chronological order (oldest at top -> newest at bottom)
  const chronological = [...events].reverse().slice(-20);

  return (
    <div className="seq-diagram" role="region" aria-label="IHE Actor Sequence Diagram">
      <div className="seq-header">
        {ACTOR_LANES.map((actor) => (
          <div key={actor} className="seq-lane-head">
            <span>{actor}</span>
          </div>
        ))}
      </div>
      <div className="seq-rows">
        {chronological.map((ev) => {
          const fromIdx = laneIndex(ev.actorFrom);
          const toIdx = laneIndex(ev.actorTo);
          const leftPct = (Math.min(fromIdx, toIdx) / (ACTOR_LANES.length - 1)) * 100;
          const widthPct = Math.max(6, (Math.abs(toIdx - fromIdx) / (ACTOR_LANES.length - 1)) * 100);
          const rightwards = toIdx >= fromIdx;

          return (
            <button
              type="button"
              key={ev.id}
              className="seq-row"
              data-failed={ev.status === 'FAILED' || undefined}
              onClick={() => onSelectEvent?.(ev)}
            >
              <div className="seq-meta">
                <Badge tone={ev.status === 'FAILED' ? 'danger' : 'info'}>{ev.transaction ?? ev.protocol}</Badge>
                <strong>{ev.operation}</strong>
                <small className="muted">
                  {ev.actorFrom} → {ev.actorTo} ({new Date(ev.timestamp).toLocaleTimeString()})
                </small>
              </div>
              <div className="seq-track">
                <div
                  className="seq-arrow"
                  data-dir={rightwards ? 'right' : 'left'}
                  data-failed={ev.status === 'FAILED' || undefined}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
