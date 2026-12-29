import path from 'path';
import { Worker } from 'worker_threads';
import type { CompileReport } from './compileProject';

export type { CompileProblem, CompileReport } from './compileProject';

/** A check takes about a second, and much longer on a small server that is busy. */
const CHECK_LIMIT_MS = 90_000;
/** The parsed library types are worth keeping between the files of one app, not longer. */
const IDLE_MS = 60_000;
/** Enough for a large app. A server with 512 MB still has room for its own work next to it. */
const MEMORY_LIMITS = { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 8 };

type Settle = (report: CompileReport | null, problem?: string) => void;

let worker: Worker | null = null;
let settle: Settle | null = null;
let idle: NodeJS.Timeout | undefined;
let last: Promise<unknown> = Promise.resolve();

function startWorker(): Worker {
  const extension = path.extname(__filename);
  const started = new Worker(path.join(__dirname, `compileWorker${extension}`), {
    // The development server runs the TypeScript sources.
    execArgv: extension === '.ts' ? ['-r', 'ts-node/register/transpile-only'] : [],
    resourceLimits: MEMORY_LIMITS,
  });
  // One that was given up on has nothing more to say.
  const answer: Settle = (report, problem) => {
    if (worker === started) settle?.(report, problem);
  };
  started.on('message', ({ report, error }: { report?: CompileReport; error?: string }) => answer(report ?? null, error));
  started.on('error', (error) => answer(null, error.message));
  started.on('exit', () => answer(null, 'The worker stopped'));
  return started;
}

function stopWorker(): void {
  const stopping = worker;
  worker = null;
  void stopping?.terminate();
}

function runCheck(files: Record<string, string>, only?: string[]): Promise<CompileReport | null> {
  clearTimeout(idle);
  const active = (worker ??= startWorker());
  active.ref();
  return new Promise((resolve) => {
    const limit = setTimeout(() => settle?.(null, 'It took too long'), CHECK_LIMIT_MS);
    settle = (report, problem) => {
      settle = null;
      clearTimeout(limit);
      if (problem) {
        console.warn(`[Compile check] ${problem}`);
        stopWorker();
      } else {
        active.unref();
        idle = setTimeout(stopWorker, IDLE_MS).unref();
      }
      resolve(report);
    };
    active.postMessage({ files, only });
  });
}

/**
 * Compiles a workspace in the background, one at a time, without running any of its code.
 * With `only`, just these files are checked. Resolves to null when it could not be done.
 */
export function compileCheck(files: Record<string, string>, only?: string[], signal?: AbortSignal): Promise<CompileReport | null> {
  const result = last.then(() => (signal?.aborted ? null : runCheck(files, only))).catch((error) => {
    console.warn(`[Compile check] ${(error as Error).message}`);
    return null;
  });
  last = result;
  return result;
}
