import type { Blueprint, SchemaColumn } from '../types';
import { quote } from './codeStrings';
import { key, pascal, singularWords, toIdentifier, unique, words } from './words';

/** The data of an app, as its blueprint describes it. */

export interface AppColumn {
  name: string;
  /** Its TypeScript type, without null. */
  type: string;
  nullable: boolean;
  /** Free-form data whose shape the blueprint does not say. */
  json: boolean;
  /** A number that is always whole, such as a count. */
  whole?: boolean;
  /** For text that is a date: a day has no time, and so no time zone either. */
  date?: 'day' | 'moment' | 'time';
  /** The value a new row gets when none is given, as code. */
  fallback?: string;
  note?: string;
}

export interface AppTable {
  name: string;
  /** Its row type, such as "GearItem". */
  type: string;
  columns: AppColumn[];
  /** The column that says whose row it is. */
  owner?: string;
}

/** Never leaves the server, so the app's code does not know about it either. */
const SECRET = /passw|passcode|(^|_)(hash|salt|secret|otp|pin)($|_)|token/i;
const OWNERS = ['user_id', 'userid', 'owner_id', 'ownerid', 'created_by', 'createdby', 'author_id', 'authorid', 'creator_id', 'account_id', 'member_id', 'customer_id'];
export const MADE_AT = /^(created|updated|inserted|modified)_?(at|on|date)$/i;
/** Names that generated files already use for something else. */
export const TAKEN_TYPES = new Set([
  'AddToCart', 'ApiError', 'ApiRequest', 'AppSession', 'Badge', 'Button', 'Card', 'Checkbox', 'Chip', 'ConfirmDialog', 'Dialog', 'EmptyState', 'ErrorNotice', 'Fact',
  'Facts', 'Filters', 'JSON', 'Loading', 'Math', 'Notice', 'Picture', 'PublicRequest', 'Route', 'Router', 'Routes', 'Row', 'Rows', 'Select', 'SharedState', 'SignInInput',
  'SignInLink', 'SignUpInput', 'Stars', 'Stat', 'Textarea', 'Tile', 'Tiles', 'URL',
  'Animation', 'Array', 'Blob', 'Boolean', 'Cache', 'Comment', 'Credential', 'Date', 'Document', 'Element', 'Error', 'Event', 'File', 'Function',
  'History', 'Image', 'Input', 'Layout', 'Link', 'List', 'Location', 'Lock', 'Map', 'Message', 'Node', 'Notification', 'Number', 'Object', 'Option',
  'Page', 'Partial', 'Pick', 'Plugin', 'Position', 'Promise', 'Range', 'React', 'Record', 'Report', 'Request', 'Response', 'Selection', 'Session',
  'Set', 'Storage', 'String', 'Symbol', 'Table', 'Text', 'Touch', 'Window', 'Worker',
]);

/** Blueprints put the rules of a column into its type, such as "TEXT NOT NULL", or into its note. */
export function rulesOf({ type, note }: SchemaColumn): { type: string; rules: string } {
  const start = type.search(/\b(?:primary|not null|null|unique|default|references|check|generated|constraint|collate|enum)\b/i);
  return { type: (start < 0 ? type : type.slice(0, start)).trim(), rules: [start < 0 ? '' : type.slice(start), note ?? ''].filter(Boolean).join(' ') };
}

function columnType({ name, type }: SchemaColumn): { type: string; json: boolean } {
  const kind = type.toLowerCase();
  const list = /\[|array/.test(kind) ? '[]' : '';
  // Rows get random ids, whatever the blueprint says.
  if (/^_?id$|_id$|[a-z]Id$/.test(name) || /uuid|objectid/.test(kind)) return { type: `string${list}`, json: false };
  if (/json|object|mixed|\bmap\b|geo|point|vector|hstore/.test(kind)) return { type: `Record<string, unknown>${list}`, json: true };
  if (/bool/.test(kind)) return { type: `boolean${list}`, json: false };
  if (/interval|date|time/.test(kind)) return { type: `string${list}`, json: false };
  return { type: `${/int|numeric|decimal|float|double|real|serial|number|money/.test(kind) ? 'number' : 'string'}${list}`, json: false };
}

const DAY_NAME = /(^|_)(date|day|birthday|deadline|on)$|[a-z](Date|Day|On)$/;

function dateKind({ name, type }: SchemaColumn, database: string): AppColumn['date'] {
  const kind = type.toLowerCase();
  if (/\[|array/.test(kind)) return undefined;
  if (/timestamp|datetime/.test(kind)) return 'moment';
  if (/^time\b/.test(kind)) return 'time';
  // MongoDB has one type for both.
  if (/^date\b/.test(kind)) return /mongo/i.test(database) && !DAY_NAME.test(name) ? 'moment' : 'day';
  if (!/text|char|string/.test(kind)) return undefined;
  return /^(date|deadline)$|_(on|date)$|[a-z]Date$/.test(name) ? 'day' : /_at$|[a-z]At$/.test(name) ? 'moment' : undefined;
}

function columnFallback(column: SchemaColumn, type: string): string | undefined {
  const [, value] = /default\s+('(?:[^']|'')*'|[^\s,)]+)/i.exec(column.note ?? '') ?? [];
  if (MADE_AT.test(column.name) || /^(now|current_)/i.test(value ?? '')) return type === 'string' ? 'now' : undefined;
  if (value === undefined) return undefined;
  const text = value.replace(/^'|'$/g, '').replace(/''/g, "'");
  if (type === 'number') return Number.isFinite(Number(text)) ? String(Number(text)) : undefined;
  if (type === 'boolean') return /^(true|false)$/i.test(text) ? text.toLowerCase() : undefined;
  return type === 'string' && value.startsWith("'") ? JSON.stringify(text) : undefined;
}

export function planTables(bp: Blueprint): AppTable[] {
  const types = new Set<string>();
  const tables: AppTable[] = [];
  for (const { table: name, columns: described } of bp.schema) {
    if (!words(name).length || tables.some((table) => table.name === name)) continue;
    const columns = described.map((column): SchemaColumn => {
      const { type, rules } = rulesOf(column);
      return { name: column.name, type, ...(rules ? { note: rules } : {}) };
    });
    const plain = pascal(singularWords(words(name)));
    const saysNotNull = columns.some((column) => /not null|required/i.test(column.note ?? ''));
    const planned: AppColumn[] = [];
    for (const column of columns) {
      const safe = toIdentifier(column.name) === column.name || /^[A-Za-z_]\w*$/.test(column.name) ? column.name : words(column.name).join('_');
      if (!safe || SECRET.test(safe) || planned.some((other) => other.name === safe)) continue;
      const note = column.note ?? '';
      const { type, json } = columnType(column);
      const date = dateKind(column, bp.architecture.database);
      planned.push({
        name: safe === '_id' ? 'id' : safe,
        type,
        json,
        ...(type === 'number' && /int|serial/i.test(column.type) ? { whole: true } : {}),
        // Without a word about it in the blueprint, a value can be missing only where others are said to be required.
        nullable: !/^_?id$/.test(safe) && (/nullable|optional|set null|(?<!not )\bnull\b/i.test(note)
          || (saysNotNull && !/not null|required|primary|default|check|references|unique|foreign/i.test(note))),
        ...(date ? { date } : {}),
        fallback: columnFallback(column, type),
        ...(note ? { note } : {}),
      });
    }
    if (!planned.some((column) => column.name === 'id')) planned.unshift({ name: 'id', type: 'string', nullable: false, json: false });
    const byReference = planned.find((column) => /references\s+(users?|accounts?|profiles?|members?)\b/i.test(column.note ?? ''));
    const byName = planned.find((column) => OWNERS.includes(column.name.toLowerCase()));
    const isPeople = ['user', 'account', 'profile', 'member'].includes(key(name));
    tables.push({
      name,
      type: unique(TAKEN_TYPES.has(plain) ? `${plain}Entry` : plain, types),
      columns: planned,
      ...(isPeople ? { owner: 'id' } : byName ?? byReference ? { owner: (byName ?? byReference)!.name } : {}),
    });
  }
  for (const table of tables) {
    // Who a task is assigned to is not whose task it is, if anything else says that.
    if (!table.owner || !/assign|reviewer|approver|followe[de]|following|invitee|mentor|manager|supervisor/i.test(table.owner)) continue;
    const other = table.columns.find(({ name, note }) => name !== table.owner && /references\s+(users?|accounts?|profiles?|members?)\b/i.test(note ?? ''));
    if (other || ownership({ ...table, owner: undefined }, tables)) table.owner = other?.name;
  }
  for (const table of tables) {
    for (const column of table.columns) {
      if (column.name === 'id' || column.name === table.owner) continue;
      if (pointsInside(column, table, tables)) {
        // The first one has nothing above it.
        column.nullable = true;
        if (!targetOf(column, tables)) column.note = `${column.note ?? ''} references ${table.name}`.trim();
      } else if (/assign|reviewer|approver|moderator|manager|supervisor|mentor|(handled|resolved|closed|approved|reviewed)_?by/i.test(column.name) && !/not null|required/i.test(column.note ?? '')) {
        // Often, nobody has taken it on yet.
        column.nullable = true;
      }
    }
  }
  return tables;
}

/** Whether a column says which row of the same table a row is under, such as the comment that is replied to. */
function pointsInside(column: AppColumn, table: AppTable, tables: AppTable[]): boolean {
  const target = targetOf(column, tables);
  const [, above] = /^parent_?(\w*?)_?id$/i.exec(column.name) ?? [];
  return target ? target === table : above !== undefined && key(table.name).endsWith(above.replace(/_/g, '').toLowerCase());
}

export const peopleTable = (tables: AppTable[]): AppTable | undefined =>
  ['user', 'account', 'profile', 'member'].map((name) => tables.find((table) => key(table.name) === name)).find(Boolean);

/** What people go by among others. */
export const callName = (people: AppTable): AppColumn | undefined =>
  people.columns.find(({ name, type }) => type === 'string' && /name|nick|handle|alias/i.test(name));

/** How to reach a person, which is nobody else's business. */
export const contactColumns = (table: AppTable): AppColumn[] =>
  (table.owner === 'id' ? table.columns.filter(({ name }) => /mail|phone|address|birth/i.test(name)) : []);

/** The table behind a part of a path: "gear" is "gear_items", and "photos" of a hike is "hike_photos". */
export function tableFor(part: string, tables: AppTable[], parent?: AppTable): AppTable | undefined {
  const wanted = key(part);
  const named = (name: string) => tables.find((table) => key(table.name) === name);
  const inside = parent && (named(key(parent.name) + wanted) ?? tables.find((table) => key(table.name).startsWith(key(parent.name)) && key(table.name).endsWith(wanted)));
  if (inside) return inside;
  if (/^(me|profile|account|user)$/.test(wanted)) return peopleTable(tables);
  const longer = tables.filter((table) => key(table.name).startsWith(wanted) || key(table.name).endsWith(wanted));
  return named(wanted) ?? (longer.length === 1 ? longer[0] : longer.find((table) => key(table.name).startsWith(wanted)));
}

/** The table that a column points to, such as "hikes" for "hike_id". */
export function targetOf(column: AppColumn, tables: AppTable[]): AppTable | undefined {
  const [, noted] = /references\s+"?(\w+)/i.exec(column.note ?? '') ?? [];
  const named = /_id$|[a-z]Id$/.test(column.name) ? words(column.name).slice(0, -1).join('') : undefined;
  return tables.find((table) => table.name === noted) ?? tables.find((table) => named && [key(table.name), words(table.type).join('')].includes(named));
}

/** Rows belong to people by a column of their own, or through the row that they are a part of. */
export interface Ownership {
  column: string;
  through?: AppTable;
}

export function ownership(table: AppTable, tables: AppTable[], seen: AppTable[] = []): Ownership | undefined {
  if (table.owner === 'id') return undefined;
  if (table.owner) return { column: table.owner };
  for (const column of table.columns) {
    const target = targetOf(column, tables);
    if (!target || target === table || seen.includes(target)) continue;
    if (ownership(target, tables, [...seen, table])) return { column: column.name, through: target };
  }
  return undefined;
}

/** Only of interest to the server itself. */
export const INTERNAL = /session|token|otp|password|credential|audit|webhook|log(in)?s?$|migration|verification/i;

/** The condition for rows that everyone may see, as code, if the table has a column for that. */
export function publicCondition(table: AppTable): { column: string; value: string } | undefined {
  for (const { name, type, note } of table.columns) {
    if (type === 'boolean' && /^(is_?)?(public|published|shared)$/i.test(name)) return { column: name, value: 'true' };
    if (type === 'boolean' && /^(is_?)?(private|hidden|draft)$/i.test(name)) return { column: name, value: 'false' };
    if (type !== 'string' || !/^(visibility|access|privacy|status|state)$/i.test(name)) continue;
    const [open] = /\b(public|published)\b/.exec(note ?? '') ?? (/^(visibility|privacy)$/i.test(name) ? ['public'] : []);
    if (open) return { column: name, value: quote(open) };
  }
  return undefined;
}

// ─── Columns ───────────────────────────────────────────────

/** Whether a row can do without it, or gets a value by itself. */
export const isOptional = (column: AppColumn) => column.nullable || column.fallback !== undefined;

/** The number that ranks people or games, such as their points. */
export const scoreColumn = (table: AppTable): AppColumn | undefined => table.columns.find(({ name, type }) =>
  type === 'number' && /^(total_?|high(est)?_?|best_?|final_?|top_?)?(score|points|xp|elo|karma|reputation|rating|wins)$/i.test(name));

/** Columns with the address of a picture. */
export const PICTURE = /(^|_)(image|photo|picture|avatar|cover|thumbnail|logo|banner|poster)(_?(url|src|uri|path))?s?$/i;

/** The only values that a column may have, if the blueprint names them. */
export function allowedValues(column: AppColumn): string[] {
  const listed = /(?:check|enum|one of|\bin\b)(.*)/i.exec(column.note ?? '')?.[1] ?? '';
  return column.type === 'string' ? [...new Set([...listed.matchAll(/'((?:[^']|'')+)'/g)].map((match) => match[1].replace(/''/g, "'")))] : [];
}

/** Would let people give themselves rights or money. */
const PRIVILEGE = /role|admin|permission|status|verified|plan|tier|subscription|balance|credit|points|stripe|banned|blocked/i;

/** The columns that a person fills in, as opposed to the ones that the server sets. */
export function inputColumns(table: AppTable, endpoint?: { parent?: AppTable }): AppColumn[] {
  const people = table.owner === 'id';
  const parentKey = endpoint?.parent && parentColumn(table, endpoint.parent);
  return table.columns.filter(({ name }) =>
    name !== 'id' && !MADE_AT.test(name) && name !== parentKey && (people ? !PRIVILEGE.test(name) && name !== 'email' : name !== table.owner));
}

/** The column of a photo that says which hike it belongs to. */
export function parentColumn(table: AppTable, parent: AppTable): string | undefined {
  const wanted = parent.type.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  const plain = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  return (table.columns.find(({ name }) => plain(name) === `${wanted}_id`)
    ?? table.columns.find(({ note }) => new RegExp(`references\\s+"?${parent.name}\\b`, 'i').test(note ?? ''))
    ?? table.columns.find(({ name }) => plain(name).endsWith('_id') && wanted.startsWith(plain(name).slice(0, -3))))?.name;
}
