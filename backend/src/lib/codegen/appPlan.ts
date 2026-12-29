import { deriveScreenPath } from '../normalizeBlueprint';
import { signInBy } from '../scaffoldRuntime';
import type { Blueprint } from '../types';
import { completeEndpoints, isAuthPath, rankEndpoints, SIGN_IN, SIGN_UP, type AppEndpoint } from './endpoints';
import { planPages, type PageKind, type PagePlan } from './pagePlan';
import { peopleTable, planTables, tableFor, type AppTable } from './tables';
import { capital, key, pluralOf, singularWords, toIdentifier, unique, words } from './words';

export * from './endpoints';
export * from './pagePlan';
export * from './tables';
export * from './words';

/**
 * What an app consists of, worked out from its blueprint without AI: its data, the functions
 * between its two halves, and its pages. Everything that is written for the app follows this plan,
 * so its parts fit together although they are written one by one.
 */
export interface AppPlan {
  name: string;
  next: boolean;
  fastify: boolean;
  /** Who signs people in: the app itself, Clerk or NextAuth. Null for an app that nobody has to sign in to. */
  accounts: 'app' | 'clerk' | 'nextauth' | null;
  /** The server checks emails and passwords here, except with Clerk. */
  signIn: AppEndpoint | null;
  signUp: AppEndpoint | null;
  tables: AppTable[];
  endpoints: AppEndpoint[];
  screens: AppScreen[];
  /** The page that opens at "/". */
  landing: AppScreen;
}

export interface AppScreen {
  name: string;
  /** What the menu and the page call it. */
  label: string;
  about: string;
  component: string;
  file: string;
  route: string;
  params: string[];
  /** Its lucide icon. */
  icon: string;
  inNavigation: boolean;
  auth: boolean;
  /** The page people sign in or up on. */
  entrance?: 'signIn' | 'signUp';
  /** What the page is, going by the data of the app. */
  page: PagePlan;
}

// ─── Signing in ────────────────────────────────────────────

/** Who signs people in, and the two ways in at the addresses that the blueprint gives them. */
function planSignIn(bp: Blueprint, endpoints: AppEndpoint[]): Pick<AppPlan, 'accounts' | 'signIn' | 'signUp'> {
  const wanted = endpoints.some((endpoint) => endpoint.auth || endpoint.resource === 'auth');
  const accounts = wanted ? signInBy(bp) : null;
  if (!accounts || accounts === 'clerk') return { accounts, signIn: null, signUp: null };
  const entrance = (fn: 'signIn' | 'signUp', name: RegExp, path: string, description: string): AppEndpoint => {
    const own = endpoints.find((endpoint) => isAuthPath(endpoint, name));
    return {
      method: 'POST', path: own?.path ?? path, params: [], resource: 'auth', kind: 'other', fn, self: false, auth: false,
      input: fn === 'signUp' ? 'SignUpInput' : 'SignInInput', output: 'AppSession', description: own?.description || description,
    };
  };
  return {
    accounts,
    signIn: entrance('signIn', SIGN_IN, '/api/auth/login', 'Sign in with email and password'),
    signUp: entrance('signUp', SIGN_UP, '/api/auth/signup', 'Create an account with email and password'),
  };
}

// ─── Screens ───────────────────────────────────────────────

/** Icons by what a screen is about, the first match wins. All of them exist in the lucide version that apps use. */
export const ICONS = ([
  [/sign|log ?in|auth|password|security|lock\b/, 'Lock'], [/review|rating|feedback|testimonial/, 'Star'], [/setting|preference|config/, 'Settings'], [/profile|account|user(?!s)|person/, 'User'],
  [/users|team|people|member|friend|follower|community|customer|client|contact|patient|student|staff|employee|doctor|host/, 'Users'], [/cart|basket|checkout/, 'ShoppingCart'],
  [/order|package|deliver|ship/, 'Package'], [/product|shop|store|market/, 'Store'], [/pay|invoice|bill|price|wallet|money|budget|expense|finance/, 'Wallet'],
  [/message|chat|inbox|conversation/, 'MessageCircle'], [/notification|alert|reminder/, 'Bell'], [/calendar|schedule|event|booking|appointment|date/, 'Calendar'],
  [/map|location|place|address/, 'Map'], [/route|trail|path|trip|travel/, 'Route'], [/photo|image|gallery|media/, 'Image'], [/video|movie|film|watch/, 'Film'],
  [/music|song|audio|podcast/, 'Music'], [/book|library|course|lesson|read|learn/, 'BookOpen'], [/recipe|food|meal|menu|restaurant|dish/, 'Utensils'],
  [/health|heart|favou?rite|like|wellness/, 'Heart'], [/workout|fitness|exercise|gym|training/, 'Dumbbell'], [/goal|target|challenge/, 'Target'],
  [/award|trophy|leaderboard|rank|badge|achievement|score/, 'Trophy'], [/power|boost|energy/, 'Zap'], [/level|stage|layer/, 'Layers'], [/progress|streak|growth/, 'TrendingUp'], [/chart|report|stat|analytic|insight|metric|trend/, 'BarChart3'],
  [/overview|dashboard|console/, 'LayoutDashboard'], [/task|todo|check|habit/, 'CheckSquare'], [/project|board|pipeline|kanban/, 'KanbanSquare'],
  [/document|file|note|page|article|post|blog|template/, 'FileText'], [/folder|archive|collection/, 'Folder'], [/new|add|create|edit|entry|write/, 'PenSquare'],
  [/search|find|explore|discover|browse/, 'Search'], [/gear|bag|backpack|closet|equipment|inventory|stock/, 'Backpack'], [/history|activity|log|timeline|recent/, 'History'],
  [/code|api|developer|terminal|deploy|server/, 'Terminal'], [/support|help|faq|ticket/, 'LifeBuoy'], [/submission|submit|send/, 'Send'], [/test|run|play|game/, 'Play'], [/compan|supplier|vendor|business|organi[sz]ation/, 'Building2'], [/deal|offer|discount|coupon|sale/, 'Tag'], [/link|url/, 'Link2'], [/list|table|item/, 'List'], [/home|start|welcome|landing/, 'Home'],
] as [RegExp, string][]).map(([topics, icon]) => ({ topics: new RegExp(`\\b(?:${topics.source})`), icon }));

/** What an app calls a page: "Client Management" is "Clients", and "Review Form" is "Write a review". */
function labelOf({ name, page: { kind, table } }: AppScreen): string {
  const label = name.replace(/\s+(screen|page|view)$/i, '').trim() || name;
  const is = (text: string) => table !== undefined && key(text) === key(table.name);
  if (kind === 'create' && is(label.replace(/\s+form$/i, ''))) {
    const one = singularWords(words(table!.name)).join(' ');
    return one === 'review' ? 'Write a review' : `New ${one}`;
  }
  if (kind !== 'list') return label;
  const [, rows] = /^(.*[a-z])\s+(?:list|management|manager|selection)$/i.exec(label) ?? [];
  // What restaurants call a menu is a list of dishes.
  return rows ? pluralOf(rows) : is(label) && !/^menu$/i.test(label) ? pluralOf(label) : label;
}

const ICON_BY_KIND: Partial<Record<PageKind, string>> = { list: 'List', overview: 'LayoutDashboard', create: 'PenSquare', profile: 'User', settings: 'Settings', cart: 'ShoppingCart', checkout: 'ShoppingCart' };

const TOPICS = /\b(details?|detail page|view|page|screen|overview|info|information)\b/gi;

function screenRoute(name: string, tables: AppTable[], endpoints: AppEndpoint[]): string {
  const resources = [...new Set(endpoints.map((endpoint) => endpoint.resource))];
  const about = (text: string) => resources.find((resource) => key(resource) === key(text))
    ?? resources.find((resource) => { const table = tableFor(text, tables); return table && tableFor(resource, tables) === table; });
  const detail = /\bdetails?\b/i.test(name) && about(name.replace(TOPICS, ' '));
  if (detail) return `/${detail}/:id`;
  const form = /^(new|add|create|edit)\s+(.+)$/i.exec(name.trim());
  const target = form && about(form[2].replace(TOPICS, ' '));
  return target ? `/${target}${/edit/i.test(form[1]) ? '/:id/edit' : '/new'}` : deriveScreenPath(name);
}

function planScreens(bp: Blueprint, next: boolean, tables: AppTable[], endpoints: AppEndpoint[]): AppScreen[] {
  // A page and the rows that it shows must not have the same name.
  const components = new Set(tables.map((table) => table.type.replace(/(Page|View)$/, '')).filter((name, index) => name !== tables[index].type));
  const routes = new Set<string>();
  const reads = endpoints.filter((endpoint) => endpoint.method === 'GET');
  const paths = bp.screens.map((screen) => screen.path ?? screenRoute(screen.name, tables, endpoints));
  const landing = bp.screens.findIndex((screen) => screen.name === bp.primaryLandingScreenId);
  if (landing >= 0 && !bp.screens[landing].path && !paths[landing].includes(':') && !paths.includes('/')) paths[landing] = '/';
  return bp.screens.map(({ name, icon, components: about }, index) => {
    const component = unique(toIdentifier(name, 'Screen', true), components);
    const entrance = /^(sign|log)[\s-]?(in|on)\b|^(auth\w*|welcome back)$/i.test(name.trim()) ? 'signIn' as const
      : /^(sign[\s-]?up|register|registration|create (an )?account)\b/i.test(name.trim()) ? 'signUp' as const : undefined;
    const parts = paths[index].split(/[?#]/)[0].split('/').filter(Boolean).map((part) => {
      const [, param] = /^[:{[<]+\.*([\w-]+)\]*[}\]>]*$/.exec(part) ?? [];
      return param ? `:${toIdentifier(param, 'id')}` : part.replace(/[^\w.~-]+/g, '-');
    });
    const route = unique(`/${parts.join('/')}`, routes);
    const text = `${words(name).join(' ')} ${words(icon).join(' ')}`;
    const [main] = rankEndpoints({ name, about, route }, reads, bp);
    return {
      name,
      label: name,
      about,
      component,
      file: next ? `frontend/src/components/screens/${component}View.tsx` : `frontend/src/pages/${component}Page.tsx`,
      route,
      params: parts.filter((part) => part.startsWith(':')).map((part) => part.slice(1)),
      icon: ICONS.find((item) => item.topics.test(text))?.icon ?? '',
      inNavigation: !entrance && !parts.some((part) => part.startsWith(':')) && !/^(new|create|add|edit)$/.test(parts[parts.length - 1] ?? ''),
      auth: !entrance && (/\/(new|create|add|edit)$/.test(route) || (main?.auth ?? (reads.length > 0 && reads.every((endpoint) => endpoint.auth)))),
      ...(entrance ? { entrance } : {}),
      page: { kind: 'planned' },
    };
  });
}

// ─── Plan ──────────────────────────────────────────────────

/** Whether only people who are signed in can use a page, as far as its data says that. */
function needsSignIn({ name, page: { kind, load, send, lists = [] } }: AppScreen): boolean | undefined {
  if (kind === 'planned') return undefined;
  // A start page for everyone shows what everyone may see. Other overviews are about one's own things.
  const personal = lists.some((list) => list.auth) && (lists.every((list) => list.auth) || !/\b(home|welcome|start|landing)\b/i.test(name));
  return Boolean(load?.auth || send?.auth || personal);
}

/** What a blueprint without screens gets: a page for the rows of each table. */
function screensFor(tables: AppTable[]): Blueprint['screens'] {
  const names = tables.filter((table) => table !== peopleTable(tables)).map((table) => pluralOf(words(table.name).join(' ')));
  return (names.length ? names : ['Home']).map((name) => ({ name: capital(name), icon: '', components: '' }));
}

export function planApp(blueprint: Blueprint): AppPlan {
  const tables = planTables(blueprint);
  const bp = blueprint.screens.length ? blueprint : { ...blueprint, screens: screensFor(tables) };
  const next = /next/i.test(bp.architecture.frontend);
  const all = completeEndpoints(bp, tables);
  const signingIn = planSignIn(bp, all);
  // Signing in, up and out is part of every app that needs it, so nothing has to be planned for it.
  const endpoints = all.filter((endpoint) => (endpoint.resource !== 'auth' || endpoint.self) && !isAuthPath(endpoint, SIGN_IN) && !isAuthPath(endpoint, SIGN_UP));
  const plan = { name: bp.appName, next, fastify: /fastify/i.test(bp.architecture.backend), ...signingIn, tables, endpoints, screens: planScreens(bp, next, tables, endpoints) };
  for (const [screen, page] of planPages(plan, bp)) {
    screen.page = page;
    screen.auth = Boolean(plan.accounts) && (needsSignIn(screen) ?? screen.auth);
    screen.label = labelOf(screen);
    screen.icon ||= ICON_BY_KIND[page.kind] ?? 'Layout';
  }
  // People get to the checkout from their cart.
  if (plan.screens.some(({ page }) => page.kind === 'cart')) for (const screen of plan.screens) screen.inNavigation &&= screen.page.kind !== 'checkout';
  const { screens } = plan;
  const wanted = screens.find((screen) => screen.name === bp.primaryLandingScreenId && !screen.params.length && !screen.entrance);
  const landing = screens.find((screen) => screen.route === '/')
    ?? wanted
    ?? screens.find((screen) => screen.inNavigation)
    ?? screens[0];
  return { ...plan, landing };
}
