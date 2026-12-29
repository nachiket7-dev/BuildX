import type { Blueprint } from "./types";

/** Who signs people in: a service, or the app itself with email and password. NextAuth only works with Next.js. */
export function signInBy({ architecture: { auth, frontend } }: Blueprint): "clerk" | "nextauth" | "app" {
  return /clerk/i.test(auth) ? "clerk" : /next-?auth|auth\.js/i.test(auth) && /next/i.test(frontend) ? "nextauth" : "app";
}

const NOT_SET_UP = `/** Nobody can sign in as long as a setting is missing. */
export class NotSetUp extends Error {}
`;

const missing = (name: string) => `
function secret(): string {
  if (!process.env.${name}) throw new NotSetUp('${name} is missing in backend/.env.');
  return process.env.${name};
}
`;

/** How each of them says who sent a request: a function that reads the pass of a signed-in person. */
const CLAIMS = {
  app: `
function secret(): string {
  const value = process.env.JWT_SECRET ?? '';
  if (value.length < 32) throw new NotSetUp('JWT_SECRET in backend/.env needs at least 32 characters.');
  return value;
}

const signedFor = () => ({ issuer: process.env.JWT_ISSUER || 'buildx-app', audience: process.env.JWT_AUDIENCE || 'buildx-api' });

async function claimsOf(token: string) {
  const claims = jwt.verify(token, secret(), { algorithms: ['HS256'], ...signedFor() });
  return typeof claims === 'string' ? null : claims;
}
`,
  clerk: `${missing("CLERK_SECRET_KEY")}
async function claimsOf(token: string) {
  return verifyToken(token, { secretKey: secret(), authorizedParties: (process.env.AUTHORIZED_PARTIES || '').split(',').filter(Boolean) });
}
`,
  nextauth: `${missing("NEXTAUTH_SECRET")}
async function claimsOf(token: string) {
  return decode({ token, secret: secret() });
}
`,
};

const AUTHENTICATE = `
const tokenOf = (header = '') => /^Bearer ([^ ]+)$/i.exec(header)?.[1] ?? '';

/** Finds out who sent a request, by its header "Authorization". */
export async function authenticate(header: string | undefined): Promise<string> {
  const claims = await claimsOf(tokenOf(header));
  if (!claims?.sub || typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) {
    throw new Error('The session is over.');
  }
  return claims.sub;
}
`;

/** Emails and passwords that the app keeps itself. With NextAuth, the website makes the pass. */
const passwords = (token: string) => `
const hashOf = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, (error, key) => (error ? reject(error) : resolve(key))));

/** Signs someone in with email and password, or creates their account. */
export async function identity(action: '/login' | '/signup', input: unknown) {
  const { email: address, password } = (input ?? {}) as { email?: unknown; password?: unknown };
  const email = typeof address === 'string' ? address.trim().toLowerCase() : '';
  if (!/^[^@ ]+@[^@ ]+\\.[^@ ]+$/.test(email) || typeof password !== 'string' || password.length < 12 || password.length > 128) {
    return { status: 400, body: { error: 'Please enter your email address and a password of 12 to 128 characters.' } };
  }
  ${token ? 'const key = secret();' : "secret(); // Without it, nobody would be recognised after signing in."}
  const id = createHash('sha256').update(email).digest('hex');
  try {
    if (action === '/signup') {
      const salt = randomBytes(16).toString('hex');
      await storage.insert('_identity', 'private', { id, email, salt, hash: (await hashOf(password, salt)).toString('hex') });
    } else {
      const account = (await storage.list('_identity', 'private', id))[0];
      // Without an account, this takes just as long. Nobody can find out that way who has one.
      const actual = await hashOf(password, account?.salt ?? 'nobody');
      const expected = Buffer.from(account?.hash ?? '', 'hex');
      if (expected.length !== actual.length || !timingSafeEqual(actual, expected)) {
        return { status: 401, body: { error: 'This email and password do not fit together.' } };
      }
    }
  } catch (error) {
    const { code } = error as { code?: string | number };
    if (code === '23505' || code === 11000) return { status: 409, body: { error: 'There is already an account with this email.' } };
    console.error(error);
    return { status: 503, body: { error: 'Signing in does not work right now. Please try again later.' } };
  }
  return { status: action === '/login' ? 200 : 201, body: { ${token}user: { id, email } } };
}
`;

const PROFILE = `
/** What is known about someone who comes for the first time. */
export interface Profile { email: string; username: string; name: string; firstName: string; lastName: string; picture: string }
`;

const PROFILE_OF = {
  clerk: `${PROFILE}
export async function profileOf(header: string | undefined): Promise<Profile> {
  const user = await createClerkClient({ secretKey: secret() }).users.getUser(await authenticate(header));
  const email = user.primaryEmailAddress?.emailAddress ?? '';
  const username = user.username ?? email.split('@')[0];
  return { email, username, name: user.fullName ?? username, firstName: user.firstName ?? '', lastName: user.lastName ?? '', picture: user.imageUrl };
}
`,
  nextauth: `${PROFILE}
export async function profileOf(header: string | undefined): Promise<Profile> {
  const claims = await claimsOf(tokenOf(header));
  const email = claims?.email ?? '';
  const username = email.split('@')[0];
  const name = claims?.name ?? username;
  const [firstName, ...others] = name.split(' ');
  return { email, username, name, firstName, lastName: others.join(' '), picture: claims?.picture ?? '' };
}
`,
};

/** The file of a server that knows who is signed in. `people` says that the app keeps something about each of them. */
export function generatedAuth(bp: Blueprint, people = false): string {
  const by = signInBy(bp);
  const imports = {
    app: `import { createHash, randomBytes, scrypt, timingSafeEqual } from 'crypto';
import jwt from 'jsonwebtoken';
import * as storage from './repository';
`,
    clerk: `import { ${people ? "createClerkClient, " : ""}verifyToken } from '@clerk/backend';
`,
    nextauth: `import { createHash, randomBytes, scrypt, timingSafeEqual } from 'crypto';
import { decode } from 'next-auth/jwt';
import * as storage from './repository';
`,
  };
  return `${imports[by]}
${NOT_SET_UP}${CLAIMS[by]}${AUTHENTICATE}${by === "clerk" ? "" : passwords(by === "app" ? "token: jwt.sign({}, key, { subject: id, expiresIn: '7d', ...signedFor() }), " : "")}${people && by !== "app" ? PROFILE_OF[by] : ""}`;
}

export function generatedRepository(bp: Blueprint): string {
  if (bp.architecture.database.toLowerCase().includes("mongo"))
    return `import mongoose from 'mongoose';
const schema = new mongoose.Schema({ resource: String, owner: String, id: String, data: mongoose.Schema.Types.Mixed }, { versionKey: false });
schema.index({ resource: 1, owner: 1, id: 1 }, { unique: true });
const RecordModel = mongoose.model('BuildXRecord', schema);
let ready: Promise<unknown> | undefined;
async function connect() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  ready ||= mongoose.connect(process.env.DATABASE_URL).then(() => RecordModel.init()).catch(error => { ready = undefined; throw error; });
  await ready;
}
export async function list(resource: string, owner: string | null, id?: string) { await connect(); return (await RecordModel.find({ resource, ...(owner === null ? {} : { owner }), ...(id ? { id } : {}) }).limit(100).lean()).map(row => row.data); }
export async function insert(resource: string, owner: string, data: Record<string, unknown>) { await connect(); await RecordModel.create({ resource, owner, id: String(data.id), data }); return data; }
export async function update(resource: string, owner: string, id: string, data: Record<string, unknown>) {
  await connect(); const fields = Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'id').map(([key,value]) => ['data.' + key,value]));
  const row = await RecordModel.findOneAndUpdate({ resource, owner, id }, { $set: fields }, { returnDocument: 'after' }).lean(); return row?.data;
}
export async function remove(resource: string, owner: string, id: string) { await connect(); return (await RecordModel.findOneAndDelete({ resource, owner, id }).lean())?.data; }
`;
  return `import { Pool } from 'pg';
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let ready: Promise<unknown> | undefined;
async function connect() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  ready ||= pool.query('CREATE TABLE IF NOT EXISTS buildx_records (resource TEXT NOT NULL, owner TEXT NOT NULL, id TEXT NOT NULL, data JSONB NOT NULL, PRIMARY KEY(resource,owner,id))').catch(error => { ready = undefined; throw error; });
  await ready;
}
export async function list(resource: string, owner: string | null, id?: string) { await connect(); return (await pool.query('SELECT data FROM buildx_records WHERE resource=$1 AND ($2::text IS NULL OR owner=$2) AND ($3::text IS NULL OR id=$3) ORDER BY id LIMIT 100', [resource,owner,id || null])).rows.map(row => row.data); }
export async function insert(resource: string, owner: string, data: Record<string, unknown>) { await connect(); await pool.query('INSERT INTO buildx_records(resource,owner,id,data) VALUES($1,$2,$3,$4)', [resource,owner,data.id,JSON.stringify(data)]); return data; }
export async function update(resource: string, owner: string, id: string, data: Record<string, unknown>) { await connect(); return (await pool.query('UPDATE buildx_records SET data=data || $4::jsonb WHERE resource=$1 AND owner=$2 AND id=$3 RETURNING data', [resource,owner,id,JSON.stringify({ ...data,id })])).rows[0]?.data; }
export async function remove(resource: string, owner: string, id: string) { await connect(); return (await pool.query('DELETE FROM buildx_records WHERE resource=$1 AND owner=$2 AND id=$3 RETURNING data', [resource,owner,id])).rows[0]?.data; }
`;
}
