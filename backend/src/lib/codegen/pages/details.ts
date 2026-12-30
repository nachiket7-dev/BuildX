import {
  INTERNAL, MADE_AT, ownership, pageFor, parentColumn, PICTURE, publicCondition, shopOf, targetOf, words,
  type AppColumn, type AppEndpoint, type AppTable,
} from '../appPlan';
import { belongingsOf, type Belonging } from '../belongings';
import { attribute, jsxText, member, quote } from '../codeStrings';
import { indent, nounsOf, readableColumns, sentence, TEXT_LINK, valueOf, variablesOf, withArticle, type PageCode } from './parts';
import { addingTo, brief, changesOf, changing, element, lookOf, nameOf, pictureOf, rowContent, selling, together, type Look } from './rows';

/** Everything about one row: its picture, texts and facts, and the rows that belong to it. */

// ─── What belongs to it ────────────────────────────────────

interface Section {
  table: AppTable;
  /** The rows as code. They can be missing while they are on their way. */
  rows: string;
  /** The function that they come with. */
  load: AppEndpoint;
  /** Loads them again, as code. */
  reload: string;
  /** The column that says that they belong here. */
  column?: AppColumn;
}

const MOST_SECTIONS = 4;

/** What a list inside a page is called: "Photos" for the "hike_photos" of a hike. */
export function headingOf(table: AppTable, parent: AppTable): string {
  const own = words(parent.type);
  const all = words(nounsOf(table).many);
  const rest = own.every((word, index) => all[index] === word) ? all.slice(own.length) : all;
  return sentence((rest.length ? rest : all).join(' '));
}

function sectionsOf(page: PageCode, table: AppTable, load: AppEndpoint, row: string, id: string): Section[] {
  const { plan, contract } = page;
  const sections: Section[] = [];
  const has = (other: AppTable) => sections.some((section) => section.table === other);
  const loadRows = (other: AppTable, endpoint: AppEndpoint, call: string) => {
    const rows = page.local(variablesOf(other).rows);
    const reload = page.local(`reload${sentence(rows)}`);
    page.lib('api', endpoint.fn).lib('hooks', 'useLoad').hook(`const { data: ${rows}, reload: ${reload} } = useLoad(() => ${call}, [${id}]);`);
    return { rows, reload: `void ${reload}();` };
  };
  const lists = plan.endpoints.filter((endpoint) => endpoint.kind === 'list' && endpoint.table && endpoint.table !== table && !endpoint.repeats && page.allows(endpoint));
  const columnTo = (other: AppTable) => {
    const name = parentColumn(other, table) ?? other.columns.find((column) => column.name !== 'id' && targetOf(column, plan.tables) === table)?.name;
    return other.columns.find((column) => column.name === name);
  };
  for (const endpoint of lists.filter((item) => item.parent === table && item.params.length === 1)) {
    if (!has(endpoint.table!)) sections.push({ table: endpoint.table!, load: endpoint, column: columnTo(endpoint.table!), ...loadRows(endpoint.table!, endpoint, `${endpoint.fn}(${id})`) });
  }
  const known = new Set((contract.extras.get(load.output) ?? []).map(({ name }) => name));
  for (const { field, table: other, through } of load.output === `${table.type}Details` ? belongingsOf(table, plan.tables) : []) {
    if (known.has(field) && !has(other) && !isTag(page, { table: other, through })) sections.push({ table: other, rows: `${row}${member(field)}`, load, reload: 'void reload();', column: columnTo(other) });
  }
  for (const endpoint of lists.filter((item) => !item.params.length)) {
    const other = endpoint.table!;
    const column = other.columns.find((item) => item.name !== 'id' && item.name !== other.owner && targetOf(item, plan.tables) === table);
    if (!column || has(other) || INTERNAL.test(other.name) || other.owner === 'id' || sections.length >= MOST_SECTIONS) continue;
    sections.push({ table: other, load: endpoint, column, ...loadRows(other, endpoint, `${endpoint.fn}({ ${column.name}: ${id} })`) });
  }
  return sections.slice(0, MOST_SECTIONS);
}

/** Rows that only have a name, such as the categories of a product. A word for each is enough. */
const isTag = (page: PageCode, { table, through }: Pick<Belonging, 'table' | 'through'>) =>
  through !== undefined && readableColumns(table).length <= 3 && page.titleOf(table).isName && !table.columns.some((column) => column.type === 'number' || PICTURE.test(column.name));

/** The names of such rows, as facts. */
function tagsOf(page: PageCode, table: AppTable, load: AppEndpoint, row: string): string[] {
  const known = new Set((page.contract.extras.get(load.output) ?? []).map(({ name }) => name));
  if (load.output !== `${table.type}Details`) return [];
  return belongingsOf(table, page.plan.tables).filter((item) => known.has(item.field) && isTag(page, item)).map(({ field, table: other }) => {
    const details = pageFor(page.plan, 'details', other, page.screen);
    const tag = variablesOf(other).row;
    const rows = `${row}${member(field)}`;
    const name = page.titleOf(other).code(tag);
    page.ui('Fact', 'Facts');
    const label = attribute(headingOf(other, table));
    if (!details) return `<Fact label=${label}>{${rows}?.map((${tag}) => ${name}).join(', ')}</Fact>`;
    return `<Fact label=${label}>
  {${rows}?.length ? (
    <span className="flex flex-wrap gap-x-4 gap-y-1">
      {${rows}.map((${tag}) => ${page.link(page.address(details, `${tag}.id`), `"${TEXT_LINK}"`, `{${name}}`).replace('<Link ', `<Link key={${tag}.id} `)})}
    </span>
  ) : null}
</Fact>`;
  });
}

/** A list of rows inside a page, with a way to add to it. */
function section(page: PageCode, { table, rows, load, reload, column }: Section, parent: AppTable, id: string, compact: boolean): { code: string; dialogs: string[] } {
  const { plan } = page;
  const { many } = nounsOf(table);
  const { row } = variablesOf(table);
  const look = lookOf(page, table, column ? [column] : [], load);
  const details = pageFor(plan, 'details', table, page.screen);
  const adding = compact || !column ? undefined : addingTo(page, table, reload, { parent: { table: parent, column, id }, small: true });
  const { buttons, dialogs } = compact || details ? { buttons: [], dialogs: [] } : changing(page, table, look, changesOf(page, table, load), reload, { given: adding?.given });
  const buy = compact ? undefined : selling(page, table, look, row);
  const shop = shopOf(plan);
  let amount: string | undefined;
  if (shop?.lines.table === table) {
    // "2 × Margherita" says more than its name.
    const quantity = table.columns.find(({ name }) => name === shop.lines.quantity)!;
    const { title } = look;
    look.rest = look.rest.filter((fact) => fact.column !== quantity);
    if (title) look.title = { ...title, code: (item) => `\`\${${valueOf(item, quantity.name)}} × \${${title.code(item)}}\`` };
    if (look.amount) amount = look.amount.text(row);
  }
  const content = rowContent(page, table, look, row, { details, actions: [...(buy ? [buy] : []), ...buttons], amount });
  if (look.picture) {
    page.ui('Picture');
    content.attributes.unshift(`picture={<Picture src={${pictureOf(look.picture, row)}} name={${nameOf(look, table, row)}} className="h-14 w-14 shrink-0 rounded-control" />}`);
  }
  page.ui('Row', 'Rows');
  const list = `{${rows}?.length ? (
  <Rows>
    {${rows}.map((${row}) => (
${indent(element('Row', `${row}.id`, content), 6)}
    ))}
  </Rows>
) : <p className="text-muted">No ${many} yet.</p>}`;
  const heading = headingOf(table, parent);
  if (compact) return { code: `<section>\n  <h3 className="mb-2 font-medium">${jsxText(heading)}</h3>\n${indent(list, 2)}\n</section>`, dialogs };
  page.ui('Card');
  return {
    code: `<Card title=${attribute(heading)}${adding ? ` actions={${together([adding.button])}}` : ''}>\n${indent(list, 2)}\n</Card>`,
    dialogs: [...(adding?.dialog ? [adding.dialog] : []), ...dialogs],
  };
}

// ─── One row ───────────────────────────────────────────────

/** What a row says about itself, without its name. `more` are other facts, as code. */
export function factsBlock(page: PageCode, table: AppTable, look: Look, row: string, { compact = false, more = [] }: { compact?: boolean; more?: string[] } = {}): string {
  const { title, author, stars, badge, amount, long, picture } = look;
  const shop = shopOf(page.plan);
  const isProduct = shop?.product === table && !compact;
  const all = [...(author ? [author] : []), ...page.factsOf(table)].filter(({ column }) => (!title?.isName || !title.columns.includes(column)) && column !== long?.column && !(isProduct && column === amount?.column));
  const parts: string[] = [];
  if (long) {
    const text = valueOf(row, long.column.name);
    const code = `<p className="max-w-prose whitespace-pre-line">{${text}}</p>`;
    parts.push(long.column.nullable ? `{${text} && ${code}}` : code);
  }
  const facts = all.map((fact) => {
    const { column, kind, label } = fact;
    // A fact without a value is not shown, so it has to be really empty and not a zero.
    const shown = fact.show(row);
    const value = kind === 'number' && column.nullable && fact !== stars && fact !== badge ? `{${fact.text(row)}}` : shown;
    return `<Fact label=${attribute(label)}${kind === 'long' ? ' className="sm:col-span-2"' : ''}>${value}</Fact>`;
  });
  const made = table.columns.find((column) => /^(created|inserted)_?(at|on|date)$/i.test(column.name) && MADE_AT.test(column.name) && column.date);
  if (made && page.screen.auth && !compact) {
    page.lib('format', 'formatDate');
    facts.push(`<Fact label="Added">{formatDate(${valueOf(row, made.name)})}</Fact>`);
  }
  facts.push(...more);
  if (facts.length) {
    page.ui('Fact', 'Facts');
    parts.push(`<Facts>\n${facts.map((fact) => indent(fact, 2)).join('\n')}\n</Facts>`);
  }
  if (isProduct && amount) {
    parts.push(`<div className="flex flex-wrap items-center gap-4">
  <span className="font-display text-2xl font-heading tabular-nums">{${amount.text(row)}}</span>
  ${selling(page, table, look, row)}
</div>`);
  }
  const text = parts.length > 1 ? `<div className="space-y-5">\n${parts.map((part) => indent(part, 2)).join('\n')}\n</div>` : parts.join('\n');
  if (!picture) return text;
  page.ui('Picture');
  return `<div className="flex flex-col gap-6 sm:flex-row">
  <Picture src={${pictureOf(picture, row)}} name={${nameOf(look, table, row)}} className="aspect-[4/3] w-full rounded-control sm:w-72 sm:shrink-0 sm:self-start" />
  <div className="min-w-0 flex-1">
${indent(text, 4)}
  </div>
</div>`;
}

/** A page about one row. */
export function detailsPage(page: PageCode): string {
  const { screen, plan } = page;
  const table = screen.page.table!;
  const load = screen.page.load!;
  const { one } = nounsOf(table);
  const id = page.param();
  const row = page.local(variablesOf(table).row);
  page.lib('api', load.fn).lib('hooks', 'useLoad').hook(`const { data: ${row}, error, loading, reload } = useLoad(() => ${load.fn}(${id}), [${id}]);`);
  const look = lookOf(page, table);
  const back = page.wayBack(table) ?? (plan.landing !== screen ? page.link('"/"', '', jsxText(plan.landing.label)) : undefined);
  const list = pageFor(plan, 'list', table, screen);

  const { update, remove } = changesOf(page, table, load);
  const editPage = update && pageFor(plan, 'edit', table, screen);
  const leave = remove ? `${page.goTo(quote(list ? page.route(list) : '/'))};` : '';
  const actions: string[] = [];
  const dialogs: string[] = [];
  if (editPage) {
    page.ui('buttonClass');
    actions.push(page.link(page.address(editPage, id), "{buttonClass({ variant: 'secondary' })}", 'Edit'));
  }
  const edits = changing(page, table, look, { update: editPage ? undefined : update }, 'void reload();', { words: true });
  const removes = changing(page, table, look, { remove }, leave, { words: true });
  actions.push(...edits.buttons, ...removes.buttons);
  dialogs.push(...edits.dialogs, ...removes.dialogs);

  const more = tagsOf(page, table, load, row);
  const wanted = sectionsOf(page, table, load, row, id);
  // A few short facts stand below the name, when there is something else to fill the page with.
  const short = [...(look.author ? [look.author] : []), ...page.factsOf(table)].filter(({ column }) => !look.title?.isName || !look.title.columns.includes(column));
  const isShort = wanted.length > 0 && !more.length && !look.picture && short.length <= 3 && !screen.auth && shopOf(plan)?.product !== table
    && short.every(({ kind }) => kind !== 'long' && kind !== 'address');
  const line = isShort && short.length ? short.map((fact) => brief(page, fact, row)) : [];
  const description = line.length ? `{${row} && ${line.length > 1 ? `[${line.join(', ')}].filter(Boolean).join(' · ')` : line[0]}}` : undefined;
  const facts = isShort ? '' : factsBlock(page, table, look, row, { more });
  const sections = wanted.map((item) => section(page, item, table, id, false));
  dialogs.push(...sections.flatMap((item) => item.dialogs));
  if (facts) page.ui('Card');
  const blocks = [...(facts ? [`<Card>\n${indent(facts, 2)}\n</Card>`] : []), ...sections.map(({ code }) => code)];
  const inside = blocks.length > 1 ? `<div className="space-y-6">\n${blocks.map((code) => indent(code, 2)).join('\n')}\n</div>` : blocks.join('\n');
  const title = look.title?.isName ? `{${row} ? ${look.title.code(row)} : ${quote(sentence(one))}}` : attribute(sentence(one));
  const content = [page.waiting(row), `{${row} && (\n${indent(inside || '<></>', 2)}\n)}`, ...dialogs].join('\n');
  return page.file(title, content, { description, back, actions: actions.length ? [actions.length > 1 ? `{${row} && <>${actions.join('')}</>}` : `{${row} && ${actions[0]}}`] : [] });
}

/**
 * For rows without a page of their own that have more to them, such as what was ordered: a window
 * with everything about one of them, and the button that opens it.
 */
export function detailsPart(page: PageCode, table: AppTable, look: Look): { button: (row: string) => string; dialog: string } | undefined {
  const { plan, contract } = page;
  const load = plan.endpoints.find((endpoint) => endpoint.kind === 'item' && endpoint.table === table && !endpoint.self && !endpoint.parent && !endpoint.repeats && page.allows(endpoint));
  if (!load || !contract.extras.get(`${table.type}Details`)?.some(({ name }) => contract.known.has(`${table.type}Details.${name}`))) return undefined;
  if (publicCondition(table) && ownership(table, plan.tables)) return undefined;
  const inner = page.inner();
  const row = inner.local(variablesOf(table).row);
  inner.lib('api', load.fn).lib('hooks', 'useLoad').hook(`const { data: ${row}, error, loading, reload } = useLoad(() => ${load.fn}(id), [id]);`);
  const own = lookOf(inner, table, [], load);
  const facts = factsBlock(inner, table, own, row, { compact: true, more: tagsOf(inner, table, load, row) });
  const sections = sectionsOf(inner, table, load, row, 'id').map((item) => section(inner, item, table, 'id', true).code);
  const { one } = nounsOf(table);
  const component = `${table.type}Contents`;
  const waiting = inner.waiting(row);
  page.part(`/** Everything about ${withArticle(one)}. */
function ${component}({ id }: { id: string }) {
${inner.statements}  return (
    <div className="space-y-6">
${indent(waiting, 6)}
      {${row} && (
        <>
${[...(facts ? [facts] : []), ...sections].map((code) => indent(code, 10)).join('\n')}
        </>
      )}
    </div>
  );
}
`);
  const [open, setOpen] = page.state('open', '', table.type);
  page.ui('Button', 'Dialog').lib('types', `type ${table.type}`);
  return {
    button: (item) => `<Button variant="secondary" size="sm" onClick={() => ${setOpen}(${item})}>Details</Button>`,
    dialog: `<Dialog open={${open} !== undefined} title=${look.title?.isName ? `{${open} ? ${look.title.code(open)} : ''}` : `"${sentence(one)}"`} onClose={() => ${setOpen}(undefined)}>
  {${open} && <${component} id={${open}.id} />}
</Dialog>`,
  };
}
