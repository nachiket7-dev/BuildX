import assert from 'node:assert/strict';
import path from 'node:path';
import ts from 'typescript';

type Answered = { status: number; body?: any };

/** Apps get the packages that their preview has. Those of this server can be newer. */
const packageOfApps = (name: string) => require(require.resolve(name, { paths: [path.resolve(__dirname, '../../../frontend')] }));

/** What the server of an app says while a setting for signing in is missing. */
export class NotSetUp extends Error {}

/** The server of an app with its rows in memory. Whoever says so in the header is signed in. `auth` replaces parts of that. */
export function serverOf(files: Record<string, string>, auth: Record<string, unknown> = {}) {
  const rows: { resource: string; id: string; data: Record<string, unknown> }[] = [];
  const at = (resource: string, id: string) => rows.findIndex((row) => row.resource === resource && row.id === id);
  const modules: Record<string, any> = {
    'backend/src/runtime/repository.ts': {
      list: async (resource: string, _owner: string, id: string) => rows.filter((row) => row.resource === resource && row.id === id).map((row) => row.data),
      find: async (resource: string, where: Record<string, unknown> = {}) => rows
        .filter((row) => row.resource === resource && Object.entries(where).every(([key, value]) => row.data[key] === value)).map((row) => row.data),
      insert: async (resource: string, _owner: string, data: Record<string, unknown>) => { rows.push({ resource, id: String(data.id), data }); return data; },
      update: async (resource: string, _owner: string, id: string, data: Record<string, unknown>) => { const row = rows[at(resource, id)]; return row && Object.assign(row.data, data); },
      remove: async (resource: string, _owner: string, id: string) => { rows.splice(at(resource, id), 1); },
    },
    'backend/src/runtime/auth.ts': {
      NotSetUp,
      authenticate: async (header: string) => { if (!header.startsWith('Bearer ')) throw new Error('Nobody'); return header.slice(7); },
      identity: async (_action: string, input: { email?: unknown } | null) => (typeof input?.email === 'string'
        ? { status: 200, body: { token: input.email, user: { id: input.email, email: input.email } } }
        : { status: 400, body: { error: 'Valid email and password required' } }),
      ...auth,
    },
  };
  const load = (file: string): any => {
    if (!modules[file]) {
      const { outputText } = ts.transpileModule(files[file], { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
      const module = { exports: (modules[file] = {}) };
      new Function('module', 'exports', 'require', outputText)(module, module.exports, (name: string) => (name.startsWith('.') ? load(`${path.posix.join(path.posix.dirname(file), name)}.ts`) : packageOfApps(name)));
    }
    return modules[file];
  };
  const routes = Object.keys(files).filter((file) => file.startsWith('backend/src/routes/')).flatMap((file) => load(file).routes as { method: string; path: string; auth: boolean; run: (request: unknown) => Promise<unknown> }[]);
  const { respond } = load('backend/src/runtime/handler.ts');
  return {
    routes,
    rowsOf: (resource: string) => rows.filter((row) => row.resource === resource).map((row) => row.data),
    /** A row that was there before. */
    add: (resource: string, data: { id: string } & Record<string, unknown>) => { rows.push({ resource, id: data.id, data }); },
    /** Answers `GET /api/plants/:id` with the values for the variable parts. */
    ask: (address: string, person: string | null, { params = {}, query = {}, body = undefined as unknown, today = undefined as unknown } = {}): Promise<Answered> => {
      const route = routes.find((item) => `${item.method} ${item.path}` === address);
      assert.ok(route, `${address} exists`);
      return respond(route, { params, query, body, today, ...(person && { authorization: `Bearer ${person}` }) });
    },
    respond: respond as (route: object, request: object) => Promise<Answered>,
  };
}
