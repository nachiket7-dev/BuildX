import { createHash } from 'crypto';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { getSessionVersion, getUserById, type UserRow } from './db';

if (!process.env.JWT_SECRET) {
  throw new Error(
    'JWT_SECRET environment variable is required. ' +
    'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
  );
}
const JWT_SECRET: string = process.env.JWT_SECRET;

export interface AuthPayload {
  userId: string;
  email: string;
  /** Came from GitHub's sign-in page a moment ago, which proves as much as a password. */
  freshFromGithub?: boolean;
}

interface SignIn {
  userId: string;
  email: string;
  /** The session version of the account. A sign-in with an older one has ended. */
  version?: number;
  viaGithub?: boolean;
}

interface PreviewTokenPayload {
  kind: 'blueprint-preview';
  blueprintId: string;
}

interface ResetTokenPayload {
  kind: 'password-reset';
  userId: string;
  /** Marks the password that is to be replaced. Once it is, the link has done its work. */
  replaces: string;
}

// Extend Express Request to include user info
declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

/** How long a sign-in from GitHub's page takes the place of the password. */
const FRESH_SECONDS = 15 * 60;
/** How long a valid sign-in counts without asking the database again. */
const TRUSTED_MS = 30_000;
const MOST_TRUSTED = 1000;
const trusted = new Map<string, { version: number; until: number }>();

const verify = (token: string): unknown => jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });

/** Whether an account still accepts sign-ins of this version. Only the database can say no. */
async function isCurrent(userId: string, version: number): Promise<boolean> {
  const known = trusted.get(userId);
  if (known?.version === version && known.until > Date.now()) return true;
  const current = await getSessionVersion(userId);
  if (current === null || current !== version) return false;
  if (trusted.size >= MOST_TRUSTED) trusted.clear();
  trusted.set(userId, { version, until: Date.now() + TRUSTED_MS });
  return true;
}

/** Makes this server look at an account again at once, after its sign-ins were ended. */
export const recheckSignIns = (userId: string): void => void trusted.delete(userId);

/**
 * Who a sign-in belongs to, or nobody if it is not valid any more.
 *
 * Preview and reset links are signed with the same secret, so a valid signature alone is
 * not proof of a sign-in. They all have a `kind`, which a sign-in never has.
 */
async function signedInAs(token: string): Promise<AuthPayload | null> {
  let payload: unknown;
  try {
    payload = verify(token);
  } catch {
    return null;
  }
  if (typeof payload !== 'object' || payload === null || 'kind' in payload) return null;
  const { userId, email, version = 0, viaGithub, iat } = payload as Record<string, unknown>;
  if (typeof userId !== 'string' || !userId || typeof email !== 'string' || typeof version !== 'number') return null;
  if (!await isCurrent(userId, version)) return null;
  const freshFromGithub = viaGithub === true && typeof iat === 'number' && Date.now() / 1000 - iat < FRESH_SECONDS;
  return { userId, email, ...(freshFromGithub && { freshFromGithub }) };
}

/**
 * Attaches who is asking. An answer 401 makes the website sign the person out, so
 * trouble with the database must not look like one.
 */
async function identify(req: Request, res: Response): Promise<boolean> {
  const token = extractToken(req);
  try {
    req.user = (token && await signedInAs(token)) || undefined;
    return true;
  } catch (error) {
    console.error('[Auth] Could not check a sign-in:', (error as Error).message);
    res.status(503).json({ error: 'Your sign-in could not be checked. Try again in a moment.' });
    return false;
  }
}

/** Only lets requests of signed-in people through. */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!await identify(req, res)) return;
  if (req.user) next();
  else res.status(401).json({ error: extractToken(req) ? 'Your session has ended. Sign in again.' : 'Sign in to continue.' });
}

/** Lets everybody through, and tells routes who is signed in. */
export async function optionalAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (await identify(req, res)) next();
}

export function generateToken({ userId, email, version = 0, viaGithub }: SignIn): string {
  return jwt.sign({ userId, email, version, ...(viaGithub && { viaGithub }) }, JWT_SECRET, { expiresIn: '7d' });
}

/** Create a short-lived, URL-safe token for opening a private preview link. */
export function generatePreviewToken(blueprintId: string): string {
  return jwt.sign({ kind: 'blueprint-preview', blueprintId } satisfies PreviewTokenPayload, JWT_SECRET, {
    expiresIn: '1h',
  });
}

export function isValidPreviewToken(token: string, blueprintId: string): boolean {
  try {
    const payload = verify(token) as Partial<PreviewTokenPayload>;
    return payload.kind === 'blueprint-preview' && payload.blueprintId === blueprintId;
  } catch {
    return false;
  }
}

const markOf = (password: string): string => createHash('sha256').update(password).digest('base64url').slice(0, 22);

/** The secret part of a link that lets somebody choose a new password. It works once, and for an hour. */
export function generateResetToken({ id, password }: Pick<UserRow, 'id' | 'password'>): string {
  return jwt.sign({ kind: 'password-reset', userId: id, replaces: markOf(password) } satisfies ResetTokenPayload, JWT_SECRET, {
    expiresIn: '1h',
  });
}

/** Whose password a link may replace. Nobody's, if it is too old or was used. */
export async function userOfResetToken(token: string): Promise<UserRow | null> {
  let payload: Partial<ResetTokenPayload>;
  try {
    payload = verify(token) as Partial<ResetTokenPayload>;
  } catch {
    return null;
  }
  if (payload.kind !== 'password-reset' || typeof payload.userId !== 'string') return null;
  const user = await getUserById(payload.userId);
  return user && markOf(user.password) === payload.replaces ? user : null;
}

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }
  return null;
}
