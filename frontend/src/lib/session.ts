/** The sign-in that this browser keeps, and what else it remembers about somebody's projects. */

export interface User {
  id: string;
  name: string;
  email: string;
  /** These come from the server, so they are missing until it has answered. */
  hasPassword?: boolean;
  githubLinked?: boolean;
  /** Whether BuildX may create repositories, and change them. */
  githubRepositories?: boolean;
}

export interface Session {
  token: string | null;
  user: User | null;
}

export const TOKEN_KEY = 'buildx_token';
const USER_KEY = 'buildx_user';

export const savedToken = (): string | null => localStorage.getItem(TOKEN_KEY);

export function savedSession(): Session {
  const token = savedToken();
  try {
    return { token, user: token ? JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') : null };
  } catch {
    return { token, user: null };
  }
}

export function saveSession(token: string, user: User): void {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  // The token comes last: other tabs take over both as soon as they see it.
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearSession(): void {
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(TOKEN_KEY);
}

const forget = (storage: Storage) => {
  for (const key of Object.keys(storage)) if (key.startsWith('buildx') && key !== 'buildx_entered') storage.removeItem(key);
};

/** Drafts and chats of this tab, which are nothing for the next person at this computer. */
export const forgetDrafts = (): void => forget(sessionStorage);

/** For somebody who has deleted their account. */
export function forgetEverything(): void {
  forget(sessionStorage);
  forget(localStorage);
}

const listeners = new Set<() => void>();
const AT_ONCE_MS = 2000;
let told = { token: '', at: 0 };

export function onSessionEnd(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Tells the app that the server refuses a sign-in. Once for requests at the same time, and not for a sign-in that was replaced meanwhile. */
export function sessionEnded(token: string): void {
  if (token !== savedToken() || (token === told.token && Date.now() - told.at < AT_ONCE_MS)) return;
  told = { token, at: Date.now() };
  listeners.forEach((listener) => listener());
}
