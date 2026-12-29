import { allowedValues, pageFor, scoreColumn, type AppColumn, type AppEndpoint, type AppTable } from '../appPlan';
import { attribute, quote } from '../codeStrings';
import { startOf } from './list';
import { choiceLabel, indent, isMoney, labelOf, nounsOf, referencesOf, sentence, valueOf, variablesOf, type PageCode } from './parts';
import { addingTo, element, lookOf, nameOf, pictureOf, rowContent, type Adding } from './rows';

/** Pages that bring several lists together: their figures, and the latest rows of each. */

const LATEST = 5;
const MOST_STATS = 4;
const COUNTS = /clicks?$|views?$|visits?$|sales$|sold$|quantity$|distance|calories|steps|minutes$|hours$|points$|streams$|downloads$/i;

/** The latest rows of a list, with a link to all of them. `rows` is their code. */
export function latest(page: PageCode, endpoint: AppEndpoint, rows: string, heading?: string): string {
  const table = endpoint.table!;
  const { plan, screen } = page;
  const { many } = nounsOf(table);
  const { row } = variablesOf(table);
  const look = lookOf(page, table, [], endpoint);
  const details = pageFor(plan, 'details', table, screen);
  const all = pageFor(plan, 'list', table, screen);
  const content = rowContent(page, table, look, row, { details });
  if (look.picture) {
    page.ui('Picture');
    content.attributes.unshift(`picture={<Picture src={${pictureOf(look.picture, row)}} name={${nameOf(look, table, row)}} className="h-14 w-14 shrink-0 rounded-control" />}`);
  }
  // What is still to come counts, and what comes next comes first.
  const start = startOf(table);
  let shown = `${rows}.slice(0, ${LATEST})`;
  if (start) {
    const now = start.date === 'day' ? 'today()' : 'new Date().toISOString()';
    if (start.date === 'day') page.lib('format', 'today');
    const value = valueOf('item', start.name);
    shown = `${rows}.filter((item) => ${value} >= ${now}).sort((a, b) => ${valueOf('a', start.name)}.localeCompare(${valueOf('b', start.name)})).slice(0, ${LATEST})`;
  }
  const next = page.local(start ? `next${sentence(variablesOf(table).rows)}` : `latest${sentence(variablesOf(table).rows)}`);
  page.ui('Card', 'Row', 'Rows');
  const link = all && page.link(attribute(page.route(all)), '"rounded-control text-sm font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"', 'See all');
  page.hook(`const ${next} = ${shown.replace(rows, `(${rows} ?? [])`)};`);
  return `<Card title=${attribute(heading ?? (start ? `Next ${many}` : sentence(many)))}${link ? ` actions={${link}}` : ''}>
  {${next}.length > 0 ? (
    <Rows>
      {${next}.map((${row}) => (
${indent(element('Row', `${row}.id`, content), 8)}
      ))}
    </Rows>
  ) : <p className="text-muted">No ${many}${start ? ' ahead' : ' yet'}.</p>}
</Card>`;
}

/** Figures about a list: how many rows there are, and what they add up to. */
function statsOf(page: PageCode, table: AppTable, rows: string, alone: boolean): string[] {
  const { row } = variablesOf(table);
  const noun = sentence(nounsOf(table).many);
  page.ui('Stat').lib('format', 'formatNumber');
  const stat = (label: string, value: string) => `<Stat label=${attribute(label)} value={${value}} />`;
  const stats = [stat(noun, `formatNumber(${rows}.length)`)];
  const sum = (column: AppColumn, digits: string) => `formatNumber(${rows}.reduce((sum, ${row}) => sum + ${column.nullable ? `(${valueOf(row, column.name)} ?? 0)` : valueOf(row, column.name)}, 0)${digits})`;
  const money = table.columns.find((column) => isMoney(column) && !/price$|budget|balance/i.test(column.name));
  const count = table.columns.find((column) => column.type === 'number' && COUNTS.test(column.name) && column !== scoreColumn(table));
  if (money) stats.push(stat(/^(amount|total)$/i.test(money.name) ? `${noun} in total` : `${labelOf(money.name)} in total`, sum(money, ', 2')));
  if (count) stats.push(stat(labelOf(count.name), sum(count, '')));
  const state = alone ? table.columns.find((column) => allowedValues(column).length > 1 && allowedValues(column).length <= 4) : undefined;
  if (state) {
    stats.push(...allowedValues(state).map((value) => stat(choiceLabel(value), `formatNumber(${rows}.filter((${row}) => ${valueOf(row, state.name)} === ${quote(value)}).length)`)));
  }
  return stats;
}

/** Tables in the order in which people add to them: first what takes place soon, then expenses rather than the categories that expenses point to. */
export function byAdding(tables: AppTable[]): AppTable[] {
  const rank = (table: AppTable) => (startOf(table) ? 0 : tables.some((other) => other !== table && referencesOf(other, tables).some(({ target }) => target === table)) ? 2 : 1);
  return [...tables].sort((a, b) => rank(a) - rank(b));
}

export function overviewPage(page: PageCode): string {
  const { screen } = page;
  const lists = screen.page.lists!;
  page.lib('hooks', 'useLoad').lib('api', ...lists.map(({ fn }) => fn));
  const names = lists.map((list) => page.local(variablesOf(list.table!).rows));
  let data: string;
  const start = startOf(lists[0].table!);
  if (lists.length === 1) {
    [data] = names;
    page.hook(`const { data${data === 'data' ? '' : `: ${data}`}, error, loading, reload } = useLoad(() => ${lists[0].fn}(${start ? `{ sort: ${quote(start.name)} }` : ''}));`);
  } else {
    data = 'data';
    page.hook(`const { data, error, loading, reload } = useLoad(async () => {
  const [${names.join(', ')}] = await Promise.all([${lists.map(({ fn }) => `${fn}()`).join(', ')}]);
  return { ${names.join(', ')} };
});`);
  }
  const rowsOf = (index: number, optional = true) => (lists.length === 1 ? data : `${data}${optional ? '?' : ''}.${names[index]}`);
  lists.forEach((list, index) => page.loaded.set(list.table!, rowsOf(index)));

  const stats = lists.flatMap((list, index) => statsOf(page, list.table!, rowsOf(index, false), lists.length === 1).map((code, order) => ({ code, order })))
    // First how many there are of everything, then what it adds up to.
    .sort((a, b) => a.order - b.order).slice(0, MOST_STATS).map(({ code }) => code);
  // One button is enough.
  let adding: Adding | undefined;
  for (const table of byAdding(lists.map((list) => list.table!))) adding ??= addingTo(page, table, 'void reload();');
  const cards = lists.map((list, index) => latest(page, list, rowsOf(index)));
  page.ui('Card');
  const blocks = [
    ...(stats.length ? [`<Card>
  <div className="grid grid-cols-2 gap-6${stats.length > 2 ? ` sm:grid-cols-${Math.min(4, stats.length)}` : ''}">
${stats.map((code) => indent(code, 4)).join('\n')}
  </div>
</Card>`] : []),
    cards.length > 1 ? `<div className="grid items-start gap-6 lg:grid-cols-2">\n${cards.map((code) => indent(code, 2)).join('\n')}\n</div>` : cards[0],
  ];
  const content = [
    page.waiting(data),
    `{${data} && (\n  <div className="space-y-6">\n${blocks.map((code) => indent(code, 4)).join('\n')}\n  </div>\n)}`,
    ...(adding?.dialog ? [adding.dialog] : []),
  ].join('\n');
  return page.file(attribute(screen.label), content, { actions: adding ? [adding.button] : [] });
}
