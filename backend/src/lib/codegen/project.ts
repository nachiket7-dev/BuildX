import { createHash } from 'crypto';
import { getLanguageFromPath } from '../../services/vfsService';
import { stagedChanges, type StagedChange } from '../agent/changes';
import { isSettingsFile } from '../agent/validation';
import { getBlueprintFiles, getBlueprintVersion, listBlueprintVersions, saveBlueprintFilesAtomically } from '../db';
import type { Blueprint } from '../types';
import { starterFiles } from './foundation';

/**
 * Brings an app into a project while it is being written. What a person wrote there is never
 * replaced: newer versions of such files are left for them to decide.
 */

type Files = Record<string, string>;

/** Marks of everything that generations wrote into a project, by path. */
export type Written = Record<string, string[]>;

export interface Project {
  /** Whether files go straight into the project. If not, all of them wait for a review. */
  readonly direct: boolean;
  /** Saves what is new in the app, and returns the paths. */
  save: (app: Files) => Promise<string[]>;
  /** What is left for the person to decide, and the files as they are in the project now. */
  finish: (app: Files) => Promise<{ files: Files; review: Record<string, StagedChange> }>;
}

interface Origin {
  userId: string;
  blueprintId: string;
  blueprint: Blueprint;
  written: Written;
}

interface ProjectOptions extends Origin {
  /** The first version of the app. */
  app: Files;
  /** Decided by an earlier generation that goes on, or by what is in the project already. */
  direct?: boolean;
  /** Called before files are saved, so that no file is ever in the project without its mark. */
  remember: () => Promise<void>;
}

/** Whether the two halves of an app were written for each other, which older versions of BuildX did not do. */
export const isWholeApp = (files: Files) => 'backend/src/contract.ts' in files;

const EARLIER_VERSIONS = 10;
const MAX_CONFLICTS = 5;

const mark = (content: string) => createHash('sha256').update(content).digest('base64url').slice(0, 16);
/** Code without its line breaks and spaces, which older versions of BuildX wrote differently. */
const bare = (content: string) => content.replace(/\\[nrt]|\s+/g, '');

const readFiles = async (blueprintId: string): Promise<Files> =>
  Object.fromEntries((await getBlueprintFiles(blueprintId)).map(({ path, content }) => [path, content]));

/** Tells files that BuildX wrote from those that a person changed or added. */
export async function authorship({ userId, blueprintId, blueprint, written }: Origin, files: Files) {
  const plain = (app: Files) => new Map(Object.entries(app).map(([path, content]) => [path, bare(content)]));
  /** What opening the project put there at first. */
  const starters = [plain(starterFiles(blueprint))];
  const isWritten = (path: string, content: string) => Boolean(written[path]?.includes(mark(content)));
  const isOurs = (path: string, content: string) => isWritten(path, content) || starters.some((starter) => starter.get(path) === bare(content));

  if (!Object.entries(files).every(([path, content]) => isOurs(path, content))) {
    // The blueprint may have been an earlier one at that time.
    const versions = (await listBlueprintVersions(blueprintId, userId) ?? []).slice(0, EARLIER_VERSIONS);
    const earlier = await Promise.all(versions.map(({ id }) => getBlueprintVersion(blueprintId, id, userId)));
    starters.push(...earlier.flatMap((version) => (version ? [plain(starterFiles(version.blueprint))] : [])));
  }
  return { isWritten, isOurs };
}

export async function openProject(options: ProjectOptions): Promise<Project> {
  const { blueprintId, written, remember } = options;
  let app = options.app;
  let known = await readFiles(blueprintId);
  const { isWritten, isOurs } = await authorship(options, known);
  /** Files that a person changed or added. */
  const theirs = new Set<string>();

  const look = () => {
    for (const [path, content] of Object.entries(known)) if (content !== app[path] && !isOurs(path, content)) theirs.add(path);
  };
  /** Marks files as written by a generation, and returns those that had no such mark yet. */
  const leaveMarks = (files: Files) => {
    const paths = Object.keys(files).filter((path) => !isWritten(path, files[path]));
    for (const path of paths) (written[path] ??= []).push(mark(files[path]));
    return paths;
  };
  look();
  const empty = !Object.keys(known).length;
  const isOlderApp = 'frontend/package.json' in known && !isWholeApp(known);
  const direct = empty || (!isOlderApp && (options.direct ?? !Object.keys(app).some((path) => theirs.has(path))));
  /**
   * What this app does not have: files of the starter and of earlier generations. The parts of an
   * older app do not work with this one, whoever wrote them, so all of them are up for review.
   */
  const leftovers = () => Object.keys(known).filter((path) => app[path] === undefined && !(isOlderApp ? isSettingsFile(path) : theirs.has(path)));

  return {
    direct,
    async save(next) {
      app = next;
      for (let conflicts = 0; ; conflicts++) {
        const changed = direct ? Object.keys(app).filter((path) => known[path] !== app[path] && !theirs.has(path)) : [];
        const removed = direct ? leftovers() : [];
        const paths = [...changed, ...removed];
        const marked = leaveMarks(Object.fromEntries(changed.map((path) => [path, app[path]])));
        await remember();
        if (!paths.length) return [];
        try {
          await saveBlueprintFilesAtomically(
            blueprintId,
            changed.map((path) => ({ path, content: app[path], language: getLanguageFromPath(path) })),
            { expected: Object.fromEntries(paths.map((path) => [path, known[path] ?? ''])), remove: removed },
          );
        } catch (error) {
          if ((error as { code?: string }).code !== 'WORKSPACE_CONFLICT' || conflicts >= MAX_CONFLICTS) throw error;
          // Somebody edited a file in the meantime. It is theirs from now on, and nothing was saved.
          for (const path of marked) written[path].pop();
          known = await readFiles(blueprintId);
          look();
          continue;
        }
        known = { ...known, ...Object.fromEntries(changed.map((path) => [path, app[path]])) };
        for (const path of removed) delete known[path];
        return paths;
      }
    },
    async finish(last) {
      app = last;
      known = await readFiles(blueprintId);
      look();
      const target = { ...known };
      for (const [path, content] of Object.entries(app)) {
        // Whoever changed the version that they got from here has seen it already.
        if (!direct || (theirs.has(path) && !isWritten(path, content))) target[path] = content;
      }
      if (!direct) for (const path of leftovers()) delete target[path];
      const review = stagedChanges(known, target);
      leaveMarks(Object.fromEntries(Object.entries(review).flatMap(([path, change]) => (change.deleted ? [] : [[path, change.modified]]))));
      return { files: known, review };
    },
  };
}
