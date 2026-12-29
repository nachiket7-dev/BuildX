import { allowedValues, inputColumns, inputOf, isDerived, isOptional, pageFor, shopOf, targetOf, type AppColumn, type AppPlan, type Shop } from '../appPlan';
import { attribute, jsxText, property, quote } from '../codeStrings';
import { cartType } from '../contract';
import { fieldFor, readField } from './form';
import { indent, labelOf, nounsOf, valueOf, variablesOf, withArticle, type PageCode } from './parts';
import { lookOf, nameOf, pictureOf } from './rows';

/** The cart of a shop, and the page on which people order what is in it. */

const client = (next: boolean) => (next ? "'use client';\n\n" : '');

/** What is in the cart, for every page that needs it. */
export function cartFile(plan: AppPlan, shop: Shop): string {
  const { row, rows } = variablesOf(shop.product);
  const entry = cartType(plan);
  return `${client(plan.next)}import { ${shop.products.fn} } from './api';
import { useLoad, useShared } from './hooks';
import type { ${entry} } from './types';

const NOTHING: ${entry}[] = [];

/** What someone wants to order. It is the same on every page, and still there after a reload. */
export function useCart() {
  const [entries, setEntries] = useShared('cart', NOTHING);
  const quantityOf = (id: string) => entries.find((entry) => entry.id === id)?.quantity ?? 0;
  /** Puts something into the cart, or takes it out with 0. */
  const setQuantity = (id: string, quantity: number) => setEntries((current) => {
    const known = current.some((entry) => entry.id === id);
    const next = known ? current.map((entry) => (entry.id === id ? { id, quantity } : entry)) : [...current, { id, quantity }];
    return next.filter((entry) => entry.quantity > 0);
  });
  const count = entries.reduce((sum, entry) => sum + entry.quantity, 0);
  return { entries, count, quantityOf, setQuantity };
}

/** The cart with the names and prices of what is in it. */
export function useCartItems() {
  const cart = useCart();
  const { data: ${rows}, error, loading, reload } = useLoad(() => ${shop.products.fn}());
  const items = cart.entries.flatMap(({ id, quantity }) => {
    const ${row} = ${rows}?.find((item) => item.id === id);
    return ${row} ? [{ ${row}, quantity }] : [];
  });
  const total = items.reduce((sum, { ${row}, quantity }) => sum + ${valueOf(row, shop.price.name)} * quantity, 0);
  return { ...cart, items, total, error, loading, reload };
}
`;
}

export const addToCartFile = (next: boolean) => `${client(next)}import { MinusIcon, PlusIcon } from 'lucide-react';
import { useCart } from '../lib/cart';
import { Button } from './ui';

/** Puts something into the cart. Once it is there, it changes how many. */
export default function AddToCart({ id, name }: { id: string; name: string }) {
  const { quantityOf, setQuantity } = useCart();
  const quantity = quantityOf(id);
  if (quantity === 0) return <Button size="sm" aria-label={\`Add \${name} to the cart\`} onClick={() => setQuantity(id, 1)}>Add to cart</Button>;
  return (
    <div role="group" aria-label={\`\${name} in the cart\`} className="inline-flex items-center rounded-control border border-line">
      <Button variant="quiet" size="sm" aria-label="One less" onClick={() => setQuantity(id, quantity - 1)}><MinusIcon className="h-4 w-4" aria-hidden="true" /></Button>
      <span aria-live="polite" className="min-w-6 text-center text-sm font-medium tabular-nums">{quantity}</span>
      <Button variant="quiet" size="sm" aria-label="One more" onClick={() => setQuantity(id, quantity + 1)}><PlusIcon className="h-4 w-4" aria-hidden="true" /></Button>
    </div>
  );
}
`;

/** What is in the cart, as rows with a total. */
function cartRows(page: PageCode, shop: Shop, changes: boolean): string {
  const { product, price } = shop;
  const { row } = variablesOf(product);
  const inner = page.inner();
  const look = lookOf(inner, product);
  const name = nameOf({ ...look, title: inner.titleOf(product) }, product, row);
  page.ui('Row', 'Rows').lib('format', 'formatNumber');
  if (look.picture) page.ui('Picture');
  if (changes) page.shared('AddToCart');
  const attributes = [
    `key={${row}.id}`,
    ...(look.picture ? [`picture={<Picture src={${pictureOf(look.picture, row)}} name={${name}} className="h-14 w-14 shrink-0 rounded-control" />}`] : []),
    `title={${changes ? name : `\`\${quantity} × \${${name}}\``}}`,
    ...(changes ? [`facts={[formatNumber(${valueOf(row, price.name)}, 2)]}`] : []),
    `value={formatNumber(${valueOf(row, price.name)} * quantity, 2)}`,
    ...(changes ? [`actions={<AddToCart id={${row}.id} name={${name}} />}`] : []),
  ];
  return `<Rows>
  {items.map(({ ${row}, quantity }) => (
    <Row
${attributes.map((code) => `      ${code}`).join('\n')}
    />
  ))}
</Rows>
<p className="mt-4 flex justify-between border-t border-line pt-4 font-medium"><span>Total</span><span className="tabular-nums">{formatNumber(total, 2)}</span></p>`;
}

function emptyCart(page: PageCode, shop: Shop): string {
  const { plan, screen } = page;
  const list = pageFor(plan, 'list', shop.product, screen) ?? (plan.landing === screen ? undefined : plan.landing);
  page.ui('EmptyState', 'ErrorNotice', 'Loading', 'buttonClass');
  const action = list && page.link(attribute(page.route(list)), '{buttonClass()}', jsxText(`Go to ${list.label.toLowerCase()}`));
  return `{error && <ErrorNotice message={error} onRetry={reload} className="mb-6" />}
{entries.length > 0 && items.length === 0 && loading && <Loading />}
{items.length === 0 && (entries.length === 0 || !loading) && <EmptyState title="Your cart is empty" description="What you add to it shows up here."${action ? ` action={${action}}` : ''} />}`;
}

export function cartPage(page: PageCode): string {
  const { plan, screen } = page;
  const shop = shopOf(plan)!;
  const checkout = pageFor(plan, 'checkout', undefined, screen);
  if (!checkout) return orderPage(page, shop);
  page.lib('cart', 'useCartItems').hook('const { entries, items, total, error, loading, reload } = useCartItems();');
  const empty = emptyCart(page, shop);
  const rows = cartRows(page, shop, true);
  page.ui('Card', 'buttonClass');
  const go = page.link(attribute(page.route(checkout)), "{buttonClass({ className: 'mt-5 w-full sm:w-auto' })}", 'Go to checkout');
  return page.file(attribute(screen.label), `${empty}
{items.length > 0 && (
  <Card className="max-w-2xl">
${indent(rows, 4)}
    ${go}
  </Card>
)}`);
}

const HAPPENS_NOW = /^(order(ed)?|purchased?|placed|date|created|transaction|payment|paid|processed)/i;

export function checkoutPage(page: PageCode): string {
  return orderPage(page, shopOf(page.plan)!);
}

/** A page that shows what is in the cart and orders it. */
function orderPage(page: PageCode, shop: Shop): string {
  const { plan, screen } = page;
  const { tables } = plan;
  const { product, price, order, create, pay } = shop;
  const { row } = variablesOf(product);
  const orderNoun = nounsOf(order).one;
  const now = (column: AppColumn) => {
    if (column.date !== 'day') return 'new Date().toISOString()';
    page.lib('format', 'today');
    return 'today()';
  };
  const state = (column: AppColumn) => quote(allowedValues(column)[0] ?? 'pending');
  const isShared = (column: AppColumn) => product.columns.some((other) => other.name === column.name && targetOf(other, tables) !== undefined && targetOf(other, tables) === targetOf(column, tables));

  const values: string[] = [];
  const fields: string[] = [];
  const loads = new Set<string>();
  const columns = inputOf(order, plan);
  /** One order can only have one restaurant. */
  const divided = columns.find(isShared);
  const ordered = divided ? 'ordered' : 'items';
  const sum = divided ? `ordered.reduce((sum, { ${row}, quantity }) => sum + ${valueOf(row, price.name)} * quantity, 0)` : 'total';
  const ask = (column: AppColumn) => {
    const { code, load } = fieldFor(page, order, column, { auth: true });
    fields.push(code);
    if (load) loads.add(load);
    values.push(`${property(column.name)}: ${readField(column)},`);
  };
  for (const column of columns) {
    const name = property(column.name);
    if (column === divided) values.push(`${name}: from,`);
    else if (column.date === 'day' || column.date === 'moment') {
      if (HAPPENS_NOW.test(column.name)) values.push(`${name}: ${now(column)},`);
      else if (!isOptional(column)) ask(column);
    } else if (!isDerived(column, product, tables) && !column.json && !/(_id|Id)$/.test(column.name) && (!isOptional(column) || column.type === 'string')) ask(column);
  }

  let paying = '';
  let hint = '';
  if (pay) {
    const { table } = pay;
    const parts = inputColumns(table!, pay).flatMap((column): string[] => {
      const name = property(column.name);
      if (targetOf(column, tables) === order) return [`${name}: order.id`];
      if (/method|type|provider/i.test(column.name) && column.type === 'string') {
        const options = allowedValues(column).length > 1 ? allowedValues(column) : ['card', 'cash'];
        page.ui('Select').lib('format', 'formatChoice');
        fields.push(`<Select label=${attribute(labelOf(column.name))} name=${attribute(column.name)} hint="No payment service is connected yet, so nothing is charged." required>
  {[${options.map(quote).join(', ')}].map((method) => <option key={method} value={method}>{formatChoice(method)}</option>)}
</Select>`);
        return [`${name}: text(${quote(column.name)})`];
      }
      if (isOptional(column) && !(column.type === 'number' || (column.date && HAPPENS_NOW.test(column.name)))) return [];
      if (column.date) return [`${name}: ${now(column)}`];
      return [`${name}: ${column.type === 'number' ? sum : state(column)}`];
    });
    page.lib('api', pay.fn);
    if (!fields.length) hint = '<p className="mt-3 text-sm text-muted">No payment service is connected yet, so nothing is charged.</p>';
    paying = `await ${pay.fn}({ ${parts.join(', ')} });`;
  }

  const usesForm = fields.length > 0;
  const list = pageFor(plan, 'list', order, screen);
  page.lib('cart', 'useCartItems').lib('api', create.fn).lib('hooks', 'useAction').ui('Card', 'Button');
  page.hook('const { entries, items, total, setQuantity, error, loading, reload } = useCartItems();');
  const empty = emptyCart(page, shop);
  for (const load of loads) page.hook(load);
  const place = [
    `${paying ? 'const order = ' : ''}await ${create.fn}({`,
    ...values.map((line) => `  ${line}`),
    `  items: ${ordered}.map(({ ${row}, quantity }) => ({ id: ${row}.id, quantity })),`,
    '});',
    '// What is ordered leaves the cart, so that nothing is ordered twice.',
    `${ordered}.forEach(({ ${row} }) => setQuantity(${row}.id, 0));`,
    ...(paying ? [paying] : []),
  ];
  const target = divided && targetOf(divided, tables);
  const body = divided ? [
    `// Every ${nounsOf(target!).one} gets ${withArticle(orderNoun)} of its own.`,
    `for (const from of new Set(items.map(({ ${row} }) => ${valueOf(row, divided.name)}))) {`,
    `  const ordered = items.filter(({ ${row} }) => ${valueOf(row, divided.name)} === from);`,
    ...place.map((line) => `  ${line}`),
    '}',
  ] : place;
  page.hook(`const place = useAction(async (${usesForm ? 'form: FormData' : ''}) => {
${usesForm ? "  const text = (name: string) => String(form.get(name) ?? '').trim();\n" : ''}${body.map((line) => `  ${line}`).join('\n')}
});`);
  const [done, setDone] = list ? ['', ''] : page.state('done', 'false');
  const after = list ? page.goTo(quote(page.route(list))) : `${setDone}(true)`;
  page.imports.add('react', 'type FormEvent');
  page.hook(`const submit = async (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  if (await place.run(${usesForm ? 'new FormData(event.currentTarget)' : ''})) ${after};
};`);
  const rows = cartRows(page, shop, !pageFor(plan, 'cart', undefined, screen));
  const button = page.gated(create, `<Button type="submit" loading={place.pending} className="mt-5 w-full">Place ${orderNoun}</Button>`, `Sign in to ${orderNoun}`);
  const summary = `<Card title=${attribute(`Your ${orderNoun}`)}>
${indent(rows, 2)}
  ${button}${hint ? `\n  ${hint}` : ''}
</Card>`;
  const form = usesForm
    ? `<form onSubmit={submit} className="grid items-start gap-6 lg:grid-cols-2">
  <Card title="${pay && fields.length === 1 ? 'Payment' : 'Details'}">
    <div className="space-y-4">
${fields.map((code) => indent(code, 6)).join('\n')}
    </div>
  </Card>
${indent(summary, 2)}
</form>`
    : `<form onSubmit={submit} className="max-w-2xl">\n${indent(summary, 2)}\n</form>`;
  page.ui('ErrorNotice');
  if (done) page.ui('Notice');
  return page.file(attribute(screen.label), `${done ? `{${done} && <Notice className="mb-6">Thank you! Your ${orderNoun} is placed.</Notice>}\n` : ''}{place.error && <ErrorNotice message={place.error} className="mb-6" />}
${empty}
{items.length > 0 && (
${indent(form, 2)}
)}`);
}
