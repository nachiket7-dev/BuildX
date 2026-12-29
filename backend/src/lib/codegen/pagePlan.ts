import type { Blueprint } from '../types';
import type { AppPlan, AppScreen } from './appPlan';
import { PAGE_WORDS, rankEndpoints, type AppEndpoint } from './endpoints';
import { inputColumns, isOptional, parentColumn, peopleTable, targetOf, type AppColumn, type AppTable } from './tables';
import { key, singular, words } from './words';

/** What each page of an app is, worked out from its name and the data that the app has. */

export type PageKind = 'entrance' | 'create' | 'edit' | 'details' | 'profile' | 'settings' | 'cart' | 'checkout' | 'list' | 'overview' | 'planned';

export interface PagePlan {
  /** "planned": it is about something that no table holds, such as the board of a game. */
  kind: PageKind;
  /** What it is about. */
  table?: AppTable;
  /** Loads what it shows. */
  load?: AppEndpoint;
  /** Stores what people fill in. */
  send?: AppEndpoint;
  /** The lists that an overview brings together. */
  lists?: AppEndpoint[];
}

// ─── What people can fill in ───────────────────────────────

/** What pages are planned from. */
type Parts = Pick<AppPlan, 'tables' | 'endpoints'> & { screens: { name: string }[] };

/** The columns of the type for what people fill in. It is made for adding a row, whose place an address may already say. */
export function inputOf(table: AppTable, plan: Parts): AppColumn[] {
  const { endpoints } = plan;
  const columns = inputColumns(table, endpoints.find((endpoint) => endpoint.kind === 'create' && endpoint.table === table));
  if (shopOf(plan)?.order !== table) return columns;
  // The shop knows what an order costs. How far it is only changes later.
  const changes = endpoints.some((endpoint) => endpoint.kind === 'update' && endpoint.table === table);
  return columns.filter((column) => !isCost(column) && (changes || !isState(column)));
}

/** The function that lists what people can choose from for a column such as "hike_id". */
export function choicesFor(column: AppColumn, table: AppTable, plan: Parts, auth: boolean): { target: AppTable; list?: AppEndpoint } | undefined {
  const target = targetOf(column, plan.tables);
  // A category goes under another one from the list. What a reply is about is not chosen from one.
  if (!target || (target === table && /(comment|reply|replies|message|review|answer|post)s?$/i.test(table.name))) return undefined;
  const list = plan.endpoints.find((endpoint) => endpoint.kind === 'list' && endpoint.table === target && !endpoint.params.length && (auth || !endpoint.auth));
  return { target, list };
}

const isId = (name: string) => /(_id|Id)$/.test(name);

/** Whether people can fill in such a form: it asks for something, and never for an id that they cannot know. */
export function canFillIn(endpoint: AppEndpoint | undefined, plan: Parts, given: AppColumn[] = []): boolean {
  if (!endpoint?.table) return false;
  const { table } = endpoint;
  const columns = inputOf(table, plan).filter((column) => !given.includes(column));
  return columns.some((column) => !column.json)
    && columns.every((column) => isOptional(column) || !isId(column.name) || Boolean(choicesFor(column, table, plan, endpoint.auth)?.list));
}

// ─── Shops ─────────────────────────────────────────────────

/** An app in which people put things into a cart and order them. */
export interface Shop {
  /** What is for sale. */
  product: AppTable;
  products: AppEndpoint;
  price: AppColumn;
  /** An order, and what belongs to it. */
  order: AppTable;
  create: AppEndpoint;
  lines: { table: AppTable; order: string; product: string; quantity: string; price?: string };
  /** Stores how an order is paid, if the app does that. */
  pay?: AppEndpoint;
}

const CART = /\b(cart|basket|shopping bag)\b/i;
const CHECKOUT = /\bcheck-?\s?out\b|\border summary\b|\bplace (an )?order\b/i;
const PRICE = /^((unit|sale|base|list|retail)_?)?(price|cost)(_?(amount|usd|eur|inr|gbp))?$/i;
const AMOUNT = /total|amount|price|cost|subtotal/i;

export const isCost = (column: AppColumn) => column.type === 'number' && AMOUNT.test(column.name);
export const isState = (column: AppColumn) => /^(status|state)$|_(status|state)$/i.test(column.name);

/** Columns of a new order that the app fills in by itself. */
export const isDerived = (column: AppColumn, product: AppTable, tables: AppTable[]): boolean => {
  const target = targetOf(column, tables);
  return isCost(column)
    || column.date === 'day' || column.date === 'moment'
    || isState(column)
    || Boolean(target && product.columns.some((other) => other.name === column.name && targetOf(other, tables) === target));
};

export function shopOf(plan: Parts): Shop | undefined {
  const { tables, endpoints, screens } = plan;
  if (!screens.some(({ name }) => CART.test(name) || CHECKOUT.test(name))) return undefined;
  const order = tables.find((table) => ['order', 'purchase'].includes(key(table.name)));
  const create = endpoints.find((endpoint) => endpoint.kind === 'create' && endpoint.table === order && !endpoint.params.length);
  if (!order || !create) return undefined;
  for (const lines of tables) {
    const toOrder = lines === order ? undefined : parentColumn(lines, order);
    const quantity = lines.columns.find((column) => column.type === 'number' && /^(quantity|qty|count|amount)$/i.test(column.name));
    if (!toOrder || !quantity) continue;
    for (const product of tables) {
      const products = endpoints.find((endpoint) => endpoint.kind === 'list' && endpoint.table === product && !endpoint.params.length && !endpoint.auth);
      const price = product.columns.find((column) => column.type === 'number' && !column.nullable && PRICE.test(column.name));
      const toProduct = lines.columns.find((column) => column.name !== toOrder && targetOf(column, tables) === product);
      if (!products || !price || !toProduct) continue;
      const known = [toOrder, toProduct.name, quantity.name];
      const paid = lines.columns.find((column) => column.type === 'number' && PRICE.test(column.name));
      const complete = inputColumns(lines).every((column) => known.includes(column.name) || column === paid || isOptional(column));
      const canOrder = inputColumns(order).every((column) => isOptional(column) || isDerived(column, product, tables) || (!isId(column.name) && !column.json));
      if (!complete || !canOrder) continue;
      const pay = endpoints.find(({ kind, table, params }) => kind === 'create' && !params.length && table && table !== order && /payment|transaction/i.test(table.name)
        && inputColumns(table).every((column) => isOptional(column) || targetOf(column, tables) === order || isDerived(column, product, tables) || /method|type|provider/i.test(column.name)));
      return {
        product, products, price, order, create,
        lines: { table: lines, order: toOrder, product: toProduct.name, quantity: quantity.name, ...(paid ? { price: paid.name } : {}) },
        ...(pay ? { pay } : {}),
      };
    }
  }
  return undefined;
}

// ─── Pages ─────────────────────────────────────────────────

const GENERIC = /^(item|entry|record|row|data|list|info)$/;
/** The words that say what the rows of a table are: "gear" for "gear_items". */
const topicOf = (table: AppTable) => {
  const all = words(table.name).map(singular);
  const rest = all.filter((word) => !GENERIC.test(word));
  return rest.length ? rest : all;
};
const subjectOf = (name: string) => words(name.replace(PAGE_WORDS, ' ')).map(singular);
const isSettings = (table: AppTable) => /^(setting|preference|config|configuration|option)$/.test(topicOf(table).slice(-1)[0]);

const OVERVIEW = /\b(dashboard|overview|home|start|summary|today|insights?|reports?|statistics|stats|analytics|metrics|console|welcome|activity)\b/i;
/** Pages for writing something new, whose name does not say what it is. */
const WRITES = /^(write|compose|editor|publish|new|create|upload|submit)$/i;
const SHOWS_ROWS = '(?:list|cards?|table|grid|history|feed|gallery|directory|catalog(?:ue)?|results|board|calendar|timeline)';

/** How clearly the name of a page says that it is about these rows. */
function fits(subject: string[], route: string, { table, resource }: AppEndpoint): number {
  const topic = topicOf(table!);
  const name = subject.join('');
  if (name && [key(table!.name), words(table!.type).join(''), key(resource)].includes(name)) return 4;
  if (route.split('/')[1] === resource) return 3;
  if (topic.every((word) => subject.includes(word))) return 2;
  return subject.length && !isSettings(table!) && subject.every((word) => topic.includes(word)) && subject.includes(topic[topic.length - 1]) ? 1 : 0;
}

/** Where a text speaks of these rows, such as "Trail cards", or -1. */
function mention(text: string, table: AppTable, shown: boolean): number {
  const topic = topicOf(table).join('[\\s_-]*');
  return text.search(new RegExp(shown ? `^${topic}\\w{0,2}\\b|\\b(?:list|table|cards?|grid) of (?:\\w+ )?${topic}|\\b${topic}\\w{0,2} ${SHOWS_ROWS}\\b` : `\\b${topic}`, 'i'));
}

export function planPages(plan: Omit<AppPlan, 'landing'>, bp: Blueprint): Map<AppScreen, PagePlan> {
  const { endpoints, tables, screens } = plan;
  const shop = shopOf(plan);
  const known = endpoints.filter((endpoint) => endpoint.table && !endpoint.repeats);
  const lists = known.filter((endpoint) => endpoint.kind === 'list' && !endpoint.params.length);
  const one = (kind: AppEndpoint['kind'], table?: AppTable) => known.find((endpoint) => endpoint.kind === kind && endpoint.table === table && !endpoint.self && !endpoint.parent);
  const self = (kind: AppEndpoint['kind']) => known.find((endpoint) => endpoint.kind === kind && endpoint.self);

  return new Map(screens.map((screen): [AppScreen, PagePlan] => {
    const { name, about, route, params } = screen;
    if (screen.entrance) return [screen, { kind: 'entrance' }];
    const subject = subjectOf(name);
    const ranked = rankEndpoints(screen, lists, bp);
    const place = (endpoint: AppEndpoint) => (ranked.includes(endpoint) ? ranked.indexOf(endpoint) : ranked.length);
    /** The rows that the page is named after. */
    const [best] = lists.map((list) => ({ list, score: fits(subject, route, list) })).filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || place(a.list) - place(b.list));
    const settle = (): PagePlan => {
      const resource = route.split('/')[1];
      // An own page of the signed-in person.
      if (self('item') && (/^(my )?(profile|account)\b|^me$/i.test(name.trim()) || /^\/(me|profile|account)$/.test(route))) {
        return { kind: 'profile', table: peopleTable(tables), load: self('item'), send: self('update') };
      }
      if (params.length === 1) {
        const load = known.find((endpoint) => endpoint.kind === 'item' && !endpoint.parent && !endpoint.self && endpoint.resource === resource) ?? one('item', best?.list.table);
        if (!load?.table) return { kind: 'planned' };
        const send = one('update', load.table);
        return /\/edit$/.test(route) && canFillIn(send, plan) ? { kind: 'edit', table: load.table, load, send } : { kind: 'details', table: load.table, load };
      }
      if (params.length) return { kind: 'planned' };
      if (shop && CART.test(name)) return { kind: 'cart', table: shop.order };
      if (shop && CHECKOUT.test(name)) return { kind: 'checkout', table: shop.order, send: shop.create };
      if (best && isSettings(best.list.table!)) {
        const { table } = best.list;
        const send = [one('update', table), one('create', table)].find((endpoint) => canFillIn(endpoint, plan));
        if (send) return { kind: 'settings', table, load: best.list, send };
      }
      const writes = WRITES.test(name.trim());
      const isForm = writes || /\/(new|create|add)$/.test(route) || /\bform\b/i.test(name)
        || (/\b(form|submit)\b/i.test(about) && !new RegExp(`\\b(${SHOWS_ROWS}|details)\\b`, 'i').test(about));
      if (isForm) {
        const creates = known.filter((endpoint) => endpoint.kind === 'create' && !endpoint.params.length && canFillIn(endpoint, plan));
        const send = creates.find((endpoint) => endpoint.resource === resource) ?? creates.map((endpoint) => ({ endpoint, score: fits(subject, route, endpoint) }))
          .filter((item) => item.score > 0).sort((a, b) => b.score - a.score)[0]?.endpoint ?? (writes ? creates[0] : undefined);
        if (send) return { kind: 'create', table: send.table, send };
      }
      if (best && best.score > 1) return { kind: 'list', table: best.list.table, load: best.list };
      const named = (shown: boolean) => lists.map((list) => ({ list, at: mention(about, list.table!, shown) })).filter((item) => item.at >= 0).sort((a, b) => a.at - b.at)
        .map((item) => item.list).filter((list, index, all) => all.findIndex((other) => other.table === list.table) === index);
      if (OVERVIEW.test(name)) {
        const main = lists.filter((list) => !isSettings(list.table!) && list.table!.owner !== 'id');
        const chosen = (named(false).length ? named(false) : main).slice(0, 4);
        if (chosen.length) return { kind: 'overview', lists: chosen };
      }
      // "My Learning" with "Enrolled courses" is about the own rows that lead to courses.
      const mine = /^my\b/i.test(name) ? lists.filter(({ table }) => table!.owner && table!.owner !== 'id')
        .find(({ table }) => [table!, ...table!.columns.flatMap((column) => targetOf(column, tables) ?? [])].some((item) => item.owner !== 'id' && mention(about, item, false) >= 0)) : undefined;
      const first = best?.list ?? mine ?? named(true)[0];
      if (first) return { kind: 'list', table: first.table, load: first };
      // Without settings to store, there is still the own account.
      return /\b(settings|preferences)\b/i.test(name) && self('item') ? { kind: 'profile', table: peopleTable(tables), load: self('item'), send: self('update') } : { kind: 'planned' };
    };
    return [screen, settle()];
  }));
}

/** The page that lists these rows, shows one of them, or adds one. */
export const pageFor = (plan: AppPlan, kind: PageKind, table?: AppTable, except?: AppScreen): AppScreen | undefined =>
  plan.screens.find((screen) => screen !== except && screen.page.kind === kind && (!table || screen.page.table === table));
