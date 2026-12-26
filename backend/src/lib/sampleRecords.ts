import type { Blueprint, SchemaColumn } from './types';

export interface SampleRecords {
  title: string;
  singular: string;
  columns: { key: string; label: string }[];
  rows: Record<string, string>[];
}

/** Enough for a page to start with a few and add more without repeating itself. */
const ROWS = 8;
/** Tables that support an app but are not what people come to it for. */
const SUPPORT_TABLE = /^(users?|accounts?|profiles?|sessions?|roles?|permissions?|auth\w*|\w*tokens?|audit_?logs?|\w*settings)$/i;
/** Columns that would be hidden from people using the app, or cannot be shown in one cell. */
const HIDDEN_COLUMN = /^(id|uuid)$|(_id|Id)$|password|hash|token|secret|salt|^(created|updated|deleted)_?at$/i;
const HIDDEN_TYPE = /json|\[\]|array|bytea|blob|vector/i;

const words = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const singular = (text: string) =>
  /ies$/.test(text) ? text.replace(/ies$/, 'y')
    : /(ss|us|is)$/.test(text) ? text
      : /(ch|sh|x|ss)es$/.test(text) ? text.replace(/es$/, '')
        : text.replace(/s$/, '');

function sampleValue(column: SchemaColumn, row: number): string {
  const name = words(column.name);
  const type = column.type || '';
  const pick = (values: string[]) => values[row % values.length];
  const options = /enum/i.test(type) ? [...type.matchAll(/['"]([^'"]+)['"]/g)].map((match) => match[1]) : [];
  if (options.length) return sentence(words(pick(options)));
  if (/bool/i.test(type)) return pick(['Yes', 'No']);
  if (/\b(status|state|stage)\b/.test(name)) return pick(['New', 'In progress', 'Done']);
  if (/\bpriority\b/.test(name)) return pick(['Low', 'Medium', 'High']);
  if (/date|time/i.test(type)) return pick(['Today', 'Tomorrow', 'This week', 'Next week']);
  if (/int|numeric|decimal|float|double|real|serial|number|money/i.test(type)) return String(row + 1);
  if (/\bemail\b/.test(name)) return `person${row + 1}@example.com`;
  if (/\b(url|link|website|image|avatar|photo)\b/.test(name)) return `example.com/${row + 1}`;
  return `Sample ${name} ${row + 1}`;
}

/** Placeholder records shaped like the project's own data, so a starter page never shows unrelated figures. */
export function sampleRecords(bp: Pick<Blueprint, 'schema' | 'screens'>): SampleRecords {
  const tables = (bp.schema || []).map((table) => ({
    name: table.table,
    columns: (table.columns || []).filter(
      (column) => !HIDDEN_COLUMN.test(column.name) && !HIDDEN_TYPE.test(column.type || ''),
    ),
  })).filter((table) => table.columns.length > 0);
  const table = tables.find((candidate) => !SUPPORT_TABLE.test(candidate.name)) ?? tables[0];
  const screen = (bp.screens || []).find((item) => !/log ?in|sign|auth|register/i.test(item.name));

  const title = words(table?.name || screen?.name || '') || 'items';
  const columns: SchemaColumn[] = table?.columns.slice(0, 4) ?? [
    { name: 'name', type: 'text' },
    { name: 'status', type: 'text' },
  ];
  return {
    title: sentence(title),
    singular: singular(title),
    columns: columns.map((column) => ({ key: column.name, label: sentence(words(column.name)) })),
    rows: Array.from({ length: ROWS }, (_, row) =>
      Object.fromEntries(columns.map((column) => [column.name, sampleValue(column, row)])),
    ),
  };
}
