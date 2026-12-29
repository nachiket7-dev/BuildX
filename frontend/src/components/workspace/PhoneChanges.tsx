import { useState } from 'react';
import type { StagedDiff } from '../../context/VFSContext';
import { fileName, folderOf } from '../../lib/filePaths';
import { countLabel } from '../../lib/utils';
import { Button } from '../ui/Button';
import type { ChangeKind } from '../ui/ChangeMark';
import { ArrowLeft, ChevronRight } from '../ui/icons';
import { ChangeCounts } from './ChangeCounts';
import { DiffView } from './DiffView';

interface PhoneChangesProps {
  changes: StagedDiff[];
  kindOf: (change: StagedDiff) => ChangeKind;
  isSaving: boolean;
  onAccept: (path: string) => void;
  onDiscard: (path: string) => void;
  onAcceptAll: () => void;
  onDiscardAll: () => void;
}

const KINDS: Record<ChangeKind, string> = { added: 'New in', changed: '', deleted: 'Will be deleted from' };

/** The changes that wait for a decision: all of them as a list, or the lines of one. */
export function PhoneChanges({ changes, kindOf, isSaving, onAccept, onDiscard, onAcceptAll, onDiscardAll }: PhoneChangesProps) {
  const [openPath, setOpenPath] = useState<string | null>(null);
  // Once it is accepted or discarded, the list with the rest comes back by itself.
  const open = changes.find(({ filePath }) => filePath === openPath);

  if (!changes.length)
    return (
      <div className="phone-changes__empty">
        <h2>Nothing to review</h2>
        <p>When the agent changes files, you see every line here before it is saved.</p>
        <p>To read or edit all of your files, open this project on a tablet or a computer.</p>
      </div>
    );

  if (open)
    return (
      <div className="phone-changes">
        <header className="phone-changes__head">
          <button type="button" className="ui-icon-button" aria-label="Back to all changes" onClick={() => setOpenPath(null)}>
            <ArrowLeft size={18} aria-hidden />
          </button>
          <div className="phone-changes__name">
            <strong>{fileName(open.filePath)}</strong>
            <span>{folderOf(open.filePath)}</span>
          </div>
          {!open.deleted && <ChangeCounts original={open.originalCode} modified={open.incomingCode} />}
        </header>
        {open.deleted && <p className="phone-changes__deleted">This file will be deleted.</p>}
        <DiffView key={open.filePath} isCompact path={open.filePath} original={open.originalCode} modified={open.incomingCode} />
        <footer className="phone-changes__decision">
          <Button disabled={isSaving} onClick={() => onDiscard(open.filePath)}>Discard</Button>
          <Button variant="primary" loading={isSaving} onClick={() => onAccept(open.filePath)}>
            {open.deleted ? 'Delete file' : 'Accept'}
          </Button>
        </footer>
      </div>
    );

  return (
    <div className="phone-changes">
      <ul className="phone-changes__list" aria-label="Changed files">
        {changes.map((change) => (
          <li key={change.filePath}>
            <button type="button" onClick={() => setOpenPath(change.filePath)}>
              <span className="phone-changes__name">
                <strong>{fileName(change.filePath)}</strong>
                <span>{KINDS[kindOf(change)]} {folderOf(change.filePath) || 'the main folder'}</span>
              </span>
              {!change.deleted && <ChangeCounts original={change.originalCode} modified={change.incomingCode} />}
              <ChevronRight size={16} className="phone-changes__open" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <footer className="phone-changes__decision">
        <Button disabled={isSaving} onClick={onDiscardAll}>Discard all</Button>
        <Button variant="primary" loading={isSaving} onClick={onAcceptAll}>
          {changes.length === 1 ? 'Accept' : `Accept all ${countLabel(changes.length, 'file')}`}
        </Button>
      </footer>
    </div>
  );
}
