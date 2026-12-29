import React from 'react';
import ReactDOM from 'react-dom';
import type { createRoot, Root } from 'react-dom/client';
import { completeBrowser } from './browser';
import { readError, type Problem } from './errors';
import { listenForChoice, setInspecting } from './inspect';
import { isNextApp, nextApp, pagesOf } from './next';
import { placeOf, remember, type Place } from './origins';
import { Project, type Files } from './project';
import { followPlainLinks, forgetRouter, goTo, onMove, onReload, withAddress } from './router';
import { begin, replacements, request, startOver } from './server';
import { giveClerk, readSettings } from './signIn';
import { applyDesign, loadTailwind, modulesForDesign, renewStyles, TAILWIND_CONFIGS } from './styles';

/** Starts an app in the frame, starts it again when its files change, and tells BuildX how it goes. */

const h = React.createElement;
const { createRoot: makeRoot } = ReactDOM as unknown as { createRoot: typeof createRoot };
const tell = (type: string, content: object = {}) => window.parent.postMessage({ type, ...content }, '*');
const tellConsole = (kind: string, args: string) => tell('BUILDX_PREVIEW_CONSOLE', { entry: { kind, args, ts: Date.now() } });

export interface Start {
  files: Files;
  /** The server half of these files was made from the plan, because the project shows none of its own. */
  standIn?: boolean;
  /** The page to begin with. */
  address?: string;
}

let project: Project;
let standIn = false;
let root: Root | undefined;
/** Every run gets a fresh boundary for its errors. */
let runs = 0;
let isShown = false;
/** Where an element is written that React is going to refuse, by the number of the error. */
let suspects: Record<string, Place | undefined> = {};

function report(error: unknown, componentStack?: string | null): Problem {
  const broken = project.broken?.error === error ? project.broken?.path : undefined;
  const problem = readError(error, { files: project.files, suspects, componentStack, path: broken });
  tell('BUILDX_SANDBOX_ERROR', { error: problem });
  return problem;
}

// ─── What is on the page ───────────────────────────────────

/** Takes the place of an app that fails, instead of an empty page. */
function ProblemCard({ message, path, line }: Problem) {
  return h('div', { role: 'alert', style: { margin: 16, padding: 20, border: '1px solid #7f1d1d', borderRadius: 12, background: '#2a1013', color: '#fecaca', font: '14px/1.5 system-ui, sans-serif', overflowWrap: 'anywhere' } },
    h('strong', { style: { display: 'block', color: '#fff' } }, 'This page stopped with an error'),
    message,
    path ? h('span', { style: { display: 'block', marginTop: 8, font: '12px ui-monospace, monospace' } }, `${path}${line ? `, line ${line}` : ''}`) : null);
}

class Boundary extends React.Component<{ children?: React.ReactNode }, { failed: boolean; problem?: Problem }> {
  state: { failed: boolean; problem?: Problem } = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, { componentStack }: React.ErrorInfo) {
    isShown = false;
    this.setState({ problem: report(error, componentStack) });
  }

  componentDidMount() {
    if (this.state.failed) return;
    isShown = true;
    tell('BUILDX_PREVIEW_MOUNTED');
    const missing = project.missingFile;
    if (missing) tell('BUILDX_SANDBOX_ERROR', { error: { title: 'File not found', message: `This file uses ${missing.name}, which does not exist.`, path: missing.path, line: missing.line } });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return this.state.problem ? h(ProblemCard, this.state.problem) : null;
  }
}

/** The element of the frame that the app is in. */
let mount: HTMLElement;

function draw(element: React.ReactElement): void {
  root ??= makeRoot(mount);
  root.render(element);
}

/** The run that the app on the page belongs to. A project draws its app once, or BuildX does. */
let drawnRun = 0;

function show(app: React.ReactNode): void {
  drawnRun = runs;
  draw(h(Boundary, { key: runs }, withAddress(h(React.Fragment, null, app))));
}

/** The file that starts a project puts the app into the page itself. Here, that goes through `show`. */
const reactDomClient = {
  createRoot: (place: Element | null) => (place && place !== mount ? makeRoot(place) : { render: show, unmount() {} }),
  hydrateRoot(_place: Element, app: React.ReactNode) {
    show(app);
    return { render: show, unmount() {} };
  },
};
const reactDom = { ...ReactDOM, render: show, hydrate: show };

// ─── React ─────────────────────────────────────────────────

function isPlainObject(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(isPlainObject);
  return Boolean(value) && typeof value === 'object' && !('$$typeof' in value!) && typeof (value as { [Symbol.iterator]?: unknown })[Symbol.iterator] !== 'function';
}

type Drawing = (props: Record<string, unknown>) => React.ReactNode;
const waiting = new WeakMap<object, Drawing>();

/** Next.js draws components on its server that first wait for their data. Here, they appear when they have it. */
function withWaiting(component: (props: object) => Promise<React.ReactNode>): Drawing {
  const known = waiting.get(component);
  if (known) return known;
  const Waiting: Drawing = (props) => {
    const [content, setContent] = React.useState<React.ReactNode>(null);
    const latest = React.useRef(props);
    latest.current = props;
    const text = JSON.stringify(props, (_key, value) => (value?.$$typeof ? undefined : value));
    React.useEffect(() => {
      let isHere = true;
      component(latest.current).then((next) => { if (isHere) setContent(next); }, (error) => setContent(() => { throw error; }));
      return () => { isHere = false; };
    }, [text]);
    return content;
  };
  waiting.set(component, Waiting);
  return Waiting;
}

const { useContext: readContext } = React;
type Known = Promise<unknown> & { status?: 'fulfilled' | 'rejected'; value?: unknown; reason?: unknown };

/** Next.js brings a newer React than the one that is here. This is what its pages use of it. */
const newerReact = {
  cache: (load: unknown) => load,
  use(asked: React.Context<unknown> | Known) {
    if ('$$typeof' in asked) return readContext(asked as React.Context<unknown>);
    const source = asked as Known;
    if (source.status === 'fulfilled') return source.value;
    if (source.status === 'rejected') throw source.reason;
    throw source.then((value) => Object.assign(source, { status: 'fulfilled', value }), (reason) => Object.assign(source, { status: 'rejected', reason }));
  },
};

/** Keeps in mind where every element is written: React says what is wrong with one, but not where it is. */
function watchElements(): void {
  const createElement = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => {
    const place = placeOf(props);
    // The layout of a Next.js app draws the whole document. The frame already has one.
    if (type === 'head') return null;
    if (type === 'html') return h(React.Fragment, null, ...(children as React.ReactNode[]));
    let shown = type === 'body' ? 'div' : type;
    if (typeof type === 'string') {
      if (children.some(isPlainObject)) suspects[31] = place;
      if (typeof props?.style === 'string') suspects[62] = place;
    } else if (typeof type === 'function') {
      if (type.constructor.name === 'AsyncFunction') shown = withWaiting(type as never);
    } else if (typeof type !== 'symbol' && !(type as { $$typeof?: unknown } | null)?.$$typeof) {
      suspects[130] = place;
    }
    const element = h(shown as never, props, ...(children as React.ReactNode[]));
    remember(element, place);
    return element;
  };
  Object.assign(React, { ...newerReact, ...React, createElement });
}

// ─── Running the project ───────────────────────────────────

const STARTERS = ['src/main.tsx', 'src/main.jsx', 'src/index.tsx', 'src/index.jsx', 'src/main.ts', 'src/main.js', 'src/index.js'];
const APPS = ['src/App.tsx', 'App.tsx', 'src/App.jsx', 'App.jsx', 'src/App.js'];

/** The file that `index.html` starts, or the usual one. */
function starterOf(files: Files): string | undefined {
  const named = /<script[^>]+src=["']\.?\/?([^"']+\.[jt]sx?)["']/.exec(files['index.html'] ?? '')?.[1];
  return [named, ...STARTERS].find((path): path is string => path !== undefined && files[path] !== undefined);
}

/** The component with the whole app, or any other one if there is none. */
const appOf = (files: Files): string | undefined =>
  APPS.find((path) => files[path] !== undefined)
  ?? Object.keys(files).find((path) => /(?:^|\/)App\.[jt]sx$/.test(path))
  ?? Object.keys(files).find((path) => /^(?!backend\/).*\.[jt]sx$/.test(path) && !/(?:^|\/)(?:index|main|layout|_app|_document)\.[jt]sx$|\.(?:test|spec|stories)\./.test(path));

/** Fonts, classes and names that a project has in the page around its app. */
function adoptPage(html = ''): void {
  const page = new DOMParser().parseFromString(html, 'text/html');
  mount.id = page.body.querySelector('div[id]')?.id ?? 'root';
  for (const element of [page.documentElement, page.body]) {
    const target = element === page.body ? document.body : document.documentElement;
    target.classList.add(...element.classList);
  }
  for (const link of page.querySelectorAll('link[rel="stylesheet"][href^="http"], head style')) {
    const isThere = [...document.head.children].some((element) => element.isEqualNode(link));
    if (!isThere) document.head.append(document.importNode(link, true));
  }
}

function showApp(path: string): void {
  const file = project.load(path);
  const App = file.default ?? file.App ?? file;
  if (typeof App !== 'function' && !App?.$$typeof) throw new Error(`${path} has no component to show. Add "export default" to it.`);
  show(h(App));
}

/** Pages without React are shown as they are. */
function showPage(html: string): void {
  show(h('div', { dangerouslySetInnerHTML: { __html: new DOMParser().parseFromString(html, 'text/html').body.innerHTML } }));
}

function runProject(run: number): void {
  const { files, load } = project;
  if (isNextApp(files)) {
    show(h(nextApp(files, load)));
    return;
  }
  const starter = starterOf(files);
  const app = appOf(files);
  if (starter) {
    load(starter);
    // Some projects have to wait before they draw anything. If that takes too long, their app is shown without it.
    if (app && drawnRun !== run) setTimeout(() => { if (run === runs && drawnRun !== run) attempt(() => showApp(app)); }, 2000);
  } else if (app) showApp(app);
  else if (files['index.html']) showPage(files['index.html']);
  else throw new Error('This project has no page yet.');
}

function attempt(action: () => void): void {
  try {
    action();
  } catch (error) {
    const problem = report(error);
    // When a change does not load, the last version that worked stays on the page.
    if (!isShown) draw(h(ProblemCard, problem));
  }
}

/** Plugins for Tailwind that are not in the page do nothing. */
const designModules: ProxyHandler<Record<string, unknown>> = {
  has: (_, name) => typeof name === 'string' && !name.startsWith('.'),
  get: (known, name) => known[name as string] ?? (() => {}),
};

function readDesign(files: Files): void {
  const path = TAILWIND_CONFIGS.find((name) => files[name] !== undefined);
  try {
    applyDesign(path ? files[path] : '', () => {
      const config = new Project(files, new Proxy(modulesForDesign(), designModules), {}).load(path!);
      return config.default ?? config;
    });
  } catch (error) {
    // The app also works in the usual colours.
    console.error(`${path} could not be read.`, error);
  }
}

let tailwind: Promise<void> | undefined;

async function run(files: Files): Promise<void> {
  const current = ++runs;
  const next = new Project(files, modules, replacements);
  const entries = [...(isNextApp(files) ? pagesOf(files) : [starterOf(files), appOf(files)]), ...Object.keys(files).filter((path) => path.startsWith('backend/src/routes/'))];
  tailwind ??= loadTailwind(files).catch(() => {
    tell('BUILDX_SANDBOX_ERROR', { error: { title: 'Design not loaded', message: 'The app appears without its colours and layout, because Tailwind could not be loaded from the internet. Check your connection, then reload the preview.', notStarted: true } });
  });
  await Promise.all([tailwind, next.prepare(entries.filter((path): path is string => path !== undefined))]);
  // A newer version has come in the meantime.
  if (current !== runs) return;
  project = next;
  suspects = {};
  readSettings(files, project.load);
  forgetRouter();
  adoptPage(files['index.html']);
  readDesign(files);
  const removeOldStyles = renewStyles();
  attempt(() => {
    runProject(current);
    removeOldStyles();
  });
}

let modules: Record<string, unknown> = {};

function relayConsole(): void {
  for (const kind of ['log', 'info', 'warn', 'error'] as const) {
    const original = console[kind];
    console[kind] = (...values: unknown[]) => {
      // Tailwind says that this way of using it is not for finished apps. It is only used here.
      if (String(values[0]).startsWith('cdn.tailwindcss.com')) return;
      original.apply(console, values);
      const text = values.map((value) => {
        if (typeof value === 'string' || value instanceof Error) return String(value);
        try {
          return JSON.stringify(value) ?? String(value);
        } catch {
          return String(value);
        }
      }).join(' ');
      tellConsole(kind, text);
    };
  }
}

/** Called once by the page of the frame. `known` are the modules that the frame has for every project. */
export function start({ files, standIn: isStandIn = false, address }: Start, known: Record<string, unknown>): void {
  mount = document.getElementById('root')!;
  completeBrowser();
  giveClerk();
  relayConsole();
  watchElements();
  standIn = isStandIn;
  modules = { ...known, react: React, 'react-dom': reactDom, 'react-dom/client': reactDomClient };
  project = new Project(files, modules, replacements);

  window.addEventListener('error', ({ error, message }) => {
    // A notice from the browser, not a mistake in the app.
    if (!message.startsWith('ResizeObserver loop')) report(error ?? message);
  });
  window.addEventListener('unhandledrejection', ({ reason }) => report(reason ?? 'A promise was rejected without a reason.'));
  window.addEventListener('message', ({ data, source }) => {
    if (source !== window.parent) return;
    // The message holds every file: one that is missing was deleted.
    if (data?.type === 'BUILDX_UPDATE_FILES') {
      standIn = Boolean(data.standIn);
      void run(data.files);
    } else if (data?.type === 'BUILDX_SET_INSPECT_MODE') setInspecting(Boolean(data.active));
    else if (data?.type === 'BUILDX_GO_TO') goTo(data.address);
    else if (data?.type === 'BUILDX_RESET_MOCK_DB') {
      startOver(project.files);
      void run(project.files);
    }
  });
  listenForChoice(() => project.files, (choice) => tell('BUILDX_PREVIEW_CHOICE', { choice }));
  onMove((address) => tell('BUILDX_PREVIEW_PLACE', { address }));
  onReload(() => void run(project.files));
  followPlainLinks();

  const network = window.fetch;
  window.fetch = (input, init) =>
    request({ files: project.files, load: project.load, report, standIn }, input, init, (line) => tellConsole('net', line)) ?? network.call(window, input, init);
  begin(files);
  if (address) goTo(address);
  void run(files);
}
