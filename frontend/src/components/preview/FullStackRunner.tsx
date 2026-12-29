import { useEffect, useState } from 'react';
import { getPreviewRuntimeStatus, startPreviewRuntime, stopPreviewRuntime, type PreviewRuntimeStatus } from '../../lib/api';
import { messageOf } from '../../lib/request';
import { Button } from '../ui/Button';
import { Play } from '../ui/icons';

const DOTS: Partial<Record<PreviewRuntimeStatus['status'], string>> = {
  running: 'bg-emerald-400',
  starting: 'bg-amber-400 animate-pulse',
  error: 'bg-red-400',
  unavailable: 'bg-red-400',
};

const TEXTS: Partial<Record<PreviewRuntimeStatus['status'], string>> = {
  running: 'Running on your own server',
  starting: 'Installing packages and starting the server…',
  error: 'The server stopped with an error.',
  unavailable: 'The server could not start.',
};

/** Runs the project with its real server and packages, where BuildX is set up for that. */
export function FullStackRunner({ blueprintId, appName, status: known }: { blueprintId: string; appName: string; status: PreviewRuntimeStatus }) {
  const [status, setStatus] = useState(known);
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let isOpen = true;
    const look = () => void getPreviewRuntimeStatus(blueprintId).then((next) => { if (isOpen) setStatus(next); }).catch(() => {});
    look();
    const timer = setInterval(look, 2500);
    return () => {
      isOpen = false;
      clearInterval(timer);
    };
  }, [blueprintId]);

  const change = async (action: (id: string) => Promise<PreviewRuntimeStatus>) => {
    setIsBusy(true);
    setProblem('');
    try {
      setStatus(await action(blueprintId));
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="w-full h-full flex flex-col bg-zinc-950 text-zinc-200">
      <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-default bg-surface-1 text-ui">
        <span className="flex items-center gap-2" role="status">
          <span className={`w-2 h-2 rounded-full ${DOTS[status.status] ?? 'bg-zinc-500'}`} aria-hidden />
          {TEXTS[status.status] ?? 'Ready to start'}
        </span>
        {status.running
          ? <Button size="sm" variant="danger" disabled={isBusy} onClick={() => void change(stopPreviewRuntime)}>Stop server</Button>
          : <Button size="sm" variant="success" disabled={isBusy} icon={<Play size={16} aria-hidden />} onClick={() => void change(startPreviewRuntime)}>Start server</Button>}
      </div>
      {status.status === 'running' && status.url ? (
        <iframe
          src={status.url}
          title={`${appName} on its own server`}
          sandbox="allow-scripts allow-forms allow-popups allow-modals"
          className="w-full flex-1 border-0 bg-white"
        />
      ) : (
        <div className="flex-1 min-h-0 overflow-auto p-4 text-ui text-zinc-400 space-y-3">
          <p>{status.reason ?? 'Starting the server installs the packages of this project and runs its real server.'}</p>
          {problem && <p role="alert" className="text-red-300">{problem}</p>}
          {status.logs.length > 0 && (
            <pre className="p-3 rounded-lg bg-black/60 border border-white/10 text-zinc-300 font-mono text-xs whitespace-pre-wrap">{status.logs.join('\n')}</pre>
          )}
        </div>
      )}
    </div>
  );
}
