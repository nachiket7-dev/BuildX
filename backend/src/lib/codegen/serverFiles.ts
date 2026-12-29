import { generatedAuth, generatedRepository } from '../scaffoldRuntime';
import type { Blueprint } from '../types';
import { allowedValues, peopleTable, toIdentifier, words, type AppColumn, type AppEndpoint, type AppPlan, type AppTable } from './appPlan';
import { member, property, quote } from './codeStrings';
import { contractFile, profileColumns, type Contract } from './contract';
import { fileOf, purpose, resourcesOf, routesPath, serviceFile, servicePath } from './services';

/**
 * The server of an app. Everything here is complete and compiles: storage, sign-in, checking of
 * input and who may see what. The AI only writes what a blueprint describes beyond that.
 */

/** The file with the function for the row of a signed-in person. Only apps that keep something about people have it. */
export const PEOPLE_PATH = 'backend/src/runtime/people.ts';

/** What a request brings, and which routes there are, in an app where people sign in. */
const REQUEST = `/** What a function of the API gets to know about a request. */
export interface ApiRequest {
  /** The variable parts of the address, such as the id in /api/items/:id. */
  params: Record<string, string>;
  /** What follows the question mark of the address. */
  query: Record<string, string>;
  /** What was sent. It has to be checked before it is used. */
  body: unknown;
  /** The day where the person is, such as 2026-05-03. On the server it may be another one already. */
  today: string;
  /** Who is signed in. */
  user: { id: string };
}

/** A request that people without an account can make, too. */
export type PublicRequest = Omit<ApiRequest, 'user'> & { user: { id: string } | null };

export type Route = { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string } & (
  | { auth: true; run: (request: ApiRequest) => Promise<unknown> }
  | { auth: false; run: (request: PublicRequest) => Promise<unknown> }
);
`;

/** The same for an app without accounts. */
const REQUEST_OF_ANYONE = REQUEST
  .replace('ApiRequest {', 'PublicRequest {')
  .replace("/** Who is signed in. */\n  user: { id: string };", '/** Nobody can sign in to this app, so this is always null. */\n  user: { id: string } | null;')
  .replace(/\n\/\*\* A request that people without[\s\S]*$/, `
export type Route = { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string; auth: false; run: (request: PublicRequest) => Promise<unknown> };
`);

const userOf = (welcome: boolean) => `
/** Who sent a request, if someone is signed in. */
async function userOf(authorization: string | undefined): Promise<{ id: string } | null> {
  if (!authorization) return null;
  const id = await authenticate(authorization).catch((error: unknown) => {
    if (error instanceof NotSetUp) throw error;
    return null;
  });
${welcome ? '  if (id) await welcome(id, authorization);\n' : ''}  return id ? { id } : null;
}
`;

/** `welcome` says that a service signs people in, so the app first hears of them from a request. */
const handlerFile = (accounts: boolean, welcome: boolean) => `import { ZodError, type ZodIssue } from 'zod';
${accounts ? "import { authenticate, NotSetUp } from './auth';\n" : ''}${welcome ? "import { welcome } from './people';\n" : ''}
${accounts ? REQUEST : REQUEST_OF_ANYONE}
/** Any answer but success. People see its message. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const texts = (values: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(values ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));

/** What is wrong with a field, in words for the person who filled it in. */
function explain({ path, message }: ZodIssue): string {
  const field = path.join(' ').replace(/_/g, ' ');
  if (!field) return message;
  const name = field.charAt(0).toUpperCase() + field.slice(1);
  return message === 'Required' ? \`\${name} is missing.\` : \`\${name}: \${message}\`;
}

/** The day that the app says it is where the person is, if that can be true anywhere right now. */
function dayOf(said: unknown): string {
  const [before, now, after] = [-1, 0, 1].map((days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10));
  return said === before || said === after ? said : now;
}
${accounts ? userOf(welcome) : ''}
/** Runs the function of a route and turns what it returns or throws into an answer. */
export async function respond(
  route: Route,
  request: { params: unknown; query: unknown; body: unknown; ${accounts ? 'authorization?: string; ' : ''}today?: unknown },
): Promise<{ status: number; body?: unknown }> {
  const input = { params: texts(request.params), query: texts(request.query), body: request.body, today: dayOf(request.today) };
  try {
${accounts ? `    const user = await userOf(request.authorization);
    if (route.auth && !user) throw new ApiError(401, 'Please sign in to continue.');
    const result = route.auth ? await route.run({ ...input, user: user! }) : await route.run({ ...input, user });` : '    const result = await route.run({ ...input, user: null });'}
    return result === undefined ? { status: 204 } : { status: route.method === 'POST' ? 201 : 200, body: result };
  } catch (error) {
    if (error instanceof ApiError) return { status: error.status, body: { error: error.message } };
    if (error instanceof ZodError) return { status: 400, body: { error: explain(error.issues[0]) } };
${accounts ? '    if (error instanceof NotSetUp) return { status: 503, body: { error: error.message } };\n' : ''}    console.error(error);
    return { status: 500, body: { error: 'Something went wrong on the server. Please try again.' } };
  }
}
`;

const FIELDS = `import { z } from 'zod';

const INVALID = 'Please enter a date.';

/** A day, such as 2026-05-03. */
export const day = z.string().regex(/^\\d{4}-\\d{2}-\\d{2}/, INVALID).transform((value) => value.slice(0, 10));

/** A date with its time, stored as text like 2026-05-03T14:30:00.000Z. */
export const moment = z.string().refine((value) => !Number.isNaN(Date.parse(value)), INVALID).transform((value) => new Date(value).toISOString());

/** A time, such as 14:30. */
export const time = z.string().regex(/^\\d{2}:\\d{2}/, 'Please enter a time.').transform((value) => value.slice(0, 5));
`;

const TABLE_TYPE = `/** What can be done with the rows of a table. \`Preset\` are the columns that a new row does not have to name. */
export interface Table<Row extends { id: string }, Preset extends keyof Row = never> {
  /** Rows with these values, the newest first and 1000 at most. */
  list(where?: Partial<Row>): Promise<Row[]>;
  get(id: string): Promise<Row | undefined>;
  create(values: Omit<Row, 'id' | Preset> & Partial<Pick<Row, Preset | 'id'>>): Promise<Row>;
  /** Changes these values and leaves the others as they are. */
  update(id: string, changes: Partial<Omit<Row, 'id'>>): Promise<Row>;
  remove(id: string): Promise<void>;
}`;

/** The present, in the form that a column has. */
const NOW = { day: 'now().slice(0, 10)', moment: 'now()', time: 'now().slice(11, 16)' };
const presetColumns = (table: AppTable) => table.columns.filter((column) => column.name !== 'id' && (column.nullable || column.fallback !== undefined));

/** The choices of every column that has some, in the order of the blueprint. Two tables may both have a "status". */
function choicesOf(tables: AppTable[]): string {
  const choices = new Map<string, string[]>();
  for (const column of tables.flatMap((table) => table.columns)) {
    const allowed = allowedValues(column);
    if (allowed.length > 1) choices.set(column.name, [...new Set([...(choices.get(column.name) ?? []), ...allowed])]);
  }
  const lines = [...choices].map(([name, values]) => `  ${property(name)}: [${values.map((value) => quote(value)).join(', ')}],\n`);
  return lines.length ? `{\n${lines.join('')}}` : '{}';
}

function tablesFile(plan: AppPlan): string {
  const entry = (table: AppTable) => {
    const preset = presetColumns(table);
    const values = preset.map((column) => `${property(column.name)}: ${column.fallback === 'now' ? NOW[column.date ?? 'moment'] : column.fallback ?? 'null'}`);
    const types = [table.type, ...(preset.length ? [preset.map((column) => quote(column.name)).join(' | ')] : [])].join(', ');
    return `  ${property(table.name)}: table<${types}>(
    ${quote(table.name)},
    { ${table.columns.map((column) => `${property(column.name)}: true`).join(', ')} },
    () => (${values.length ? `{ ${values.join(', ')} }` : '{}'}),
  ),`;
  };
  return `import { randomUUID } from 'crypto';
import type { ${plan.tables.map((table) => table.type).join(', ')} } from '../contract';
import { ApiError } from './handler';
import * as repository from './repository';

${TABLE_TYPE}

/** Rows are stored for the app as a whole. Who may see or change one is decided in the services. */
const STORE = 'app';

/** Every column that is stored. Optional fields are worked out for an answer, so they are not among them. */
type Columns<Row> = { [Name in keyof Row as {} extends Pick<Row, Name> ? never : Name]: true };

let latest = 0;
/** Ids begin with the time, so that the newest rows come first even where a table has no date for that. */
function newId(): string {
  latest = Math.max(Date.now(), latest + 1);
  const time = latest.toString(16).padStart(12, '0');
  return \`\${time.slice(0, 8)}-\${time.slice(8)}-7\${randomUUID().slice(15)}\`;
}

function table<Row extends { id: string }, Preset extends keyof Row = never>(
  name: string,
  columns: Columns<Row>,
  preset: () => Pick<Row, Preset>,
): Table<Row, Preset> {
  const names = Object.keys(columns);
  const known = (values: object) =>
    Object.fromEntries(Object.entries(values).filter(([key, value]) => names.includes(key) && value !== undefined));
  return {
    async list(where = {}) {
      // A condition without a value would otherwise not count, and everything would be found.
      if (Object.values(where).includes(undefined)) return [];
      return (await repository.find(name, known(where))) as unknown as Row[];
    },
    async get(id) {
      return id ? ((await repository.list(name, STORE, id))[0] as unknown as Row | undefined) : undefined;
    },
    async create(values) {
      const row = { ...preset(), ...known(values), id: (values as { id?: string }).id ?? newId() };
      return (await repository.insert(name, STORE, row)) as unknown as Row;
    },
    async update(id, changes) {
      const row = await repository.update(name, STORE, id, known(changes));
      if (!row) throw new ApiError(404, 'This entry does not exist any more.');
      return row as unknown as Row;
    },
    async remove(id) {
      await repository.remove(name, STORE, id);
    },
  };
}
${plan.tables.some((item) => item.columns.some((column) => column.fallback === 'now')) ? '\nconst now = () => new Date().toISOString();\n' : ''}
export const tables = {
${plan.tables.map(entry).join('\n')}
};

/** Columns with choices are sorted in this order, so that "low" comes before "medium" and "high". */
const CHOICES: Record<string, string[]> = ${choicesOf(plan.tables)};

const alphabet = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const isEmpty = (value: unknown) => value === undefined || value === null || value === '';

function compare(column: string, first: unknown, second: unknown): number {
  const choices = CHOICES[column];
  if (choices) return choices.indexOf(String(first)) - choices.indexOf(String(second));
  return typeof first === 'string' ? alphabet.compare(first, String(second)) : Number(first) - Number(second);
}

/** Picks rows by what an address asks for, such as ?status=open&search=oak&sort=-created_at&limit=20. */
export function filterRows<Row extends object>(rows: Row[], query: Record<string, string>): Row[] {
  const { search, sort, limit, ...exact } = query;
  const text = (value: unknown) => String(value ?? '').toLowerCase();
  const columns = new Set(rows.flatMap((row) => Object.keys(row)));
  const value = (row: Row, column: string) => (row as Record<string, unknown>)[column];
  const found = rows.filter((row) =>
    Object.entries(exact).every(([column, wanted]) => !wanted || !columns.has(column) || text(value(row, column)) === wanted.toLowerCase())
    && (!search || Object.values(row).some((item) => typeof item === 'string' && text(item).includes(search.toLowerCase()))));
  const column = sort?.replace(/^-/, '');
  if (column && columns.has(column)) {
    const direction = sort.startsWith('-') ? -1 : 1;
    found.sort((a, b) => {
      const [first, second] = [value(a, column), value(b, column)];
      // Rows without a value come last in both directions.
      if (isEmpty(first) || isEmpty(second)) return Number(isEmpty(first)) - Number(isEmpty(second));
      return direction * compare(column, first, second);
    });
  }
  return Number(limit) > 0 ? found.slice(0, Number(limit)) : found;
}
`;
}

/** What a column of a new person holds until they say something else. */
function emptyValue(column: AppColumn): string {
  if (column.type.endsWith('[]')) return '[]';
  if (column.type === 'number') return '0';
  if (column.type === 'boolean') return 'false';
  if (column.json) return '{}';
  return column.name === 'role' ? "'user'" : "''";
}

/** What Clerk or NextAuth know about someone, and the columns that it belongs in. */
const PROFILE: [RegExp, string][] = [
  [/^(clerk|auth|external|provider)(_?user)?_?id$/i, 'id'],
  [/^e_?mail(_?address)?$/i, 'email'],
  [/^(user_?name|nick_?name|handle)$/i, 'username'],
  [/^(first|given)_?name$/i, 'firstName'],
  [/^(last|family|sur)_?name$/i, 'lastName'],
  [/^(full_?|display_?)?name$/i, 'name'],
  [/^(avatar|picture|photo|image|profile_?(picture|photo|image))(_?(url|link))?$/i, 'picture'],
];

function welcomeFunction(people: AppTable): string {
  const known = people.columns.flatMap((column) => {
    const [, value] = PROFILE.find(([name]) => column.type === 'string' && name.test(column.name)) ?? [];
    return value ? [`${property(column.name)}: ${value === 'id' ? 'id' : `profile.${value}`}`] : [];
  });
  return `
const welcomed = new Set<string>();

/** Makes the row of someone who comes for the first time, with what their account says about them. */
export async function welcome(id: string, authorization: string): Promise<void> {
  if (welcomed.has(id)) return;
  if (!(await tables${member(people.name)}.get(id))) {
${known.some((line) => line.includes('profile.')) ? '    const profile = await profileOf(authorization);\n' : ''}    await personOf(id${known.length ? `, { ${known.join(', ')} }` : ''});
  }
  welcomed.add(id);
}
`;
}

function peopleFile(people: AppTable, welcome: boolean): string {
  const needed = people.columns.filter((column) => column.name !== 'id' && !presetColumns(people).includes(column));
  const more = welcome ? welcomeFunction(people) : '';
  return `import type { ${people.type} } from '../contract';
${more.includes('profileOf(') ? "import { profileOf } from './auth';\n" : ''}import { tables } from './tables';

/** The row of a signed-in person. It is made the first time that they are seen. */
export async function personOf(id: string, known: Partial<${people.type}> = {}): Promise<${people.type}> {
  const found = await tables${member(people.name)}.get(id);
  if (found) return found;
  try {
    return await tables${member(people.name)}.create({ ${[...needed.map((column) => `${property(column.name)}: ${emptyValue(column)}${column.json ? ` as ${people.type}[${quote(column.name)}]` : ''}`), '...known', 'id'].join(', ')} });
  } catch (error) {
    // Another request may have made it at the same moment.
    const made = await tables${member(people.name)}.get(id);
    if (made) return made;
    throw error;
  }
}
${more}`;
}

// ─── Signing in, routes and app ────────────────────────────

function signInService(plan: AppPlan): string {
  const people = peopleTable(plan.tables);
  const profile = profileColumns(plan);
  return `${people ? "import { z } from 'zod';\n" : ''}import type { AppSession } from '../contract';
import { identity } from '../runtime/auth';
import { ApiError, type PublicRequest } from '../runtime/handler';
${people ? "import { personOf } from '../runtime/people';\n" : ''}
async function enter(action: '/login' | '/signup', body: unknown): Promise<AppSession> {
  const answer = await identity(action, body);
  if ('error' in answer.body) throw new ApiError(answer.status, answer.body.error ?? 'Signing in did not work.');
  return answer.body;
}

${purpose(plan.signIn!)}
export async function signIn({ body }: PublicRequest): Promise<AppSession> {
  return enter('/login', body);
}
${people ? `
const profile = z.object({${profile.length ? `\n${profile.map((column) => `  ${property(column.name)}: z.string().trim().min(1).max(200).optional(),`).join('\n')}\n` : ''}});
` : ''}
${purpose(plan.signUp!)}
export async function signUp({ body }: PublicRequest): Promise<AppSession> {
${people ? `  const known = profile.parse(body);
  const session = await enter('/signup', body);
  await personOf(session.user.id, { ...known${people.columns.some((column) => column.name === 'email') ? ', email: session.user.email' : ''} });
  return session;` : "  return enter('/signup', body);"}
}
`;
}

/** Fixed parts before variable ones: /api/items/recent has to be found before /api/items/:id. */
const routeOrder = (a: { path: string }, b: { path: string }) => {
  const [first, second] = [a.path.split('/'), b.path.split('/')];
  for (let at = 0; at < Math.min(first.length, second.length); at++) {
    const difference = Number(first[at].startsWith(':')) - Number(second[at].startsWith(':'));
    if (difference) return difference;
  }
  return 0;
};

function routesFile(resource: string, endpoints: AppEndpoint[]): string {
  return `import type { Route } from '../runtime/handler';
import * as service from '../services/${fileOf(resource)}';

export const routes: Route[] = [
${[...endpoints].sort(routeOrder).map((endpoint) => `  { method: '${endpoint.method}', path: ${quote(endpoint.path)}, auth: ${endpoint.auth}, run: service.${endpoint.fn} },`).join('\n')}
];
`;
}

function appFile(plan: AppPlan, resources: string[]): string {
  const names = new Map(resources.map((resource) => [resource, `${toIdentifier(words(resource).join('_'), 'r')}Routes`]));
  const imports = resources.map((resource) => `import { routes as ${names.get(resource)} } from './routes/${fileOf(resource)}';`);
  const list = `const routes: Route[] = [${resources.map((resource) => `...${names.get(resource)}`).join(', ')}];`;
  if (plan.fastify) {
    return `import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import Fastify from 'fastify';
${[...imports, "import { respond, type Route } from './runtime/handler';"].join('\n')}

${list}

const app = Fastify({ logger: true });

app.register(cors, { methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] });
app.register(helmet);

app.get('/health', async () => ({ status: 'ok', timestamp: new Date().toISOString() }));

for (const route of routes) {
  app.route({
    method: route.method,
    url: route.path,
    handler: async (request, reply) => {
      const { status, body } = await respond(route, {
        params: request.params,
        query: request.query,
        body: request.body,
${plan.accounts ? '        authorization: request.headers.authorization,\n' : ''}        today: request.headers['x-today'],
      });
      return reply.code(status).send(body);
    },
  });
}

app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'This address does not exist.' }));

export default app;
`;
  }
  return `import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
${[...imports, "import { respond, type Route } from './runtime/handler';"].join('\n')}

${list}

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

for (const route of routes) {
  const method = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
  app[method](route.path, async (req: Request, res: Response) => {
    const { status, body } = await respond(route, {
      params: req.params,
      query: req.query,
      body: req.body,
${plan.accounts ? '      authorization: req.headers.authorization,\n' : ''}      today: req.headers['x-today'],
    });
    if (body === undefined) res.status(status).end();
    else res.status(status).json(body);
  });
}

app.use((_req, res) => {
  res.status(404).json({ error: 'This address does not exist.' });
});

// What was sent could not be read, for example because it is too large.
app.use((error: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  res.status(error.status ?? 500).json({ error: 'The server could not read this request.' });
});

export default app;
`;
}

/** Finds rows by what they hold. The starter project alone can only list what one person stored. */
const finder = (mongo: boolean) => (mongo
  ? `export async function find(resource: string, where: Record<string, unknown> = {}) {
  await connect();
  const fields = Object.fromEntries(Object.entries(where).map(([key, value]) => ['data.' + key, { $eq: value }]));
  return (await RecordModel.find({ resource, ...fields }).sort({ 'data.created_at': -1, 'data.createdAt': -1, id: -1 }).limit(1000).lean()).map(row => row.data);
}
`
  : `export async function find(resource: string, where: Record<string, unknown> = {}) {
  await connect();
  return (await pool.query(
    \`SELECT data FROM buildx_records WHERE resource=$1 AND data @> $2::jsonb
      ORDER BY COALESCE(data->>'created_at', data->>'createdAt') DESC NULLS LAST, id DESC LIMIT 1000\`,
    [resource, JSON.stringify(where)],
  )).rows.map(row => row.data);
}
`);

/** Every file of the server that BuildX writes itself, with the services as they are before the AI. */
export function serverFiles(plan: AppPlan, contract: Contract, bp: Blueprint): Record<string, string> {
  const resources = resourcesOf(plan);
  const people = peopleTable(plan.tables);
  const welcome = people !== undefined && (plan.accounts === 'clerk' || plan.accounts === 'nextauth');
  const files: Record<string, string> = {
    'backend/src/contract.ts': contractFile(contract, 'frontend/src/lib/types.ts'),
    'backend/src/runtime/handler.ts': handlerFile(plan.accounts !== null, welcome),
    ...(plan.tables.some((table) => table.columns.some((column) => column.date)) ? { 'backend/src/runtime/fields.ts': FIELDS } : {}),
    ...(plan.accounts ? { 'backend/src/runtime/auth.ts': generatedAuth(bp, welcome) } : {}),
    'backend/src/runtime/repository.ts': `${generatedRepository(bp)}${finder(bp.architecture.database.toLowerCase().includes('mongo'))}`,
    ...(plan.tables.length ? { 'backend/src/runtime/tables.ts': tablesFile(plan) } : {}),
    ...(people && (plan.accounts || plan.endpoints.some((endpoint) => endpoint.self)) ? { [PEOPLE_PATH]: peopleFile(people, welcome) } : {}),
  };
  for (const resource of resources) {
    files[servicePath(resource)] = serviceFile(resource, plan, contract);
    files[routesPath(resource)] = routesFile(resource, plan.endpoints.filter((endpoint) => endpoint.resource === resource));
  }
  // Signing in has a file of its own, next to whatever else the blueprint puts under /api/auth.
  const entrance = plan.signIn && plan.signUp ? [plan.signIn, plan.signUp] : [];
  if (entrance.length) {
    files['backend/src/services/signIn.ts'] = signInService(plan);
    files['backend/src/routes/signIn.ts'] = routesFile('signIn', entrance);
  }
  files['backend/src/app.ts'] = appFile(plan, [...(entrance.length ? ['signIn'] : []), ...resources]);
  return files;
}

/** The storage of the app as the AI sees it: each table with what a new row has to name. */
export function tablesReference(tables: AppTable[]): string {
  return `${TABLE_TYPE}

export const tables: {
${tables.map((table) => {
    const preset = presetColumns(table).map((column) => quote(column.name)).join(' | ');
    return `  ${property(table.name)}: Table<${table.type}${preset ? `, ${preset}` : ''}>;`;
  }).join('\n')}
};
/** Picks rows by the query of a request, such as ?status=open&search=oak&sort=-created_at&limit=20. */
export function filterRows<Row extends object>(rows: Row[], query: Record<string, string>): Row[];`;
}
