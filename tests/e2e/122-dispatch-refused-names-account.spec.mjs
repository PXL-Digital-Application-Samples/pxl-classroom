// 122 - A refused Publish says which account was signed in, and that it is the
// account and not the App.
//
// 2026-11-30, cloud-for-ai-2627: a lecturer's Save & publish was refused with
// GitHub's `Resource not accessible by integration`, and the toast said the
// GitHub App needed actions:write. It had it. The account signed in to PXL
// Classroom had no write on the hub, which GitHub answers in the same words
// (frontend/src/lib/dispatch-failure.js). Spec 17 is the other cause.

import { test, expect } from '@playwright/test';
import { ORG, LECTURER, injectAuth, setupStandardMockRoutes } from '../fixtures/e2e-fixtures.mjs';

const ID = 'draft-122';
const HUB = 'PXL-Digital-Application-Samples/pxl-classroom';

const draft = () => ({
  schema_version: 1,
  id: ID,
  title: 'Draft 122',
  organization: ORG,
  state: 'draft',
  assignment_type: 'individual',
  roster_mode: 'open',
  max_acceptances: 50,
  repository_name_pattern: `${ID}-{github_login}`,
  template: { owner: ORG, repository: 'starter-template' },
  opens_at: '2026-09-01T08:00:00Z',
  deadline_at: '2026-12-30T20:00:00Z',
});

async function publishRefused(page, { push }) {
  await injectAuth(page, LECTURER);
  await setupStandardMockRoutes(page, { currentUser: LECTURER, assignments: { [ID]: draft() } });
  await page.route(`**/repos/${ORG}/broker-${ID}`, (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not Found' }) }));
  const hubReads = [];
  await page.route(`**/repos/${HUB}`, (route) => {
    hubReads.push(route.request().method());
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ full_name: HUB, permissions: { pull: true, push } }) });
  });
  await page.route('**/actions/workflows/publish-assignment.yml/dispatches', (route) =>
    route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Resource not accessible by integration' }) }));
  await page.goto(`/dashboard/${ORG}/admin?edit=${ID}`);
  await expect(page.getByPlaceholder('e.g. Linux Processes 2026')).toHaveValue('Draft 122', { timeout: 15000 });
  await page.locator('.editor-action-bar').getByRole('button', { name: 'Save & publish' }).click();
  return { hubReads, toast: page.locator('.toast-error', { hasText: 'Publish failed' }) };
}

test.describe('122 - a refused workflow start names the account', () => {
  test('an account without write on the hub is named, and nothing blames the App', async ({ page }) => {
    const { toast } = await publishRefused(page, { push: false });
    await expect(toast).toContainText(`the GitHub account you are signed in with, ${LECTURER.login}, cannot start workflows in ${HUB}, because it has no write access there.`, { timeout: 15000 });
    await expect(toast).toContainText(`ask a hub admin to give ${LECTURER.login} write access.`);
    await expect(toast).not.toContainText('actions:write');
  });

  test('an account with write leaves the App as the cause', async ({ page }) => {
    const { toast } = await publishRefused(page, { push: true });
    await expect(toast).toContainText(`${LECTURER.login} may write to ${HUB}, so it is the GitHub App that was refused`, { timeout: 15000 });
  });
});
