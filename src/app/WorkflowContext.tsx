import { createContext, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { Action, State } from '../../shared/domain';
import { useToast } from '../ui';
import type { Engine } from './engine';

type WorkflowApi = {
  state: State;
  mode: Engine['kind'];
  storageWarning: boolean;
  /** Apply an action. Returns true when the workflow advanced; false when blocked or invalid (a toast explains why). */
  act: (action: Action, opts?: { silent?: boolean }) => Promise<boolean>;
  reset: () => Promise<void>;
  openFaults: number;
};

const Ctx = createContext<WorkflowApi | null>(null);

export function WorkflowProvider({ engine, children }: { engine: Engine; children: ReactNode }) {
  const state = useSyncExternalStore(engine.subscribe, engine.getState);
  const { notify } = useToast();

  const act = useCallback(
    async (action: Action, opts?: { silent?: boolean }) => {
      const before = engine.getState().events[0]?.id;
      try {
        await engine.dispatch(action);
      } catch (e) {
        notify((e as Error).message, 'error');
        return false;
      }
      const top = engine.getState().events[0];
      const failed = top?.id !== before && top?.status === 'FAILED';
      if (failed) notify('Operation blocked. Resolve the fault, then retry.', 'error');
      else if (!opts?.silent) notify('Action completed', 'success');
      return !failed;
    },
    [engine, notify],
  );

  const reset = useCallback(async () => {
    await engine.reset();
    notify('Demo restored to original seed data.', 'info');
  }, [engine, notify]);

  const value = useMemo<WorkflowApi>(
    () => ({
      state,
      mode: engine.kind,
      storageWarning: engine.storageWarning,
      act,
      reset,
      openFaults: state.events.filter((e) => e.status === 'FAILED' && !e.resolved).length,
    }),
    [state, engine, act, reset],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkflow(): WorkflowApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useWorkflow must be used inside WorkflowProvider');
  return v;
}
