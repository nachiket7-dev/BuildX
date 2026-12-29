import { NAMES, PERSON, randomUUID, tokenOf } from './people';
import { repository, type App, type Row } from './server';

/**
 * Answers for the pages of older projects. They were written before the plan had a server to match,
 * so they ask for addresses that the plan does not have, and send fields that it does not know.
 * Whatever they ask for is taken as the name of a table: read from it, add to it, change or remove.
 */

const TABLES = 'backend/src/runtime/tables.ts';
const STORE = 'app';

/** "Categories", "category" and "/category-list" are different ways to say the same. */
const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/ies$/, 'y').replace(/s$/, '');

function tableFor(app: App, name: string): string | undefined {
  const tables: string[] = TABLES in app.files ? Object.keys(app.load(TABLES).tables) : [];
  return tables.find((table) => plain(table) === plain(name)) ?? tables.find((table) => plain(table).endsWith(plain(name)));
}

const signedIn = () => ({ token: tokenOf(PERSON.id), user: { ...PERSON, name: NAMES.name, role: 'admin' } });

async function rowsOf(app: App, table: string, query: Record<string, string>): Promise<Row[]> {
  const rows = await repository.find(table);
  return TABLES in app.files ? app.load(TABLES).filterRows(rows, query) : rows;
}

/** The column with the row that another one belongs to, such as "hike_id" for a photo of a hike. */
const columnOf = (parent: string, row: Row | undefined) =>
  Object.keys(row ?? {}).find((column) => plain(column.replace(/_?id$/i, '')) === plain(parent)) ?? `${plain(parent)}_id`;

export async function answerFreely(app: App, method: string, path: string, query: Record<string, string>, sent: unknown): Promise<{ status: number; body?: unknown }> {
  const [name = '', id, part, partId] = path.split('/').filter(Boolean).map(decodeURIComponent).filter((word, index) => !(index < 2 && /^(?:api|v\d+)$/.test(word)));
  const missing = { status: 404, body: { error: 'This entry does not exist.' } };
  const input = (sent && typeof sent === 'object' ? sent : {}) as Row;

  if (/^(?:auth|login|signin|sign-in|register|signup|sign-up|session)$/i.test(name) || /^(?:me|profile)$/i.test(name) || /^(?:me|profile)$/i.test(id ?? '')) {
    const isQuestion = method === 'GET' || !/auth|login|sign|register|session/i.test(name);
    return { status: 200, body: isQuestion ? { ...signedIn().user, ...input } : signedIn() };
  }

  const inside = part && tableFor(app, part);
  const table = inside || (tableFor(app, name) ?? name);
  const owner = inside ? { [columnOf(name, (await repository.find(table))[0])]: id } : {};
  const key = inside ? partId : id;
  if (method === 'GET' && !key) {
    const rows = await rowsOf(app, table, query);
    return { status: 200, body: rows.filter((row) => Object.entries(owner).every(([column, value]) => String(row[column]) === value)) };
  }
  if (method === 'POST' && (!key || inside)) {
    const row = { created_at: new Date().toISOString(), ...owner, ...input, id: randomUUID() };
    return { status: 201, body: await repository.insert(table, STORE, row) };
  }
  // "POST /orders/7/cancel" changes the order, as far as anyone can tell.
  const found = (await repository.find(table, { id: key }))[0];
  if (!found) return missing;
  if (method === 'GET') return { status: 200, body: found };
  if (method === 'DELETE') {
    await repository.remove(table, STORE, String(key));
    return { status: 200, body: { success: true, id: key } };
  }
  return { status: 200, body: await repository.update(table, STORE, String(key), input) };
}

/**
 * Some servers answer with the rows, and others with { data: rows }. Older pages expect one or the
 * other, so an answer can be read both ways. JSON and loops do not see the difference.
 */
export function withData(body: unknown): unknown {
  if (!body || typeof body !== 'object' || 'data' in body) return body;
  const copy = JSON.parse(JSON.stringify(body));
  return Object.defineProperty(copy, 'data', { value: copy, enumerable: false });
}
