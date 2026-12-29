import * as zod from 'zod';
import { nextModules } from './next';
import { randomUUID } from './people';
import { router } from './router';
import { signInModules } from './signIn';
import { start as startApp, type Start } from './start';

/**
 * What runs in the preview frame, as one script that the page finds as `BuildXFrame`: it compiles a
 * project, gives it real libraries, and stands in for what a page without an address, a server and
 * a database cannot have. `scripts/sync-preview-runtime.mjs` bundles it.
 */
export const modules: Record<string, unknown> = {
  zod: { __esModule: true, ...zod },
  'react-router-dom': router,
  'react-router': router,
  ...nextModules,
  ...signInModules,
  crypto: { randomUUID },
};

export const start = (project: Start) => startApp(project, modules);
