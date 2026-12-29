import { useMemo } from 'react';
import { changedLines } from '../../lib/stagedChanges';

/** The lines that a change adds and removes. */
export function ChangeCounts({ original, modified }: { original: string; modified: string }) {
  const { added, removed } = useMemo(() => changedLines(original, modified), [original, modified]);
  return (
    <span className="change-counts">
      <span className="is-added" aria-label={`${added} added`}>+{added}</span>
      <span className="is-removed" aria-label={`${removed} removed`}>−{removed}</span>
    </span>
  );
}
