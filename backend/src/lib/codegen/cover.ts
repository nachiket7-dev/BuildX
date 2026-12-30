import type { Blueprint } from '../types';
import { hasSideMenu, menuOf } from './appFiles';
import {
  canFillIn, inputOf, INTERNAL, isState, pageFor, PICTURE, planApp, shopOf, singular, targetOf, words,
  type AppColumn, type AppPlan, type AppScreen, type AppTable,
} from './appPlan';
import { belongingsOf } from './belongings';
import { profileColumns } from './contract';
import { makeExamples } from './exampleRows';
import { readTheme, type Theme } from './kit';
import { headingOf } from './pages/details';
import { ASKS_FOR_TILES } from './pages/list';
import { byAdding } from './pages/overview';
import { choiceLabel, fieldLabel, isIcon, isLong, isMoney, isServing, isSetting, labelOf, namingColumns, nounsOf, readableColumns, referencesOf, sentence } from './pages/parts';
import { addText, isFilledByApp } from './pages/rows';
import { themeFor } from './themes';

/** What a page of an app shows, in short: enough to draw a small picture of it. */
export interface AppCover {
  /** Red, green and blue values, such as "250 250 249". */
  colours: Record<'canvas' | 'surface' | 'line' | 'ink' | 'muted' | 'accent' | 'onAccent', string>;
  corners: string;
  heading: 'sans' | 'serif' | 'mono';
  menu: string[];
  /** The place of this page in the menu, if it is there. */
  current?: number;
  /** Whether the menu is at the side. */
  side: boolean;
  /** The heading of the page. */
  title: string;
  /** What its button says. */
  action?: string;
  /** What the button of each entry says. */
  entryAction?: string;
  /**
   * "facts" is all about one thing, with a list of what belongs to it. "parts" is what a page is
   * planned to have, as long as nobody has written it.
   */
  kind: 'tiles' | 'rows' | 'overview' | 'fields' | 'entrance' | 'facts' | 'cart' | 'parts';
  /** An overview says how many there are of its main things. */
  figures?: { label: string; count: number }[];
  /** What everything in a cart costs. */
  total?: string;
  /** What the page shows. Lists have titles where there are several. */
  lists: { title?: string; entries: CoverEntry[] }[];
}

/** The pictures of a project: the page that its app starts with, and the screens of the blueprint by their names. */
export interface AppPictures {
  start: AppCover;
  screens: { name: string; cover: AppCover }[];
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
/** Of a list that has something next to it. */
const LATEST = 3;
const MOST_FACTS = 4;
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

/** `parent` is what the row stands next to, so it does not go by its name. */
function entryOf(table: AppTable, row: Row, rows: Record<string, Row[]>, plan: AppPlan, parent?: AppTable): CoverEntry {
  const naming = namingColumns(table).columns;
  const free = readableColumns(table).filter((column) => !naming.includes(column) && !CONTACT.test(column.name));
  const picture = table.columns.find(({ name, type }) => PICTURE.test(name) && type.startsWith('string')) ?? table.columns.find(isIcon);
  const image = [row[picture?.name ?? '']].flat()[0];
  const sign = typeof image === 'string' ? image.replace(/^picture:/, '') : '';
  // What tells most in a word or two: what it costs, how it is, or what it is about.
  const notes = [free.find(isMoney), free.find(isState), free.find((column) => isSetting(column)), free.find((column) => column.type === 'string' && !column.date && !isLong(column)), free.find(isLong)];
  const note = notes.map((column) => column && brief(column, row)).find(Boolean);
  return {
    name: nameIn(table, row, rows, plan, parent ? [table, parent] : [table]),
    ...(note ? { note } : {}),
    // Addresses of pictures are no use here.
    ...(sign && !/[\w/.:]/.test(sign) ? { sign } : {}),
  };
}

const fontOf = (font: string): AppCover['heading'] => (/mono/i.test(font) ? 'mono' : /(^|[\s,])serif/i.test(font) ? 'serif' : 'sans');

/**
 * Draws the pages of an app, which have their look, menu and examples in common. `css` is the file
 * with the look of the app, if it was built already.
 */
function artistFor(bp: Blueprint, css: string): { plan: AppPlan; draw: (screen: AppScreen) => AppCover } {
  const plan = planApp(bp);
  const { tables, endpoints } = plan;
  const shop = shopOf(plan);
  const rows = JSON.parse(makeExamples(plan) ?? '{}') as Record<string, Row[]>;
  const theme: Theme = /--canvas\s*:/.test(css) ? readTheme(css) : themeFor(bp);
  const menu = menuOf(plan);
  const rowsOf = (table: AppTable) => rows[table.name] ?? [];
  const entries = (table: AppTable, most: number) => rowsOf(table).slice(0, most).map((row) => entryOf(table, row, rows, plan));
  const beside = ({ note, ...entry }: CoverEntry): CoverEntry => ({ ...entry, ...(note && note.length <= LONGEST_BESIDE ? { note } : {}) });
  const manyOf = (table: AppTable) => sentence(nounsOf(table).many);
  const canAdd = (table: AppTable) => table.owner !== 'id' && !isFilledByApp(plan, table)
    && endpoints.some((endpoint) => endpoint.kind === 'create' && endpoint.table === table && !endpoint.params.length && canFillIn(endpoint, plan));

  /** What is known about one row, without what stands above it already. */
  const facts = (table: AppTable, row: Row, above: AppColumn[] = []): CoverEntry[] => readableColumns(table).flatMap((column) => {
    const note = above.includes(column) ? undefined : brief(column, row);
    return note ? [{ name: fieldLabel(column), note }] : [];
  }).slice(0, MOST_FACTS);

  /** What belongs to this row, as far as people see it on this page. What its plan names first comes first. */
  const belonging = (table: AppTable, row: Row, { about, auth }: AppScreen): AppCover['lists'] => {
    const lists = endpoints.filter((endpoint) => endpoint.kind === 'list' && !endpoint.repeats && (auth || !endpoint.auth) && endpoint.params.length === (endpoint.parent === table ? 1 : 0));
    const inside = belongingsOf(table, tables).filter(({ through }) => !through);
    const place = (other: AppTable) => {
      const at = about.search(new RegExp(`\\b${nounsOf(other).one.split(' ').slice(-1)[0]}|\\b${singular(words(other.name).slice(-1)[0])}`, 'i'));
      return at < 0 ? about.length : at;
    };
    return tables.flatMap((other) => {
      const isShown = other !== table && other.owner !== 'id' && !INTERNAL.test(other.name) && (lists.some((list) => list.table === other) || inside.some((item) => item.table === other));
      const column = isShown ? other.columns.find((item) => item.name !== 'id' && targetOf(item, tables) === table) : undefined;
      const own = column ? rowsOf(other).filter((item) => item[column.name] === row.id) : [];
      return own.length ? [{ other, own }] : [];
    }).sort((a, b) => place(a.other) - place(b.other))
      .map(({ other, own }) => ({ other, title: headingOf(other, table), entries: own.slice(0, LATEST).map((item) => beside(entryOf(other, item, rows, plan, table))) }))
      // Rows without a name or a value, such as visits, say nothing.
      .filter(({ other, entries: shown }) => shown.some(({ name, note }) => note || name !== sentence(nounsOf(other).one)))
      .slice(0, 1).map(({ title, entries: shown }) => ({ title, entries: shown }));
  };

  /** What someone buys. An order says how many, and a cart is where people change that. */
  const bought = (isOrder: boolean): Pick<AppCover, 'lists' | 'total'> => {
    const { product, price } = shop!;
    const some = rowsOf(product).slice(0, LATEST);
    const costs = some.map((row) => Number(row[price.name]) || 0);
    return {
      lists: [{ entries: some.map((row, index) => ({ name: short(`${isOrder ? '1 × ' : ''}${nameIn(product, row, rows, plan)}`), note: costs[index].toFixed(2) })) }],
      total: costs.reduce((sum, cost) => sum + cost, 0).toFixed(2),
    };
  };

  const contentOf = (screen: AppScreen): Pick<AppCover, 'kind' | 'figures' | 'total' | 'lists' | 'action' | 'entryAction'> & { title?: string } => {
    const { page, about, entrance } = screen;
    const { table } = page;
    if (page.kind === 'entrance') {
      const isNew = entrance === 'signUp';
      const asked = [...(isNew ? profileColumns(plan).slice(0, 1).map(({ name }) => labelOf(name)) : []), 'Email', 'Password'];
      return { kind: 'entrance', title: isNew ? 'Create your account' : 'Sign in', action: isNew ? 'Create account' : 'Sign in', lists: [{ entries: asked.map((name) => ({ name })) }] };
    }
    if (page.kind === 'cart' || page.kind === 'checkout') {
      const leadsOn = page.kind === 'cart' && pageFor(plan, 'checkout', undefined, screen);
      return { kind: 'cart', action: leadsOn ? 'Go to checkout' : `Place ${nounsOf(shop!.order).one}`, ...bought(!leadsOn) };
    }
    if (page.kind === 'overview') {
      const listed = page.lists!.map((list) => list.table!);
      const added = byAdding(listed).find(canAdd);
      return {
        kind: 'overview', ...(added ? { action: addText(added) } : {}),
        figures: listed.slice(0, MOST_FIGURES).map((item) => ({ label: manyOf(item), count: rowsOf(item).length })),
        lists: listed.slice(0, 2).map((item) => ({ title: manyOf(item), entries: entries(item, LATEST).map(beside) })),
      };
    }
    if (page.kind === 'list' && table) {
      const isSold = shop?.product === table;
      const asTiles = isSold || ASKS_FOR_TILES.test(about) || table.columns.some((column) => isLong(column) || PICTURE.test(column.name));
      return {
        kind: asTiles ? 'tiles' : 'rows',
        ...(canAdd(table) ? { action: addText(table) } : {}),
        ...(isSold ? { entryAction: 'Add to cart' } : {}),
        lists: [{ entries: entries(table, MOST_ENTRIES) }],
      };
    }
    const [row] = table ? rowsOf(table) : [];
    if (table && row && (page.kind === 'details' || page.kind === 'profile')) {
      const naming = namingColumns(table);
      const isTitle = page.kind === 'details' && naming.isName;
      const known = facts(table, row, isTitle ? naming.columns : []);
      const lists = [...(known.length ? [{ entries: known }] : []), ...(page.kind === 'details' ? belonging(table, row, screen) : [])];
      if (lists.length) {
        return {
          kind: 'facts',
          ...(page.kind === 'details' ? { title: isTitle ? nameIn(table, row, rows, plan) : sentence(nounsOf(table).one) } : {}),
          ...(shop?.product === table ? { action: 'Add to cart' } : {}),
          lists,
        };
      }
    }
    if (table && page.send) {
      const fields = inputOf(table, plan).slice(0, 3).map((column) => ({ name: fieldLabel(column) }));
      return { kind: 'fields', action: page.kind === 'create' ? addText(table) : 'Save', lists: [{ entries: fields }] };
    }
    const parts = about.split(/,\s+(?![^(]*\))|;\s+/).map((part) => part.trim()).filter(Boolean);
    return { kind: 'parts', lists: [{ entries: parts.slice(0, 4).map((part) => ({ name: short(sentence(part)) })) }] };
  };

  return {
    plan,
    draw: (screen) => {
      const { title = screen.label, ...content } = contentOf(screen);
      const current = menu.indexOf(screen);
      return {
        colours: { canvas: theme.canvas, surface: theme.surface, line: theme.line, ink: theme.ink, muted: theme.muted, accent: theme.accent, onAccent: theme['on-accent'] },
        corners: theme['radius-card'],
        heading: fontOf(theme['font-display']),
        menu: menu.slice(0, MOST_MENU).map(({ label }) => short(label)),
        ...(current >= 0 ? { current } : {}),
        side: hasSideMenu(menu, bp),
        title: short(title),
        ...content,
      };
    },
  };
}

/** The picture of the page that an app starts with. */
export function coverOf(bp: Blueprint, css = ''): AppCover {
  const { plan, draw } = artistFor(bp, css);
  return draw(plan.landing);
}

export function picturesOf(bp: Blueprint, css = ''): AppPictures {
  const { plan, draw } = artistFor(bp, css);
  return { start: draw(plan.landing), screens: plan.screens.map((screen) => ({ name: screen.name, cover: draw(screen) })) };
}
