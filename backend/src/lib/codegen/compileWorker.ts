import { parentPort } from 'worker_threads';
import { compileWorkspace } from './compileProject';

parentPort?.on('message', ({ files, only }: { files: Record<string, string>; only?: string[] }) => {
  try {
    parentPort!.postMessage({ report: compileWorkspace(files, only) });
  } catch (error) {
    parentPort!.postMessage({ error: String(error) });
  }
});
