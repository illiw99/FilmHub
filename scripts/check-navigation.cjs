// Browser regression checks against an already-built, running frontend.
// Requires Playwright/Chromium; all API and video requests use synthetic fixtures.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const base = process.env.NAVIGATION_BASE_URL || 'http://127.0.0.1:3100';
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function fixture(t, signedIn = true, role = 'coach', hasTouch = false) {
  const context = await browser.newContext({ hasTouch });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(10000);
  const errors = [];
  const counts = { documents: 0, me: 0, films: 0, games: 0 };
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /value.*prop.*onChange|read-only field/i.test(message.text())) errors.push(message.text());
  });
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) counts.documents++;
  });
  const identity = { username: 'Fixture Coach', role, mode: 'accounts', team_id: 'fixture-team', is_maintainer: false };
  const drawings = [];
  const games = [{ id: 'fixture-session', title: 'Practice Fixture', opponent: '', created_at: '2026-01-01', session_type: 'training', event: '', participants: '', played_on: null, notes: '', tags: [] }];
  const films = ['First play', 'Second play', 'Third play', 'Unassigned play'].map((title, index) => ({
    id: `fixture-play-${index + 1}`, game_id: index === 3 ? null : 'fixture-session', position: 4 - index,
    title, opponent: '', notes: '', size_bytes: 100, created_at: '2026-01-01', status: 'original',
    processing_error: '', processing_progress: null, down: [1, 0, 3, null][index], distance: null,
    formation: ['Trips', 'Bunch', 'Trips', ''][index], offense_call: '', defense_call: '',
    result: ['Completion', 'Touchdown', 'Incomplete', ''][index], tags: index === 1 ? ['Review'] : index < 3 ? ['Pass'] : [], comment: '',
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
    if (route.request().method() === 'PATCH' && path.startsWith('/api/films/')) {
      if (role !== 'coach') return route.fulfill({ status: 403, json: { detail: 'Coach access required.' } });
      const film = films.find(item => item.id === path.split('/').pop());
      if (!film) return route.fulfill({ status: 404, json: { detail: 'Film not found.' } });
      Object.assign(film, route.request().postDataJSON());
      return route.fulfill({ json: film });
    }
    const drawingPath = path.match(/^\/api\/films\/([^/]+)\/drawings(?:\/([^/]+))?$/);
    if (drawingPath) {
      const [, filmId, sceneId] = drawingPath;
      const method = route.request().method();
      if (method === 'GET') return route.fulfill({ json: drawings.filter(item => item.film_id === filmId) });
      if (role !== 'coach') return route.fulfill({ status: 403, json: { detail: 'Coach access required.' } });
      if (method === 'POST') {
        const scene = { ...route.request().postDataJSON(), id: 'drawing-' + (drawings.length + 1), film_id: filmId, revision: 1, author: 'Fixture Coach', created_at: '2026-01-01', updated_at: '2026-01-01' };
        drawings.push(scene); return route.fulfill({ status: 201, json: scene });
      }
      const scene = drawings.find(item => item.id === sceneId && item.film_id === filmId);
      if (!scene) return route.fulfill({ status: 404, json: { detail: 'Drawing not found.' } });
      if (method === 'PUT') {
        const data = route.request().postDataJSON();
        if (scene.revision !== data.revision) return route.fulfill({ status: 409, json: { detail: 'Drawing changed. Reload before editing.' } });
        Object.assign(scene, data, { revision: scene.revision + 1 });
        return route.fulfill({ json: scene });
      }
      drawings.splice(drawings.indexOf(scene), 1); return route.fulfill({ status: 204 });
    }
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

test('clip filters combine without changing playback order or progress', async t => {
  const { page } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  await page.getByRole('combobox', { name: 'Filter by down', exact: true }).selectOption('0');
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 1);
  assert.match(await page.locator('.clipMetadataTable tbody').textContent(), /Second play/);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.getByRole('combobox', { name: 'Filter by formation', exact: true }).selectOption('Trips');
  await page.getByRole('combobox', { name: 'Filter by result', exact: true }).selectOption('Incomplete');
  await page.getByRole('combobox', { name: 'Filter by tag', exact: true }).selectOption('Pass');
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 1);
  assert.match(await page.locator('.clipMetadataTable tbody').textContent(), /Third play/);
  await page.getByRole('button', { name: 'Next play', exact: true }).click();
  await page.waitForURL(`${base}/sessions/fixture-session?play=fixture-play-2`);
  assert.equal(await page.locator('.playPosition').textContent(), '2 / 3');
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 3);
});

test('review stars persist, do not switch clips and survive saving play information', async t => {
  const { page } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  await page.getByRole('textbox', { name: 'Tags', exact: true }).fill('Pass, Meeting');
  await page.getByRole('button', { name: 'Mark for review: First play', exact: true }).click();
  await page.getByRole('button', { name: 'Remove from review: First play', exact: true }).waitFor();
  await selected(page, 1);
  await page.getByRole('button', { name: 'Save play information', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Play information saved.' }).waitFor();
  await page.reload();
  await selected(page, 1);
  await page.getByRole('button', { name: 'Remove from review: First play', exact: true }).waitFor();
  await page.getByRole('button', { name: '★ For review', exact: true }).click();
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 2);
  await page.getByRole('button', { name: 'Remove from review: First play', exact: true }).click();
  await page.getByRole('button', { name: 'Mark current play for review', exact: true }).waitFor();
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 1);
});

test('players can view and filter review marks without editing actions', async t => {
  const { page } = await fixture(t, true, 'player');
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-2`);
  await selected(page, 2);
  assert.equal(await page.getByRole('button', { name: /Mark.*review|Remove.*review/ }).count(), 0);
  assert.equal(await page.getByRole('columnheader', { name: 'Actions', exact: true }).count(), 0);
  await page.getByRole('button', { name: '★ For review', exact: true }).click();
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 1);
});

test('speed, repeat and shortcuts work without intercepting typed details', async t => {
  const { page } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  await page.waitForLoadState('networkidle');
  await page.locator('video').evaluate(video => {
    let paused = true;
    Object.defineProperty(video, 'duration', { get: () => 40, configurable: true });
    Object.defineProperty(video, 'paused', { get: () => paused, configurable: true });
    video.play = () => { paused = false; video.dispatchEvent(new Event('play')); video.dispatchEvent(new Event('playing')); return Promise.resolve(); };
    video.pause = () => { paused = true; video.dispatchEvent(new Event('pause')); };
    video.dispatchEvent(new Event('loadedmetadata'));
  });
  await page.getByRole('combobox', { name: 'Playback speed', exact: true }).selectOption('0.5');
  assert.equal(await page.locator('video').evaluate(video => video.playbackRate), 0.5);
  await page.locator('#clip-search').fill('rkl');
  await page.locator('#clip-search').press('ArrowRight');
  assert.equal(new URL(page.url()).searchParams.get('play'), 'fixture-play-1');
  await page.locator('#clip-search').fill('');
  await page.locator('#clip-search').evaluate(input => input.blur());
  await page.keyboard.press('k');
  assert.equal(await page.locator('video').evaluate(video => video.paused), true);
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  await page.keyboard.press('m');
  assert.equal(await page.locator('video').evaluate(video => video.muted), false);
  await page.keyboard.press('l');
  assert.equal(await page.getByRole('button', { name: 'Repeat', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.locator('video').evaluate(video => video.dispatchEvent(new Event('ended')));
  await selected(page, 1);
  await page.keyboard.press('l');
  await page.keyboard.press('ArrowRight');
  await selected(page, 2);
  assert.equal(await page.locator('.shortcutHint').count(), 1);
  assert.equal(await page.locator('.shortcutHint').isVisible(), true);
  assert.equal(await page.locator('.shortcutHelp').count(), 0);
});

test('small screens keep playback icons on one row and hide keyboard shortcuts', async t => {
  const { page } = await fixture(t);
  for (const width of [393, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
    await selected(page, 1);
    const layout = await page.locator('.replayActions').evaluate(actions => ({
      rows: [...actions.querySelectorAll('button, select')].map(control => Math.round(control.getBoundingClientRect().y)),
      bottom: actions.getBoundingClientRect().bottom,
      hintDisplay: getComputedStyle(actions.closest('.replayBar').querySelector('.shortcutHint')).display,
      right: actions.getBoundingClientRect().right,
      lastRight: actions.querySelector('.replayOptions button:last-child').getBoundingClientRect().right,
      buttonWidth: actions.querySelector('button').getBoundingClientRect().width,
      speedWidth: actions.querySelector('select').getBoundingClientRect().width,
      fits: actions.scrollWidth <= actions.clientWidth,
      leftGap: actions.querySelector('button').getBoundingClientRect().left - actions.getBoundingClientRect().left,
      rightGap: actions.getBoundingClientRect().right - actions.querySelector('.replayOptions button:last-child').getBoundingClientRect().right,
    }));
    assert.equal(new Set(layout.rows).size, 1);
    assert.ok(layout.fits, 'Playback controls must fit without a horizontal scrollbar');
    assert.ok(layout.lastRight <= layout.right + 1, 'Every control must remain visible');
    assert.ok(layout.buttonWidth >= 20 && layout.buttonWidth <= 35);
    assert.ok(layout.speedWidth >= 35);
    assert.ok(Math.abs(layout.leftGap - layout.rightGap) <= 2, 'Playback icons should be centered');
    assert.equal(layout.hintDisplay, 'none');
  }
});

test('timeline fullscreen placement, compact time labels and smooth progress', async t => {
  const { page } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  await page.waitForLoadState('networkidle');
  await page.locator('video').evaluate(video => {
    let time = 30;
    let paused = false;
    Object.defineProperty(video, 'duration', { get: () => 120, configurable: true });
    Object.defineProperty(video, 'currentTime', { get: () => time, set: value => { time = value; }, configurable: true });
    Object.defineProperty(video, 'paused', { get: () => paused, configurable: true });
    video.pause = () => { paused = true; video.dispatchEvent(new Event('pause')); };
    video.play = () => { paused = false; video.dispatchEvent(new Event('play')); video.dispatchEvent(new Event('playing')); return Promise.resolve(); };
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('play'));
    video.dispatchEvent(new Event('playing'));
  });
  await page.waitForFunction(() => document.querySelector('[aria-label="Playback position"]').value === '30');
  assert.equal(await page.locator('.replayTimeline output').textContent(), '0:30');
  assert.equal(await page.locator('.replayTimeline input').evaluate(input => input.style.getPropertyValue('--play-progress')), '25%');
  for (const width of [1280, 393, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const layout = await page.locator('.replayTimeline').evaluate(timeline => {
      const slider = timeline.querySelector('input').getBoundingClientRect();
      const button = timeline.querySelector('.fullscreenToggle').getBoundingClientRect();
      return { sliderRight: slider.right, buttonLeft: button.left, timeFont: parseFloat(getComputedStyle(timeline.querySelector('output')).fontSize) };
    });
    assert.ok(layout.buttonLeft >= layout.sliderRight);
    assert.ok(layout.timeFont <= 11);
    assert.equal(await page.locator('.replayActions .fullscreenToggle').count(), 0);
    const aligned = await page.locator('.playTitleMeta').evaluate(group => {
      const counter = group.querySelector('.playPosition').getBoundingClientRect();
      const star = group.querySelector('.reviewStar').getBoundingClientRect();
      return Math.abs(counter.y + counter.height / 2 - star.y - star.height / 2);
    });
    assert.ok(aligned <= 1);
  }
  await page.getByRole('slider', { name: 'Playback position', exact: true }).press('Home');
  assert.equal(await page.locator('video').evaluate(video => video.currentTime), 0);
  await page.getByRole('slider', { name: 'Playback position', exact: true }).press('ArrowRight');
  assert.equal(await page.locator('video').evaluate(video => video.currentTime), 0.01);
});

test('fullscreen overlays fade during playback, return on touch and stay visible while paused', async t => {
  const { page } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  await page.waitForLoadState('networkidle');
  await page.locator('video').evaluate(video => {
    let paused = true;
    Object.defineProperty(video, 'duration', { get: () => 40, configurable: true });
    Object.defineProperty(video, 'paused', { get: () => paused, configurable: true });
    video.play = () => { paused = false; video.dispatchEvent(new Event('play')); video.dispatchEvent(new Event('playing')); return Promise.resolve(); };
    video.pause = () => { paused = true; video.dispatchEvent(new Event('pause')); };
    video.dispatchEvent(new Event('loadedmetadata'));
  });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const normalControlBackground = await page.locator('.replayPlay').evaluate(button => getComputedStyle(button).backgroundColor);
  await page.getByRole('button', { name: 'Enter fullscreen', exact: true }).click();
  await page.waitForFunction(() => document.fullscreenElement?.classList.contains('cinemaPlayer'));
  const glass = await page.locator('.replayBar').evaluate(bar => ({ blur: getComputedStyle(bar).backdropFilter, radius: getComputedStyle(bar).borderRadius }));
  assert.match(glass.blur, /blur\(18px\)/);
  assert.equal(glass.radius, '18px');
  const initialTheme = await page.evaluate(() => document.documentElement.dataset.theme);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    assert.equal(await page.locator('.replayTimeline input[type=range]').evaluate(input => getComputedStyle(input).backgroundColor), 'rgba(0, 0, 0, 0)');
  }
  await page.evaluate(value => { document.documentElement.dataset.theme = value; }, initialTheme);
  assert.equal(await page.locator('.shortcutHint').isVisible(), false);
  assert.equal(await page.locator('.cinemaPlayer .sectionTitle h3').evaluate(title => getComputedStyle(title).color), 'rgb(255, 255, 255)');
  await page.locator('video').hover();
  assert.equal(await page.locator('.replayPlay').evaluate(button => getComputedStyle(button).backgroundColor), 'rgba(0, 0, 0, 0)');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.replayBar')).opacity === '0', null, { timeout: 5000 });
  const geometry = await page.locator('video').evaluate(video => {
    const rect = video.getBoundingClientRect();
    return { width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight };
  });
  assert.equal(geometry.width, geometry.viewportWidth);
  assert.equal(geometry.height, geometry.viewportHeight);
  await page.locator('video').dispatchEvent('pointerdown', { pointerType: 'touch' });
  await page.waitForFunction(() => !document.querySelector('.fullscreenControlsHidden'));
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.replayBar')).opacity === '0', null, { timeout: 5000 });
  await page.locator('video').evaluate(video => video.pause());
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.replayBar')).opacity === '1');
  await page.waitForTimeout(3200);
  assert.equal(await page.locator('.replayBar').evaluate(bar => getComputedStyle(bar).opacity), '1');
  await page.getByRole('button', { name: 'Exit fullscreen', exact: true }).click();
  await page.waitForFunction(() => !document.fullscreenElement);
  assert.equal(await page.locator('.fullscreenControlsHidden').count(), 0);
  assert.equal(await page.locator('.replayPlay').evaluate(button => getComputedStyle(button).backgroundColor), normalControlBackground);
  assert.equal(await page.locator('.replayBar').evaluate(bar => getComputedStyle(bar).backdropFilter), 'none');
  assert.equal(await page.locator('.shortcutHint').isVisible(), true);
});

test('play drafts survive clip and library navigation; reset and save clear markers', async t => {
  const { page } = await fixture(t);
  await page.goto(base);
  await page.getByRole('button', { name: /Practice Fixture/ }).click();
  await selected(page, 1);
  const comment = page.locator('textarea[name="comment"]');
  for (const name of ['formation', 'offense_call', 'defense_call', 'result']) {
    const input = page.locator('input[name="' + name + '"]');
    const original = await input.inputValue();
    await input.fill('Draft ' + name);
    assert.equal(await input.inputValue(), 'Draft ' + name);
    await input.fill(original);
  }
  assert.equal(await page.locator('.draftDot').count(), 0);
  await comment.fill('Keep this draft');
  await page.getByLabel('Unsaved changes', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Play 2: Second play', exact: true }).click();
  assert.equal(await comment.inputValue(), '');
  await page.goBack();
  await page.goForward();
  await selected(page, 2);
  await page.getByRole('button', { name: 'Play 1: First play', exact: true }).click();
  assert.equal(await comment.inputValue(), 'Keep this draft');
  const dialogSeen = page.waitForEvent('dialog').then(async dialog => {
    assert.equal(dialog.type(), 'beforeunload'); await dialog.dismiss();
  });
  await Promise.all([dialogSeen, page.reload().catch(() => {})]);
  assert.equal(await comment.inputValue(), 'Keep this draft');
  await page.getByRole('button', { name: 'Reset changes', exact: true }).click();
  assert.equal(await comment.inputValue(), '');
  assert.equal(await page.locator('.draftDot').count(), 0);
  await comment.fill('Saved comment');
  await page.route('**/mock-api/api/films/fixture-play-1', route => route.fulfill({ status: 500, json: { detail: 'Save unavailable' } }), { times: 1 });
  await page.getByRole('button', { name: 'Save play information', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Save unavailable' }).waitFor();
  assert.equal(await comment.inputValue(), 'Saved comment');
  assert.equal(await page.locator('.draftDot').count(), 1);
  await page.getByRole('button', { name: 'Save play information', exact: true }).click();
  await page.getByText('Play information saved.', { exact: true }).waitFor();
  assert.equal(await page.locator('.draftDot').count(), 0);
  await page.reload();
  assert.equal(await comment.inputValue(), 'Saved comment');
});

test('column controls hide matching headers and cells without hiding play selection', async t => {
  const { page } = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await page.locator('.columnPicker summary').click();
  await page.getByRole('checkbox', { name: 'Formation', exact: true }).uncheck();
  assert.equal(await page.getByRole('columnheader', { name: 'Formation', exact: true }).count(), 0);
  assert.equal(await page.locator('.clipMetadataTable tbody tr').first().locator('td').count(), 7);
  await page.getByRole('checkbox', { name: 'Formation', exact: true }).check();
  await page.getByRole('columnheader', { name: 'Formation', exact: true }).waitFor();
});

test('login stays on the library without repeated document reloads', async t => {
  const { page, counts } = await fixture(t, false);
  await page.goto(base);
  await page.locator('.accessScreen').waitFor();
  await page.getByLabel('Email', { exact: true }).fill('coach@example.com');
  await page.getByLabel('Password', { exact: true }).fill('fixture-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: /Practice Fixture/ }).waitFor();
  const documents = counts.documents;
  await page.waitForTimeout(3000);
  assert.equal(counts.documents, documents);
  assert.equal(await page.locator('.accessScreen').count(), 0);
  assert.equal(await page.locator('.libraryScreen').count(), 1);
});

test('wide video button fills browser width and restores details without losing drafts', async t => {
  const { page } = await fixture(t);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  const comment = page.locator('textarea[name="comment"]');
  await comment.fill('Keep while watching wide');
  const expand = page.getByRole('button', { name: 'Expand video to browser width', exact: true });
  const normalWidth = await page.locator('video').evaluate(video => video.getBoundingClientRect().width);
  assert.equal(await expand.evaluate(button => button.nextElementSibling.classList.contains('fullscreenToggle')), true);
  await expand.click();
  assert.equal(await page.locator('.playMetadata').isVisible(), false);
  assert.equal(await page.evaluate(() => document.fullscreenElement === null), true);
  const width = await page.locator('video').evaluate(video => video.getBoundingClientRect().width);
  assert.ok(width >= 1436 && width > normalWidth);
  await page.getByRole('button', { name: 'Play 2: Second play', exact: true }).click();
  await page.getByRole('button', { name: 'Play 1: First play', exact: true }).click();
  await page.getByRole('button', { name: 'Restore video and play information', exact: true }).click();
  assert.equal(await comment.inputValue(), 'Keep while watching wide');
  assert.equal(await page.locator('.playMetadata').isVisible(), true);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.getByRole('button', { name: 'Expand video to browser width', exact: true }).click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

async function mockDrawingVideo(page, time = 2) {
  await page.locator('video').evaluate((video, initial) => {
    let current = initial, paused = true;
    Object.defineProperty(video, 'duration', { get: () => 30, configurable: true });
    Object.defineProperty(video, 'currentTime', { get: () => current, set: value => { current = value; }, configurable: true });
    Object.defineProperty(video, 'paused', { get: () => paused, configurable: true });
    video.pause = () => { paused = true; video.dispatchEvent(new Event('pause')); };
    video.play = () => { paused = false; video.dispatchEvent(new Event('play')); video.dispatchEvent(new Event('playing')); return Promise.resolve(); };
    video.dispatchEvent(new Event('loadedmetadata'));
  }, time);
}
async function drawArrow(page) {
  await page.getByRole('button', { name: /✎ Draw/ }).click();
  await page.getByRole('combobox', { name: 'Drawing tool', exact: true }).selectOption('arrow');
  const rect = await page.getByLabel('Video drawing surface', { exact: true }).boundingBox();
  await page.mouse.move(rect.x + rect.width * .2, rect.y + rect.height * .7);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * .7, rect.y + rect.height * .8, { steps: 3 });
  await page.mouse.up();
}

test('drawings save multiple frame scenes, survive drafts and reload, and pause playback', async t => {
  const { page } = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await mockDrawingVideo(page);
  await drawArrow(page);
  assert.equal(await page.locator('.drawingSurface g').count(), 1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(await page.locator('.drawingSurface g').count(), 0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Play 2: Second play', exact: true }).click();
  await page.getByRole('button', { name: 'Play 1: First play', exact: true }).click();
  await mockDrawingVideo(page);
  await page.getByRole('button', { name: /✎ Draw/ }).click();
  assert.equal(await page.locator('.drawingSurface g').count(), 1);
  await page.getByRole('button', { name: 'Save drawing', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.drawingToolbar')?.textContent.includes('Unsaved'));
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('video').evaluate(video => { video.currentTime = 5; });
  await drawArrow(page);
  await page.getByRole('button', { name: 'Save drawing', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Saved drawing scenes"]')?.options.length === 3);
  await page.reload();
  await selected(page, 1);
  await mockDrawingVideo(page, 0);
  await page.getByRole('combobox', { name: 'Saved drawing scenes', exact: true }).waitFor();
  await page.locator('video').evaluate(video => video.play());
  await page.locator('video').evaluate(video => { video.currentTime = 2.1; });
  await page.waitForFunction(() => document.querySelector('video').paused && document.querySelector('video').currentTime === 2);
  assert.equal(await page.locator('.drawingSurface g').count(), 1);
  await page.locator('video').evaluate(video => video.play());
  await page.locator('video').evaluate(video => { video.currentTime = 3; });
  await page.waitForFunction(() => !document.querySelector('video').paused);
  await page.getByRole('combobox', { name: 'Saved drawing scenes', exact: true }).selectOption('drawing-2');
  await page.getByRole('button', { name: 'Edit drawing', exact: true }).click();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  assert.equal(await page.locator('.drawingSurface g').count(), 1);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Delete scene', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Saved drawing scenes"]')?.options.length === 2);
});

test('players see drawing viewing controls without drawing mutation tools', async t => {
  const { page } = await fixture(t, true, 'player');
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  assert.equal(await page.getByRole('button', { name: /✎ Draw/ }).count(), 0);
  await page.getByRole('checkbox', { name: 'Drawings', exact: true }).waitFor();
});

test('same-frame scenes each pause once and dropdown preserves selected scene', async t => {
  const { page } = await fixture(t);
  const scenes = [1, 2].map(n => ({ id: 'same-' + n, film_id: 'fixture-play-1', time_us: 0, schema_version: 1, shapes: [{id:'arrow-' + n,type:'arrow',color:'#ffcc00',width:.004,points:[{x:.1,y:.1},{x:n*.2,y:.5}]}], revision:1,author:'Coach '+n,created_at:'2026-01-01',updated_at:'2026-01-01' }));
  await page.route('**/mock-api/api/films/fixture-play-1/drawings', route => route.fulfill({ json: scenes }));
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await mockDrawingVideo(page,0);
  const selector=page.getByRole('combobox',{name:'Saved drawing scenes',exact:true});
  await selector.waitFor();
  await page.locator('video').evaluate(video=>video.play());
  await page.waitForFunction(()=>document.querySelector('video').paused);
  assert.equal(await selector.inputValue(),'same-1');
  await page.locator('video').evaluate(video=>video.play());
  await page.waitForFunction(()=>document.querySelector('video').paused);
  assert.equal(await selector.inputValue(),'same-2');
  await page.locator('video').evaluate(video=>video.play());
  await page.waitForTimeout(100);
  assert.equal(await page.locator('video').evaluate(video=>video.paused),false);
  await selector.selectOption('same-2');
  await page.locator('video').evaluate(video=>video.dispatchEvent(new Event('seeked')));
  assert.equal(await selector.inputValue(),'same-2');
});

test('drawing payload errors keep draft; touch, text and resizing use image coordinates', async t => {
  const { page } = await fixture(t, true, 'coach', true);
  await page.setViewportSize({width:393,height:852});
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1); await mockDrawingVideo(page);
  await drawArrow(page);
  const before = await page.locator('.drawingSurface line').getAttribute('x1');
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.getByRole('button',{name:'Expand video to browser width',exact:true}).click();
  await page.getByRole('button',{name:/✎ Draw/}).click();
  assert.equal(await page.locator('.drawingSurface line').getAttribute('x1'),before);
  await page.getByRole('combobox',{name:'Drawing tool',exact:true}).selectOption('text');
  await page.getByRole('textbox',{name:'Drawing text',exact:true}).fill('Read this');
  const surface = await page.getByLabel('Video drawing surface',{exact:true}).boundingBox();
  await page.touchscreen.tap(surface.x + surface.width * .5, surface.y + surface.height * .85);
  assert.equal(await page.locator('.drawingSurface text').textContent(),'Read this');
  await page.route('**/mock-api/api/films/fixture-play-1/drawings',route=>route.fulfill({status:409,json:{detail:'Drawing changed. Reload before saving.'}}),{times:1});
  await page.getByRole('button',{name:'Save drawing',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Drawing changed'}).waitFor();
  assert.equal(await page.locator('.drawingSurface g').count(),2);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
});

test('real decoded frame anchors and letterbox geometry use the video image', async t => {
  const { page } = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  const mediaTime = await page.locator('video').evaluate(async video => {
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=240;
    const ctx=canvas.getContext('2d');
    const stream=canvas.captureStream(10);
    const chunks=[];
    const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
    recorder.ondataavailable=e=>chunks.push(e.data);
    const stopped=new Promise(resolve=>recorder.onstop=resolve);
    recorder.start();
    for(let i=0;i<10;i++) {ctx.fillStyle=i%2?'blue':'green';ctx.fillRect(0,0,320,240);await new Promise(resolve=>setTimeout(resolve,100));}
    recorder.stop();await stopped;stream.getTracks().forEach(track=>track.stop());
    const ready=new Promise(resolve=>video.addEventListener('loadedmetadata',resolve,{once:true}));
    video.src=URL.createObjectURL(new Blob(chunks,{type:'video/webm'}));await ready;
    const frame=new Promise(resolve=>video.requestVideoFrameCallback((_now,metadata)=>resolve(metadata.mediaTime)));
    video.currentTime=.35;
    return await frame;
  });
  await drawArrow(page);
  const box=await page.getByLabel('Video drawing surface',{exact:true}).boundingBox();
  assert.ok(Math.abs(box.width/box.height - 4/3)<.01);
  const saved=page.waitForRequest(request=>request.method()==='POST'&&request.url().endsWith('/drawings'));
  await page.getByRole('button',{name:'Save drawing',exact:true}).click();
  assert.equal((await saved).postDataJSON().time_us,Math.round(mediaTime*1000000));
});
