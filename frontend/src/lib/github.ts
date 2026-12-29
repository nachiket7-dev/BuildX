import type { SignedIn } from './account';
import { ask } from './request';

/** The way to GitHub's page and back. */

/**
 * What somebody goes there for: to sign in, to connect their account, to let BuildX create
 * repositories, or to show that they are the person of this account.
 */
export type GithubErrand = 'login' | 'link' | 'repositories' | 'confirm';

export interface GithubVisit {
  errand: GithubErrand;
  /** GitHub sends this back, so an answer that belongs to another visit is noticed. */
  state: string;
  returnTo: string;
}

const SLOT = 'buildx_github';
const callbackAddress = () => `${window.location.origin}/login/callback`;

export function visitGithub(errand: GithubErrand, returnTo: string): void {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem(SLOT, JSON.stringify({ errand, state, returnTo } satisfies GithubVisit));
  const query = new URLSearchParams({
    client_id: import.meta.env.VITE_GITHUB_CLIENT_ID ?? '',
    redirect_uri: callbackAddress(),
    // Signing in needs an email address, and nothing else.
    scope: errand === 'repositories' ? 'user:email repo' : 'user:email',
    state,
  });
  window.location.assign(`https://github.com/login/oauth/authorize?${String(query).replace(/\+/g, '%20')}`);
}

/** The visit that this tab started last. */
export function openVisit(): GithubVisit | null {
  try {
    return JSON.parse(sessionStorage.getItem(SLOT) ?? 'null');
  } catch {
    return null;
  }
}

/** An answer of GitHub counts once. */
export const closeVisit = (): void => sessionStorage.removeItem(SLOT);

export interface GithubAnswer extends SignedIn {
  /** Set if a password from before stopped working. Nobody knew whether the email address was theirs. */
  passwordRemoved?: boolean;
}

/** Tells the server who came back from GitHub. */
export async function finishVisit(errand: GithubErrand, code: string): Promise<GithubAnswer> {
  const answer = await ask<GithubAnswer>(`/api/auth/github/${errand === 'login' ? 'callback' : 'link'}`, {
    method: 'POST',
    body: { code, redirect_uri: callbackAddress(), ...(errand === 'confirm' && { confirm: true }) },
  });
  // A new sign-in only comes with an account that was connected before.
  return { ...answer, ...(answer.token && { confirmed: true }) };
}
