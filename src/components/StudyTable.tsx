import type { ReactNode } from 'react';
import { patientName, type Patient, type Study } from '../../shared/domain';
import { Badge, DataTable, type Column } from '../ui';
import { StudyStatusBadge } from './StudyTimeline';

type Props = {
  studies: Study[];
  patients: Patient[];
  actions?: (s: Study) => ReactNode;
  onInspectStudy?: (s: Study) => void;
  showSearch?: boolean;
  caption?: string;
};

export function StudyTable({
  studies,
  patients,
  actions,
  onInspectStudy,
  showSearch = true,
  caption = 'Imaging studies',
}: Props) {
  const columns: Column<Study>[] = [
    {
      key: 'patient',
      header: 'Patient / Study',
      sort: (s) => patientName(patients, s.patientId),
      render: (s) => (
        <div>
          <strong>{patientName(patients, s.patientId)}</strong>
          <small>
            {s.patientId} · {s.id}
          </small>
        </div>
      ),
    },
    {
      key: 'exam',
      header: 'Examination',
      sort: (s) => s.examType,
      render: (s) => (
        <div>
          <span className="row" style={{ gap: 6 }}>
            <Badge tone="brand">{s.modality}</Badge>
            <strong>{s.examType}</strong>
          </span>
          <small>{s.indication}</small>
        </div>
      ),
    },
    {
      key: 'priority',
      header: 'Priority',
      sort: (s) => s.priority,
      render: (s) => <Badge tone={s.priority === 'URGENT' ? 'danger' : 'neutral'}>{s.priority}</Badge>,
    },
    {
      key: 'status',
      header: 'Status',
      sort: (s) => s.status,
      render: (s) => <StudyStatusBadge status={s.status} />,
    },
    {
      key: 'device',
      header: 'Room / Appointment',
      sort: (s) => s.scheduledAt ?? '',
      render: (s) => (
        <div>
          <strong>{s.assignedDevice || 'Unassigned'}</strong>
          <small>{s.scheduledAt ? new Date(s.scheduledAt).toLocaleString() : 'Awaiting scheduling'}</small>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      render: (s) => (
        <div className="row" style={{ gap: 8 }}>
          {actions?.(s)}
          {onInspectStudy && (
            <button type="button" className="ui-btn" data-size="sm" data-variant="ghost" onClick={() => onInspectStudy(s)}>
              Progress
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <DataTable
      rows={studies}
      columns={columns}
      rowKey={(s) => s.id}
      caption={caption}
      searchText={
        showSearch
          ? (s) => `${patientName(patients, s.patientId)} ${s.patientId} ${s.id} ${s.examType} ${s.modality} ${s.status}`
          : undefined
      }
      searchLabel="Filter by patient, study or examination..."
      empty={{
        title: 'No studies here yet',
        hint: 'Continue the workflow to populate this view.',
      }}
    />
  );
}
