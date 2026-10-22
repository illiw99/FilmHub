// Browser regression checks against an already-built, running frontend.
// Requires Playwright/Chromium; all API and video requests use synthetic fixtures.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const base = process.env.NAVIGATION_BASE_URL || 'http://127.0.0.1:3100';
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function fixture(t, signedIn = true) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(10000);
  const errors = [];
  const counts = { documents: 0, me: 0, films: 0, games: 0 };
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) counts.documents++;
  });
  const identity = { username: 'Fixture Coach', role: 'coach', mode: 'accounts', team_id: 'fixture-team', is_maintainer: false };
  const games = [{ id: 'fixture-session', title: 'Practice Fixture', opponent: '', created_at: '2026-01-01', session_type: 'training', event: '', participants: '', played_on: null, notes: '', tags: [] }];
  const films = ['First play', 'Second play', 'Third play', 'Unassigned play'].map((title, index) => ({
    id: `fixture-play-${index + 1}`, game_id: index === 3 ? null : 'fixture-session', position: index + 1,
    title, opponent: '', notes: '', size_bytes: 100, created_at: '2026-01-01', status: 'original',
    processing_error: '', processing_progress: null, down: null, distance: null, formation: '', offense_call: '', defense_call: '', result: '', tags: [], comment: '',
  }));
  await page.route('**/config', route => route.fulfill({ json: { apiUrl: `${base}/mock-api` } }));
  await page.route('**/mock-api/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/mock-api', '');
    if (path === '/api/me') { counts.me++; return route.fulfill({ status: signedIn ? 200 : 401, json: signedIn ? identity : {} }); }
    if (path === '/auth/status') return route.fulfill({ json: { mode: 'accounts' } });
    if (path === '/auth/login') { signedIn = true; return route.fulfill({ json: identity }); }
    if (path === '/auth/accept-invite') { signedIn = true; return route.fulfill({ json: identity }); }
    if (path === '/auth/reset-password') return route.fulfill({ json: { ok: true } });
    if (path === '/auth/logout') { signedIn = false; return route.fulfill({ json: { ok: true } }); }
    if (path === '/api/films') { counts.films++; return route.fulfill({ json: films }); }
    if (path === '/api/games') { counts.games++; return route.fulfill({ json: games }); }
    if (path.endsWith('/clips')) return route.fulfill({ json: [] });
    if (path.endsWith('/video')) return route.fulfill({ status: 204 });
    return route.fulfill({ status: 404, json: { detail: 'Unknown fixture endpoint' } });
  });
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  return { page, counts };
}

async function selected(page, number) {
  await page.waitForURL(`${base}/sessions/fixture-session?play=fixture-play-${number}`);
  await page.locator(`.playListSelect[aria-current="true"][aria-label^="Play ${number}:"]`).waitFor();
}

test('session and clip navigation preserves data, filters and document; Back/Forward works', async t => {
  const { page, counts } = await fixture(t);
  await page.goto(base);
  await page.getByRole('button', { name: /Practice Fixture/ }).waitFor();
  await page.locator('#library-search').fill('Practice');
  const initialCounts = { ...counts };
  const initialHistory = await page.evaluate(() => { window.fixtureMarker = true; return history.length; });
  await page.getByRole('button', { name: /Practice Fixture/ }).click();
  await selected(page, 1);
  await page.getByRole('button', { name: 'Play 2: Second play', exact: true }).click();
  await selected(page, 2);
  await page.locator('video').evaluate(video => video.dispatchEvent(new Event('ended')));
  await selected(page, 3);
  assert.equal(await page.evaluate(() => history.length), initialHistory + 1);
  assert.equal(await page.locator('video').evaluate(video => video.muted), true);
  await page.goBack();
  await page.locator('.libraryScreen').waitFor();
  assert.equal(new URL(page.url()).pathname, '/');
  assert.equal(await page.locator('#library-search').inputValue(), 'Practice');
  await page.goForward();
  await selected(page, 3);
  await page.getByRole('button', { name: '← Library', exact: true }).click();
  await page.locator('.libraryScreen').waitFor();
  await page.goForward();
  await selected(page, 3);
  assert.deepEqual(counts, initialCounts);
  assert.equal(await page.evaluate(() => window.fixtureMarker), true);
});

test('direct clip URLs and refresh select the same play', async t => {
  const { page } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-2`);
  await selected(page, 2);
  await page.reload();
  await selected(page, 2);
  await page.getByRole('button', { name: '← Library', exact: true }).click();
  await page.locator('.libraryScreen').waitFor();
  assert.equal(new URL(page.url()).pathname, '/');
});

test('a shared clip link survives sign-in', async t => {
  const { page } = await fixture(t, false);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-2`);
  await page.locator('#account-email').fill('fixture@example.test');
  await page.locator('#account-password').fill('synthetic fixture password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await selected(page, 2);
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await page.locator('#account-email').waitFor();
  assert.equal(new URL(page.url()).pathname, '/');
});

for (const action of ['reset', 'invite']) {
  test(`shared clip links survive ${action} fragments without retaining the token in the URL`, async t => {
    const { page } = await fixture(t, false);
    await page.goto(`${base}/sessions/fixture-session?play=fixture-play-2#${action}=synthetic-fixture-token`);
    await page.locator('#account-confirmation').waitFor();
    assert.equal(new URL(page.url()).hash, '');
    assert.equal(new URL(page.url()).searchParams.get('play'), 'fixture-play-2');
    if (action === 'invite') await page.locator('#account-name').fill('Fixture Teammate');
    await page.locator('#account-password').fill('synthetic fixture password');
    await page.locator('#account-confirmation').fill('synthetic fixture password');
    await page.getByRole('button', { name: action === 'invite' ? 'Accept invitation' : 'Update password', exact: true }).click();
    if (action === 'reset') {
      await page.locator('#account-email').fill('fixture@example.test');
      assert.equal(new URL(page.url()).searchParams.get('play'), 'fixture-play-2');
      await page.locator('#account-password').fill('synthetic fixture password');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    }
    await selected(page, 2);
    assert.equal(new URL(page.url()).hash, '');
  });
}

test('missing clips fall back to a valid play and correct the URL', async t => {
  const { page } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=removed-play`);
  await selected(page, 1);
  await page.getByRole('status').filter({ hasText: 'That play is unavailable.' }).waitFor();
});

test('missing or inaccessible sessions show a useful message without enabling uploads', async t => {
  const { page } = await fixture(t);
  await page.goto(`${base}/sessions/missing-session?play=fixture-play-1`);
  await page.getByText('Session unavailable.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Upload plays', exact: true }).isDisabled(), true);
  assert.equal(await page.locator('video').count(), 0);
  await page.getByRole('button', { name: 'Return to library', exact: true }).click();
  await page.locator('.libraryScreen').waitFor();
});

test('ungrouped clips have shareable URLs', async t => {
  const { page } = await fixture(t);
  await page.goto(`${base}/sessions/ungrouped?play=fixture-play-4`);
  await page.getByRole('heading', { name: 'Ungrouped uploads', exact: true }).waitFor();
  await page.locator('.playListSelect[aria-current="true"][aria-label="Play 1: Unassigned play"]').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('play'), 'fixture-play-4');
});

test('the upload icon still opens the chooser directly and clip changes retain its queue', async t => {
  const { page } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload plays', exact: true }).click();
  await (await chooser).setFiles({ name: 'synthetic.mp4', mimeType: 'video/mp4', buffer: Buffer.from('fixture') });
  await page.locator('.queueFile strong').filter({ hasText: 'synthetic.mp4' }).waitFor();
  await page.getByRole('button', { name: 'Play 2: Second play', exact: true }).click();
  await selected(page, 2);
  assert.equal(await page.locator('.queueFile strong').textContent(), 'synthetic.mp4');
  assert.equal(await page.getByRole('textbox', { name: 'Game title', exact: true }).inputValue(), 'Practice Fixture');
});
