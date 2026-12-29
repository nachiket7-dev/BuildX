import bcrypt from 'bcryptjs';
import { hasPassword, type UserRow } from './db';

/** What sign-in, sign-up and the account page have in common. */

export const PASSWORD_RULE = 'Choose a password with 8 to 128 characters.';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const isNewPassword = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 8 && value.length <= 128;

export const hashPassword = (password: string): Promise<string> => bcrypt.hash(password, 10);

/** Nobody can sign in with a password to an account that has none. */
export const isPasswordOf = async (user: UserRow, password: unknown): Promise<boolean> =>
  hasPassword(user) && typeof password === 'string' && password.length <= 128 && bcrypt.compare(password, user.password);

/** An address as it is saved, or nothing if it cannot be one. */
export function emailOf(value: unknown): string | null {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

/** What the website gets to know about the person who is signed in. */
export const accountOf = (user: UserRow) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  hasPassword: hasPassword(user),
  githubLinked: Boolean(user.githubId),
  githubRepositories: Boolean(user.githubToken),
});
