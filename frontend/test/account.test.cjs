// Signing in, the account, and what goes to GitHub.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require('./compile.cjs');

const h = React.createElement;

/** A storage as browsers have it: its entries are its own keys. */
function storage(entries = {}) {
  return Object.defineProperties({ ...entries }, {
    getItem: { value(key) { return Object.hasOwn(this, key) ? this[key] : null; } },
    setItem: { value(key, value) { this[key] = String(value); } },
    removeItem: { value(key) { delete this[key]; } },
  });
}

/** Runs something in a browser with these entries, whose server gives these answers. */
async function inBrowser(run, { local = {}, session = {}, answers = [] } = {}) {
  const names = ['fetch', 'localStorage', 'sessionStorage', 'window'];
  const before = Object.fromEntries(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const visited = [];
  const requests = [];
  const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  set('localStorage', storage(local));
  set('sessionStorage', storage(session));
  set('window', { location: { origin: 'https://buildx.example.test', assign: (address) => visited.push(new URL(address)) } });
  set('fetch', async (address, { method = 'GET', headers, body } = {}) => {
    requests.push({ what: `${method} ${address}`, headers, body: body && JSON.parse(body) });
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer ?? Response.json({});
  });
  try {
    return await run({ visited, requests });
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value) Object.defineProperty(globalThis, name, value);
      else delete globalThis[name];
    }
  }
}
const refused = (work) => work.then(() => assert.fail('should have failed'), (error) => error);

test('what was not sent or saved waits in the tab, but not for the next person', async () => {
  const { keepDraft, readDraft } = require('../src/lib/drafts.ts');
  const { clearSession, forgetDrafts } = require('../src/lib/session.ts');
  await inBrowser(async () => {
    assert.equal(readDraft('message_p1', ''), '');
    keepDraft('message_p1', 'Make the header blue');
    keepDraft('files_p1', { 'src/App.tsx': 'edited' });
    assert.deepEqual([readDraft('message_p1', ''), readDraft('files_p1', {}), readDraft('files_p2', {})], ['Make the header blue', { 'src/App.tsx': 'edited' }, {}]);
    // Sent, and saved.
    keepDraft('message_p1', '');
    keepDraft('files_p1', {});
    assert.deepEqual(Object.keys(sessionStorage), []);
    // Signed out, and only then a last attempt to save fails.
    keepDraft('message_p1', 'Something private');
    forgetDrafts();
    clearSession();
    keepDraft('files_p1', { 'src/App.tsx': 'private too' });
    assert.deepEqual(Object.keys(sessionStorage), []);
  }, { local: { buildx_token: 'first' } });
});

test('a lost connection is told in plain words, and anything else as it is', async () => {
  const { ask, readOn, request } = require('../src/lib/request.ts');
  const lost = () => new TypeError('Failed to fetch');
  const fails = (error) => ({ read: () => Promise.reject(error) });
  const stopped = new DOMException('The operation was aborted.', 'AbortError');
  await inBrowser(async () => {
    const unreachable = 'The server cannot be reached. Check your connection, then try again.';
    for (const work of [request('/a'), ask('/b')]) {
      const error = await refused(work);
      assert.deepEqual([error.message, error instanceof TypeError], [unreachable, true]);
    }
    assert.equal(await refused(request('/c')), stopped);
    assert.match((await refused(ask('/d'))).message, /took too long/);
    assert.equal((await refused(readOn(fails(lost())))).message, 'The connection was lost before the answer was complete. Try again.');
    assert.equal(await refused(readOn(fails(stopped))), stopped);
  }, { answers: [lost(), lost(), stopped, new DOMException('signal timed out', 'TimeoutError')] });
});

test('each request carries the sign-in, and a refused one is told once at a time', async (t) => {
  const { request } = require('../src/lib/request.ts');
  const { onSessionEnd } = require('../src/lib/session.ts');
  const no = () => new Response('{}', { status: 401 });
  let ends = 0;
  const stop = onSessionEnd(() => ends++);
  try {
    await inBrowser(async ({ requests }) => {
      await request('/api/auth/me');
      assert.deepEqual(requests[0].headers, { Authorization: 'Bearer first' });
      assert.equal(ends, 0);
      // A page asks for several things at once.
      await Promise.all([request('/a'), request('/b')]);
      assert.equal(ends, 1);
      // Somebody signed in again. An answer to the sign-in from before says nothing about the new one.
      const late = request('/c');
      localStorage.setItem('buildx_token', 'second');
      await late;
      assert.equal(ends, 1);
      await request('/d', { method: 'POST', body: '{}' });
      assert.deepEqual(requests.at(-1).headers, { 'Content-Type': 'application/json', Authorization: 'Bearer second' });
      assert.equal(ends, 2);
      // Whoever has closed the notice and tries again later gets to see it again.
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 5000 });
      await request('/e');
      assert.equal(ends, 3);
      // Without a sign-in, nothing can end.
      localStorage.removeItem('buildx_token');
      await request('/f');
      assert.deepEqual([requests.at(-1).headers, ends], [{}, 3]);
    }, { local: { buildx_token: 'first' }, answers: [Response.json({}), no(), no(), no(), no(), no(), no()] });
  } finally {
    stop();
  }
});

test('the server says in its own words why it refuses something, and otherwise we do', async () => {
  const { ask, Refusal } = require('../src/lib/request.ts');
  const says = async (answer) => (await inBrowser(() => refused(ask('/api/x')), { answers: [answer] })).message;
  assert.equal(await says(Response.json({ error: 'Too short.' }, { status: 400 })), 'Too short.');
  assert.equal(await says(Response.json({ error: 'Invalid request', details: [{ message: 'Idea is too short' }] }, { status: 400 })), 'Invalid request: Idea is too short');
  assert.match(await says(new Response('<html>Bad gateway</html>', { status: 502 })), /^The server has a problem/);
  assert.match(await says(new Response('', { status: 429 })), /^That was a lot at once/);
  assert.match(await says(new Response('', { status: 404 })), /^The server did not accept this/);
  assert.match(await says(new TypeError('Failed to fetch')), /^The server cannot be reached/);
  assert.match(await says(Object.assign(new Error('timed out'), { name: 'TimeoutError' })), /^The server took too long/);

  const refusal = await inBrowser(() => refused(ask('/api/x')), { answers: [Response.json({ error: 'Allow it first.', require_github_auth: true }, { status: 400 })] });
  assert.ok(refusal instanceof Refusal);
  assert.deepEqual([refusal.status, refusal.data.require_github_auth], [400, true]);
  assert.equal(await inBrowser(() => ask('/api/x', { method: 'DELETE' }), { answers: [new Response(null, { status: 204 })] }), undefined);
});

test('GitHub is asked for repositories only to export a project', async () => {
  const { closeVisit, finishVisit, openVisit, visitGithub } = require('../src/lib/github.ts');
  await inBrowser(async ({ visited, requests }) => {
    const scopes = {};
    for (const errand of ['login', 'link', 'confirm', 'repositories']) {
      visitGithub(errand, '/blueprint/p1?export=github');
      const { origin, pathname, searchParams } = visited.at(-1);
      assert.equal(origin + pathname, 'https://github.com/login/oauth/authorize');
      assert.equal(searchParams.get('redirect_uri'), 'https://buildx.example.test/login/callback');
      assert.match(searchParams.get('state'), /^[0-9a-f]{48}$/);
      assert.deepEqual(openVisit(), { errand, state: searchParams.get('state'), returnTo: '/blueprint/p1?export=github' });
      scopes[errand] = searchParams.get('scope');
    }
    assert.deepEqual(scopes, { login: 'user:email', link: 'user:email', confirm: 'user:email', repositories: 'user:email repo' });
    assert.equal(new Set(visited.map(({ searchParams }) => searchParams.get('state'))).size, 4);
    assert.match(visited.at(-1).search, /scope=user%3Aemail%20repo/);
    closeVisit();
    assert.equal(openVisit(), null);

    // Only somebody who has no sign-in yet gets one. A check needs the account that was connected before.
    for (const errand of ['login', 'repositories', 'confirm']) await finishVisit(errand, 'code');
    assert.deepEqual(requests.map(({ what }) => what), ['POST /api/auth/github/callback', 'POST /api/auth/github/link', 'POST /api/auth/github/link']);
    assert.deepEqual(requests.map(({ body }) => body.confirm), [undefined, undefined, true]);
  });
  const user = { id: 'u1' };
  const finished = (answer) => inBrowser(() => finishVisit('confirm', 'code'), { answers: [Response.json(answer)] });
  assert.deepEqual(await finished({ user, token: 't' }), { user, token: 't', confirmed: true });
  assert.deepEqual(await finished({ user }), { user }, 'a GitHub account that was only connected now proves nothing');
});

test('leaving forgets what belongs to the person, and nothing else', () => inBrowser(async () => {
  const { clearSession, forgetDrafts, forgetEverything, savedSession, saveSession } = require('../src/lib/session.ts');
  forgetDrafts();
  assert.deepEqual(Object.keys(sessionStorage), ['buildx_entered', 'someone-elses']);
  assert.deepEqual(Object.keys(localStorage), ['buildx_model', 'theme']);
  saveSession('token', { id: 'u1' });
  assert.deepEqual(savedSession(), { token: 'token', user: { id: 'u1' } });
  localStorage.setItem('buildx_user', '{broken');
  assert.deepEqual(savedSession(), { token: 'token', user: null });
  clearSession();
  assert.deepEqual(savedSession(), { token: null, user: null });
  forgetEverything();
  assert.deepEqual(Object.keys(localStorage), ['theme']);
}, {
  local: { buildx_model: 'fast', theme: 'dark' },
  session: { buildx_draft: 'idea', buildx_refinement_p1: 'r1', buildx_entered: '1', 'someone-elses': 'x' },
}));

// ─── The pages ─────────────────────────────────────────────

const ADA = { id: 'u1', name: 'Ada', email: 'ada@example.test', hasPassword: true, githubLinked: false, githubRepositories: false };

/** What a page shows at an address before anything was pressed. */
function show(Page, address, session = {}, state) {
  const { MemoryRouter } = require('react-router-dom');
  const { AuthContext } = require('../src/hooks/useAuth.ts');
  const { ToastProvider } = require('../src/hooks/useToast.tsx');
  const [pathname, hash = ''] = address.split('#');
  const [path, search = ''] = pathname.split('?');
  const auth = { user: null, token: null, authReady: true, sessionError: null, ended: false, confirmed: false, accept() {}, logout() {}, retrySession() {}, ...session };
  return renderToStaticMarkup(
    h(AuthContext.Provider, { value: auth },
      h(MemoryRouter, { initialEntries: [{ pathname: path, search: search && `?${search}`, hash: hash && `#${hash}`, state }] },
        h(ToastProvider, null, h(Page)))));
}
const buttons = (html) => [...html.matchAll(/<(?:button|a class="ui-button)[^>]*>(.*?)<\/(?:button|a)>/gs)].map(([, inside]) => inside.replace(/<[^>]+>/g, '').trim()).filter(Boolean);

test('the sign-in page leads to a new password, and to what BuildX keeps', () => {
  const { LoginPage } = require('../src/components/LoginPage.tsx');
  const signIn = show(LoginPage, '/login');
  assert.match(signIn, /<h1>Welcome back\.<\/h1>/);
  assert.match(signIn, /<a class="auth-forgot text-link" href="\/forgot-password"[^>]*>Forgot your password\?<\/a>/);
  assert.match(signIn, /autoComplete="current-password"/);
  assert.doesNotMatch(signIn, /minLength/, 'passwords from before can be shorter');
  const signUp = show(LoginPage, '/login?mode=signup');
  assert.match(signUp, /autoComplete="new-password"[^>]*minLength="8"|minLength="8"[^>]*autoComplete="new-password"/);
  assert.match(signUp, /href="\/privacy"/);
  assert.doesNotMatch(signUp, /Forgot your password/);

  // Whoever is signed in has nothing to do here, unless the server has ended it.
  assert.doesNotMatch(show(LoginPage, '/login', { user: ADA }), /<main/);
  assert.match(show(LoginPage, '/login', { user: ADA, ended: true }), /Your session has ended\. Sign in again to go on where you were\./);
});

test('a link from an email opens the form for a new password, and an old one says how to go on', () => {
  const { ForgotPasswordPage, ResetPasswordPage } = require('../src/components/PasswordPages.tsx');
  assert.match(show(ForgotPasswordPage, '/forgot-password', {}, { email: 'ada@example.test' }), /value="ada@example\.test"/, 'from the sign-in page');
  assert.deepEqual(buttons(show(ForgotPasswordPage, '/forgot-password')), ['Send the link', 'Continue with GitHub']);
  assert.deepEqual(buttons(show(ForgotPasswordPage, '/forgot-password', { user: ADA })), ['Send the link']);

  const form = show(ResetPasswordPage, '/reset-password#token=abc');
  assert.match(form, /<h1>Choose a new password\.<\/h1>/);
  assert.match(form, /minLength="8"/);
  const over = show(ResetPasswordPage, '/reset-password');
  assert.match(over, /This link does not work any more/);
  assert.match(over, /href="\/forgot-password"[^>]*>Get a new link/);
});

test('the account page offers what fits the account', () => {
  const { AccountPage } = require('../src/components/AccountPage.tsx');
  const page = (user, address = '/account', session = {}) => show(AccountPage, address, { user: { ...ADA, ...user }, ...session });
  assert.deepEqual(buttons(page({})), ['Change it', 'Connect GitHub', 'Read it', 'Delete account']);
  assert.deepEqual(buttons(page({ githubLinked: true, githubRepositories: true })), ['Change it', 'Disconnect', 'Remove access', 'Read it', 'Delete account']);

  // Without a password, GitHub is the only way in, so it cannot be cut off.
  const github = page({ hasPassword: false, githubLinked: true });
  assert.match(github, /You have no password/);
  assert.match(github, /<button[^>]*disabled=""[^>]*aria-describedby="account-needs-password"[^>]*>|aria-describedby="account-needs-password"[^>]*disabled=""/);
  assert.match(github, /choose a password before you disconnect it/);
  assert.match(github, /BuildX has no access\. It asks for it when you export a project to GitHub\./);

  // A new password needs the old one, or GitHub's word.
  const fields = (html) => [...html.matchAll(/<label[^>]*>([^<]+)/g)].map(([, label]) => label);
  assert.deepEqual(fields(page({}, '/account?open=password')), ['Current password', 'New password']);
  assert.match(page({}, '/account?open=password'), /Forgot your password\?/);
  assert.match(page({ githubLinked: true }, '/account?open=password'), /Confirm with GitHub instead/);
  const unproven = page({ hasPassword: false, githubLinked: true }, '/account?open=password');
  assert.deepEqual(fields(unproven), []);
  assert.match(unproven, /First show that it is you/);
  assert.doesNotMatch(unproven, /Save the password/);
  const proven = page({ hasPassword: false, githubLinked: true }, '/account?open=password', { confirmed: true });
  assert.deepEqual(fields(proven), ['New password']);
  assert.match(proven, /GitHub has confirmed that it is you/);
});

test('the privacy page names every company that gets something, and whom to ask', () => {
  const { PrivacyPage } = require('../src/components/PrivacyPage.tsx');
  const page = show(PrivacyPage, '/privacy');
  for (const name of ['Google', 'Groq', 'OpenRouter', 'Z.ai', 'GitHub', 'Brevo', 'Resend', 'Vercel', 'Render', 'esm.sh']) assert.ok(page.includes(name), name);
  for (const address of ['/account', 'https://github.com/nachiket7-dev', 'https://github.com/nachiket7-dev/BuildX/issues']) assert.ok(page.includes(`href="${address}"`), address);
});
