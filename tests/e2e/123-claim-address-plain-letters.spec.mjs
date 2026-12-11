// 123 - An address with a letter such as ö is refused where it is typed.
//
// 2026-12-10, pxl-grpro-wpl1-2627: a student typed `kenan.sönmez@student.pxl.be`.
// The page and the hub took it, the repository was made, and then the
// acceptance record refused it (`claimed_email`, `format: email`), so the
// student had a repository and was on no list. The hub side is
// tests/email-storable.test.mjs; this is the student's card, and the lecturer's
// own correction in the Progress table.

import { test, expect } from '@playwright/test';
import {
  ORG,
  STUDENT_1,
  injectAuth,
  setupStandardMockRoutes,
  confirmUrl,
  inviteToken,
} from '../fixtures/e2e-fixtures.mjs';

const ID = 'labo-pxl-twist';
const UMLAUT = 'student.öne@student.pxl.be';
const PLAIN = 'student.one@student.pxl.be';

const assignment = {
  schema_version: 1,
  id: ID,
  title: 'Labo PXL Twist',
  organization: ORG,
  state: 'published',
  assignment_type: 'individual',
  roster_mode: 'open',
  max_acceptances: 150,
  require_claim: true,
  repository_name_pattern: `${ID}-{github_login}`,
  template: { owner: ORG, repository: 'twist-template' },
  broker_repo: `broker-${ID}`,
  invite_key: inviteToken(ORG, ID),
  invite_nonce: 'e2e00123',
  invite_expires_at: '2099-01-01T00:00:00.000Z',
  opens_at: new Date(Date.now() - 3600_000).toISOString(),
  deadline_at: new Date(Date.now() + 7 * 86400_000).toISOString(),
};

test('the student is told to type the plain spelling, and nothing can be sent until they do', async ({ page }) => {
  await injectAuth(page, STUDENT_1);
  await setupStandardMockRoutes(page, { currentUser: STUDENT_1, assignments: { [ID]: assignment } });
  await page.route('**/api.github.com/user/emails*', (route) => route.fulfill({ status: 200, body: '[]' }));
  await page.goto(confirmUrl(ORG, ID));
  await expect(page.getByRole('heading', { name: /Tell your lecturer who you are/i })).toBeVisible({ timeout: 15000 });

  const box = page.getByLabel(/email address/i).last();
  const send = page.getByRole('button', { name: /confirm/i }).last();

  await box.fill(UMLAUT);
  await expect(page.locator('.claim-problem')).toHaveText(
    'That address has a letter an email address cannot have here, such as ö or é. Type it the way your mailbox spells it, with plain letters only.',
  );
  await expect(send).toBeDisabled();

  await box.fill(PLAIN);
  await expect(page.locator('.claim-problem')).toHaveCount(0);
  await expect(send).toBeEnabled();
});
