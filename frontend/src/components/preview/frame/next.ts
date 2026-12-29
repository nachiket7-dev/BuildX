import {
  createContext, createElement, forwardRef, lazy, Suspense, useContext, useMemo,
  type ComponentType, type CSSProperties, type ImgHTMLAttributes, type ReactElement, type ReactNode,
} from 'react';
import { Link, useLocation, useNavigate, useParams, useRoutes, type LinkProps } from 'react-router-dom';
import { goTo } from './router';

/** The parts of Next.js that apps use, on top of the router of the preview. */

const asModule = (content: Record<string, unknown>) => ({ __esModule: true, ...content });

// ─── Links and addresses ───────────────────────────────────

type Href = string | { pathname?: string; query?: Record<string, string>; hash?: string };

const addressOf = (href: Href) =>
  typeof href === 'string' ? href : { pathname: href.pathname, search: href.query && `?${new URLSearchParams(href.query)}`, hash: href.hash };

type NextLinkProps = Omit<LinkProps, 'to'> & { href: Href; scroll?: boolean; prefetch?: boolean; passHref?: boolean; legacyBehavior?: boolean };

const NextLink = forwardRef<HTMLAnchorElement, NextLinkProps>(({ href, scroll: _scroll, prefetch: _prefetch, passHref: _passHref, legacyBehavior: _legacy, ...props }, ref) =>
  createElement(Link, { ...props, ref, to: addressOf(href) }));
NextLink.displayName = 'Link';

/** Leaves the page that is being drawn: it never finishes, and the next one takes its place. */
function leaveFor(address: string): never {
  setTimeout(() => goTo(address, { replace: true }));
  throw new Promise(() => {});
}

/** The name of the last part of an address like /docs/[...path], which stands for any number of parts. */
const RestName = createContext<string | undefined>(undefined);

function useNextParams(): Record<string, string | string[]> {
  const params = useParams();
  const rest = useContext(RestName);
  return useMemo(() => {
    const { '*': parts, ...others } = params as Record<string, string>;
    return rest ? { ...others, [rest]: parts ? parts.split('/') : [] } : others;
  }, [params, rest]);
}

function useSearchParams(): URLSearchParams {
  const { search } = useLocation();
  return useMemo(() => new URLSearchParams(search), [search]);
}

const navigation = {
  useRouter() {
    const navigate = useNavigate();
    return useMemo(() => ({
      push: (href: string) => navigate(href),
      replace: (href: string) => navigate(href, { replace: true }),
      back: () => navigate(-1),
      forward: () => navigate(1),
      refresh() {},
      prefetch() {},
    }), [navigate]);
  },
  usePathname: () => useLocation().pathname,
  useSearchParams,
  useParams: useNextParams,
  redirect: leaveFor,
  permanentRedirect: leaveFor,
  notFound: () => leaveFor('/_not-found'),
};

// ─── Pictures, fonts and code that comes later ─────────────

type NextImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & { src: string | { src: string }; fill?: boolean; priority?: boolean; quality?: number; placeholder?: string; blurDataURL?: string; unoptimized?: boolean; loader?: unknown };

const NextImage = forwardRef<HTMLImageElement, NextImageProps>(
  ({ src, fill, style, priority: _priority, quality: _quality, placeholder: _placeholder, blurDataURL: _blur, unoptimized: _unoptimized, loader: _loader, ...props }, ref) => {
    const whole: CSSProperties = fill ? { position: 'absolute', inset: 0, width: '100%', height: '100%' } : {};
    return createElement('img', { ...props, ref, src: typeof src === 'string' ? src : src?.src, style: { ...whole, ...style } });
  },
);
NextImage.displayName = 'Image';

/** Every font of `next/font/google` is a function with the name of the font. The page loads it from Google. */
const googleFonts = new Proxy({} as Record<string, unknown>, {
  get(_, name) {
    if (typeof name !== 'string' || name === 'default') return undefined;
    if (name === '__esModule') return true;
    return ({ variable = '' }: { variable?: string } = {}) => {
      const family = name.replace(/_/g, ' ');
      const id = `font-${name.toLowerCase()}`;
      if (!document.getElementById(id)) {
        const href = `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, '+')}:wght@400;500;600;700&display=swap`;
        const className = `.${id}{font-family:"${family}",sans-serif}${variable ? `.${id}-variable{${variable}:"${family}"}` : ''}`;
        document.head.append(
          Object.assign(document.createElement('link'), { id, rel: 'stylesheet', href }),
          Object.assign(document.createElement('style'), { textContent: className }),
        );
      }
      return { className: id, variable: `${id}-variable`, style: { fontFamily: `"${family}", sans-serif` } };
    };
  },
});

type Loader = () => Promise<ComponentType<object> | { default: ComponentType<object> }>;

function dynamic(source: Loader | { loader: Loader }, { loading: Loading }: { loading?: ComponentType } = {}) {
  const loader = typeof source === 'function' ? source : source.loader;
  const Later = lazy(async () => {
    const loaded = await loader();
    return 'default' in loaded ? loaded : { default: loaded };
  });
  return (props: object) => createElement(Suspense, { fallback: Loading ? createElement(Loading) : null }, createElement(Later, props));
}

const nothing = () => null;
/** Requests have neither cookies nor headers here. */
const noValues = async () => ({ get: () => undefined, getAll: () => [], has: () => false, set() {}, delete() {} });

export const nextModules: Record<string, unknown> = {
  'next/link': asModule({ default: NextLink }),
  'next/navigation': navigation,
  'next/image': asModule({ default: NextImage }),
  'next/dynamic': asModule({ default: dynamic }),
  'next/font/google': googleFonts,
  'next/font/local': asModule({ default: () => ({ className: '', variable: '', style: {} }) }),
  'next/head': asModule({ default: nothing }),
  'next/script': asModule({ default: nothing }),
  'next/headers': { cookies: noValues, headers: noValues },
  'next/cache': { revalidatePath() {}, revalidateTag() {}, unstable_cache: (load: unknown) => load, unstable_noStore() {} },
};

// ─── Pages ─────────────────────────────────────────────────

type Files = Record<string, string>;
type Load = (path: string) => { default?: ComponentType<{ children?: ReactNode }> };

const PAGE = /^((?:src\/)?app\/)(?:.+\/)?page\.[jt]sx?$/;

/** Every page of a Next.js app, without those that are only shown inside of others. */
export const pagesOf = (files: Files): string[] => Object.keys(files).filter((path) => PAGE.test(path) && !/\/(?:@|\(\.+\))/.test(path));

export const isNextApp = (files: Files): boolean => pagesOf(files).length > 0;

const foldersOf = (file: string, app: string) => file.slice(app.length).split('/').slice(0, -1);

/** "src/app/(shop)/products/[id]/page.tsx" is the page at "/products/:id". */
const routeOf = (folders: string[]) =>
  `/${folders
    .filter((part) => !/^\(.*\)$/.test(part))
    .map((part) => (/^\[\[?\.\.\./.test(part) ? '*' : part.replace(/^\[(.+)\]$/, ':$1')))
    .join('/')}`;

/** Newer versions of Next give these values to a page as a promise, and older ones as they are. This is both. */
const promised = <Values extends object>(value: Values) =>
  Object.assign(Promise.resolve(value), { ...value, status: 'fulfilled' as const, value });

function PageWithAddress({ page }: { page: ComponentType<object> }) {
  const params = useNextParams();
  const search = useSearchParams();
  const props = useMemo(() => ({ params: promised(params), searchParams: promised(Object.fromEntries(search)) }), [params, search]);
  return createElement(page, props);
}

/** The whole app from its folders, as Next puts it together: every page inside the layouts around it. */
export function nextApp(files: Files, load: Load): ComponentType {
  const pages = pagesOf(files);
  const app = PAGE.exec(pages[0])?.[1] ?? 'src/app/';
  const fileIn = (folders: string[], name: string) =>
    ['tsx', 'jsx', 'js'].map((ending) => [app.slice(0, -1), ...folders, `${name}.${ending}`].join('/')).find((path) => path in files);

  const inLayouts = (file: string): ReactElement => {
    const page = load(file).default;
    if (!page) throw new Error(`${file} has no component to show. Add "export default" to it.`);
    const folders = foldersOf(file, app);
    const rest = /^\[\[?\.\.\.(.+?)\]/.exec(folders.at(-1) ?? '')?.[1];
    const shown = createElement(Suspense, { fallback: null }, createElement(PageWithAddress, { page }));
    return [...folders.keys(), folders.length].reverse().reduce<ReactElement>((inner, depth) => {
      const layout = fileIn(folders.slice(0, depth), 'layout');
      const Layout = layout && load(layout).default;
      return Layout ? createElement(Layout, null, inner) : inner;
    }, rest ? createElement(RestName.Provider, { value: rest }, shown) : shown);
  };

  const missing = fileIn([], 'not-found');
  const routes = [
    ...pages.map((file) => ({ path: routeOf(foldersOf(file, app)), element: inLayouts(file) })),
    { path: '*', element: missing ? inLayouts(missing) : 'This page does not exist.' },
  ];
  return function NextApp() {
    return useRoutes(routes);
  };
}
