import type { AppPlan } from './appPlan';
import { attribute, jsxText, property, quote } from './codeStrings';
import { profileColumns, type Contract } from './contract';
import { labelOf } from './pages/parts';

/**
 * How people sign in on the website of an app: with the form and the token of the app itself, with
 * Clerk, or with NextAuth. The rest of the app does not notice the difference, because all of them
 * bring the same: `useSignedIn` in lib/session.ts, `signOut` in lib/api.ts, and SignInForm.
 */

const client = (next: boolean) => (next ? "'use client';\n\n" : '');

/** The page that people sign in on: one from the blueprint, or one of our own. */
export const signInRoute = (plan: AppPlan) =>
  (plan.screens.find((screen) => screen.entrance === 'signIn') ?? plan.screens.find((screen) => screen.entrance))?.route ?? '/sign-in';

/** Whether a page only gets to know after a moment who is there. Until then, `useSignedIn` gives null. */
export const isLate = (plan: AppPlan) => plan.next || plan.accounts === 'clerk';

/** What stands on a page until then. The app's own sign-in is known as soon as the page can show anything. */
const waiting = (plan: AppPlan) => (plan.accounts === 'app' ? 'null' : '<Loading className="justify-center" />');

/** Where the website reads the key of its Clerk application. */
export const clerkSetting = (next: boolean) => (next ? 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY' : 'VITE_CLERK_PUBLISHABLE_KEY');

// ─── Who is signed in ──────────────────────────────────────

const ownSession = (next: boolean, storageKey: string): string => `${client(next)}import { useSyncExternalStore } from 'react';

const KEY = ${JSON.stringify(storageKey)};
const listeners = new Set<() => void>();
let token: string | null | undefined;

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  if (token === undefined) {
    try {
      token = window.localStorage.getItem(KEY);
    } catch {
      token = null;
    }
  }
  return token;
}

/** Remembers who is signed in, or forgets it. */
export function setToken(value: string | null): void {
  token = value;
  try {
    if (value) window.localStorage.setItem(KEY, value);
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage can be switched off. The person then stays signed in until the page is reloaded.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Whether someone is signed in${next ? ', or null while the server prepares the page' : ''}. */
export function useSignedIn(): boolean${next ? ' | null' : ''} {
  return useSyncExternalStore${next ? '<boolean | null>' : ''}(subscribe, () => getToken() !== null${next ? ', () => null' : ''});
}
`;

const clerkSession = (next: boolean): string => `${client(next)}import { getToken as askClerk, useAuth, useClerk } from '@clerk/react';

/** The publishable key of your Clerk application, from the settings in .env. Without it, nobody can sign in. */
export const CLERK_KEY: string | undefined = ${next ? 'process.env' : 'import.meta.env'}.${clerkSetting(next)};

interface Clerk { loaded: boolean; signOut(): Promise<void> }

/** Clerk itself, once its script is there. */
const clerk = () => (typeof window === 'undefined' ? undefined : (window as { Clerk?: Clerk }).Clerk);

/** Whether someone is signed in, or null until Clerk knows. */
export const useSignedIn: () => boolean | null = CLERK_KEY
  ? () => {
      const { isLoaded, isSignedIn } = useAuth();
      const { status } = useClerk();
      // Without Clerk, nobody can be signed in. The page to sign in on then says what is wrong.
      return isLoaded ? Boolean(isSignedIn) : status === 'error' ? false : null;
    }
  : () => false;

/** What the server knows the person by. With \`wait\`, Clerk first gets the time to find out who is there. */
export async function getToken(wait: boolean): Promise<string | null> {
  if (!CLERK_KEY || (!wait && !clerk()?.loaded)) return null;
  // If Clerk cannot be reached, the request goes without it.
  return askClerk().catch(() => null);
}

export async function signOut(): Promise<void> {
  await clerk()?.signOut();
}
`;

const NEXTAUTH_SESSION = `'use client';

import { useSession } from 'next-auth/react';

/** Whether someone is signed in, or null until the app knows. */
export function useSignedIn(): boolean | null {
  const { status } = useSession();
  return status === 'loading' ? null : status === 'authenticated';
}
`;

export function sessionFile(plan: AppPlan, storageKey: string): string {
  return plan.accounts === 'clerk' ? clerkSession(plan.next) : plan.accounts === 'nextauth' ? NEXTAUTH_SESSION : ownSession(plan.next, storageKey);
}

// ─── Requests ──────────────────────────────────────────────

/** The parts of lib/api.ts that depend on how people sign in. */
export function requestParts(plan: AppPlan): { imports: string; types: string[]; more: string; token?: string; ended?: string; after: string } {
  if (!plan.accounts) return { imports: '', types: [], more: '', after: '' };
  if (plan.accounts === 'clerk') {
    return {
      imports: "import { getToken } from './session';",
      types: [],
      more: ', wait = true',
      token: 'await getToken(wait)',
      after: `${plan.endpoints.some((endpoint) => !endpoint.auth) ? `
/** For what everyone may see: it does not wait until Clerk knows who is there. */
const requestNow = <T>(method: string, path: string, input?: unknown) => request<T>(method, path, input, false);
` : ''}
export { signOut } from './session';
`,
    };
  }
  if (plan.accounts === 'nextauth') {
    return {
      imports: "import { signIn as enter, signOut as leave } from 'next-auth/react';",
      types: ['SignInInput', 'SignUpInput'],
      more: '',
      after: `
async function open(account: SignInInput | SignUpInput, isNew: boolean): Promise<void> {
  const answer = await enter('credentials', { ...account, isNew, redirect: false });
  if (!answer?.ok) throw new RequestError(answer?.status ?? 0, answer?.error || 'Signing in did not work. Please try again.');
}

export const signIn = (input: SignInInput) => open(input, false);
export const signUp = (input: SignUpInput) => open(input, true);
export const signOut = () => leave({ redirect: false });
`,
    };
  }
  return {
    imports: "import { getToken, setToken } from './session';",
    types: ['AppSession', 'SignInInput', 'SignUpInput'],
    more: '',
    token: 'getToken()',
    ended: `    // The session is over: the app then asks to sign in again.
    if (response.status === 401 && token) setToken(null);
`,
    after: `
export async function signIn(input: SignInInput): Promise<void> {
  setToken((await request<AppSession>('POST', ${quote(plan.signIn!.path)}, input)).token);
}

export async function signUp(input: SignUpInput): Promise<void> {
  setToken((await request<AppSession>('POST', ${quote(plan.signUp!.path)}, input)).token);
}

export const signOut = () => setToken(null);
`,
  };
}

// ─── The page to sign in on ────────────────────────────────

const CAME_FROM = `
/** The page of this app that asked to sign in. */
function cameFrom(): string {
  const from = new URLSearchParams(window.location.search).get('from') ?? '';
  return /^\\/(?![\\\\/])/.test(from) ? from : '/';
}
`;

function ownForm(plan: AppPlan, contract: Contract): string {
  const { next } = plan;
  // Whatever may stay empty can be filled in later.
  const profile = contract.types.has('SignUpInput') ? profileColumns(plan).filter((column) => !column.nullable) : [];
  return `${client(next)}import { useState, type FormEvent } from 'react';
${next ? "import { useRouter } from 'next/navigation';" : "import { useLocation, useNavigate } from 'react-router-dom';"}
import { signIn, signUp } from '../lib/api';
import { useAction } from '../lib/hooks';
import { Button, Card, ErrorNotice, Input } from './ui';
${next ? CAME_FROM : ''}
/** The form that people sign in with, or create their account. */
export default function SignInForm({ mode = 'signIn' }: { mode?: 'signIn' | 'signUp' }) {
  const [isNew, setIsNew] = useState(mode === 'signUp');
${next ? '  const router = useRouter();' : `  const navigate = useNavigate();
  const { state } = useLocation();`}
  const enter = useAction(async (form: FormData) => {
    const text = (name: string) => String(form.get(name) ?? '').trim();
    const account = { email: text('email'), password: String(form.get('password') ?? '') };
    if (isNew) await signUp(${profile.length ? `{ ...account, ${profile.map((column) => `${property(column.name)}: text(${quote(column.name)})`).join(', ')} }` : 'account'});
    else await signIn(account);
  });
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (await enter.run(new FormData(event.currentTarget))) ${next ? 'router.replace(cameFrom())' : "navigate((state as { from?: string } | null)?.from ?? '/', { replace: true })"};
  };
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10 text-ink">
      <Card className="w-full max-w-md">
        <h1 className="font-display text-2xl font-heading tracking-heading">{isNew ? 'Create your account' : 'Sign in'}</h1>
        <p className="mt-1 text-muted">${jsxText(plan.name)}</p>
        <form onSubmit={submit} className="mt-6 space-y-4">
          {enter.error && <ErrorNotice message={enter.error} />}
${profile.map((column) => `          {isNew && <Input label=${attribute(labelOf(column.name))} name=${attribute(column.name)} required maxLength={200} />}\n`).join('')}          <Input label="Email" name="email" type="email" autoComplete="email" required />
          <Input
            label="Password"
            name="password"
            type="password"
            autoComplete={isNew ? 'new-password' : 'current-password'}
            hint={isNew ? '12 characters or more' : undefined}
            minLength={12}
            maxLength={128}
            required
          />
          <Button type="submit" loading={enter.pending} className="w-full">{isNew ? 'Create account' : 'Sign in'}</Button>
        </form>
        <Button variant="quiet" className="mt-2 w-full" onClick={() => setIsNew(!isNew)}>
          {isNew ? 'I already have an account' : 'Create a new account'}
        </Button>
      </Card>
    </main>
  );
}
`;
}

/** The forms of Clerk. The one to sign in with also creates accounts, unless there is a page for that. */
function clerkForm(plan: AppPlan): string {
  const { next } = plan;
  const signUp = plan.screens.find((screen) => screen.entrance === 'signUp');
  const both = signUp && plan.screens.some((screen) => screen.entrance === 'signIn') ? signUp : undefined;
  const redirects = 'fallbackRedirectUrl={from}';
  const signIn = `<SignIn routing="hash" ${both ? `signUpUrl=${attribute(both.route)}` : 'withSignUp'} ${redirects} signUpFallbackRedirectUrl={from} fallback={<Loading />} />`;
  const form = both ? `mode === 'signUp'
              ? <SignUp routing="hash" signInUrl=${attribute(signInRoute(plan))} ${redirects} signInFallbackRedirectUrl={from} fallback={<Loading />} />
              : ${signIn}` : signIn;
  return `${client(next)}import { ${next ? 'useEffect, ' : ''}useState } from 'react';
import { ClerkFailed, ClerkLoaded, ClerkLoading, SignIn${both ? ', SignUp' : ''} } from '@clerk/react';
${next ? '' : "import { useLocation } from 'react-router-dom';\n"}import { CLERK_KEY } from '../lib/session';
import { Card, ErrorNotice, Loading, Notice } from './ui';
${next ? CAME_FROM : ''}
/** The form of Clerk that people sign in with, or create their account${both ? '' : ': one form does both'}. */
export default function SignInForm(${both ? "{ mode = 'signIn' }" : '_props'}: { mode?: 'signIn' | 'signUp' }) {
${next ? `  const [from, setFrom] = useState<string>();
  // The browser has the address of this page only after it is drawn.
  useEffect(() => setFrom(cameFrom()), []);
` : `  const { state } = useLocation();
  // Clerk changes the address on the way, so the page that people came from is kept.
  const [from] = useState((state as { from?: string } | null)?.from ?? '/');
`}  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-canvas px-4 py-10 text-ink">
      {CLERK_KEY ? (
        <>
          <ClerkLoading><Loading /></ClerkLoading>
          <ClerkFailed><ErrorNotice message="Signing in cannot be reached right now. Please try again later." /></ClerkFailed>
          <ClerkLoaded>
            ${next ? `{from && ${both ? `(${form})` : form}}` : both ? `{${form}}` : form}
          </ClerkLoaded>
        </>
      ) : (
        <Card title="Sign in" className="w-full max-w-md">
          <Notice tone="warning">
            Nobody can sign in yet, because the key of Clerk is missing. Enter the publishable key of your Clerk application
            as ${clerkSetting(next)} in frontend/.env, then start the app again.
          </Notice>
        </Card>
      )}
    </main>
  );
}
`;
}

// ─── Around the pages ──────────────────────────────────────

/** Tells every page who is signed in. */
function accountsFile(plan: AppPlan): string {
  if (plan.accounts === 'nextauth') {
    return `'use client';

import type { ReactNode } from 'react';
import { SessionProvider } from 'next-auth/react';

/** Lets every page know who is signed in. */
export default function Accounts({ children }: { children: ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}
`;
  }
  return `${client(plan.next)}import type { ReactNode } from 'react';
import { ClerkProvider } from '@clerk/react';
import { CLERK_KEY } from '../lib/session';

/** The looks of the app, for everything that Clerk shows. */
const appearance = {
  variables: {
    colorPrimary: 'rgb(var(--accent))',
    colorPrimaryForeground: 'rgb(var(--on-accent))',
    colorBackground: 'rgb(var(--surface))',
    colorInput: 'rgb(var(--surface))',
    colorInputForeground: 'rgb(var(--ink))',
    colorForeground: 'rgb(var(--ink))',
    colorMutedForeground: 'rgb(var(--muted))',
    colorNeutral: 'rgb(var(--ink))',
    colorDanger: 'rgb(var(--bad))',
    borderRadius: 'var(--radius-control)',
  },
};

/** Lets every page know who is signed in. Without a key of Clerk, that is nobody. */
export default function Accounts({ children }: { children: ReactNode }) {
  if (!CLERK_KEY) return <>{children}</>;
  return (
    <ClerkProvider publishableKey={CLERK_KEY} signInUrl="${signInRoute(plan)}" afterSignOutUrl="/" appearance={appearance}>
      {children}
    </ClerkProvider>
  );
}
`;
}

/** The function in App.tsx that keeps a page for people who are signed in. */
export const routerGuard = (plan: AppPlan) => `
/** A page for people who are signed in. Everyone else signs in first and then comes back. */
function SignedIn({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
${isLate(plan) ? `  const signedIn = useSignedIn();
  if (signedIn === null) return ${waiting(plan)};
  return signedIn` : '  return useSignedIn()'} ? <>{children}</> : <Navigate to="${signInRoute(plan)}" replace state={{ from: pathname }} />;
}
`;

const nextGuard = (plan: AppPlan) => `'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useSignedIn } from '../lib/session';
${plan.accounts === 'app' ? '' : "import { Loading } from './ui';\n"}
/** A page for people who are signed in. Everyone else signs in first and then comes back. */
export default function SignedIn({ children }: { children: ReactNode }) {
  const signedIn = useSignedIn();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (signedIn === false) router.replace('${signInRoute(plan)}?from=' + encodeURIComponent(path));
  }, [signedIn, router, path]);
  return signedIn ? <>{children}</> : ${waiting(plan)};
}
`;

/** A link that takes the place of what only people with an account can do. */
export function signInLinkFile(plan: AppPlan): string {
  const { next } = plan;
  const late = isLate(plan) ? `  const signedIn = useSignedIn();\n` : '';
  const none = late ? '  if (signedIn === null) return null;\n' : '';
  const look = "className={buttonClass({ variant: 'secondary', size: 'sm' })}";
  return `${client(next)}import type { ReactNode } from 'react';
${next ? "import Link from 'next/link';\nimport { usePathname } from 'next/navigation';" : "import { Link, useLocation } from 'react-router-dom';"}
${late ? "import { useSignedIn } from '../lib/session';\n" : ''}import { buttonClass } from './ui';

/** Leads to signing in, and back to this page afterwards. */
export default function SignInLink({ children }: { children: ReactNode }) {
${late}${next ? '  const path = usePathname();' : '  const { pathname } = useLocation();'}
${none}  return ${next ? `<Link href={'${signInRoute(plan)}?from=' + encodeURIComponent(path)} ${look}>{children}</Link>` : `<Link to="${signInRoute(plan)}" state={{ from: pathname }} ${look}>{children}</Link>`};
}
`;
}

/** The button of the menu to sign in or out with. */
export const accountButton = (plan: AppPlan) => `
          {${isLate(plan) ? 'signedIn !== null && (' : ''}signedIn
            ? <Button variant="quiet" size="sm" onClick={signOut}><LogOutIcon className="h-4 w-4" aria-hidden="true" />Sign out</Button>
            : <Link ${plan.next ? 'href' : 'to'}="${signInRoute(plan)}" className={buttonClass({ size: 'sm' })}>Sign in</Link>${isLate(plan) ? ')' : ''}}`;

// ─── NextAuth ──────────────────────────────────────────────

const SERVER = "const SERVER = process.env.API_URL || 'http://localhost:3001';";

const nextAuthRoute = (plan: AppPlan) => `import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';

/** The server of the app, which keeps the accounts. */
${SERVER}

/** People sign in with their email and password. Other ways, such as Google, can be added to the providers. */
const handler = NextAuth({
  session: { strategy: 'jwt' },
  pages: { signIn: '${signInRoute(plan)}' },
  providers: [
    Credentials({
      credentials: { email: {}, password: {}, isNew: {} },
      async authorize(account) {
        if (!process.env.NEXTAUTH_SECRET) throw new Error('NEXTAUTH_SECRET is missing in frontend/.env.');
        const answer = await fetch(SERVER + (account?.isNew === 'true' ? ${quote(plan.signUp!.path)} : ${quote(plan.signIn!.path)}), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(account),
        }).catch(() => null);
        if (!answer) throw new Error('The server cannot be reached. Please try again later.');
        const { user, error } = await answer.json();
        if (!answer.ok) throw new Error(error);
        return user;
      },
    }),
  ],
});

export { handler as GET, handler as POST };
`;

const NEXTAUTH_PROXY = `import { getToken } from 'next-auth/jwt';
import { NextResponse, type NextRequest } from 'next/server';

/** The server of the app. */
${SERVER}

/** Passes everything under /api on to the server, and says who is signed in. */
export async function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  const session = await getToken({ req: request, raw: true });
  if (session) headers.set('Authorization', \`Bearer \${session}\`);
  const { pathname, search } = request.nextUrl;
  return NextResponse.rewrite(new URL(pathname + search, SERVER), { request: { headers } });
}

/** NextAuth answers these addresses under /api/auth itself. */
export const config = {
  matcher: ['/api/((?!auth/(?:callback|csrf|error|providers|session|signin|signout|verify-request|_log)(?:/|$)).*)'],
};
`;

// ─── All of it ─────────────────────────────────────────────

/** The files with which people sign in. */
export function accountFiles(plan: AppPlan, contract: Contract): Record<string, string> {
  if (!plan.accounts) return {};
  return {
    'frontend/src/components/SignInForm.tsx': plan.accounts === 'clerk' ? clerkForm(plan) : ownForm(plan, contract),
    ...(plan.accounts === 'app' ? {} : { 'frontend/src/components/Accounts.tsx': accountsFile(plan) }),
    ...(plan.next && plan.screens.some((screen) => screen.auth) ? { 'frontend/src/components/SignedIn.tsx': nextGuard(plan) } : {}),
    ...(plan.accounts === 'nextauth' ? {
      'frontend/src/app/api/auth/[...nextauth]/route.ts': nextAuthRoute(plan),
      'frontend/src/proxy.ts': NEXTAUTH_PROXY,
    } : {}),
  };
}
