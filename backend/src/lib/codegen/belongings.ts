import type { Blueprint } from '../types';
import { IS_PEOPLE } from './exampleWords';
import { callName, INTERNAL, isOptional, MADE_AT, ownership, peopleTable, planTables, publicCondition, scoreColumn, tableFor, targetOf, type AppTable } from './tables';
import { key } from './words';

/** Rows of another table that belong to a row, such as the dishes of a restaurant. */
export interface Belonging {
  /** The field that lists them in the details of the row. */
  field: string;
  table: AppTable;
  /** The column that points to the row: in the table itself, or in the one between the two. */
  column: string;
  /** For products in categories: the table that says which are in which, and its column for the product. */
  through?: { table: AppTable; column: string };
}

const MOST = 4;

/** Written for everyone who sees what it is about. */
export const SAID = /(^|_)(review|comment|reply|replies|testimonial)s?$/i;

/** The table that says whose row it is: the row itself, or what it is a part of. */
function rootOf(table: AppTable, tables: AppTable[]): AppTable | undefined {
  const owned = ownership(table, tables);
  return owned?.through ? rootOf(owned.through, tables) : owned && table;
}

/**
 * Whether everyone who sees a row may also see these rows of it. What belongs to a person may only
 * be listed with a part of the same thing: an order item is no part of a product, but says what
 * somebody has bought.
 */
export function isOpenWith(child: AppTable, table: AppTable, tables: AppTable[]): boolean {
  if (child === table || publicCondition(child) || INTERNAL.test(child.name)) return false;
  if (SAID.test(child.name)) return true;
  const root = child.owner ? child : rootOf(child, tables);
  return !root || root === rootOf(table, tables);
}

/** The two columns of a table that does nothing but connect others, such as "product_categories". */
function links(table: AppTable, tables: AppTable[]) {
  const columns = table.columns.filter(({ name, json }) => name !== 'id' && !MADE_AT.test(name) && !json && !/^(position|sort_?order|order_?index)$/i.test(name));
  const targets = columns.map((column) => ({ column: column.name, target: targetOf(column, tables) }));
  return targets.length === 2 && targets.every(({ target }) => target) && targets[0].target !== targets[1].target ? targets : undefined;
}

export function belongingsOf(table: AppTable, tables: AppTable[]): Belonging[] {
  const taken = new Set(table.columns.map((column) => column.name));
  return tables.flatMap((other): Belonging[] => {
    if (other === table || !isOpenWith(other, table, tables)) return [];
    const pair = links(other, tables);
    const here = pair?.find(({ target }) => target === table);
    if (pair && here) {
      const there = pair.find((item) => item !== here)!;
      const far = there.target!;
      return far.owner !== 'id' && isOpenWith(far, table, tables) ? [{ field: far.name, table: far, column: here.column, through: { table: other, column: there.column } }] : [];
    }
    const column = other.columns.find((item) => item.name !== 'id' && !isOptional(item) && targetOf(item, tables) === table)
      ?? other.columns.find((item) => item.name !== 'id' && targetOf(item, tables) === table);
    return column ? [{ field: other.name, table: other, column: column.name }] : [];
  }).filter(({ field }, index, all) => !taken.has(field) && all.findIndex((other) => other.field === field) === index).slice(0, MOST);
}

// ─── Among people ──────────────────────────────────────────

/** Said of something that not only its owner sees. */
export const FOR_ALL = /\b(browse|community|everyone|everybody|public|shared?|feed|explore|discover|team|participants?|members?|collaborators?)\b/i;
const RANKING = /leader-?board|ranking|high-?\s?scores?/i;

/** Without names on purpose, such as "Share stories anonymously". Visitors without an account are something else. */
const ANONYMOUS = /\banonym(?!ous (?:users?|visitors?|guests?|access|browsing|checkouts?|sessions?)\b)/i;

/** Whether people see others in an app, such as who wrote a review or who a task is for. */
function peopleMeet(people: AppTable, tables: AppTable[], { endpoints }: Blueprint): boolean {
  /** The rows that everyone sees, or everyone who is signed in. */
  const open = new Set<AppTable>();
  for (const { method, path, auth, description } of endpoints) {
    if (!/^get$/i.test(method)) continue;
    const last = path.split('/').filter((part) => /^\w/.test(part)).pop() ?? '';
    if (key(last) === key(people.name) && (path.endsWith(last) || !auth)) return true;
    const table = tableFor(last, tables) ?? (RANKING.test(path) ? tables.find(scoreColumn) : undefined);
    if (table && table !== people && (!auth || FOR_ALL.test(description) || RANKING.test(path))) open.add(table);
  }
  for (const table of [...open]) belongingsOf(table, tables).forEach((belonging) => open.add(belonging.table));
  // Staff and clients have names of their own, so nobody asks which account theirs is.
  return tables.some((table) => table !== people && !IS_PEOPLE.test(table.name) && table.columns.some((column) =>
    column.name !== 'id' && targetOf(column, tables) === people && (column.name !== table.owner || open.has(table))));
}

/**
 * The blueprint with a name for people, if they see each other in the app and it forgot that. By
 * their email address, everyone could write to them.
 */
export function withNames(bp: Blueprint): Blueprint {
  const tables = planTables(bp);
  const people = peopleTable(tables);
  if (!people || callName(people) || ANONYMOUS.test([bp.description, ...Object.values(bp.features).flat()].join(' ')) || !peopleMeet(people, tables, bp)) return bp;
  const isMongo = /mongo/i.test(bp.architecture.database);
  return {
    ...bp,
    schema: bp.schema.map((table) => {
      if (table.table !== people.name) return table;
      // Where a blueprint says nothing about what is required, everything is.
      const saysMore = table.columns.some(({ type, note }) => /not null|required/i.test(`${type} ${note ?? ''}`));
      const name = { name: 'name', type: isMongo ? 'String' : 'TEXT', ...(saysMore ? { note: isMongo ? 'required' : 'NOT NULL' } : {}) };
      const at = table.columns.findIndex((column) => /mail/i.test(column.name)) + 1 || table.columns.length;
      return { ...table, columns: [...table.columns.slice(0, at), name, ...table.columns.slice(at)] };
    }),
  };
}
