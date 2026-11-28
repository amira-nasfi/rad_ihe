import { seed, type Action, type State } from '../../shared/domain';
import type { Engine } from './engine';

/**
 * Network-mode Engine that dispatches workflow actions to the Node backend (`/api/actions`),
 * where real DICOM DIMSE and HL7 v2.5.1 MLLP messages are exchanged over TCP, and subscribes
 * to `/api/events/stream` (Server-Sent Events) for live updates.
 */
export class RemoteEngine implements Engine {
  readonly kind = 'server' as const;
  storageWarning = false;
  private state: State = seed();
  private listeners = new Set<() => void>();
  private eventSource: EventSource | null = null;
  public connected = false;
  public paused = false;
  public accessToken: string | null = null;

  constructor(public readonly baseUrl = 'http://127.0.0.1:3001') {}

  setAccessToken(token: string | null) {
    this.accessToken = token;
    this.notifyListeners();
  }

  async connect(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/state`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const initial = (await res.json()) as State;
      this.state = initial;
      this.connected = true;
      this.notifyListeners();
      this.startSse();
      return true;
    } catch {
      this.connected = false;
      this.notifyListeners();
      return false;
    }
  }

  private startSse() {
    this.disconnectSse();
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource(`${this.baseUrl}/api/events/stream`);
    es.onmessage = (ev) => {
      if (this.paused) return;
      try {
        const msg = JSON.parse(ev.data) as { type: string; state?: State };
        if (msg.type === 'state' && msg.state) {
          this.state = msg.state;
          this.connected = true;
          this.notifyListeners();
        }
      } catch {
        // ignore malformed keepalive
      }
    };
    es.onerror = () => {
      this.connected = false;
      this.notifyListeners();
    };
    this.eventSource = es;
  }

  disconnectSse() {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    this.notifyListeners();
  }

  getState = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private notifyListeners() {
    this.listeners.forEach((l) => l());
  }

  async dispatch(action: Action): Promise<void> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    const res = await fetch(`${this.baseUrl}/api/actions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(action),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `Server action failed (HTTP ${res.status})`);
    }
    this.state = data as State;
    this.connected = true;
    this.notifyListeners();
  }

  async reset(): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/reset`, { method: 'POST' });
    if (!res.ok) throw new Error(`Reset failed (HTTP ${res.status})`);
    this.state = (await res.json()) as State;
    this.notifyListeners();
  }
}
