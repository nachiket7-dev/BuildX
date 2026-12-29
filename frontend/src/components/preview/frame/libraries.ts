import React from 'react';
import { iconsOf } from './icons';
import own from './copies.json';
import { addScript, addStylesheet, firstOf } from './network';

/**
 * The libraries that a project uses, loaded when it does. Common ones are our own copies, which
 * `scripts/sync-preview-runtime.mjs` makes from the versions that BuildX itself uses. All others come
 * from esm.sh. They all get the one React of the frame through the import map of the page.
 */

type Library = Record<string, unknown>;
type Loaded = { library: Library } | { problem: string };

const COPIES = '/preview-runtime/libraries';
const nameOfCopy = (name: string) => name.replace(/^@/, '').replace(/\W/g, '-');

/** For the import map of the page: where our own copies are. */
export const addressesOfCopies = (origin: string): Record<string, string> =>
  Object.fromEntries(['react', 'react-dom', 'react/jsx-runtime', ...own].map((name) => [name, `${origin}${COPIES}/${nameOfCopy(name)}.js`]));

/** The version of a package, if `package.json` names a plain one such as "^1.2.3". */
const plainVersion = (version = '') => /^[\^~]?\d[\w.+-]*$/.exec(version)?.[0];

/** The icons of Lucide are one file for browsers. */
export function addressesOfIcons(version?: string): string[] {
  const file = `lucide-react@${plainVersion(version) ?? '0.300.0'}/dist/umd/lucide-react.min.js`;
  return [`https://unpkg.com/${file}`, `https://cdn.jsdelivr.net/npm/${file}`];
}

/** "@scope/name/part" is a part of the package "@scope/name". */
export const packageOf = (name: string) => /^(?:@[^/]+\/)?[^/]+/.exec(name)?.[0] ?? name;

function addressesOf(name: string, versions: Record<string, string>): string[] {
  const base = packageOf(name);
  const version = plainVersion(versions[base]);
  const address = `https://esm.sh/${base}${version ? `@${version}` : ''}${name.slice(base.length)}`;
  if (name.endsWith('.css')) return [address, `${address}?again`];
  // Additions to a library of ours have to use the same copy of it.
  const shared = `external=${['react', 'react-dom', ...own.filter((copy) => base.startsWith(copy))].join(',')}`;
  // The first request for a rare version can fail while it is made there. The second then works.
  return [...(own.includes(name) ? [name] : []), `${address}?${shared}`, `${address}?${shared}&again`];
}

async function load(name: string, versions: Record<string, string>): Promise<Library> {
  if (name === 'lucide-react') {
    const page = window as unknown as { react: unknown; LucideReact?: Library };
    page.react = React;
    await firstOf(addressesOfIcons(versions[name]), (address) => addScript(address, 'anonymous'));
    return iconsOf(page.LucideReact ?? {});
  }
  if (name.endsWith('.css')) {
    await firstOf(addressesOf(name, versions), addStylesheet);
    return {};
  }
  const library = await firstOf(addressesOf(name, versions), (address) => import(/* @vite-ignore */ address));
  // Its usual way to the network goes around the server in the preview.
  if (name === 'axios') Object.assign(library.default.defaults, { adapter: 'fetch', withXSRFToken: false });
  // Compiled code asks modules whether they have a default export of their own.
  return { __esModule: true, ...library };
}

const loading = new Map<string, Promise<Loaded>>();

/** Loads these libraries, each of them once. One that cannot be loaded does not stop the others. */
export async function loadLibraries(names: string[], versions: Record<string, string>): Promise<Map<string, Loaded>> {
  const all = names.map(async (name): Promise<[string, Loaded]> => {
    const started = loading.get(name) ?? load(name, versions).then(
      (library) => ({ library }),
      (error: Error) => {
        // Another try is possible after the next change.
        loading.delete(name);
        return { problem: error.message };
      },
    );
    loading.set(name, started);
    return [name, await started];
  });
  return new Map(await Promise.all(all));
}

/** Takes the place of something that is missing, so that the rest of the page still appears. */
export function missingModule(name: string, notice: string): Library {
  const Missing = () => React.createElement('div', { className: 'm-2 rounded-lg border border-current p-3 text-sm opacity-60' }, notice);
  return new Proxy({ __esModule: true, default: Missing } as Library, {
    get(module, part) {
      if (part in module || typeof part !== 'string') return module[part as string];
      if (/^[A-Z]/.test(part)) return Missing;
      return () => { throw new Error(`${notice} "${part}" of ${name} is needed here.`); };
    },
  });
}
