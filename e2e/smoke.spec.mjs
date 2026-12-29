import { test, expect } from '@playwright/test';

test('E2E smoke: create idea -> stream -> blueprint renders -> open workspace (desktop, 375px phone, 768px tablet)', async ({
  page,
  request,
}) => {
  const email = `e2e-${Date.now()}@example.com`;
  const signupRes = await request.post('/api/auth/signup', {
    data: {
      name: 'E2E Smoke User',
      email,
      password: 'Password123!',
    },
  });
  expect(signupRes.status()).toBe(201);
  const { token, user } = await signupRes.json();

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(([tok, person]) => {
    window.localStorage.setItem('buildx_token', tok);
    window.localStorage.setItem('buildx_user', JSON.stringify(person));
    window.sessionStorage.setItem('buildx_entered', '1');
  }, [token, user]);

  await page.goto('/create');
  await expect(page.locator('#project-idea')).toBeVisible();

  // 1. Create idea & step through intake modal -> Skip and generate
  await page.fill(
    '#project-idea',
    'Build a team habit and task tracker with daily check-ins, streaks, and weekly summaries.',
  );
  await page.getByRole('button', { name: /Generate blueprint/i }).click();

  await expect(page.getByText(/Sharpen your brief/i)).toBeVisible();
  await page.getByRole('button', { name: /Skip and generate/i }).click();

  // 2. Mock stream completes -> Blueprint renders with new Plan, Security, Health tabs
  await expect(page.getByRole('heading', { name: 'Audit Tasks' })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /Audit Tasks/);

  await page.getByRole('tab', { name: /Plan/i }).click();
  await expect(page.getByText('Track task items')).toBeVisible();

  await page.getByRole('tab', { name: /Security/i }).click();
  await expect(page.getByText(/advice, not a test of the finished app/i)).toBeVisible();

  await page.getByRole('tab', { name: /Consistency/i }).click();
  await expect(page.getByText(/^\d+ of 100$/)).toBeVisible();

  // 3. Open workspace
  await page.getByRole('link', { name: /Open workspace/i }).click();
  await expect(page).toHaveURL(/\/agent\/.+/);
  await expect(page.locator('.agent-workspace')).toBeVisible({ timeout: 15_000 });

  // 4. Phone layout check at 375px width: the app, the chat and the changes without horizontal overflow
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator('.agent-workspace--phone')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Preview', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.agent-workspace iframe').first()).toBeVisible();
  await page.getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Nothing to review' })).toBeVisible();
  const phoneOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(phoneOverflow).toBeLessThanOrEqual(2);

  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(page.locator('.agent-chat-input')).toBeVisible();

  // 5. Tablet layout check at 768px width: workspace panels switch cleanly without overflow
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(page.locator('nav.agent-mobile-panels[aria-label="Workspace panels"]')).toBeVisible();
  const tabletOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(tabletOverflow).toBeLessThanOrEqual(2);
});
