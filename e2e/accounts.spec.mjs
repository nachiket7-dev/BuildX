// Signing in, the account, and the way to GitHub and back. All of it runs the real routes.
import { test, expect } from '@playwright/test';

const PASSWORD = 'Password123!';
let people = 0;

/** A name that nobody has yet, at GitHub and in front of @example.com. */
const newLogin = (name) => `${name}${Date.now().toString(36)}${++people}${Math.random().toString(36).slice(2, 6)}`;

async function newAccount(request, name = 'ada') {
  const email = `${newLogin(name)}@example.com`;
  const response = await request.post('/api/auth/signup', { data: { name: 'Ada Lovelace', email, password: PASSWORD } });
  expect(response.status()).toBe(201);
  return { email, ...(await response.json()) };
}

/** Projects of this person, named "Project 1" and so on. The last one is the newest. */
async function addProjects(request, token, count, isPublic = false) {
  const response = await request.post('/e2e/projects', { data: { token, count, isPublic } });
  expect(response.ok()).toBe(true);
  return response.json();
}

async function fillSignIn(page, email, password) {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
}

async function signIn(page, email, password = PASSWORD) {
  await page.goto('/login');
  await fillSignIn(page, email, password);
  await expect(page).toHaveURL(/\/create$/);
}

const savedToken = (page) => page.evaluate(() => localStorage.getItem('buildx_token'));

/** Stands in for GitHub's page, where this person allows what BuildX asks for, or not. Lists what it was. */
async function answerAtGithub(page, login) {
  const github = { asked: [], allows: true };
  await page.route('https://github.com/login/oauth/authorize*', (route) => {
    const question = new URL(route.request().url()).searchParams;
    github.asked.push(question.get('scope'));
    const back = new URL(question.get('redirect_uri'));
    back.search = new URLSearchParams({
      ...(github.allows ? { code: `${login} ${question.get('scope')}` } : { error: 'access_denied' }),
      state: question.get('state'),
    });
    return route.fulfill({ status: 302, headers: { location: back.href } });
  });
  return github;
}

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => sessionStorage.setItem('buildx_entered', '1'));
});

test('a forgotten password is replaced through the link in the mail, which works once', async ({ page, request }) => {
  const { email, token } = await newAccount(request);
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  // It was typed already.
  await expect(page.getByLabel('Email address')).toHaveValue(email);
  await page.getByRole('button', { name: 'Send the link' }).click();
  await expect(page.getByRole('heading', { name: 'Look in your mailbox.' })).toBeVisible();

  const mails = await (await request.get('/e2e/mails', { params: { to: email } })).json();
  expect(mails).toHaveLength(1);
  const [, link] = /href="([^"]+)"/.exec(mails[0].html);
  await page.goto(link);
  await page.getByLabel('New password').fill('a-new-password');
  await page.getByRole('button', { name: 'Save the password' }).click();
  await expect(page).toHaveURL(/\/create$/);
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();

  // Whoever was signed in before is not any more, and the old password is of no use.
  const before = await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
  expect(before.status()).toBe(401);
  const old = await request.post('/api/auth/login', { data: { email, password: PASSWORD } });
  expect(old.status()).toBe(401);

  await page.goto('about:blank');
  await page.goto(link);
  await page.getByLabel('New password').fill('one-more-password');
  await page.getByRole('button', { name: 'Save the password' }).click();
  await expect(page.getByRole('heading', { name: 'This link does not work any more.' })).toBeVisible();
  const current = await request.post('/api/auth/login', { data: { email, password: 'a-new-password' } });
  expect(current.status()).toBe(200);
});

test('signing in with GitHub asks for nothing but the email address, and shows no failure on the way', async ({ page }) => {
  const github = await answerAtGithub(page, newLogin('grace'));
  github.allows = false;
  await page.goto('/login');
  await page.getByRole('button', { name: 'GitHub' }).click();
  await expect(page.getByRole('heading', { name: 'That did not work.' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('You are not signed in.');

  github.allows = true;
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.body?.innerText.includes('That did not work')) sessionStorage.setItem('showed-failure', 'yes');
    }).observe(document, { childList: true, subtree: true });
  });
  await page.getByRole('link', { name: 'Back to sign-in' }).last().click();
  await page.getByRole('button', { name: 'GitHub' }).click();
  await expect(page).toHaveURL(/\/create$/);
  expect(await page.evaluate(() => sessionStorage.getItem('showed-failure'))).toBeNull();
  expect(github.asked).toEqual(['user:email', 'user:email']);

  await page.goto('/account');
  await expect(page.getByText('You have no password')).toBeVisible();
  await expect(page.getByText('BuildX has no access.')).toBeVisible();
  // It is the only way in.
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeDisabled();
});

test('BuildX asks for access to repositories when somebody exports to GitHub, and gives it back', async ({ page, request }) => {
  const login = newLogin('linus');
  const github = await answerAtGithub(page, login);
  await page.goto('/login');
  await page.getByRole('button', { name: 'GitHub' }).click();
  await expect(page).toHaveURL(/\/create$/);
  const token = await savedToken(page);
  const [id] = await addProjects(request, token, 1);

  await page.goto(`/blueprint/${id}`);
  await page.getByRole('button', { name: /^Export/ }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Export to GitHub').click();
  await dialog.getByRole('button', { name: 'Allow it on GitHub' }).click();
  // Back from GitHub, the same dialog is open.
  await dialog.getByRole('button', { name: 'Export to GitHub' }).click();
  await expect(dialog.getByRole('link', { name: /Open repository/ })).toHaveAttribute('href', new RegExp(`^https://github\\.com/${login}/`));
  expect(github.asked).toEqual(['user:email', 'user:email repo']);

  // Whoever opens a public project does not get to know whose it is.
  await request.patch(`/api/blueprint/${id}/visibility`, { data: { is_public: true }, headers: { Authorization: `Bearer ${token}` } });
  const shared = await request.get(`/api/blueprint/${id}`);
  expect(shared.status()).toBe(200);
  expect(await shared.text()).not.toContain(login);

  await page.goto('/account');
  await page.getByRole('button', { name: 'Remove access' }).click();
  await expect(page.getByText('BuildX has no access.')).toBeVisible();
});

test('deleting an account needs the password, and leaves nothing behind', async ({ page, context, request }) => {
  const { email, token } = await newAccount(request);
  const [shared] = await addProjects(request, token, 1, true);
  await signIn(page, email);
  const second = await context.newPage();
  await second.goto('/gallery?scope=mine');
  await expect(second.getByRole('heading', { name: 'My projects' })).toBeVisible();

  await page.goto('/account');
  await page.getByRole('button', { name: 'Delete account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Current password').fill('not-my-password');
  await dialog.getByRole('button', { name: 'Delete my account' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  expect((await request.get(`/api/blueprint/${shared}`)).status()).toBe(200);

  await dialog.getByLabel('Current password').fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByRole('heading', { name: 'Your account is deleted' })).toBeVisible();
  expect((await request.get(`/api/blueprint/${shared}`)).status()).toBe(404);
  expect((await request.post('/api/auth/login', { data: { email, password: PASSWORD } })).status()).toBe(401);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('buildx')))).toEqual([]);
  // Other tabs notice it too.
  await expect(second.getByRole('button', { name: 'Account menu' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Go to the start page' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('a sign-in that ends costs neither code nor a message', async ({ page, request }) => {
  let password = PASSWORD;
  const { email, token } = await newAccount(request);
  const [id] = await addProjects(request, token, 1);
  /** Changes the password on another device, which ends all sign-ins from before. */
  const changeElsewhere = async (next) => {
    const { token: other } = await (await request.post('/api/auth/login', { data: { email, password } })).json();
    const changed = await request.put('/api/account/password', { data: { password, newPassword: next }, headers: { Authorization: `Bearer ${other}` } });
    expect(changed.status()).toBe(200);
    password = next;
  };
  const signInAgain = async () => {
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText('Your session has ended. Sign in again to go on where you were.')).toBeVisible();
    await fillSignIn(page, email, password);
    await expect(page).toHaveURL(new RegExp(`/agent/${id}$`));
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, email);
  await page.goto(`/agent/${id}`);
  await page.getByRole('radio', { name: 'Code' }).click();
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.type('// saved ');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  await changeElsewhere('second-password');
  await page.keyboard.type('and not saved');
  await expect(page.getByText('Not saved.')).toBeVisible();
  await signInAgain();
  await expect(page.getByText('Your unsaved edits are back.')).toBeVisible();
  await expect(editor).toContainText('// saved and not saved');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  await changeElsewhere('third-password');
  const message = page.getByLabel('Message the project agent');
  await message.fill('Make the header blue');
  await message.press('Enter');
  await expect(page.getByLabel('Agent response')).toContainText('Your session has ended.');
  await signInAgain();
  await expect(message).toHaveValue('Make the header blue');

  // Somebody else at the same tab finds nothing of it.
  await changeElsewhere('fourth-password');
  await page.reload();
  const next = await newAccount(request, 'next');
  await fillSignIn(page, next.email, PASSWORD);
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('header blue');
});

test('all projects can be reached, not only the newest thirty', async ({ page, request }) => {
  const { email, token } = await newAccount(request);
  await addProjects(request, token, 65);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, email);

  const sidebar = page.getByRole('complementary', { name: 'Project history' });
  await sidebar.getByRole('button', { name: 'Project 36', exact: true }).scrollIntoViewIfNeeded();
  await sidebar.getByRole('button', { name: 'Project 6', exact: true }).scrollIntoViewIfNeeded();
  await sidebar.getByRole('button', { name: 'Project 1', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Project 1', exact: true })).toBeVisible();

  await page.goto('/gallery?scope=mine');
  const cards = page.locator('.project-card');
  await expect(cards).toHaveCount(30);
  await cards.last().scrollIntoViewIfNeeded();
  await expect(cards).toHaveCount(60);
  // One page at a time: the rest waits until somebody goes on.
  await page.waitForTimeout(400);
  await expect(cards).toHaveCount(60);
  await cards.last().scrollIntoViewIfNeeded();
  await expect(cards).toHaveCount(65);
  // A search finds those too that were not loaded yet.
  await page.reload();
  await expect(cards).toHaveCount(30);
  await page.getByRole('searchbox').fill('Project 2');
  await expect(cards).toHaveCount(11);
});
