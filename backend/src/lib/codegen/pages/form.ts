import { allowedValues, choicesFor, inputOf, isOptional, words, type AppColumn, type AppEndpoint, type AppTable } from '../appPlan';
import { attribute, jsxText, property, quote } from '../codeStrings';
import { choiceLabel, fieldLabel, indent, isIcon, isLong, isPicture, isShare, isSlug, isStars, isWebAddress, namingColumns, nounsOf, sentence, valueOf, variablesOf, withArticle, type PageCode } from './parts';

/** Forms that work without AI, with a field for each column that people can fill in. */

export interface FormOptions {
  create?: AppEndpoint;
  update?: AppEndpoint;
  /** Columns whose values the page knows already, such as the product of a new review. */
  given?: AppColumn[];
  /** Every save adds a row, but the form begins with the values of the last one. */
  prefill?: boolean;
}

/** The name under which a form gets a value that the page knows: "productId" for "product_id". */
export const givenName = (column: AppColumn) => words(column.name).map((word, index) => (index ? sentence(word) : word)).join('');

const numberRange = (column: AppColumn) => (isShare(column) ? ' min={0} max={100}' : /quantity|count|price|amount|duration|minutes|hours|age$/i.test(column.name) ? ' min={0}' : '');

interface FieldOptions {
  /** The row whose values the field starts with, as code: "row", or "row?" if there may be none. */
  row?: 'row' | 'row?';
  /** Whether people are signed in here, so that they can choose from what is theirs. */
  auth: boolean;
}

/** One field of a form, with the hook that loads what it offers. */
export function fieldFor(page: PageCode, table: AppTable, column: AppColumn, { row, auth }: FieldOptions): { code: string; load?: string } {
  const always = row === 'row';
  const names = `label=${attribute(fieldLabel(column))} name=${attribute(column.name)}`;
  const required = isOptional(column) ? '' : ' required';
  const fallback = column.fallback && column.fallback !== 'now' ? column.fallback : undefined;
  const stored = row && valueOf(row, column.name);
  const initial = (convert = (value: string) => value) => {
    if (stored) return ` defaultValue={${convert(stored)}${always && !column.nullable ? '' : ` ?? ${fallback ?? "''"}`}}`;
    if (!fallback) return '';
    return ` defaultValue=${fallback.startsWith('"') ? attribute(JSON.parse(fallback)) : `{${fallback}}`}`;
  };
  if (column.type === 'boolean') {
    page.ui('Checkbox');
    const checked = stored ? ` defaultChecked={${stored}${fallback === 'true' && !always ? ' ?? true' : ''}}` : fallback === 'true' ? ' defaultChecked' : '';
    return { code: `<Checkbox ${names}${checked} />` };
  }
  const allowed = allowedValues(column);
  const choices = choicesFor(column, table, page.plan, auth);
  const none = `\n  <option value="">${isOptional(column) && !fallback ? 'None' : 'Please choose'}</option>`;
  if (choices?.list) {
    const { row: item, rows } = variablesOf(choices.target);
    // Nothing goes under itself.
    const offered = `${rows}.data?${row && choices.target === table ? `.filter(({ id }) => id !== ${valueOf(row, 'id')})` : ''}`;
    page.ui('Select').lib('api', choices.list.fn).lib('hooks', 'useLoad');
    // The stored choice can only be selected once it is there. No two fields may have the same key.
    const key = stored ? ` key={\`${column.name} \${${rows}.loading}\`}` : '';
    return {
      load: `const ${rows} = useLoad(() => ${choices.list.fn}());`,
      code: `<Select ${names}${initial()}${required}${key}>${none}
  {${offered}.map((${item}) => <option key={${item}.id} value={${item}.id}>{${page.titleOf(choices.target).code(item)}}</option>)}
</Select>`,
    };
  }
  if (allowed.length > 1) {
    page.ui('Select');
    const options = allowed.map((value) => `\n  <option value=${attribute(value)}>${jsxText(choiceLabel(value))}</option>`).join('');
    return { code: `<Select ${names}${initial()}${required}>${fallback ? '' : none}${options}\n</Select>` };
  }
  if (isStars(table, column)) {
    page.ui('Select');
    return { code: `<Select ${names}${initial()}${required}>${none}
  {[5, 4, 3, 2, 1].map((stars) => <option key={stars} value={stars}>{stars === 1 ? '1 star' : \`\${stars} stars\`}</option>)}
</Select>` };
  }
  const isList = column.type.endsWith('[]');
  const joined = isList ? (value: string) => `${value}${row === 'row?' || column.nullable ? '?' : ''}.join(', ')` : undefined;
  if (isLong(column)) {
    page.ui('Textarea');
    return { code: `<Textarea ${names}${initial(joined)}${required} />` };
  }
  page.ui('Input');
  if (column.date === 'moment' && stored) {
    page.lib('format', 'toDateTimeInput');
    return { code: `<Input ${names} type="datetime-local" defaultValue={toDateTimeInput(${stored})}${required} />` };
  }
  const type = column.type === 'number' ? ` type="number"${column.whole ? '' : ' step="any"'}${numberRange(column)}`
    : column.date ? ` type="${{ day: 'date', moment: 'datetime-local', time: 'time' }[column.date]}"`
      : isList ? ' hint="Separate several with commas"'
        : /email/i.test(column.name) ? ' type="email"' : /phone|mobile/i.test(column.name) ? ' type="tel"'
          : isWebAddress(column) || isPicture(column) ? ' type="url" placeholder="https://"' : isIcon(column) ? ' hint="An emoji"' : '';
  return { code: `<Input ${names}${type}${initial(joined)}${required} />` };
}

/** What people filled in, in the form that the server wants it. The code needs `form` and `text(name)`. */
export function readField(column: AppColumn): string {
  const text = `text(${quote(column.name)})`;
  const none = column.nullable ? 'null' : 'undefined';
  const orNone = (code: string) => (isOptional(column) ? `${text} ? ${code} : ${none}` : code);
  if (column.type === 'boolean') return `form.get(${quote(column.name)}) !== null`;
  if (column.type === 'number') return orNone(`Number(${text})`);
  if (column.type === 'number[]') return `${text}.split(',').filter(Boolean).map(Number)`;
  if (column.type.endsWith('[]')) return `${text}.split(',').map((item) => item.trim()).filter(Boolean)${column.type === 'boolean[]' ? ".map((item) => item === 'true')" : ''}`;
  if (column.date === 'moment') return orNone(`new Date(${text}).toISOString()`);
  return `${text}${isOptional(column) ? ` || ${none}` : ''}`;
}

const wanted = new WeakMap<PageCode['forms'], Map<AppTable, FormOptions>>();

/**
 * Adds the component of a form to a page and returns its name, which is that of the table: "ReviewForm".
 * It takes `row` when something can be changed, the given values, and `onSaved`. One form is enough
 * for adding and changing, even if a page asks for them one after the other.
 */
export function formFor(page: PageCode, table: AppTable, options: FormOptions): string {
  const all = wanted.get(page.forms) ?? wanted.set(page.forms, new Map()).get(page.forms)!;
  const known = all.get(table) ?? {};
  all.set(table, { ...known, ...options, given: options.given?.length ? options.given : known.given });
  page.forms.set(table, () => writeForm(page, table, all.get(table)!));
  return `${table.type}Form`;
}

function writeForm(page: PageCode, table: AppTable, { create, update, given = [], prefill = false }: FormOptions): void {
  const main = (create ?? update)!;
  /** Without a way to add one, the row is always there. */
  const always = Boolean(update && !create && !update.creates);
  const parent = main.parent ? main.params[0] : undefined;
  const asked = inputOf(table, page.plan).filter((column) => !given.includes(column));
  // Free-form data has no field that people could fill in, and neither does the id of something they cannot choose.
  const [name] = namingColumns(table).columns;
  /** What stands for a row in its address comes from its name. */
  const slug = asked.find((column) => isSlug(column) && name !== column && name?.type === 'string' && asked.includes(name));
  const columns = asked.filter((column) => column !== slug && !column.json && !(/(_id|Id)$/.test(column.name) && !choicesFor(column, table, page.plan, main.auth)?.list));
  const empty = asked.filter((column) => column.json && !isOptional(column));
  const fields = columns.map((column) => fieldFor(page, table, column, { auth: main.auth, ...(update || prefill ? { row: always ? 'row' as const : 'row?' as const } : {}) }));
  const loads = [...new Set(fields.flatMap(({ load }) => load ?? []))];

  const input = `${table.type}Input`;
  page.imports.add('react', 'type FormEvent');
  page.lib('hooks', 'useAction').lib('types', `type ${input}`).ui('Button', 'ErrorNotice');
  if (slug) page.lib('format', 'toSlug');
  for (const endpoint of [create, update]) if (endpoint) page.lib('api', endpoint.fn);
  if (update || prefill) page.lib('types', `type ${table.type}`);
  const creates = create ? `${create.fn}(${parent ? `${parent}, ` : ''}input)` : `${update!.fn}(crypto.randomUUID(), input)`;
  const updates = update && `${update.fn}(${update.self ? '' : 'row.id, '}input)`;
  const save = !updates ? creates : always ? updates : `(row ? ${updates} : ${creates})`;
  const props: [name: string, type: string][] = [
    ...(update || prefill ? [[`row${always ? '' : '?'}`, table.type] as [string, string]] : []),
    ...(parent ? [[parent, 'string'] as [string, string]] : []),
    ...given.map((column): [string, string] => [givenName(column), `${input}[${quote(column.name)}]`]),
    ['onSaved', '() => void'],
  ];
  const values = [
    ...given.map((column) => `${property(column.name)}: ${givenName(column)},`),
    ...columns.map((column) => `${property(column.name)}: ${readField(column)},`),
    ...(slug ? [`${property(slug.name)}: ${update || prefill ? `${valueOf(always ? 'row' : 'row?', slug.name)} ${always && !slug.nullable ? '||' : '??'} ` : ''}toSlug(text(${quote(name.name)})),`] : []),
    ...empty.map((column) => `${property(column.name)}: {} as ${input}[${quote(column.name)}],`),
  ];
  const { one } = nounsOf(table);
  page.part(`/** The form for ${withArticle(one)}. */
function ${table.type}Form({ ${props.map(([name]) => name.replace('?', '')).join(', ')} }: { ${props.map(([name, type]) => `${name}: ${type}`).join('; ')} }) {
${loads.map((line) => `  ${line}\n`).join('')}  const save = useAction((input: ${input}) => ${save});
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    const saved = await save.run({
${values.map((line) => `      ${line}`).join('\n')}
    });
    if (saved) onSaved();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {save.error && <ErrorNotice message={save.error} />}
${fields.map(({ code }) => `${indent(code, 6)}\n`).join('')}      <Button type="submit" loading={save.pending}>Save</Button>
    </form>
  );
}
`);
}
