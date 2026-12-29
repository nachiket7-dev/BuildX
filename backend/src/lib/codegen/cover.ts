import type { Blueprint } from '../types';
import { hasSideMenu, menuOf } from './appFiles';
import { canFillIn, inputOf, isState, PICTURE, planApp, shopOf, type AppColumn, type AppPlan, type AppTable } from './appPlan';
import { makeExamples } from './exampleRows';
import { readTheme, type Theme } from './kit';
import { ASKS_FOR_TILES } from './pages/list';
import { byAdding } from './pages/overview';
import { choiceLabel, fieldLabel, isIcon, isLong, isMoney, isServing, isSetting, namingColumns, nounsOf, readableColumns, referencesOf, sentence } from './pages/parts';
import { addText, isFilledByApp } from './pages/rows';
import { themeFor } from './themes';

/** What the start page of an app shows, in short: enough to draw a small picture of it on a card. */
export interface AppCover {
  /** Red, green and blue values, such as "250 250 249". */
  colours: Record<'canvas' | 'surface' | 'line' | 'ink' | 'muted' | 'accent' | 'onAccent', string>;
  corners: string;
  heading: 'sans' | 'serif' | 'mono';
  menu: string[];
  /** Whether the menu is at the side. */
  side: boolean;
  /** The heading of the page. */
  title: string;
  /** What its button says. */
  action?: string;
  /** What the button of each entry says. */
  entryAction?: string;
  /** "parts" is what a page is planned to have, as long as nobody has written it. */
  kind: 'tiles' | 'rows' | 'overview' | 'fields' | 'parts';
  /** An overview says how many there are of its main things. */
  figures?: { label: string; count: number }[];
  /** What the page shows. Only an overview brings several lists together, which then have titles. */
  lists: { title?: string; entries: CoverEntry[] }[];
}

interface CoverEntry {
  name: string;
  /** Its price, state or something else that is short. */
  note?: string;
  /** An emoji. */
  sign?: string;
}

type Row = Record<string, unknown>;

const MOST_MENU = 6;
const MOST_ENTRIES = 6;
/** Of each list of an overview. */
const LATEST = 3;
const MOST_FIGURES = 3;
const LONGEST = 40;
/** What fits next to a name in half a page. */
const LONGEST_BESIDE = 12;
/** Says nothing at a glance. */
const CONTACT = /e_?mail|phone/i;

const short = (text: string) => (text.length > LONGEST ? `${text.slice(0, LONGEST - 1).trimEnd()}…` : text);

/** A value as people read it, if it takes few words. A date is left out, since a picture does not change every day. */
function brief(column: AppColumn, row: Row): string | undefined {
  const value = row[column.name];
  if (typeof value === 'number') return isMoney(column) ? value.toFixed(2) : String(value);
  if (typeof value !== 'string' || !value || column.date) return undefined;
  return short(isSetting(column) ? choiceLabel(value) : value.replace(/^https?:\/\//, ''));
}

/** What a row is called. Without a name of its own, it goes by what it belongs to, such as the client of an appointment. */
function nameIn(table: AppTable, row: Row, rows: Record<string, Row[]>, plan: AppPlan, seen: AppTable[] = [table]): string {
  const { one } = nounsOf(table);
  const { columns, isName } = namingColumns(table);
  const own = columns.map((column) => brief(column, row)).filter(Boolean).join(' ');
  if (isName && own) return columns[0].type === 'number' ? `${sentence(one)} ${own}` : short(own);
  const references = referencesOf(table, plan.tables).sort((a, b) => Number(isServing(a.column)) - Number(isServing(b.column)));
  for (const { column, target } of references) {
    const other = seen.includes(target) ? undefined : rows[target.name]?.find(({ id }) => id === row[column.name]);
    if (other) return nameIn(target, other, rows, plan, [...seen, target]);
  }
  return own || sentence(one);
}

function entryOf(table: AppTable, row: Row, rows: Record<string, Row[]>, plan: AppPlan): CoverEntry {
  const naming = namingColumns(table).columns;
  const free = readableColumns(table).filter((column) => !naming.includes(column) && !CONTACT.test(column.name));
  const picture = table.columns.find(({ name, type }) => PICTURE.test(name) && type.startsWith('string')) ?? table.columns.find(isIcon);
  const image = [row[picture?.name ?? '']].flat()[0];
  const sign = typeof image === 'string' ? image.replace(/^picture:/, '') : '';
  // What tells most in a word or two: what it costs, how it is, or what it is about.
  const notes = [free.find(isMoney), free.find(isState), free.find((column) => isSetting(column)), free.find((column) => column.type === 'string' && !column.date && !isLong(column)), free.find(isLong)];
  const note = notes.map((column) => column && brief(column, row)).find(Boolean);
  return {
    name: nameIn(table, row, rows, plan),
    ...(note ? { note } : {}),
    // Addresses of pictures are no use here.
    ...(sign && !/[\w/.:]/.test(sign) ? { sign } : {}),
  };
}

const headingOf = (font: string): AppCover['heading'] => (/mono/i.test(font) ? 'mono' : /(^|[\s,])serif/i.test(font) ? 'serif' : 'sans');

/** `css` is the file with the look of the app, if it was built already. */
export function coverOf(bp: Blueprint, css = ''): AppCover {
  const plan = planApp(bp);
  const rows = JSON.parse(makeExamples(plan) ?? '{}') as Record<string, Row[]>;
  const theme: Theme = /--canvas\s*:/.test(css) ? readTheme(css) : themeFor(bp);
  const { landing } = plan;
  const { page } = landing;
  const menu = menuOf(plan);
  const shown = (table: AppTable, most: number) => (rows[table.name] ?? []).slice(0, most).map((row) => entryOf(table, row, rows, plan));
  const beside = ({ note, ...entry }: CoverEntry): CoverEntry => ({ ...entry, ...(note && note.length <= LONGEST_BESIDE ? { note } : {}) });
  const canAdd = (table: AppTable) => table.owner !== 'id' && !isFilledByApp(plan, table)
    && plan.endpoints.some((endpoint) => endpoint.kind === 'create' && endpoint.table === table && !endpoint.params.length && canFillIn(endpoint, plan));

  const content = ((): Pick<AppCover, 'kind' | 'figures' | 'lists' | 'action' | 'entryAction'> => {
    const { table } = page;
    if (page.kind === 'overview') {
      const tables = page.lists!.map((list) => list.table!);
      const added = byAdding(tables).find(canAdd);
      const manyOf = (item: AppTable) => sentence(nounsOf(item).many);
      return {
        kind: 'overview', ...(added ? { action: addText(added) } : {}),
        figures: tables.slice(0, MOST_FIGURES).map((item) => ({ label: manyOf(item), count: rows[item.name]?.length ?? 0 })),
        lists: tables.slice(0, 2).map((item) => ({ title: manyOf(item), entries: shown(item, LATEST).map(beside) })),
      };
    }
    if (page.kind === 'list' && table) {
      const isSold = shopOf(plan)?.product === table;
      const asTiles = isSold || ASKS_FOR_TILES.test(landing.about) || table.columns.some((column) => isLong(column) || PICTURE.test(column.name));
      return {
        kind: asTiles ? 'tiles' : 'rows',
        ...(canAdd(table) ? { action: addText(table) } : {}),
        ...(isSold ? { entryAction: 'Add to cart' } : {}),
        lists: [{ entries: shown(table, MOST_ENTRIES) }],
      };
    }
    if (table && page.send) {
      const fields = inputOf(table, plan).slice(0, 3).map((column) => ({ name: fieldLabel(column) }));
      return { kind: 'fields', action: page.kind === 'create' ? addText(table) : 'Save', lists: [{ entries: fields }] };
    }
    const parts = landing.about.split(/,\s+(?![^(]*\))|;\s+/).map((part) => part.trim()).filter(Boolean);
    return { kind: 'parts', lists: [{ entries: parts.slice(0, 4).map((part) => ({ name: short(sentence(part)) })) }] };
  })();

  return {
    colours: { canvas: theme.canvas, surface: theme.surface, line: theme.line, ink: theme.ink, muted: theme.muted, accent: theme.accent, onAccent: theme['on-accent'] },
    corners: theme['radius-card'],
    heading: headingOf(theme['font-display']),
    menu: menu.slice(0, MOST_MENU).map(({ label }) => short(label)),
    side: hasSideMenu(menu, bp),
    title: short(landing.label),
    ...content,
  };
}
