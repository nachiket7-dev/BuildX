import { canFillIn, ownership, pageFor, PICTURE, shopOf, type AppColumn, type AppEndpoint, type AppPlan, type AppScreen, type AppTable } from '../appPlan';
import { authorIn } from '../authors';
import { attribute, quote } from '../codeStrings';
import { formFor, givenName } from './form';
import { indent, isDate, isIcon, isMoney, isShare, isStars, labelOf, nounsOf, sentence, valueOf, variablesOf, withArticle, type Fact, type PageCode, type Title } from './parts';

/** How rows look on a page, and what people can do with them there. */

// ─── What goes where ───────────────────────────────────────

export interface Look {
  /** What a row is called. Reviews and the like have no name, and are known by who wrote them, or by their stars. */
  title?: Title;
  /** Who it is from, if others see it. */
  author?: Fact;
  stars?: Fact;
  picture?: AppColumn;
  /** Its state or kind. */
  badge?: Fact;
  /** Its price, or how much it was. */
  amount?: Fact;
  long?: Fact;
  rest: Fact[];
}

/** Roles that need no word of their own: "By Maya", but "Host: Maya". */
const WRITER = /^(user|account|profile|member|customer|author|creator|created|maker|writer|poster|posted|uploader|uploaded|added|submitted)/i;

/** `load` is the function that the rows come with. */
export function lookOf(page: PageCode, table: AppTable, except: AppColumn[] = [], load = page.screen.page.load?.table === table ? page.screen.page.load : page.listOf(table)): Look {
  const name = page.nameFor(table, except);
  const facts = page.factsOf(table, except);
  const stars = facts.find(({ column }) => isStars(table, column));
  const from = authorIn(table, load, page.plan);
  const author: Fact | undefined = from && {
    column: from.name, kind: 'author', label: WRITER.test(from.id.name) ? 'By' : labelOf(from.id.name),
    text: (row) => valueOf(row, from.name.name), show: (row) => `{${valueOf(row, from.name.name)}}`,
  };
  const title = (author ?? stars) && !name.isName ? undefined : name;
  const free = facts.filter((fact) => fact !== stars && !title?.columns.includes(fact.column));
  const badge = free.find(({ kind }) => kind === 'choice');
  const amount = free.find(({ column }) => isMoney(column));
  const long = free.find(({ kind }) => kind === 'long');
  return {
    title, author, stars, badge, amount, long,
    picture: table.columns.find(({ name: column, type }) => PICTURE.test(column) && /^string(\[\])?$/.test(type)) ?? table.columns.find(isIcon),
    rest: free.filter((fact) => ![badge, amount, long].includes(fact) && fact.kind !== 'long'),
  };
}

/** The address of its picture as code. */
export const pictureOf = (column: AppColumn, row: string) => (column.type.endsWith('[]') ? `${valueOf(row, column.name)}${column.nullable ? '?.' : ''}[0]` : valueOf(row, column.name));

/** What a row is called, as code for a text. */
export const nameOf = (look: Look, table: AppTable, row: string) => look.title?.code(row) ?? quote(sentence(nounsOf(table).one));

/** A fact that people understand without its label, as code: "12 km", "Level 3", "Progress 60%" or "3 May 2026". */
export function brief(page: PageCode, { column, kind, label, text }: Fact, row: string): string {
  const value = valueOf(row, column.name);
  if (kind === 'flag') return `${value} && ${quote(label)}`;
  if (kind === 'author') return `${value} && \`${label}${label === 'By' ? '' : ':'} \${${value}}\``;
  if (kind !== 'number' || isMoney(column)) return text(row);
  page.lib('format', 'formatNumber');
  const [, name = label, unit] = /^(.*) \((.+)\)$/.exec(label) ?? [];
  const words = unit ? `\`\${formatNumber(${value})} ${unit}\`` : `\`${name} \${formatNumber(${value})}${isShare(column) ? '%' : ''}\``;
  return column.nullable ? `${value} !== null && ${words}` : words;
}

const MOST_FACTS = 3;

/** Several parts of a page where one is wanted. */
export const together = (parts: string[]): string => {
  const list = parts.filter(Boolean);
  if (list.length === 1 && !list[0].startsWith('{')) return list[0];
  const short = `<>${list.join('')}</>`;
  return short.length < 100 ? short : `(\n  <>\n${list.map((part) => indent(part, 4)).join('\n')}\n  </>\n)`;
};

/** The values of the components "Row" and "Tile" for a row, as attributes, and the text inside. */
export function rowContent(page: PageCode, table: AppTable, look: Look, row: string, { details, actions = [], amount, most = MOST_FACTS }: {
  /** The page with everything about a row. */
  details?: AppScreen;
  actions?: string[];
  /** Another amount than the one of the row, as code. */
  amount?: string;
  most?: number;
} = {}): { attributes: string[]; text: string } {
  const { title, author, stars, badge, long, rest } = look;
  if (stars) page.ui('Stars');
  const starsOf = stars && `<Stars value={${valueOf(row, stars.column.name)}${stars.column.nullable ? ' ?? 0' : ''}} />`;
  const noun = quote(sentence(nounsOf(table).one));
  const name = title ? title.code(row) : author && `${author.text(row)} ?? ${noun}`;
  const linked = details && page.link(page.address(details, `${row}.id`), '', name ? `{${name}}` : `Open ${nounsOf(table).one}`);
  const shown = rest.filter(({ kind }) => kind !== 'address');
  // When something begins and ends is one thing to know.
  const [end, start] = [/(^|_)(end|ends|finish|finishes|until|check_?out|arrival)(_|$)|[a-z]End/i, /(^|_)(start|starts|begin|begins|from|check_?in|departure)(_|$)|^start/i]
    .map((name) => shown.find((fact) => isDate(fact.column) && fact.column.date === 'moment' && name.test(fact.column.name)));
  const facts = [...(title && author ? [author] : []), ...shown.filter((fact) => !start || fact !== end).slice(0, most)].map((fact) => {
    if (fact !== start || !end) return brief(page, fact, row);
    page.lib('format', 'formatPeriod');
    return `formatPeriod(${valueOf(row, fact.column.name)}, ${valueOf(row, end.column.name)})`;
  });
  const worth = amount ?? look.amount?.text(row);
  const extra = name && starsOf ? starsOf : badge?.show(row);
  const list = actions.filter(Boolean);
  return {
    attributes: [
      `title={${linked ?? name ?? starsOf ?? noun}}`,
      ...(extra ? [extra.startsWith('{') ? `badge=${extra}` : `badge={${extra}}`] : []),
      ...(facts.length ? [`facts={[${facts.join(', ')}]}`] : []),
      ...(worth ? [`value={${worth}}`] : []),
      ...(list.length ? [`actions={${together(list)}}`] : []),
    ],
    text: long ? `{${long.text(row)}}` : '',
  };
}

/** `<Row …>` for one row, or `<Tile …>`. */
export function element(name: 'Row' | 'Tile', key: string, { attributes, text }: { attributes: string[]; text: string }): string {
  const all = [`key={${key}}`, ...attributes];
  const close = text ? `>${text}</${name}>` : ' />';
  const short = `<${name} ${all.join(' ')}${close}`;
  return short.length < 130 ? short : `<${name}\n${all.map((item) => indent(item, 2)).join('\n')}\n${text ? `>\n  ${text}\n</${name}>` : '/>'}`;
}

// ─── What can be done with them ────────────────────────────

/** Tables that a shop or the app itself fills. A form for them would make no sense. */
const COUNTED = /analytic|metric|statistic|\bstats\b|(^|_)(click|view|impression|event_?log|histor(y|ies))s?$|(page|link|site|url)_?visits?$/i;

export function isFilledByApp(plan: AppPlan, table: AppTable): boolean {
  const shop = shopOf(plan);
  return COUNTED.test(table.name) || (shop !== undefined && [shop.order, shop.lines.table, shop.pay?.table].includes(table));
}

/** The functions that change and delete a row, if the people who see it here may use them. */
export function changesOf(page: PageCode, table: AppTable, load: AppEndpoint): { update?: AppEndpoint; remove?: AppEndpoint } {
  const { plan } = page;
  const { endpoints, tables, accounts } = plan;
  // Among the rows of several people, only the server knows which ones are one's own.
  if (table.owner === 'id' || (accounts && !load.auth && ownership(table, tables))) return {};
  const find = (kind: AppEndpoint['kind']) => endpoints.find((endpoint) => endpoint.kind === kind && endpoint.table === table && !endpoint.self && !endpoint.parent && !endpoint.repeats && page.allows(endpoint));
  const update = isFilledByApp(plan, table) ? undefined : find('update');
  return { update: canFillIn(update, plan) ? update : undefined, remove: find('remove') };
}

/** A form in a window, or the page that has it. */
export interface Adding {
  /** The button or link that opens it. */
  button: string;
  /** The window, as code for the end of the page. */
  dialog: string;
  /** What the form needs to know about the page, as attributes. */
  given: string;
}

/** What the button for adding a row says. */
export const addText = (table: AppTable) => {
  const { one } = nounsOf(table);
  return /review|testimonial|feedback|comment/.test(one) ? `Write ${withArticle(one)}` : `Add ${one}`;
};

/**
 * The way to add a row. `parent` is what the new row belongs to: the column that points to it, and
 * its id as code. `saved` is what happens afterwards, as code.
 */
export function addingTo(page: PageCode, table: AppTable, saved: string, { parent, small = false }: {
  parent?: { table: AppTable; column: AppColumn; id: string };
  small?: boolean;
} = {}): Adding | undefined {
  const { plan, screen } = page;
  if (isFilledByApp(plan, table) || table.owner === 'id') return undefined;
  const size = small ? ' size="sm"' : '';
  const ownPage = parent ? undefined : pageFor(plan, 'create', table, screen);
  if (ownPage) {
    page.ui('buttonClass');
    return { button: page.link(attribute(page.route(ownPage)), `{buttonClass(${small ? "{ size: 'sm' }" : ''})}`, addText(table)), dialog: '', given: '' };
  }
  const given = parent ? [parent.column] : [];
  const creates = plan.endpoints.filter((endpoint) => endpoint.kind === 'create' && endpoint.table === table && !endpoint.repeats);
  const inside = parent && creates.find((endpoint) => endpoint.parent === parent.table && canFillIn(endpoint, plan));
  const create = inside ?? creates.find((endpoint) => !endpoint.params.length && canFillIn(endpoint, plan, given));
  if (!create) return undefined;
  const form = formFor(page, table, { create, given: inside ? [] : given });
  const [open, setOpen] = page.state(`adding${table.type}`, 'false');
  const text = addText(table);
  page.ui('Button', 'Dialog');
  const values = parent ? ` ${inside ? inside.params[0] : givenName(parent.column)}={${parent.id}}` : '';
  return {
    button: page.gated(create, `<Button${size} onClick={() => ${setOpen}(true)}>${text}</Button>`, `Sign in to ${text.charAt(0).toLowerCase()}${text.slice(1)}`),
    dialog: `<Dialog open={${open}} title="${text}" onClose={() => ${setOpen}(false)}>
  <${form}${values} onSaved={() => { ${setOpen}(false); ${saved} }} />
</Dialog>`,
    given: values,
  };
}

/**
 * The buttons that change or delete a row, with the windows that they open. In a list they are
 * symbols that say in a label which row they mean. On a page about one row there is room for words.
 */
export function changing(page: PageCode, table: AppTable, look: Look, { update, remove }: { update?: AppEndpoint; remove?: AppEndpoint }, saved: string, { given = '', words = false } = {}): { buttons: string[]; dialogs: string[] } {
  const { one } = nounsOf(table);
  const buttons: string[] = [];
  const dialogs: string[] = [];
  const { row } = variablesOf(table);
  const icon = (name: string) => {
    page.imports.add('lucide-react', name);
    return `<${name} className="h-4 w-4" aria-hidden="true" />`;
  };
  const say = (what: string, value: string) => (look.title ? `{\`${what} \${${value}}\`}` : `"${what} ${one}"`);
  if (update) {
    const form = formFor(page, table, { update: { ...update, creates: false } });
    const [editing, setEditing] = page.state('editing', '', table.type);
    page.ui('Button', 'Dialog').lib('types', `type ${table.type}`);
    const open = `onClick={() => ${setEditing}(${row})}`;
    buttons.push(words ? `<Button variant="secondary" ${open}>Edit</Button>`
      : `<Button variant="quiet" size="sm" aria-label=${say('Edit', nameOf(look, table, row))} ${open}>${icon('PencilIcon')}</Button>`);
    dialogs.push(`<Dialog open={${editing} !== undefined} title="Edit ${one}" onClose={() => ${setEditing}(undefined)}>
  {${editing} && <${form} row={${editing}}${given} onSaved={() => { ${setEditing}(undefined); ${saved} }} />}
</Dialog>`);
  }
  if (remove) {
    const [removing, setRemoving] = page.state('removing', '', table.type);
    const cancels = /\bcancel/i.test(remove.description);
    page.ui('Button', 'ConfirmDialog').lib('types', `type ${table.type}`).lib('api', remove.fn);
    const open = `onClick={() => ${setRemoving}(${row})}`;
    buttons.push(words ? `<Button variant="danger" ${open}>${cancels ? `Cancel ${one}` : 'Delete'}</Button>`
      : cancels ? `<Button variant="quiet" size="sm" ${open}>Cancel</Button>`
        : `<Button variant="quiet" size="sm" aria-label=${say('Delete', nameOf(look, table, row))} ${open}>${icon('Trash2Icon')}</Button>`);
    dialogs.push(`{${removing} && (
  <ConfirmDialog
    title=${cancels ? `"Cancel this ${one}?"` : look.title ? `{\`Delete ${look.title.isName ? '' : `the ${one} `}\${${nameOf(look, table, removing)}}?\`}` : `"Delete this ${one}?"`}${cancels ? `\n    action="Cancel ${one}"` : ''}
    onConfirm={async () => { await ${remove.fn}(${removing}.id); ${saved} }}
    onClose={() => ${setRemoving}(undefined)}
  />
)}`);
  }
  return { buttons, dialogs };
}

/** The button for the cart, if these rows are for sale. */
export function selling(page: PageCode, table: AppTable, look: Look, row: string): string | undefined {
  if (shopOf(page.plan)?.product !== table) return undefined;
  page.shared('AddToCart');
  return `<AddToCart id={${row}.id} name={${nameOf(look, table, row)}} />`;
}
