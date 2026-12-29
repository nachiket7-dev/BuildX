import React from 'react';
import ReactDOM from 'react-dom';
import { transform, type Transform } from 'sucrase';
import { environment } from './browser';
import { loadLibraries, missingModule, packageOf } from './libraries';
import { appHistory, appLocation } from './router';
import { addStyles } from './styles';

export type Files = Record<string, string>;
// Code of a project can export anything.
type Module = { exports: any };

/** A mistake in the project that does not stop the app: an import of a file that does not exist. */
export interface MissingFile { path: string; line?: number; name: string }

const ENDINGS = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.json', '/index.tsx', '/index.ts', '/index.jsx', '/index.js'];
const PICTURE = /\.(?:avif|gif|ico|jpe?g|png|svg|webp)$/i;
const OTHER_ASSET = /\.(?:mp3|mp4|ogg|otf|pdf|ttf|wav|webm|woff2?)$/i;
const CODE = /\.[cm]?[jt]sx?$/;

const asAddress = (type: string, content: string) => `data:${type},${encodeURIComponent(content)}`;
/** Pictures are not part of the files of a project, except for drawings that are text. */
const NO_PICTURE = asAddress('image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#8883"/><path d="M130 200l45-60 35 42 22-26 38 44z" fill="#8886"/><circle cx="245" cy="112" r="16" fill="#8886"/></svg>');

/**
 * The JavaScript of a file. Its lines stay where they are, so that errors point into the project, and
 * its elements say where they are written, which `origins.ts` keeps.
 */
export function compile(path: string, code: string): string {
  const transforms: Transform[] = ['imports'];
  if (/\.[cm]?tsx?$/.test(path)) transforms.push('typescript');
  if (!/\.[cm]?ts$/.test(path)) transforms.push('jsx');
  return transform(code, { filePath: path, transforms, jsxRuntime: 'classic', production: false, disableESTransforms: true }).code
    .replace(/\bimport\.meta\b/g, 'importMeta')
    .replace(/\b(?:window|globalThis|document|self)\.location\b/g, 'appLocation')
    .replace(/\b(?:window|globalThis|self)\.history\b/g, 'appHistory');
}

function join(folder: string, name: string): string {
  const parts: string[] = [];
  for (const part of `${folder}/${name}`.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/**
 * The files of a project as a browser with a build tool sees them. `builtIn` are the modules that
 * the frame has for every project, by name, and `replaced` those for files that cannot run here.
 */
export class Project {
  missingFile: MissingFile | undefined;
  /** The file that an error came out of while the project was loading. */
  broken: { error: unknown; path: string } | undefined;

  private readonly modules = new Map<string, Module>();
  private readonly compiled = new Map<string, string>();
  private libraries: Awaited<ReturnType<typeof loadLibraries>> = new Map();
  private readonly folders: [string, string][];
  readonly versions: Record<string, string>;

  constructor(readonly files: Files, private readonly builtIn: Record<string, unknown>, private readonly replaced: Record<string, unknown>) {
    const paths = `${files['tsconfig.json'] ?? ''}${files['tsconfig.app.json'] ?? ''}${files['jsconfig.json'] ?? ''}`;
    this.folders = [
      ...[...paths.matchAll(/"([^"*]+)\*"\s*:\s*\[\s*"(?:\.\/)?([^"*]*)\*"/g)].map(([, start, folder]): [string, string] => [start, folder]),
      ['@/', 'src/'], ['@/', ''], ['~/', 'src/'], ['~/', ''],
    ];
    this.versions = this.readVersions();
  }

  private readVersions(): Record<string, string> {
    try {
      const { dependencies, devDependencies } = JSON.parse(this.files['package.json'] ?? '{}');
      return { ...devDependencies, ...dependencies };
    } catch {
      return {};
    }
  }

  private fileAt(path: string): string | undefined {
    const found = ENDINGS.map((ending) => path + ending).find((name) => this.files[name] !== undefined);
    // "./item.js" can mean item.ts.
    const written = /^(.+)\.jsx?$/.exec(path)?.[1];
    return found ?? (written && ['.ts', '.tsx'].map((ending) => written + ending).find((name) => this.files[name] !== undefined));
  }

  /** The file that a name in an import stands for. Libraries have none. */
  readonly find = (request: string, from = ''): string | undefined => {
    const name = request.replace(/\?.*$/, '');
    if (/^\.\.?(?:\/|$)/.test(name)) return this.fileAt(join(from.split('/').slice(0, -1).join('/'), name));
    if (name.startsWith('/')) return this.fileAt(name.slice(1)) ?? this.fileAt(`public${name}`);
    for (const [start, folder] of this.folders) {
      const found = name.startsWith(start) && this.fileAt(folder + name.slice(start.length));
      if (found) return found;
    }
    return packageOf(name) in this.versions ? undefined : this.fileAt(`src/${name}`);
  };

  private isOwnName(name: string): boolean {
    return /^[./]/.test(name) || this.folders.some(([start]) => name.startsWith(start));
  }

  private code(path: string): string {
    const code = this.compiled.get(path) ?? compile(path, this.files[path]);
    this.compiled.set(path, code);
    return code;
  }

  /** Loads every library that these files use, and the files that they import. */
  async prepare(entries: string[]): Promise<void> {
    const seen = new Set<string>();
    const libraries = new Set<string>();
    const visit = (path: string) => {
      if (seen.has(path) || path in this.replaced || !CODE.test(path)) return;
      seen.add(path);
      let code: string;
      try {
        code = this.code(path);
      } catch {
        // The mistake is reported when the file has its turn.
        return;
      }
      for (const [, name] of code.matchAll(/\brequire\(["']([^"']+)["']\)/g)) {
        const file = this.find(name, path);
        if (file) visit(file);
        else if (!(name in this.builtIn) && !this.isOwnName(name)) libraries.add(name);
      }
    };
    entries.forEach(visit);
    this.libraries = await loadLibraries([...libraries], this.versions);
  }

  /** What a file exports. The first call runs it. */
  readonly load = (path: string): any => {
    if (path in this.replaced) return this.replaced[path];
    const known = this.modules.get(path);
    if (known) return known.exports;
    const module: Module = { exports: {} };
    this.modules.set(path, module);
    try {
      if (path.endsWith('.json')) module.exports = JSON.parse(this.files[path]);
      else this.run(path, module);
    } catch (error) {
      this.modules.delete(path);
      // The files that import this one fail with the same error; it belongs to this one.
      if (this.broken?.error !== error) this.broken = { error, path };
      throw error;
    }
    return module.exports;
  };

  private run(path: string, module: Module): void {
    const importMeta = { env: environment, url: path };
    // It starts on the first line of the file and carries its name, so errors point into the project.
    // The inner function lets a file have its own variables with these names.
    const start = (0, eval)(
      `(function (exports, require, module, React, ReactDOM, importMeta, appLocation, appHistory, location, history) { return (function () {${this.code(path)}\n})(); })\n//# sourceURL=buildx:///${encodeURI(path)}`,
    );
    start(module.exports, (name: string) => this.importFor(path, name), module, React, ReactDOM, importMeta, appLocation, appHistory, appLocation, appHistory);
  }

  private importFor(from: string, name: string): unknown {
    if (name in this.builtIn) return this.builtIn[name];
    const path = this.find(name, from);
    if (path) return this.asset(path, name) ?? this.load(path);
    if (!this.isOwnName(name)) {
      const loaded = this.libraries.get(name);
      if (loaded && 'library' in loaded) return loaded.library;
      if (name.endsWith('.css')) return {};
      return missingModule(name, `The library ${packageOf(name)} could not be loaded into the preview.`);
    }
    if (PICTURE.test(name) || OTHER_ASSET.test(name)) return { __esModule: true, default: PICTURE.test(name) ? NO_PICTURE : '' };
    const similar = this.similarTo(name, from);
    const line = this.files[from].split('\n').findIndex((text) => text.includes(name)) + 1;
    this.missingFile ??= { path: from, line: line || undefined, name };
    return similar ? this.load(similar) : missingModule(name, `This file does not exist: ${name}.`);
  }

  /** A file with this name in another folder. It is probably meant, and the rest of the page still works. */
  private similarTo(name: string, from: string): string | undefined {
    const end = `/${name.replace(/^(?:[@~]?\.*\/)+/, '')}`;
    const isServer = from.startsWith('backend/');
    return Object.keys(this.files).find((path) => path.startsWith('backend/') === isServer && `/${path}`.replace(/\.[jt]sx?$/, '').endsWith(end));
  }

  /** What an import of something that is not code gives. */
  private asset(path: string, request: string): unknown {
    const content = this.files[path];
    if (request.endsWith('?raw') || !/\.(?:[cm]?[jt]sx?|json|svg|css|s[ac]ss|less)$/.test(path)) return { __esModule: true, default: content };
    if (path.endsWith('.svg')) {
      const address = asAddress('image/svg+xml', content);
      const Picture = (props: object) => React.createElement('img', { alt: '', ...props, src: address });
      return { __esModule: true, default: request.endsWith('?react') ? Picture : address, ReactComponent: Picture };
    }
    if (!/\.(?:css|s[ac]ss|less)$/.test(path)) return undefined;
    addStyles(path, this.files, this.find);
    // The names of a CSS module are used as they are.
    return { __esModule: true, default: new Proxy({}, { get: (_, name) => (typeof name === 'string' ? name : undefined) }) };
  }
}
