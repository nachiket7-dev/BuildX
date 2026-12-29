import { allowedValues, pageFor, pluralOf, scoreColumn, targetOf, words, type AppColumn, type AppTable } from '../appPlan';
import { attribute, jsxText, property, quote } from '../codeStrings';
import { detailsPart } from './details';
import { choiceLabel, indent, isDate, isIcon, labelOf, nounsOf, sentence, valueOf, variablesOf, type Fact, type PageCode } from './parts';
import { addingTo, changesOf, changing, element, lookOf, nameOf, pictureOf, rowContent, selling, type Look } from './rows';

/** A page with all rows of a table: as cards, as lines or as a table, to search and to filter. */

const RANKS = /\b(leader\s?board|rank(ing)?s?|high[\s-]?scores?|top|best|standings|score\s?board|hall of fame)\b/i;
const TAKES_PLACE = /meal_?plan|appointment|booking|reservation|event|meeting|session|class|shift|trip|match|lesson|visit|reminder|interview|schedule|concert|webinar|workshop|flight|tour|rental/i;
const START = /^(starts?|begins?|scheduled|planned|date|time|when|event|appointment|booking|reservation|visit|trip|departure|check_?in|remind(er)?|meeting|session|class|lesson|shift|match)(_?(at|on|date|time|day|datetime|for))?$/i;
const POSITION = /^(position|sort_?order|order_?index|display_?order|step(_?number)?|number|sequence|index)$/i;
const PEOPLE = /staff|client|contact|customer|patient|student|employee|member|friend|author|teacher|doctor|artist|supplier|vendor/i;
const DONE = /^(is_?)?(done|completed?|finished|checked|packed|bought|purchased|watched|read|resolved|achieved|paid|watered|collected|ticked)$/i;

/** When the rows of a table take place, such as the start of an appointment. */
export const startOf = (table: AppTable): AppColumn | undefined =>
  (TAKES_PLACE.test(table.name) ? table.columns.find((column) => isDate(column) && !column.nullable && START.test(column.name)) : undefined);

/** The column that rows are sorted by, as the server understands it. Without one, the newest come first. */
function orderOf(table: AppTable, ranks: boolean): string | undefined {
  const score = scoreColumn(table);
  if (ranks && score) return `-${score.name}`;
  const own = words(table.name).slice(-1)[0].replace(/s$/, '');
  const position = table.columns.find(({ name, type }) => type === 'number' && (POSITION.test(name) || new RegExp(`^${own}(_?(number|no|index))?$`, 'i').test(name)));
  if (position) return position.name;
  const start = startOf(table) ?? table.columns.find((column) => isDate(column) && /^(due|deadline)|_due$/i.test(column.name));
  if (start) return start.name;
  return PEOPLE.test(table.name) ? table.columns.find(({ name, type }) => type === 'string' && /^(last_?name|full_?name|name|display_?name)$/i.test(name))?.name : undefined;
}

// ─── Choosing among the rows ───────────────────────────────

interface Filters {
  controls: string[];
  /** What a row has to fulfil, as code. */
  conditions: string[];
  /** Whether they matter even for a few rows. */
  always: boolean;
  /** Changes the order of what is left, as code. */
  finish?: (found: string) => string;
}

function chips(page: PageCode, label: string, options: { selected: string; choose: string; text: string }[]): string {
  page.ui('Chip');
  return `<div role="group" aria-label=${attribute(label)} className="flex flex-wrap gap-2">
${options.map(({ selected, choose, text }) => `  <Chip selected={${selected}} onClick={() => ${choose}}>${text}</Chip>`).join('\n')}
</div>`;
}

function select(page: PageCode, label: string, [value, setter]: [string, string], all: string, options: string): string {
  page.ui('Select');
  return `<Select aria-label=${attribute(label)} value={${value}} onChange={(event) => ${setter}(event.target.value)} className="w-full sm:w-auto">
  <option value="">${jsxText(all)}</option>
  ${options}
</Select>`;
}

function filtersFor(page: PageCode, table: AppTable, look: Look, row: string, rows: string, done?: AppColumn): Filters {
  const { about } = page.screen;
  const controls: string[] = [];
  const conditions: string[] = [];
  let finish: Filters['finish'];
  const facts = [look.author, look.badge, ...look.rest].flatMap((fact) => fact ?? []);
  const start = startOf(table);
  const isNamed = Boolean(look.title?.isName);
  const nameOfState = (column: AppColumn) => words(column.name).map((word, index) => (index ? sentence(word) : word)).join('');

  // One group of buttons: whether it is still to come, whether it is done, or its state.
  if (start) {
    const [past, setPast] = page.state('past', 'false');
    page.hook(start.date === 'day' ? 'const now = today();' : 'const now = new Date().toISOString();');
    if (start.date === 'day') page.lib('format', 'today');
    controls.push(chips(page, 'When', [
      { selected: `!${past}`, choose: `${setPast}(false)`, text: 'Upcoming' },
      { selected: past, choose: `${setPast}(true)`, text: 'Past' },
    ]));
    conditions.push(`(${valueOf(row, start.name)} < now) === ${past}`);
    finish = (found) => `const shown = ${past} ? ${found}?.reverse() : ${found};`;
  } else if (done) {
    const [state, setState] = page.state('state', "'all'");
    page.imports.add('react', 'useState');
    controls.push(chips(page, 'State', [
      { selected: `${state} === 'all'`, choose: `${setState}('all')`, text: 'All' },
      { selected: `${state} === 'open'`, choose: `${setState}('open')`, text: 'Open' },
      { selected: `${state} === 'done'`, choose: `${setState}('done')`, text: jsxText(labelOf(done.name)) },
    ]));
    conditions.push(`(${state} === 'all' || ${valueOf(row, done.name)} === (${state} === 'done'))`);
  }
  for (const fact of facts) {
    if (controls.length >= 2) break;
    const { column, kind, label } = fact;
    const target = kind === 'name' ? targetOf(column, page.plan.tables) : undefined;
    if (kind !== 'choice' && !target) continue;
    const value = valueOf(row, column.name);
    const allowed = allowedValues(column);
    if (allowed.length > 1 && allowed.length <= 6 && !controls.length) {
      const [chosen, choose] = page.state(nameOfState(column), "''");
      controls.push(chips(page, label, [
        { selected: `!${chosen}`, choose: `${choose}('')`, text: 'All' },
        ...allowed.map((item) => ({ selected: `${chosen} === ${quote(item)}`, choose: `${choose}(${quote(item)})`, text: jsxText(choiceLabel(item)) })),
      ]));
      conditions.push(`(!${chosen} || ${value} === ${chosen})`);
      continue;
    }
    const state = page.state(nameOfState(column), "''");
    const all = `All ${pluralOf(label).toLowerCase()}`;
    if (target) {
      // Its name comes from a list that is there already.
      const name = page.nameOf(target)!('item.id');
      controls.push(select(page, label, state, all, `{${page.loaded.get(target)}?.map((item) => <option key={item.id} value={item.id}>{${name}}</option>)}`));
    } else {
      const options = page.local(variablesOf({ ...table, name: column.name }).rows);
      page.lib('format', 'formatChoice');
      page.hook(`const ${options} = [...new Set(${rows}?.${column.nullable ? `flatMap((${row}) => ${value} ?? [])` : `map((${row}) => ${value})`})].sort();`);
      controls.push(select(page, label, state, all, `{${options}.map((item) => <option key={item} value={item}>{formatChoice(item)}</option>)}`));
    }
    conditions.push(`(!${state[0]} || ${value} === ${state[0]})`);
  }
  if (isNamed) {
    const texts = [...(look.title ? [look.title.code(row)] : []), ...facts.filter(({ kind }) => ['text', 'name', 'author', 'choice'].includes(kind)).map((fact) => fact.text(row)), ...(look.long ? [look.long.text(row)] : [])];
    const [search, setSearch] = page.state('search', "''");
    page.ui('Input');
    controls.unshift(`<Input type="search" aria-label="Search" placeholder="Search" value={${search}} onChange={(event) => ${setSearch}(event.target.value)} className="w-full sm:w-64" />`);
    conditions.push(`${texts.length > 1 ? `[${texts.join(', ')}].join(' ')` : look.title?.columns.some((column) => column.nullable && !/(_id|Id)$/.test(column.name)) ? `(${texts[0]} ?? '')` : texts[0]}.toLowerCase().includes(${search}.trim().toLowerCase())`);
  }
  return { controls, conditions, always: Boolean(start || done) || /search|find|filter|browse|sort/i.test(about), finish };
}

// ─── The page ──────────────────────────────────────────────

const MOST_COLUMNS = 6;
/** What a blueprint says of a page whose rows should stand next to each other. */
export const ASKS_FOR_TILES = /\b(cards?|grid|gallery|tiles?)\b/i;

export function listPage(page: PageCode): string {
  const { screen, plan } = page;
  const table = screen.page.table!;
  const load = screen.page.load!;
  const { one, many } = nounsOf(table);
  const { row, rows: name } = variablesOf(table);
  const rows = page.local(name);
  page.local(row);
  const ranks = RANKS.test(`${screen.name} ${load.path.replace(/\W+/g, ' ')}`) && Boolean(scoreColumn(table));
  const sort = orderOf(table, ranks);
  page.loaded.set(table, rows);
  page.lib('api', load.fn).lib('hooks', 'useLoad').ui('EmptyState')
    .hook(`const { data${rows === 'data' ? '' : `: ${rows}`}, error, loading, reload } = useLoad(() => ${load.fn}(${sort ? `{ sort: ${quote(sort)} }` : ''}));`);

  const look = lookOf(page, table);
  const details = pageFor(plan, 'details', table, screen);
  const adding = ranks && table.owner === 'id' ? undefined : addingTo(page, table, 'void reload();');
  const { update, remove } = changesOf(page, table, load);
  const flag = update && table.columns.find((column) => column.type === 'boolean' && DONE.test(column.name));
  // A page of its own is the place to change a row. Here it can only be ticked off.
  const { buttons, dialogs } = details ? { buttons: [], dialogs: [] } : changing(page, table, look, { update, remove }, 'void reload();');
  const more = details ? undefined : detailsPart(page, table, look);
  const buy = selling(page, table, look, row);
  const actions = [...(buy ? [buy] : []), ...(more ? [more.button(row)] : []), ...buttons];
  const { controls, conditions, always, finish } = ranks ? { controls: [], conditions: [], always: false, finish: undefined } : filtersFor(page, table, look, row, rows, flag);

  // The most telling columns, the name first.
  const { title } = look;
  const facts: Fact[] = [look.author, look.stars, look.badge, ...look.rest, look.amount].flatMap((fact) => (fact && !title?.columns.includes(fact.column) ? [fact] : []))
    .sort((a, b) => table.columns.indexOf(a.column) - table.columns.indexOf(b.column));
  const columns = facts.filter(({ kind }) => kind !== 'address').slice(0, MOST_COLUMNS - (title ? 1 : 0));
  // A symbol is no reason for a large card.
  const image = look.picture && !isIcon(look.picture);
  const asTiles = !flag && !look.stars && !ranks && Boolean(buy || image || look.long || ASKS_FOR_TILES.test(screen.about));
  const asTable = !flag && !look.stars && !asTiles && (ranks || columns.length > (look.picture ? 3 : 2));

  let list: string;
  const shown = conditions.length ? page.local('shown') : rows;
  if (asTable) {
    page.ui('Table');
    const right = (fact: Fact) => (fact.kind === 'number' ? ' className="text-right"' : '');
    const heading = title?.isName && title.columns.length > 1 ? 'Name' : labelOf(title?.columns[0]?.name ?? one);
    const cells = [
      ...(ranks ? [`<td className="tabular-nums text-muted">{${rows}.indexOf(${row}) + 1}</td>`] : []),
      ...(title ? [`<td className="font-medium">${details ? page.link(page.address(details, `${row}.id`), '"rounded-control underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"', `{${title.code(row)}}`) : `{${title.code(row)}}`}</td>`] : []),
      ...columns.map((fact) => `<td${fact.kind === 'number' ? ' className="text-right tabular-nums"' : ''}>${fact.show(row)}</td>`),
      ...(actions.length ? [`<td>\n  <div className="-my-1.5 flex justify-end gap-1">\n${actions.map((code) => indent(code, 4)).join('\n')}\n  </div>\n</td>`] : []),
    ];
    list = `<Table>
  <thead>
    <tr>
${[
    ...(ranks ? ['Place'] : []).map((text) => `<th scope="col">${text}</th>`),
    ...(title ? [`<th scope="col">${jsxText(heading)}</th>`] : []),
    ...columns.map((fact) => `<th scope="col"${right(fact)}>${jsxText(fact === look.author && !title ? 'Name' : fact.label)}</th>`),
    ...(actions.length ? ['<th scope="col"><span className="sr-only">Actions</span></th>'] : []),
  ].map((code) => indent(code, 6)).join('\n')}
    </tr>
  </thead>
  <tbody>
    {${shown}.map((${row}) => (
      <tr key={${row}.id}>
${cells.map((code) => indent(code, 8)).join('\n')}
      </tr>
    ))}
  </tbody>
</Table>`;
  } else {
    const content = rowContent(page, table, look, row, { details, actions });
    if (flag) {
      const toggle = page.local('toggle');
      const change = `${property(flag.name)}: !${valueOf(row, flag.name)}`;
      page.ui('Checkbox').lib('api', update!.fn).lib('hooks', 'useAction').lib('types', `type ${table.type}`)
        .hook(`const ${toggle} = useAction(async (${row}: ${table.type}) => {\n  await ${update!.fn}(${row}.id, { ${update!.partialInput && !update!.creates ? '' : `...${row}, `}${change} });\n  await reload();\n});`);
      content.attributes[0] = content.attributes[0].replace(/^title=\{([\s\S]*)\}$/, (_all, code: string) =>
        `title={<span className={${valueOf(row, flag.name)} ? 'text-muted line-through' : ''}>${code.startsWith('<') ? code : `{${code}}`}</span>}`);
      content.attributes.unshift(`picture={<Checkbox aria-label={${nameOf(look, table, row)}} checked={${valueOf(row, flag.name)}} onChange={() => ${toggle}.run(${row})} className="-my-2" />}`);
    } else if (look.picture) {
      page.ui('Picture');
      const size = !asTiles ? 'h-11 w-11 shrink-0 rounded-control' : image ? 'aspect-[4/3] w-full' : 'h-24 w-full';
      content.attributes.unshift(`picture={<Picture src={${pictureOf(look.picture, row)}} name={${nameOf(look, table, row)}} className="${size}" />}`);
    }
    const kind = asTiles ? 'Tile' : 'Row';
    page.ui(kind, `${kind}s`);
    const items = `<${kind}s>
  {${shown}.map((${row}) => (
${indent(element(kind, `${row}.id`, content), 4)}
  ))}
</${kind}s>`;
    if (!asTiles) page.ui('Card');
    list = asTiles ? items : `<Card>\n${indent(items, 2)}\n</Card>`;
  }

  if (conditions.length) {
    const found = `${rows}?.filter((${row}) => ${conditions.join('\n  && ')})`;
    page.hook(finish ? `const found = ${found};\n${finish('found')}` : `const ${shown} = ${found};`);
  }
  const few = always ? `${rows}.length > 0` : `${rows}.length > 8`;
  const hint = adding ? ` description="${table.owner && screen.auth ? 'What you add shows up here.' : 'Add the first one to get started.'}"` : '';
  const content = [
    page.waiting(rows),
    `{${rows}?.length === 0 && <EmptyState title="No ${many} yet"${hint} />}`,
    ...(controls.length ? [`{${rows} && ${few} && (\n  <div className="mb-6 flex flex-wrap items-center gap-3">\n${controls.map((code) => indent(code, 4)).join('\n')}\n  </div>\n)}`] : []),
    ...(conditions.length ? [`{${rows} && ${rows}.length > 0 && ${shown}?.length === 0 && <p className="py-8 text-center text-muted">Nothing here${controls.some((code) => code.startsWith('<Input')) ? ' matches' : ''}.</p>}`] : []),
    `{${shown} && ${shown}.length > 0 && (\n${indent(list, 2)}\n)}`,
    ...(adding?.dialog ? [adding.dialog] : []),
    ...dialogs,
    ...(more ? [more.dialog] : []),
  ].join('\n');
  return page.file(attribute(screen.label), content, { actions: adding ? [adding.button] : [] });
}
