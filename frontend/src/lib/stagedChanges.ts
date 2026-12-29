/** One file of a proposed change, as the server sends it. */
export interface StagedChange {
  original: string;
  modified: string;
  /** Sent when `modified` is empty: whether the file goes away or is left empty. Older runs lack it. */
  deleted?: boolean;
}

export const isDeletion = ({ original, modified, deleted }: StagedChange): boolean =>
  deleted ?? (modified === '' && original !== '');

/**
 * What is left to review of a finished run, compared with the files as they are now.
 * Changes that are already in place are left out. `waiting` limits it to files that were
 * still open when the page was last used, so discarded ones do not come back.
 */
export function changesToReview(
  changes: Record<string, StagedChange>,
  files: Record<string, string>,
  waiting?: string[],
): Record<string, StagedChange> {
  const open: Record<string, StagedChange> = {};
  for (const [path, change] of Object.entries(changes)) {
    const deleted = isDeletion(change);
    const inPlace = deleted ? !(path in files) : files[path] === change.modified;
    if (inPlace || (waiting && !waiting.includes(path))) continue;
    open[path] = { original: files[path] ?? '', modified: change.modified, deleted };
  }
  return open;
}

/** The line break at the end of a text does not begin another line. */
const linesOf = (text: string) => text.replace(/\n$/, '').split('\n').slice(text ? 0 : 1);

/** How many lines a change adds and removes. A line that only moves counts as neither. */
export function changedLines(original: string, modified: string): { added: number; removed: number } {
  const before = linesOf(original);
  const after = linesOf(modified);
  const left = new Map<string, number>();
  for (const line of before) left.set(line, (left.get(line) ?? 0) + 1);
  let kept = 0;
  for (const line of after) {
    const count = left.get(line) ?? 0;
    if (!count) continue;
    kept += 1;
    left.set(line, count - 1);
  }
  return { added: after.length - kept, removed: before.length - kept };
}
