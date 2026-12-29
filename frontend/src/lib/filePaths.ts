export const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** Names that several files of one project have. Only the folder tells those apart. */
const SHARED_NAMES = /^(page|layout|route|index)\.\w+$/;

/** A short name that still says which file it is. */
export function fileLabel(path: string): string {
  const name = fileName(path);
  return SHARED_NAMES.test(name) ? path.split('/').slice(-2).join('/') : name;
}
