import { createElement, useLayoutEffect, type ComponentType, type ReactElement, type ReactNode } from 'react';
import * as reactRouter from 'react-router-dom';

/**
 * React Router for a page without an address bar. The frame keeps the current address in memory and
 * puts the whole app inside a router, so that links also work in projects that bring none. The app's
 * own router is therefore already there.
 */
const { MemoryRouter, createMemoryRouter, createPath, RouterProvider, UNSAFE_LocationContext, useLocation, useNavigate } = reactRouter;

const alreadyThere = ({ children }: { children?: ReactNode }) => children;

/** For a router of its own inside the one around the app, which React Router otherwise refuses. */
const separate = <Props extends object>(Router: ComponentType<Props>) => (props: Props) =>
  createElement(UNSAFE_LocationContext.Provider, { value: null as never }, createElement(Router, props));

type Place = Pick<reactRouter.Location, 'pathname' | 'search' | 'hash'> & { state?: unknown };
const START: Place = { pathname: '/', search: '', hash: '' };

/** Where the person is in the app. A changed file starts the app again, and it goes on from here. */
let place = START;
let navigate: reactRouter.NavigateFunction | undefined;
/** The router that the project made itself, if it did. It then knows the way, and not the one around the app. */
let ownRouter: ReturnType<typeof createMemoryRouter> | undefined;

let tell: (address: string) => void = () => {};
/** Calls this with the address of every page that the person comes to. */
export const onMove = (listener: (address: string) => void) => { tell = listener; };

function moveTo(next: Place): void {
  place = next;
  tell(createPath(next));
}

const routerInMemory: typeof createMemoryRouter = (routes, options) => {
  const router = createMemoryRouter(routes, { ...options, initialEntries: [place] });
  ownRouter = router;
  navigate = ((to: never, how: never) => router.navigate(to, how)) as reactRouter.NavigateFunction;
  router.subscribe(({ location }) => moveTo(location));
  return router;
};

export const router = {
  ...reactRouter,
  BrowserRouter: alreadyThere,
  HashRouter: alreadyThere,
  MemoryRouter: separate(MemoryRouter),
  RouterProvider: separate(RouterProvider),
  createBrowserRouter: routerInMemory,
  createHashRouter: routerInMemory,
};

function Watcher() {
  const location = useLocation();
  const go = useNavigate();
  if (!ownRouter) navigate = go;
  useLayoutEffect(() => { if (!ownRouter) moveTo(location); }, [location]);
  return null;
}

export const withAddress = (app: ReactElement): ReactElement =>
  createElement(MemoryRouter, { initialEntries: [place] }, createElement(Watcher), app);

/** Lets the app start on its first page the next time. */
export const forgetPlace = () => { place = START; };

/** Before the files of the project run (again): the router that they made is gone with them. */
export const forgetRouter = () => { ownRouter = undefined; };

// ─── In place of window.location and window.history ────────

/** What the app gets as its own address, for example to make links that people can share. */
const ORIGIN = 'https://your-app.example';

/** The part of an address that belongs to the app, or null when it leads out of it. */
export function insideApp(address: string): string | null {
  const url = new URL(address, ORIGIN + createPath(place));
  return url.origin === ORIGIN ? createPath(url) : null;
}

/** Goes to another page from outside of a component. Pages of others open in a new tab. */
export function goTo(address: string, options?: reactRouter.NavigateOptions): void {
  const inside = insideApp(address);
  if (inside === null) {
    window.open(address, '_blank', 'noopener');
    return;
  }
  // Code that reads the address right after this gets the new one, before the page has changed.
  place = { ...START, ...reactRouter.parsePath(inside) };
  navigate?.(inside, options);
}

let restart = () => {};
/** What `location.reload()` does. */
export const onReload = (action: () => void) => { restart = action; };

const site = new URL(ORIGIN);
export const appLocation = {
  get pathname() { return place.pathname; },
  get search() { return place.search; },
  get hash() { return place.hash; },
  get href() { return ORIGIN + createPath(place); },
  set href(address: string) { goTo(address); },
  origin: site.origin,
  protocol: site.protocol,
  host: site.host,
  hostname: site.hostname,
  port: site.port,
  assign: (address: string) => goTo(address),
  replace: (address: string) => goTo(address, { replace: true }),
  reload: () => restart(),
  toString: () => ORIGIN + createPath(place),
};

export const appHistory = {
  length: 1,
  get state() { return place.state; },
  back: () => navigate?.(-1),
  forward: () => navigate?.(1),
  go: (steps = 0) => navigate?.(steps),
  pushState: (state: unknown, _title: string, address?: string | URL | null) => { if (address) goTo(String(address), { state }); },
  replaceState: (state: unknown, _title: string, address?: string | URL | null) => { if (address) goTo(String(address), { state, replace: true }); },
};

/** Plain links and forms would load BuildX inside the preview, because the frame has no address of its own. */
export function followPlainLinks(): void {
  document.addEventListener('click', (event) => {
    const link = (event.target as Element).closest('a');
    const href = link?.getAttribute('href');
    if (event.defaultPrevented || !href || link!.hasAttribute('download') || /^(?!https?:)[a-z][\w+.-]*:/i.test(href)) return;
    if (link!.target && insideApp(href) === null) return;
    event.preventDefault();
    if (href.startsWith('#')) document.getElementById(href.slice(1))?.scrollIntoView({ behavior: 'smooth' });
    else goTo(href);
  });
  document.addEventListener('submit', (event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const address = form.getAttribute('action');
    if (address && form.method === 'get') goTo(`${address}?${new URLSearchParams(new FormData(form) as never)}`);
  });
}
