import { useMemo, useState, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { patientName, type Modality, type Patient, type Status, type Study } from '../../shared/domain';
import { Badge, Button, DataTable, type Column } from '../ui';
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
  const [modalityFilter, setModalityFilter] = useState<'ALL' | Modality>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | Status>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | 'ROUTINE' | 'URGENT'>('ALL');
  const [roomFilter, setRoomFilter] = useState<'ALL' | 'CT-01' | 'MR-01' | 'XR-01' | 'UNASSIGNED'>('ALL');

  const distinctStatuses = useMemo(() => {
    const s = new Set<Status>();
    for (const st of studies) s.add(st.status);
    return Array.from(s);
  }, [studies]);

  const modalityCounts = useMemo(() => {
    const counts: Record<'ALL' | Modality, number> = { ALL: studies.length, CT: 0, MR: 0, XR: 0 };
    for (const st of studies) {
      if (st.modality in counts) counts[st.modality]++;
    }
    return counts;
  }, [studies]);

  const filteredStudies = useMemo(() => {
    return studies.filter((s) => {
      if (modalityFilter !== 'ALL' && s.modality !== modalityFilter) return false;
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (priorityFilter !== 'ALL' && s.priority !== priorityFilter) return false;
      if (roomFilter !== 'ALL') {
        if (roomFilter === 'UNASSIGNED') {
          if (s.assignedDevice) return false;
        } else if (s.assignedDevice !== roomFilter) {
          return false;
        }
      }
      return true;
    });
  }, [studies, modalityFilter, statusFilter, priorityFilter, roomFilter]);

  const hasActiveFilters =
    modalityFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    priorityFilter !== 'ALL' ||
    roomFilter !== 'ALL';

  function resetFilters() {
    setModalityFilter('ALL');
    setStatusFilter('ALL');
    setPriorityFilter('ALL');
    setRoomFilter('ALL');
  }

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
            {s.accessionNumber ? ` · ${s.accessionNumber}` : ''}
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
            <button
              type="button"
              className="ui-btn"
              data-size="sm"
              data-variant="ghost"
              onClick={() => onInspectStudy(s)}
            >
              Progress
            </button>
          )}
        </div>
      ),
    },
  ];

  const filterToolbar = showSearch ? (
    <div className="filter-bar" role="group" aria-label="Study table filters">
      <div className="filter-chip-group" role="group" aria-label="Filter by modality">
        {(['ALL', 'CT', 'MR', 'XR'] as const).map((mod) => (
          <button
            key={mod}
            type="button"
            className={modalityFilter === mod ? 'filter-chip active' : 'filter-chip'}
            onClick={() => setModalityFilter(mod)}
          >
            {mod === 'ALL' ? 'All Modalities' : mod}
            <span className="filter-chip-count">{modalityCounts[mod]}</span>
          </button>
        ))}
      </div>

      {distinctStatuses.length > 1 && (
        <label className="filter-inline-select">
          <span>Status</span>
          <select
            aria-label="Filter by study status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | Status)}
          >
            <option value="ALL">All Statuses</option>
            {distinctStatuses.map((st) => (
              <option key={st} value={st}>
                {st.replace('_', ' ')}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="filter-inline-select">
        <span>Priority</span>
        <select
          aria-label="Filter by clinical priority"
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as 'ALL' | 'ROUTINE' | 'URGENT')}
        >
          <option value="ALL">All Priorities</option>
          <option value="URGENT">URGENT only</option>
          <option value="ROUTINE">ROUTINE only</option>
        </select>
      </label>

      <label className="filter-inline-select">
        <span>Room</span>
        <select
          aria-label="Filter by assigned scanner room"
          value={roomFilter}
          onChange={(e) => setRoomFilter(e.target.value as typeof roomFilter)}
        >
          <option value="ALL">All Rooms</option>
          <option value="CT-01">CT-01</option>
          <option value="MR-01">MR-01</option>
          <option value="XR-01">XR-01</option>
          <option value="UNASSIGNED">Unassigned</option>
        </select>
      </label>

      {hasActiveFilters && (
        <Button size="sm" variant="ghost" onClick={resetFilters}>
          <RotateCcw size={12} /> Clear filters ({filteredStudies.length}/{studies.length})
        </Button>
      )}
    </div>
  ) : undefined;

  return (
    <DataTable
      rows={filteredStudies}
      columns={columns}
      rowKey={(s) => s.id}
      caption={caption}
      tools={filterToolbar}
      searchText={
        showSearch
          ? (s) =>
              `${patientName(patients, s.patientId)} ${s.patientId} ${s.id} ${s.accessionNumber ?? ''} ${s.placerOrderNumber ?? ''} ${s.fillerOrderNumber ?? ''} ${s.examType} ${s.indication} ${s.modality} ${s.status} ${s.priority} ${s.assignedDevice ?? 'unassigned'}`
          : undefined
      }
      searchLabel="Search patient, ID, study, accession, exam, indication..."
      empty={{
        title: hasActiveFilters ? 'No studies match your active filters' : 'No studies here yet',
        hint: hasActiveFilters
          ? 'Click "Clear filters" above or adjust the modality, status, priority, or room filter.'
          : 'Continue the workflow to populate this view.',
      }}
    />
  );
}
