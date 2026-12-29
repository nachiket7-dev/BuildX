/**
 * Runs the server half of a generated app inside the preview. The app's own routes and services
 * answer the requests of its pages; only storage and sign-in are replaced, because the preview has
 * no database and no secrets. Everything is forgotten when the preview is reloaded.
 */

import { signColor } from '../../../lib/signs';
import { auth, forgetPeople, NAMES, PASS, PERSON, tokenOf, whoIsIn } from './people';
import { forgetPlace, insideApp } from './router';
import { answerFreely, withData } from './standIn';

export type Row = Record<string, unknown>;

/** The app in the frame: its files by path, and what a file exports. */
export interface App {
  files: Record<string, string>;
  // Generated code can export anything.
  load: (path: string) => any;
  /** Shows an error in the server code to the person and the agent. */
  report: (error: unknown) => void;
  /** The server was made from the plan, because the project shows none of its own. */
  standIn?: boolean;
}

/** Whether the project is an app of the current engine, whose two halves are written for each other. */
export const isWholeApp = (files: Record<string, string>) => 'backend/src/contract.ts' in files;

// ─── In place of runtime/repository.ts ─────────────────────

/** `place` says which rows are newer where they have no date for that. */
let stores = new Map<string, Map<string, { owner: string; data: Row; place: number }>>();
/** Example rows come after those that somebody made here, in the order of their file. */
let isFilling = false;
let made = 0;
const storeOf = (resource: string) => stores.get(resource) ?? stores.set(resource, new Map()).get(resource)!;
/** Rows come back the way a database returns them, and changing them does not change what is stored. */
const copy = (row: Row): Row => JSON.parse(JSON.stringify(row));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const madeAt = ({ data }: { data: Row }) => String(data.created_at ?? data.createdAt ?? '');

export const repository = {
  async list(resource: string, owner: string | null, id?: string) {
    return [...storeOf(resource).values()].filter((row) => (owner === null || row.owner === owner) && (!id || row.data.id === id)).map((row) => copy(row.data));
  },
  async find(resource: string, where: Row = {}) {
    return [...storeOf(resource).values()]
      .filter(({ data }) => Object.entries(where).every(([key, value]) => same(data[key], value)))
      .sort((a, b) => madeAt(b).localeCompare(madeAt(a)) || b.place - a.place)
      .slice(0, 1000)
      .map(({ data }) => copy(data));
  },
  async insert(resource: string, owner: string, data: Row) {
    const key = `${owner}|${data.id}`;
    if (storeOf(resource).has(key)) throw Object.assign(new Error('This entry already exists.'), { code: '23505' });
    storeOf(resource).set(key, { owner, data: copy(data), place: ++made * (isFilling ? -1 : 1) });
    return data;
  },
  async update(resource: string, owner: string, id: string, data: Row) {
    const row = storeOf(resource).get(`${owner}|${id}`);
    if (!row) return undefined;
    row.data = { ...row.data, ...copy(data), id };
    return copy(row.data);
  },
  async remove(resource: string, owner: string, id: string) {
    const row = storeOf(resource).get(`${owner}|${id}`);
    storeOf(resource).delete(`${owner}|${id}`);
    return row?.data;
  },
};

// ─── People ────────────────────────────────────────────────

/** Files of the server that need more than a browser has, and what the preview has instead. */
export const replacements: Record<string, unknown> = {
  'backend/src/runtime/repository.ts': repository,
  'backend/src/runtime/auth.ts': auth,
};

/** Lets the app start as if someone had just signed in, so that the preview does not open on its sign-in page. */
export function begin(files: Record<string, string>): void {
  const key = /^const KEY = "([^"]+)";$/m.exec(files['src/lib/session.ts'] ?? '')?.[1];
  if (isWholeApp(files) && key) window.localStorage.setItem(key, tokenOf(PERSON.id));
}

/** The website of a NextAuth app tells its server who is signed in. The app itself does not. */
function passFromWebsite({ files }: App): string | undefined {
  const person = whoIsIn();
  return person && /next-auth/.test(files['src/proxy.ts'] ?? '') ? `Bearer ${tokenOf(person.id)}` : undefined;
}

// ─── Example rows ──────────────────────────────────────────

const EXAMPLES = 'backend/examples.json';
const TABLES = 'backend/src/runtime/tables.ts';
const PEOPLE = 'backend/src/runtime/people.ts';

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

/** A day counted from today, where the person is, or a time on that day. */
function inDays(days: number, time?: string): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  if (time) {
    const [hour, minute] = time.split(':').map(Number);
    date.setHours(hour, minute, 0, 0);
    return date.toISOString();
  }
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

const pictureOf = (sign: string) => `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="${signColor(sign)}"/><text x="200" y="158" font-size="120" text-anchor="middle" dominant-baseline="central">${sign}</text></svg>`)}`;

/** Example rows count their dates from now, and have one character for a picture. */
function realValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(realValue);
  const [, unit, amount, time, picture] = /^(?:(today|now)([+-]\d+)(?:h|T(\d\d:\d\d))?|picture:([^<&]+))$/.exec(typeof value === 'string' ? value : '') ?? [];
  if (picture) return pictureOf(picture);
  if (unit) return unit === 'today' ? inDays(Number(amount), time) : inHours(Number(amount));
  return value;
}

async function fill({ files, load, report }: App): Promise<void> {
  const { tables } = TABLES in files ? load(TABLES) : { tables: {} };
  try {
    const examples: Record<string, Row[]> = EXAMPLES in files ? load(EXAMPLES) : {};
    for (const [name, rows] of Object.entries(examples)) {
      for (const row of rows) await tables[name]?.create(Object.fromEntries(Object.entries(row).map(([key, value]) => [key, realValue(value)])));
    }
  } catch (error) {
    // The app works without them.
    report(error);
  }
  // Makes the person's own row if the examples have none, so that their profile is not empty.
  if (PEOPLE in files) await load(PEOPLE).personOf(PERSON.id, { ...NAMES, email: PERSON.email });
}

let filled: { examples: string | undefined; done: Promise<void> } | undefined;

/** Fills the tables before the first request, and again when the examples have changed. */
function prepare(app: App): Promise<void> {
  const examples = app.files[EXAMPLES];
  if (!filled || filled.examples !== examples) {
    stores = new Map();
    isFilling = true;
    filled = { examples, done: fill(app).finally(() => { isFilling = false; }) };
  }
  return filled.done;
}

// ─── Requests ──────────────────────────────────────────────

interface Route { method: string; path: string; run: (request: unknown) => Promise<unknown> }

/** The routes that the server of the app has: those that its main file uses. */
function routesOf({ files, load }: App): Route[] {
  const used = [...(files['backend/src/app.ts'] ?? '').matchAll(/from\s+['"]\.\/(routes\/[^'"]+?)(?:\.[jt]s)?['"]/g)].map(([, name]) => `backend/src/${name}.ts`);
  const paths = used.length ? used : Object.keys(files).filter((path) => /^backend\/src\/routes\/[^/]+\.ts$/.test(path));
  return paths.flatMap((path) => load(path).routes ?? []);
}

function findRoute(routes: Route[], method: string, address: string) {
  const parts = address.split('/');
  let best: { route: Route; params: Record<string, string> } | undefined;
  for (const route of routes) {
    const wanted = route.path.split('/');
    if (route.method !== method || wanted.length !== parts.length) continue;
    if (!wanted.every((part, index) => (part.startsWith(':') ? parts[index] : part === parts[index]))) continue;
    const params = Object.fromEntries(wanted.flatMap((part, index) => (part.startsWith(':') ? [[part.slice(1), decodeURIComponent(parts[index])]] : [])));
    // /api/items/recent before /api/items/:id
    if (!best || Object.keys(params).length < Object.keys(best.params).length) best = { route, params };
  }
  return best;
}

type Answer = { status: number; body?: unknown };

/**
 * Pages of older projects were not written for this server: their addresses and fields only
 * resemble those of the plan. So they get an answer in every case.
 */
const isLenient = ({ files, standIn }: App) => Boolean(standIn) && !/x-today/i.test(files['src/lib/api.ts'] ?? '');

async function answer(app: App, method: string, address: string, body: unknown, headers: Headers): Promise<Answer> {
  const [path, search] = address.split('?');
  const query = Object.fromEntries(new URLSearchParams(search));
  const lenient = isLenient(app);
  try {
    await prepare(app);
    const found = findRoute(routesOf(app), method, lenient ? path.replace(/^(?:\/api)?(?:\/v\d+)?(?=\/)/, '/api') : path);
    if (found) {
      let failure: unknown;
      const run = async (request: unknown) => {
        try {
          return await found.route.run(request);
        } catch (error) {
          failure = error;
          throw error;
        }
      };
      const result: Answer = await app.load('backend/src/runtime/handler.ts').respond({ ...found.route, run }, {
        params: found.params,
        query,
        body,
        authorization: lenient ? PASS : headers.get('authorization') ?? passFromWebsite(app),
        today: headers.get('x-today'),
      });
      // People only hear that something went wrong. Here, the reason counts.
      if (result.status === 500 && failure && !lenient) app.report(failure);
      if (!lenient || result.status < 400) return result;
    }
    return lenient ? await answerFreely(app, method, path, query, body) : { status: 404, body: { error: 'This address does not exist.' } };
  } catch (error) {
    app.report(error);
    return { status: 500, body: { error: 'The server of this app stopped with an error.' } };
  }
}

/** Where the server of an app runs while it is being developed. */
const AT_HOME = /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[\w.-]*\bexample\.(?:com|org))(?::\d+)?(?=\/|$)/i;

/** The address inside the app that a request is for, or null when it is for someone else. */
function addressFor(app: App, input: RequestInfo | URL): string | null {
  const asked = typeof input === 'string' ? input : 'url' in input ? input.url : input.href;
  const whole = asked.replace(AT_HOME, '').replace(window.location.origin === 'null' ? ownSite() : window.location.origin, '') || '/';
  const inside = insideApp(whole);
  if (inside === null || inside.startsWith('/api/')) return inside;
  // Everything without an ending is a question to the server, too. Files are not.
  return isLenient(app) && !/\.\w+(?:\?|$)/.test(inside) ? inside : null;
}

/** A frame without an origin still counts its addresses from the page around it. */
const ownSite = () => new URL('/', document.baseURI).origin;

/** Answers a request of the app to its own server, or returns null when it is for someone else. */
export function request(app: App, input: RequestInfo | URL, init: RequestInit = {}, log: (line: string) => void = () => {}): Promise<Response> | null {
  if (!isWholeApp(app.files)) return null;
  const address = addressFor(app, input);
  if (address === null) return null;
  const asked = input instanceof Request ? input : undefined;
  const method = (init.method ?? asked?.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers ?? asked?.headers);
  const startedAt = Date.now();
  return (async () => {
    const sent = init.body ?? (method === 'GET' ? undefined : await asked?.text());
    const { status, body } = await answer(app, method, address, bodyOf(sent), headers);
    log(`${method} ${address} → ${status} (${Date.now() - startedAt}ms)`);
    const response = new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (isLenient(app)) Object.defineProperty(response, 'json', { value: async () => withData(body) });
    return response;
  })();
}

function bodyOf(sent: unknown): unknown {
  if (sent instanceof FormData || sent instanceof URLSearchParams) return Object.fromEntries(sent as never);
  if (typeof sent !== 'string' || !sent) return undefined;
  try {
    return JSON.parse(sent);
  } catch {
    return undefined;
  }
}

/** Forgets everything that was done in the app, and begins again. */
export function startOver(files: Record<string, string>): void {
  forgetPlace();
  filled = undefined;
  forgetPeople();
  window.localStorage.clear();
  window.sessionStorage.clear();
  begin(files);
}
