export type ChangeKind = 'added' | 'changed' | 'deleted';

const MARKS: Record<ChangeKind, [letter: string, label: string]> = {
  added: ['A', 'New file, waiting for review'],
  changed: ['M', 'Changed, waiting for review'],
  deleted: ['D', 'Will be deleted, waiting for review'],
};

/** Says what a proposed change does to its file, with the letters that version control uses. */
export function ChangeMark({ kind }: { kind: ChangeKind }) {
  const [letter, label] = MARKS[kind];
  return (
    <span className={`change-mark ${kind === 'deleted' ? 'is-deleted' : ''}`} role="img" aria-label={label} title={label}>
      {letter}
    </span>
  );
}
