import { allowedValues, key, peopleTable, PICTURE, targetOf, words, type AppColumn, type AppPlan, type AppTable } from './appPlan';
import type { Contract } from './contract';

/**
 * Rows that the preview shows, so that an app looks like one in use. The AI writes them together
 * with the data. The app itself does not need them: whatever does not fit is left out. The preview
 * reads "today-3", "today+2T14:30", "now+48h" and "picture:🌵"
 * (frontend/src/components/preview/frame/server.ts).
 */
export const EXAMPLES_PATH = 'backend/examples.json';

/** The id of the person who looks at the preview. */
export const ME = 'me';
const MOST_ROWS = 12;

type Row = Record<string, unknown>;

const signed = (amount: number) => (amount < 0 ? String(amount) : `+${amount}`);

/** A date counted from now, or one that the column can hold as it is. */
function dateFor(kind: NonNullable<AppColumn['date']>, text: string): string | undefined {
  if (kind === 'time') return /^\d{2}:\d{2}/.exec(text)?.[0];
  const [, days, clock] = /^today\s*([+-]\s*\d+)?\s*d?\s*T?\s*((?:[01]\d|2[0-3]):[0-5]\d)/i.exec(text) ?? [];
  if (clock && kind === 'moment') return `today${signed(Number((days ?? '0').replace(/\s/g, '')))}T${clock}`;
  const [, start, amount = '0', unit] = /^(today|now)\s*(?:([+-]\s*\d+)\s*([dh])?)?/i.exec(text) ?? [];
  if (start) {
    const hours = Number(amount.replace(/\s/g, '')) * ((unit ?? (/now/i.test(start) ? 'h' : 'd')).toLowerCase() === 'h' ? 1 : 24);
    return kind === 'day' ? `today${signed(Math.round(hours / 24))}` : `now${signed(hours)}h`;
  }
  if (Number.isNaN(Date.parse(text))) return undefined;
  return kind === 'day' ? /^\d{4}-\d{2}-\d{2}/.exec(text)?.[0] : new Date(text).toISOString();
}

/** The value as this column stores it, or undefined when it does not fit. */
function valueFor(column: AppColumn, value: unknown): unknown {
  const [kind, isList] = [column.type.replace('[]', ''), column.type.endsWith('[]')];
  if (isList) {
    const items = Array.isArray(value) ? value.map((item) => valueFor({ ...column, type: kind }, item)) : [undefined];
    return items.includes(undefined) ? undefined : items;
  }
  if (column.json) return value && typeof value === 'object' ? value : undefined;
  if (kind === 'string' && typeof value === 'number') return String(value);
  if (typeof value !== kind) return undefined;
  if (typeof value !== 'string') return value;
  if (column.date) return dateFor(column.date, value.trim());
  // An address that the AI made up leads nowhere, so it sends a picture as one character.
  if (PICTURE.test(column.name)) return `picture:${/^(?:picture:)?(\p{Extended_Pictographic}.{0,10})$/su.exec(value)?.[1] ?? '🖼️'}`;
  const allowed = allowedValues(column);
  return !allowed.length || allowed.includes(value) ? value : undefined;
}

function rowsFor(table: AppTable, proposed: unknown, most: number): Row[] {
  const rows = new Map<unknown, Row>();
  for (const [index, entry] of (Array.isArray(proposed) ? proposed : []).slice(0, most).entries()) {
    // Without a word about it, a row belongs to the person who looks at the preview.
    const values: Row = { id: `${words(table.type).join('-')}-${index + 1}`, ...(table.owner ? { [table.owner]: ME } : {}), ...(entry as Row | null) };
    const row = Object.fromEntries(table.columns.map((column) => [column.name, valueFor(column, values[column.name])]));
    const isComplete = table.columns.every((column) => row[column.name] !== undefined || column.nullable || column.fallback !== undefined);
    if (isComplete && !rows.has(row.id)) rows.set(row.id, row);
  }
  return [...rows.values()];
}

/** What the AI's answer looks like: the person themselves, and something that is theirs. */
export function exampleOfExamples(plan: AppPlan): string {
  const people = peopleTable(plan.tables);
  const other = plan.tables.find((table) => table !== people && table.owner) ?? plan.tables.find((table) => table !== people);
  const shown = [people, other].flatMap((table) => (table ? [`"${table.name}": [{ "id": "${table === people ? ME : `${words(table.type).join('-')}-1`}", ${
    table !== people && table.owner ? `"${table.owner}": "${ME}", ` : ''}... }]`] : []));
  return `{ ${shown.join(', ')}, ... }`;
}

/** Makes whoever owns most of the rows the person who looks at the preview, if none of them are theirs. */
function giveRowsToMe(rows: Map<AppTable, Row[]>, plan: AppPlan): void {
  const people = peopleTable(plan.tables);
  const owners = [...rows].flatMap(([table, list]) => (table.owner && table !== people ? list.map((row) => row[table.owner!]) : []));
  if (!owners.length || owners.includes(ME)) return;
  const count = (id: unknown) => owners.filter((owner) => owner === id).length;
  const person = owners.reduce((most, id) => (count(id) > count(most) ? id : most));
  for (const [table, list] of rows) {
    const columns = table.columns.filter((column) => column.name === table.owner || targetOf(column, plan.tables) === people);
    const renamed = list.map((row) => ({ ...row, ...Object.fromEntries(columns.filter(({ name }) => row[name] === person).map(({ name }) => [name, ME])) }));
    // They may already have a row of their own.
    rows.set(table, renamed.filter((row, index) => table !== people || row.id !== ME || list[index].id === ME || !list.some(({ id }) => id === ME)));
  }
}

/** Columns that people and programs fill with something of their own, whatever it looks like. */
const NO_CHOICE = /(^|_)(id|name|slug|key|code|url|email|handle|path|token)$|[a-z](Id|Name|Slug|Key|Code|Url|Email|Handle|Path|Token)$|username/;

/** Whether values stand for something, such as "in_progress". Names have capitals, and units such as "km" are short. */
const areChoices = (values: string[]) =>
  values.every((value) => /^[a-z][a-z0-9_-]*$/.test(value)) && values.some((value) => /^[a-z]{4}|_/.test(value));

/** The choices that only the rows show, because the blueprint does not name them. */
function choicesInRows(json: string | undefined, plan: AppPlan): { table: AppTable; column: AppColumn; values: string[] }[] {
  const rows: Record<string, Row[]> = json ? JSON.parse(json) : {};
  return plan.tables.flatMap((table) => table.columns.flatMap((column) => {
    const isList = column.type === 'string[]';
    if (!(isList || column.type === 'string') || column.date || NO_CHOICE.test(column.name) || allowedValues(column).length) return [];
    const all = (rows[table.name] ?? []).flatMap((row) => row[column.name] ?? []).filter((value): value is string => typeof value === 'string' && value.length <= 40);
    const values = [...new Set(all)].slice(0, 12);
    // Texts are different in every row.
    return values.length && (isList || values.length < all.length || areChoices(values)) ? [{ table, column, values }] : [];
  }));
}

/** What both halves of an app have to agree on, such as "goals.metric: distance_km, elevation_gain_m". */
export const valuesInUse = (json: string | undefined, plan: AppPlan): string[] =>
  choicesInRows(json, plan).map(({ table, column, values }) => `${table.name}.${column.name}: ${values.join(', ')}`);

/** The columns whose values people see as words: "in_progress" is "In progress". */
export function choiceColumns(json: string | undefined, plan: AppPlan, contract: Contract): string[] {
  const declared = plan.tables.flatMap((table) => table.columns).filter((column) => areChoices(allowedValues(column)));
  const found = choicesInRows(json, plan).filter(({ column, values }) => column.type === 'string' && areChoices(values)).map(({ column }) => column);
  // Something else may have the same name, such as a number, and units stay as they are.
  const types = [...contract.types.values()].join('\n');
  return [...new Set([...declared, ...found].map((column) => column.name))]
    .filter((name) => /^\w+$/.test(name) && !/unit/i.test(name) && !new RegExp(`^\\s*${name}\\??: (?!string\\b(?!\\[))`, 'm').test(types));
}

/** Example rows as the file for the preview, or null when there are none that can be used. The AI may send too many. */
export function readExamples(json: string | null, plan: AppPlan, most = MOST_ROWS): string | null {
  let proposed: Record<string, unknown> | null;
  try {
    proposed = JSON.parse(json ?? '');
  } catch {
    return null;
  }
  const people = peopleTable(plan.tables);
  /** Rows can also have come under the name of their type, or as "Notes" for the table "note". */
  const sentFor = ({ name, type }: AppTable) =>
    proposed?.[name] ?? proposed?.[type] ?? Object.entries(proposed ?? {}).find(([sent]) => key(sent) === key(name))?.[1];
  const rows = new Map(plan.tables.map((table) => [table, rowsFor(table, sentFor(table), most)]));
  giveRowsToMe(rows, plan);
  const exists = (table: AppTable, id: unknown) => (table === people && id === ME) || rows.get(table)!.some((row) => row.id === id);
  // A row that points to one that is missing would break the pages that show both.
  for (let before = -1, now = 0; before !== now;) {
    before = now;
    for (const table of plan.tables) {
      const references = table.columns.flatMap((column) => {
        const target = column.name === 'id' ? undefined : targetOf(column, plan.tables);
        return target ? [{ name: column.name, target }] : [];
      });
      rows.set(table, rows.get(table)!.filter((row) => references.every(({ name, target }) => row[name] === undefined || exists(target, row[name]))));
    }
    now = [...rows.values()].flat().length;
  }
  const filled = [...rows].filter(([, list]) => list.length);
  return filled.length ? JSON.stringify(Object.fromEntries(filled.map(([table, list]) => [table.name, list])), null, 2) : null;
}
