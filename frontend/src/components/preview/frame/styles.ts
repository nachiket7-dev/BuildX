import { addScript, firstOf } from './network';

/** The stylesheets of a project, and Tailwind with the design of the project. */

type Files = Record<string, string>;
type TailwindConfig = { theme?: object; darkMode?: unknown; plugins?: unknown[]; [setting: string]: unknown };
interface Tailwind { config: TailwindConfig; defaultTheme: unknown; colors: unknown; plugin: unknown }

/** Version 4 is part of the stylesheet, and has its settings there. */
const usesVersion4 = (css: string) => /@import\s+["']tailwindcss["']/.test(css);

export const TAILWIND_CONFIGS = ['tailwind.config.ts', 'tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.mjs'];

/** Tailwind for the browser, with those of its own plugins that the project uses. */
export function tailwindAddress(files: Files): string {
  if (Object.entries(files).some(([path, content]) => path.endsWith('.css') && usesVersion4(content))) return 'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4';
  const config = TAILWIND_CONFIGS.map((path) => files[path] ?? '').join('');
  const plugins = ['forms', 'typography', 'aspect-ratio', 'container-queries'].filter((name) => config.includes(`@tailwindcss/${name}`));
  return `https://cdn.tailwindcss.com/3.4.17${plugins.length ? `?plugins=${plugins.join(',')}` : ''}`;
}

export const loadTailwind = (files: Files) => firstOf([tailwindAddress(files)], addScript);

const tailwind = () => (window as unknown as { tailwind?: Tailwind }).tailwind;

/** Styles of the last run that this one has not used so far. */
const old = new Map<string, HTMLElement>();
let current = new Map<string, HTMLElement>();

/** Begins a new run. What it returns removes the styles that the new run does not need any more. */
export function renewStyles(): () => void {
  for (const [name, element] of current) {
    // Still here from a run that failed.
    old.get(name)?.remove();
    old.set(name, element);
  }
  current = new Map();
  return () => {
    old.forEach((element) => element.remove());
    old.clear();
  };
}

/** Puts an element into the page, or keeps the one from before if it is the same, so that nothing flickers. */
function put(name: string, element: HTMLElement): void {
  const before = old.get(name);
  const isSame = before?.isEqualNode(element);
  current.set(name, isSame ? before! : element);
  if (isSame) old.delete(name);
  // After the styles of Tailwind, which are in the head, because those of the project count more.
  else document.getElementById('project-styles')!.append(element);
}

const FOR_TAILWIND = /@(?:apply|layer|responsive|variants|screen|theme|utility|custom-variant)\b|\btheme\(/;

/** Puts a stylesheet of the project into the page, with those that it imports. */
export function addStyles(path: string, files: Files, find: (name: string, from: string) => string | undefined): void {
  if (current.has(path)) return;
  const elsewhere: string[] = [];
  const read = (file: string, seen: string[]): string =>
    files[file].replace(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)["']?\s*\)?[^;]*;/g, (line, name: string) => {
      if (usesVersion4(line)) return line;
      if (/^(?:https?:)?\/\//.test(name)) elsewhere.push(name);
      const imported = find(name, file);
      return imported && !seen.includes(imported) ? read(imported, [...seen, imported]) : '';
    });
  // Tailwind adds its own parts to the page itself.
  const css = read(path, [path]).replace(/@tailwind\s+\w+\s*;?/g, '');
  for (const href of elsewhere) put(href, Object.assign(document.createElement('link'), { rel: 'stylesheet', href }));
  const style = Object.assign(document.createElement('style'), { textContent: css.trim() });
  if (usesVersion4(css) || (tailwind() && FOR_TAILWIND.test(css))) style.type = 'text/tailwindcss';
  put(path, style);
}

/** What the design file of a project can import. Tailwind's own plugins are part of the script in the page. */
export function modulesForDesign(): Record<string, unknown> {
  const { defaultTheme, colors, plugin } = tailwind() ?? {};
  return { 'tailwindcss/defaultTheme': defaultTheme, 'tailwindcss/colors': colors, 'tailwindcss/plugin': plugin };
}

let design = '';

/** Uses the colours, fonts and sizes of the project. Without a design of its own, dark parts follow the page. */
export function applyDesign(source: string, read: () => TailwindConfig): void {
  const target = tailwind();
  if (!target || source === design) return;
  design = source;
  const { content: _content, plugins = [], darkMode = 'class', ...config } = source ? read() : ({} as TailwindConfig);
  target.config = { ...config, darkMode, plugins: plugins.filter((item) => typeof item === 'function' || (item && typeof item === 'object' && 'handler' in item)) };
}
