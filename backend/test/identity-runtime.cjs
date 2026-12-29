// How the server of an app with NextAuth or Clerk knows who sent a request: their real packages, but no real accounts.
const assert = require('node:assert/strict');
const {createSign, generateKeyPairSync} = require('node:crypto');
const {generatedAuth} = require('../dist/lib/scaffoldRuntime');
const {appLoader, sandbox} = require('./generated-files.cjs');
const fixture = require('./fixtures/blueprint.json');
const serverWith = architecture => {
  const blueprint = {...fixture, architecture: {...fixture.architecture, ...architecture}};
  return appLoader({'backend/src/runtime/auth.ts': generatedAuth(blueprint, true)})('backend/src/runtime/auth');
};

async function withNextAuth() {
  const jwt = sandbox('next-auth/jwt');
  const {authenticate, identity, NotSetUp, profileOf} = serverWith({frontend: 'Next.js', auth: 'NextAuth'});
  process.env.NEXTAUTH_SECRET = 'synthetic-nextauth-secret-not-an-account';
  const pass = async (claims, maxAge = 300) => 'Bearer ' + await jwt.encode({token: claims, secret: process.env.NEXTAUTH_SECRET, maxAge});
  const person = await pass({sub: 'test-user', email: 'ada@example.test', name: 'Ada Lovelace'});
  assert.equal(await authenticate(person), 'test-user');
  assert.deepEqual(await profileOf(person), {email: 'ada@example.test', username: 'ada', name: 'Ada Lovelace', firstName: 'Ada', lastName: 'Lovelace', picture: ''});
  await assert.rejects(authenticate(person.slice(0, -5) + 'wrong'));
  await assert.rejects(authenticate(await pass({sub: 'test-user'}, -60)));
  await assert.rejects(authenticate(await pass({})));

  const account = {email: ' Ada@Example.test ', password: 'a-strong-test-password'};
  const signup = await identity('/signup', account);
  assert.deepEqual([signup.status, signup.body.user.email, 'token' in signup.body], [201, 'ada@example.test', false]);
  assert.equal((await identity('/signup', account)).status, 409);
  assert.equal((await identity('/login', account)).body.user.id, signup.body.user.id);
  assert.equal((await identity('/login', {...account, password: 'another-test-password'})).status, 401);
  assert.equal((await identity('/login', {...account, password: 'short'})).status, 400);

  process.env.NEXTAUTH_SECRET = 'different-secret';
  await assert.rejects(authenticate(person));
  delete process.env.NEXTAUTH_SECRET;
  await assert.rejects(authenticate(person), NotSetUp);
  await assert.rejects(identity('/login', account), NotSetUp);
}

async function withClerk() {
  const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const network = globalThis.fetch;
  const asked = [];
  // What the servers of Clerk would answer. The package takes `fetch` when it is loaded.
  globalThis.fetch = async (address, options) => {
    const {origin, pathname} = new URL(address);
    asked.push(pathname);
    assert.equal(origin, 'https://api.clerk.com');
    assert.match(new Headers(options.headers).get('authorization'), /^Bearer sk_test_/);
    const answers = {
      '/v1/jwks': {keys: [{...publicKey.export({format: 'jwk'}), kid: 'key-1', alg: 'RS256', use: 'sig'}]},
      '/v1/users/user_1': {
        object: 'user', id: 'user_1', first_name: 'Ada', last_name: 'Lovelace', username: null, image_url: 'https://img.example.test/ada.png',
        primary_email_address_id: 'mail-1', email_addresses: [{object: 'email_address', id: 'mail-1', email_address: 'ada@example.test', linked_to: []}],
        phone_numbers: [], web3_wallets: [], external_accounts: [], enterprise_accounts: [], saml_accounts: [],
      },
    };
    return new Response(JSON.stringify(answers[pathname]), {status: answers[pathname] ? 200 : 404, headers: {'Content-Type': 'application/json'}});
  };
  try {
    const {authenticate, NotSetUp, profileOf} = serverWith({auth: 'Clerk'});
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const pass = claims => {
      const now = Math.floor(Date.now() / 1000);
      const text = `${encode({alg: 'RS256', typ: 'JWT', kid: 'key-1'})}.${encode({iss: 'https://clerk.example.test', sub: 'user_1', azp: 'http://localhost:3000', iat: now, nbf: now - 10, exp: now + 60, ...claims})}`;
      return `Bearer ${text}.${createSign('RSA-SHA256').update(text).sign(privateKey, 'base64url')}`;
    };
    delete process.env.CLERK_SECRET_KEY;
    await assert.rejects(authenticate(pass()), NotSetUp);
    process.env.CLERK_SECRET_KEY = 'sk_test_synthetic';
    process.env.AUTHORIZED_PARTIES = 'http://localhost:3000';
    assert.equal(await authenticate(pass()), 'user_1');
    assert.deepEqual(await profileOf(pass()), {email: 'ada@example.test', username: 'ada', name: 'Ada Lovelace', firstName: 'Ada', lastName: 'Lovelace', picture: 'https://img.example.test/ada.png'});
    await assert.rejects(authenticate(pass({exp: 1})), 'an old session');
    await assert.rejects(authenticate(pass({azp: 'https://someone-else.example.test'})), 'the session of another website');
    await assert.rejects(authenticate(pass().slice(0, -8) + 'tampered'));
    assert.deepEqual([...new Set(asked)], ['/v1/jwks', '/v1/users/user_1']);
  } finally {
    globalThis.fetch = network;
  }
}

(async () => {
  await withNextAuth();
  await withClerk();
  console.log('PASS: real sessions of NextAuth and Clerk accepted; tampered, expired, foreign and unconfigured ones rejected; people get their name and email from them');
})().catch(error => { console.error(error); process.exitCode = 1; });
