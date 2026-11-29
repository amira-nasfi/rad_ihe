// Node 24 fallback runner for dependency-free checks when npm is unavailable.
import { registerHooks } from 'node:module';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL) {
      const url = new URL(specifier, context.parentURL);
      for (const candidate of [new URL(`${url.href}.ts`), new URL(`${url.href}/index.ts`)]) {
        if (existsSync(fileURLToPath(candidate)) && statSync(fileURLToPath(candidate)).isFile()) {
          return nextResolve(candidate.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
