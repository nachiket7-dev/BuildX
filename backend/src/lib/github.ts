/** Signing in with GitHub, and the access to repositories that a person can give and take back. */

/** Its message is meant for the person who is signing in. */
export class GithubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface GithubAccount {
  id: string;
  name: string;
  /** The addresses that GitHub has checked, the best one first. */
  emails: string[];
  token: string;
  /** Whether the token may create repositories and change them. */
  repositories: boolean;
}

interface EmailEntry { email: string; primary: boolean; verified: boolean }

const NO_ANSWER = 'GitHub is not answering at the moment. Try again in a minute.';

/** Whether the permissions of a token, as GitHub lists them, include private repositories. */
export const allowsRepositories = (scopes: string | null | undefined): boolean =>
  (scopes ?? '').split(/[\s,]+/).includes('repo');

async function ask(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      headers: { Accept: 'application/json', 'User-Agent': 'BuildX-App', ...init.headers },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new GithubError(NO_ANSWER, 502);
  }
}

/** The page that GitHub sends people back to. It has to be one of this website. */
function checkedReturnAddress(address: unknown): string | undefined {
  if (address === undefined || address === null || address === '') return undefined;
  const refused = new GithubError('GitHub sent you back to an address that does not belong to this website.', 400);
  if (typeof address !== 'string' || address.length > 500) throw refused;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw refused;
  }
  const isDevelopment = process.env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  const known = [
    ...(process.env.ALLOWED_ORIGINS || 'http://localhost:5173').split(','),
    process.env.FRONTEND_URL ?? '',
    process.env.NODE_ENV === 'production' ? 'https://my-buildx.vercel.app' : '',
  ].map((origin) => origin.trim().replace(/\/+$/, ''));
  if (url.pathname !== '/login/callback' || !(isDevelopment || known.includes(url.origin))) throw refused;
  return address;
}

/** Who has just come back from GitHub's sign-in page with this code. */
export async function githubAccountOf(code: string, returnAddress: unknown): Promise<GithubAccount> {
  const redirect_uri = checkedReturnAddress(returnAddress);
  const { GITHUB_CLIENT_ID: client_id, GITHUB_CLIENT_SECRET: client_secret } = process.env;
  if (!client_id || !client_secret) {
    console.error('[GitHub] GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET is missing');
    throw new GithubError('Signing in with GitHub is not set up on this server.', 503);
  }

  const exchange = await ask('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id, client_secret, code, redirect_uri }),
  });
  if (!exchange.ok) throw new GithubError(NO_ANSWER, 502);
  const { access_token: token, scope, error } = await exchange.json() as { access_token?: string; scope?: string; error?: string };
  if (!token) {
    console.warn('[GitHub] No token for a sign-in:', error);
    throw new GithubError('This sign-in with GitHub has expired. Please start it again.', 400);
  }

  const headers = { Authorization: `Bearer ${token}` };
  const [profile, addresses] = await Promise.all([
    ask('https://api.github.com/user', { headers }),
    ask('https://api.github.com/user/emails', { headers }),
  ]);
  if (!profile.ok) throw new GithubError(NO_ANSWER, 502);
  const { id, login, name, email } = await profile.json() as { id: number; login: string; name?: string | null; email?: string | null };
  const entries = addresses.ok ? await addresses.json() as EmailEntry[] : [];
  const isShown = (entry: EmailEntry) => entry.email.toLowerCase() === email?.toLowerCase();
  const emails = entries
    .filter((entry) => entry.verified)
    .sort((a, b) => Number(isShown(b)) - Number(isShown(a)) || Number(b.primary) - Number(a.primary))
    .map((entry) => entry.email.toLowerCase().trim());
  return { id: String(id), name: name || login, emails, token, repositories: allowsRepositories(scope) };
}

/**
 * Takes back everything that a person has allowed BuildX to do on GitHub. They can allow it again at
 * any time. Returns whether GitHub has confirmed it, which it also does for a key that had ended before.
 */
export async function revokeGithubAccess(token: string): Promise<boolean> {
  const { GITHUB_CLIENT_ID: id, GITHUB_CLIENT_SECRET: secret } = process.env;
  if (!id || !secret) return false;
  try {
    const { status } = await ask(`https://api.github.com/applications/${encodeURIComponent(id)}/grant`, {
      method: 'DELETE',
      headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: token }),
    });
    return status === 204 || status === 404 || status === 422;
  } catch {
    return false;
  }
}
