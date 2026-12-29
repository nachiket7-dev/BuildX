import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { compileWorkspace } from '../lib/codegen/compileProject';
import { starterFiles } from '../lib/codegen/foundation';
import { coerceBlueprintInput } from '../lib/normalizeBlueprint';
import { generatedAuth } from '../lib/scaffoldRuntime';
import { NotSetUp, serverOf } from './appServer';

/** The ways in which people sign in to a generated app, and how its server finds out who they are. */

const WAYS = {
  'its own, with Vite': { frontend: 'React + Vite', auth: 'JWT tokens' },
  'its own, with Next.js': { frontend: 'Next.js', auth: 'JWT tokens' },
  'Clerk, with Vite': { frontend: 'React + Vite', auth: 'Clerk' },
  'Clerk, with Next.js': { frontend: 'Next.js', auth: 'Clerk' },
  'NextAuth, with Next.js': { frontend: 'Next.js', auth: 'NextAuth.js' },
  // NextAuth only exists for Next.js. Without it, the app signs people in itself.
  'NextAuth, with Vite': { frontend: 'React + Vite', auth: 'NextAuth.js' },
};

const appWith = (architecture: Record<string, string>, name = 'recipes') => {
  const fixture = JSON.parse(readFileSync(path.join(__dirname, `../../test/fixtures/${name}.json`), 'utf8'));
  return starterFiles(coerceBlueprintInput({ ...fixture, architecture: { ...fixture.architecture, ...architecture } }));
};
const said = (files: Record<string, string>) => compileWorkspace(files).problems.map(({ path: file, line, message }) => `${file}:${line} ${message}`);
const packagesOf = (files: Record<string, string>, half: string) => Object.keys(JSON.parse(files[`${half}/package.json`]).dependencies);

test('every way to sign in is complete, and brings only what it needs', () => {
  const found = Object.entries(WAYS).map(([way, architecture]) => {
    const files = appWith(architecture);
    assert.deepEqual(said(files), [], way);
    const code = Object.entries(files).filter(([file]) => /\.tsx?$/.test(file)).map(([, text]) => text).join('\n');
    const service = [...packagesOf(files, 'frontend'), ...packagesOf(files, 'backend')].filter((name) => /clerk|next-auth|jsonwebtoken/.test(name));
    for (const name of ['@clerk/react', '@clerk/backend', 'next-auth', 'jsonwebtoken']) assert.equal(code.includes(`'${name}`), service.includes(name), `${way}: ${name}`);
    assert.ok('frontend/src/components/SignInForm.tsx' in files, `${way}: there is a form`);
    // What the service knows about people is not kept a second time.
    assert.equal(/scrypt/.test(files['backend/src/runtime/auth.ts']), !service.includes('@clerk/backend'), `${way}: passwords`);
    assert.equal('frontend/src/proxy.ts' in files, way.startsWith('NextAuth, with Next.js'), way);
    return [way, ...service];
  });
  assert.deepEqual(found, [
    ['its own, with Vite', 'jsonwebtoken'],
    ['its own, with Next.js', 'jsonwebtoken'],
    ['Clerk, with Vite', '@clerk/react', '@clerk/backend'],
    ['Clerk, with Next.js', '@clerk/react', '@clerk/backend'],
    ['NextAuth, with Next.js', 'next-auth', 'next-auth'],
    ['NextAuth, with Vite', 'jsonwebtoken'],
  ]);
});

test('an app that nobody signs in to has none of it', () => {
  const files = starterFiles(coerceBlueprintInput({
    appName: 'Notes', architecture: { frontend: 'Next.js', auth: 'Clerk' },
    schema: [{ table: 'notes', columns: [{ name: 'id', type: 'UUID' }, { name: 'title', type: 'TEXT' }] }],
  }));
  assert.deepEqual(Object.keys(files).filter((file) => /SignIn|Accounts|SignedIn|session\.ts/.test(file)), []);
  assert.ok(!packagesOf(files, 'frontend').includes('@clerk/react'));
  assert.deepEqual(said(files), []);
});

test('the website of an app with NextAuth answers its own addresses and passes on the others', () => {
  const [, matcher] = /matcher: \['([^']+)'\]/.exec(appWith(WAYS['NextAuth, with Next.js'])['frontend/src/proxy.ts'])!;
  const passedOn = (address: string) => new RegExp(`^${matcher}$`).test(address);
  for (const own of ['callback/credentials', 'csrf', 'error', 'providers', 'session', 'signin', 'signin/google', 'signout', '_log']) assert.ok(!passedOn(`/api/auth/${own}`), own);
  for (const other of ['/api/recipes', '/api/recipes/7', '/api/auth/me', '/api/auth/login', '/api/auth/sessions', '/api/session']) assert.ok(passedOn(other), other);
});

test('whoever comes through Clerk or NextAuth has a row from then on', async () => {
  const profile = { email: 'ada@example.test', username: 'ada', name: 'Ada Lovelace', firstName: 'Ada', lastName: 'Lovelace', picture: 'https://img.example.test/ada.png' };
  for (const way of ['Clerk, with Vite', 'NextAuth, with Next.js'] as const) {
    let asked = 0;
    const { ask, rowsOf } = serverOf(appWith(WAYS[way]), { profileOf: async () => { asked++; return profile; } });
    const recipe = { title: 'Soup', prep_minutes: 20, servings: 2, difficulty: 'easy', is_public: true };
    assert.equal((await ask('POST /api/recipes', 'user_1', { body: recipe })).status, 201, way);
    assert.equal((await ask('GET /api/recipes', 'user_1')).status, 200);
    const people = rowsOf('users');
    assert.deepEqual(people.map((row) => row.id), ['user_1'], way);
    assert.ok(Object.values(people[0]).includes('ada@example.test'), `${way}: the row has the email of the account`);
    assert.equal(asked, 1, 'Clerk is asked once, not for every request');
    assert.equal((await ask('GET /api/recipes', null)).status, 200, 'visitors need no row');
    assert.equal(rowsOf('users').length, 1);
  }
});

test('a missing key is not the fault of the person who wants to sign in', async () => {
  const { ask } = serverOf(appWith(WAYS['Clerk, with Vite']), { authenticate: async () => { throw new NotSetUp('CLERK_SECRET_KEY is missing in backend/.env.'); } });
  assert.deepEqual(await ask('GET /api/meal-plans', 'user_1'), { status: 503, body: { error: 'CLERK_SECRET_KEY is missing in backend/.env.' } });
  assert.equal((await ask('GET /api/meal-plans', null)).status, 401);
  const old = serverOf(appWith(WAYS['Clerk, with Vite']), { authenticate: async () => { throw new Error('The session is over.'); } });
  assert.equal((await old.ask('GET /api/meal-plans', 'user_1')).status, 401);
  assert.equal((await old.ask('GET /api/recipes', 'user_1')).status, 200, 'what everyone may see is still there');
});

test('the server never starts to sign people in with a guessable secret', () => {
  for (const [way, architecture] of Object.entries(WAYS)) {
    const code = generatedAuth(coerceBlueprintInput({ appName: 'Notes', architecture }));
    assert.match(code, /throw new NotSetUp\(/, way);
    assert.doesNotMatch(code, /(?:SECRET|SECRET_KEY)\s*(?:\|\||\?\?)\s*['"`][^'"`]/, `${way}: no secret of its own`);
  }
});

test('packages whose types are unknown loosen the check only where they are used', () => {
  const files = appWith(WAYS['Clerk, with Vite']);
  const page = 'frontend/src/pages/FavoritesPage.tsx';
  assert.ok(page in files);
  assert.match(said({ ...files, [page]: `${files[page]}\nexport const wrong = (value) => value;\n` }).join(), /FavoritesPage\.tsx:\d+ Parameter 'value' implicitly has an 'any' type/);
  const uses = "import { useUser } from '@clerk/react';\nexport default function Mails() { const { user } = useUser(); return <p>{user.emailAddresses.map((mail) => mail.emailAddress)}</p>; }\n";
  assert.deepEqual(said({ ...files, 'frontend/src/components/Mails.tsx': uses }), []);
  assert.match(said({ ...files, 'frontend/src/components/Mails.tsx': uses.replace("'@clerk/react'", "'@clerk/other'") }).join(), /The package '@clerk\/other' is not in frontend\/package\.json/);
});

test('code for the browser in a file that Next.js runs on its server is noticed', () => {
  const files = appWith(WAYS['its own, with Next.js']);
  const about = 'frontend/src/app/about/page.tsx';
  const counter = "import { useState } from 'react';\nexport default function Counter() { const [count, setCount] = useState(0); return <button onClick={() => setCount(count + 1)}>{count}</button>; }\n";
  const page = "import Counter from '../../components/Counter';\nexport default function AboutPage() { return <Counter />; }\n";
  assert.match(said({ ...files, [about]: counter }).join('\n'), /^frontend\/src\/app\/about\/page\.tsx:1 `useState` only works in the browser\..*Start this file with 'use client'\.$/);
  assert.match(said({ ...files, 'frontend/src/components/Counter.tsx': counter, [about]: page }).join('\n'), /^frontend\/src\/components\/Counter\.tsx:1 /);
  assert.deepEqual(said({ ...files, 'frontend/src/components/Counter.tsx': counter, [about]: `'use client';\n\n${page}` }), []);
  const notFound = 'frontend/src/app/not-found.tsx';
  assert.match(said({ ...files, [notFound]: files[notFound].replace("'use client';\n", '') }).join('\n'), /`buttonClass` comes from a file that starts with 'use client'/);
  assert.match(said({ ...files, [about]: "'use client';\nexport const metadata = { title: 'About' };\nexport default function AboutPage() { return <p>Hello</p>; }\n" }).join('\n'), /cannot export metadata/);
  assert.deepEqual(said({ ...files, [about]: "import { Card } from '../../components/ui';\nexport const metadata = { title: 'About' };\nexport default async function AboutPage() { return <Card title=\"About\">{await Promise.resolve('Hello')}</Card>; }\n" }), []);
});
