import type { Blueprint } from '../types';
import { inputColumns, INTERNAL, isOptional, ownership, peopleTable, scoreColumn, tableFor, targetOf, type AppTable } from './tables';
import { camel, key, overlap, pascal, singularWords, toIdentifier, unique, words } from './words';

/** The functions between the two halves of an app: each address of its server is one. */

export type EndpointKind = 'list' | 'item' | 'create' | 'update' | 'remove' | 'other';

export interface AppEndpoint {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  params: string[];
  /** The first part of the path, which has a file of its own on the server. */
  resource: string;
  kind: EndpointKind;
  /** The function on both sides, such as "listHikes". */
  fn: string;
  table?: AppTable;
  /** For rows inside another row, such as the photos of a hike. */
  parent?: AppTable;
  /** Reads or changes the signed-in person themselves. */
  self: boolean;
  /** PATCH next to PUT for the same thing: a second address of the same function. */
  repeats?: boolean;
  /** PUT without any POST: it also makes the row when there is none with this id. */
  creates?: boolean;
  /** Names of the types it takes and returns. */
  input?: string;
  partialInput?: boolean;
  output: string;
  auth: boolean;
  description: string;
}

const SELF = /^(me|profile|account)$/;
export const SIGN_IN = /^(log|sign)-?in$|^session$/i;
export const SIGN_UP = /^sign-?up$|^register$|^registration$/i;
/** Ways to pick from a list, which give rows of the same kind. */
const SELECTIONS = /^(recent|latest|popular|trending|featured|top|new|mine|my|all|active|archived|upcoming|nearby|search|public|favou?rites|saved|today|overdue|recommended|suggested)$/;
const ACTIONS = /^(accept|activate|add|approve|archive|assign|book|cancel|checkout|claim|close|complete|confirm|convert|decline|disable|duplicate|enable|export|finish|follow|generate|import|invite|join|leave|like|merge|pause|pay|pin|publish|read|refund|reject|remove|renew|reopen|reorder|reset|resolve|restore|resume|return|review|save|schedule|send|share|skip|start|stop|submit|sync|toggle|transfer|unarchive|unfollow|unlike|unpublish|unsave|update|upload|verify|vote)$/;

/** Compares people or games by a number, without a table of its own. */
const RANKING = /^(leader-?boards?|rankings?|score-?boards?|high-?scores|standings|top-(users|players|people|members))$/i;

function normalPath(raw: string): string {
  const parts = raw.trim().split(/[?#]/)[0].split('/').filter(Boolean).map((part) => {
    const [, param] = /^[:{[<]+\.*([\w-]+)[}\]>]*$/.exec(part) ?? [];
    return param ? `:${toIdentifier(param, 'id')}` : part;
  });
  return `/${(parts[0]?.toLowerCase() === 'api' ? parts : ['api', ...parts]).join('/')}`;
}

function planEndpoints(bp: Blueprint, tables: AppTable[]): AppEndpoint[] {
  const functions = new Set(['signIn', 'signUp', 'signOut']);
  const types = new Set(tables.flatMap(({ type }) => [type, `${type}Input`, `${type}Details`]));
  const known = new Set<string>();
  const endpoints: AppEndpoint[] = [];
  for (const { method, path: raw, auth, description } of bp.endpoints) {
    const path = normalPath(raw);
    const parts = path.split('/').slice(2).filter((part, index) => index > 0 || !/^v\d+$/.test(part));
    if (!parts.length || parts[0].startsWith(':') || known.has(`${method} ${path}`)) continue;
    known.add(`${method} ${path}`);

    const named = parts.filter((part) => !part.startsWith(':'));
    const last = parts[parts.length - 1];
    const [resource] = parts;
    const self = SELF.test(resource) || (resource === 'users' && parts[1] === 'me') || (resource === 'auth' && parts[1] === 'me');
    const own = parts.slice(resource === 'users' || resource === 'auth' ? (self ? 2 : 1) : 1);
    const ranked = () => (RANKING.test(resource) ? [peopleTable(tables), ...tables].find((table) => table && scoreColumn(table)) : undefined);
    const root = resource === 'auth' && !self ? undefined : self ? peopleTable(tables) : tableFor(resource, tables) ?? ranked();
    const nested = parts.length >= 3 && parts[1].startsWith(':') && !parts[2].startsWith(':') && root ? tableFor(parts[2], tables, root) : undefined;
    const wholeRow = own.length === 1 && own[0].startsWith(':');

    let kind: EndpointKind = 'other';
    let table = root;
    let parent: AppTable | undefined;
    if (self) {
      if (!own.length && table) kind = method === 'GET' ? 'item' : method === 'PUT' || method === 'PATCH' ? 'update' : 'other';
    } else if (table && (parts.length === 1 || (method === 'GET' && parts.length === 2 && SELECTIONS.test(last)))) {
      kind = method === 'GET' ? 'list' : method === 'POST' ? 'create' : 'other';
    } else if (table && wholeRow) {
      kind = method === 'GET' ? 'item' : method === 'DELETE' ? 'remove' : method === 'POST' ? 'other' : 'update';
    } else if (nested && nested !== root && parts.length <= 4) {
      parent = root;
      table = nested;
      kind = parts.length === 3
        ? method === 'GET' ? 'list' : method === 'POST' ? 'create' : 'other'
        : method === 'GET' ? 'item' : method === 'DELETE' ? 'remove' : method === 'POST' ? 'other' : 'update';
    }
    if (kind === 'other') [table, parent] = [root, undefined];
    const twin = kind === 'update' && endpoints.find((endpoint) => endpoint.path === path && endpoint.kind === 'update');
    if (twin) {
      endpoints.push({ ...twin, method, repeats: true });
      continue;
    }

    // "photos" of "hikes" are HikePhotos, whatever their table is called.
    const noun = parent ? [...singularWords(words(resource)), ...words(parts[2])] : self ? ['me'] : named.flatMap(words);
    const one = pascal(self ? noun : singularWords(noun));
    const verbs = { list: 'list', item: 'get', create: 'create', update: 'update', remove: 'delete', other: '' };
    let name = `${verbs[kind]}${kind === 'list' ? pascal(noun) : one}`;
    if (kind === 'other') {
      const before = named.slice(0, -1).flatMap((part) => singularWords(words(part)));
      name = method === 'GET' ? `get${pascal(named.flatMap(words))}`
        : named.length > 1 && ACTIONS.test(words(last)[0] ?? '') ? camel(pascal([...words(last), ...before]))
          : `${{ POST: 'create', PUT: 'update', PATCH: 'change', DELETE: 'delete' }[method]}${pascal([...before, ...words(named[named.length - 1])])}`;
    }
    const fn = unique(name, functions);
    const row = table?.type;
    const changesRow = kind === 'other' && method !== 'GET' && method !== 'DELETE' && row && parts[1]?.startsWith(':') && !self;
    const ownType = kind === 'other' ? unique(pascal(words(fn)).replace(/^Get(?=.)/, ''), types) : '';
    endpoints.push({
      method,
      path,
      params: parts.filter((part) => part.startsWith(':')).map((part) => part.slice(1)),
      resource,
      kind,
      fn,
      ...(table ? { table } : {}),
      ...(parent ? { parent } : {}),
      self,
      ...(kind === 'create' || kind === 'update' ? { input: `${row}Input`, partialInput: kind === 'update' }
        : kind === 'other' && method !== 'GET' && method !== 'DELETE' ? { input: `${ownType}Input` } : {}),
      output: kind === 'list' ? `${row}[]`
        : kind === 'item' && !self ? `${row}Details`
          : kind === 'remove' || (kind === 'other' && method === 'DELETE') ? 'void'
            : kind !== 'other' || changesRow ? row!
              : method === 'GET' ? ownType : `${ownType}Result`,
      auth: Boolean(auth) || self,
      description: description.replace(/\s+/g, ' ').trim(),
    });
  }
  for (const endpoint of endpoints) {
    if (endpoint.kind === 'update' && endpoint.method === 'PUT' && !endpoint.self && !endpoints.some((other) => other.kind === 'create' && other.table === endpoint.table)) {
      endpoint.creates = true;
    }
  }
  return endpoints;
}

export const isAuthPath = (endpoint: AppEndpoint, name: RegExp) =>
  endpoint.method === 'POST' && name.test(endpoint.path.split('/').pop()!);

// ─── What the blueprint forgot ─────────────────────────────

/** What is left of the name of a page is what it is about: "Client Management" is about clients. */
export const PAGE_WORDS = /\b(a|an|the|my|our|your|all|new|add|create|edit|update|manage|management|manager|admin|browse|search|view|list|listing|lists|table|details?|history|form|page|screen|overview|tracking|tracker|selection|catalog(ue)?|directory|library|board)\b/gi;

/** Whether everything else in the app says that people have to be signed in for these rows. */
const needsSignIn = (table: AppTable, tables: AppTable[], known: AppEndpoint[]) => {
  const own = known.filter((endpoint) => endpoint.table === table);
  const others = own.length ? own : known.filter((endpoint) => endpoint.resource !== 'auth' || endpoint.self);
  return Boolean(ownership(table, tables)) || (others.length > 0 && others.every((endpoint) => endpoint.auth));
};
const addressOf = (table: AppTable, known: AppEndpoint[]) => `/api/${known.find((endpoint) => endpoint.table === table && !endpoint.parent && !endpoint.self)?.resource ?? words(table.name).join('-')}`;

/**
 * Functions that a page clearly needs although no endpoint is there for them, such as the list of
 * clients behind "Client Management". Nobody gets to change what is not theirs this way: without an
 * owner, rows can only be read.
 */
function forgottenForPages(bp: Blueprint, tables: AppTable[], known: AppEndpoint[]): Blueprint['endpoints'] {
  const added: Blueprint['endpoints'] = [];
  for (const { name, components: about, path: address = '' } of bp.screens) {
    const topic = words(name.replace(PAGE_WORDS, ' '));
    const named = (parts: string[]) => (parts.length ? tables.find((item) => key(item.name) === singularWords(parts).join('')) : undefined);
    // "High Scores" are scores.
    const table = named(topic) ?? named(topic.slice(-1));
    if (!table || table.owner === 'id' || INTERNAL.test(table.name)) continue;
    const endpoints = known.filter((endpoint) => endpoint.table === table && !endpoint.parent && endpoint.kind !== 'other');
    const path = addressOf(table, endpoints);
    const [one, many] = [words(table.type).join(' '), words(table.name).join(' ')];
    const auth = needsSignIn(table, tables, known);
    const need = (kind: EndpointKind, method: Blueprint['endpoints'][number]['method'], address: string, description: string) => {
      if (endpoints.some((endpoint) => endpoint.kind === kind) || added.some((other) => other.method === method && other.path === address)) return;
      added.push({ method, path: address, description, auth });
    };
    // "Add to cart" is not about a new product, and neither are the new arrivals.
    const text = `${name} ${about}`.replace(/\badd(ing)? (\w+ )?to\b|\bnew (arrivals?|releases?|in|this|today)\b/gi, ' ');
    if (/\bdetails?\b/i.test(name) || /\/[:[{]/.test(address)) need('item', 'GET', `${path}/:id`, `Get one of the ${many}`);
    else if (!/\bform\b|^(new|add|create|edit)\b/i.test(name)) need('list', 'GET', path, `List ${many}`);
    if (!ownership(table, tables)) continue;
    const manages = /\bmanag(e|ement|er)\b/i.test(name);
    if (manages || /\b(add|create|new)\b/i.test(text)) need('create', 'POST', path, `Add a ${one}`);
    if (manages || /\b(edit|update)\b/i.test(text)) need('update', 'PUT', `${path}/:id`, `Change a ${one}`);
    if (manages || /\b(delete|remove)\b/i.test(text)) need('remove', 'DELETE', `${path}/:id`, `Delete a ${one}`);
  }
  return added;
}

/** Lists that a form has to offer, such as the kinds of appointments for a new appointment. */
function forgottenForForms(tables: AppTable[], known: AppEndpoint[]): Blueprint['endpoints'] {
  const added = new Map<AppTable, Blueprint['endpoints'][number]>();
  for (const endpoint of known) {
    if (!endpoint.table || (endpoint.kind !== 'create' && endpoint.kind !== 'update')) continue;
    for (const column of inputColumns(endpoint.table, endpoint)) {
      const target = targetOf(column, tables);
      if (!target || target === endpoint.table || isOptional(column) || target.owner === 'id' || INTERNAL.test(target.name) || added.has(target)) continue;
      if (known.some((other) => other.kind === 'list' && other.table === target && !other.params.length)) continue;
      added.set(target, { method: 'GET', path: addressOf(target, known), description: `List ${words(target.name).join(' ')}`, auth: needsSignIn(target, tables, known) });
    }
  }
  return [...added.values()];
}

/** All functions of an app: those of the blueprint, and the ones that it forgot. */
export function completeEndpoints(bp: Blueprint, tables: AppTable[]): AppEndpoint[] {
  let known = planEndpoints(bp, tables);
  let all = bp.endpoints;
  for (const forgotten of [forgottenForPages.bind(null, bp), forgottenForForms]) {
    const missing = forgotten(tables, known);
    if (!missing.length) continue;
    all = [...all, ...missing];
    known = planEndpoints({ ...bp, endpoints: all }, tables);
  }
  return known;
}

// ─── What belongs together ─────────────────────────────────

/** The endpoints that a screen most likely needs, best first. */
export function rankEndpoints(screen: { name: string; about: string; route: string }, endpoints: AppEndpoint[], bp: Blueprint): AppEndpoint[] {
  const tasks = bp.tasks ?? [];
  const building = tasks.filter((task) => task.screenRefs?.includes(screen.name));
  const before = new Set(building.flatMap((task) => task.dependencies));
  const named = new Set([...building, ...tasks.filter((task) => before.has(task.id))].flatMap((task) => task.endpointRefs ?? []));
  const [topic] = screen.route.split('/').filter((part) => part && !part.startsWith(':'));
  const text = `${screen.name} ${screen.about}`;
  const score = (endpoint: AppEndpoint) =>
    (endpoint.resource === topic || (endpoint.self && /^(me|(my-?)?(profile|account))$/.test(topic ?? '')) ? 4 : 0)
    + (named.has(`${endpoint.method} ${endpoint.path}`) ? 2 : 0)
    + Math.min(2, overlap(screen.name, endpoint.path))
    + Math.min(3, overlap(text, `${endpoint.path} ${endpoint.description}`));
  return endpoints
    .map((endpoint) => ({ endpoint, score: score(endpoint) }))
    .filter((item) => item.score > 1 && !item.endpoint.repeats)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.endpoint);
}
