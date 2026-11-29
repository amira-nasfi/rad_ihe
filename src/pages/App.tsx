import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  CalendarDays,
  Check,
  ChevronRight,
  Database,
  LayoutDashboard,
  ListOrdered,
  Monitor,
  Moon,
  Network,
  Pause,
  Play,
  Radio,
  RotateCcw,
  ShieldCheck,
  Sun,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  deviceFor,
  patientName,
  type InteropEvent,
  type Modality,
  type Study,
} from '../../shared/domain';
import { LocalEngine, type Engine } from '../app/engine';
import { RemoteEngine } from '../app/remoteEngine';
import { WorkflowProvider, useWorkflow } from '../app/WorkflowContext';
import {
  Badge,
  Banner,
  Button,
  DefinitionList,
  EmptyState,
  Overlay,
  OverlayHeader,
  Panel,
  SelectField,
  Stat,
  Tabs,
  TextField,
  ToastProvider,
  useToast,
} from '../ui';
import { StudyTable } from '../components/StudyTable';
import { StudyStatusBadge, StudyTimeline } from '../components/StudyTimeline';
import { DicomViewerModal } from '../components/DicomViewerModal';
import { ArchiveViewerModal } from '../components/ArchiveViewerModal';
import { RealDataPanel } from '../components/RealDataPanel';
import { RealScenarioGuide } from '../components/RealScenarioGuide';
import { EventInspectorDrawer, TRANSACTION_EXPLANATIONS } from '../components/EventInspectorDrawer';
import { SequenceDiagram } from '../components/SequenceDiagram';
import { NetworkSettingsPanel } from '../components/NetworkSettingsPanel';
import { RadFlowLogo } from '../components/RadFlowLogo';
import { SecurityAuditPanel } from '../components/SecurityAuditPanel';
import {
  PortalIdentityBanner,
  ROLE_DIRECTORY,
  RoleRepartitionMatrix,
  RoleSwitcherBar,
  type ActorRole,
  type PageId,
} from '../components/RolePortalHeader';

const CLINICAL_NAV_ITEMS: Array<[PageId, string, typeof LayoutDashboard]> = [
  ['Patients', '1. Patients', Users],
  ['Orders', '2. Orders', ListOrdered],
  ['Schedule', '3. Schedule', CalendarDays],
  ['Modality', '4. Modality', Radio],
  ['PACS', '5. PACS Viewer', Database],
];

const TECHNICAL_NAV_ITEMS: Array<[PageId, string, typeof LayoutDashboard]> = [
  ['IHE Monitor', 'Message Log (HL7/DICOM)', Activity],
  ['Network & IHE', 'Server & DICOM Data', Network],
  ['Security & ATNA', 'Security & Audit', ShieldCheck],
];

const NAV_ITEMS: Array<[PageId, typeof LayoutDashboard]> = [
  ['Overview', LayoutDashboard],
  ['Patients', Users],
  ['Orders', ListOrdered],
  ['Schedule', CalendarDays],
  ['Modality', Radio],
  ['PACS', Database],
  ['IHE Monitor', Activity],
  ['Network & IHE', Network],
  ['Security & ATNA', ShieldCheck],
  ['Demo Guide', BookOpen],
];

const OVERVIEW_STAGES = [
  'Registration',
  'Order entry',
  'Scheduling',
  'Worklist',
  'Acquisition',
  'Completion',
  'Archive',
  'Review',
];

const DEMO_TECHNICAL_STAGES = [
  'Registration [RAD-1]',
  'Order entry [RAD-2]',
  'Scheduling [RAD-4]',
  'Worklist [RAD-5]',
  'Acquisition [RAD-6]',
  'Completion [RAD-7]',
  'Store & Commit [RAD-8/10]',
  'Review [RAD-16]',
];

const LESSONS = [
  'ADT Patient Registration confirms the fictional identity of Alex Morgan (RAD-1001) [RAD-1].',
  'The Order Placer requests a CT Head examination [RAD-2] with Placer/Filler order numbers and Accession Number.',
  'The DSS/Order Filler assigns CT-01 and notifies the Image Manager [RAD-4] (OMI^O23).',
  'The Acquisition Modality queries the Order Filler via DICOM Modality Worklist C-FIND [RAD-5].',
  'The modality verifies identity and sends DICOM MPPS N-CREATE (IN PROGRESS) [RAD-6] via the PPS Manager.',
  'The modality sends DICOM MPPS N-SET (COMPLETED) [RAD-7]. MPPS completion is separate from image storage.',
  'The modality transfers the synthetic DICOM dataset via C-STORE [RAD-8] and confirms Storage Commitment [RAD-10].',
  'Image Display opens the archived study in the viewer [RAD-16]. No clinical interpretation is provided.',
];

function parseHashRoute(): { page: PageId; studyId?: string; eventId?: string } {
  if (typeof window === 'undefined') return { page: 'Overview' };
  const raw = window.location.hash.replace(/^#\/?/, '');
  if (!raw) return { page: 'Overview' };
  const [segment, query] = raw.split('?');
  const decoded = decodeURIComponent(segment || 'Overview');
  const matched = NAV_ITEMS.find(([name]) => name.toLowerCase() === decoded.toLowerCase())?.[0] ?? 'Overview';
  const params = new URLSearchParams(query || '');
  return {
    page: matched,
    studyId: params.get('study') || undefined,
    eventId: params.get('event') || undefined,
  };
}

export default function App() {
  const localEngine = useMemo(() => new LocalEngine(), []);
  const remoteEngine = useMemo(() => new RemoteEngine('http://127.0.0.1:3001'), []);
  const [engine, setEngine] = useState<Engine>(localEngine);

  return (
    <ToastProvider>
      <WorkflowProvider engine={engine}>
        <RadFlowWorkspace
          engine={engine}
          localEngine={localEngine}
          remoteEngine={remoteEngine}
          onSelectEngine={setEngine}
        />
      </WorkflowProvider>
    </ToastProvider>
  );
}

function RadFlowWorkspace({
  engine,
  localEngine,
  remoteEngine,
  onSelectEngine,
}: {
  engine: Engine;
  localEngine: LocalEngine;
  remoteEngine: RemoteEngine;
  onSelectEngine: (e: Engine) => void;
}) {
  const { state, mode, storageWarning, act, reset, openFaults } = useWorkflow();
  const { notify } = useToast();

  const initialRoute = useMemo(() => parseHashRoute(), []);
  const [page, setPage] = useState<PageId>(initialRoute.page);
  const [role, setRole] = useState<ActorRole>('ALL');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return (localStorage.getItem('radflow-theme') as 'light' | 'dark') || 'light';
    } catch {
      return 'light';
    }
  });

  const [patientSearch, setPatientSearch] = useState('');
  const [patientCategoryFilter, setPatientCategoryFilter] = useState<'ALL' | 'STANDARD' | 'TRAUMA' | 'MERGED' | 'WITH_STUDIES'>('ALL');
  const [patientSexFilter, setPatientSexFilter] = useState<'ALL' | 'F' | 'M' | 'X'>('ALL');
  const [selectedPatient, setSelectedPatient] = useState('RAD-1001');
  const [device, setDevice] = useState('CT-01');
  const [mwlPatientFilter, setMwlPatientFilter] = useState('');
  const [queried, setQueried] = useState(false);

  const [detailEvent, setDetailEvent] = useState<InteropEvent | null>(null);
  const [timelineStudy, setTimelineStudy] = useState<Study | null>(null);
  const [viewerStudy, setViewerStudy] = useState<Study | null>(null);

  const [monitorSearch, setMonitorSearch] = useState('');
  const [protocolFilter, setProtocolFilter] = useState('All protocols');
  const [transactionFilter, setTransactionFilter] = useState('All transactions');
  const [statusFilter, setStatusFilter] = useState('All statuses');
  const [studyFilter, setStudyFilter] = useState('All studies');
  const [profileFilter, setProfileFilter] = useState('All profiles');
  const [monitorView, setMonitorView] = useState<'table' | 'sequence'>('table');
  const [streamPaused, setStreamPaused] = useState(false);

  const [review, setReview] = useState<number | null>(null);
  const [step, setStep] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [appointment, setAppointment] = useState(() => new Date(Date.now() + 3600000).toISOString().slice(0, 16));
  const [mergeSurviving, setMergeSurviving] = useState('RAD-1001');
  const [mergeSubsumed, setMergeSubsumed] = useState('RAD-1002');
  const [activeToken, setActiveToken] = useState<string | null>(null);
  const [showTechnicalTools, setShowTechnicalTools] = useState(false);

  const isTechnicalPage =
    page === 'IHE Monitor' || page === 'Network & IHE' || page === 'Security & ATNA' || page === 'Demo Guide';

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('radflow-theme', theme);
    } catch {
      // ignore storage quota errors
    }
  }, [theme]);

  useEffect(() => {
    const onHash = () => {
      const r = parseHashRoute();
      setPage(r.page);
      if (r.studyId) {
        const s = state.studies.find((x) => x.id === r.studyId);
        if (s) setTimelineStudy(s);
      }
      if (r.eventId) {
        const ev = state.events.find((x) => x.id === r.eventId);
        if (ev) setDetailEvent(ev);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [state.studies, state.events]);

  function navigate(nextPage: PageId) {
    setPage(nextPage);
    try {
      window.history.replaceState(null, '', `#/${encodeURIComponent(nextPage)}`);
    } catch {
      // ignore history errors
    }
  }

  async function handleToggleMode(target: 'simulator' | 'server') {
    if (target === 'simulator') {
      remoteEngine.disconnectSse();
      onSelectEngine(localEngine);
      notify('Switched to in-browser Simulator Mode.', 'info');
      return;
    }
    const ok = await remoteEngine.connect();
    if (!ok) {
      notify('Node protocol server (:3001) is not reachable. Start it with: npm run dev:server', 'error');
      return;
    }
    onSelectEngine(remoteEngine);
    notify('Connected to live server.', 'success');
  }

  async function handleReset() {
    setReview(null);
    setPlaying(false);
    setStep(-1);
    setQueried(false);
    setViewerStudy(null);
    setDetailEvent(null);
    setTimelineStudy(null);
    await reset();
  }

  const demoBusyRef = useRef(false);
  async function demoNext() {
    if (demoBusyRef.current) return;
    demoBusyRef.current = true;
    try {
      setReview(null);
      const n = step + 1;
      let ok = true;
      if (n === 0) {
        if (!state.patients.some((p) => p.id === 'RAD-1001')) {
          ok = await act({
            type: 'register',
            patient: { id: 'RAD-1001', name: 'Alex Morgan', dob: '1988-04-12', sex: 'X' },
          });
        } else {
          ok = await act({ type: 'verify', patientId: 'RAD-1001' });
        }
      }
      if (n === 1) {
        ok = await act({
          type: 'order',
          study: {
            id: 'ST-DEMO',
            patientId: 'RAD-1001',
            modality: 'CT',
            examType: 'CT Head',
            indication: 'Fictional teaching scenario: demonstration of an imaging request',
            priority: 'ROUTINE',
            status: 'REQUESTED',
          },
        });
      }
      if (n === 2) {
        ok = await act({
          type: 'schedule',
          id: 'ST-DEMO',
          device: 'CT-01',
          at: new Date().toISOString(),
        });
      }
      if (n === 3) {
        ok = await act({ type: 'query', device: 'CT-01' });
        setDevice('CT-01');
        setQueried(true);
      }
      if (n === 4) ok = await act({ type: 'start', id: 'ST-DEMO' });
      if (n === 5) ok = await act({ type: 'complete', id: 'ST-DEMO' });
      if (n === 6) ok = await act({ type: 'archive', id: 'ST-DEMO' });
      if (n === 7) {
        const latestDemo = engine.getState().studies.find((s) => s.id === 'ST-DEMO');
        if (latestDemo) {
          ok = await act({ type: 'view', id: latestDemo.id });
          if (ok) setViewerStudy(latestDemo);
          navigate('PACS');
        }
      }
      if (ok) setStep(n);
      else setPlaying(false);
      if (n >= 7) setPlaying(false);
    } finally {
      demoBusyRef.current = false;
    }
  }

  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => {
      void demoNext();
    }, 1600);
    return () => clearTimeout(t);
  }, [playing, step, state]);

  const activePatient = state.patients.find((p) => p.id === selectedPatient);
  const roleInfo = ROLE_DIRECTORY[role];
  const visibleClinicalNav = CLINICAL_NAV_ITEMS.filter(([name]) => roleInfo.allowedPages.includes(name));
  const visibleTechnicalNav = TECHNICAL_NAV_ITEMS.filter(([name]) => roleInfo.allowedPages.includes(name));

  function handleSelectRole(nextRole: ActorRole, jumpToPortal = false) {
    setRole(nextRole);
    const meta = ROLE_DIRECTORY[nextRole];
    if (jumpToPortal) {
      navigate(meta.primaryPage);
    } else if (!meta.allowedPages.includes(page)) {
      navigate(meta.primaryPage);
    }
  }

  function getNavBadgeCount(navPage: PageId): number | null {
    switch (navPage) {
      case 'Patients':
        return state.patients.filter((p) => !p.mergedInto).length;
      case 'Orders':
        return state.studies.length;
      case 'Schedule':
        return state.studies.filter((s) => s.status === 'REQUESTED').length;
      case 'Modality':
        return state.studies.filter((s) => ['SCHEDULED', 'IN_PROGRESS', 'ACQUIRED', 'STORED'].includes(s.status)).length;
      case 'PACS':
        return state.studies.filter((s) => s.status === 'ARCHIVED').length;
      case 'IHE Monitor':
        return state.events.length;
      case 'Security & ATNA':
        return state.audits?.length ?? 0;
      default:
        return null;
    }
  }

  const filteredEvents = useMemo(() => {
    const q = monitorSearch.trim().toLowerCase();
    return state.events.filter((e) => {
      if (protocolFilter !== 'All protocols' && e.protocol !== protocolFilter) return false;
      if (transactionFilter !== 'All transactions' && (e.transaction ?? 'INTERNAL') !== transactionFilter) return false;
      if (statusFilter !== 'All statuses' && e.status !== statusFilter) return false;
      if (studyFilter !== 'All studies' && e.studyId !== studyFilter) return false;
      if (profileFilter === 'WIA' && !['RAD-129', 'RAD-107'].includes(e.transaction || '')) return false;
      if (profileFilter === 'SWF.b' && !/^RAD-(1|2|3|4|5|6|7|8|10|12|13|14|16)(\b|$)/.test(e.transaction || '')) return false;
      if (q) {
        const hay = `${e.operation} ${e.transaction ?? ''} ${e.actorFrom} ${e.actorTo} ${e.protocol} ${e.studyId ?? ''} ${e.raw ?? ''} ${e.payload ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [state.events, protocolFilter, transactionFilter, statusFilter, studyFilter, profileFilter, monitorSearch]);

  function formData(e: React.FormEvent<HTMLFormElement>): Record<string, string> {
    e.preventDefault();
    return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
  }

  const scheduleAction = (s: Study) => (
    <Button
      size="sm"
      variant="primary"
      disabled={role !== 'ALL' && role !== 'DSS_OF'}
      title={role !== 'ALL' && role !== 'DSS_OF' ? 'Switch role to Radiology Scheduler to schedule' : 'Assign appointment'}
      onClick={() => void act({ type: 'schedule', id: s.id, device: deviceFor(s.modality), at: appointment })}
    >
      Schedule <ArrowRight size={13} />
    </Button>
  );

  const acquisitionAction = (s: Study) => {
    if (s.status === 'SCHEDULED') {
      return (
        <Button size="sm" variant="primary" onClick={() => void act({ type: 'start', id: s.id })}>
          Start Acquisition
        </Button>
      );
    }
    if (s.status === 'IN_PROGRESS') {
      return (
        <div className="row" style={{ gap: 6 }}>
          <Button size="sm" variant="primary" onClick={() => void act({ type: 'complete', id: s.id })}>
            Complete Acquisition
          </Button>
          <Button
            size="sm"
            variant="danger"
            onClick={() => void act({ type: 'discontinue', id: s.id, reason: 'Patient movement / discontinued on table' })}
          >
            Discontinue
          </Button>
        </div>
      );
    }
    if (s.status === 'STORED') {
      return (
        <Button size="sm" variant="primary" onClick={() => void act({ type: 'commit', id: s.id })}>
          Finalize Archive
        </Button>
      );
    }
    return (
      <Button size="sm" variant="primary" onClick={() => void act({ type: 'archive', id: s.id })}>
        Send to PACS
      </Button>
    );
  };

  return (
    <div className="shell">
      <aside aria-label="Primary Sidebar">
        <a
          className="brand"
          href="#/Overview"
          onClick={(e) => {
            e.preventDefault();
            navigate('Overview');
          }}
        >
          <RadFlowLogo />
        </a>

        <div className="sidebar-label">HOSPITAL WORKSPACE</div>
        <nav aria-label="Overview navigation">
          <button
            type="button"
            className={page === 'Overview' ? 'active' : ''}
            onClick={() => navigate('Overview')}
          >
            <LayoutDashboard size={18} />
            <span>Overview</span>
          </button>
          <button
            type="button"
            className={page === 'Demo Guide' ? 'active' : ''}
            onClick={() => navigate('Demo Guide')}
          >
            <BookOpen size={18} />
            <span>Guided Demo</span>
          </button>
        </nav>

        {visibleClinicalNav.length > 0 && (
          <>
            <div className="sidebar-label">5 CLINICAL PORTALS</div>
            <nav aria-label="Clinical workflow portals">
              {visibleClinicalNav.map(([name, label, Icon]) => {
                const count = getNavBadgeCount(name);
                return (
                  <button
                    key={name}
                    type="button"
                    className={page === name ? 'active' : ''}
                    onClick={() => navigate(name)}
                  >
                    <Icon size={18} />
                    <span>{label}</span>
                    {count !== null && <span className="count">{count}</span>}
                  </button>
                );
              })}
            </nav>
          </>
        )}

        {visibleTechnicalNav.length > 0 && (
          <>
            <button
              type="button"
              className="sidebar-toggle-label"
              onClick={() => setShowTechnicalTools((v) => !v)}
              title="Show or hide technical HL7, DICOM, and Security pages"
            >
              <span>TECHNICAL LABS</span>
              <span>{showTechnicalTools || isTechnicalPage ? '▾' : '▸'}</span>
            </button>
            {(showTechnicalTools || isTechnicalPage) && (
              <nav aria-label="Technical interoperability navigation">
                {visibleTechnicalNav.map(([name, label, Icon]) => {
                  const count = getNavBadgeCount(name);
                  return (
                    <button
                      key={name}
                      type="button"
                      className={page === name ? 'active' : ''}
                      onClick={() => navigate(name)}
                    >
                      <Icon size={18} />
                      <span>{label}</span>
                      {count !== null && <span className="count">{count}</span>}
                    </button>
                  );
                })}
              </nav>
            )}
          </>
        )}
      </aside>

      <div className="workspace">
        <header className="workspace-header">
          <div className="breadcrumb">
            Workspace <ChevronRight size={14} /> <strong>{page}</strong>
            {role !== 'ALL' && (
              <>
                <ChevronRight size={14} />
                <Badge tone="brand">{roleInfo.title}</Badge>
              </>
            )}
          </div>

          <div className="header-actions">
            <Button
              size="sm"
              variant={showTechnicalTools ? 'primary' : 'ghost'}
              onClick={() => setShowTechnicalTools((v) => !v)}
              title="Toggle technical IHE / HL7 / DICOM details across the app"
            >
              <Activity size={14} />
              {showTechnicalTools ? 'Technical Details: ON' : 'Technical Details: OFF'}
            </Button>

            <Button
              size="sm"
              variant={mode === 'server' ? 'primary' : 'default'}
              onClick={() => void handleToggleMode(mode === 'server' ? 'simulator' : 'server')}
              title="Toggle between local browser state and server connection"
            >
              <span className="local-dot" data-network={mode === 'server' || undefined}>
                {mode === 'server' ? 'Server connected' : 'Local simulation'}
              </span>
            </Button>

            <Button
              size="icon"
              variant="ghost"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </Button>

            <Button size="sm" onClick={() => void handleReset()}>
              <RotateCcw size={14} /> Reset Demo
            </Button>
          </div>
        </header>

        <RoleSwitcherBar activeRole={role} state={state} onSelectRole={handleSelectRole} />

        <main>
          <div className="page-title">
            <div>
              <span className="eyebrow">
                {isTechnicalPage
                  ? 'TECHNICAL INTEROPERABILITY & MESSAGE INSPECTOR'
                  : 'RADIOLOGY HOSPITAL WORKFLOW'}
              </span>
              <h1>{page === 'Overview' ? 'Radiology, in flow.' : page}</h1>
              <p>
                {role !== 'ALL'
                  ? `${roleInfo.title} — ${roleInfo.plainSummary}`
                  : page === 'Overview'
                    ? 'Follow every patient examination from reception desk to 3D image review.'
                    : isTechnicalPage
                      ? 'Inspect the HL7 and DICOM messages exchanged behind the scenes.'
                      : 'Manage patients, exam requests, room schedules, scanning, and 3D image viewing.'}
              </p>
            </div>
            <Badge tone={mode === 'server' ? 'ok' : 'brand'}>
              {mode === 'server' ? 'LIVE SERVER & ORTHANC PACS' : 'BROWSER SIMULATOR'}
            </Badge>
          </div>

          {storageWarning && (
            <Banner role="alert">
              Browser storage unavailable. Changes persist only for this session.
            </Banner>
          )}

          <PortalIdentityBanner
            page={page}
            activeRole={role}
            state={state}
            showTechnical={showTechnicalTools}
            onSelectRole={handleSelectRole}
            onNavigate={navigate}
          />

          {page === 'Overview' && (
            <div className="stack">
              <div className="kpis">
                <Stat label="Patients" value={state.patients.length} hint="Fictional identities" />
                <Stat
                  label="Pending orders"
                  value={state.studies.filter((s) => s.status === 'REQUESTED').length}
                  hint="Awaiting scheduling"
                />
                <Stat
                  label="Scheduled"
                  value={state.studies.filter((s) => s.status === 'SCHEDULED').length}
                  hint="Ready for worklist"
                />
                <Stat
                  label="Completed"
                  value={state.studies.filter((s) => ['ACQUIRED', 'STORED', 'ARCHIVED'].includes(s.status)).length}
                  hint="Acquisition complete"
                />
                <Stat label="Open errors" value={openFaults} hint="Active workflow faults" />
              </div>

              <section className="hero">
                <div>
                  <span className="eyebrow">FROM ORDER TO IMAGE</span>
                  <h2>
                    See the department
                    <br />
                    in motion.
                  </h2>
                  <p>
                    Walk through a CT Head examination with Alex Morgan.
                    <br />
                    Follow each clinical step from registration to the image archive.
                  </p>
                  <div className="row">
                    <Button
                      variant="primary"
                      onClick={() => {
                        navigate('Demo Guide');
                        setPlaying(step < 7);
                      }}
                    >
                      <Play size={16} /> Run Guided Demo <ArrowRight size={16} />
                    </Button>
                  </div>
                </div>
                <div className="hero-graphic">
                  <Monitor size={65} />
                  <div className="scan-lines" />
                  <span>
                    CT-01 <b>● READY</b>
                  </span>
                </div>
              </section>

              <RoleRepartitionMatrix
                activeRole={role}
                state={state}
                showTechnical={showTechnicalTools}
                onSelectRole={handleSelectRole}
              />

              <Panel
                title="The examination pathway"
                actions={<span className="muted">8 connected stages</span>}
              >
                <div className="workflow">
                  {OVERVIEW_STAGES.map((x, i) => (
                    <div className={i === step ? 'current' : i < step ? 'done' : ''} key={x}>
                      <span>{i < step ? <Check size={15} /> : String(i + 1).padStart(2, '0')}</span>
                      <strong>{x}</strong>
                    </div>
                  ))}
                </div>
              </Panel>

              <div className="overview-grid">
                <Panel
                  title="Recent activity"
                  actions={
                    <Button size="sm" onClick={() => navigate('IHE Monitor')}>
                      View monitor <ArrowRight size={14} />
                    </Button>
                  }
                >
                  {!state.events.length ? (
                    <EmptyState icon={<Activity size={26} />} title="Your workflow starts here.">
                      Run the demo or create an order to generate activity.
                    </EmptyState>
                  ) : (
                    <div className="stack" style={{ gap: 6 }}>
                      {state.events.slice(0, 5).map((e) => (
                        <button
                          type="button"
                          className="activity"
                          key={e.id}
                          onClick={() => setDetailEvent(e)}
                        >
                          <span className={e.status === 'FAILED' ? 'event-dot failed' : 'event-dot'} />
                          <div>
                            <strong>{e.operation}</strong>
                            <small>
                              {e.actorFrom} → {e.actorTo}
                            </small>
                          </div>
                          <time>{new Date(e.timestamp).toLocaleTimeString()}</time>
                        </button>
                      ))}
                    </div>
                  )}
                </Panel>

                <Panel
                  title="Ready for the next step"
                  description={`${state.studies.filter((s) => s.status === 'REQUESTED').length} orders await scheduling. Assign a room and appointment time to make them available on the scanner worklist.`}
                >
                  <div className="row" style={{ marginBottom: 14 }}>
                    <Button variant="primary" onClick={() => navigate('Schedule')}>
                      Open Schedule <ArrowRight size={14} />
                    </Button>
                    <Button onClick={() => navigate('Modality')}>Open Modality Console</Button>
                  </div>
                  <Banner tone="info">
                    All patients and examinations in this workspace are fictional and for educational use only.
                  </Banner>
                </Panel>
              </div>

              <Panel
                title="Examination queue"
                actions={
                  <Button size="sm" onClick={() => navigate('Orders')}>
                    All orders <ArrowRight size={14} />
                  </Button>
                }
              >
                <StudyTable
                  studies={state.studies}
                  patients={state.patients}
                  onInspectStudy={setTimelineStudy}
                />
              </Panel>
            </div>
          )}

          {page === 'Patients' && (
            <div className="stack">
              <Panel
                title="Register fictional patient"
                description="Add a new fictional patient record so imaging orders can be placed, or register an unidentified emergency arrival."
                actions={
                  <Button
                    size="sm"
                    onClick={() => void act({ type: 'registerTrauma' })}
                  >
                    + Quick Emergency Trauma Arrival
                  </Button>
                }
              >
                <form
                  className="ui-form"
                  onSubmit={(e) => {
                    const form = e.currentTarget;
                    const d = formData(e);
                    void act({
                      type: 'register',
                      patient: {
                        id: d.id.trim(),
                        name: d.name.trim(),
                        dob: d.dob,
                        sex: d.sex,
                      },
                    }).then((ok) => {
                      if (ok) form.reset();
                    });
                  }}
                >
                  <TextField label="Patient ID" name="id" required placeholder="RAD-1005" />
                  <TextField label="Full name" name="name" required placeholder="Fictional name" />
                  <TextField
                    label="Date of birth"
                    name="dob"
                    type="date"
                    required
                    max={new Date().toISOString().slice(0, 10)}
                  />
                  <SelectField label="Sex" name="sex">
                    <option value="X">X</option>
                    <option value="F">F</option>
                    <option value="M">M</option>
                    <option value="Unspecified">Unspecified</option>
                  </SelectField>
                  <Button type="submit" variant="primary">
                    Add patient
                  </Button>
                </form>
              </Panel>

              <details className="clean-details">
                <summary>
                  <strong>Merge Duplicate or Emergency Trauma Patient Records</strong>
                  <span className="muted"> — Click to expand when reconciling a temporary trauma arrival with a permanent patient record</span>
                </summary>
                <div style={{ marginTop: 14 }}>
                  <form
                    className="ui-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act({
                        type: 'mergePatients',
                        survivingId: mergeSurviving,
                        subsumedId: mergeSubsumed,
                      });
                    }}
                  >
                    <SelectField
                      label="Permanent Record (Keep)"
                      value={mergeSurviving}
                      onChange={(e) => setMergeSurviving(e.target.value)}
                    >
                      {state.patients
                        .filter((p) => !p.mergedInto)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} · {p.id}
                          </option>
                        ))}
                    </SelectField>
                    <SelectField
                      label="Temporary / Duplicate Record (Merge)"
                      value={mergeSubsumed}
                      onChange={(e) => setMergeSubsumed(e.target.value)}
                    >
                      {state.patients
                        .filter((p) => !p.mergedInto)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} · {p.id} {p.temporary ? '(Emergency Temp)' : ''}
                          </option>
                        ))}
                    </SelectField>
                    <Button type="submit">Merge Records</Button>
                  </form>
                </div>
              </details>

              <Panel
                title="Fictional patient directory"
                actions={
                  activePatient && (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => navigate('Orders')}
                    >
                      + Order Exam for {activePatient.name} <ArrowRight size={13} />
                    </Button>
                  )
                }
              >
                <div className="ui-table-tools">
                  <TextField
                    label="Search fictional patients"
                    value={patientSearch}
                    onChange={(e) => setPatientSearch(e.target.value)}
                    placeholder="Name, patient ID, DOB or issuer..."
                  />
                  <div className="filter-bar" role="group" aria-label="Patient directory filters">
                    <div className="filter-chip-group" role="group" aria-label="Filter by patient category">
                      {(
                        [
                          ['ALL', 'All Patients', state.patients.length],
                          ['STANDARD', 'Active Standard', state.patients.filter((p) => !p.temporary && !p.mergedInto).length],
                          ['TRAUMA', 'Emergency Trauma', state.patients.filter((p) => p.temporary).length],
                          ['MERGED', 'Merged Records', state.patients.filter((p) => Boolean(p.mergedInto)).length],
                          ['WITH_STUDIES', 'Has Studies', state.patients.filter((p) => state.studies.some((s) => s.patientId === p.id)).length],
                        ] as const
                      ).map(([cat, label, count]) => (
                        <button
                          key={cat}
                          type="button"
                          className={patientCategoryFilter === cat ? 'filter-chip active' : 'filter-chip'}
                          onClick={() => setPatientCategoryFilter(cat)}
                        >
                          {label}
                          <span className="filter-chip-count">{count}</span>
                        </button>
                      ))}
                    </div>

                    <label className="filter-inline-select">
                      <span>Sex</span>
                      <select
                        aria-label="Filter patients by sex"
                        value={patientSexFilter}
                        onChange={(e) => setPatientSexFilter(e.target.value as 'ALL' | 'F' | 'M' | 'X')}
                      >
                        <option value="ALL">All</option>
                        <option value="F">F</option>
                        <option value="M">M</option>
                        <option value="X">X / O</option>
                      </select>
                    </label>

                    {(patientSearch || patientCategoryFilter !== 'ALL' || patientSexFilter !== 'ALL') && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setPatientSearch('');
                          setPatientCategoryFilter('ALL');
                          setPatientSexFilter('ALL');
                        }}
                      >
                        <RotateCcw size={12} /> Clear filters
                      </Button>
                    )}
                  </div>
                </div>

                <div className="patient-grid">
                  {state.patients
                    .filter((p) => {
                      if (patientCategoryFilter === 'STANDARD' && (p.temporary || p.mergedInto)) return false;
                      if (patientCategoryFilter === 'TRAUMA' && !p.temporary) return false;
                      if (patientCategoryFilter === 'MERGED' && !p.mergedInto) return false;
                      if (patientCategoryFilter === 'WITH_STUDIES' && !state.studies.some((s) => s.patientId === p.id)) return false;
                      if (patientSexFilter !== 'ALL') {
                        if (patientSexFilter === 'X' && !['X', 'O', 'Unspecified'].includes(p.sex)) return false;
                        if (patientSexFilter !== 'X' && p.sex !== patientSexFilter) return false;
                      }
                      return `${p.name} ${p.id} ${p.dob} ${p.issuer ?? ''}`
                        .toLowerCase()
                        .includes(patientSearch.toLowerCase());
                    })
                    .map((p) => {
                      const linkedCount = state.studies.filter((s) => s.patientId === p.id).length;
                      return (
                        <button
                          type="button"
                          className={selectedPatient === p.id ? 'patient selected' : 'patient'}
                          key={p.id}
                          onClick={() => setSelectedPatient(p.id)}
                        >
                          <span className="avatar">
                            {p.name
                              .split(' ')
                              .map((x) => x[0])
                              .join('')}
                          </span>
                          <strong>{p.name}</strong>
                          <small>
                            {p.id} · {p.dob} · Sex: {p.sex}
                          </small>
                          <div className="row" style={{ gap: 4, justifyContent: 'center' }}>
                            <Badge tone={linkedCount > 0 ? 'brand' : 'neutral'}>
                              {linkedCount} {linkedCount === 1 ? 'study' : 'studies'}
                            </Badge>
                            {p.temporary && <Badge tone="warn">Emergency Temp</Badge>}
                            {p.mergedInto && <Badge tone="info">Merged → {p.mergedInto}</Badge>}
                          </div>
                        </button>
                      );
                    })}
                </div>
                <h3 style={{ marginBottom: 12 }}>{activePatient?.name} · linked studies</h3>
                <StudyTable
                  patients={state.patients}
                  studies={state.studies.filter((s) => s.patientId === selectedPatient)}
                  onInspectStudy={setTimelineStudy}
                  showSearch={false}
                />
              </Panel>
            </div>
          )}

          {page === 'Orders' && (
            <div className="stack">
              <Panel
                title="Create imaging order"
                description="Request an imaging examination for a registered patient."
              >
                <form
                  className="ui-form"
                  onSubmit={(e) => {
                    const form = e.currentTarget;
                    const d = formData(e);
                    void act({
                      type: 'order',
                      study: {
                        id: `ST-${crypto.randomUUID().slice(0, 8)}`,
                        patientId: d.patientId,
                        modality: d.modality as Modality,
                        examType: d.examType,
                        indication: d.indication,
                        priority: d.priority as Study['priority'],
                        status: 'REQUESTED',
                      },
                    }).then((ok) => {
                      if (ok) form.reset();
                    });
                  }}
                >
                  <SelectField label="Patient" name="patientId">
                    {state.patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.id}
                      </option>
                    ))}
                  </SelectField>
                  <SelectField label="Modality" name="modality">
                    <option value="CT">CT</option>
                    <option value="MR">MR</option>
                    <option value="XR">X-ray</option>
                  </SelectField>
                  <TextField label="Exam type" name="examType" required placeholder="CT Head" />
                  <SelectField label="Priority" name="priority">
                    <option value="ROUTINE">ROUTINE</option>
                    <option value="URGENT">URGENT</option>
                  </SelectField>
                  <TextField
                    label="Fictional indication"
                    name="indication"
                    wide
                    required
                    placeholder="Teaching scenario only"
                  />
                  <Button type="submit" variant="primary">
                    Create order
                  </Button>
                </form>
              </Panel>

              <Panel title="All examinations">
                <StudyTable
                  patients={state.patients}
                  studies={state.studies}
                  onInspectStudy={setTimelineStudy}
                  actions={(s) =>
                    ['REQUESTED', 'SCHEDULED'].includes(s.status) ? (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => void act({ type: 'cancelOrder', id: s.id, reason: 'Cancelled by ordering clinician' })}
                      >
                        Cancel Order
                      </Button>
                    ) : null
                  }
                />
              </Panel>
            </div>
          )}

          {page === 'Schedule' && (
            <div className="stack">
              {mode === 'server' && <RealDataPanel baseUrl={remoteEngine.baseUrl} studies={state.studies} />}
              <Panel
                title="Schedule requested orders"
                description="The matching scanner room is assigned automatically: CT-01, MR-01 or XR-01."
                actions={
                  <TextField
                    label="Appointment (local time)"
                    type="datetime-local"
                    value={appointment}
                    onChange={(e) => setAppointment(e.target.value)}
                  />
                }
              >
                <StudyTable
                  patients={state.patients}
                  studies={state.studies.filter((s) => s.status === 'REQUESTED')}
                  actions={scheduleAction}
                  onInspectStudy={setTimelineStudy}
                />
              </Panel>

              <Panel title="Scheduled & discontinued examinations">
                <StudyTable
                  patients={state.patients}
                  studies={state.studies.filter((s) => s.status === 'SCHEDULED' || s.status === 'DISCONTINUED')}
                  onInspectStudy={setTimelineStudy}
                  actions={(s) => (
                    <div className="row" style={{ gap: 6 }}>
                      <Button
                        size="sm"
                        onClick={() =>
                          void act({
                            type: 'reschedule',
                            id: s.id,
                            device: deviceFor(s.modality),
                            at: appointment,
                          })
                        }
                      >
                        Reschedule
                      </Button>
                      {s.status === 'SCHEDULED' && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => void act({ type: 'cancelOrder', id: s.id, reason: 'Cancelled from schedule' })}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                  )}
                />
              </Panel>
            </div>
          )}

          {page === 'Modality' && (
            <div className="stack">
              <Panel
                title="Acquisition console"
                description={mode === 'server' ? 'Query the scanner worklist, report acquisition progress, then transfer the attached DICOM images to Orthanc.' : 'Query the scanner worklist, acquire a synthetic image, then send it to PACS.'}
                actions={
                  <div className="row">
                    <SelectField
                      label="Device"
                      value={device}
                      onChange={(e) => {
                        setDevice(e.target.value);
                        setQueried(false);
                      }}
                    >
                      <option value="CT-01">CT-01</option>
                      <option value="MR-01">MR-01</option>
                      <option value="XR-01">XR-01</option>
                    </SelectField>
                    <TextField
                      label="Filter by patient (optional)"
                      value={mwlPatientFilter}
                      onChange={(e) => setMwlPatientFilter(e.target.value)}
                      placeholder="Name or ID..."
                    />
                    <Button
                      variant="primary"
                      onClick={() => {
                        void act({ type: 'query', device });
                        setQueried(true);
                      }}
                    >
                      Query Worklist
                    </Button>
                  </div>
                }
              >
                {queried ? (
                  <StudyTable
                    patients={state.patients}
                    studies={state.studies.filter((s) => {
                      if (s.assignedDevice !== device) return false;
                      if (!['SCHEDULED', 'IN_PROGRESS', 'ACQUIRED', 'STORED'].includes(s.status)) return false;
                      if (mwlPatientFilter.trim()) {
                        const q = mwlPatientFilter.trim().toLowerCase();
                        const pName = patientName(state.patients, s.patientId).toLowerCase();
                        if (!s.patientId.toLowerCase().includes(q) && !pName.includes(q)) return false;
                      }
                      return true;
                    })}
                    actions={acquisitionAction}
                    onInspectStudy={setTimelineStudy}
                  />
                ) : (
                  <EmptyState title="Query this device’s worklist to begin.">
                    Click “Query Worklist” to load scheduled patients for {device}.
                  </EmptyState>
                )}
              </Panel>

              {(showTechnicalTools || state.mismatch || state.pacsFailure) && (
                <Panel
                  tone="warn"
                  title="Error Simulation (Testing Only)"
                  description="Simulate a patient-ID mismatch or PACS network failure to see how the hospital system blocks and recovers."
                >
                  <div className="row">
                    {(['mismatch', 'pacsFailure'] as const).map((kind) => (
                      <Button
                        variant={state[kind] ? 'danger' : 'default'}
                        key={kind}
                        onClick={() => void act({ type: 'inject', kind, value: !state[kind] })}
                      >
                        {state[kind] ? 'Fix' : 'Simulate'}{' '}
                        {kind === 'mismatch' ? 'Patient-ID Mismatch' : 'PACS Connection Error'}
                      </Button>
                    ))}
                  </div>
                </Panel>
              )}
            </div>
          )}

          {page === 'PACS' && (
            <div className="stack">
              <Panel
                title="Image archive"
                description={mode === 'server' ? 'Studies archived in Orthanc, available through real DICOMweb retrieval.' : 'Archived synthetic studies ready for review in the viewer.'}
              >
                <StudyTable
                  patients={state.patients}
                  studies={state.studies.filter((s) => ['ARCHIVED', 'STORED', 'REJECTED'].includes(s.status))}
                  onInspectStudy={setTimelineStudy}
                  actions={(s) =>
                    s.status === 'ARCHIVED' ? (
                      <div className="row" style={{ gap: 6 }}>
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => {
                            void act({ type: 'view', id: s.id }).then(ok => { if (ok) setViewerStudy(s); });
                          }}
                        >
                          Open viewer
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => void act({ type: 'availabilityQuery', id: s.id })}
                        >
                          Verify Online
                        </Button>
                      </div>
                    ) : s.status === 'STORED' ? (
                      <Button size="sm" onClick={() => void act({ type: 'commit', id: s.id })}>
                        Finalize archive
                      </Button>
                    ) : (
                      <Badge tone="danger">Rejected: {s.rejection?.reasonTitle ?? 'Quality'}</Badge>
                    )
                  }
                />
              </Panel>
            </div>
          )}

          {page === 'IHE Monitor' && (
            <div className="stack">
              <Panel
                title="IHE Transaction Monitor (Explained)"
                description="Every clinical action (registering a patient, ordering, scheduling, scanning, or archiving) generates a standard HL7 or DICOM message between two hospital actors. Click 'Inspect & Explain' on any row to see what it means and view the raw message."
                actions={
                  <div className="row">
                    <TextField
                      label="Search messages & payloads"
                      placeholder="Operation, actor, patient ID, raw HL7/DICOM..."
                      value={monitorSearch}
                      onChange={(e) => setMonitorSearch(e.target.value)}
                    />
                    <SelectField
                      label="Filter by IHE Step"
                      value={transactionFilter}
                      onChange={(e) => setTransactionFilter(e.target.value)}
                    >
                      {['All transactions', ...new Set(state.events.map(e => e.transaction || 'INTERNAL'))].map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </SelectField>
                    <SelectField
                      label="Filter by Standard"
                      value={protocolFilter}
                      onChange={(e) => setProtocolFilter(e.target.value)}
                    >
                      {[
                        'All protocols',
                        'HL7 v2.5.1',
                        'HL7 v2-style',
                        'DICOM MWL',
                        'DICOM MPPS',
                        'DICOM C-STORE',
                        'DICOM Storage Commitment',
                        'DICOMweb (WIA)',
                        'internal simulation',
                      ].map((p) => (
                        <option key={p}>{p}</option>
                      ))}
                    </SelectField>
                    <SelectField
                      label="Status"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                    >
                      <option>All statuses</option>
                      <option>SUCCESS</option>
                      <option>FAILED</option>
                    </SelectField>
                    <SelectField label="Study" value={studyFilter} onChange={e => setStudyFilter(e.target.value)}>
                      <option>All studies</option>{state.studies.map(s => <option key={s.id}>{s.id}</option>)}
                    </SelectField>
                    <SelectField label="Profile" value={profileFilter} onChange={e => setProfileFilter(e.target.value)}>
                      <option>All profiles</option><option>SWF.b</option><option>WIA</option>
                    </SelectField>
                    {(monitorSearch ||
                      transactionFilter !== 'All transactions' ||
                      protocolFilter !== 'All protocols' ||
                      statusFilter !== 'All statuses' ||
                      studyFilter !== 'All studies' ||
                      profileFilter !== 'All profiles') && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setMonitorSearch('');
                          setTransactionFilter('All transactions');
                          setProtocolFilter('All protocols');
                          setStatusFilter('All statuses');
                          setStudyFilter('All studies');
                          setProfileFilter('All profiles');
                        }}
                      >
                        <RotateCcw size={12} /> Clear filters
                      </Button>
                    )}
                    <Button size="sm" onClick={() => {
                      const blob = new Blob([JSON.stringify({at:new Date().toISOString(),mode,events:filteredEvents},null,2)],{type:'application/json'});
                      const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href=url;link.download='radflow-trace.json';link.click();URL.revokeObjectURL(url);
                    }}>Export trace</Button>
                    {mode === 'server' && (
                      <Button
                        size="sm"
                        onClick={() => {
                          const next = !streamPaused;
                          setStreamPaused(next);
                          remoteEngine.setPaused(next);
                        }}
                      >
                        {streamPaused ? 'Resume Live Updates' : 'Pause Live Updates'}
                      </Button>
                    )}
                  </div>
                }
              >
                <Tabs
                  label="Monitor visualization mode"
                  active={monitorView}
                  onChange={(id) => setMonitorView(id as 'table' | 'sequence')}
                  items={[
                    { id: 'table', label: `1. Explained Message Log (${filteredEvents.length})` },
                    { id: 'sequence', label: '2. Visual Actor Flow Diagram' },
                  ]}
                />

                {monitorView === 'sequence' ? (
                  <SequenceDiagram events={filteredEvents} onSelectEvent={setDetailEvent} />
                ) : (
                  <div className="ui-table-wrap">
                    <table className="ui-table">
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>IHE Code</th>
                          <th>What Happened</th>
                          <th>Who Talked to Whom (Actors)</th>
                          <th>Standard Used</th>
                          <th>Status</th>
                          <th>Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredEvents.map((e) => {
                          const exp = e.transaction ? TRANSACTION_EXPLANATIONS[e.transaction] : undefined;
                          return (
                            <tr key={e.id}>
                              <td className="mono">{new Date(e.timestamp).toLocaleTimeString()}</td>
                              <td>
                                <Badge tone="info">{e.transaction ?? 'INTERNAL'}</Badge>
                              </td>
                              <td style={{ maxWidth: 360 }}>
                                <strong>{e.operation}</strong>
                                <small>{exp?.summary ?? (e.studyId ? `Study ${e.studyId}` : 'Department exchange')}</small>
                              </td>
                              <td>
                                <strong>{e.actorFrom}</strong>
                                <small>→ {e.actorTo}</small>
                              </td>
                              <td>
                                <Badge tone="brand">{e.protocol}</Badge>
                                <small>{e.mode === 'network' ? 'Live TCP Server' : 'Browser Simulator'}</small>
                              </td>
                              <td>
                                <Badge tone={e.status === 'FAILED' ? 'danger' : 'ok'}>{e.status}</Badge>
                                {e.resolved && <small>Resolved</small>}
                              </td>
                              <td>
                                <Button size="sm" onClick={() => setDetailEvent(e)}>
                                  Inspect & Explain
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {!filteredEvents.length && (
                      <EmptyState title="No messages recorded yet.">
                        Run the guided demo or perform an action to see explained HL7 and DICOM messages here.
                      </EmptyState>
                    )}
                  </div>
                )}
              </Panel>
            </div>
          )}

          {page === 'Network & IHE' && (
            <div className="stack">
            {mode === 'server' && <RealDataPanel baseUrl={remoteEngine.baseUrl} studies={state.studies} />}
            <NetworkSettingsPanel
              serverBaseUrl={remoteEngine.baseUrl}
              mode={mode}
              onToggleMode={(next) => void handleToggleMode(next)}
            />
            </div>
          )}

          {page === 'Security & ATNA' && (
            <SecurityAuditPanel
              audits={state.audits ?? []}
              serverBaseUrl={remoteEngine.baseUrl}
              mode={mode}
              activeToken={activeToken}
              onTokenChange={(tok) => {
                setActiveToken(tok);
                remoteEngine.setAccessToken(tok);
              }}
            />
          )}

          {page === 'Demo Guide' && (
            <div className="stack">
              {mode === 'server' && <>
                <RealScenarioGuide modality="CT" baseUrl={remoteEngine.baseUrl} act={act} onView={setViewerStudy} />
                <RealScenarioGuide modality="MR" baseUrl={remoteEngine.baseUrl} act={act} onView={setViewerStudy} />
              </>}
              <Panel
                tone="info"
                title={
                  step < 0
                    ? 'One examination. Eight connected IHE stages.'
                    : `${(review ?? step) + 1} / 8 · ${DEMO_TECHNICAL_STAGES[review ?? step]}`
                }
                description={
                  step < 0
                    ? 'Follow Alex Morgan’s CT Head examination from patient identity to archived DICOM study.'
                    : LESSONS[review ?? step]
                }
              >
                <div className="row">
                  <Button
                    disabled={step < 0}
                    onClick={() => {
                      setPlaying(false);
                      setReview(Math.max(0, (review ?? step) - 1));
                    }}
                  >
                    Previous explanation
                  </Button>
                  <Button disabled={step >= 7} onClick={() => void demoNext()}>
                    Next step
                  </Button>
                  <Button variant="primary" disabled={step >= 7} onClick={() => setPlaying(!playing)}>
                    {playing ? <Pause size={15} /> : <Play size={15} />} {playing ? 'Pause' : 'Play demo'}
                  </Button>
                </div>
                <small style={{ display: 'block', marginTop: 12 }}>
                  Previous reviews the explanation; completed state is retained. Reset Demo restarts the workflow.
                </small>
              </Panel>

              <Panel title="A 3–5 minute teaching walkthrough (with IHE SWF.b mapping)">
                <ol className="guide">
                  {DEMO_TECHNICAL_STAGES.map((s, i) => (
                    <li key={s}>
                      <strong>{s}</strong>
                      <p>{LESSONS[i]}</p>
                    </li>
                  ))}
                </ol>
                <Banner tone="info">
                  Failure demonstration: pause before Acquisition, open Modality, inject patient-ID mismatch, and click Start Acquisition. Inspect the failed event in IHE Monitor, resolve the mismatch, and retry. For transfer recovery, inject PACS failure before Send to PACS.
                </Banner>
              </Panel>
            </div>
          )}

          <footer>
            Educational prototype · Radiology workflow simulator · No clinical use · No certified interoperability
          </footer>
        </main>
      </div>

      {detailEvent && (
        <EventInspectorDrawer
          event={detailEvent}
          study={state.studies.find((s) => s.id === detailEvent.studyId)}
          onClose={() => setDetailEvent(null)}
        />
      )}

      {timelineStudy && (
        <Overlay
          kind="drawer"
          label={`Study Progress ${timelineStudy.id}`}
          onClose={() => setTimelineStudy(null)}
        >
          <OverlayHeader
            eyebrow={<StudyStatusBadge status={timelineStudy.status} />}
            title={`${timelineStudy.examType} · ${timelineStudy.id}`}
            subtitle={`${patientName(state.patients, timelineStudy.patientId)} (${timelineStudy.patientId})`}
            onClose={() => setTimelineStudy(null)}
            closeLabel="Close study progress"
          />
          <div className="stack">
            <StudyTimeline study={timelineStudy} showTechnical={isTechnicalPage} />
            <div className="ui-panel" style={{ padding: 14 }}>
              <h3 style={{ marginBottom: 10 }}>Examination Summary</h3>
              <DefinitionList
                items={[
                  ['Patient', `${patientName(state.patients, timelineStudy.patientId)} (${timelineStudy.patientId})`],
                  ['Modality & Exam', `${timelineStudy.modality} · ${timelineStudy.examType}`],
                  ['Clinical Indication', timelineStudy.indication],
                  ['Priority', timelineStudy.priority],
                  ['Assigned Room', timelineStudy.assignedDevice || 'Unassigned'],
                  ['Scheduled Time', timelineStudy.scheduledAt ? new Date(timelineStudy.scheduledAt).toLocaleString() : 'Not scheduled yet'],
                ]}
              />
            </div>
          </div>
        </Overlay>
      )}

      {viewerStudy && mode === 'server' && (
        <ArchiveViewerModal study={viewerStudy} baseUrl={engine instanceof RemoteEngine ? engine.baseUrl : 'http://127.0.0.1:3001'} onClose={() => setViewerStudy(null)} />
      )}
      {viewerStudy && mode !== 'server' && (
        <DicomViewerModal
          study={viewerStudy}
          patient={state.patients.find((p) => p.id === viewerStudy.patientId)}
          onRejectStudy={(reasonCode, reasonTitle, comment) => {
            void act({
              type: 'rejectImage',
              id: viewerStudy.id,
              reasonCode,
              reasonTitle,
              comment,
            });
          }}
          onClose={() => setViewerStudy(null)}
        />
      )}
    </div>
  );
}
