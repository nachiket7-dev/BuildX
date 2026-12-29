import { posix } from 'path';
import ts from 'typescript';
import type { CompileProblem, CompileReport } from './compileCheck';
import { signInRoute } from './accounts';
import { callName, contactColumns, words, type AppEndpoint, type AppPlan, type AppTable } from './appPlan';
import { member } from './codeStrings';
import { NOT_READY } from './services';

/** Reads what the AI answered, and finds what the compiler does not. */

export interface CodeBlock {
  language: string;
  code: string;
  /** What stands above it, and behind its language. */
  intro: string;
}

/** A line with nothing but the path of a file. */
const PATH_LINE = /^[\s*#`]*(?:file:\s*)?[\w./[\]()-]+\.(?:tsx?|jsx?|css)[\s*`:]*$/i;

/** The code blocks of an answer. One that never ends was cut off, and is not returned. */
export function codeBlocks(answer: string): CodeBlock[] {
  // Databases refuse text with zero bytes or halves of characters.
  const text = answer.replace(/[\0\p{Surrogate}]/gu, '').replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').replace(/\r\n/g, '\n').trim();
  const blocks: CodeBlock[] = [];
  let above: string[] = [];
  let open: { fence: string; language: string; intro: string; lines: string[] } | null = null;
  // Some models start a block behind a sentence, or end it behind the last line of its code.
  const lines = text.split('\n').flatMap((line) => {
    const [, before, fence] = /^(.*[^\s`~])\s*((?:`{3,}|~{3,})[a-z]+)\s*$/i.exec(line) ?? /^(.*[;})>])\s*(`{3,}|~{3,})\s*$/.exec(line) ?? [];
    return fence ? [before, fence] : [line];
  });
  for (const line of lines) {
    const fence = /^\s*(`{3,}|~{3,})\s*([\w.+-]*)(.*)/.exec(line);
    if (!open) {
      if (fence) open = { fence: fence[1], language: fence[2].toLowerCase(), intro: [...above, fence[3]].join('\n').trim(), lines: [] };
      else above.push(line);
    } else if (fence && !fence[2] && fence[1].startsWith(open.fence)) {
      // Some models put the path of the file into the block.
      const isNamed = PATH_LINE.test(open.lines[0] ?? '');
      blocks.push({ language: open.language, code: open.lines.slice(isNamed ? 1 : 0).join('\n').trim(), intro: isNamed ? open.lines[0].trim() : open.intro });
      open = null;
      above = [];
    } else if (fence?.[2] && open.lines.length === 1 && PATH_LINE.test(open.lines[0])) {
      // Or even open it a second time after that.
      open = { fence: fence[1], language: fence[2].toLowerCase(), intro: open.lines[0].trim(), lines: [] };
    } else {
      open.lines.push(line);
    }
  }
  // Some models leave the fences out when only code was asked for.
  if (!blocks.length && !open && /^(import|export|'use client'|"use client"|:root|\/\*\*?)/.test(text)) blocks.push({ language: '', code: text, intro: '' });
  return blocks;
}

/** The longest block in one of these languages, or without one. */
export function codeOf(answer: string, ...languages: string[]): string | null {
  const blocks = codeBlocks(answer).filter((block) => !block.language || languages.includes(block.language));
  return blocks.sort((a, b) => b.code.length - a.code.length)[0]?.code || null;
}

const FILE_PATH = /[\w./[\]()-]+\.(?:tsx?|jsx?|css)\b/g;

/** Which of these files a block is: null when it is another one, undefined when it does not say. */
function fileOf({ intro, code }: CodeBlock, paths: string[]): string | null | undefined {
  // The name of its component is surest. Otherwise it stands above the block, or in its first line.
  const component = /export\s+default\s+(?:async\s+)?(?:function\s+)?([A-Z]\w*)/.exec(code)?.[1];
  const firstLine = /^(?:\/\/|\/\*+)(.*)/.exec(code)?.[1] ?? '';
  const stated = [...intro.split('\n').reverse(), firstLine].flatMap((line) => (line.match(FILE_PATH) ?? []).reverse()).map((path) => path.replace(/^\.?\//, ''));
  for (const name of [...(component ? [`${component}.tsx`] : []), ...stated]) {
    const path = paths.find((wanted) => wanted === name || wanted.endsWith(`/${name}`) || name.endsWith(`/${wanted}`));
    if (path) return path;
  }
  return stated.length ? null : undefined;
}

/**
 * The finished files of an answer that should have those at `paths`, each as a code block. While
 * an answer is still coming in, only blocks that say which file they are count.
 */
export function filesIn(answer: string, paths: string[], isWhole: boolean): Map<string, string> {
  const files = new Map<string, string>();
  const unnamed: CodeBlock[] = [];
  for (const block of codeBlocks(answer)) {
    const path = fileOf(block, paths);
    if (path && !files.has(path)) files.set(path, asBlock(block.language, block.code));
    else if (path === undefined) unnamed.push(block);
  }
  const missing = paths.filter((path) => !files.has(path));
  if (isWhole && unnamed.length === missing.length) missing.forEach((path, index) => files.set(path, asBlock(unnamed[index].language, unnamed[index].code)));
  return files;
}

export const asBlock = (language: string, code: string) => `\`\`\`${language}\n${code}\n\`\`\``;

// ─── Problems that compile ─────────────────────────────────

/**
 * Comments in place of code. "Todo" alone is no sign of one: it is what many apps are about. And
 * "https://..." is an example of an address.
 */
const LEFT_OUT = [
  /(?:(?<!:)\/\/|\/\*)\s*(?:TODO|FIXME)\b/,
  /(?:(?<!:)\/\/|\/\*)\s*(?:\.\.\.|…|(?:the )?(?:rest of|existing|remaining|previous) (?:the |your )?(?:code|component|page|file|form|fields|functions?|implementation|content|logic|imports)\b|your (?:code|logic)\b|implement (?:this|me|here)\b|add your (?:code|logic)\b)/i,
];

const MISTAKES: [RegExp, string][] = [
  [/lorem ipsum/i, 'It contains filler text.'],
  [/\b(?:coming soon|not (?:yet )?implemented|under construction)\b/i, 'It announces things that do not work yet. Leave them out, or make them work.'],
  [/href=(?:"#"|\{['"]#['"]\})|(?:onClick|onSubmit|onChange)=\{\(\)\s*=>\s*(?:\{\s*\}|undefined|null)\}/, 'It has buttons or links that do nothing. Make them work, or leave them out.'],
  [/\b(?:window\.)?alert\(/, 'It uses alert(). Show messages on the page.'],
  [/\bfetch\(|XMLHttpRequest|\baxios\b/, 'It calls the server directly. Use the functions of lib/api.'],
  [/>[^<>{}=]*\{[\w.?!]+_id(?:\.\w+\([^()]*\))?\}/, 'It shows people the id of another row. Show a name that the data has for it, or leave it out.'],
];

/** Not wrong, but it does not go with the look of the app. Somebody who changes it later may want exactly that. */
const LOOKS: [RegExp, string][] = [
  [/\b(?:bg|text|border|ring|fill|stroke|divide|from|to|via|placeholder|outline)-(?:gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b|\b(?:bg|text|border)-(?:white|black)\b|-\[#[0-9a-f]{3,8}\]/i, 'It uses fixed colours. Use only the classes with a meaning, such as bg-surface, text-ink, text-muted, border-line, bg-accent with text-on-accent, text-good and text-bad.'],
  [/\bbg-gradient-to-|\bbackdrop-blur|\btransition-all\b/, 'It uses gradients, blurred backgrounds or transition-all. Leave them out.'],
];

/** The current day as the server or London has it, which for many people is another one at night. */
const FOREIGN_DAY = /new Date\((?:Date\.now\(\))?\)\s*\.toISOString\(\)\s*\.(?:slice\(0, ?10\)|substring\(0, ?10\)|split\(['"]T['"]\)\[0\])/;

/** A date and time cut to the length that a field takes. That is the time in London, and saving it moves the real one. */
const FOREIGN_TIME = /(?:toISOString\(\)|\w*(?:_at|At|[dD]ate|[tT]ime))\??\.(?:slice|substring)\(0, ?16\)/;

/** Code with one of these is not complete, so it cannot be used. */
export const unfinished = (code: string): string[] =>
  LEFT_OUT.some((pattern) => pattern.test(code)) ? ['It is not complete: a comment stands where code belongs.'] : [];

/** Addresses in links and in code that moves to another page, with "*" for what is filled in. */
export function linkedAddresses(code: string): string[] {
  const text = '("(?:[^"\\\\\\n]*)"|\'(?:[^\'\\\\\\n]*)\'|`(?:[^`\\\\]*)`)';
  const patterns = [new RegExp(`\\b(?:to|href)=\\{?\\s*${text}`, 'g'), new RegExp(`\\b(?:navigate|router\\.(?:push|replace)|redirect)\\(\\s*${text}`, 'g')];
  return [...new Set(patterns.flatMap((pattern) => [...code.matchAll(pattern)].map((match) => match[1].slice(1, -1)))
    .map((address) => address.replace(/\$\{[^}]*\}/g, '*').split(/[?#]/)[0])
    .filter((address) => address.startsWith('/') && !address.startsWith('//')))];
}

/** Links to pages that the app does not have. */
export function deadLinks(code: string, plan: AppPlan): string[] {
  const routes = ['/', ...plan.screens.map((screen) => screen.route), ...(plan.accounts ? [signInRoute(plan)] : [])].map((route) => route.split('/').filter(Boolean));
  return linkedAddresses(code).filter((address) => {
    const parts = address.split('/').filter(Boolean);
    return !routes.some((route) => route.length === parts.length && route.every((part, index) => part.startsWith(':') || part === parts[index] || parts[index].includes('*')));
  });
}

/** Fields for an id that people cannot know, such as "Trail ID". */
function idFields(code: string, plan: AppPlan): string[] {
  const things = plan.tables.map((table) => words(table.type)[0]);
  return [...code.matchAll(/<Input\s[^>]*?\blabel="([^"]+)"/g)].map(([, label]) => label).filter((label) => /\b(id|identifier)$/i.test(label) && things.includes(words(label)[0]));
}

const found = (rules: [RegExp, string][], code: string) => rules.filter(([pattern]) => pattern.test(code)).map(([, problem]) => problem);

/** Things that compile, but that people would run into, whatever the page is about. */
export const mistakesIn = (code: string): string[] => [
  ...found(MISTAKES, code),
  ...(FOREIGN_DAY.test(code) ? ['It takes the current day from toISOString(), which is another day for many people. Use today() of lib/format.'] : []),
  ...(FOREIGN_TIME.test(code) ? ['It cuts a date and time to fit into a field, which makes it the time in London. Use toDateTimeInput() of lib/format.'] : []),
];

/** All that the AI should correct in a new page. It gets one chance to do so. */
export function pageHabits(code: string, plan: AppPlan): string[] {
  const [dead, ids] = [deadLinks(code, plan), idFields(code, plan)];
  return [
    ...mistakesIn(code),
    ...found(LOOKS, code),
    ...(ids.length ? [`Nobody knows what to type into the field "${ids[0]}". Offer a Select with the names instead, loaded from the server.`] : []),
    ...(dead.length ? [`There is no page at ${dead.join(', ')}. The pages are: ${['/', ...plan.screens.filter((screen) => !screen.entrance).map((screen) => screen.route)].join(', ')}.`] : []),
  ];
}

/** What a file declares, by name, each with everything of the same file that it uses. */
function declarationsOf(code: string): Map<string, string> {
  const source = ts.createSourceFile('file.ts', code, ts.ScriptTarget.Latest, true);
  const texts = new Map<string, string>();
  for (const statement of source.statements) {
    const names = ts.isFunctionDeclaration(statement) ? [statement.name] : ts.isVariableStatement(statement) ? statement.declarationList.declarations.map(({ name }) => name) : [];
    for (const name of names) if (name) texts.set(name.getText(source), statement.getText(source).replace(/\s+/g, ' '));
  }
  const withUsed = (name: string, seen = new Set<string>()): string => {
    if (seen.has(name)) return '';
    seen.add(name);
    const text = texts.get(name)!;
    return [text, ...[...texts.keys()].filter((other) => new RegExp(`\\b${other}\\b`).test(text)).map((other) => withUsed(other, seen))].join('\n');
  };
  return new Map([...texts.keys()].map((name) => [name, withUsed(name)]));
}

/** The contact details that the code reads from rows of people. To find somebody by them is fine. */
function contactsIn(code: string, people?: AppTable): string[] {
  if (!people || !code.includes(`tables${member(people.name)}`)) return [];
  const read = code.replace(/[\w.?!]+(?:\(\))?\s*[!=]==\s*[\w.?!]+(?:\(\))?/g, '');
  return contactColumns(people).map(({ name }) => name).filter((name) => new RegExp(`\\.${name}\\b|\\(\\{[^{}]*\\b${name}\\b[^{}]*\\}\\) =>`).test(read));
}

/** `before` is the simple version of the file, and `incomplete` are its functions that have to do more. */
export function serviceHabits(code: string, before: string, incomplete: AppEndpoint[], people?: AppTable): string[] {
  const [now, then] = [declarationsOf(code), declarationsOf(before)];
  const contacts = contactsIn(code, people);
  return [
    ...(contacts.length ? [`It reads the ${contacts.join(' and ')} of people. Nobody gets that of others, also not in place of a name: ${callName(people!) ? `use their ${callName(people!)!.name}` : 'leave it out'}.`] : []),
    ...(code.includes(NOT_READY) ? ['There are still functions that only say that they are not ready.'] : []),
    ...(/\bMath\.random\(/.test(code) ? ['It uses Math.random(). Work out results from the stored rows.'] : []),
    ...(FOREIGN_DAY.test(code) ? ["It takes the current day from the server's clock, which is another day for many people. Use `today` of the request."] : []),
    ...incomplete.filter(({ fn }) => now.has(fn) && now.get(fn) === then.get(fn))
      .map(({ fn, description }) => `${fn} still only finds and stores rows. ${description ? `It should: ${description}` : 'It should do what its name and its types say.'}`),
  ];
}

/** Types that cannot travel between the two halves of an app. */
export function contractProblems(proposal: string): string[] {
  const code = proposal.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const impossible = [...new Set([...code.matchAll(/[:<|,(\s](Map|Set|Promise|Function|Buffer|Blob|File|any|never|symbol|bigint)\b(?!\s*\??:)/g)].map((match) => match[1]))];
  return impossible.length ? [`JSON has no ${impossible.join(', ')}. Use strings, numbers, booleans, lists and other interfaces.`] : [];
}

// ─── Imports ───────────────────────────────────────────────

const nameOf = (file: string) => posix.basename(file).replace(/\.(?:tsx?|jsx?)$/, '');

/** How a file imports another one. */
function addressOf(file: string, from: string): string {
  const address = posix.relative(posix.dirname(from), file).replace(/\.tsx?$/, '');
  return address.startsWith('.') ? address : `./${address}`;
}

/**
 * Leads imports to the files that the app has. Models often expect a file for every component and
 * hook, where the app has one for all of them, or they look for a file in another folder.
 */
export function withAppImports(code: string, path: string, files: Record<string, string>): string {
  const folder = posix.dirname(path);
  const exists = (address: string) => ['', '.ts', '.tsx', '.json', '.css', '/index.ts', '/index.tsx'].some((ending) => posix.join(folder, address) + ending in files);
  const half = Object.keys(files).filter((file) => file.startsWith(`${path.split('/')[0]}/`) && file !== path);
  return code.replace(/^(import\s+(?:type\s+)?)([^'"]*?)(\s+from\s*)(['"])((?:\.\.?|[@~])\/[^'"]*)\4/gm, (statement, start: string, names: string, from: string, quote: string, address: string) => {
    if (/^\./.test(address) && exists(address)) return statement;
    const parts = address.split('/').map(nameOf).filter((part) => /\w/.test(part)).reverse();
    for (const [index, part] of parts.entries()) {
      const [file, another] = half.filter((candidate) => nameOf(candidate) === part);
      if (!file || another) continue;
      // `Page` of '../ui/Page' is one of the names that '../components/ui' exports.
      return `${start}${index > 0 && /^\w+$/.test(names) ? `{ ${names} }` : names}${from}${quote}${addressOf(file, path)}${quote}`;
    }
    return statement;
  });
}

/** Adds imports that were forgotten, of names that other files of the app export. */
export function withForgottenImports(code: string, path: string, problems: CompileProblem[], files: Record<string, string>): string {
  const names = new Set(problems.filter((problem) => problem.path === path).map((problem) => /^Cannot find name '(\w+)'/.exec(problem.message)?.[1]));
  const imports = [...names].flatMap((name) => {
    const statement = new RegExp(`^export (default )?(?:async )?(?:function|const|class|(interface|type)) ${name}\\b`, 'm');
    const file = name && Object.keys(files).find((candidate) => candidate.startsWith(`${path.split('/')[0]}/`) && candidate !== path && statement.test(files[candidate]));
    if (!file) return [];
    const [, isDefault, isType] = statement.exec(files[file])!;
    return [`import ${isDefault ? name : `${isType ? 'type ' : ''}{ ${name} }`} from '${addressOf(file, path)}';\n`];
  });
  const [directive] = /^(?:\s*['"]use client['"];?\s*)?/.exec(code)!;
  return `${directive}${imports.join('')}${code.slice(directive.length)}`;
}

// ─── Classes ───────────────────────────────────────────────

/** Classes that the design does without get their plain form. Nobody has to write a file again for that. */
export const withPlainClasses = (code: string): string => code.replace(/(["'`])[^"'`\n]*\1/g, (text) => {
  // The stars of a rating are the usual reason for a colour of their own.
  let classes = text.replace(/\btransition-all\b/g, 'transition').replace(/(?<![\w-])(text|fill)-(?:amber|yellow|orange)-\d{3}\b/g, '$1-warning');
  // Without the blur, a bar that is a little see-through would be hard to read.
  if (/\bbackdrop-blur\b/.test(text)) classes = classes.replace(/\s?(?:[\w-]+(?:\[[^\]\s]*\])?:)*\bbackdrop-blur(?:-[\w[\]]+)?/g, '').replace(/\bbg-(canvas|surface)\/\d+/g, 'bg-$1');
  if (/(?<![\w-])text-\w/.test(text)) classes = classes.replace(/\s?(?<![\w-])(?:uppercase|tracking-wide(?:r|st)?)(?![\w-])/g, '');
  return classes === text ? text : classes.replace(/^(.)\s+/, '$1');
});

// ─── Texts ─────────────────────────────────────────────────

/** Shows stored choices such as "in_progress" as words, where a page shows these columns as they are. */
export function withReadableChoices(code: string, columns: string[]): string {
  const byHand = code.replace(/\{([\w$]+(?:[?!]?\.[\w$]+)*)\??\.replace(?:All)?\((?:'_'|"_"|\/_\/g?), ?(?:' '|" ")\)\}/g, '{formatChoice($1)}');
  if (!columns.length) return byHand;
  // After "=" it would be an attribute, and after "$" a part of a text.
  return byHand.replace(new RegExp(`([^=$\\s])(\\s*)\\{([\\w$]+(?:[?!]?\\.[\\w$]+)*[?!]?\\.(?:${columns.join('|')}))\\}`, 'g'), '$1$2{formatChoice($3)}');
}

// ─── Icons ─────────────────────────────────────────────────

/** Names that lucide gave its icons later, and what they are called in the version that apps use. */
const OLDER_NAMES: Record<string, string> = {
  CircleAlert: 'AlertCircle', CircleCheck: 'CheckCircle2', CircleCheckBig: 'CheckCircle', CircleX: 'XCircle', LoaderCircle: 'Loader2', House: 'Home',
  TriangleAlert: 'AlertTriangle', Ellipsis: 'MoreHorizontal', EllipsisVertical: 'MoreVertical', ChartBar: 'BarChart3', ChartColumn: 'BarChart3',
  ChartNoAxesColumn: 'BarChart2', ChartLine: 'LineChart', ChartPie: 'PieChart', SquarePen: 'PenSquare', CircleHelp: 'HelpCircle', CircleQuestionMark: 'HelpCircle',
  CirclePlus: 'PlusCircle', CircleUser: 'UserCircle', CircleMinus: 'MinusCircle', CirclePlay: 'PlayCircle', CirclePause: 'PauseCircle', CircleDollarSign: 'CircleDollarSign',
  SquareCheck: 'CheckSquare', SquareCheckBig: 'CheckSquare', SquarePlus: 'PlusSquare', LayoutGrid: 'LayoutGrid', FilePenLine: 'FileEdit', LockOpen: 'Unlock',
  Sprout: 'Sprout', WandSparkles: 'Wand2', Funnel: 'Filter', ShoppingBasket: 'ShoppingBasket', Trash: 'Trash2', UsersRound: 'Users', UserRound: 'User',
};

const UNKNOWN_ICON = /lucide-react['"]+ has no exported member (?:named )?'(\w+)'/;

/** Replaces icons that the app's version of lucide does not have. */
export function withKnownIcons(code: string, problems: CompileProblem[]): string {
  const unknown = [...new Set(problems.map((problem) => UNKNOWN_ICON.exec(problem.message)?.[1]).filter((name): name is string => Boolean(name)))];
  return unknown.reduce((text, name) => {
    const plain = name.replace(/^Lucide(?=[A-Z])/, '').replace(/Icon$/, '');
    const known = `${OLDER_NAMES[plain] ?? 'Circle'}Icon`;
    // In the import it keeps its name for the rest of the file: another icon may be called that already.
    return text.replace(new RegExp(`(import\\s*(?:type\\s*)?\\{[^}]*?)\\b${name}\\b([^}]*\\}\\s*from\\s*['"]lucide-react['"])`), (_match, before: string, after: string) =>
      /\bas\s*$/.test(before) ? `${before}${name}${after}` : `${before}${known}${/^\s+as\b/.test(after) ? '' : ` as ${name}`}${after}`);
  }, code);
}

/** Compiler messages as the AI gets them. */
export const problemLines = (report: CompileReport, path: string) =>
  report.problems.map((problem) => `${problem.path === path ? '' : `${problem.path}, `}line ${problem.line}: ${problem.message}`);
