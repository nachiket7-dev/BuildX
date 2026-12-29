import {
  allowedValues, callName, contactColumns, inputColumns, inputOf, isCost, isOptional, isState, ownership, parentColumn, peopleTable, publicCondition, shopOf, singular, targetOf, words,
  type AppColumn, type AppEndpoint, type AppPlan, type AppTable, type Shop,
} from './appPlan';
import { authorIn } from './authors';
import { belongingsOf, FOR_ALL, isOpenWith, type Belonging } from './belongings';
import { comment, member, property, quote } from './codeStrings';
import type { Contract } from './contract';

/**
 * What the server of an app does without AI: it finds, checks and stores rows, and nobody gets to
 * see or change what belongs to someone else. Whatever a blueprint describes beyond that is left
 * to the AI, which starts from these files.
 */

export const purpose = ({ method, path, description }: AppEndpoint) => comment(`${method} ${path}${description ? `: ${description}` : ''}`);

/** The file of a part of the API, by the first part of its path. */
export const fileOf = (resource: string) => (/^[\w-]+$/.test(resource) ? resource : words(resource).join('-') || 'other');
export const servicePath = (resource: string) => `backend/src/services/${fileOf(resource)}.ts`;
export const routesPath = (resource: string) => `backend/src/routes/${fileOf(resource)}.ts`;
export const resourcesOf = (plan: AppPlan) => [...new Set(plan.endpoints.map((endpoint) => endpoint.resource))];

/** What a function answers until the AI has written it. */
export const NOT_READY = 'This part of the app is not ready yet.';

const label = (type: string) => words(type).join(' ');
const variable = (type: string) => type.charAt(0).toLowerCase() + type.slice(1);
const plural = (type: string) => (/s$/.test(type) ? `${type}List` : `${type.replace(/([^aeiou])y$/, '$1ie')}s`);

// ─── Who may see what ──────────────────────────────────────

/** The rows of other tables that a details type lists, when the tables say which those are. */
function childLists(table: AppTable, plan: AppPlan, contract: Contract): { extra: { name: string; type: string }; known?: Belonging }[] {
  const belongings = belongingsOf(table, plan.tables);
  return (contract.extras.get(`${table.type}Details`) ?? []).map((extra) => {
    const known = belongings.find(({ field, table: child }) => field === extra.name && `${child.type}[]` === extra.type);
    if (known) return { extra, known };
    // The AI can have given them another name.
    const child = plan.tables.find((item) => `${item.type}[]` === extra.type);
    const column = child && isOpenWith(child, table, plan.tables) ? parentColumn(child, table) : undefined;
    return { extra, known: child && column ? { field: extra.name, table: child, column } : undefined };
  });
}

// ─── What needs the AI ─────────────────────────────────────

/** Words that say nothing beyond finding and storing rows. */
const PLAIN = new Set(`a about account add all allow an and any app are as authenticated available back be been belong belonging by can create created current currently
  data delete detail each edit entry every existing fetch field filter filtered find for from full get given has have her his id in info information into is it item its
  list load logged make many matching me my name new of on one only optional or order ordered other our own owned page paginated pagination people person profile provide
  read record remove result retrieve return row save saved search see select set show signed single sort sorted specific store that the their them this to update user
  using value via view which who with within you your`.split(/\s+/));

/** Whether a description asks for more than its rows, such as "watering also updates the plant". */
function saysMore({ description, path, table, parent }: AppEndpoint, plan: AppPlan): boolean {
  const columns = [table, parent].flatMap((item) => item?.columns.map((column) => column.name) ?? []);
  const known = new Set([path, ...plan.tables.map((item) => item.name), ...columns].flatMap(words).map(singular));
  return new Set(words(description).map(singular).filter((word) => word.length > 2 && !PLAIN.has(word) && !known.has(word))).size > 2;
}

const RIGHTS = /\b(admins?|administrators?|managers?|staff|moderators?|roles?|permissions?|only the)\b/i;

/**
 * What the AI has to do for a function: write all of it, or a part that is not just storing and
 * finding rows, such as totals, special selections, or rules about who may do it. Sometimes it is
 * only unclear whose rows are meant.
 */
type Missing = 'all' | 'part' | 'unclear' | 'nothing';

function missingIn(endpoint: AppEndpoint, plan: AppPlan, contract: Contract): Missing {
  const { table, kind, description, parent, auth, self, input, resource } = endpoint;
  if (kind === 'other' || !table) return 'all';
  const added = (type: string) => (contract.extras.get(type) ?? []).some((extra) => !contract.known.has(`${type}.${extra.name}`));
  const last = endpoint.path.split('/').pop()!;
  const selection = kind === 'list' && !parent && fileOf(last) !== fileOf(resource);
  const details = kind === 'item' && childLists(table, plan, contract).some((list) => !list.known);
  const reads = kind === 'list' || kind === 'item';
  // Whether all of these rows are for everyone, or only one's own, takes more than the tables to tell.
  const owner = ownership(table, plan.tables);
  const unclear = !self && ((reads && auth && !parent && Boolean(owner?.through || (owner && FOR_ALL.test(description)))) || (kind === 'list' && table.owner === 'id'));
  if (selection || details || RIGHTS.test(description) || saysMore(endpoint, plan)
    || (kind !== 'remove' && added(table.type)) || (input !== undefined && added(input))) return 'part';
  return unclear ? 'unclear' : 'nothing';
}

/** Whether people see rows of a table that are not theirs. */
const isSeenByAll = (table: AppTable, plan: AppPlan) =>
  Boolean(publicCondition(table)) || plan.endpoints.some((endpoint) => endpoint.table === table && (endpoint.kind === 'list' || endpoint.kind === 'item') && !endpoint.auth && !endpoint.self);

/** The functions of these resources that miss one of these. */
export const functionsMissing = (missing: Missing[], resources: string[], plan: AppPlan, contract: Contract): AppEndpoint[] =>
  plan.endpoints.filter((endpoint) => resources.includes(endpoint.resource) && !endpoint.repeats && missing.includes(missingIn(endpoint, plan, contract)));

// ─── Input ─────────────────────────────────────────────────

/** The check of one field, as zod code. */
function rule(column: AppColumn, type: string, optional: boolean): string {
  if (column.json) {
    return `z.custom<${type}[${quote(column.name)}]>((value) => ${optional ? 'value === undefined || value === null || ' : ''}(typeof value === 'object' && value !== null))`;
  }
  const allowed = allowedValues(column);
  const [base] = column.type.split('[]');
  const one = column.date ?? (base === 'number' ? 'z.number()'
    : base === 'boolean' ? 'z.boolean()'
      : allowed.length > 1 ? `z.enum([${allowed.map((value) => quote(value)).join(', ')}])`
        : `z.string().trim()${optional || column.type.endsWith('[]') ? '' : '.min(1)'}.max(20000)`);
  return `${column.type.endsWith('[]') ? `z.array(${one}).max(1000)` : one}${column.nullable ? '.nullable()' : ''}${optional ? '.optional()' : ''}`;
}

const inputName = (table: AppTable) => `${variable(table.type)}Input`;

function inputSchema(table: AppTable, endpoint: AppEndpoint, plan: AppPlan, isOrder: boolean): string {
  const fields = (isOrder ? inputOf(table, plan) : inputColumns(table, endpoint)).map((column) => `  ${property(column.name)}: ${rule(column, `${table.type}Input`, isOptional(column))},`);
  if (isOrder) fields.push('  items: z.array(z.object({ id: z.string().min(1), quantity: z.number().int().min(1).max(999) })).min(1).max(200),');
  return `const ${inputName(table)} = z.object({${fields.length ? `\n${fields.join('\n')}\n` : ''}});`;
}

// ─── Functions ─────────────────────────────────────────────

/** The functions of one resource. The ones that are left to the AI say that they are not ready. */
export function serviceFile(resource: string, plan: AppPlan, contract: Contract): string {
  const { tables } = plan;
  const people = peopleTable(tables);
  const shop = shopOf(plan);
  /** The AI can have given an order another shape. */
  const takesItems = Boolean(shop && contract.known.has(`${shop.order.type}Input.items`));
  const schemas = new Map<string, string>();
  const helpers = new Map<string, string>();
  const types = new Set<string>();
  const uses = { filter: false, person: false };

  const helper = (name: string, code: string) => {
    helpers.set(name, code);
    return name;
  };
  const gone = (table: AppTable) => `throw new ApiError(404, 'This ${label(table.type)} does not exist any more.');`;

  /** Finds a row that this person owns. */
  function own(table: AppTable, id: string): string {
    const name = `own${table.type}`;
    const { column, through } = ownership(table, tables)!;
    types.add(table.type);
    if (!helpers.has(name)) {
      const about = `/** The ${label(table.type)} with this id, if it belongs to this person. */\nasync function ${name}(id: string, user: ApiRequest['user']): Promise<${table.type}> {\n  const row = await tables${member(table.name)}.get(id);\n`;
      const nullable = table.columns.find((item) => item.name === column)?.nullable;
      helper(name, through
        ? `${about}  if (!row) ${gone(table)}\n  await ${own(through, `row${member(column)}${nullable ? " ?? ''" : ''}`)};\n  return row;\n}`
        : `${about}  if (!row || row${member(column)} !== user.id) ${gone(table)}\n  return row;\n}`);
    }
    return `${name}(${id}, user)`;
  }

  /** Lists the rows that this person owns. */
  function allOwn(table: AppTable): string {
    const { column, through } = ownership(table, tables)!;
    if (!through) return `tables${member(table.name)}.list({ ${property(column)}: user.id })`;
    const name = `own${plural(table.type)}`;
    types.add(table.type);
    if (!helpers.has(name)) {
      helper(name, `/** Every ${label(table.type)} that belongs to this person. */
async function ${name}(user: ApiRequest['user']): Promise<${table.type}[]> {
  const parents = await ${allOwn(through)};
  return (await Promise.all(parents.map((parent) => tables${member(table.name)}.list({ ${property(column)}: parent.id })))).flat();
}`);
    }
    return `${name}(user)`;
  }

  /** Finds a row that this person may see, though it is not theirs. */
  function visible(table: AppTable, id: string): string {
    const open = publicCondition(table);
    const name = `${open ? 'public' : 'find'}${table.type}`;
    const byUser = open && table.owner && table.owner !== 'id' ? table.owner : undefined;
    const hidden = open ? `row${member(open.column)} !== ${open.value}` : '';
    types.add(table.type);
    helper(name, `/** The ${label(table.type)} with this id${open ? `, if everyone may see it${byUser ? ' or it belongs to this person' : ''}` : ''}. */
async function ${name}(id: string${byUser ? ', user: { id: string } | null' : ''}): Promise<${table.type}> {
  const row = await tables${member(table.name)}.get(id);
  if (!row${byUser ? ` || (${hidden} && row${member(byUser)} !== user?.id)` : open ? ` || ${hidden}` : ''}) ${gone(table)}
  return row;
}`);
    return `${name}(${id}${byUser ? ', user' : ''})`;
  }

  /** Finds a row inside another one, such as a photo of this hike. */
  function inside(table: AppTable, parent: AppTable, column: string, parentId: string, id: string): string {
    const name = `${variable(table.type)}Of${parent.type}`;
    types.add(table.type);
    helper(name, `/** The ${label(table.type)} with this id, if it is part of this ${label(parent.type)}. */
async function ${name}(parentId: string, id: string): Promise<${table.type}> {
  const row = await tables${member(table.name)}.get(id);
  if (!row || row${member(column)} !== parentId) ${gone(table)}
  return row;
}`);
    return `${name}(${parentId}, ${id})`;
  }

  /** The code for rows that others see, too: they come with the name of the person they are from. */
  function named(table: AppTable, load: AppEndpoint, rows: string): string {
    const author = authorIn(table, load, plan);
    if (!author || !people) return rows;
    const column = callName(people)!;
    const last = /^first_?name$/i.test(column.name) && people.columns.find((item) => /^last_?name$/i.test(item.name));
    types.add(table.type);
    const [first, second] = [column, last].map((item) => item && `people[index]?${member(item.name).replace(/^(?=\[)/, '.')}`);
    const name = second ? `[${first}, ${second}].filter(Boolean).join(' ') || undefined` : `${first}${column.nullable ? ' ?? undefined' : ''}`;
    return `${helper(`named${plural(table.type)}`, `/** The same ${label(plural(table.type))} with the names of the people they are from. */
async function named${plural(table.type)}(rows: ${table.type}[]): Promise<${table.type}[]> {
  const ids = [...new Set(rows.map((row) => row${member(author.id.name)}))];
  const people = await Promise.all(ids.map((id) => tables${member(people.name)}.get(id${author.id.nullable ? " ?? ''" : ''})));
  const names = new Map(ids.map((id, index) => [id, ${name}]));
  return rows.map((row) => ({ ...row, ${property(author.name.name)}: names.get(row${member(author.id.name)}) }));
}`)}(${rows})`;
  }

  /** One function, with only the parts of the request that it needs. */
  function write(endpoint: AppEndpoint, lines: string[]): string {
    const body = lines.join('\n');
    const parts = ['user', 'params', 'query', 'body'].filter((name) => new RegExp(`\\b${name}\\b(?!:)`).test(body.replace(/'(?:[^'\\]|\\.)*'/g, '')));
    if (endpoint.output !== 'void') types.add(endpoint.output.replace('[]', ''));
    return `${purpose(endpoint)}
export async function ${endpoint.fn}(${parts.length ? `{ ${parts.join(', ')} }` : '_request'}: ${endpoint.auth ? 'ApiRequest' : 'PublicRequest'}): Promise<${endpoint.output}> {
${lines.map((line) => `  ${line}`).join('\n')}
}`;
  }

  function serviceFunction(endpoint: AppEndpoint): string {
    const { table, parent, kind, auth, params } = endpoint;
    if (kind === 'other' || !table) return write(endpoint, [`throw new ApiError(501, '${NOT_READY}');`]);
    const rows = `tables${member(table.name)}`;
    const id = `params.${params[params.length - 1]}`;
    const schema = () => {
      schemas.set(inputName(table), inputSchema(table, endpoint, plan, table === shop?.order && takesItems));
      return inputName(table);
    };
    if (endpoint.self) {
      uses.person = true;
      if (kind === 'item') return write(endpoint, ['return personOf(user.id);']);
      return write(endpoint, ['await personOf(user.id);', `return ${rows}.update(user.id, ${schema()}.partial().parse(body));`]);
    }

    const isPeople = table === people;
    const direct = table.owner && table.owner !== 'id' ? table.owner : undefined;
    const isOwned = Boolean(ownership(table, tables));
    const parentKey = parent && parentColumn(table, parent);
    const parentId = `params.${params[0]}`;
    const parentLine = parent && `await ${auth && !direct && ownership(parent, tables) ? own(parent, parentId) : visible(parent, parentId)};`;
    const before = parentLine ? [parentLine] : [];
    /** Whatever new values point to has to belong to this person, too. Their own favorites and reviews may also be about what everyone sees, and their replies about what others say. */
    const linked = (values: string, required: boolean) => (auth ? inputColumns(table, endpoint) : []).flatMap((column) => {
      const target = targetOf(column, tables);
      if (!target || !ownership(target, tables)) return [];
      const value = `${values}${member(column.name)}`;
      const isOpen = isSeenByAll(target, plan) || (target === table && plan.endpoints.some((other) => other.table === table && other.kind === 'list' && other.parent));
      const check = `await ${direct && isOpen ? visible(target, value) : own(target, value)};`;
      return [required && !isOptional(column) ? check : `if (${value}) ${check}`];
    });
    const create = (more: (string | false | undefined)[]) => {
      const extra = more.filter(Boolean);
      const parsed = `${schema()}.parse(body)`;
      const checks = linked('input', true);
      const values = checks.length ? 'input' : parsed;
      return [
        ...(checks.length ? [`const input = ${parsed};`, ...checks] : []),
        `return ${rows}.create(${extra.length ? `{ ...${values}, ${extra.join(', ')} }` : values});`,
      ];
    };
    /** An order with what is in it. */
    const order = ({ product, price, lines }: Shop) => {
      const costs = inputColumns(table, endpoint).filter(isCost);
      const total = costs.find(({ name }) => /total/i.test(name)) ?? costs[0];
      const states = inputColumns(table, endpoint).filter(isState);
      // Whoever orders does not say how far the order is.
      const given = inputOf(table, plan).filter(isState);
      const first = [
        ...(total ? [total.name === 'total' ? 'total' : `${property(total.name)}: total`] : []),
        ...costs.filter((column) => column !== total && !isOptional(column)).map((column) => `${property(column.name)}: ${/tax|fee|discount|shipping|delivery|tip/i.test(column.name) ? 0 : 'total'}`),
        ...states.filter((column) => !isOptional(column)).map((column) => `${property(column.name)}: ${quote(allowedValues(column)[0] ?? 'pending')}`),
      ];
      const parsed = `${schema()}${given.length ? `.omit({ ${given.map((column) => `${property(column.name)}: true`).join(', ')} })` : ''}.parse(body)`;
      const [found, sold] = [plural(variable(product.type)), `tables${member(lines.table.name)}`];
      const line = [`${property(lines.order)}: row.id`, `${property(lines.product)}: id`, lines.quantity === 'quantity' ? 'quantity' : `${property(lines.quantity)}: quantity`,
        ...(lines.price ? [`${property(lines.price)}: ${found}[index]${member(price.name)}`] : [])];
      return [
        `const { items, ...input } = ${parsed};`,
        ...linked('input', true),
        `const ${found} = await Promise.all(items.map(({ id }) => ${visible(product, 'id')}));`,
        ...(total ? [
          '// The prices of the server count, not what the browser says.',
          `const total = Math.round(100 * items.reduce((sum, { quantity }, index) => sum + ${found}[index]${member(price.name)} * quantity, 0)) / 100;`,
        ] : []),
        `const row = await ${rows}.create({ ${['...input', ...first, mine].filter(Boolean).join(', ')} });`,
        `for (const ${lines.price ? '[index, { id, quantity }] of items.entries()' : '{ id, quantity } of items'}) await ${sold}.create({ ${line.join(', ')} });`,
        'return row;',
      ];
    };
    const update = () => {
      const parsed = `${schema()}.partial().parse(body)`;
      const checks = linked('changes', false);
      return [...(checks.length ? [`const changes = ${parsed};`, ...checks] : []), `return ${rows}.update(${id}, ${checks.length ? 'changes' : parsed});`];
    };
    const place = parentKey && `${property(parentKey)}: ${parentId}`;
    const mine = direct && `${property(direct)}: ${auth ? 'user.id' : "user?.id ?? ''"}`;

    if (kind === 'list') {
      uses.filter = true;
      const open = auth ? undefined : publicCondition(table);
      const conditions = [place, open && `${property(open.column)}: ${open.value}`].filter(Boolean).join(', ');
      if (isPeople) return write(endpoint, [`return filterRows((await ${rows}.list()).map(${asOthersSee(table)}), query);`]);
      if (auth && !parent && isOwned) return write(endpoint, [`return filterRows(await ${allOwn(table)}, query);`]);
      // Without a list of their own, people would not find again what only they can see.
      if (open && direct && !plan.endpoints.some((other) => other.kind === 'list' && other.table === table && other.auth && !other.parent)) {
        return write(endpoint, [
          ...before,
          `const rows = await ${rows}.list(${place ? `{ ${place} }` : ''});`,
          `return ${named(table, endpoint, `filterRows(rows.filter((row) => row${member(open.column)} === ${open.value} || row${member(direct)} === user?.id), query)`)};`,
        ]);
      }
      return write(endpoint, [...before, `return ${named(table, endpoint, `filterRows(await ${rows}.list(${conditions ? `{ ${conditions} }` : ''}), query)`)};`]);
    }
    if (shop?.create === endpoint && takesItems) return write(endpoint, order(shop));
    if (kind === 'create') return write(endpoint, [...before, ...create([place, mine])]);

    // One row. People see what is public, and see and change what is theirs.
    const found = auth && isOwned && !(parent && !direct) && !(parent && kind === 'item') ? own(table, id)
      : parent && parentKey ? inside(table, parent, parentKey, parentId, id)
        : kind === 'item' ? visible(table, id) : visible({ ...table, columns: table.columns.filter((column) => column.name !== publicCondition(table)?.column) }, id);
    if (kind === 'item') {
      const lists = childLists(table, plan, contract).flatMap(({ extra, known }) => (known ? [{ extra, ...known }] : []));
      const row = isPeople ? `${asOthersSee(table)}(await ${found})` : found;
      const more = named(table, endpoint, `[await ${found}]`);
      const signed = more.startsWith('named');
      if (!lists.length) return write(endpoint, [...before, ...(signed ? [`const [row] = await ${more};`, 'return row;'] : [`return ${row};`])]);
      return write(endpoint, [
        ...before,
        signed ? `const [row] = await ${more};` : `const row = ${isPeople ? row : `await ${row}`};`,
        'return {',
        '  ...row,',
        ...lists.map(({ extra, table: child, column, through }) => {
          const list = `await tables${member((through?.table ?? child).name)}.list({ ${property(column)}: row.id })`;
          const all = through ? `(await Promise.all((${list}).map((link) => tables${member(child.name)}.get(link${member(through.column)})))).flatMap((found) => found ?? [])` : list;
          const signedList = named(child, endpoint, all);
          return `  ${property(extra.name)}: ${signedList === all ? all : `await ${signedList}`},`;
        }),
        '};',
      ]);
    }
    const check = isPeople
      ? [`await ${helper('ownAccount', `/** People can only change their own account. */
async function ownAccount(id: string, user: { id: string } | null): Promise<void> {
  if (id !== user?.id) throw new ApiError(403, 'You can only change your own account.');
}`)}(${id}, user);`]
      : [...(parent && !direct ? before : []), `await ${found};`];
    if (kind === 'remove') {
      const parts = tables.flatMap((child) => child.columns.filter((column) => child !== table && /cascade/i.test(column.note ?? '') && targetOf(column, tables) === table).map((column) =>
        `for (const part of await tables${member(child.name)}.list({ ${property(column.name)}: ${id} })) await tables${member(child.name)}.remove(part.id);`));
      return write(endpoint, [...check, ...parts, `await ${rows}.remove(${id});`]);
    }
    if (endpoint.creates && !isPeople) {
      const [start, ...rest] = create([`id: ${id}`, place, mine]);
      const missing = `if (!(await ${rows}.get(${id})))`;
      return write(endpoint, [
        ...before,
        ...(rest.length ? [`${missing} {`, `  ${start}`, ...rest.map((line) => `  ${line}`), '}'] : [`${missing} ${start}`]),
        `await ${found};`,
        ...update(),
      ]);
    }
    return write(endpoint, [...check, ...update()]);
  }

  /** People see each other's names, not how to reach each other. */
  function asOthersSee(table: AppTable): string {
    const contact = contactColumns(table).filter((column) => ['string', 'number'].includes(column.type));
    types.add(table.type);
    return helper('asOthersSee', `/** A person without their contact details. */
const asOthersSee = (row: ${table.type}): ${table.type} => ({ ${['...row', ...contact.map((column) => `${property(column.name)}: ${column.nullable ? 'null' : column.type === 'number' ? '0' : "''"}`)].join(', ')} });`);
  }

  const functions = plan.endpoints.filter((endpoint) => endpoint.resource === resource && !endpoint.repeats).map(serviceFunction);
  const body = [...schemas.values(), ...helpers.values(), ...functions].join('\n\n');
  const checks = [...schemas.values()].join('\n');
  for (const type of contract.types.keys()) if (new RegExp(`\\b${type}\\b`).test(checks)) types.add(type);
  const requests = ['ApiRequest', 'PublicRequest'].filter((name) => new RegExp(`\\b${name}\\b`).test(body)).map((name) => `type ${name}`);
  const fields = ['day', 'moment', 'time'].filter((name) => new RegExp(`: ${name}\\b`).test(checks));
  const storage = [...(uses.filter ? ['filterRows'] : []), ...(/\btables[.[]/.test(body) ? ['tables'] : [])];
  return [
    ...(schemas.size ? ["import { z } from 'zod';"] : []),
    ...(types.size ? [`import type { ${[...types].sort().join(', ')} } from '../contract';`] : []),
    ...(fields.length ? [`import { ${fields.join(', ')} } from '../runtime/fields';`] : []),
    /new ApiError\(/.test(body)
      ? `import { ApiError, ${requests.join(', ')} } from '../runtime/handler';`
      : `import type { ${requests.join(', ').replace(/type /g, '')} } from '../runtime/handler';`,
    ...(uses.person ? ["import { personOf } from '../runtime/people';"] : []),
    ...(storage.length ? [`import { ${storage.join(', ')} } from '../runtime/tables';`] : []),
    '',
    `${body}\n`,
  ].join('\n');
}
