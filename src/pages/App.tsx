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

type PageId =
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

type ActorRole =
  | 'ALL'
  | 'ADT'
  | 'ORDER_PLACER'
  | 'DSS_OF'
  | 'MODALITY'
  | 'PACS_DISPLAY';

const ROLE_LABELS: Record<ActorRole, { title: string; subtitle: string; allowedPages: PageId[] }> = {
  ALL: {
    title: 'All Views',
    subtitle: 'Full access across registration, ordering, scheduling, scanner room, archive and security audit',
    allowedPages: ['Overview', 'Patients', 'Orders', 'Schedule', 'Modality', 'PACS', 'IHE Monitor', 'Network & IHE', 'Security & ATNA', 'Demo Guide'],
  },
  ADT: {
    title: 'Front Desk Registration',
    subtitle: 'Registers patients, emergency trauma arrivals and merges duplicate records',
    allowedPages: ['Overview', 'Patients', 'IHE Monitor', 'Security & ATNA', 'Demo Guide'],
  },
  ORDER_PLACER: {
    title: 'Ordering Physician',
    subtitle: 'Requests or cancels imaging examinations for patients',
    allowedPages: ['Overview', 'Patients', 'Orders', 'IHE Monitor', 'Security & ATNA', 'Demo Guide'],
  },
  DSS_OF: {
    title: 'Radiology Scheduler',
    subtitle: 'Assigns imaging rooms and reschedules appointment times',
    allowedPages: ['Overview', 'Orders', 'Schedule', 'IHE Monitor', 'Network & IHE', 'Security & ATNA', 'Demo Guide'],
  },
  MODALITY: {
    title: 'Scanner Technologist',
    subtitle: 'Checks the room worklist, performs or discontinues the scan and sends images to the archive',
    allowedPages: ['Overview', 'Modality', 'IHE Monitor', 'Network & IHE', 'Security & ATNA', 'Demo Guide'],
  },
  PACS_DISPLAY: {
    title: 'Radiologist / Image Review',
    subtitle: 'Opens archived examinations in the image viewer and performs quality review',
    allowedPages: ['Overview', 'PACS', 'IHE Monitor', 'Network & IHE', 'Security & ATNA', 'Demo Guide'],
  },
};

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
  const [selectedPatient, setSelectedPatient] = useState('RAD-1001');
  const [device, setDevice] = useState('CT-01');
  const [mwlPatientFilter, setMwlPatientFilter] = useState('');
  const [queried, setQueried] = useState(false);

  const [detailEvent, setDetailEvent] = useState<InteropEvent | null>(null);
  const [timelineStudy, setTimelineStudy] = useState<Study | null>(null);
  const [viewerStudy, setViewerStudy] = useState<Study | null>(null);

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
  const roleInfo = ROLE_LABELS[role];
  const visibleNav = NAV_ITEMS.filter(([name]) => roleInfo.allowedPages.includes(name));

  const filteredEvents = useMemo(() => {
    return state.events.filter((e) => {
      if (protocolFilter !== 'All protocols' && e.protocol !== protocolFilter) return false;
      if (transactionFilter !== 'All transactions' && (e.transaction ?? 'INTERNAL') !== transactionFilter) return false;
      if (statusFilter !== 'All statuses' && e.status !== statusFilter) return false;
      if (studyFilter !== 'All studies' && e.studyId !== studyFilter) return false;
      if (profileFilter === 'WIA' && !['RAD-129', 'RAD-107'].includes(e.transaction || '')) return false;
      if (profileFilter === 'SWF.b' && !/^RAD-(1|2|3|4|5|6|7|8|10|12|13|14|16)(\b|$)/.test(e.transaction || '')) return false;
      return true;
    });
  }, [state.events, protocolFilter, transactionFilter, statusFilter, studyFilter, profileFilter]);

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

        <div className="sidebar-label">RADIOLOGY WORKSPACE</div>
        <nav aria-label="Main navigation">
          {visibleNav.map(([name, Icon]) => (
            <button
              key={name}
              type="button"
              className={page === name ? 'active' : ''}
              onClick={() => navigate(name)}
            >
              <Icon size={18} />
              <span>{name}</span>
              {name === 'IHE Monitor' && <span className="count">{state.events.length}</span>}
            </button>
          ))}
        </nav>
      </aside>

      <div className="workspace">
        <header className="workspace-header">
          <div className="breadcrumb">
            Workspace <ChevronRight size={14} /> <strong>{page}</strong>
          </div>

          <div className="header-actions">
            <label className="role-switcher" title={roleInfo.subtitle}>
              <UserCheck size={14} />
              <span className="sr-only">Active View Role</span>
              <select
                aria-label="Active View Role"
                value={role}
                onChange={(e) => {
                  const nextRole = e.target.value as ActorRole;
                  setRole(nextRole);
                  if (!ROLE_LABELS[nextRole].allowedPages.includes(page)) {
                    navigate('Overview');
                  }
                }}
              >
                <option value="ALL">Role: All Views</option>
                <option value="ADT">Role: Front Desk Registration</option>
                <option value="ORDER_PLACER">Role: Ordering Physician</option>
                <option value="DSS_OF">Role: Radiology Scheduler</option>
                <option value="MODALITY">Role: Scanner Technologist</option>
                <option value="PACS_DISPLAY">Role: Radiologist / Viewer</option>
              </select>
            </label>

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

        <main>
          <div className="page-title">
            <div>
              <span className="eyebrow">
                {isTechnicalPage
                  ? 'IHE SCHEDULED WORKFLOW.B · TECHNICAL INTEROPERABILITY LAB'
                  : 'RADIOLOGY DEPARTMENT WORKFLOW · EDUCATIONAL SIMULATOR'}
              </span>
              <h1>{page === 'Overview' ? 'Radiology, in flow.' : page}</h1>
              <p>
                {role !== 'ALL'
                  ? `${roleInfo.title} — ${roleInfo.subtitle}`
                  : page === 'Overview'
                    ? 'A connected view of every examination, from patient registration to archived study.'
                    : isTechnicalPage
                      ? 'Explore the IHE actors, HL7/DICOM transactions, and wire exchanges behind the workflow.'
                      : 'Manage patients, imaging orders, room schedules, acquisition and image review.'}
              </p>
            </div>
            <Badge tone={mode === 'server' ? 'ok' : 'brand'}>
              {isTechnicalPage
                ? mode === 'server'
                  ? 'LIVE DIMSE + HL7 v2.5.1'
                  : 'SIMULATION'
                : mode === 'server'
                  ? 'CONNECTED'
                  : 'SIMULATION'}
            </Badge>
          </div>

          {storageWarning && (
            <Banner role="alert">
              Browser storage unavailable. Changes persist only for this session.
            </Banner>
          )}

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

              <Panel
                title="Reconcile & Merge Duplicate or Temporary Patient Records"
                description="When an emergency trauma patient is later identified (or duplicate records are discovered), merge the temporary record into the permanent patient record to automatically reconcile all linked imaging studies."
              >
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
                    label="Permanent Record (Surviving Patient)"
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
                    label="Temporary / Duplicate Record (To Merge)"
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
                  <Button type="submit">Merge Records & Reconcile Studies</Button>
                </form>
              </Panel>

              <Panel title="Fictional patient directory">
                <TextField
                  label="Search fictional patients"
                  value={patientSearch}
                  onChange={(e) => setPatientSearch(e.target.value)}
                  placeholder="Name or patient ID"
                />
                <div className="patient-grid">
                  {state.patients
                    .filter((p) => `${p.name} ${p.id}`.toLowerCase().includes(patientSearch.toLowerCase()))
                    .map((p) => (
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
                          {p.id} · {p.dob}
                        </small>
                        {p.temporary && <Badge tone="warn">Emergency Temp</Badge>}
                        {p.mergedInto && <Badge tone="info">Merged → {p.mergedInto}</Badge>}
                      </button>
                    ))}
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

              <Panel
                tone="warn"
                title="Failure laboratory"
                description="Deterministic faults block the next relevant operation. Resolve the fault, then retry that action."
              >
                <div className="row">
                  {(['mismatch', 'pacsFailure'] as const).map((kind) => (
                    <Button
                      variant={state[kind] ? 'danger' : 'default'}
                      key={kind}
                      onClick={() => void act({ type: 'inject', kind, value: !state[kind] })}
                    >
                      {state[kind] ? 'Resolve' : 'Inject'}{' '}
                      {kind === 'mismatch' ? 'patient-ID mismatch' : 'PACS transfer failure'}
                    </Button>
                  ))}
                </div>
                <small style={{ display: 'block', marginTop: 12 }}>
                  Active:{' '}
                  {state.mismatch ? 'Identity mismatch. ' : ''}
                  {state.pacsFailure ? 'PACS transfer failure. ' : ''}
                  {!state.mismatch && !state.pacsFailure ? 'None' : ''}
                </small>
              </Panel>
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
