import { loadState, seed, transition, type Action, type State } from '../../shared/domain';

/**
 * A workflow engine owns the State and applies actions. The simulator engine runs the pure domain
 * reducer in the browser; the server engine (see remoteEngine.ts) mirrors a backend instead.
 */
export interface Engine {
  readonly kind: 'simulator' | 'server';
  getState(): State;
  subscribe(listener: () => void): () => void;
  /** Resolves when applied. Rejects with a user-readable Error when the action is invalid. */
  dispatch(action: Action): Promise<void>;
  reset(): Promise<void>;
  /** True when the browser could not persist state (private mode, quota). */
  readonly storageWarning: boolean;
}

const KEY = 'radflow-v2';
const LEGACY_KEY = 'radflow-v1';

export class LocalEngine implements Engine {
  readonly kind = 'simulator' as const;
  storageWarning = false;
  private state: State;
  private listeners = new Set<() => void>();

  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage) {
    let raw: string | null = null;
    try {
      raw = storage?.getItem(KEY) ?? storage?.getItem(LEGACY_KEY) ?? null;
    } catch {
      raw = null;
    }
    this.state = loadState(raw, seed);
  }

  getState = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private commit(next: State) {
    this.state = next;
    try {
      this.storage?.setItem(KEY, JSON.stringify(next));
      this.storageWarning = false;
    } catch {
      this.storageWarning = true;
    }
    this.listeners.forEach((l) => l());
  }

  async dispatch(action: Action) {
    this.commit(transition(this.state, action));
  }

  async reset() {
    this.commit(seed());
  }
}
