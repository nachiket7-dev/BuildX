import fs from 'fs';
import path from 'path';
import { brotliDecompressSync } from 'zlib';
import ts from 'typescript';
import { serverProblems } from './nextServer';
import library from './typeLibrary.json';

export interface CompileProblem {
  path: string;
  line: number;
  message: string;
}

export interface CompileReport {
  problems: CompileProblem[];
  /** Files that use a package whose types are not known here, so what they do with it is unchecked. */
  partly: string[];
}

/** Where workspace files, library types and TypeScript's own types are, as the compiler sees them. */
const PROJECT = '/project/';
const MODULES = '/node_modules/';
const TS_LIB = '/lib/';

const CODE = /\.[cm]?tsx?$/;
/** "Do you need to install type definitions for a test runner?": the runner's globals are not known here. */
const TEST_RUNNER_CODES = new Set([2582, 2593]);
const CANNOT_FIND_MODULE = 2307;
/** Complaints that a package without known types causes: callbacks get no types from it, for example. */
const UNTYPED_CODES = new Set([2347, 2709, 7005, 7006, 7019, 7031, 7034]);
const MAX_PROBLEMS = 200;

const ASSETS = `declare module '*.module.css' { const classes: { readonly [key: string]: string }; export default classes; }
${['css', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico'].map((type) => `declare module '*.${type}';`).join('\n')}
`;

let types: Record<string, string> | undefined;
let typeFolders: Set<string> | undefined;

function libraryTypes(): Record<string, string> {
  if (!types) {
    types = (JSON.parse(brotliDecompressSync(Buffer.from(library.archive, 'base64')).toString()) as { files: Record<string, string> }).files;
    typeFolders = foldersOf(Object.keys(types).map((name) => MODULES + name));
  }
  return types;
}

/** Every folder on the way to these files, without its last slash. */
function foldersOf(paths: string[]): Set<string> {
  const folders = new Set<string>();
  for (const name of paths) {
    for (let at = name.lastIndexOf('/'); at > 0 && !folders.has(name.slice(0, at)); at = name.lastIndexOf('/', at - 1)) {
      folders.add(name.slice(0, at));
    }
  }
  return folders;
}

const tsLibFolder = path.dirname(require.resolve('typescript'));
const tsLib = new Map<string, string | undefined>();

function readTsLib(name: string): string | undefined {
  if (!tsLib.has(name)) {
    const file = path.join(tsLibFolder, path.basename(name));
    tsLib.set(name, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined);
  }
  return tsLib.get(name);
}

/** Parsed definitions, which are the same for every check. */
const parsed = new Map<string, ts.SourceFile>();

const packageOf = (specifier: string) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

/** What "include" and "exclude" of a tsconfig.json match. */
function matcher(patterns: string[]): (name: string) => boolean {
  const expressions = patterns.map((pattern) => {
    const plain = pattern.replace(/^\.\//, '').replace(/\/$/, '');
    const last = plain.split('/').pop()!;
    const full = /[*?]/.test(last) || /\.\w+$/.test(last) ? plain : `${plain}/**/*`;
    const source = full
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\/|\*|\?/g, (part) => (part === '**/' ? '(?:.*/)?' : part === '*' ? '[^/]*' : '[^/]'));
    return new RegExp(`^${source}$`);
  });
  return (name) => expressions.some((expression) => expression.test(name));
}

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function readJson<T>(text: string | undefined): T | null {
  try {
    return text === undefined ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/** Compiles one folder with a tsconfig.json the way `tsc --noEmit` does there. */
function compileFolder(folder: string, owned: string[], files: Record<string, string>, only: Set<string> | null): CompileReport {
  const configPath = `${folder}tsconfig.json`;
  const { config, error } = ts.parseConfigFileTextToJson(configPath, files[configPath]);
  if (error) {
    return { problems: [{ path: configPath, line: 1, message: ts.flattenDiagnosticMessageText(error.messageText, ' ') }], partly: [] };
  }
  const root = PROJECT + folder;
  const { options } = ts.convertCompilerOptionsFromJson(config?.compilerOptions ?? {}, root.slice(0, -1));
  for (const key of ['outDir', 'rootDir', 'typeRoots', 'declaration', 'declarationMap', 'sourceMap', 'composite', 'incremental', 'tsBuildInfoFile', 'plugins']) {
    delete options[key];
  }
  Object.assign(options, { noEmit: true, skipLibCheck: true });

  const manifest = readJson<Manifest>(files[`${folder}package.json`]);
  const listed = manifest && { ...manifest.dependencies, ...manifest.devDependencies };
  const isListed = (specifier: string) => !listed || packageOf(specifier) in listed;
  const library = libraryTypes();
  options.types ??= Object.keys(listed ?? {})
    .filter((name) => name.startsWith('@types/') && `${name}/package.json` in library)
    .map((name) => name.slice('@types/'.length));

  const isIncluded = matcher([...(config?.include ?? (config?.files ? [] : ['**/*'])), ...(config?.files ?? [])]);
  const isExcluded = matcher([...(config?.exclude ?? []), '**/node_modules']);
  const own = owned.filter((name) => {
    const local = name.slice(folder.length);
    return CODE.test(name) && isIncluded(local) && !isExcluded(local);
  });

  const extra: Record<string, string> = {};
  const read = (name: string): string | undefined => {
    if (name.startsWith(PROJECT)) return files[name.slice(PROJECT.length)];
    if (name.startsWith(MODULES)) return library[name.slice(MODULES.length)];
    return name.startsWith(TS_LIB) ? readTsLib(name) : extra[name];
  };
  const folders = foldersOf(Object.keys(files).map((name) => PROJECT + name));
  const host: ts.CompilerHost = {
    getSourceFile: (name, version) => {
      const shared = !name.startsWith(PROJECT) && !(name in extra);
      const key = `${options.target}:${name}`;
      const known = shared && parsed.get(key);
      if (known) return known;
      const text = read(name);
      if (text === undefined) return undefined;
      const source = ts.createSourceFile(name, text, version);
      if (shared) parsed.set(key, source);
      return source;
    },
    getDefaultLibFileName: (settings) => TS_LIB + ts.getDefaultLibFileName(settings),
    getDefaultLibLocation: () => TS_LIB.slice(0, -1),
    writeFile: () => {},
    getCurrentDirectory: () => root.slice(0, -1),
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (name) => read(name) !== undefined,
    readFile: read,
    directoryExists: (name) => folders.has(name) || typeFolders!.has(name),
    getDirectories: () => [],
    realpath: (name) => name,
  };
  const cache = ts.createModuleResolutionCache(root, (name) => name, options);
  const resolve = (specifier: string, from: string): ts.ResolvedModuleFull | undefined => {
    const found = ts.resolveModuleName(specifier, from, options, host, cache).resolvedModule;
    // Installed next to the project would be only what its package.json lists.
    return found?.resolvedFileName.startsWith(MODULES) && from.startsWith(PROJECT) && !isListed(specifier) ? undefined : found;
  };
  host.resolveModuleNameLiterals = (literals, from) => literals.map(({ text }) => ({ resolvedModule: resolve(text, from) }));

  // A package that is listed but has no types here counts as "anything goes" instead of an error.
  const untyped = new Set<string>();
  const partly = own.filter((name) => {
    const unknown = ts.preProcessFile(files[name]).importedFiles
      .map((item) => item.fileName)
      .filter((specifier) => /^[@\w]/.test(specifier) && listed && packageOf(specifier) in listed && !resolve(specifier, PROJECT + name));
    unknown.forEach((specifier) => untyped.add(specifier));
    return unknown.length > 0;
  });
  extra['/untyped.d.ts'] = [...untyped].map((specifier) => `declare module ${JSON.stringify(specifier)};`).join('\n');
  const isNext = listed !== null && 'next' in listed;
  if (isNext) extra['/assets.d.ts'] = ASSETS;

  const program = ts.createProgram([...own.map((name) => PROJECT + name), ...Object.keys(extra)], options, host);
  const checker = program.getTypeChecker();
  /** What a file exports can come from such a package, as the user does in `export const useMe = () => useUser().user`. */
  const passesOn = (name: string) => {
    const module = checker.getSymbolAtLocation(program.getSourceFile(name)!);
    return module !== undefined && checker.getExportsOfModule(module).some((item) => {
      const target = item.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(item) : item;
      return /\bany\b/.test(checker.typeToString(checker.getTypeOfSymbol(target), undefined, ts.TypeFormatFlags.NoTruncation));
    });
  };
  const untypedFiles = new Map(partly.map((name) => [PROJECT + name, true]));
  /** Whether a file has values without types, from such a package or from another file. */
  const isUntyped = (name: string): boolean => {
    const known = untypedFiles.get(name);
    if (known !== undefined) return known;
    untypedFiles.set(name, false);
    const answer = ts.preProcessFile(files[name.slice(PROJECT.length)]).importedFiles.some(({ fileName }) => {
      const from = resolve(fileName, name)?.resolvedFileName;
      return from !== undefined && from.startsWith(PROJECT) && CODE.test(from) && isUntyped(from) && passesOn(from);
    });
    untypedFiles.set(name, answer);
    return answer;
  };
  const problems: CompileProblem[] = [];
  const add = (source: ts.SourceFile, start: number, message: string) =>
    problems.push({ path: source.fileName.slice(PROJECT.length), line: source.getLineAndCharacterOfPosition(start).line + 1, message });
  for (const name of own) {
    const source = (!only || only.has(name)) && program.getSourceFile(PROJECT + name);
    if (!source) continue;
    const syntax = program.getSyntacticDiagnostics(source);
    for (const found of syntax.length ? syntax : program.getSemanticDiagnostics(source)) {
      if (TEST_RUNNER_CODES.has(found.code) || (partly.length && UNTYPED_CODES.has(found.code) && isUntyped(PROJECT + name))) continue;
      const missing = found.code === CANNOT_FIND_MODULE && source.text.slice(found.start! + 1, found.start! + found.length! - 1);
      add(source, found.start ?? 0, missing && /^[@\w]/.test(missing) && !missing.startsWith('@/')
        ? `The package '${packageOf(missing)}' is not in ${folder}package.json, so it cannot be imported.`
        : ts.flattenDiagnosticMessageText(found.messageText, '\n').split(PROJECT).join('').split('\n').slice(0, 4).join('\n').slice(0, 600));
    }
  }
  if (isNext) {
    const sources = own.flatMap((name) => program.getSourceFile(PROJECT + name) ?? []);
    const found = serverProblems(sources, (specifier, from) => {
      const file = resolve(specifier, from.fileName)?.resolvedFileName;
      return file?.startsWith(PROJECT) ? program.getSourceFile(file) : undefined;
    });
    for (const { source, start, message } of found) if (!only || only.has(source.fileName.slice(PROJECT.length))) add(source, start, message);
  }
  return { problems, partly };
}

/**
 * Compiles every folder that has a tsconfig.json, in memory: nothing is run, and nothing outside
 * the workspace is read except type definitions. With `only`, just these files are checked.
 */
export function compileWorkspace(files: Record<string, string>, only?: string[]): CompileReport {
  const folders = Object.keys(files)
    .filter((name) => /(^|\/)tsconfig\.json$/.test(name))
    .map((name) => name.slice(0, -'tsconfig.json'.length))
    .sort((a, b) => b.length - a.length);
  const owned = new Map<string, string[]>(folders.map((folder) => [folder, []]));
  for (const name of Object.keys(files)) owned.get(folders.find((folder) => name.startsWith(folder)) ?? '\0')?.push(name);
  const wanted = only ? new Set(only) : null;
  const reports = folders
    .filter((folder) => !wanted || owned.get(folder)!.some((name) => wanted.has(name)))
    .map((folder) => compileFolder(folder, owned.get(folder)!, files, wanted));
  return {
    problems: reports.flatMap((report) => report.problems).slice(0, MAX_PROBLEMS),
    partly: reports.flatMap((report) => report.partly).filter((name) => !wanted || wanted.has(name)),
  };
}
