import { cloneElement, createElement as h, Fragment, isValidElement, useEffect, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { missingModule } from './libraries';
import { EXAMPLE, letIn, NAMES, tokenOf, watchWhoIsIn, whoIsIn, type Someone } from './people';
import { goTo } from './router';

/**
 * Clerk and NextAuth in the preview. Both need keys that only the owner of the app has, so here the
 * example person comes and goes instead. What an app asks these packages works the same way.
 */

const useWhoIsIn = () => useSyncExternalStore(watchWhoIsIn, whoIsIn, whoIsIn);

// ─── Clerk ─────────────────────────────────────────────────

const NAME = EXAMPLE.name!;
const mail = { id: 'email', emailAddress: EXAMPLE.email, verification: { status: 'verified' } };
const user = {
  id: EXAMPLE.id, firstName: NAMES.firstName, lastName: NAMES.lastName, fullName: NAME, username: NAMES.username,
  imageUrl: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#94a3b8"/><text x="32" y="34" font-family="sans-serif" font-size="28" fill="#fff" text-anchor="middle" dominant-baseline="middle">A</text></svg>')}`,
  hasImage: false, primaryEmailAddress: mail, emailAddresses: [mail], primaryPhoneNumber: null, phoneNumbers: [], externalAccounts: [],
  publicMetadata: {}, unsafeMetadata: {}, createdAt: new Date(), updatedAt: new Date(), lastSignInAt: new Date(),
  update: async () => user, reload: async () => user,
};

/** Where Clerk sends people, as the app says around everything else. */
const places = { signInUrl: '/sign-in', afterSignOutUrl: '/' };

const getToken = async () => (whoIsIn() ? tokenOf(EXAMPLE.id) : null);
const askToSignIn = async () => goTo(places.signInUrl);

async function signOut(options?: { redirectUrl?: string }): Promise<void> {
  letIn(null);
  goTo(options?.redirectUrl ?? places.afterSignOutUrl);
}

const session = { id: 'session', status: 'active', user, getToken };
const clerk = {
  loaded: true, status: 'ready', signOut, getToken,
  openSignIn: askToSignIn, openSignUp: askToSignIn, redirectToSignIn: askToSignIn, redirectToSignUp: askToSignIn,
  get user() { return whoIsIn() && user; },
  get session() { return whoIsIn() && session; },
};

/** What an app finds as `window.Clerk` once the script of Clerk is there. */
export const giveClerk = () => { (window as { Clerk?: unknown }).Clerk = clerk; };

const useIsIn = () => Boolean(useWhoIsIn());

interface Targets { forceRedirectUrl?: string; fallbackRedirectUrl?: string; signUpFallbackRedirectUrl?: string; afterSignInUrl?: string; redirectUrl?: string }

function enter({ forceRedirectUrl, fallbackRedirectUrl, afterSignInUrl, redirectUrl }: Targets): void {
  letIn(EXAMPLE);
  goTo(forceRedirectUrl ?? fallbackRedirectUrl ?? afterSignInUrl ?? redirectUrl ?? '/', { replace: true });
}

const colour = (name: string, other: string) => `rgb(var(--${name}, ${other}))`;
const SHEET: CSSProperties = { boxSizing: 'border-box', width: '100%', maxWidth: 400, padding: 32, border: `1px solid ${colour('line', '228 228 231')}`, borderRadius: 12, background: colour('surface', '255 255 255'), color: colour('ink', '24 24 27'), textAlign: 'center', lineHeight: 1.5 };
const BUTTON: CSSProperties = { width: '100%', marginTop: 24, padding: '10px 16px', border: 0, borderRadius: 8, background: colour('accent', '24 24 27'), color: colour('on-accent', '255 255 255'), font: 'inherit', fontWeight: 600, cursor: 'pointer' };

/** The form of Clerk comes from its servers. This is in its place. */
const form = (title: string) => function Form(targets: Targets) {
  return h('div', { style: SHEET },
    h('h1', { style: { margin: 0, fontSize: 20, fontWeight: 700 } }, title),
    h('p', { style: { margin: '8px 0 0', fontSize: 14, opacity: 0.75 } }, `Clerk’s own form appears here in the finished app. In the preview, you are ${NAME}.`),
    h('button', { type: 'button', style: BUTTON, onClick: () => enter(targets) }, `Continue as ${NAME}`));
};

type WithChildren = { children?: ReactNode };

/** A button that the app draws itself, or one with this text. */
const button = (text: string, act: (props: Targets) => void) => function ClerkButton({ children, ...props }: Targets & WithChildren) {
  const child = (isValidElement(children) ? children : h('button', { type: 'button' }, children ?? text)) as ReactElement<{ onClick?: (event: MouseEvent) => void }>;
  return cloneElement(child, { onClick: (event) => { child.props.onClick?.(event); act(props); } });
};

const during = (isShown: (isIn: boolean) => boolean) => ({ children, fallback }: WithChildren & { fallback?: ReactNode }) =>
  h(Fragment, null, isShown(useIsIn()) ? children : fallback);

function AskToSignIn() {
  useEffect(() => { void askToSignIn(); }, []);
  return null;
}

const clerkReact = Object.assign(missingModule('Clerk', 'This part of Clerk only appears in the finished app.'), {
  ClerkProvider({ children, signInUrl = '/sign-in', afterSignOutUrl = '/' }: WithChildren & Partial<typeof places>) {
    Object.assign(places, { signInUrl, afterSignOutUrl });
    return h(Fragment, null, children);
  },
  useAuth() {
    const isSignedIn = useIsIn();
    return { isLoaded: true, isSignedIn, userId: isSignedIn ? user.id : null, sessionId: isSignedIn ? session.id : null, getToken, signOut, has: () => isSignedIn };
  },
  useUser() {
    const isSignedIn = useIsIn();
    return { isLoaded: true, isSignedIn, user: isSignedIn ? user : null };
  },
  useSession() {
    const isSignedIn = useIsIn();
    return { isLoaded: true, isSignedIn, session: isSignedIn ? session : null };
  },
  useClerk() {
    useIsIn();
    return clerk;
  },
  getToken,
  SignIn: form('Sign in'),
  SignUp: form('Create your account'),
  SignInButton: button('Sign in', enter),
  SignUpButton: button('Sign up', enter),
  SignOutButton: button('Sign out', signOut),
  UserButton: Object.assign(() => (useIsIn() ? h('button', { type: 'button', title: `Sign out ${NAME}`, onClick: () => signOut(), style: { width: 32, height: 32, padding: 0, border: 0, borderRadius: 999, overflow: 'hidden', cursor: 'pointer' } },
    h('img', { src: user.imageUrl, alt: NAME, width: 32, height: 32 })) : null), { MenuItems: () => null, Action: () => null, Link: () => null }),
  Show: ({ when, ...props }: WithChildren & { when?: unknown }) => h(when === 'signed-out' ? clerkReact.SignedOut : clerkReact.SignedIn, props),
  SignedIn: during((isIn) => isIn),
  SignedOut: during((isIn) => !isIn),
  Protect: during((isIn) => isIn),
  ClerkLoaded: during(() => true),
  ClerkLoading: during(() => false),
  ClerkFailed: during(() => false),
  ClerkDegraded: during(() => false),
  RedirectToSignIn: AskToSignIn,
  RedirectToSignUp: AskToSignIn,
});

// ─── NextAuth ──────────────────────────────────────────────

interface Provider { id?: string; authorize?: (values: Record<string, string>) => Promise<Someone | null> }
interface Settings { providers?: Provider[]; pages?: { signIn?: string } }

let load = (): Settings => ({});

/** The app says itself how it checks people, in its file with the settings of NextAuth. */
export function readSettings(files: Record<string, string>, open: (path: string) => Record<string, Settings>): void {
  const path = Object.keys(files).find((name) => /\/\[\.\.\.nextauth\](?:\/route)?\.[jt]s$/.test(name));
  load = () => (path ? open(path).GET ?? open(path).default ?? {} : {});
}

const sessionOf = (person: Someone | null) =>
  person && { user: { id: person.id, name: person.name ?? null, email: person.email, image: person.image ?? null }, expires: new Date(Date.now() + 30 * 86_400_000).toISOString() };

interface EnterOptions extends Record<string, unknown> { redirect?: boolean; callbackUrl?: string }

async function signInWith(id?: string, { redirect = true, callbackUrl, ...values }: EnterOptions = {}) {
  const { providers, pages } = load();
  const check = providers?.find((provider) => provider.id === id)?.authorize;
  if (!id && pages?.signIn) return goTo(pages.signIn);
  let person: Someone | null = EXAMPLE;
  let error: string | undefined;
  try {
    // NextAuth sends everything as text.
    if (check) person = await check(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)])));
    if (!person) error = 'CredentialsSignin';
  } catch (problem) {
    error = (problem as Error).message;
  }
  if (person && !error) {
    letIn(person);
    if (redirect) goTo(callbackUrl ?? '/');
  } else if (redirect) goTo(`${pages?.signIn ?? '/'}?${new URLSearchParams({ error: error! })}`);
  return { ok: !error, error, status: error ? 401 : 200, url: error ? null : callbackUrl ?? '/' };
}

const nextAuthReact = {
  __esModule: true,
  SessionProvider: ({ children }: WithChildren) => h(Fragment, null, children),
  useSession({ required = false, onUnauthenticated }: { required?: boolean; onUnauthenticated?: () => void } = {}) {
    const person = useWhoIsIn();
    const isMissing = required && !person;
    useEffect(() => { if (isMissing) void (onUnauthenticated ?? signInWith)(); }, [isMissing, onUnauthenticated]);
    return { data: sessionOf(person), status: person ? 'authenticated' : required ? 'loading' : 'unauthenticated', update: async () => sessionOf(whoIsIn()) };
  },
  getSession: async () => sessionOf(whoIsIn()),
  getCsrfToken: async () => 'preview',
  getProviders: async () => Object.fromEntries((load().providers ?? []).map(({ id = '' }) => [id, { id, name: id }])),
  signIn: signInWith,
  async signOut({ redirect = true, callbackUrl = '/' }: EnterOptions = {}) {
    letIn(null);
    if (redirect) goTo(callbackUrl);
    return { url: callbackUrl };
  },
};

const settings = (given: Settings) => given;

export const signInModules: Record<string, unknown> = {
  '@clerk/react': clerkReact,
  '@clerk/clerk-react': clerkReact,
  '@clerk/nextjs': clerkReact,
  'next-auth': { __esModule: true, default: settings, getServerSession: nextAuthReact.getSession },
  'next-auth/react': nextAuthReact,
  'next-auth/providers/credentials': { __esModule: true, default: (options: Provider) => ({ id: 'credentials', name: 'Credentials', type: 'credentials', ...options }) },
};
