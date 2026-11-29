import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

/** Synchronous atomic replacement: a successful action is durable before its HTTP response. */
export function writeJsonAtomic(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
  for (let attempt = 0; ; attempt++) {
    try { renameSync(temporary, path); return; }
    catch (error) {
      // Windows scanners can briefly lock a newly replaced file. Keep the previous
      // snapshot intact and retry the atomic rename, never truncate the destination.
      if (process.platform !== 'win32' || attempt >= 9 || !['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code || '')) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

export function readJson<T>(path: string, fallback: () => T): T {
  if (!existsSync(path)) return fallback();
  // Corrupt state must be reported; silently reseeding loses the identity/UID chain.
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}
