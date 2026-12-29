/**
 * Who uses an app in the preview. The preview has neither secrets nor accounts of real people, so an
 * example person is signed in from the start. They can sign out, and new accounts can be made.
 */

/** The person who looks at the preview. The example rows call them "me". */
export const PERSON = { id: 'me', email: 'alex@example.com' };
export const NAMES = { name: 'Alex Example', full_name: 'Alex Example', fullName: 'Alex Example', display_name: 'Alex', displayName: 'Alex', first_name: 'Alex', firstName: 'Alex', last_name: 'Example', lastName: 'Example', username: 'alex' };

/** What the server of the app knows someone by. */
export const tokenOf = (id: string) => `preview.${id}`;
/** What someone sends who is signed in as the example person. */
export const PASS = `Bearer ${tokenOf(PERSON.id)}`;

/** `crypto.randomUUID` only exists on pages that the browser counts as secure. */
export function randomUUID(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const text = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return text.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

// ─── In place of runtime/auth.ts ───────────────────────────

let accounts: Map<string, { id: string; password?: string }>;

const refused = (status: number, error: string) => ({ status, body: { error } });

export const auth = {
  NotSetUp: class extends Error {},
  async identity(action: string, input: unknown) {
    const { email, password } = (input ?? {}) as { email?: unknown; password?: unknown };
    if (typeof email !== 'string' || typeof password !== 'string' || !/^[^@ ]+@[^@ ]+\.[^@ ]+$/.test(email.trim()) || password.length < 12 || password.length > 128) {
      return refused(400, 'Please enter your email address and a password of 12 to 128 characters.');
    }
    const address = email.trim().toLowerCase();
    const known = accounts.get(address);
    if (action !== '/login' && known) return refused(409, 'There is already an account with this email.');
    if (action === '/login' && (!known || (known.password ?? password) !== password)) return refused(401, 'This email and password do not fit together.');
    const account = known ?? { id: randomUUID(), password };
    accounts.set(address, account);
    return { status: known ? 200 : 201, body: { token: tokenOf(account.id), user: { id: account.id, email: address } } };
  },
  async authenticate(header: string | undefined) {
    const account = [...accounts.values()].find(({ id }) => header === `Bearer ${tokenOf(id)}`);
    if (!account) throw new Error('The session is over.');
    return account.id;
  },
  async profileOf(header: string | undefined) {
    const [email] = [...accounts].find(([, { id }]) => header === `Bearer ${tokenOf(id)}`) ?? [PERSON.email];
    if (email === PERSON.email) return { email, username: NAMES.username, name: NAMES.name, firstName: NAMES.firstName, lastName: NAMES.lastName, picture: '' };
    const [name] = email.split('@');
    return { email, username: name, name, firstName: name, lastName: '', picture: '' };
  },
};

// ─── Who is signed in with Clerk or NextAuth ───────────────

export interface Someone { id: string; email: string; name?: string | null; image?: string | null }

export const EXAMPLE: Someone = { ...PERSON, name: NAMES.name };

/** Apps that sign people in themselves keep this on their own. */
let current: Someone | null;
const listeners = new Set<() => void>();

export const whoIsIn = () => current;

export function letIn(someone: Someone | null): void {
  current = someone;
  listeners.forEach((listener) => listener());
}

export function watchWhoIsIn(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Only the example person has an account, and they are signed in. */
export function forgetPeople(): void {
  accounts = new Map([[PERSON.email, { id: PERSON.id }]]);
  letIn(EXAMPLE);
}

forgetPeople();
