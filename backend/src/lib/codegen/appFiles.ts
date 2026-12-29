import type { Blueprint } from '../types';
import { accountButton, accountFiles, isLate, requestParts, routerGuard, sessionFile, signInRoute } from './accounts';
import { pageFor, shopOf, toKebabCase, words, type AppEndpoint, type AppPlan, type AppScreen } from './appPlan';
import { attribute, comment, jsxText, quote } from './codeStrings';
import { contractFile, type Contract } from './contract';
import { FORMAT_FILE, hooksFile, kitFile, tailwindFile, themeFile, type Theme } from './kit';
import { sharedFiles, simplePage } from './pages';
import { indent } from './pages/parts';

/**
 * The browser half of an app: its routes, the functions that call the server, and a simple but
 * working version of every page, which the AI then writes properly.
 */

export const LAYOUT_PATH = 'frontend/src/components/Layout.tsx';
export const themePath = (plan: AppPlan) => (plan.next ? 'frontend/src/app/globals.css' : 'frontend/src/index.css');

const client = (next: boolean) => (next ? "'use client';\n\n" : '');
const purpose = ({ method, path, description, creates }: AppEndpoint) =>
  comment(`${method} ${path}${description ? `: ${description}` : ''}${creates ? ' (also creates it, with a new id from crypto.randomUUID())' : ''}`);

/** What a page passes to an API function, and the code that calls the server. */
function call(endpoint: AppEndpoint, contract: Contract, request = 'request') {
  const params = endpoint.params.map((name, index) => (endpoint.params.indexOf(name) === index ? name : `${name}${index + 1}`));
  let index = 0;
  const path = endpoint.path.replace(/:[^/]+/g, () => `\${encodeURIComponent(${params[index++]})}`);
  const reads = endpoint.method === 'GET';
  const input = endpoint.input && contract.types.has(endpoint.input) ? endpoint.input : undefined;
  const parameters = [
    ...params.map((name) => `${name}: string`),
    ...(input ? [`input: ${endpoint.partialInput && !endpoint.creates ? `Partial<${input}>` : input}`] : []),
    ...(reads && endpoint.kind !== 'item' ? ['filters?: Filters'] : []),
  ].join(', ');
  const address = params.length ? `\`${path}\`` : quote(path);
  const code = `${request}<${endpoint.output}>('${endpoint.method}', ${address}${reads && endpoint.kind !== 'item' ? ' + toQuery(filters)' : ''}${input ? ', input' : ''})`;
  return { parameters, code };
}

/** How pages see an API function. */
export function signature(endpoint: AppEndpoint, contract: Contract): string {
  return `${purpose(endpoint)}\n${endpoint.fn}(${call(endpoint, contract).parameters}): Promise<${endpoint.output}>`;
}

function apiFile(plan: AppPlan, contract: Contract): string {
  const endpoints = plan.endpoints.filter((endpoint) => !endpoint.repeats);
  const { imports, types: own, more, token, ended = '', after } = requestParts(plan);
  // NextAuth needs one address for everything, because its session is a cookie.
  const server = plan.accounts === 'nextauth' ? '' : 'SERVER + ';
  const functions = endpoints.map((endpoint) => {
    const { parameters, code } = call(endpoint, contract, plan.accounts === 'clerk' && !endpoint.auth ? 'requestNow' : 'request');
    return `${purpose(endpoint)}\nexport const ${endpoint.fn} = (${parameters}) =>${code.length + parameters.length > 90 ? `\n  ${code}` : ` ${code}`};`;
  });
  const usesFilters = functions.some((code) => code.includes('Filters'));
  const body = functions.join('\n\n');
  const types = [...contract.types.keys()].filter((name) => new RegExp(`\\b${name}\\b`).test(body.replace(/\/\*\*.*?\*\//g, '')));
  types.push(...own);
  const base = plan.next ? 'process.env.NEXT_PUBLIC_API_URL' : 'import.meta.env.VITE_API_URL';
  return `${types.length ? `import type { ${[...new Set(types)].sort().join(', ')} } from './types';\n` : ''}${[...(imports ? [imports] : []), "import { today } from './format';"].sort((a, b) => Number(a.includes("'./")) - Number(b.includes("'./")) || a.localeCompare(b)).join('\n')}
${server ? `
/** The server. Empty means the same address as the app: while developing, /api is passed on to it. */
const SERVER = ${base} ?? '';
` : ''}
/** What the server answered when it could not do something. Its message is meant for people. */
export class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, input?: unknown${more}): Promise<T> {
${token ? `  const token = ${token};\n` : ''}  let response: Response;
  try {
    response = await fetch(${server}path, {
      method,
      headers: {
        'X-Today': today(),
        ...(input === undefined ? {} : { 'Content-Type': 'application/json' }),
${token ? "        ...(token ? { Authorization: `Bearer ${token}` } : {}),\n" : ''}      },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
  } catch {
    throw new RequestError(0, 'The server cannot be reached. Please check your connection and try again.');
  }
  const text = await response.text();
  let answer: unknown;
  try {
    answer = text ? JSON.parse(text) : undefined;
  } catch {
    // Something else than the server answered, such as a page of the hosting service.
    if (response.ok) throw new RequestError(response.status, 'The server gave an answer that the app does not understand.');
  }
  if (!response.ok) {
${ended}    const { error } = (answer ?? {}) as { error?: unknown };
    // The server always says what is wrong. Any other answer comes from something on the way to it.
    throw new RequestError(response.status, typeof error === 'string' ? error : 'The server cannot be reached. Please try again later.');
  }
  return answer as T;
}
${usesFilters ? `
/** Conditions for a list, such as { status: 'open', search: 'oak', sort: '-created_at', limit: 20 }. */
export type Filters = Record<string, string | number | boolean | null | undefined>;

function toQuery(filters: Filters = {}): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== '') query.set(name, String(value));
  }
  return String(query) ? \`?\${query}\` : '';
}
` : ''}${after}${body ? `\n${body}\n` : ''}`;
}

// ─── Around the pages ──────────────────────────────────────

const MAX_NAVIGATION = 7;

/** The pages in the menu. The one at "/" comes first, and a long menu helps nobody. */
export function menuOf(plan: AppPlan): AppScreen[] {
  const screens = plan.screens.filter((screen) => screen.inNavigation);
  return [...screens.filter((screen) => screen === plan.landing), ...screens.filter((screen) => screen !== plan.landing)].slice(0, MAX_NAVIGATION);
}

/** Whether the menu goes to the side, because the app is meant to look like that or the entries do not fit on top. */
export function hasSideMenu(entries: AppScreen[], bp: Pick<Blueprint, 'layoutParadigm'>): boolean {
  /** About how many pixels the menu would need next to the name of the app. */
  const width = entries.reduce((sum, { label }) => sum + label.length * 7.5 + 28, 0);
  return entries.length > 2 && (['LEFT_SIDEBAR_DASHBOARD', 'SPLIT_CONSOLE'].includes(bp.layoutParadigm ?? '') || width > 680);
}

function navigationFile(plan: AppPlan): string {
  const shown = menuOf(plan);
  const icons = [...new Set(shown.map((screen) => `${screen.icon}Icon`))].sort();
  return `import { ${[...icons, 'type LucideIcon'].join(', ')} } from 'lucide-react';

export interface NavigationItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

/** The pages in the menu of the app. */
export const navigation: NavigationItem[] = [
${shown.map((screen) => `  { to: ${quote(screen === plan.landing ? '/' : screen.route)}, label: ${quote(screen.label)}, icon: ${screen.icon}Icon },`).join('\n')}
];
`;
}

/** A plain layout with a menu at the side or on top. */
function layoutFile(plan: AppPlan, bp: Blueprint): string {
  const { next } = plan;
  const entries = menuOf(plan);
  const side = hasSideMenu(entries, bp);
  const session = Boolean(plan.accounts);
  const cart = shopOf(plan) && (pageFor(plan, 'cart') ?? pageFor(plan, 'checkout'));
  const count = cart ? `\n      {to === ${quote(cart === plan.landing ? '/' : cart.route)} && count > 0 && <Badge tone="accent">{count}</Badge>}` : '';
  const parts = [...(cart ? ['Badge'] : []), ...(session ? ['Button', 'buttonClass'] : ['Button'])].join(', ');
  const link = next
    ? `<Link key={to} href={to} aria-current={isCurrent(to) ? 'page' : undefined} onClick={() => setOpen(false)} className={item(isCurrent(to))}>`
    : '<NavLink key={to} to={to} end={to === \'/\'} onClick={() => setOpen(false)} className={({ isActive }) => item(isActive)}>';
  const close = next ? '</Link>' : '</NavLink>';
  const home = next ? 'href' : 'to';
  const account = session ? accountButton(plan) : '';
  return `${client(next)}import { useState, type ReactNode } from 'react';
${next ? "import Link from 'next/link';\nimport { usePathname } from 'next/navigation';" : "import { Link, NavLink } from 'react-router-dom';"}
import { ${[...(session ? ['LogOutIcon'] : []), 'MenuIcon', 'XIcon'].join(', ')} } from 'lucide-react';
${session ? "import { signOut } from '../lib/api';\n" : ''}${cart ? "import { useCart } from '../lib/cart';\n" : ''}import { navigation } from '../lib/navigation';
${session ? "import { useSignedIn } from '../lib/session';\n" : ''}import { ${parts} } from './ui';

const item = (current: boolean) =>
  \`flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium${side ? '' : ' whitespace-nowrap'} transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent lg:min-h-10 \${current ? 'bg-accent/10 text-accent' : 'text-ink hover:bg-ink/5'}\`;

/** What surrounds every page: the name of the app and its menu. */
export default function Layout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
${cart ? '  const { count } = useCart();\n' : ''}${session ? '  const signedIn = useSignedIn();\n' : ''}${next ? `  const path = usePathname();
  const isCurrent = (to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(\`\${to}/\`));
` : ''}  const menu = navigation.map(({ to, label, icon: Icon }) => (
    ${link}
      <Icon className="h-4 w-4 shrink-0${side ? '' : ' lg:hidden'}" aria-hidden="true" />
      {label}${count}
    ${close}
  ));
  return (
    <div className="min-h-screen bg-canvas text-ink${side ? ' lg:flex' : ''}">
      <header className="sticky top-0 z-10 border-b border-line bg-surface${side ? ' lg:h-screen lg:w-64 lg:shrink-0 lg:overflow-y-auto lg:border-b-0 lg:border-r' : ''}">
        <div className="${side ? 'flex items-center gap-3 px-4 py-2 lg:min-h-full lg:flex-col lg:items-stretch lg:py-5' : 'mx-auto flex max-w-5xl items-center gap-3 px-4 py-2 sm:px-6'}">
          <Link ${home}="/" className="min-w-0 truncate rounded-control py-2 font-display text-lg font-heading tracking-heading focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent${side ? ' lg:mb-3 lg:px-3' : ''}">${jsxText(plan.name)}</Link>
          <nav aria-label="Main" className="${side ? 'hidden flex-1 flex-col gap-1 lg:flex' : 'ml-4 hidden flex-1 gap-1 lg:flex'}">{menu}</nav>
          <span className="flex-1 lg:hidden" />${account}
          <Button variant="quiet" size="sm" className="lg:hidden" aria-expanded={open} aria-controls="menu" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>
            {open ? <XIcon className="h-5 w-5" aria-hidden="true" /> : <MenuIcon className="h-5 w-5" aria-hidden="true" />}
          </Button>
        </div>
        {open && <nav id="menu" aria-label="Main" className="border-t border-line px-2 py-2 lg:hidden">{menu}</nav>}
      </header>
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
`;
}

const NOT_FOUND = `
function NotFound() {
  return (
    <Page title="Page not found" description="This page does not exist, or it has moved.">
      <Link to="/" className={buttonClass()}>Go to the start page</Link>
    </Page>
  );
}
`;

/** Every page of the app with its address, for the version with React Router. */
function routerFile(plan: AppPlan): string {
  const pages = plan.screens.filter((screen) => !screen.entrance);
  const entrances = plan.accounts ? plan.screens.filter((screen) => screen.entrance) : [];
  const guard = pages.some((screen) => screen.auth);
  const ownEntrance = plan.accounts && !entrances.length;
  const clerk = plan.accounts === 'clerk';
  const element = (screen: AppScreen) => (guard && screen.auth ? `<SignedIn><${screen.component}Page /></SignedIn>` : `<${screen.component}Page />`);
  const route = (screen: AppScreen) => `      <Route path=${attribute(screen.route)} element={${element(screen)}} />`;
  const missing = plan.landing.route !== '/';
  const router = `<BrowserRouter>
  <Routes>
${ownEntrance ? `    <Route path="${signInRoute(plan)}" element={<SignInForm />} />\n` : ''}${entrances.map((screen) => `    <Route path=${attribute(screen.route)} element={<${screen.component}Page />} />\n`).join('')}    <Route element={<Layout><Outlet /></Layout>}>
${missing ? `      <Route path="/" element={<Navigate to=${attribute(plan.landing.route)} replace />} />\n` : ''}${pages.map(route).join('\n')}
      <Route path="*" element={<NotFound />} />
    </Route>
  </Routes>
</BrowserRouter>`;
  return `${guard ? "import type { ReactNode } from 'react';\n" : ''}import { BrowserRouter, Link, ${guard || missing ? 'Navigate, ' : ''}Outlet, Route, Routes${guard ? ', useLocation' : ''} } from 'react-router-dom';
${clerk ? "import Accounts from './components/Accounts';\n" : ''}import Layout from './components/Layout';
${ownEntrance ? "import SignInForm from './components/SignInForm';\n" : ''}import { buttonClass, ${guard && isLate(plan) ? 'Loading, ' : ''}Page } from './components/ui';
${guard ? "import { useSignedIn } from './lib/session';\n" : ''}${[...pages, ...entrances].map((screen) => `import ${screen.component}Page from './pages/${screen.component}Page';`).join('\n')}
${guard ? routerGuard(plan) : ''}${NOT_FOUND}
export default function App() {
  return (
${indent(clerk ? `<Accounts>\n${indent(router, 2)}\n</Accounts>` : router, 4)}
  );
}
`;
}

/** Where Next keeps the page of a route: "/trails/:id" is in "trails/[id]". */
const folderOf = (route: string) => route.split('/').filter(Boolean).map((part) => part.replace(/^:(.+)$/, '[$1]')).join('/');

function nextFiles(plan: AppPlan, bp: Blueprint): Record<string, string> {
  const files: Record<string, string> = {};
  const guard = plan.screens.some((screen) => screen.auth);
  const ownEntrance = plan.accounts && !plan.screens.some((screen) => screen.entrance);
  const up = (path: string) => '../'.repeat(path.split('/').length - 1) || './';
  const page = (route: string, view: string, from: string, auth: boolean) => {
    const local = [folderOf(route), 'page.tsx'].filter(Boolean).join('/');
    const src = `${up(local) === './' ? '../' : `${up(local)}../`}components/`;
    files[`frontend/src/app/${local}`] = `${auth ? `import SignedIn from '${src}SignedIn';\n` : ''}import ${view} from '${src}${from}';

export default function Page() {
  return ${auth ? `<SignedIn><${view} /></SignedIn>` : `<${view} />`};
}
`;
  };
  for (const screen of plan.screens) {
    if (screen.entrance && !plan.accounts) continue;
    page(screen.route, `${screen.component}View`, `screens/${screen.component}View`, guard && screen.auth);
  }
  if (plan.landing.route !== '/') {
    files['frontend/src/app/page.tsx'] = `import { redirect } from 'next/navigation';

export default function Page() {
  redirect(${quote(plan.landing.route)});
}
`;
  }
  if (ownEntrance) page(signInRoute(plan), 'SignInForm', 'SignInForm', false);
  const entrances = [...plan.screens.filter((screen) => screen.entrance).map((screen) => screen.route), ...(ownEntrance ? [signInRoute(plan)] : [])];
  const shell = plan.accounts && entrances.length ? 'AppShell' : 'Layout';
  const outer = plan.accounts === 'app' || !plan.accounts ? '' : 'Accounts';
  if (shell === 'AppShell') {
    files['frontend/src/components/AppShell.tsx'] = `'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import Layout from './Layout';

/** Pages without the menu of the app. */
const PLAIN = [${entrances.map(quote).join(', ')}];

export default function AppShell({ children }: { children: ReactNode }) {
  return PLAIN.includes(usePathname()) ? <>{children}</> : <Layout>{children}</Layout>;
}
`;
  }
  files['frontend/src/app/layout.tsx'] = `import type { ReactNode } from 'react';
${outer ? "import Accounts from '../components/Accounts';\n" : ''}import ${shell} from '../components/${shell}';
import './globals.css';

export const metadata = {
  title: ${quote(plan.name)},
  description: ${quote(bp.description || '')},
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>${outer && `<${outer}>`}<${shell}>{children}</${shell}>${outer && `</${outer}>`}</body>
    </html>
  );
}
`;
  files['frontend/src/app/not-found.tsx'] = `'use client';

import Link from 'next/link';
import { buttonClass, Page } from '../components/ui';

export default function NotFound() {
  return (
    <Page title="Page not found" description="This page does not exist, or it has moved.">
      <Link href="/" className={buttonClass()}>Go to the start page</Link>
    </Page>
  );
}
`;
  files['frontend/next.config.js'] = plan.accounts === 'nextauth' ? `module.exports = {
  experimental: { cpus: 1 },
};
` : `/** While developing, the app passes everything under /api on to the server. */
const server = process.env.API_URL || 'http://localhost:3001';

module.exports = {
  experimental: { cpus: 1 },
  async rewrites() {
    return [{ source: '/api/:path*', destination: \`\${server}/api/:path*\` }];
  },
};
`;
  return files;
}

const VITE_CONFIG = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // While developing, the app passes everything under /api on to the server.
  server: { proxy: { '/api': 'http://localhost:3001' } },
});
`;

/** Every file of the browser half that BuildX writes itself, with simple versions of all pages. */
export function appFiles(plan: AppPlan, contract: Contract, bp: Blueprint, theme: Theme): Record<string, string> {
  const { next } = plan;
  const files: Record<string, string> = {
    [themePath(plan)]: themeFile(theme),
    [next ? 'frontend/tailwind.config.cjs' : 'frontend/tailwind.config.js']: tailwindFile(next),
    'frontend/src/lib/types.ts': contractFile(contract, 'backend/src/contract.ts'),
    'frontend/src/lib/api.ts': apiFile(plan, contract),
    ...(plan.accounts ? { 'frontend/src/lib/session.ts': sessionFile(plan, `${toKebabCase(words(plan.name).join(' ')) || 'app'}.token`) } : {}),
    'frontend/src/lib/hooks.ts': hooksFile(next, contract.types.has('SharedState'), plan.accounts !== null),
    'frontend/src/lib/format.ts': FORMAT_FILE,
    'frontend/src/lib/navigation.ts': navigationFile(plan),
    'frontend/src/components/ui.tsx': kitFile(next),
    [LAYOUT_PATH]: layoutFile(plan, bp),
    ...accountFiles(plan, contract),
    ...(next ? nextFiles(plan, bp) : { 'frontend/src/App.tsx': routerFile(plan), 'frontend/vite.config.ts': VITE_CONFIG }),
  };
  for (const screen of plan.screens) {
    if (screen.entrance && !plan.accounts) continue;
    files[screen.file] = simplePage(screen, plan, contract);
  }
  return { ...files, ...sharedFiles(plan) };
}
