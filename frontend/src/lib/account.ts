import { ask } from './request';
import type { User } from './session';

/** What people can do with their account. */

export interface SignedIn {
  user: User;
  /** A new sign-in, if there is one. */
  token?: string;
  /** Came back from GitHub a moment ago, which proves as much as the password. */
  confirmed?: boolean;
}

export const fetchAccount = (signal: AbortSignal) => ask<SignedIn>('/api/auth/me', { signal });

export const signIn = (email: string, password: string) =>
  ask<SignedIn>('/api/auth/login', { method: 'POST', body: { email, password } });

export const signUp = (name: string, email: string, password: string) =>
  ask<SignedIn>('/api/auth/signup', { method: 'POST', body: { name, email, password } });

export const requestPasswordLink = (email: string) =>
  ask('/api/account/password-reset', { method: 'POST', body: { email } });

/** Saves the password of somebody who came with such a link, and tells whose it is. */
export const savePasswordFromLink = (token: string, password: string) =>
  ask<{ email: string }>('/api/account/password-reset/confirm', { method: 'POST', body: { token, password } });

export const changePassword = (newPassword: string, password?: string) =>
  ask<SignedIn>('/api/account/password', { method: 'PUT', body: { newPassword, password } });

interface Revoked {
  user: User;
  /** Whether GitHub has confirmed that the access has ended. */
  revoked: boolean;
}

export const removeRepositoryAccess = () => ask<Revoked>('/api/account/github/repositories', { method: 'DELETE' });

export const disconnectGithub = () => ask<Revoked>('/api/account/github', { method: 'DELETE' });

export const deleteAccount = (password?: string) =>
  ask<void>('/api/account/delete', { method: 'POST', body: { password } });
