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
  const { token } = await res.json();
  await page.addInitScript((tok) => {
    window.localStorage.setItem('buildx_token', tok);
    window.sessionStorage.setItem('buildx_entered', '1');
  }, token);
}

async function generateBlueprint(page) {
  await page.goto('/create');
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
