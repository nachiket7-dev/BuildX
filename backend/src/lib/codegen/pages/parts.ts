import {
  allowedValues, contactColumns, MADE_AT, PICTURE, plural, singular, targetOf, UNCOUNTED, unique, words,
  type AppColumn, type AppEndpoint, type AppPlan, type AppScreen, type AppTable,
} from '../appPlan';
import { attribute, jsxText, quote } from '../codeStrings';
import type { Contract } from '../contract';

/** What the pages that BuildX writes itself are made of: names, columns, values and links as code. */

// ─── Names ─────────────────────────────────────────────────

const UNITS: Record<string, string> = {
  km: 'km', mi: 'miles', m: 'm', cm: 'cm', kg: 'kg', g: 'g', grams: 'g', ms: 'ms', seconds: 'seconds', minutes: 'minutes', hours: 'hours', days: 'days',
  kb: 'KB', mb: 'MB', gb: 'GB', kcal: 'kcal', usd: 'USD', eur: 'EUR', percent: '%', percentage: '%', pct: '%',
};
const SHORT = /\b(id|url|api|sku|vat|iban|faq|pdf|ip|gps)\b/g;

export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What people read instead of a column name: "distance_km" is "Distance (km)". */
export function labelOf(name: string): string {
  const all = words(name);
  const parts = all.filter((word, index) => !(all.length > 1 && (
    (index === all.length - 1 && (word === 'id' || word === 'at' || (word === 'url' && PICTURE.test(name)))) || (index === 0 && word === 'is'))));
  const unit = parts.length > 1 ? UNITS[parts[parts.length - 1]] : undefined;
  const text = (unit ? parts.slice(0, -1) : parts).join(' ').replace(SHORT, (short) => short.toUpperCase());
  return `${sentence(text)}${unit ? ` (${unit})` : ''}`;
}

/** What stands next to a value. That of a share brings its sign along. */
const factLabel = (column: AppColumn) => (isShare(column) ? labelOf(column.name).replace(/ \(%\)$/, '') : labelOf(column.name));
/** What stands at a field, where people have to know what is meant by a number. */
export const fieldLabel = (column: AppColumn) => `${factLabel(column)}${isShare(column) ? ' (%)' : ''}`;

/** What formatChoice of the app makes of a stored choice. */
export const choiceLabel = (value: string): string => {
  const text = value.replace(/_/g, ' ');
  return (/^[A-Z ]{4,}$/.test(text) ? text.toLowerCase() : text).replace(/^[a-z](?=[a-z]*\b)/, (letter) => letter.toUpperCase());
};

/** What one row and several rows of a table are called: "gear item" and "gear items". */
export function nounsOf(table: AppTable): { one: string; many: string } {
  // Rows of "menus" that have a price are what is on the menu.
  if (/^menus?$/i.test(table.name) && table.columns.some((column) => column.type === 'number' && /price/i.test(column.name))) return { one: 'dish', many: 'dishes' };
  const all = words(table.name);
  const last = singular(all[all.length - 1]);
  return { one: [...all.slice(0, -1), last].join(' '), many: [...all.slice(0, -1), plural(last)].join(' ') };
}

/** The noun with its article: "an appointment", but only "staff". */
export const withArticle = (text: string) => (UNCOUNTED.test(text.split(' ').slice(-1)[0]) ? text : `${/^(?!uni|use|eu|one)[aeiou]/i.test(text) ? 'an' : 'a'} ${text}`);

/** Names that mean something else in JavaScript, or in the pages. */
const TAKEN = new Set(`adding arguments await break cart case catch class const continue count data debugger default delete do editing else enum error eval export extends
  false filter finally for form found function id if implements import in instanceof interface input item let line lines loading name navigate new null order package params place
  private protected public reload removing return router save saved search shown signedIn static submit super switch text this throw total true try typeof value values var void
  while with yield`.split(/\s+/));
const variable = (text: string, instead: string) => {
  const name = words(text).map((word, index) => (index ? sentence(word) : word)).join('').replace(/^(?=\d)/, 'n');
  return TAKEN.has(name) ? `${name}${instead}` : name;
};

/** What one row and several rows of a table are called in code: "gearItem" and "gearItems". */
export function variablesOf(table: AppTable): { row: string; rows: string } {
  const { one, many } = nounsOf(table);
  const rows = variable(many, 'List');
  const row = variable(one, 'Row');
  return { row: row === rows ? `${row}Entry` : row, rows };
}

// ─── Columns ───────────────────────────────────────────────

/** The id of another row, also of who did something, such as "created_by". */
export const isLink = (name: string) => /(^|_)(id|by)$|[a-z](Id|By)$/.test(name);
export const isDate = ({ date }: AppColumn) => date === 'day' || date === 'moment';
/** A day that stands for its whole month, such as that of a budget. */
const isMonth = ({ name, date }: AppColumn) => date === 'day' && /(^|_)month$|[a-z]Month$/.test(name);
/** A part of a hundred, if its name says so. Other rates can also be prices, such as that of an hour. */
export const isShare = ({ name, type }: AppColumn) => type === 'number'
  && /percent|(^|_)pct(_|$)|(progress|completion|accuracy|humidity|battery(_?level)?|(acceptance|success|win|pass|completion|attendance|occupancy|conversion|retention|response|bounce|open|click)_?rate)$/i.test(name);
export const isLong = ({ name, type }: AppColumn) => type === 'string' && /notes?$|description|body|content|summary|bio$|about|comment|message|instructions?$|directions$|review$|feedback|text$|reason/i.test(name);
export const isPicture = ({ name, type }: AppColumn) => type === 'string' && PICTURE.test(name);
/** The address of a page on the web. The server only stores ones that are safe to open. */
export const isWebAddress = (column: AppColumn) =>
  column.type === 'string' && !isPicture(column) && /(^|_)(url|uri|link|website|homepage)$|[a-z](Url|Uri|Link|Website)$/i.test(column.name);
/** A symbol that stands for a row, such as an emoji. */
export const isIcon = ({ name, type }: AppColumn) => type === 'string' && /^(icon|emoji|symbol)$/i.test(name);
/** What stands for a row in its address. */
export const isSlug = ({ name, type }: AppColumn) => type === 'string' && /^(slug|permalink)$/i.test(name);
/** Only means something to programs. */
const isTechnical = ({ name }: AppColumn) => /^(#|colou?r(_code|_hex)?|hex)$|(^|_)(storage|mime|checksum|external|stripe|file_?path|file_?key|embedding|metadata)(_|$)/i.test(name);
export const isMoney = (column: AppColumn) => column.type === 'number' && !column.whole && !isShare(column)
  && /price|cost|amount|total|fee|balance|budget|revenue|salary|spent|income|tax/i.test(column.name) && !/count/i.test(column.name);
/** One to five stars. Other tables may rate with other numbers. */
export const isStars = (table: AppTable, { name, type }: AppColumn) => type === 'number' && /^(rating|stars)$|_(rating|stars)$/i.test(name) && /review|rating|feedback|testimonial/i.test(table.name);

/** Says how something is, not what it is. */
export const isSetting = (column: AppColumn) => column.type === 'string' && !column.date && !isLong(column) && (allowedValues(column).length > 1
  || /status|state$|visibility|type$|kind$|^level$|difficulty|priority|severity|category|genre|cuisine|season|role$|currency|language|unit$|method$|gender|size$|mood$/i.test(column.name));

/** The columns that say something to people, in the order of the blueprint. */
export const readableColumns = (table: AppTable) => table.columns.filter((column) =>
  !isLink(column.name) && !column.json && !MADE_AT.test(column.name) && !isPicture(column) && !isIcon(column) && !isTechnical(column));

/** The value of a column as code. With "hike?" as the row, there may be none yet. */
export const valueOf = (row: string, name: string) =>
  (/^[A-Za-z_$][\w$]*$/.test(name) ? `${row}.${name}` : `${row}${row.endsWith('?') ? '.' : ''}[${quote(name)}]`);

/** Points to who or what takes care of it. An appointment is better known by its client than by who works there. */
export const isServing = ({ name }: AppColumn) => /staff|employee|assignee|manager|agent|room/i.test(name);

/** The columns with the id of another row, and the tables that those are in. */
export const referencesOf = (table: AppTable, tables: AppTable[]) => table.columns.flatMap((column) => {
  const target = column.name === 'id' || column.name === table.owner ? undefined : targetOf(column, tables);
  return target && target !== table ? [{ column, target }] : [];
});

// ─── Imports ───────────────────────────────────────────────

/** Imports of a page, collected while its parts are written. */
export class Imports {
  private readonly names = new Map<string, Set<string>>();

  /** The default export of a file is given as "default Name". */
  add(from: string, ...names: string[]): this {
    const known = this.names.get(from) ?? new Set<string>();
    names.forEach((name) => known.add(name));
    this.names.set(from, known);
    return this;
  }

  toString(): string {
    const order = ['react', 'react-router-dom', 'next/link', 'next/navigation', 'lucide-react'];
    const place = (from: string) => (order.includes(from) ? order.indexOf(from) : order.length);
    return [...this.names].sort(([a], [b]) => place(a) - place(b) || a.localeCompare(b)).map(([from, names]) => {
      const [main] = [...names].filter((name) => name.startsWith('default '));
      if (main) return `import ${main.slice(8)} from '${from}';`;
      const plain = [...names].sort((a, b) => Number(a.startsWith('type ')) - Number(b.startsWith('type ')) || a.localeCompare(b));
      return plain.every((name) => name.startsWith('type '))
        ? `import type { ${plain.map((name) => name.slice(5)).join(', ')} } from '${from}';`
        : `import { ${plain.join(', ')} } from '${from}';`;
    }).join('\n');
  }
}

export const indent = (text: string, spaces: number) => text.split('\n').map((line) => (line ? ' '.repeat(spaces) + line : line)).join('\n');

// ─── A page ────────────────────────────────────────────────

/** What people call a row by. */
export interface Title {
  /** The columns that it comes from, which then need not be shown again. */
  columns: AppColumn[];
  /** The name as code. It can be empty. */
  code: (row: string) => string;
  /** Whether it is a name of its own, and not only a date or a status. */
  isName: boolean;
}

/** Something that a row says about itself. */
export interface Fact {
  column: AppColumn;
  kind: 'author' | 'name' | 'choice' | 'date' | 'number' | 'flag' | 'address' | 'long' | 'text';
  label: string;
  /** Its text as code. */
  text: (row: string) => string;
  /** The same as a part of the page: a choice as a badge, an address as a link. */
  show: (row: string) => string;
}

/** The columns that people call a row by, or else the ones that tell it apart best. */
export function namingColumns(table: AppTable): { columns: AppColumn[]; isName: boolean } {
  const shown = readableColumns(table);
  const texts = shown.filter((column) => column.type === 'string' && !column.date);
  const plain = texts.filter((column) => !isLong(column) && !isSetting(column) && !isWebAddress(column));
  const named = (name: RegExp) => shown.find((column) => column.type === 'string' && name.test(column.name));
  const [first, last] = [named(/^first_?name$/i), named(/^last_?name$/i)];
  const number = shown.find((column) => column.type === 'number' && new RegExp(`^(${words(nounsOf(table).one).join('_?')}_?)?(number|no|index|position)$`, 'i').test(column.name));
  const column = texts.find(({ name }) => NAMES.test(name)) ?? texts.find(({ name }) => /(_name|_title|Name|Title)$/.test(name) && !/^(first|last)/i.test(name));
  if (!column && first && last) return { columns: [first, last], isName: true };
  const name = column ?? number ?? plain.find((item) => !item.nullable) ?? plain[0]
    // What an expense was for, if it has no shorter name.
    ?? texts.find((item) => !item.nullable && /^(description|summary|subject|details?|memo|text|instructions?)$/i.test(item.name) && !/review|comment|message/i.test(table.name))
    ?? texts.find((item) => isWebAddress(item) && /short|slug|page|link/i.test(item.name)) ?? texts.find(isWebAddress)
    ?? texts.find((item) => /type$|kind$|category|genre/i.test(item.name));
  // "Haircut" is what a type of appointments is called, but "In" says too little about a movement of goods.
  if (name) return { columns: [name], isName: !/type$|kind$|category|genre/i.test(name.name) || words(nounsOf(table).one).includes(words(name.name).slice(-1)[0]) };
  const other = shown.find((item) => isDate(item) && !item.nullable) ?? texts.find((item) => isSetting(item)) ?? texts.find(isLong)
    ?? table.columns.find((item) => isDate(item) && MADE_AT.test(item.name));
  return { columns: other ? [other] : [], isName: false };
}

const NAMES = /^(title|name|label|subject|headline|display_?name|full_?name|username|caption)$/i;
export const TEXT_LINK = 'rounded-control text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/** A page while it is being written. */
export class PageCode {
  readonly imports: Imports;
  readonly next: boolean;
  /** The forms of the page, by table. Adding and changing use the same one, so they are written last. */
  readonly forms: Map<AppTable, () => void>;
  private readonly parts: string[];
  private readonly hooks: string[] = [];
  private readonly names = new Set<string>();
  /** All rows of these tables, as far as the page has them, as code. */
  readonly loaded = new Map<AppTable, string>();

  constructor(readonly screen: AppScreen, readonly plan: AppPlan, readonly contract: Contract, page?: PageCode) {
    this.next = plan.next;
    this.imports = page?.imports ?? new Imports();
    this.parts = page?.parts ?? [];
    this.forms = page?.forms ?? new Map();
  }

  /** A component inside this page that loads data of its own. It shares the file, but no variables. */
  inner(): PageCode {
    return new PageCode(this.screen, this.plan, this.contract, this);
  }

  /** The statements before a component returns what it shows, as code. */
  get statements(): string {
    return this.hooks.map((code) => `${indent(code, 2)}\n`).join('');
  }

  /** The name of its component. */
  get component(): string {
    return `${this.screen.component}${this.next ? 'View' : 'Page'}`;
  }

  /** A statement before the page returns what it shows. The same one counts once. */
  hook(code: string): this {
    if (!this.hooks.includes(code)) this.hooks.push(code);
    return this;
  }

  /** A name in the page that nothing else in it has. */
  local = (name: string) => unique(name, this.names);

  /** A value that the page remembers while it is open. Without a first value, it is of a type and can be missing. */
  state(name: string, first: string, type?: string): [value: string, setter: string] {
    const value = this.local(name);
    const setter = `set${sentence(value)}`;
    this.imports.add('react', 'useState');
    this.hook(`const [${value}, ${setter}] = useState${type ? `<${type}>` : ''}(${first});`);
    return [value, setter];
  }

  /** A component that only this page has. */
  part(code: string): this {
    if (!this.parts.includes(code)) this.parts.push(code);
    return this;
  }

  /** Names from the components of the app. */
  ui(...names: string[]): this {
    this.imports.add(this.next ? '../ui' : '../components/ui', ...names);
    return this;
  }

  /** Names from a file in the lib folder. */
  lib(file: string, ...names: string[]): this {
    this.imports.add(`${this.next ? '../../' : '../'}lib/${file}`, ...names);
    return this;
  }

  /** A component with a file of its own. */
  shared(name: string): this {
    this.imports.add(`${this.next ? '../' : '../components/'}${name}`, `default ${name}`);
    return this;
  }

  /** Whether everyone who sees the page may call this function. */
  allows = (endpoint: AppEndpoint | undefined): endpoint is AppEndpoint => Boolean(endpoint && (!endpoint.auth || this.screen.auth || !this.plan.accounts));

  /** The function that lists all rows of a table that people on this page may see. */
  listOf = (table: AppTable): AppEndpoint | undefined =>
    this.plan.endpoints.find((endpoint) => endpoint.kind === 'list' && endpoint.table === table && !endpoint.params.length && this.allows(endpoint));

  // ─── Links ───────────────────────────────────────────────

  /** A link to a page. `target` is the value of an attribute, such as "/hikes" in quotes. */
  link(target: string, className: string, children: string): string {
    if (this.next) this.imports.add('next/link', 'default Link');
    else this.imports.add('react-router-dom', 'Link');
    return `<Link ${this.next ? 'href' : 'to'}=${target}${className ? ` className=${className}` : ''}>${children}</Link>`;
  }

  /** "/hikes/:id" for the hike with this id, as the value of an attribute. */
  address = (screen: AppScreen, id: string) => `{\`${screen.route.replace(/:[^/]+/, `\${${id}}`)}\`}`;

  route = (screen: AppScreen) => (screen === this.plan.landing ? '/' : screen.route);

  /** Goes to another page. */
  goTo(target: string): string {
    if (this.next) this.imports.add('next/navigation', 'useRouter');
    else this.imports.add('react-router-dom', 'useNavigate');
    this.hook(this.next ? 'const router = useRouter();' : 'const navigate = useNavigate();');
    return this.next ? `router.push(${target})` : `navigate(${target})`;
  }

  /** The variable part of the address of this page. */
  param(): string {
    const [name] = this.screen.params;
    this.imports.add(this.next ? 'next/navigation' : 'react-router-dom', 'useParams');
    this.hook(this.next ? `const { ${name} } = useParams<{ ${name}: string }>();` : `const { ${name} = '' } = useParams();`);
    return name;
  }

  // ─── Values ──────────────────────────────────────────────

  private format(name: string): string {
    this.lib('format', name);
    return name;
  }

  /** A value as people read it, as code. */
  read(column: AppColumn, row: string): string {
    const value = valueOf(row, column.name);
    if (column.type.endsWith('[]')) return `${value}${column.nullable ? '?' : ''}.join(', ')`;
    if (column.type === 'boolean') return `${value} ? 'Yes' : 'No'`;
    if (column.type === 'number') {
      const number = `${this.format('formatNumber')}(${value}${isMoney(column) ? ', 2' : ''})`;
      const text = isShare(column) ? `\`\${${number}}%\`` : number;
      return column.nullable ? `${value} === null ? '' : ${text}` : text;
    }
    if (isDate(column)) return `${this.format(isMonth(column) ? 'formatMonth' : column.date === 'day' ? 'formatDate' : 'formatDateTime')}(${value})`;
    return isSetting(column) ? `${this.format('formatChoice')}(${value})` : value;
  }

  /** The best thing to call a row by: its name, any other text or number that tells it apart, or its date. */
  titleOf(table: AppTable): Title {
    const { one } = nounsOf(table);
    const { columns, isName } = namingColumns(table);
    const [first, last] = columns;
    if (!first) return { columns, isName, code: () => quote(sentence(one)) };
    if (last) return { columns, isName, code: (row) => `\`\${${valueOf(row, first.name)}} \${${valueOf(row, last.name)}}\`` };
    if (isName && first.type === 'number') return { columns, isName, code: (row) => `\`${sentence(one)} \${${valueOf(row, first.name)}}\`` };
    return { columns, isName, code: (row) => this.read(first, row) };
  }

  /** What another row is called, for a column with its id. The page then has to load those rows, too. */
  nameOf(target: AppTable, seen: AppTable[] = []): ((id: string) => string) | undefined {
    const list = this.listOf(target);
    if (!list) return undefined;
    const { row, rows } = variablesOf(target);
    const title = this.nameFor(target, [], [...seen, target]);
    if (!title.isName) return undefined;
    return (id) => {
      let source = this.loaded.get(target);
      if (!source) {
        source = this.local(rows);
        this.loaded.set(target, source);
        this.lib('api', list.fn).lib('hooks', 'useLoad').hook(`const { data${source === 'data' ? '' : `: ${source}`} } = useLoad(() => ${list.fn}());`);
      }
      this.hook(`const ${row}Name = (id: string | null) => {\n  const ${row} = ${source}?.find((item) => item.id === id);\n  return ${row} ? ${title.code(row)} : '';\n};`);
      return `${row}Name(${id})`;
    };
  }

  /** What a row says about itself besides these columns. */
  factsOf(table: AppTable, except: AppColumn[] = [], seen: AppTable[] = [table]): Fact[] {
    const readable = readableColumns(table);
    const references = new Map(referencesOf(table, this.plan.tables).map(({ column, target }) => [column, target]));
    // People see each other's names, not how to reach each other.
    const hidden = this.screen.page.load?.self ? [] : contactColumns(table);
    return table.columns.filter((column) => !except.includes(column) && !hidden.includes(column) && !isSlug(column)).flatMap((column): Fact[] => {
      const target = references.get(column);
      const name = target && !seen.includes(target) ? this.nameOf(target, seen) : undefined;
      if (name) return [{ column, kind: 'name', label: labelOf(column.name), text: (row) => name(valueOf(row, column.name)), show: (row) => `{${name(valueOf(row, column.name))}}` }];
      if (!readable.includes(column)) return [];
      const kind = column.type === 'number' ? 'number' : column.type === 'boolean' ? 'flag' : isDate(column) ? 'date'
        : isSetting(column) ? 'choice' : isWebAddress(column) ? 'address' : isLong(column) ? 'long' : 'text';
      return [{ column, kind, label: factLabel(column), text: (row) => this.read(column, row), show: (row) => this.show(table, column, row) }];
    });
  }

  /** What rows are called where they have no name of their own: by what they refer to, such as the client of an appointment. */
  nameFor(table: AppTable, except: AppColumn[] = [], seen: AppTable[] = [table]): Title {
    const title = this.titleOf(table);
    if (title.isName) return title;
    const others = this.factsOf(table, except, seen).filter((fact) => fact.kind === 'name');
    const other = others.find(({ column }) => !isServing(column)) ?? others[0];
    return other ? { columns: [other.column], isName: true, code: other.text } : title;
  }

  /** A value as a part of the page. */
  show(table: AppTable, column: AppColumn, row: string): string {
    const value = valueOf(row, column.name);
    const whenThere = (part: string) => (column.nullable ? `{${value} && ${part}}` : part);
    if (isSetting(column)) {
      this.ui('Badge');
      return whenThere(`<Badge>{${this.read(column, row)}}</Badge>`);
    }
    if (isWebAddress(column)) return whenThere(`<a href={${value}} target="_blank" rel="noreferrer" className="break-all ${TEXT_LINK}">{${value}}</a>`);
    if (isStars(table, column)) {
      this.ui('Stars');
      return column.nullable ? `{${value} !== null && <Stars value={${value}} />}` : `<Stars value={${value}} />`;
    }
    return `{${this.read(column, row)}}`;
  }

  // ─── The file ────────────────────────────────────────────

  /** What a page shows while its data is on its way, or when that did not work. */
  waiting(data: string): string {
    this.ui('ErrorNotice', 'Loading');
    return `{error && <ErrorNotice message={error} onRetry={reload} className="mb-6" />}\n{!${data} && loading && <Loading />}`;
  }

  /** The complete file. `title` and `description` are values of attributes, and `content` is what stands on the page. */
  file(title: string, content: string, { description, back, actions }: { description?: string; back?: string; actions?: string[] } = {}): string {
    this.ui('Page');
    this.forms.forEach((write) => write());
    const list = (actions ?? []).filter(Boolean);
    const attributes = [
      `title=${title}`,
      ...(description ? [`description=${description}`] : []),
      ...(back ? [`back={${back}}`] : []),
      ...(list.length > 1 ? [`actions={\n  <>\n${list.map((action) => indent(action, 4)).join('\n')}\n  </>\n}`] : list.length ? [`actions={${list[0].startsWith('{') ? `<>${list[0]}</>` : list[0]}}`] : []),
    ];
    const isShort = attributes.join(' ').length < 120 && !attributes.some((text) => text.includes('\n'));
    const open = isShort ? `<Page ${attributes.join(' ')}>` : `<Page\n${attributes.map((text) => indent(text, 2)).join('\n')}\n>`;
    return `${this.next ? "'use client';\n\n" : ''}${this.imports}

${this.parts.map((part) => `${part.trim()}\n\n`).join('')}export default function ${this.component}() {
${this.statements}  return (
${indent(open, 4)}
${indent(content.trim(), 6)}
    </Page>
  );
}
`;
  }

  /** Where the page belongs: a link to the page with all of these rows. */
  wayBack(table: AppTable): string | undefined {
    const list = this.plan.screens.find((screen) => screen !== this.screen && screen.page.kind === 'list' && screen.page.table === table);
    return list && this.link(attribute(this.route(list)), '', jsxText(list.label));
  }

  /** What only people with an account can do. Others are asked to sign in first. */
  gated(endpoint: AppEndpoint, code: string, text: string): string {
    if (this.allows(endpoint)) return code;
    this.lib('session', 'useSignedIn').shared('SignInLink').hook('const signedIn = useSignedIn();');
    return `{signedIn ? ${code} : <SignInLink>${text}</SignInLink>}`;
  }
}
