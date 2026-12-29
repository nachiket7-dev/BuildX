import type { LLMMessage } from '../lib/llm/types';

/** Answers for tests of the app builder. They are made from the requests, so they fit any blueprint. */

const block = (language: string, code: string) => `\`\`\`${language}\n${code.trim()}\n\`\`\``;

const textOf = (messages: LLMMessage[], at: number) => String(messages[at].content);

/** What a request asks for: "data", "look", or the paths of files. */
export function subjectsOf(messages: LLMMessage[]): string[] {
  if (/You design the data/.test(textOf(messages, 0))) return ['data'];
  if (/You give a web app its look/.test(textOf(messages, 0))) return ['look'];
  const corrections = [...textOf(messages, messages.length - 1).matchAll(/^(\S+) (?:has these problems|is still missing)/gm)];
  return (corrections.length ? corrections : [...textOf(messages, 1).matchAll(/^File: (\S+)/gm)]).map(([, path]) => path);
}

/** Correct code for one of the things that a request asks for. */
export function goodCode(subject: string, messages: LLMMessage[]): string {
  const request = textOf(messages, 1);
  if (subject === 'data') {
    const open = [...request.matchAll(/^\s+- (\w+): what \w+ returns/gm)].map(([, name]) => `export interface ${name} { total: number }`);
    return block('ts', open.join('\n') || 'export {};');
  }
  if (subject === 'look') {
    const [, layout] = /```tsx\n([\s\S]*?)```/.exec(request)!;
    return `${block('css', ':root { --accent: 120 60 20; --canvas: 245 246 240; }')}\n${block('tsx', layout)}`;
  }
  const about = request.slice(request.indexOf(`File: ${subject}`));
  if (subject.endsWith('.tsx')) {
    const [, name] = /^Default export: (\w+)/m.exec(about)!;
    const [, ui] = /## Components, from '([^']+)'/.exec(request)!;
    return block('tsx', `import { Page } from '${ui}';\n\nexport default function ${name}() {\n  return <Page title="${name}"><p>Written by the AI</p></Page>;\n}`);
  }
  const [, current] = /```ts\n([\s\S]*?)```/.exec(about)!;
  const incomplete = [...(/^- These functions only find[\s\S]*?\n(?=- |\n)/m.exec(request)?.[0] ?? '').matchAll(/^ {2}- (\w+): /gm)].map(([, name]) => name);
  return block('ts', current.replace(
    /export async function (\w+)\([^)]*\): Promise<([^>]+)> \{\n {2}throw new ApiError\(501, [^\n]+\n\}/g,
    (_match, name: string, output: string) => `export async function ${name}(): Promise<${output}> {\n  return ${output === 'void' ? '' : `{} as unknown as ${output}`};\n}`,
  ).replace(/export async function (\w+)\(.*\{\n/g, (start, name: string) => (incomplete.includes(name) ? `${start}  await Promise.resolve('what else it does');\n` : start)));
}

/** A whole answer. `special` can bring other code for some of its subjects. */
export async function answerTo(messages: LLMMessage[], special: (subject: string) => string | undefined | Promise<string | undefined> = () => undefined): Promise<string> {
  const subjects = subjectsOf(messages);
  const files: string[] = [];
  for (const subject of subjects) {
    const code = (await special(subject)) ?? goodCode(subject, messages);
    files.push(subjects.length > 1 ? `${subject}\n${code}` : code);
  }
  return files.join('\n\n');
}
