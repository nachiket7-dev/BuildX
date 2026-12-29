import ts from 'typescript';
import { comment, property } from './codeStrings';
import { allowedValues, inputColumns, inputOf, isOptional, isState, peopleTable, shopOf, TAKEN_TYPES, type AppColumn, type AppEndpoint, type AppPlan } from './appPlan';
import { authorsOf } from './authors';
import { belongingsOf } from './belongings';

/**
 * The data that the two halves of an app exchange. The tables decide most of it. What they do not
 * say, such as totals or the photos that come with a hike, can be added by the AI.
 */
export interface Contract {
  /** The declarations, by name. */
  types: Map<string, string>;
  /** Fields that rows, details and inputs have although no table does, by type. The server has to work them out. */
  extras: Map<string, { name: string; type: string }[]>;
  /** The ones among them that the simple server works out, such as "RestaurantDetails.menus". */
  known: Set<string>;
}

const PROFILE = /name|bio|about|region|city|country|phone|avatar|photo|language|time_?zone|company/i;
/** Types that BuildX writes itself, whatever the AI says about them. */
const OWN_TYPES = ['AppSession', 'SharedState', 'SignInInput', 'SignUpInput'];

/** What the notes of a column say about its values, for the people and the AI that use it. */
function hint(column: AppColumn): string {
  const allowed = allowedValues(column);
  if (allowed.length > 1) return ` // ${allowed.slice(0, -1).join(', ')} or ${allowed[allowed.length - 1]}`;
  if (column.fallback?.startsWith('"')) return ` // ${JSON.parse(column.fallback)} unless something else is given`;
  return column.date ? ` // ${{ day: 'a day, such as 2026-05-03', moment: 'ISO date and time', time: 'a time, such as 14:30' }[column.date]}` : '';
}

const field = (column: AppColumn, optional = false) =>
  `  ${property(column.name)}${optional ? '?' : ''}: ${column.type}${column.nullable ? ' | null' : ''};${hint(column)}`;

export const profileColumns = (plan: AppPlan): AppColumn[] => {
  const people = peopleTable(plan.tables);
  return people ? inputColumns(people).filter((column) => PROFILE.test(column.name) && column.type === 'string') : [];
};

const usedTypes = (plan: AppPlan) => new Set(plan.endpoints.flatMap(({ input, output }) => [output.replace('[]', ''), ...(input ? [input] : [])]));

/** Types that only the AI can fill in: what the tables do not say. */
export function openTypes(plan: AppPlan): AppEndpoint[] {
  return plan.endpoints.filter((endpoint) => endpoint.kind === 'other' && !(endpoint.output === 'void' && !endpoint.input));
}

/** Someone's cart in the browser holds entries of this type. */
export const cartType = (plan: AppPlan) => (plan.tables.some(({ type }) => type === 'CartEntry') ? 'ChosenItem' : 'CartEntry');

/** What follows from the tables without being a column: what belongs to a row, who it is from, and the cart of a shop. */
function ownDeclarations(plan: AppPlan): string {
  const wanted = usedTypes(plan);
  const details = plan.tables.filter(({ type }) => wanted.has(`${type}Details`)).flatMap((table) => {
    const lists = belongingsOf(table, plan.tables).map(({ field, table: child }) => `  ${property(field)}: ${child.type}[];`);
    return lists.length ? [`interface ${table.type}Details {\n${lists.join('\n')}\n}`] : [];
  });
  const authors = [...authorsOf(plan)].map(([{ type }, { id, name }]) => `interface ${type} {\n  ${property(name.name)}: string; // who "${id.name}" is\n}`);
  const shop = shopOf(plan);
  if (!shop) return [...details, ...authors].join('\n');
  const entry = cartType(plan);
  return [
    ...details,
    ...authors,
    `interface ${shop.order.type}Input {\n  items: ${entry}[]; // what is ordered; the server works out its price\n}`,
    `interface SharedState {\n  cart: ${entry}[];\n}`,
    `interface ${entry} {\n  id: string; // of a row in "${shop.product.name}"\n  quantity: number;\n}`,
  ].join('\n');
}

interface Declared {
  /** Its fields, as code. */
  members: { name: string; type: string; text: string; optionalText: string }[];
  /** The types whose fields it has as well. */
  parents: string[];
}

const WORDS = /\|?\s*(?:'[^'\n]*'|"[^"\n]*")(?:\s*\|\s*(?:'[^'\n]*'|"[^"\n]*"))*/g;

/** The same type for data as it is stored and sent: dates are text, and so is a choice of words. */
const asData = (type: string) => type.replace(WORDS, 'string').replace(/\bDate\b/g, 'string');

/** Gives types another name that would be mixed up with something else in the app, such as "Card". */
function withFreeNames(code: string): string {
  const taken = [...code.matchAll(/\b(?:interface|type)\s+(\w+)/g)].map((match) => match[1]).filter((name) => TAKEN_TYPES.has(name) && !OWN_TYPES.includes(name));
  return taken.reduce((text, name) => text.replace(new RegExp(`\\b${name}\\b`, 'g'), `${name}Entry`), code);
}

/** Both sets of interfaces as one. Where both have a field, the first one counts. */
function together(first: Map<string, Declared>, second: Map<string, Declared>): Map<string, Declared> {
  const all = new Map(second);
  for (const [name, { members, parents }] of first) {
    const other = second.get(name);
    all.set(name, {
      members: [...members, ...(other?.members ?? []).filter((member) => !members.some((own) => own.name === member.name))],
      parents: [...new Set([...parents, ...(other?.parents ?? [])])],
    });
  }
  return all;
}

/** The interfaces in a piece of code, and its other type names with what they stand for. */
function readDeclarations(code: string): { interfaces: Map<string, Declared>; aliases: Map<string, string> } {
  const source = ts.createSourceFile('contract.ts', withFreeNames(code), ts.ScriptTarget.Latest, true);
  const interfaces = new Map<string, Declared>();
  const aliases = new Map<string, string>();
  const declared = (nodes: ts.NodeArray<ts.TypeElement>, parents: string[] = []): Declared => ({
    parents,
    members: nodes.filter((node): node is ts.PropertySignature => ts.isPropertySignature(node) && node.type !== undefined && !ts.isFunctionTypeNode(node.type)).map((node) => {
      const name = ts.isStringLiteral(node.name) || ts.isIdentifier(node.name) ? node.name.text : node.name.getText(source);
      const written = node.type!.getText(source);
      const type = asData(written);
      const [allowed] = written.match(WORDS) ?? [];
      const remark = /\/\/.*$/.exec(source.text.slice(node.end).split('\n')[0])?.[0] ?? (allowed && !allowed.includes('\n') ? `// ${allowed.replace(/^\|\s*/, '')}` : '');
      const line = (mark: string) => `  ${property(name)}${mark}: ${type};${remark ? ` ${remark}` : ''}`;
      return { name, type, text: line(node.questionToken ? '?' : ''), optionalText: line('?') };
    }),
  });
  for (const statement of source.statements) {
    if (ts.isInterfaceDeclaration(statement)) {
      const parents = (statement.heritageClauses ?? []).flatMap((clause) => clause.types.map((type) => type.getText(source))).filter((name) => /^\w+$/.test(name));
      interfaces.set(statement.name.text, declared(statement.members, parents));
    }
    else if (ts.isTypeAliasDeclaration(statement)) {
      if (ts.isTypeLiteralNode(statement.type)) interfaces.set(statement.name.text, declared(statement.type.members));
      else aliases.set(statement.name.text, `export type ${statement.name.text} = ${asData(statement.type.getText(source)).trim()};`);
    }
  }
  return { interfaces, aliases };
}

const block = (purpose: string, name: string, fields: string[], extending = '') =>
  `${comment(purpose)}\nexport interface ${name}${extending} {${fields.length ? `\n${fields.join('\n')}\n` : ''}}`;

/**
 * The contract of an app. `proposal` is the AI's version of it: what it adds to the tables counts,
 * always as optional, because not every answer has it. What it leaves out or renames does not.
 */
export function buildContract(plan: AppPlan, proposal = ''): Contract {
  const used = usedTypes(plan);
  const own = readDeclarations(ownDeclarations(plan)).interfaces;
  const { interfaces: proposed, aliases } = readDeclarations(proposal);
  const interfaces = together(own, proposed);
  const types = new Map<string, string>();
  const extras: Contract['extras'] = new Map();
  /** The types that one of the AI builds on, if they exist. */
  const extending = (name: string) => {
    const parents = (interfaces.get(name)?.parents ?? []).filter((parent) => parent !== name && (interfaces.has(parent) || plan.tables.some((table) => table.type === parent)));
    return parents.length ? ` extends ${parents.join(', ')}` : '';
  };
  const added = (name: string, present: string[]) => {
    const more = (interfaces.get(name)?.members ?? []).filter((member) => !present.includes(member.name));
    if (more.length) extras.set(name, more.map((member) => ({ name: member.name, type: member.type })));
    // Nothing can be ordered without saying what.
    return more.map((member) => (/Input$/.test(name) && own.get(name)?.members.some((item) => item.name === member.name) ? member.text : member.optionalText));
  };

  for (const table of plan.tables) {
    const names = table.columns.map((column) => column.name);
    const proposed = new Map(interfaces.get(table.type)?.members.map((member) => [member.name, member.text]));
    types.set(table.type, block(`A row of "${table.name}".`, table.type, [
      ...table.columns.map((column) => (column.json && proposed.get(column.name)) || field(column)),
      ...added(table.type, names),
    ]));
    if (used.has(`${table.type}Details`)) {
      const extra = added(`${table.type}Details`, names);
      types.set(`${table.type}Details`, block(`One of "${table.name}" with everything that belongs to it.`, `${table.type}Details`, extra, ` extends ${table.type}`));
    }
    if (used.has(`${table.type}Input`)) {
      const isOrder = shopOf(plan)?.order === table;
      const own = inputOf(table, plan).map((column) => (column.json && proposed.get(column.name)?.replace(/^(\s*[\w$"]+)\??:/, '$1?:')) || field(column, isOptional(column) || (isOrder && isState(column))));
      types.set(`${table.type}Input`, block(`What people fill in for "${table.name}".`, `${table.type}Input`, [...own, ...added(`${table.type}Input`, names)]));
    }
  }
  for (const endpoint of openTypes(plan)) {
    const purpose = `${endpoint.method} ${endpoint.path}: ${endpoint.description}`;
    // Without fields there is nothing to send, so its function takes nothing.
    const inputs = endpoint.input ? interfaces.get(endpoint.input)?.members.map((member) => member.text) ?? [] : [];
    if (inputs.length) types.set(endpoint.input!, block(purpose, endpoint.input!, inputs, extending(endpoint.input!)));
    if (endpoint.output === 'void' || types.has(endpoint.output)) continue;
    types.set(endpoint.output, block(purpose, endpoint.output, added(endpoint.output, []), extending(endpoint.output)));
  }
  if (plan.signIn) {
    types.set('SignInInput', block('What people sign in with.', 'SignInInput', ['  email: string;', '  password: string;']));
    types.set('SignUpInput', block('What a new account needs.', 'SignUpInput', [
      '  email: string;', '  password: string; // 12 characters or more', ...profileColumns(plan).map((column) => `  ${property(column.name)}?: string;`),
    ]));
    types.set('AppSession', block('Someone who is signed in.', 'AppSession', [...(plan.accounts === 'app' ? ['  token: string;'] : []), '  user: { id: string; email: string };']));
  }
  const shared = interfaces.get('SharedState')?.members.map((member) => member.text) ?? [];
  if (shared.length) types.set('SharedState', block('What pages share in the browser and the server does not store, such as a cart.', 'SharedState', shared));

  // Keep the types that the ones above are made of.
  for (let missing = true; missing;) {
    missing = false;
    const text = [...types.values()].join('\n');
    for (const [name, { members }] of interfaces) {
      if (types.has(name) || !new RegExp(`\\b${name}\\b`).test(text)) continue;
      types.set(name, `export interface ${name}${extending(name)} {\n${members.map((member) => member.text).join('\n')}\n}`);
      missing = true;
    }
    for (const [name, alias] of aliases) {
      if (types.has(name) || !new RegExp(`\\b${name}\\b`).test(text)) continue;
      types.set(name, alias);
      missing = true;
    }
  }
  const known = new Set([...own].flatMap(([type, { members }]) => members.map((member) => `${type}.${member.name}`)));
  return { types, extras, known };
}

export function contractFile(contract: Contract, other: string): string {
  return `/**
 * The data that the app and its server exchange. ${other} has to be the same as this file.
 */

${[...contract.types.values()].join('\n\n') || 'export {};'}
`;
}

/** The declarations that a piece of the app has to know, with everything they are made of. */
export function typesFor(contract: Contract, names: Iterable<string>): string {
  const wanted = new Set(names);
  for (let size = -1; size !== wanted.size;) {
    size = wanted.size;
    for (const name of [...wanted]) {
      for (const other of contract.types.keys()) {
        if (new RegExp(`\\b${other}\\b`).test((contract.types.get(name) ?? '').replace(/\/\*\*.*?\*\//g, ''))) wanted.add(other);
      }
    }
  }
  return [...contract.types].filter(([name]) => wanted.has(name)).map(([, text]) => text).join('\n\n');
}
