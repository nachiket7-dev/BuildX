import type { AppColumn, AppEndpoint, AppPlan, AppTable } from './appPlan';
import { belongingsOf, SAID } from './belongings';
import { IS_PEOPLE } from './exampleWords';
import { callName, ownership, peopleTable } from './tables';

/** Whose a row is, as others read it: a name in place of an id. */
export interface Author {
  /** The column with the id of the person, such as "maker_id". */
  id: AppColumn;
  /** The field with their name, which the server adds, such as "maker_name". */
  name: AppColumn;
}

/** Whether a function can return rows of other people. Of their own rows, everyone knows whose they are. */
const showsOthers = ({ auth, parent }: AppEndpoint, { tables }: AppPlan): boolean => !auth || Boolean(parent && !ownership(parent, tables));

/** The tables whose rows come with the name of a person, because others see them. */
const known = new WeakMap<AppPlan, Map<AppTable, Author>>();
export function authorsOf(plan: AppPlan): Map<AppTable, Author> {
  const found = known.get(plan) ?? new Map<AppTable, Author>();
  if (known.has(plan)) return found;
  known.set(plan, found);
  const people = peopleTable(plan.tables);
  if (!plan.accounts || !people || !callName(people)) return found;
  const seen = new Set<AppTable>();
  for (const endpoint of plan.endpoints) {
    const { kind, table, parent, self } = endpoint;
    if (!table || self || (kind !== 'list' && kind !== 'item')) continue;
    const open = showsOthers(endpoint, plan);
    if (open || (parent && SAID.test(table.name))) seen.add(table);
    if (kind === 'item') belongingsOf(table, plan.tables).forEach((part) => (open || SAID.test(part.table.name)) && seen.add(part.table));
  }
  for (const table of seen) {
    const id = table.columns.find((column) => column.name === table.owner);
    // Staff and clients have names of their own.
    if (!id || id.name === 'id' || IS_PEOPLE.test(table.name)) continue;
    const name = `${id.name.replace(/_?id$/i, '')}${/[a-z][A-Z]/.test(id.name) ? 'Name' : '_name'}`;
    if (!table.columns.some((column) => column.name === name)) found.set(table, { id, name: { name, type: 'string', nullable: true, json: false } });
  }
  return found;
}

/** The author of the rows of a table that come with this function, if they can be from others. */
export function authorIn(table: AppTable, load: AppEndpoint | undefined, plan: AppPlan): Author | undefined {
  if (!load || !(showsOthers(load, plan) || (SAID.test(table.name) && (load.parent || load.table !== table)))) return undefined;
  return authorsOf(plan).get(table);
}
