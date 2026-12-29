import type { ReactNode } from 'react';
import type { RuntimeErrorPayload } from '../../context/VFSContext';
import { Trash2 } from '../ui/icons';
import type { ConsoleEntry } from './BuildXLiveEngine';

const COLORS: Record<ConsoleEntry['kind'], string> = {
  error: 'text-red-300',
  warn: 'text-yellow-300',
  info: 'text-sky-300',
  net: 'text-emerald-300',
  log: 'text-zinc-300',
};
/** "net" lines are the requests of the app to its server. */
const NAMES: Partial<Record<ConsoleEntry['kind'], string>> = { net: 'request' };

const Action = ({ onClick, title, children }: { onClick: () => void; title?: string; children: ReactNode }) => (
  <button type="button" onClick={onClick} title={title} className="inline-flex items-center gap-1 min-h-8 text-zinc-400 hover:text-white transition-colors">
    {children}
  </button>
);

interface PreviewConsoleProps {
  entries: ConsoleEntry[];
  problem: RuntimeErrorPayload | null;
  onStartOver: () => void;
  onClear: () => void;
  onClose: () => void;
}

/** What the app in the preview says, and what it asks its server for. */
export function PreviewConsole({ entries, problem, onStartOver, onClear, onClose }: PreviewConsoleProps) {
  return (
    <section aria-label="Preview console" className="border-t border-default bg-surface-1 px-4 py-2 text-xs font-mono max-h-52 overflow-y-auto shrink-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 mb-1 text-zinc-400 font-sans">
        <span>The app runs with example data. What you enter lasts until you reload.</span>
        <span className="flex items-center gap-4">
          <Action onClick={onStartOver} title="Forget all entries and begin with the example data again">Reset data</Action>
          <Action onClick={onClear}><Trash2 size={14} aria-hidden />Clear</Action>
          <Action onClick={onClose}>Close</Action>
        </span>
      </div>
      {problem && <p className="text-red-300 break-words">[error] {problem.path ? `${problem.path}: ` : ''}{problem.message}</p>}
      {entries.map((entry, index) => (
        <p key={`${entry.ts}-${index}`} className={`${COLORS[entry.kind]} break-words whitespace-pre-wrap`}>
          [{NAMES[entry.kind] ?? entry.kind}] {entry.args}
        </p>
      ))}
      {!entries.length && !problem && <p className="text-zinc-400">Nothing to report.</p>}
    </section>
  );
}
