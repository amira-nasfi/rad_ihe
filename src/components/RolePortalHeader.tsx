import { useState } from 'react';
import {
  ArrowRight,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Database,
  Info,
  ListOrdered,
  Radio,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import type { State } from '../../shared/domain';
import { Badge, Button, Panel } from '../ui';

export type PageId =
  | 'Overview'
  | 'Patients'
  | 'Orders'
  | 'Schedule'
  | 'Modality'
  | 'PACS'
  | 'IHE Monitor'
  | 'Network & IHE'
  | 'Security & ATNA'
  | 'Demo Guide';

export type ActorRole =
  | 'ALL'
  | 'ADT'
  | 'ORDER_PLACER'
  | 'DSS_OF'
  | 'MODALITY'
  | 'PACS_DISPLAY';

export type RoleMetadata = {
  id: ActorRole;
  stepNumber?: number;
  title: string;
  shortTitle: string;
  portalName: string;
  primaryPage: PageId;
  plainSummary: string;
  whatYouDoHere: string;
  nextStepLabel: string;
  iheActor: string;
  protocolSummary: string;
  transactions: string[];
  allowedPages: PageId[];
};

export const ROLE_DIRECTORY: Record<ActorRole, RoleMetadata> = {
  ALL: {
    id: 'ALL',
    title: 'All Hospital Views',
    shortTitle: 'All Views',
    portalName: 'Full Radiology Department',
    primaryPage: 'Overview',
    plainSummary: 'See the entire hospital journey from patient arrival to viewing the final scan.',
    whatYouDoHere: 'Switch between any hospital desk or follow an exam across all 5 portals.',
    nextStepLabel: 'Patients Desk',
    iheActor: 'All IHE Actors',
    protocolSummary: 'HL7 v2.5.1 & DICOM',
    transactions: ['RAD-1..16', 'RAD-107'],
    allowedPages: [
      'Overview',
      'Patients',
      'Orders',
      'Schedule',
      'Modality',
      'PACS',
      'IHE Monitor',
      'Network & IHE',
      'Security & ATNA',
      'Demo Guide',
    ],
  },
  ADT: {
    id: 'ADT',
    stepNumber: 1,
    title: 'Front Desk Reception',
    shortTitle: '1. Reception',
    portalName: 'Patient Registration Desk',
    primaryPage: 'Patients',
    plainSummary: 'Welcomes patients at the hospital entrance and creates their medical file.',
    whatYouDoHere: 'Register a new patient (or an emergency trauma arrival) so doctors can order exams for them.',
    nextStepLabel: 'Doctor requests a scan in Orders',
    iheActor: 'ADT Patient Registration',
    protocolSummary: 'HL7 ADT^A04 / A40',
    transactions: ['RAD-1', 'RAD-12'],
    allowedPages: ['Overview', 'Patients', 'IHE Monitor', 'Security & ATNA', 'Demo Guide'],
  },
  ORDER_PLACER: {
    id: 'ORDER_PLACER',
    stepNumber: 2,
    title: 'Ordering Doctor',
    shortTitle: '2. Doctor',
    portalName: 'Doctor’s Exam Request Portal',
    primaryPage: 'Orders',
    plainSummary: 'Prescribes a CT, MRI, or X-Ray scan for a registered patient.',
    whatYouDoHere: 'Choose a patient, pick the scan type (CT, MR, X-Ray) and urgency, and send the request to Radiology.',
    nextStepLabel: 'Scheduler assigns a room in Schedule',
    iheActor: 'Order Placer',
    protocolSummary: 'HL7 OMG^O19',
    transactions: ['RAD-2', 'RAD-3'],
    allowedPages: ['Overview', 'Patients', 'Orders', 'IHE Monitor', 'Security & ATNA', 'Demo Guide'],
  },
  DSS_OF: {
    id: 'DSS_OF',
    stepNumber: 3,
    title: 'Radiology Scheduler',
    shortTitle: '3. Scheduler',
    portalName: 'Radiology Scheduling Desk',
    primaryPage: 'Schedule',
    plainSummary: 'Books an appointment time and assigns the right scanner room (CT-01, MR-01, or XR-01).',
    whatYouDoHere: 'Click "Schedule" on pending doctor requests to send them to the scanner room worklist.',
    nextStepLabel: 'Technologist performs the scan in Modality',
    iheActor: 'DSS / Order Filler (RIS)',
    protocolSummary: 'HL7 OMI^O23 & DICOM Worklist',
    transactions: ['RAD-4', 'RAD-5', 'RAD-13'],
    allowedPages: ['Overview', 'Orders', 'Schedule', 'IHE Monitor', 'Network & IHE', 'Security & ATNA', 'Demo Guide'],
  },
  MODALITY: {
    id: 'MODALITY',
    stepNumber: 4,
    title: 'Scanner Technologist',
    shortTitle: '4. Technologist',
    portalName: 'Scanner Room Console',
    primaryPage: 'Modality',
    plainSummary: 'Operates the CT, MRI, or X-Ray machine in the examination room.',
    whatYouDoHere: 'Load today’s room list, start and finish the patient’s scan, and send the images to PACS.',
    nextStepLabel: 'Radiologist views the 3D images in PACS',
    iheActor: 'Acquisition Modality',
    protocolSummary: 'DICOM MWL, MPPS, C-STORE & StgCmt',
    transactions: ['RAD-5', 'RAD-6', 'RAD-7', 'RAD-8', 'RAD-10'],
    allowedPages: ['Overview', 'Modality', 'IHE Monitor', 'Network & IHE', 'Security & ATNA', 'Demo Guide'],
  },
  PACS_DISPLAY: {
    id: 'PACS_DISPLAY',
    stepNumber: 5,
    title: 'Radiologist',
    shortTitle: '5. Radiologist',
    portalName: 'PACS Image Viewer Workstation',
    primaryPage: 'PACS',
    plainSummary: 'Reviews the completed 3D scan slices in the medical image viewer.',
    whatYouDoHere: 'Click "Open viewer" on any archived exam to scroll through the slices, adjust contrast, and measure.',
    nextStepLabel: 'Examination complete',
    iheActor: 'Image Display & PACS Archive',
    protocolSummary: 'DICOMweb WADO-RS & QIDO-RS',
    transactions: ['RAD-14', 'RAD-16', 'RAD-107'],
    allowedPages: ['Overview', 'PACS', 'IHE Monitor', 'Network & IHE', 'Security & ATNA', 'Demo Guide'],
  },
};

export const PORTAL_ROLE_MAP: Partial<Record<PageId, ActorRole>> = {
  Patients: 'ADT',
  Orders: 'ORDER_PLACER',
  Schedule: 'DSS_OF',
  Modality: 'MODALITY',
  PACS: 'PACS_DISPLAY',
};

const ROLE_ICON: Record<ActorRole, typeof Users> = {
  ALL: ShieldCheck,
  ADT: Users,
  ORDER_PLACER: ListOrdered,
  DSS_OF: CalendarDays,
  MODALITY: Radio,
  PACS_DISPLAY: Database,
};

export function getRoleQueueCount(role: ActorRole, state: State): { count: number; label: string } {
  switch (role) {
    case 'ADT': {
      const activeCount = state.patients.filter((p) => !p.mergedInto).length;
      return { count: activeCount, label: `${activeCount} patients` };
    }
    case 'ORDER_PLACER': {
      const requested = state.studies.filter((s) => s.status === 'REQUESTED').length;
      return { count: requested, label: `${requested} requested` };
    }
    case 'DSS_OF': {
      const toSchedule = state.studies.filter((s) => s.status === 'REQUESTED').length;
      return { count: toSchedule, label: `${toSchedule} to schedule` };
    }
    case 'MODALITY': {
      const inRoom = state.studies.filter((s) =>
        ['SCHEDULED', 'IN_PROGRESS', 'ACQUIRED', 'STORED'].includes(s.status),
      ).length;
      return { count: inRoom, label: `${inRoom} in scanner room` };
    }
    case 'PACS_DISPLAY': {
      const archived = state.studies.filter((s) => s.status === 'ARCHIVED').length;
      return { count: archived, label: `${archived} ready to view` };
    }
    case 'ALL':
    default:
      return { count: state.studies.length, label: `${state.studies.length} exams` };
  }
}

export function RoleSwitcherBar({
  activeRole,
  state,
  onSelectRole,
}: {
  activeRole: ActorRole;
  state: State;
  onSelectRole: (role: ActorRole, jumpToPortal?: boolean) => void;
}) {
  const roles: ActorRole[] = ['ALL', 'ADT', 'ORDER_PLACER', 'DSS_OF', 'MODALITY', 'PACS_DISPLAY'];
  return (
    <div className="role-pill-bar" role="region" aria-label="Hospital Role Switcher">
      <span className="role-pill-label">
        <UserCheck size={14} /> View as:
      </span>
      <div className="role-pill-list">
        {roles.map((r) => {
          const meta = ROLE_DIRECTORY[r];
          const Icon = ROLE_ICON[r];
          const queue = getRoleQueueCount(r, state);
          const isActive = activeRole === r;
          return (
            <button
              key={r}
              type="button"
              className={isActive ? 'role-pill active' : 'role-pill'}
              onClick={() => onSelectRole(r, r !== 'ALL')}
              title={`${meta.title} — ${meta.plainSummary}`}
            >
              <Icon size={14} />
              <span>{meta.shortTitle}</span>
              {r !== 'ALL' && (
                <span className="role-pill-badge" data-highlight={queue.count > 0 || undefined}>
                  {queue.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function RoleRepartitionMatrix({
  activeRole,
  state,
  showTechnical,
  onSelectRole,
}: {
  activeRole: ActorRole;
  state: State;
  showTechnical?: boolean;
  onSelectRole: (role: ActorRole, jumpToPortal?: boolean) => void;
}) {
  const clinicalRoles: ActorRole[] = ['ADT', 'ORDER_PLACER', 'DSS_OF', 'MODALITY', 'PACS_DISPLAY'];

  return (
    <Panel
      title="Who Does What in the Radiology Department (5 Roles · 5 Portals)"
      description="Follow an examination step by step across the 5 hospital desks. Click any role below to open its portal."
      actions={
        activeRole !== 'ALL' ? (
          <Button size="sm" onClick={() => onSelectRole('ALL', false)}>
            Show All Views
          </Button>
        ) : undefined
      }
    >
      <div className="role-matrix-grid">
        {clinicalRoles.map((r) => {
          const meta = ROLE_DIRECTORY[r];
          const Icon = ROLE_ICON[r];
          const queue = getRoleQueueCount(r, state);
          const isSelected = activeRole === r;
          return (
            <div key={r} className={isSelected ? 'role-card active' : 'role-card'}>
              <div className="role-card-head">
                <span className="role-step-badge">Step {meta.stepNumber}</span>
                <Badge tone={queue.count > 0 ? 'info' : 'neutral'}>{queue.label}</Badge>
              </div>

              <div className="role-card-title">
                <span className="role-card-icon">
                  <Icon size={18} />
                </span>
                <div>
                  <strong>{meta.title}</strong>
                  <small>{meta.portalName}</small>
                </div>
              </div>

              <p style={{ fontSize: 13, lineHeight: 1.45, flex: 1 }}>{meta.plainSummary}</p>

              {showTechnical && (
                <div className="role-card-actor">
                  <div>
                    <span className="role-meta-key">IHE Actor:</span> <strong>{meta.iheActor}</strong>
                  </div>
                  <div>
                    <span className="role-meta-key">Protocol:</span> <span>{meta.protocolSummary}</span>
                  </div>
                </div>
              )}

              <div className="role-card-actions">
                <Button
                  size="sm"
                  variant={isSelected ? 'primary' : 'default'}
                  onClick={() => onSelectRole(r, true)}
                >
                  Open {meta.primaryPage} <ArrowRight size={13} />
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

export function PortalIdentityBanner({
  page,
  activeRole,
  state,
  showTechnical,
  onSelectRole,
  onNavigate,
}: {
  page: PageId;
  activeRole: ActorRole;
  state: State;
  showTechnical?: boolean;
  onSelectRole: (role: ActorRole, jumpToPortal?: boolean) => void;
  onNavigate: (page: PageId) => void;
}) {
  const [showTechDetails, setShowTechDetails] = useState(false);
  const ownerRole = PORTAL_ROLE_MAP[page];
  if (!ownerRole) return null;

  const meta = ROLE_DIRECTORY[ownerRole];
  const Icon = ROLE_ICON[ownerRole];
  const queue = getRoleQueueCount(ownerRole, state);

  const nextPortalMap: Partial<Record<PageId, { page: PageId; label: string }>> = {
    Patients: { page: 'Orders', label: 'Step 2: Orders' },
    Orders: { page: 'Schedule', label: 'Step 3: Schedule' },
    Schedule: { page: 'Modality', label: 'Step 4: Modality' },
    Modality: { page: 'PACS', label: 'Step 5: PACS Viewer' },
  };
  const nextPortal = nextPortalMap[page];
  const displayTech = showTechnical || showTechDetails;

  return (
    <section className="portal-identity-card" aria-label={`${meta.portalName} Overview`}>
      <div className="portal-identity-main">
        <div className="portal-identity-icon">
          <Icon size={20} />
        </div>
        <div className="portal-identity-copy">
          <div className="portal-identity-topline">
            <span className="portal-stage-pill">STEP {meta.stepNumber} OF 5</span>
            <strong>{meta.portalName}</strong>
            <span className="muted" style={{ fontSize: 13 }}>· Operated by: <strong>{meta.title}</strong></span>
            <Badge tone={queue.count > 0 ? 'info' : 'neutral'}>{queue.label}</Badge>
          </div>
          <p className="portal-identity-desc">{meta.whatYouDoHere}</p>
          {displayTech && (
            <div className="portal-handoff-row">
              <Badge tone="brand">IHE Actor: {meta.iheActor}</Badge>
              <span>{meta.protocolSummary}</span>
              {meta.transactions.map((tx) => (
                <Badge key={tx} tone="info">
                  {tx}
                </Badge>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="row" style={{ gap: 8 }}>
        {!showTechnical && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShowTechDetails((v) => !v)}
            title="Show or hide the underlying IHE / HL7 / DICOM details for this portal"
          >
            <Info size={13} />
            {showTechDetails ? 'Hide IHE details' : 'IHE details'}
            {showTechDetails ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </Button>
        )}
        {activeRole !== ownerRole && activeRole !== 'ALL' && (
          <Button size="sm" onClick={() => onSelectRole(ownerRole, false)}>
            Switch to {meta.title}
          </Button>
        )}
        {nextPortal && (
          <Button size="sm" variant="primary" onClick={() => onNavigate(nextPortal.page)}>
            Next: {nextPortal.label} <ArrowRight size={13} />
          </Button>
        )}
      </div>
    </section>
  );
}
