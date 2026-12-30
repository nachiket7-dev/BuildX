import { test, expect } from '@playwright/test';

const READY_MESSAGE = /is ready — explore tabs/i;

async function signIn(page, request) {
  const res = await request.post('/api/auth/signup', {
    data: {
      name: 'E2E UI User',
      email: `e2e-ui-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
      password: 'Password123!',
    },
  });
  expect(res.status()).toBe(201);
  const { token, user } = await res.json();
  // What signing in leaves behind. Without the person, the page would be built twice.
  await page.addInitScript(([tok, person]) => {
    window.localStorage.setItem('buildx_token', tok);
    window.localStorage.setItem('buildx_user', JSON.stringify(person));
    window.sessionStorage.setItem('buildx_entered', '1');
  }, [token, user]);
}

async function generateBlueprint(page) {
  await page.goto('/create');
  await describeIdea(page);
}

async function describeIdea(page) {
  await page.fill('#project-idea', 'Build a team habit and task tracker with daily check-ins.');
  await page.getByRole('button', { name: /Generate blueprint/i }).click();
  await page.getByRole('button', { name: /Skip and generate/i }).click();
}

test('built CSS keeps the header blur and the 404 page keeps its header', async ({ page }) => {
  await page.goto('/not-a-real-page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'BuildX home' })).toBeVisible();
  const blur = await page
    .locator('.marketing-header')
    .evaluate((el) => getComputedStyle(el).backdropFilter);
  expect(blur).toContain('blur');
});

test('Export is only offered for a blueprint that exists', async ({ page, request }) => {
  await signIn(page, request);
  await page.goto('/blueprint/does-not-exist');
  await expect(page.getByRole('heading', { name: 'Unable to open blueprint' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Export/ })).toHaveCount(0);
});

test('blueprint tabs stay reachable and reopening a project does not announce it again', async ({
  page,
  request,
}) => {
  await signIn(page, request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await generateBlueprint(page);
  await expect(page.getByText(READY_MESSAGE)).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/blueprint\/.+/);
  await expect(page.getByRole('button', { name: /^Export/ })).toBeVisible();

  // The export dialog is loaded on demand; it must stay long enough to animate closed.
  await page.getByRole('button', { name: /^Export/ }).click();
  await expect(page.getByRole('dialog', { name: /^Export/ })).toBeVisible();
  await page.evaluate(() => {
    document.addEventListener('animationstart', (event) => {
      if (event.animationName === 'dialog-exit') window.dialogAnimatedClosed = true;
    }, true);
  });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => window.dialogAnimatedClosed)).toBe(true);

  const tabs = page.getByRole('tablist', { name: 'Blueprint sections' });
  const effort = tabs.getByRole('tab', { name: /Effort/ });
  const inside = () =>
    effort.evaluate((tab) => {
      const list = tab.parentElement.getBoundingClientRect();
      return tab.getBoundingClientRect().right <= list.right + 1;
    });
  expect(await inside()).toBe(true);

  // Narrow bars show an edge fade, then bring the chosen tab into view.
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(tabs).toHaveAttribute('data-more-end', '');
  await effort.click();
  await expect.poll(inside).toBe(true);
  await expect(tabs).not.toHaveAttribute('data-more-end', '');

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Audit Tasks' })).toBeVisible();
  await page.waitForTimeout(600);
  await expect(page.getByText(READY_MESSAGE)).toHaveCount(0);
});

test('landing header keeps its menu button on screen on small phones', async ({ page }) => {
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Open navigation' });
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  }
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: /Sign in/i })).toBeVisible();
});

test('studio keeps two columns and a clickable model menu on small laptops', async ({
  page,
  request,
}) => {
  await signIn(page, request);
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto('/create');
  const columns = await page
    .locator('.studio-intro')
    .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(columns).toBe(2);
  await page.getByRole('button', { name: /Select AI model/ }).click();
  await expect(page.getByRole('menu')).toBeVisible();
});

test('menus animate closed, quick actions open at once, and the page stays usable', async ({
  page,
  request,
}) => {
  await signIn(page, request);
  await page.goto('/create');
  await page.evaluate(() => {
    window.startedAnimations = [];
    document.addEventListener(
      'animationstart',
      (event) => window.startedAnimations.push(event.animationName),
      true,
    );
  });
  const started = () => page.evaluate(() => window.startedAnimations);

  await page.getByRole('button', { name: /account/i }).first().click();
  await expect.poll(started).toContain('popover-enter');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  expect(await started()).toContain('popover-exit');

  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog', { name: 'Quick actions' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await started()).not.toContain('dialog-enter');
  await page.locator('#project-idea').click();
  await expect(page.locator('#project-idea')).toBeFocused();
});

test('header buttons and database views stay in place with long names and small phones', async ({ page, request }) => {
  await signIn(page, request);
  await generateBlueprint(page);
  await expect(page.getByRole('button', { name: /^Export/ })).toBeVisible({ timeout: 20_000 });
  for (const width of [768, 1023, 1024, 1100, 1279, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const spill = await page.locator('.app-header').evaluate((header) => {
      header.querySelector('.app-header-context__title').textContent =
        'Enterprise Inventory Forecasting Platform';
      return Math.max(
        ...[...header.querySelectorAll('a, button')].map((el) => el.getBoundingClientRect().right),
      ) - window.innerWidth;
    });
    expect(spill, `at ${width}px`).toBeLessThanOrEqual(0);
  }

  // The database view switcher keeps every option inside its box on phones.
  await page.getByRole('tab', { name: /^Database/ }).click();
  const views = page.getByRole('radiogroup', { name: 'Schema view mode' });
  for (const width of [320, 375, 430]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() => views.evaluate((el) => el.scrollWidth - el.clientWidth), { message: `at ${width}px` })
      .toBeLessThanOrEqual(0);
  }
});

const sse = (...events) =>
  events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');

/** Open the current blueprint as one saved before plans existed. */
async function reopenWithoutPlan(page) {
  await page.route(/\/api\/blueprint\/[^/]+$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    for (const key of ['userStories', 'tasks', 'assumptions', 'openQuestions']) delete body.data?.[key];
    await route.fulfill({ response, json: body });
  });
  await page.reload();
  await page.getByRole('tab', { name: /^Plan/ }).click();
}

test('the Plan tab works for older projects and Regenerate always reports how it ended', async ({
  page,
  request,
}) => {
  await signIn(page, request);
  await page.setViewportSize({ width: 1280, height: 900 });
  await generateBlueprint(page);
  await expect(page.getByRole('button', { name: /^Export/ })).toBeVisible({ timeout: 20_000 });
  await reopenWithoutPlan(page);

  // An older project still gets an ordered plan, clearly marked as worked out from the blueprint.
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByRole('heading', { name: /Build steps/ })).toBeVisible();
  await expect(panel.getByText(/worked out from this project/i)).toBeVisible();
  await expect(panel.getByText('table: items').first()).toBeVisible();

  // A connection that closes before saving must say so, and stay on screen.
  let reply = sse(['progress', { percent: 40 }]);
  await page.route('**/api/blueprint/regenerate-stream', (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: reply }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByRole('button', { name: /Regenerate blueprint/ }).click();
  const alert = page.getByRole('alert').filter({ hasText: /before the new version was saved/i });
  await expect(alert).toBeVisible();
  const header = await page.locator('.app-header').boundingBox();
  await expect.poll(async () => (await alert.boundingBox()).y).toBeGreaterThan(header.y + header.height);
  await page.waitForTimeout(5000);
  await expect(alert).toBeVisible();

  // Retrying with a good answer clears the message and fills the plan in.
  const id = page.url().split('/').pop();
  const saved = await page.evaluate(async (blueprintId) => {
    const token = localStorage.getItem('buildx_token');
    const res = await fetch(`/api/blueprint/${blueprintId}`, { headers: { Authorization: `Bearer ${token}` } });
    return (await res.json()).data;
  }, id);
  reply = sse(
    ['complete', {
      ...saved,
      userStories: [{ id: 'US-1', asA: 'team member', iWant: 'review tasks', acceptanceCriteria: [] }],
      tasks: [{ id: 'T-1', title: 'Create the items table', dependencies: [], estimatedHours: 3 }],
    }],
    ['saved', { id }],
  );
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByText('Create the items table')).toBeVisible();
  await expect(panel.getByText(/worked out from this project/i)).toHaveCount(0);
  await expect(alert).toHaveCount(0);
});

const scriptModel = (request, behaviour = {}) => request.post('/e2e/model', { data: behaviour });

/** The saved project as the server has it. */
const savedProject = (page, path) =>
  page.evaluate(async (address) => {
    const res = await fetch(address, { headers: { Authorization: `Bearer ${localStorage.getItem('buildx_token')}` } });
    return (await res.json()).data;
  }, path);

/** The preview has its own copies of what a generated app needs, so it works without public addresses. */
const withoutInternet = (page) =>
  page.route(/^https:\/\//, (route) =>
    route.fulfill({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: '' }));

test('Generate app code says why it failed, and its result waits until it is reviewed', async ({
  page,
  request,
}) => {
  await signIn(page, request);
  await generateBlueprint(page);
  const status = page.getByRole('region', { name: 'Code generation' });
  const generate = page.getByRole('button', { name: 'Generate app code' });
  await expect(generate).toBeVisible({ timeout: 20_000 });
  const id = page.url().split('/').pop();
  const itemsPage = async () => {
    const { files } = await savedProject(page, `/api/blueprints/${id}/vfs`);
    return files.find((file) => file.path === 'frontend/src/pages/ItemsPage.tsx')?.content;
  };

  await scriptModel(request, { failure: '429 Quota exceeded for requests per day. Please retry in 9h.' });
  await generate.click();
  await expect(status).toContainText('The first of them can go on in about 9 hours. The basis of your app is saved in your project.');

  // The first result goes straight into the empty workspace.
  await scriptModel(request);
  await status.getByRole('button', { name: 'Continue' }).click();
  await expect(status.getByText('Your app code is ready')).toBeVisible({ timeout: 20_000 });
  expect(await itemsPage()).toContain('Our items');

  // A later one never overwrites the workspace, and is still there after a reload.
  await scriptModel(request, { title: 'A second version' });
  await generate.click();
  await expect(status.getByText(/generated files? ready to review/)).toBeVisible({ timeout: 20_000 });
  expect(await itemsPage()).toContain('Our items');
  await page.reload();
  await status.getByRole('link', { name: 'Review files' }).click();
  await page.getByRole('button', { name: /^Accept/ }).click();
  await expect.poll(itemsPage).toContain('A second version');
});

test('a generated app shows its progress and then works in the preview, with example data', async ({ page, request }) => {
  await withoutInternet(page);
  await signIn(page, request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await generateBlueprint(page);
  await scriptModel(request, { delayMs: 700 });
  await page.getByRole('button', { name: 'Generate app code' }).click();
  const status = page.getByRole('region', { name: 'Code generation' });
  await expect(status).toContainText(/[12] of 3 files/);
  await expect(status.getByText('Your app code is ready')).toBeVisible({ timeout: 20_000 });
  await scriptModel(request);

  await status.getByRole('link', { name: 'Open workspace' }).click();
  const app = page.frameLocator('iframe').first();
  await expect(app.getByRole('heading', { name: 'Our items' })).toBeVisible({ timeout: 20_000 });
  await expect(app.getByRole('listitem').filter({ hasText: 'Water the plants' })).toBeVisible();
  // This page never says why something could not be saved, so the app does.
  await app.getByRole('button', { name: 'Add' }).click();
  await expect(app.getByRole('alert')).toContainText('Title');
  await app.getByLabel('Title').fill('Buy soil');
  await app.getByRole('button', { name: 'Add' }).click();
  await expect(app.getByRole('listitem').filter({ hasText: 'Buy soil' })).toBeVisible();
});

test('a new project works in the preview before any code is generated, and so does its shared link', async ({ page, request, browser }) => {
  await withoutInternet(page);
  await signIn(page, request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await generateBlueprint(page);
  await page.getByRole('link', { name: /Open workspace/i }).click();
  const id = page.url().split('/').pop();
  const app = page.frameLocator('iframe').first();
  await expect(app.getByRole('heading', { name: 'Items', exact: true })).toBeVisible({ timeout: 20_000 });

  // The form, the server of the app, and the list work together.
  await app.getByRole('button', { name: 'Add item' }).click();
  await app.getByLabel(/^Title/).fill('Repot the fern');
  await app.getByRole('button', { name: 'Save' }).click();
  await expect(app.getByText('Repot the fern')).toBeVisible();

  // Without an account, people can look, but have to sign in to add something.
  await app.getByRole('button', { name: 'Open menu' }).click();
  await app.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(app.getByRole('button', { name: 'Add item' })).toHaveCount(0);

  const link = await page.evaluate(async (address) => {
    const res = await fetch(address, { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('buildx_token')}` } });
    return (await res.json()).data.path;
  }, `/api/blueprint/${id}/preview/link`);
  const guest = await browser.newPage();
  await withoutInternet(guest);
  await guest.goto(new URL(link, page.url()).href);
  const shared = guest.frameLocator('iframe').first();
  await expect(shared.getByRole('heading', { name: 'Items', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(shared.getByText('Repot the fern')).toHaveCount(0);
  await guest.close();
});

test('an app from an earlier version of BuildX is rebuilt, but only saved after a review', async ({ page, request }) => {
  await withoutInternet(page);
  await signIn(page, request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await generateBlueprint(page);
  await expect(page.getByRole('button', { name: 'Generate app code' })).toBeVisible({ timeout: 20_000 });
  const id = page.url().split('/').pop();
  const old = { path: 'frontend/src/App.tsx', content: 'export default function App() {\n  return <h1>The old page</h1>;\n}\n' };
  await page.evaluate(async ([address, body]) => {
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('buildx_token')}` };
    await fetch(address, { method: 'PUT', headers, body: JSON.stringify(body) });
  }, [`/api/blueprints/${id}/vfs/file`, old]);
  const saved = async () => (await savedProject(page, `/api/blueprints/${id}/vfs`)).files.find((file) => file.path === old.path).content;

  await page.goto(`/agent/${id}`);
  const app = page.frameLocator('iframe').first();
  await expect(app.getByRole('heading', { name: 'The old page' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Rebuild the app' }).click();
  await expect(app.getByRole('heading', { name: 'Items', exact: true })).toBeVisible({ timeout: 20_000 });
  expect(await saved()).toBe(old.content);
  await page.getByRole('status').getByRole('button', { name: 'Accept all' }).click();
  await expect.poll(saved).not.toBe(old.content);
  await expect(page.getByRole('button', { name: 'Rebuild the app' })).toHaveCount(0);
  await expect(app.getByRole('heading', { name: 'Items', exact: true })).toBeVisible();
});

test('a refinement can be stopped, and then changes nothing', async ({ page, request }) => {
  await signIn(page, request);
  await generateBlueprint(page);
  await expect(page.getByRole('button', { name: /^Export/ })).toBeVisible({ timeout: 20_000 });
  const id = page.url().split('/').pop();
  const features = async () => (await savedProject(page, `/api/blueprint/${id}`)).features.core;
  const before = await features();
  const chat = page.locator('.refine-chat');
  const ask = async (text) => {
    await page.locator('#blueprint-refinement-input').fill(text);
    await page.keyboard.press('Enter');
  };

  await scriptModel(request, { delayMs: 300 });
  await ask('Add a waiting list');
  await chat.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(chat.getByText('Stopped. Your blueprint was not changed.')).toBeVisible();
  await page.waitForTimeout(2500);
  expect(await features()).toEqual(before);

  await scriptModel(request);
  const redrawn = page.waitForResponse((answer) => answer.url().endsWith(`/api/blueprint/${id}/pictures`));
  await ask('Add a waiting list');
  await expect(chat.getByText(/has been applied/)).toBeVisible({ timeout: 20_000 });
  expect((await redrawn).ok(), 'the pictures follow a change').toBe(true);
  expect(await features()).toEqual([...before, 'Waiting list from the scripted model']);
});

test('the workspace chat keeps an early message, goes on after a deletion, and never replaces a newer edit', async ({
  page,
  request,
}) => {
  await signIn(page, request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await generateBlueprint(page);
  let finishLoading;
  const loaded = new Promise((resolve) => { finishLoading = resolve; });
  await page.route('**/api/auth/chat/**', async (route) => {
    await loaded;
    await route.continue();
  });
  await page.getByRole('link', { name: /Open workspace/i }).click();
  const id = page.url().split('/').pop();
  const unused = 'frontend/postcss.config.js';
  const unusedInTree = page.locator('.workspace-files').getByText('postcss.config.js', { exact: true });
  const paths = async () => (await savedProject(page, `/api/blueprints/${id}/vfs`)).files.map((file) => file.path);
  const input = page.getByLabel('Message the project agent');

  await scriptModel(request, { deletes: unused });
  await input.fill('Remove the PostCSS configuration');
  await input.press('Enter');
  await expect(page.getByText(/Your project is still loading/)).toBeVisible();
  await expect(input).toHaveValue('Remove the PostCSS configuration');
  await page.getByRole('radio', { name: 'Code', exact: true }).click();
  finishLoading();
  await expect(unusedInTree).toBeVisible();
  await input.press('Enter');

  await expect(page.getByText('This file will be deleted')).toBeVisible({ timeout: 20_000 });
  expect(await paths()).toContain(unused);
  await page.getByRole('button', { name: /Delete file/ }).click();
  await expect.poll(paths).not.toContain(unused);
  await expect(unusedInTree).toHaveCount(0);
  await page.getByLabel('Modified files').getByRole('button', { name: 'postcss.config.js' }).click();
  await expect(page.getByText('postcss.config.js is not in your project any more.')).toBeVisible();

  await scriptModel(request);
  await input.fill('Change the start page');
  await input.press('Enter');
  const accept = page.getByRole('button', { name: /^Accept/ });
  await expect(accept).toBeVisible({ timeout: 20_000 });

  // The same file is edited in another tab before the change is accepted.
  const edited = { path: 'frontend/src/App.tsx', content: '// Edited in another tab\n' };
  const saved = await page.evaluate(async ([address, body]) => {
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('buildx_token')}` };
    return (await fetch(address, { method: 'PUT', headers, body: JSON.stringify(body) })).status;
  }, [`/api/blueprints/${id}/vfs/file`, edited]);
  expect(saved).toBe(200);
  await accept.click();
  await expect(page.getByText(/The files changed in the meantime, so this was not saved/)).toBeVisible();
  const { files } = await savedProject(page, `/api/blueprints/${id}/vfs`);
  expect(files.find((file) => file.path === edited.path).content).toBe(edited.content);
});

test('a project shows its content at once, and the workspace starts with the running app', async ({ page, request }) => {
  await withoutInternet(page);
  await signIn(page, request);
  await page.setViewportSize({ width: 1280, height: 720 });
  await generateBlueprint(page);
  await expect(page.getByRole('button', { name: /^Export/ })).toBeVisible({ timeout: 20_000 });
  const box = (locator) => locator.boundingBox();
  const ask = page.locator('.refine-chat__form');
  for (const [width, height, limit] of [[1280, 720, 300], [390, 844, 340]]) {
    await page.setViewportSize({ width, height });
    // The page moves to its new place first.
    await expect.poll(async () => (await box(page.getByRole('tabpanel'))).y, { message: `at ${width}px` }).toBeLessThan(limit);
    const form = await box(ask);
    expect(form.x).toBeGreaterThanOrEqual((await box(page.getByRole('main'))).x);
    expect(form.y + form.height).toBeLessThanOrEqual(height);
  }

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('link', { name: /Open workspace/i }).click();
  await expect(page.getByRole('radio', { name: 'Preview', exact: true })).toBeChecked();
  const app = page.frameLocator('iframe').first();
  await expect(app.getByRole('heading', { name: 'Items', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.cm-content')).toBeHidden();
  await expect(page.getByLabel('Message the project agent')).toBeVisible();
});

test('on a phone, a change can be tried, read line by line, and then dropped or saved', async ({ page, request }) => {
  await withoutInternet(page);
  await signIn(page, request);
  await page.setViewportSize({ width: 390, height: 844 });
  await generateBlueprint(page);
  await page.getByRole('link', { name: /Open workspace/i }).click();
  const id = page.url().split('/').pop();
  const start = async () =>
    (await savedProject(page, `/api/blueprints/${id}/vfs`)).files.find(({ path }) => path === 'frontend/src/App.tsx')?.content;
  const panels = page.getByRole('navigation', { name: 'Workspace panels' });
  const changes = panels.getByRole('button', { name: /^Changes/ });
  const app = page.frameLocator('iframe').first();
  await expect(app.getByRole('heading', { name: 'Items', exact: true })).toBeVisible({ timeout: 20_000 });
  const before = await start();
  await scriptModel(request);
  const askForChange = async () => {
    await panels.getByRole('button', { name: /^Chat/ }).click();
    await page.getByLabel('Message the project agent').fill('Change the start page');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(changes).toHaveText('Changes1', { timeout: 20_000 });
  };

  await askForChange();
  await panels.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByText('This is your app with 1 changed file. Nothing is saved yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('list', { name: 'Changed files' }).getByRole('button', { name: /App\.tsx/ }).click();
  await expect(page.getByText('// Written by the scripted model')).toBeVisible();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  // With nothing left to decide, the app comes back.
  await expect(panels.getByRole('button', { name: 'Preview' })).toHaveAttribute('aria-pressed', 'true');
  await expect(app.getByRole('heading', { name: 'Items', exact: true })).toBeVisible();
  await expect(changes).toHaveText('Changes');
  expect(await start()).toBe(before);

  await askForChange();
  await changes.click();
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect.poll(start).toContain('// Written by the scripted model');
  await expect(changes).toHaveText('Changes');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('the gallery shows what each app looks like, and visitors can try it or start from its idea', async ({ page, request, browser }) => {
  await withoutInternet(page);
  await signIn(page, request);
  await page.goto('/gallery?scope=mine');
  await page.getByRole('link', { name: 'Describe an app' }).click();
  await describeIdea(page);
  await expect(page.getByRole('button', { name: /^Export/ })).toBeVisible({ timeout: 20_000 });
  const id = page.url().split('/').pop();
  const cardOf = (view) => view.locator('.project-card').filter({ has: view.locator(`a[href="/blueprint/${id}"]`) });

  // The list without this project was only seen a moment ago.
  await page.getByRole('link', { name: 'Gallery', exact: true }).first().click();
  await page.getByRole('radio', { name: 'Mine' }).click();
  const own = cardOf(page);
  await expect(own.locator('.app-cover.is-drawn')).toContainText('Items');
  await expect(own.getByText('Private')).toBeVisible();
  // The whole card opens the project, also the picture.
  await own.locator('.app-cover').click({ force: true });
  await expect(page).toHaveURL(new RegExp(`/blueprint/${id}$`));

  // Its page starts with the same picture, and every screen has one that opens it.
  await expect(page.locator('.blueprint-heading .app-cover.is-drawn')).toContainText('Items');
  await page.getByRole('tab', { name: /^Screens/ }).click();
  await page.locator('.screen-definition .app-cover.is-drawn').first().click();
  const screen = page.getByRole('dialog');
  await expect(screen.frameLocator('iframe').getByRole('heading', { name: 'Items', exact: true })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(screen).toHaveCount(0);

  const changed = await page.evaluate(async (address) => {
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('buildx_token')}` };
    return (await fetch(address, { method: 'PATCH', headers, body: JSON.stringify({ is_public: true }) })).status;
  }, `/api/blueprint/${id}/visibility`);
  expect(changed).toBe(200);

  const guest = await browser.newPage();
  await withoutInternet(guest);
  await guest.addInitScript(() => window.sessionStorage.setItem('buildx_entered', '1'));
  await guest.goto(new URL('/gallery', page.url()).href);
  const card = cardOf(guest);
  await expect(card.locator('.app-cover.is-drawn')).toContainText('Items');
  const opened = guest.waitForEvent('popup');
  await card.getByRole('link', { name: /^Try the app/ }).click();
  const preview = await opened;
  await withoutInternet(preview);
  await expect(preview.frameLocator('iframe').first().getByRole('heading', { name: 'Items', exact: true })).toBeVisible({ timeout: 20_000 });
  await preview.close();

  await card.getByRole('link', { name: 'Audit Tasks', exact: true }).click();
  await guest.getByRole('button', { name: 'Project actions' }).click();
  await guest.getByRole('menuitem', { name: 'Start from this idea' }).click();
  await expect(guest.locator('#project-idea')).toHaveValue(/habit and task tracker/);
  await guest.close();
});

test('the preview names a mistake with its place and recovers once it is fixed', async ({ page, request }) => {
  await withoutInternet(page);
  await signIn(page, request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await generateBlueprint(page);
  await page.getByRole('link', { name: /Open workspace/i }).click();
  await page.getByRole('radio', { name: 'Split', exact: true }).click();
  await page.locator('.agent-workspace').getByText('App.tsx', { exact: true }).first().click();
  const write = async (body) => {
    await page.locator('.cm-content').first().click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.insertText(`export default function App() {\n${body}\n}\n`);
  };

  const status = page.locator('.agent-workspace').getByText(/^(Preview runs|Error in the preview)$/);
  await write("  const tasks: string[] = JSON.parse('null');\n  return <h1>{tasks.length}</h1>;");
  const alert = page.getByRole('alert').filter({ hasText: 'Ask agent to fix' });
  await expect(alert).toContainText("Cannot read properties of null (reading 'length')", { timeout: 15_000 });
  await expect(alert).toContainText('frontend/src/App.tsx:3');
  await expect(status).toHaveText('Error in the preview');

  await write('  return <h1>All good</h1>;');
  await expect(page.frameLocator('iframe').first().getByRole('heading', { name: 'All good' })).toBeVisible();
  await expect(alert).toHaveCount(0);
  await expect(status).toHaveText('Preview runs');
});

test('a server that is still starting is explained, and the page loads by itself after that', async ({ page }) => {
  let awake = false;
  // Only questions to the server: one of the page's own files is called api-….js.
  const isQuestion = ({ pathname }) => /^\/(api\/|health$)/.test(pathname);
  await page.route(isQuestion, (route) => (awake ? route.continue() : route.abort('connectionrefused')));
  await page.goto('/gallery');
  const notice = page.getByText('BuildX is starting up. This can take up to a minute.');
  await expect(notice).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Couldn’t load projects' })).toBeVisible();
  await expect(page.getByText('The server cannot be reached. Check your connection, then try again.')).toBeVisible();
  awake = true;
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Couldn’t load projects' })).toHaveCount(0);
});
