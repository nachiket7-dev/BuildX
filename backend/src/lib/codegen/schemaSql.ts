import type { Blueprint, SchemaColumn, SchemaTable } from '../types';
import { allowedValues, MADE_AT, planTables, rulesOf, targetOf } from './tables';
import { words } from './words';

/** The tables of a blueprint as SQL for PostgreSQL. */

const RESERVED = /^(all|analyse|analyze|and|any|array|as|asc|both|case|cast|check|collate|column|constraint|create|current_date|current_time|current_user|default|desc|distinct|do|else|end|except|false|fetch|for|foreign|from|grant|group|having|in|initially|intersect|into|lateral|leading|limit|localtime|not|null|offset|on|only|or|order|placing|primary|references|returning|select|session_user|some|symmetric|table|then|to|trailing|true|union|unique|user|using|variadic|when|where|window|with)$/;

function identifier(name: string): string {
  const plain = words(name).join('_') || 'item';
  return RESERVED.test(plain) || /^\d/.test(plain) ? `"${plain}"` : plain;
}

function typeOf(type: string): string {
  if (!type || /^(string|str|enum|char)$/i.test(type)) return 'TEXT';
  if (/^(number|float|double)$/i.test(type)) return 'NUMERIC';
  if (/^objectid$/i.test(type)) return 'UUID';
  if (/^datetime$/i.test(type)) return 'TIMESTAMPTZ';
  if (/^(object|mixed|map|json)$/i.test(type)) return 'JSONB';
  if (/^array/i.test(type)) return 'TEXT[]';
  return type.toUpperCase();
}

/** What stands in the brackets after this place, or nothing if they are not closed. */
function bracketsAt(text: string, start: number): string | undefined {
  let depth = 0;
  for (let index = start; index < text.length; index++) {
    if (text[index] === '(') depth++;
    else if (text[index] === ')' && --depth === 0) return text.slice(start + 1, index);
  }
  return undefined;
}

/** The names of all tables that some SQL makes, each with those of its columns. */
function tablesMade(sql: string): Map<string, Set<string>> {
  const plain = (name: string) => words(name).join('_');
  return new Map([...sql.matchAll(/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?\w+"?\.)?"?([\w-]+)"?\s*\(/gi)].map((found) => {
    const inside = bracketsAt(sql, found.index! + found[0].length - 1) ?? '';
    return [plain(found[1]), new Set([...inside.matchAll(/(?:^|[,\n])\s*"?([\w-]+)"?(?=\s)/g)].map(([, name]) => plain(name)))];
  }));
}

/** The SQL that comes with a blueprint, or that of its tables if it has none or lacks any of them. */
export function databaseSql(bp: Blueprint): string {
  const own = (bp.code?.sql ?? '').trim();
  const made = tablesMade(own);
  const isWhole = made.size > 0 && bp.schema.every((table) => table.columns.every((column) => made.get(words(table.table).join('_'))?.has(words(column.name).join('_'))));
  return isWhole ? `${own}\n` : schemaSql(bp);
}

const VALUE = /\bdefault\s+('(?:[^']|'')*'(?:::\w+(?:\[\])?)?|-?\d[\d.]*|(?:true|false|null|now|current_\w+)\b(?:\s*\(\s*\))?|\w+\s*\([^)]*\))/i;

export function schemaSql(bp: Blueprint): string {
  const planned = planTables(bp);
  const tables = bp.schema.filter(({ table }, index, all) => words(table).length && all.findIndex((other) => other.table === table) === index);
  if (!tables.length) return '-- The blueprint has no tables yet.\n';

  /** The table that a column points to, and what happens when its row is deleted. */
  const reference = (column: SchemaColumn) => {
    if (/^_?id$/i.test(column.name)) return undefined;
    const target = planned.length ? targetOf({ name: column.name, type: 'string', nullable: true, json: false, note: rulesOf(column).rules }, planned) : undefined;
    const parent = target && tables.find((other) => other.table === target.name);
    if (!parent) return undefined;
    const [, action] = /on delete (cascade|set null|restrict|no action)/i.exec(rulesOf(column).rules) ?? [];
    return { parent, sql: `REFERENCES ${identifier(parent.table)}(id)${action ? ` ON DELETE ${action.toUpperCase()}` : ''}` };
  };

  // A table can only point to one that exists already.
  const sorted: SchemaTable[] = [];
  const visit = (table: SchemaTable, path: SchemaTable[]) => {
    if (sorted.includes(table) || path.includes(table)) return;
    for (const column of table.columns) {
      const found = reference(column);
      if (found) visit(found.parent, [...path, table]);
    }
    sorted.push(table);
  };
  tables.forEach((table) => visit(table, []));

  const made = new Set<SchemaTable>();
  const later: string[] = [];
  const indexes: string[] = [];
  const statements = sorted.map((table) => {
    made.add(table);
    const name = identifier(table.table);
    const columns = table.columns.filter((column, index, all) => words(column.name).length && all.findIndex((other) => identifier(other.name) === identifier(column.name)) === index);
    const keys = columns.filter((column) => /\bprimary key\b|\bpk\b/i.test(rulesOf(column).rules));
    const lines = columns.map((column) => {
      const { type, rules } = rulesOf(column);
      const isId = /^_?id$/i.test(column.name);
      const known = planned.find((item) => item.name === table.table)?.columns.find((item) => item.name === column.name);
      const sqlType = typeOf(type);
      const isKey = isId || (keys.length === 1 && keys[0] === column);
      const [, value] = VALUE.exec(rules) ?? [];
      const fallback = value ?? (isId && sqlType === 'UUID' ? 'gen_random_uuid()' : MADE_AT.test(column.name) && /^(TIMESTAMP|DATE)/.test(sqlType) ? 'now()' : undefined);
      const own = identifier(isId ? 'id' : column.name);
      const values = known ? allowedValues(known) : [];
      const check = /\bcheck\s*\(/i.exec(rules);
      const inside = check ? bracketsAt(rules, check.index + check[0].length - 1) : undefined;
      const found = reference(column);
      if (found) {
        indexes.push(`CREATE INDEX IF NOT EXISTS idx_${words(table.table).join('_')}_${words(column.name).join('_')} ON ${name} (${own});`);
        if (!made.has(found.parent)) later.push(`ALTER TABLE ${name} ADD FOREIGN KEY (${own}) ${found.sql};`);
      }
      return [
        `  ${own} ${sqlType}`,
        isKey ? 'PRIMARY KEY' : /\bnot null\b/i.test(rules) ? 'NOT NULL' : '',
        !isKey && /\bunique\b/i.test(rules) ? 'UNIQUE' : '',
        fallback ? `DEFAULT ${fallback}` : '',
        found && made.has(found.parent) ? found.sql : '',
        inside ? `CHECK (${inside})` : values.length > 1 ? `CHECK (${own} IN (${values.map((item) => `'${item.replace(/'/g, "''")}'`).join(', ')}))` : '',
      ].filter(Boolean).join(' ');
    });
    if (!columns.some((column) => /^_?id$/i.test(column.name))) {
      if (keys.length > 1) lines.push(`  PRIMARY KEY (${keys.map((column) => identifier(column.name)).join(', ')})`);
      else if (!keys.length) lines.unshift('  id UUID PRIMARY KEY DEFAULT gen_random_uuid()');
    }
    return `CREATE TABLE IF NOT EXISTS ${name} (\n${lines.join(',\n')}\n);`;
  });
  return `${[...statements, ...(later.length ? [later.join('\n')] : []), ...(indexes.length ? [indexes.join('\n')] : [])].join('\n\n')}\n`;
}
