import { canFillIn, pageFor, type AppEndpoint, type AppTable } from '../appPlan';
import { attribute, jsxText, quote } from '../codeStrings';
import { factsBlock } from './details';
import { formFor } from './form';
import { latest } from './overview';
import { indent, nounsOf, sentence, variablesOf, type PageCode } from './parts';
import { lookOf } from './rows';

/** Pages with one form or one thing: adding, changing, settings, one's profile, and pages that are still to be built. */

/** Where one sees a row after it was saved: in the list of all of them, or in an overview. */
function homeOf(page: PageCode, table: AppTable) {
  const { plan, screen } = page;
  return pageFor(plan, 'list', table, screen) ?? plan.screens.find((other) => other !== screen && other.page.lists?.some((list) => list.table === table));
}

/** A page to add something. */
export function createPage(page: PageCode): string {
  const { screen } = page;
  const { table, send } = screen.page as { table: AppTable; send: AppEndpoint };
  const home = homeOf(page, table);
  const form = formFor(page, table, { create: send });
  page.ui('Card');
  if (home) {
    const go = page.goTo(quote(page.route(home)));
    return page.file(attribute(screen.label), `<Card className="max-w-2xl"><${form} onSaved={() => ${go}} /></Card>`, { back: page.link(attribute(page.route(home)), '', jsxText(home.label)) });
  }
  // Nothing else shows what was saved, so this page does.
  const list = page.listOf(table);
  const { one } = nounsOf(table);
  const [saved, setSaved] = page.state('saved', '0');
  page.ui('Notice');
  let below = '';
  let after = '';
  if (list) {
    const { rows } = variablesOf(table);
    const name = page.local(rows);
    page.lib('api', list.fn).lib('hooks', 'useLoad').hook(`const { data: ${name}, reload } = useLoad(() => ${list.fn}());`);
    page.loaded.set(table, name);
    below = latest(page, list, name, sentence(nounsOf(table).many));
    after = ' void reload();';
  }
  const formCard = `<Card>
  {${saved} > 0 && <Notice className="mb-4">Your ${one} is saved. Thank you!</Notice>}
  <${form} key={${saved}} onSaved={() => { ${setSaved}(${saved} + 1);${after} }} />
</Card>`;
  return page.file(attribute(screen.label), below ? `<div className="grid items-start gap-6 lg:grid-cols-2">\n${indent(formCard, 2)}\n${indent(below, 2)}\n</div>` : formCard.replace('<Card>', '<Card className="max-w-2xl">'));
}

/** A page to change something. */
export function editPage(page: PageCode): string {
  const { screen, plan } = page;
  const { table, load, send } = screen.page as { table: AppTable; load: AppEndpoint; send: AppEndpoint };
  const id = page.param();
  const row = page.local(variablesOf(table).row);
  page.lib('api', load.fn).lib('hooks', 'useLoad').ui('Card').hook(`const { data: ${row}, error, loading, reload } = useLoad(() => ${load.fn}(${id}), [${id}]);`);
  const form = formFor(page, table, { update: { ...send, creates: false } });
  const details = pageFor(plan, 'details', table, screen);
  const home = homeOf(page, table);
  const go = details ? page.goTo(page.address(details, id).slice(1, -1)) : page.goTo(quote(home ? page.route(home) : '/'));
  const back = details ? page.link(page.address(details, id), '', jsxText(details.label)) : page.wayBack(table);
  return page.file(attribute(screen.label), `${page.waiting(row)}
{${row} && <Card className="max-w-2xl"><${form} row={${row}} onSaved={() => ${go}} /></Card>}`, { back });
}

/** A page with settings: one form, filled in with what was saved last. */
export function settingsPage(page: PageCode): string {
  const { screen, plan } = page;
  const { table, load, send } = screen.page as { table: AppTable; load: AppEndpoint; send: AppEndpoint };
  const rows = page.local(variablesOf(table).rows);
  page.lib('api', load.fn).lib('hooks', 'useLoad').ui('Card', 'Notice').hook(`const { data: ${rows}, error, loading, reload } = useLoad(() => ${load.fn}());`);
  const create = plan.endpoints.find((endpoint) => endpoint.kind === 'create' && endpoint.table === table && !endpoint.params.length && page.allows(endpoint) && canFillIn(endpoint, plan));
  const form = send.kind === 'update' ? formFor(page, table, { update: send, create }) : formFor(page, table, { create: send, prefill: true });
  const [saved, setSaved] = page.state('saved', 'false');
  const only = send.kind === 'update' && !create && !send.creates;
  if (only) page.ui('EmptyState');
  return page.file(attribute(screen.label), `${page.waiting(rows)}
{${rows}${only ? '?.[0]' : ''} && (
  <Card className="max-w-2xl">
    {${saved} && <Notice className="mb-4">Your changes are saved.</Notice>}
    <${form} row={${rows}[0]} onSaved={() => { ${setSaved}(true); void reload(); }} />
  </Card>
)}${only ? `\n{${rows}?.length === 0 && <EmptyState title="No settings yet" />}` : ''}`);
}

/** One's own page: what the app knows about a person, and what is theirs. */
export function profilePage(page: PageCode): string {
  const { screen, plan } = page;
  const { table, load, send } = screen.page as { table: AppTable; load: AppEndpoint; send?: AppEndpoint };
  const row = page.local(variablesOf(table).row === 'user' ? 'me' : variablesOf(table).row);
  page.lib('api', load.fn).lib('hooks', 'useLoad').ui('Card').hook(`const { data: ${row}, error, loading, reload } = useLoad(() => ${load.fn}());`);
  const look = lookOf(page, table);
  // Names stand among the facts here, because the page has a title of its own.
  const facts = factsBlock(page, table, { ...look, title: undefined, badge: undefined, picture: look.picture }, row);
  const cards = [`<Card title="About you">\n${indent(facts || '<p className="text-muted">Nothing yet.</p>', 2)}\n</Card>`];
  if (send && canFillIn(send, plan)) {
    const form = formFor(page, table, { update: { ...send, creates: false } });
    const [saved, setSaved] = page.state('saved', 'false');
    page.ui('Notice');
    cards.push(`<Card title="Change your details">
  {${saved} && <Notice className="mb-4">Your changes are saved.</Notice>}
  <${form} row={${row}} onSaved={() => { ${setSaved}(true); void reload(); }} />
</Card>`);
  }
  // Lists of one's own that the blueprint mentions, such as "order history".
  const own = plan.endpoints.filter((endpoint) => endpoint.kind === 'list' && endpoint.table && !endpoint.params.length && !endpoint.repeats && endpoint.table !== table && page.allows(endpoint)
    && endpoint.auth && new RegExp(`\\b${nounsOf(endpoint.table).one.split(' ').slice(-1)[0]}`, 'i').test(screen.about)).slice(0, 3);
  for (const list of own) {
    const rows = page.local(variablesOf(list.table!).rows);
    page.lib('api', list.fn).hook(`const { data: ${rows} } = useLoad(() => ${list.fn}());`);
    page.loaded.set(list.table!, rows);
    cards.push(latest(page, list, rows, `Your ${nounsOf(list.table!).many}`));
  }
  const inside = cards.length > 1 ? `<div className="grid items-start gap-6 lg:grid-cols-2">\n${cards.map((code) => indent(code, 2)).join('\n')}\n</div>` : cards[0];
  return page.file(attribute(screen.label), `${page.waiting(row)}\n{${row} && (\n${indent(inside, 2)}\n)}`);
}

/** A page about something that the data of the app does not cover. It says what is planned, and leads on. */
export function plannedPage(page: PageCode): string {
  const { screen, plan } = page;
  const parts = screen.about.split(/,\s+(?![^(]*\))|;\s+/).map((part) => part.trim()).filter(Boolean);
  page.ui('EmptyState');
  const list = parts.length > 1
    ? `\n  <ul className="mx-auto mt-3 w-fit list-disc space-y-1 pl-5 text-left">\n${parts.map((part) => `    <li>${jsxText(sentence(part))}</li>`).join('\n')}\n  </ul>\n` : '';
  const text = parts.length > 1 ? 'It is planned to have:' : parts[0] ? sentence(parts[0]) : 'Nothing is planned for it yet.';
  const empty = `<EmptyState title="This page is still to be built" description=${attribute(text)}${list ? `>${list}</EmptyState>` : ' />'}`;
  const others = screen === plan.landing ? plan.screens.filter((other) => other !== screen && other.inNavigation).slice(0, 6) : [];
  if (!others.length) return page.file(attribute(screen.label), empty);
  page.ui('Tile', 'Tiles');
  return page.file(attribute(screen.label), `${empty}
<Tiles className="mt-6">
${others.map((other) => `  <Tile title={${page.link(attribute(page.route(other)), '', jsxText(other.label))}} />`).join('\n')}
</Tiles>`);
}
