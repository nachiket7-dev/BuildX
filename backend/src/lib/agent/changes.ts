/** One file of a proposed change. `deleted` tells a removed file from one left empty. */
export interface StagedChange {
  original: string;
  modified: string;
  deleted?: boolean;
}

export interface FileChange {
  path: string;
  content: string;
  deleted?: boolean;
}

/** Lists what differs between two file trees. */
export function stagedChanges(
  before: Record<string, string>,
  after: Record<string, string>,
): Record<string, StagedChange> {
  const paths = [...new Set([...Object.keys(after), ...Object.keys(before)])]
    .filter((path) => after[path] !== before[path]);
  return Object.fromEntries(paths.map((path) => [path, {
    original: before[path] ?? '',
    modified: after[path] ?? '',
    ...(after[path] ? {} : { deleted: after[path] === undefined }),
  }]));
}

export const changedFiles = (changes: Record<string, StagedChange>): FileChange[] =>
  Object.entries(changes).map(([path, change]) => ({
    path,
    content: change.modified,
    ...(change.deleted ? { deleted: true } : {}),
  }));

export function applyChanges(files: Record<string, string>, changes: FileChange[]): Record<string, string> {
  const next = { ...files };
  for (const change of changes) {
    if (change.deleted) delete next[change.path];
    else next[change.path] = change.content;
  }
  return next;
}
