/**
 * Turns an error into what a person and the agent need to fix it: one readable sentence, and the
 * file and line in the project.
 *
 * Every compiled file is called `buildx:///<path>` and keeps its line numbers, so the stack of an
 * error says where it happened. React's small build reports numbers instead of sentences, and for
 * mistakes in an element it does not say where: `suspects` holds the place of the element that was
 * made wrong, by React's error number.
 */

import type { Place } from './origins';

export interface Problem {
  title: string;
  message: string;
  path?: string;
  line?: number;
  /** The preview itself could not start. The project is not to blame. */
  notStarted?: boolean;
}

export interface Details {
  files: Record<string, string>;
  /** The file that did not load, if the error came up while the project was loading. */
  path?: string;
  componentStack?: string | null;
  suspects?: Record<string, Place | undefined>;
}

const REACT_MESSAGES: Record<string, string> = {
  31: 'This value cannot be shown as text: {0}. Show one of its fields instead.',
  62: 'The style of an element must be an object, such as {{ color: "red" }}, not text.',
  130: 'The component {0} does not exist. Check its name and its import.',
  185: 'A component updates itself again and again, so the page never finishes.',
  231: '{0} needs a function, but got a value of type {1}.',
  300: 'A component used fewer hooks than the last time. Do not return before a hook.',
  301: 'A component changes its own state while it is being drawn, so the page never finishes.',
  310: 'A component used more hooks than the last time. Do not use a hook inside a condition.',
};

function placeIn(stack: unknown): Place | undefined {
  const [, path, line] = /buildx:\/\/\/(.+?):(\d+):\d+/.exec(String(stack ?? '')) ?? [];
  return path ? { path: decodeURI(path), line: Number(line) } : undefined;
}

function definitionOf(name: string, files: Details['files']): Place | undefined {
  if (!/^[A-Z][\w$]*$/.test(name)) return undefined;
  const pattern = new RegExp(`\\b(?:function|class|const|let|var)\\s+${name.replace(/\$/g, '\\$')}(?![\\w$])`);
  for (const [path, code] of Object.entries(files)) {
    const at = /\.[jt]sx?$/.test(path) ? code.search(pattern) : -1;
    if (at !== -1) return { path, line: code.slice(0, at).split('\n').length };
  }
  return undefined;
}

/** React lists the components around the failure, the innermost first. Some come without a file. */
function componentPlace(componentStack: Details['componentStack'], files: Details['files']): Place | undefined {
  for (const line of String(componentStack ?? '').split('\n')) {
    const place = placeIn(line) ?? definitionOf(line.trim().replace(/^at\s+/, '').split(/[@\s(]/)[0], files);
    if (place) return place;
  }
  return undefined;
}

function componentNameAt(place: Place | undefined, files: Details['files']): string {
  const line = place?.line ? files[place.path]?.split('\n')[place.line - 1] ?? '' : '';
  const names = line.match(/<[A-Z][\w$.]*/g) ?? [];
  return names.length === 1 ? `${names[0]}>` : 'used here';
}

/**
 * The first element that is opened and not closed. The compiler does not compare the names of tags,
 * so it only notices later, and complains about something else.
 */
function openElement(code: string): { name: string; line: number } | undefined {
  const open: { name: string; line: number }[] = [];
  // An opening tag does not follow a word: that is a type, as in useState<string>().
  for (const { 1: name, 2: closed, index } of code.matchAll(/(?<![\w$)\]])<([A-Za-z][\w.]*|(?=>))|<\/([A-Za-z][\w.]*|(?=>))/g)) {
    if (closed !== undefined) {
      if (!open.some((element) => element.name === closed)) continue;
      const last = open.pop()!;
      if (last.name !== closed) return last;
      continue;
    }
    let at = index + 1 + name.length;
    for (let depth = 0; at < code.length && (depth || code[at] !== '>'); at++) {
      if (code[at] === '{') depth++;
      else if (code[at] === '}') depth--;
    }
    if (code[at - 1] !== '/') open.push({ name, line: code.slice(0, index).split('\n').length });
  }
  return open.pop();
}

/** What the compiler says about a mistake in the code, with the place where it stopped reading. */
function syntaxProblem(said: string, { line, column }: { line: number; column: number }, path: string, code: string): Problem {
  const element = /x$/.test(path) ? openElement(code) : undefined;
  if (element) return { title: 'Syntax error', message: `<${element.name}> is opened here, but not closed.`, path, line: element.line };
  const reason = said.replace(/^Error transforming [^:]*: /, '').replace(/\s*\(\d+:\d+\)$/, '');
  const found = /^\s*(<\/?[\w.]*>?|[\w$]+|\S)/.exec(code.split('\n')[line - 1]?.slice(column - 1) ?? '')?.[1];
  const missing = /^Unexpected token, expected "(.+)"$/.exec(reason)?.[1];
  const message = missing
    ? `Something is missing here, such as "${missing}" or a closing bracket.`
    : `${found ? `"${found}"` : 'The end of this line'} is not expected here. Something before it is not closed or not finished.`;
  return { title: 'Syntax error', message: missing || reason === 'Unexpected token' ? message : `${reason}.`, path, line };
}

export function readError(error: unknown, { files, path, componentStack, suspects = {} }: Details): Problem {
  const thrown = (error ?? {}) as { message?: unknown; stack?: unknown; loc?: { line: number; column: number } };
  let message = String(thrown.message || error || 'Unknown error');
  if (thrown.loc && path) return syntaxProblem(message, thrown.loc, path, files[path] ?? '');

  let place = placeIn(thrown.stack);
  const number = /^Minified React error #(\d+)/.exec(message)?.[1];
  if (path && (error instanceof SyntaxError || path.endsWith('.json'))) {
    return { title: 'Syntax error', message: message.slice(0, 500), path, line: Number(/line (\d+)/.exec(message)?.[1]) || undefined };
  }
  if (number) {
    place = suspects[number] ?? place ?? componentPlace(componentStack, files);
    const values = number === '130'
      ? [componentNameAt(place, files)]
      : (message.match(/args\[\]=[^&\s]*/g) ?? []).map((value) => decodeURIComponent(value.slice(7)));
    message = REACT_MESSAGES[number]?.replace(/\{(\d)\}/g, (_, index) => values[Number(index)] || 'unknown') ?? message;
  } else if (message === 'Script error.') {
    message = 'Something went wrong, but the browser hides the details of this error.';
  }
  // A call to an imported function is compiled to _file.name.call(void 0, ...).
  message = message.replace(/\(0 ?, ?_([\w$]+)\.([\w$]+)\)|\b_([\w$]+?)\d*\.([\w$]+)\.call\b/g, (_, file, name, otherFile, otherName) =>
    ((name ?? otherName) === 'default' ? file ?? otherFile : name ?? otherName));
  place ??= componentPlace(componentStack, files) ?? (path ? { path } : undefined);
  return { title: 'App error', message: message.slice(0, 500), ...place };
}
