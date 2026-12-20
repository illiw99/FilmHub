// Only the disposable stack in ci-registry-smoke.sh supplies this player.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright');

const web = 'http://127.0.0.1:13000';
const api = 'http://127.0.0.1:18080';
let step = 'read the disposable player';

async function main() {
  const { id, password } = JSON.parse(readFileSync(0, 'utf8'));
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.match(password, /^[A-Za-z0-9_-]{32}$/);
  const email = 'ci-' + id + '@example.test';
  const replacement = randomUUID();

  step = 'open the loopback application';
  const browser = await chromium.launch();
  try {
    // browser.newPage gives each device a separate cookie jar.
    const current = await browser.newPage({ locale: 'en-US' });
    const other = await browser.newPage({ locale: 'en-US' });
    const config = await current.request.get(web + '/config', { maxRedirects: 0 });
    assert.equal((await config.json()).apiUrl, api);
    for (const page of [current, other]) {
      page.setDefaultTimeout(10000);
      await page.goto(web);
      assert.equal(new URL(page.url()).origin, web);
    }

    async function checkSession(page, signedIn) {
      const me = await page.request.get(api + '/api/me', { maxRedirects: 0 });
      assert.equal(me.status(), signedIn ? 200 : 401);
      if (signedIn) {
        const user = await me.json();
        assert.equal(user.user_id, id);
        assert.equal(user.role, 'player');
        assert.equal(user.is_maintainer, false);
      }
    }

    async function signIn(page, value, valid = true) {
      await page.locator('#account-email').fill(email);
      await page.locator('#account-password').fill(value);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      if (valid) await page.getByRole('button', { name: 'My profile' }).waitFor();
      else await page.getByRole('alert').filter({ hasText: 'Invalid email or password.' }).waitFor();
      await checkSession(page, valid);
    }

    step = 'sign in on two devices';
    await signIn(current, password);
    await signIn(other, password);
    await current.getByRole('button', { name: 'My profile' }).click();
    await current.getByRole('tab', { name: 'Security' }).click();

    async function change(value) {
      await current.getByLabel('Current password').fill(value);
      await current.getByLabel('New password', { exact: true }).fill(replacement);
      await current.getByLabel('Confirm password').fill(replacement);
      await current.getByRole('button', { name: 'Change password', exact: true }).click();
    }

    step = 'reject an incorrect current password without revoking sessions';
    await change(randomUUID());
    await current.getByRole('alert').filter({ hasText: 'Current password is incorrect.' }).waitFor();
    await checkSession(current, true);
    await checkSession(other, true);

    step = 'change the password and revoke only the other session';
    await change(password);
    await current.getByRole('status').filter({ hasText: 'Password changed.' }).waitFor();
    await checkSession(current, true);
    await checkSession(other, false);

    step = 'sign out and reject the previous password';
    await current.getByRole('button', { name: 'Log out' }).click();
    await current.locator('#account-email').waitFor();
    await checkSession(current, false);
    await signIn(current, password, false);
    step = 'sign in with the new password';
    await signIn(current, replacement);
  } finally {
    await browser.close();
  }
}

main().then(() => console.log('Player password change smoke passed.')).catch(() => {
  // Playwright's action logs can include filled values. Report only the stage.
  console.error('Player password change smoke failed: ' + step);
  process.exitCode = 1;
});
