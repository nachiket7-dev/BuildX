import { mistakesIn } from '../codegen/answers';
import { compileCheck, type CompileProblem } from '../codegen/compileCheck';
import type { CheckResult } from './sandbox';
import { importersOf, revision } from './validation';

type Files = Record<string, string>;

const LISTED = 30;

const list = (problems: CompileProblem[]) =>
  problems.slice(0, LISTED).map(({ path, line, message }) => `${path}:${line}: ${message}`).join('\n') +
  (problems.length > LISTED ? `\nand ${problems.length - LISTED} more` : '');

/** The same problem may have moved to another line. */
const same = ({ path, message }: CompileProblem) => `${path}\n${message}`;

const PAGE = /^frontend\/src\/(?:pages|app|components)\/.*\.tsx$/;

/** What a run added to the pages of a generated app that compiles, but that people would run into. */
export const newMistakes = (original: Files, files: Files): string[] =>
  Object.keys(files).filter((path) => PAGE.test(path) && files[path] !== original[path]).flatMap((path) => {
    const before = mistakesIn(original[path] ?? '');
    return mistakesIn(files[path]).filter((mistake) => !before.includes(mistake)).map((mistake) => `${path}: ${mistake}`);
  });

/**
 * Compiles what a run changed, together with the files that import it. A project may have had
 * problems before, so only new ones count. Before any change, all problems of the project do.
 */
export function changeCompiler(original: Files, compile: typeof compileCheck = compileCheck) {
  return async (files: Files, project: string, signal: AbortSignal): Promise<CheckResult> => {
    const answer = (status: CheckResult['status'], output: string): CheckResult => ({ kind: 'typecheck', revision: revision(files), status, output, compiler: true });
    const notDone = () => answer('unavailable', 'The code could not be compiled.');
    const changed = Object.keys(files).filter((path) => files[path] !== original[path]);
    const deleted = Object.keys(original).filter((path) => files[path] === undefined);
    const touched = changed.length + deleted.length > 0;
    const affected = touched ? [...changed, ...importersOf(changed, files), ...importersOf(deleted, original)] : Object.keys(files);
    const paths = [...new Set(affected)].filter((path) => files[path] !== undefined && (project === '.' || path.startsWith(`${project}/`)));

    const now = await compile(files, paths, signal);
    signal.throwIfAborted();
    if (!now) return notDone();
    if (!now.problems.length) return answer('passed', 'The code compiles. It was not run.');
    if (!touched) return answer('failed', list(now.problems));

    const before = await compile(original, paths.filter((path) => original[path] !== undefined), signal);
    signal.throwIfAborted();
    if (!before) return notDone();
    const known = new Set(before.problems.map(same));
    const fresh = now.problems.filter((problem) => !known.has(same(problem)));
    if (fresh.length) return answer('failed', list(fresh));
    return answer('passed', `The changes compile. They were not run. These problems were there before:\n${list(now.problems)}`);
  };
}
