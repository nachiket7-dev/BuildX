/**
 * Packs the type definitions of the approved packages into src/lib/codegen/typeLibrary.json, so
 * generated code can be compiled on a server that does not have those packages installed.
 *
 * Run it after changing the versions in this folder:
 *   npm ci --prefix backend/sandbox --ignore-scripts && node backend/sandbox/type-library.cjs
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ts = require('typescript');

const MODULES = path.join(__dirname, 'node_modules');
const OUTPUT = path.join(__dirname, '../src/lib/codegen/typeLibrary.json');
const ROOT = '/app/node_modules/';

/** What generated code may import, resolved the way the two halves of a project resolve it. */
const ENTRIES = [
  {
    imports: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', 'react-router-dom', 'axios', 'lucide-react', 'next/link', 'next/navigation', 'next/image'],
    options: { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: ['vite/client'], lib: ['lib.es2020.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'] },
  },
  {
    imports: ['express', 'cors', 'helmet', 'fastify', '@fastify/cors', '@fastify/helmet', 'zod', 'jsonwebtoken', 'bcryptjs', 'dotenv', 'dotenv/config', 'pg'],
    options: { module: ts.ModuleKind.CommonJS, types: ['node'], lib: ['lib.es2020.d.ts'] },
  },
];

const onDisk = (name) => (name.startsWith(ROOT) ? path.join(MODULES, name.slice(ROOT.length)) : null);
const isFile = (name) => Boolean(name && fs.existsSync(name) && fs.statSync(name).isFile());

/** The definition files, and the package descriptions that lead to them. */
function filesFor({ imports, options }) {
  const entry = '/app/entry.ts';
  const source = imports.map((name, index) => `import * as m${index} from '${name}';`).join('\n');
  const lib = path.dirname(ts.getDefaultLibFilePath({}));
  const manifests = new Set();
  const read = (name) => {
    if (name === entry) return source;
    const file = onDisk(name) ?? (name.startsWith('/lib/') ? path.join(lib, name.slice(5)) : null);
    if (!isFile(file)) return undefined;
    if (name.endsWith('/package.json')) manifests.add(name);
    return fs.readFileSync(file, 'utf8');
  };
  const host = {
    getSourceFile: (name, version) => {
      const text = read(name);
      return text === undefined ? undefined : ts.createSourceFile(name, text, version);
    },
    getDefaultLibFileName: () => '/lib/lib.d.ts',
    getDefaultLibLocation: () => '/lib',
    writeFile() {},
    getCurrentDirectory: () => '/app',
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (name) => name === entry || isFile(onDisk(name)),
    readFile: read,
    realpath: (name) => name,
  };
  const program = ts.createProgram([entry], { target: ts.ScriptTarget.ES2020, strict: true, skipLibCheck: true, esModuleInterop: true, noEmit: true, ...options }, host);
  const problems = program.getSemanticDiagnostics(program.getSourceFile(entry));
  if (problems.length) throw new Error(ts.flattenDiagnosticMessageText(problems[0].messageText, ' '));
  const definitions = program.getSourceFiles().map((file) => file.fileName).filter((name) => name.startsWith(ROOT));
  return [...definitions, ...manifests];
}

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });

/** The same declarations without comments, which are most of the size. */
function compact(text) {
  const references = [...text.matchAll(/^\/\/\/\s*<reference[^>]*>/gm)].map(([line]) => line);
  const printed = printer
    .printFile(ts.createSourceFile('library.d.ts', text, ts.ScriptTarget.Latest))
    .replace(/^\/\/\/.*$/gm, '')
    .replace(/^ +/gm, (indent) => ' '.repeat(indent.length / 4))
    .replace(/\n{2,}/g, '\n');
  return [...references, printed].join('\n');
}

/** Every icon has the same type, so one line for each name is enough. */
function compactIcons(text) {
  const [, exported] = text.match(/export \{([\s\S]*)\};?\s*$/);
  const names = exported.split(',').map((item) => item.trim().split(/\s+as\s+/).pop()).filter(Boolean);
  const icons = names.filter((name) => /^[A-Z]/.test(name) && !['IconNode', 'LucideIcon', 'LucideProps'].includes(name));
  const head = compact(text.slice(0, text.indexOf('declare const createLucideIcon')));
  return `${head}
export type { IconNode, LucideIcon, LucideProps };
export declare const createLucideIcon: (iconName: string, iconNode: IconNode) => LucideIcon;
export declare const icons: Record<string, LucideIcon>;
export declare const ${icons.map((name) => `${name}: LucideIcon`).join(', ')};
`;
}

/** Only what the compiler looks at to find a package's definitions. */
function compactManifest(text) {
  const { name, version, type, main, types, typings, typesVersions, exports } = JSON.parse(text);
  return JSON.stringify({ name, version, type, main, types, typings, typesVersions, exports });
}

/** The folder of the package a file belongs to. A package can bring its own copy of another one. */
const folderOf = (name) => name.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)[0].slice(ROOT.length);

const files = {};
const versions = {};
const licenses = {};
for (const name of ENTRIES.flatMap(filesFor)) {
  const text = fs.readFileSync(onDisk(name), 'utf8');
  const folder = folderOf(name);
  files[name.slice(ROOT.length)] = name.endsWith('/package.json') ? compactManifest(text)
    : folder === 'lucide-react' ? compactIcons(text)
      : compact(text);
  if (versions[folder]) continue;
  const manifest = fs.readFileSync(path.join(MODULES, folder, 'package.json'), 'utf8');
  versions[folder] = JSON.parse(manifest).version;
  files[`${folder}/package.json`] ??= compactManifest(manifest);
  const license = fs.readdirSync(path.join(MODULES, folder)).find((file) => /^licen[cs]e/i.test(file));
  if (license) licenses[folder] = fs.readFileSync(path.join(MODULES, folder, license), 'utf8').trim();
}

const sorted = (record) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));
const archive = zlib.brotliCompressSync(JSON.stringify({ files: sorted(files), licenses: sorted(licenses) }), {
  params: { [zlib.constants.BROTLI_PARAM_LGWIN]: 22 },
});
fs.writeFileSync(OUTPUT, `${JSON.stringify({
  about: 'Type definitions of the approved packages, with their licenses. Written by backend/sandbox/type-library.cjs; do not edit.',
  packages: sorted(versions),
  archive: archive.toString('base64'),
}, null, 1)}\n`);
console.log(`${Object.keys(files).length} files from ${Object.keys(versions).length} packages, ${Math.round(fs.statSync(OUTPUT).size / 1000)} kB`);
