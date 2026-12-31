// Browser regression checks against an already-built, running frontend.
// Requires Playwright/Chromium; all API and video requests use synthetic fixtures.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const base = process.env.NAVIGATION_BASE_URL || 'http://127.0.0.1:3100';
// The standalone manager is intentionally absent from production navigation.
// To exercise its retained regressions, build a disposable copy of frontend with
// a test-only Playbook button inserted before the Sessions button in page.tsx.
// Its onClick must call chooseLibraryTab("playbook"); do not replace page.tsx
// with an older revision, as that would omit the current draft guard. Start
// that copy on localhost, and run only manager tests:
// FILMHUB_MANAGER_BUILD=1 NAVIGATION_BASE_URL=http://127.0.0.1:PORT \
// node --test --test-name-pattern='team presets prepared|playbook suggestions follow|playbook guards materially|playbook drafts survive|logout combines pending upload|playbook locale switches|playbook player access|playbook localizes only|field choice errors retain provenance|field choice GET errors follow locale' scripts/check-navigation.cjs
// Never expose that test build as a production route or navigation bypass.
const managerTest = process.env.FILMHUB_MANAGER_BUILD === '1' ? test : test.skip;
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function answerConfirmation(page, action, accept = true) {
  const prompt = page.getByRole('alertdialog');
  await prompt.waitFor();
  assert.equal(await prompt.count(), 1);
  assert.equal(await prompt.getAttribute('aria-modal'), 'true');
  const cancel = prompt.getByRole('button', {name:/^(Cancel|Abbrechen)$/});
  assert.equal(await cancel.evaluate(el => document.activeElement===el), true);
  const message = await prompt.locator('.confirmMessage').textContent();
  const confirm = prompt.getByRole('button', {name:action, exact:true});
  assert.ok(await confirm.isVisible());
  await (accept ? confirm : cancel).click();
  await prompt.waitFor({state:'detached'});
  return message;
}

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
  const identity = { username: 'Fixture Coach', role, mode: 'accounts', team_id: 'fixture-team', team_name: 'Harriers', is_maintainer: false };
  const drawings = [];
  const comments = [];
  const games = [{ id: 'fixture-session', title: 'Practice Fixture', opponent: '', created_at: '2026-01-01', session_type: 'training', season: '', event: '', participants: '', played_on: null, notes: '', tags: [] }];
  const films = ['First play', 'Second play', 'Third play', 'Unassigned play'].map((title, index) => ({
    id: `fixture-play-${index + 1}`, game_id: index === 3 ? null : 'fixture-session', position: index + 1,
    title, opponent: '', notes: '', size_bytes: 100, created_at: '2026-01-01', status: 'original',
    processing_error: '', processing_progress: null, down: [1, 0, 3, null][index], distance: null,
    scout: { unit: 'O' },
    formation: ['Trips', 'Bunch', 'Trips', ''][index], offense_call: '', defense_call: '',
    pass_outcome: ['complete', null, 'incomplete', 'intercepted'][index],
    result: ['Completion', 'Touchdown', 'Incomplete', ''][index], tags: index === 1 ? ['Review'] : index < 3 ? ['Pass'] : [], comment: '',
  }));
  games.push({...games[0], id:'comparison', title:'Comparison Game'});
  films.push({...films[0], id:'compare-1', game_id:'comparison', pass_outcome:null, result:'TD', scout:{unit:'O',receiver:'Slot B'}});
  await context.route('**/config', route => route.fulfill({ json: { apiUrl: `${base}/mock-api` } }));
  await context.route('**/mock-api/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/mock-api', '');
    if (path === '/api/me') { counts.me++; return route.fulfill({ status: signedIn ? 200 : 401, json: signedIn ? identity : {} }); }
    if (path === '/auth/status') return route.fulfill({ json: { mode: 'accounts' } });
    if (path === '/auth/login') { signedIn = true; return route.fulfill({ json: identity }); }
    if (path === '/auth/accept-invite') { signedIn = true; return route.fulfill({ json: identity }); }
    if (path === '/auth/reset-password') return route.fulfill({ json: { ok: true } });
    if (path === '/auth/logout') { signedIn = false; return route.fulfill({ json: { ok: true } }); }
    if (path === '/api/exports/check' && route.request().method()==='POST') return route.fulfill({ status:204 });
    if (path === '/api/templates') return route.fulfill({ json: {
      revision: 0, seasons: [], call_options: [],
      base: { football: true, terms: { en: { singular: 'Play', plural: 'Plays' }, de: { singular: 'Spielzug', plural: 'Spielzüge' } }, fields: {}, calls: {} }
    } });
    if (path === '/api/fields') return route.fulfill({ json: [] });
    if (path === '/api/films') { counts.films++; return route.fulfill({ json: films }); }
    if (path === '/api/playbook-options' && route.request().method()==='GET') return route.fulfill({json:[]});
    if (path === '/api/playbook' && route.request().method()==='GET') return route.fulfill({json:[]});
    if (path === '/api/games') { counts.games++; return route.fulfill({ json: games }); }
    if (route.request().method() === 'PATCH' && path.startsWith('/api/films/')) {
      if (role !== 'coach') return route.fulfill({ status: 403, json: { detail: 'Coach access required.' } });
      const film = films.find(item => item.id === path.split('/').pop());
      if (!film) return route.fulfill({ status: 404, json: { detail: 'Film not found.' } });
      const {scout, ...fields} = route.request().postDataJSON();
      Object.assign(film, fields, {scout: {...film.scout, ...scout}});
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
    const commentItem = path.match(/^\/api\/films\/([^/]+)\/comments\/([^/]+)$/);
    if (commentItem && route.request().method() === 'DELETE') {
      const index = comments.findIndex(item => item.film_id === commentItem[1] && item.id === commentItem[2]);
      if (index < 0) return route.fulfill({status:404});
      comments.splice(index, 1); return route.fulfill({status:204});
    }
    const commentPath = path.match(/^\/api\/films\/([^/]+)\/comments$/);
    if (commentPath) {
      const filmId = commentPath[1];
      if (route.request().method() === 'GET') return route.fulfill({json:comments.filter(item => item.film_id === filmId)});
      const item = {id:`comment-${comments.length + 1}`, film_id:filmId, author:identity.username, can_delete:true, body:route.request().postDataJSON().body, created_at:new Date().toISOString()};
      comments.unshift(item); return route.fulfill({status:201, json:item});
    }
    if (path.endsWith('/clips')) return route.fulfill({ json: [] });
    if (path.endsWith('/video')) return route.fulfill({ status: 204 });
    return route.fulfill({ status: 404, json: { detail: 'Unknown fixture endpoint' } });
  });
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  return { page, counts, films, games, identity };
}

async function showLibraryPanel(page, panel = 'Filters', group) {
  const register = page.locator('.allPlays .clipFilterRegister');
  const opener = register.getByRole('button', {name: panel, exact:true});
  if (await opener.getAttribute('aria-expanded') !== 'true') await opener.click();
  if (group) await register.getByRole('tab', {name:group, exact:true}).click();
}

test('filter presets restore, rename, delete and stay isolated by team', async t => {
  const { page, identity } = await fixture(t);
  await page.goto(base);
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  await showLibraryPanel(page, 'Filter presets');
  await page.getByRole('searchbox', {name:'Search plays', exact:true}).fill('Second');
  await page.getByRole('textbox', {name:'Preset name'}).fill('Second only');
  await page.getByRole('button', {name:'Save new preset'}).click();
  await page.getByRole('searchbox', {name:'Search plays', exact:true}).fill('First');
  await page.getByRole('button', {name:'Apply preset'}).click();
  assert.equal(await page.getByRole('searchbox', {name:'Search plays', exact:true}).inputValue(), 'Second');
  await page.getByRole('textbox', {name:'Preset name'}).fill('Renamed');
  await page.getByRole('button', {name:'Rename preset'}).click();
  assert.equal(await page.locator('select[aria-label="Filter presets"] option:checked').textContent(), 'Renamed');
  identity.team_id = 'other-team';
  await page.reload();
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  await showLibraryPanel(page, 'Filter presets');
  assert.equal(await page.locator('select[aria-label="Filter presets"] option').count(), 1);
  identity.team_id = 'fixture-team';
  await page.reload();
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  await showLibraryPanel(page, 'Filter presets');
  await page.getByRole('combobox', {name:'Filter presets'}).selectOption({label:'Renamed'});
  await page.getByRole('button', {name:'Apply preset'}).click();
  assert.equal(await page.getByRole('searchbox', {name:'Search plays', exact:true}).inputValue(), 'Second');
  await page.getByRole('button', {name:'Delete preset'}).click();
  assert.equal(await page.locator('select[aria-label="Filter presets"] option').count(), 1);
});

test('players can load local filter presets and missing choices remain removable', async t => {
  const { page, identity, games, films } = await fixture(t);
  games[0].tags = ['Practice'];
  await page.goto(base);
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  await showLibraryPanel(page, 'Filters', 'Sessions');
  await page.getByLabel('Practice Fixture', {exact:true}).check();
  await showLibraryPanel(page, 'Filters', 'Tags');
  await page.getByLabel('Practice', {exact:true}).check();
  await page.getByLabel('Review', {exact:true}).check();
  await showLibraryPanel(page, 'Filter presets');
  await page.getByLabel('Preset name').fill('Missing choices');
  await page.getByRole('button', {name:'Save new preset'}).click();
  games.splice(0, 1);
  films.forEach(film => { film.tags = []; });
  identity.role = 'player';
  await page.reload();
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  await showLibraryPanel(page, 'Filter presets');
  await page.getByRole('combobox', {name:'Filter presets'}).selectOption({label:'Missing choices'});
  await page.getByRole('button', {name:'Apply preset'}).click();
  assert.ok(await page.getByRole('button', {name:'Save new preset'}).isEnabled());
  await showLibraryPanel(page, 'Filters', 'Sessions (1)');
  await page.getByRole('checkbox', {name:'Missing session: fixture-session'}).click();
  assert.equal(await page.getByRole('checkbox', {name:'Missing session: fixture-session'}).count(), 0);
  await showLibraryPanel(page, 'Filters', 'Tags (2)');
  await page.getByLabel('Practice', {exact:true}).click();
  await page.getByLabel('Review', {exact:true}).click();
  assert.equal(await page.locator('.libraryFilterChip').count(), 0);
  await showLibraryPanel(page, 'Filter presets');
  await page.getByRole('button', {name:'Apply preset'}).click();
  await page.locator('.allPlays .emptyState').getByRole('button',{name:'Clear filters'}).click();
  await page.locator('.allPlaysWorkspace').waitFor();
  assert.equal(await page.locator('.libraryFilterChip').count(), 0);
});

test('filter presets from two open tabs survive both writes and reload', async t => {
  const { page } = await fixture(t);
  const second = await page.context().newPage();
  await Promise.all([page.goto(base), second.goto(base)]);
  await Promise.all([page, second].map(p => p.getByRole('tab', {name:'Clips', exact:true}).click()));
  await Promise.all([page, second].map(p => showLibraryPanel(p, 'Filter presets')));
  await page.getByLabel('Preset name').fill('First tab');
  await second.getByLabel('Preset name').fill('Second tab');
  await page.getByRole('button', {name:'Save new preset'}).click();
  await second.getByRole('button', {name:'Save new preset'}).click();
  await Promise.all([page.reload(), second.reload()]);
  for (const p of [page, second]) {
    await p.getByRole('tab', {name:'Clips', exact:true}).click();
    await showLibraryPanel(p, 'Filter presets');
    await p.getByRole('combobox', {name:'Filter presets'}).selectOption({label:'First tab'});
    await p.getByRole('combobox', {name:'Filter presets'}).selectOption({label:'Second tab'});
  }
});

test('filter presets keep personal filters private on a shared browser, including an explicit legacy import', async t=>{
  const {page,identity}=await fixture(t,true,'player');
  identity.user_id='member-a';
  const requests=[];
  page.on('request',req=>{if(req.url().includes('/api/filter-presets'))requests.push(req.method())});
  const open=async()=>{
    await page.goto(base);
    await page.locator('.allPlaysTab').click();
    await showLibraryPanel(page,'Filter presets');
  };
  await page.goto(base);
  await page.locator('.allPlaysTab').waitFor();
  await page.evaluate(()=>localStorage.setItem('filmhub:saved-views:v1:team:fixture-team',JSON.stringify([
    {id:'old',name:'Earlier',filters:{query:'Second',group:'General',fields:{},exact:[],sessions:[],type:'',sessionTags:[],playTags:[]}}
  ])));
  await page.locator('.allPlaysTab').click();
  await showLibraryPanel(page,'Filter presets');
  const options=page.locator('.savedViews option');
  const button=name=>page.getByRole('button',{name,exact:true});
  assert.equal(await options.count(),1);
  await button('Import to My filters').click();
  assert.equal(await options.count(),2);
  assert.equal(await page.evaluate(()=>localStorage.getItem('filmhub:saved-views:v1:team:fixture-team')),null);
  await page.locator('.allPlaysSearch input').fill('Third');
  await page.getByLabel('Preset name').fill('My picks');
  await button('Save new preset').click();
  assert.equal(await options.count(),3);
  identity.user_id='member-b';
  await open();
  assert.equal(await options.count(),1);
  assert.equal(await button('Import to My filters').count(),0);
  identity.user_id='member-a';
  await open();
  await page.locator('.savedViews select').selectOption({label:'My picks'});
  await button('Apply preset').click();
  assert.equal(await page.locator('.allPlaysSearch input').inputValue(),'Third');
  assert.deepEqual(requests,[]);
});

test('team filter presets let coaches publish, rename, replace and delete while members can only apply',async t=>{
  const {page,identity}=await fixture(t);
  identity.user_id='coach';
  identity.memberships=[{team_id:identity.team_id,team_name:identity.team_name,role:identity.role}];
  const writes=[];
  let stored;
  await page.route('**/mock-api/api/filter-presets**',route=>{
    const req=route.request();
    assert.equal(req.headers()['x-filmhub-team'],identity.team_id);
    if(req.method()==='GET') return route.fulfill({json:stored?[stored]:[]});
    writes.push(req.method());
    if(req.method()==='DELETE'){
      assert.ok(req.url().endsWith('/shared?revision=3'));
      stored=undefined;
      return route.fulfill({status:204});
    }
    const body=req.postDataJSON();
    assert.equal(body.revision,stored?.revision);
    stored={...body,id:'shared',revision:(stored?.revision||0)+1};
    return route.fulfill({json:stored});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const name=page.getByLabel('Preset name'), list=page.locator('.savedViews select');
  const query=page.locator('.allPlaysSearch input');
  const open=async()=>{
    await page.goto(base);
    await page.locator('.allPlaysTab').click();
    await showLibraryPanel(page,'Filter presets');
    await button('Coach filters').click();
  };
  await open();
  await query.fill('First');await name.fill('Team picks');
  await button('Save new preset').click();
  await list.selectOption('shared');
  await query.fill('Second');await name.fill('League');
  await button('Rename preset').click();
  await page.waitForFunction(()=>document.querySelector('.savedViews option:checked').innerText==='League');
  assert.equal(stored.filters.query,'First');
  await button('Replace filters').click();await answerConfirmation(page,'Replace filters',false);
  assert.equal(stored.filters.query,'First');
  await button('Replace filters').click();await answerConfirmation(page,'Replace filters');
  await page.locator('.savedViews select:enabled').waitFor();
  assert.equal(stored.filters.query,'Second');
  await button('My filters').click();
  assert.equal(await list.locator('option').count(),1);
  Object.assign(identity,{role:'player',user_id:'member'});
  identity.memberships[0].role='player';
  await open();
  await list.selectOption('shared');await button('Apply preset').click();
  assert.equal(await query.inputValue(),'Second');
  assert.ok(await name.isDisabled());
  for(const label of ['Save new preset','Rename preset','Delete preset','Replace filters'])
    assert.ok(await button(label).isDisabled());
  Object.assign(identity,{role:'coach',user_id:'coach'});
  identity.memberships[0].role='coach';
  await open();await list.selectOption('shared');await button('Delete preset').click();
  await answerConfirmation(page,'Delete preset');
  await list.locator('option[value=shared]').waitFor({state:'detached'});
  assert.deepEqual(writes,['POST','PUT','PUT','DELETE']);
});

test('filter presets sync pristine names but never rebase stale drafts from another coach',async t=>{
  const {page}=await fixture(t);
  let item={id:'a',revision:1,name:'First version',filters:{query:'First',fields:{},exact:[],group:'General',sessions:[],type:'',season:'',sessionTags:[],playTags:[]}};
  const writes=[];
  await page.route('**/mock-api/api/filter-presets**',r=>{
    const req=r.request();
    if(req.method()!=='GET')writes.push(req.method());
    return r.fulfill({json:[item]});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.goto(base);
  await page.locator('.allPlaysTab').click();await showLibraryPanel(page,'Filter presets');
  await button('Coach filters').click();
  const list=page.locator('.savedViews select'), input=page.getByLabel('Preset name');
  await list.selectOption('a');
  await button('Filter presets').click();
  item={...item,name:'Renamed elsewhere',revision:2};
  await button('Filter presets').click();
  await page.waitForFunction(()=>document.querySelector('.savedViews option:checked').innerText==='Renamed elsewhere');
  assert.equal(await input.inputValue(),'Renamed elsewhere');
  assert.ok(await button('Rename preset').isDisabled());
  await input.fill('My draft');
  await button('Filter presets').click();
  item={...item,filters:{...item.filters,query:'Second'},revision:3};
  await button('Filter presets').click();
  await page.locator('.savedViews').getByRole('alert').filter({hasText:'This preset changed.'}).waitFor();
  assert.equal(await input.inputValue(),'My draft');
  assert.equal(await list.inputValue(),'');
  assert.ok(await button('Rename preset').isDisabled());
  assert.ok(await button('Replace filters').isDisabled());
  await list.selectOption('a');
  assert.equal(await input.inputValue(),'Renamed elsewhere');
  assert.ok(await button('Rename preset').isDisabled());
  assert.deepEqual(writes,[]);
});

test('filter presets notice changed and deleted selections from another local tab',async t=>{
  const {page}=await fixture(t);
  const second=await page.context().newPage();
  const button=(p,name)=>p.getByRole('button',{name,exact:true});
  for(const p of [page,second]){
    await p.goto(base);
    await p.locator('.allPlaysTab').click();await showLibraryPanel(p,'Filter presets');
  }
  await page.getByLabel('Preset name').fill('Mine');
  await button(page,'Save new preset').click();
  await second.locator('.savedViews select').selectOption({label:'Mine'});
  await second.getByLabel('Preset name').fill('Renamed in second tab');
  await button(second,'Rename preset').click();
  await page.waitForFunction(()=>document.querySelector('.savedViews option:checked').innerText==='Renamed in second tab');
  assert.equal(await page.getByLabel('Preset name').inputValue(),'Renamed in second tab');
  assert.ok(await button(page,'Rename preset').isDisabled());
  await page.getByLabel('Preset name').fill('Local draft');
  await button(second,'Delete preset').click();
  await page.locator('.savedViews').getByRole('alert').filter({hasText:'This preset changed.'}).waitFor();
  assert.equal(await page.getByLabel('Preset name').inputValue(),'Local draft');
  assert.ok(await button(page,'Rename preset').isDisabled());
  assert.ok(await button(page,'Save new preset').isEnabled());
  await button(page,'Save new preset').click();
  assert.equal(await page.locator('.savedViews option:checked').innerText(),'Local draft');
  assert.equal(await page.locator('.savedViews').getByRole('alert').count(),0);
});

test('filter presets keep the current search when a shared preset is stale or unreachable',async t=>{
  const {page}=await fixture(t);
  let failed=true;
  const item={id:'shared',revision:1,name:'Team picks',filters:{query:'A',fields:{},exact:[],group:'General',sessions:[],type:'',season:'',sessionTags:[],playTags:[]}};
  await page.route('**/mock-api/api/filter-presets**',route=>{
    if(route.request().method()==='PUT')return route.fulfill({status:409,json:{detail:'stale'}});
    return failed?route.fulfill({status:503,json:{}}):route.fulfill({json:[item]});
  });
  await page.goto(base);
  await page.locator('.allPlaysTab').click();
  await showLibraryPanel(page,'Filter presets');
  const panel=page.locator('.savedViews');
  const button=name=>panel.getByRole('button',{name,exact:true});
  await button('Coach filters').click();
  await panel.getByText('Could not load coach filters.').waitFor();
  failed=false;
  await button('Refresh').click();
  await panel.locator('select').selectOption('shared');
  await page.locator('.allPlaysSearch input').fill('Second');
  await button('Replace filters').click();await answerConfirmation(page,'Replace filters');
  await panel.getByRole('alert').filter({hasText:/This preset changed/}).waitFor();
  assert.equal(await page.locator('.allPlaysSearch input').inputValue(),'Second');
  await button('My filters').click();
  assert.equal(await panel.locator('option').count(),1);
  assert.equal(await panel.getByRole('alert').count(),0);
});

test('unmatched URL uses the selected language and returns to the library', async t => {
  const { page } = await fixture(t);
  await page.addInitScript(() => {
    localStorage.setItem('filmhub-locale', 'de');
    localStorage.setItem('filmhub-theme', 'dark');
  });
  const response = await page.goto(base + '/not-a-film-hub-route');
  assert.equal(response.status(), 404);
  await page.getByRole('heading', {name:'Seite nicht gefunden'}).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.getByRole('link', {name:'Zurück zur Bibliothek'}).click();
  await page.getByRole('tab', {name:'Einheiten', exact:true}).waitFor();
});

test('filter preset controls stay aligned across scopes, locales and screen widths', async t => {
  const { page } = await fixture(t);
  await page.route('**/mock-api/api/filter-presets', route => route.fulfill({ json: [] }));
  await page.goto(base);
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  await showLibraryPanel(page, 'Filter presets');
  const panel = page.locator('.savedViews');
  const layout = () => panel.evaluate(el => {
    const rect = item => item.getBoundingClientRect();
    const row = rect(el);
    const status = rect(el.querySelector('[role="status"]'));
    const controls = [...el.querySelectorAll('[role="group"], select, input, .uiIconButton')];
    return {
      statusBottom: status.bottom - row.top,
      labelTops: [...el.querySelectorAll('[role="status"], label')].map(item => rect(item).top - row.top),
      controls: controls.map(item => {
        const {left, top, width, height} = rect(item);
        return {x:left - row.left, y:top - row.top, width, height};
      }),
    };
  });
  for (const width of [320, 390, 768, 1440, 2560]) {
    await page.setViewportSize({width, height: 900});
    for (const locale of ['en', 'de']) {
      await page.getByLabel(/^(Language|Sprache)$/).selectOption(locale);
      const name = locale === 'de' ? 'Neue Vorlage speichern' : 'Save new preset';
      const save = page.getByRole('button', {name, exact:true});
      assert.equal(await save.getAttribute('title'), name);
      assert.equal(await save.locator('svg[aria-hidden="true"]').isVisible(), true);
      const initial = await layout();
      const [scope, ...fields] = initial.controls;
      assert.ok(initial.statusBottom < scope.y, 'the scope hint belongs above the toggle');
      assert.ok(fields.every(field => field.height === scope.height));
      if (width >= 1440) {
        assert.ok(initial.labelTops.every(y => y === initial.labelTops[0]));
        assert.ok(fields.every(field => field.y === scope.y));
      }
      await panel.getByRole('button', {name:locale === 'de' ? 'Coach-Filter' : 'Coach filters'}).click();
      await panel.getByText(locale === 'de' ? 'Für das ganze Team verfügbar.' : 'Shared with this team.').waitFor();
      assert.deepEqual(await layout(), initial, `scope switch at ${width}px, ${locale}`);
      await panel.getByRole('button', {name:locale === 'de' ? 'Meine Filter' : 'My filters'}).click();
      const button = await save.boundingBox();
      const register = await page.locator('.clipFilterRegister').boundingBox();
      assert.ok(button.x >= register.x && button.x + button.width <= register.x + register.width);
    }
  }
});

async function showSessionFilters(page) {
  const button = page.locator('.sessionClipFilters .libraryFilterToggle');
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
}

async function selected(page, number) {
  await page.waitForURL(`${base}/sessions/fixture-session?play=fixture-play-${number}`);
  await page.locator(`.playListSelect[aria-current="true"][aria-label^="Play ${number}:"]`).waitFor();
}

test('Film Hub logo and wordmark always open Sessions without remounting the app', async t => {
  const {page, counts, identity} = await fixture(t);
  identity.team_name = 'Long team name '.repeat(12);
  await page.setViewportSize({width:320,height:680});
  await page.goto(base);
  const home = page.getByRole('link', {name:/^Film Hub/});
  const sessions = page.locator('#library-tab-games[aria-selected=true]');
  await sessions.waitFor();
  const baseline = {...counts};
  assert.equal(await home.getAttribute('href'), '/');
  assert.equal(await home.getAttribute('title'), 'Film Hub home');
  assert.ok(await home.evaluate(el => {
    const box = el.getBoundingClientRect();
    const tools = document.querySelector('.accountActions').getBoundingClientRect();
    const wordmark = el.querySelector('strong');
    return box.height >= 44 && box.right <= tools.left &&
      wordmark.scrollWidth <= wordmark.clientWidth &&
      wordmark.getBoundingClientRect().right <= box.right - 3 &&
      document.documentElement.scrollWidth <= innerWidth;
  }));
  await page.locator('#library-search').fill('Practice');
  await page.locator('.allPlaysTab').click();
  await home.locator('.brandMark').click();
  await sessions.waitFor();
  await page.locator('.manageVideosTab').click();
  await home.locator('strong').click();
  await sessions.waitFor();
  await page.locator('.allPlaysTab').click();
  await page.getByRole('button', {name:'Open in session'}).click();
  await selected(page, 1);
  await home.focus();
  await page.keyboard.press('Enter');
  await sessions.waitFor();
  assert.equal(page.url(), base + '/');
  assert.equal(await page.evaluate(() => scrollY), 0);
  assert.equal(await page.locator('#library-search').inputValue(), 'Practice');
  await page.goBack();
  await selected(page, 1);
  await page.locator('.profileButton').click();
  await page.locator('.profilePage').waitFor();
  await home.locator('strong').click();
  await sessions.waitFor();
  assert.equal(page.url(), base + '/');
  await page.goBack();
  await selected(page, 1);
  assert.deepEqual(counts, baseline);
});

test('Film Hub home leaves team management and preserves a cancelled upload queue', async t => {
  const {page} = await fixture(t);
  await page.goto(base + '/profile');
  const home = page.locator('a.teamBrand');
  await page.getByRole('button', {name:'Team members',exact:true}).click();
  await page.getByRole('heading', {name:'Team members'}).waitFor();
  await home.click();
  await page.getByRole('button', {name:/Practice Fixture/}).click();
  await selected(page, 1);
  await page.getByRole('button', {name:'Add clips',exact:true}).click();
  await page.locator('#add-plays-panel input[type=file]').setInputFiles({name:'queued.webm', mimeType:'video/webm', buffer:Buffer.from('fixture')});
  await page.locator('.queueFile strong').waitFor();
  await home.click();
  assert.equal(await answerConfirmation(page, 'Discard', false), 'Discard pending uploads and return to Sessions?');
  await selected(page, 1);
  assert.equal(await page.locator('.queueFile strong').innerText(), 'queued.webm');
  await page.locator('.localeSwitch select').selectOption('de');
  assert.equal(await home.getAttribute('title'), 'Film Hub – Startseite');
  await home.click();
  assert.match(await answerConfirmation(page, 'Verwerfen'), /Ausstehende Uploads/);
  await page.locator('#library-tab-games[aria-selected=true]').waitFor();
});

test('Film Hub home returns from account recovery and a 404 without bypassing login', async t => {
  const {page} = await fixture(t, false);
  for (const [path, heading] of [['/#reset=example','Choose a new password'], ['/unknown-page','Page not found']]) {
    await page.goto(base + path);
    await page.getByRole('heading', {name:heading, exact:true}).waitFor();
    await page.getByRole('link', {name:/^Film Hub/}).click();
    await page.getByRole('heading', {name:'Welcome back', exact:true}).waitFor();
    assert.equal(page.url(), base + '/');
    assert.equal(await page.locator('.libraryTabs').count(), 0);
  }
});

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

test('browser history retraces library tabs, workbook groups and session views without a reload', async t => {
  const {page,counts} = await fixture(t);
  const tab = name=>page.getByRole('tab',{name,exact:true});
  const group = name=>page.locator('.scoutGroups').getByRole('button',{name,exact:true});
  const view = name=>page.locator('.gameViews').getByRole('button',{name,exact:true});
  const isActive = async control => {
    await control.waitFor();
    assert.equal(await control.getAttribute('aria-pressed'),'true');
  };
  await page.goto(base);
  await page.locator('#library-search').fill('Practice');
  const initial = {...counts};
  await tab('Clips').click();
  await page.locator('.allPlaysSearch input').fill('First');
  await tab('Manage videos').click();
  await page.waitForURL(base+'/?view=videos');
  await page.goBack();
  assert.equal(await page.locator('.allPlaysSearch input').inputValue(),'First');
  await page.goBack();
  assert.equal(await page.locator('#library-search').inputValue(),'Practice');
  await page.goForward();
  await page.locator('.libraryBreakdownToggle').click();
  await group('Offense').click();
  await group('Defense').click();
  await page.waitForURL(base+'/?view=breakdown&group=defense');
  await page.goBack();
  await isActive(group('Offense'));
  await page.goForward();
  await isActive(group('Defense'));
  await page.getByRole('button',{name:'Practice Fixture · First play',exact:true}).click();
  await page.waitForURL(base+'/?view=clips');
  await page.getByRole('button',{name:'Open in session',exact:true}).click();
  await selected(page,1);
  await view('Breakdown').click();
  await group('Defense').click();
  const length = await page.evaluate(()=>history.length);
  await view('Breakdown').click();
  await group('Defense').click();
  assert.equal(await page.evaluate(()=>history.length),length);
  await page.waitForURL(base+'/sessions/fixture-session?play=fixture-play-1&view=breakdown&group=defense');
  await view('Stats').click();
  await page.goBack();
  await isActive(group('Defense'));
  await page.goBack();
  await isActive(group('Overview'));
  await page.goForward();
  await isActive(group('Defense'));
  await page.locator('.scoutSheet').getByRole('button',{name:'Second play',exact:true}).click();
  await selected(page,2);
  await page.goBack();
  await isActive(group('Defense'));
  await page.goForward();
  await selected(page,2);
  await page.getByRole('button',{name:'← Library',exact:true}).click();
  await page.waitForURL(base+'/?view=clips');
  assert.equal(await page.locator('.allPlaysSearch input').inputValue(),'First');
  assert.deepEqual(counts,initial);
});

test('history restores the report, its drill-down and the earlier filtered clip separately',async t=>{
  const {page,counts}=await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await showSessionFilters(page);
  await page.locator('.sessionClipFilters .reviewFilter').click();
  await selected(page,2);
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  const stats = page.locator('.gameStats');
  await stats.getByRole('combobox',{name:'Breakdown',exact:true}).selectOption('formation');
  await stats.getByRole('button',{name:'Offense',exact:true}).click();
  await stats.getByLabel('Compare game').selectOption('*');
  await stats.getByRole('combobox',{name:'Show',exact:true}).selectOption('share');
  const trips = stats.getByRole('button',{name:'Formations / motions: Trips, 2 of 3 clips in Practice Fixture'});
  await trips.click();
  await selected(page,1);
  assert.equal(await page.locator('.playPosition').innerText(),'1 / 2');
  await page.goBack();
  await trips.waitFor();
  assert.equal(await stats.getByLabel('Compare game').inputValue(),'*');
  assert.equal(await stats.getByRole('button',{name:'Offense',exact:true}).getAttribute('aria-pressed'),'true');
  await page.goBack();
  await selected(page,2);
  assert.equal(await page.locator('.playPosition').innerText(),'1 / 1');
  await page.goForward();
  await trips.waitFor();
  await page.goForward();
  await selected(page,1);
  assert.equal(await page.locator('.playPosition').innerText(),'1 / 2');
  assert.equal(counts.documents,1);
  await page.goBack();
  await stats.getByRole('button',{name:/Formations \/ motions: Trips.*Comparison Game/}).click();
  await page.waitForURL(base+'/sessions/comparison?play=compare-1');
  await page.goBack();
  await trips.waitFor();
});

test('history keeps mobile data and discussion drafts, recognizes shared views and rejects unsupported views',async t=>{
  const {page}=await fixture(t,true,'player',true);
  await page.setViewportSize({width:390,height:844});
  const path=base+'/sessions/fixture-session?play=fixture-play-1';
  await page.goto(path);
  const nav=page.locator('.compactGameViews');
  await nav.getByRole('button',{name:'Play data'}).tap();
  await nav.getByRole('button',{name:'Discussion'}).tap();
  const draft=page.getByLabel('Your comment');
  await draft.fill('Private history draft');
  await page.goBack();
  await page.waitForURL(path+'&view=data');
  await page.locator('.playMetadata').waitFor();
  await page.goForward();
  assert.equal(await draft.inputValue(),'Private history draft');
  await draft.fill('');
  await page.goto(path+'&view=breakdown&group=defense');
  await page.reload();
  await page.locator('.scoutGroups [aria-label=Defense][aria-pressed=true]').waitFor();
  await page.goto(base+'/?view=videos');
  await page.locator('#library-tab-games[aria-selected=true]').waitFor();
  await page.waitForURL(base+'/');
  await page.goto(base+'/sessions/ungrouped?view=stats');
  await page.waitForURL(base+'/sessions/ungrouped?play=fixture-play-4');
  await page.locator('.playListScroll').waitFor();
  await page.goto(path+'&view=unsupported&group=defense');
  await selected(page,1);
});

test('Back through earlier account entries after Home restores Stats, not the mounted library',async t=>{
  const {page,identity}=await fixture(t);
  identity.memberships=[{team_id:identity.team_id,team_name:identity.team_name,role:identity.role}];
  for (const teams of [false,true]) {
    const path=base+'/sessions/fixture-session?play=fixture-play-1';
    await page.goto(path);
    await selected(page,1);
    await page.locator('.gameViews').getByRole('button',{name:'Stats'}).click();
    const report=page.locator('.gameStats').getByRole('combobox',{name:'Breakdown'});
    await report.selectOption('result');
    await page.locator('.profileButton').click();
    if(teams) {
      await page.locator('.profileTeamLink').click();
      await page.waitForURL(base+'/teams');
    } else await page.locator('#account-tab-Preferences').click();
    await page.locator('a.teamBrand').click();
    await page.locator('#library-search').waitFor();
    if(teams){
      await page.goBack();
      await page.waitForURL(base+'/teams');
    }
    await page.goBack();
    await page.locator('#account-panel-Profile').waitFor();
    await page.goBack();
    await page.waitForURL(path+'&view=stats');
    assert.equal(await report.inputValue(),'result');
    await page.goForward();
    await page.getByRole('button',{name:'Back to film'}).click();
    await page.waitForURL(path+'&view=stats');
    assert.equal(await report.inputValue(),'result');
  }
});

test('history follows admin sections and club changes without carrying forms across clubs', async t=>{
  const { page,identity }=await fixture(t);
  const clubs=[{id:'one',name:'First club',is_admin:true},{id:'two',name:'Second club',is_admin:true}];
  Object.assign(identity,{is_maintainer:true,organizations:clubs});
  await stubManagement(page);
  await page.route('**/mock-api/admin/organizations',route=>route.fulfill({json:clubs}));
  await page.route('**/mock-api/api/organizations/*',route=>route.fulfill({json:{
    ...clubs.find(c=>route.request().url().endsWith('/'+c.id)),teams:[],members:[],invitations:[],
  }}));
  await page.goto(base+'/profile/admin');
  await page.locator('#admin-tab-audit').click();
  await page.goBack();
  await page.locator('#admin-tab-users[aria-selected=true]').waitFor();
  await page.goForward();
  await page.locator('#admin-tab-audit[aria-selected=true]').waitFor();
  await page.goto(base+'/clubs?club=one');
  const button = name=>page.locator('.orgSections').getByRole('button',{name,exact:true});
  const club=page.getByLabel('Switch club');
  await button('Members').click();
  await club.selectOption('two');
  await page.waitForURL(base+'/clubs?club=two');
  await page.goBack();
  await page.waitForURL(base+'/clubs?club=one&section=members');
  await page.locator('.orgSections [aria-pressed=true]').filter({hasText:'Members'}).waitFor();
  assert.equal(await club.inputValue(),'one');
  await page.goBack();
  await page.locator('.orgSections [aria-pressed=true]').filter({hasText:'Teams'}).waitFor();
  await page.goForward();
  await page.goForward();
  await page.waitForURL(base+'/clubs?club=two');
  await page.locator('.orgSections [aria-pressed=true]').filter({hasText:'Teams'}).waitFor();
  assert.equal(await club.inputValue(),'two');
  await button('Settings').click();
  const name = page.locator('.clubSettings input[name=name]');
  await name.fill('Unsaved second club');
  await page.goBack();
  await page.locator('.orgSections [aria-pressed=true]').filter({hasText:'Teams'}).waitFor();
  await page.goBack();
  await page.locator('.orgSections [aria-pressed=true]').filter({hasText:'Members'}).waitFor();
  await page.goForward();
  await page.goForward();
  assert.equal(await name.inputValue(),'Unsaved second club');
  assert.equal(await club.inputValue(),'two');
  assert.ok(!page.url().includes('Unsaved'));
});

test('role workspace refresh preserves the permitted clip, removes disabled tools and cannot elevate a member', async t => {
  const {page,identity,counts}=await fixture(t,true,'player');
  Object.assign(identity,{user_id:'viewer',workspace:{revision:1,start:'clips',tools:['clips','stats','comments','upload','videos']}});
  await page.goto(base);
  await page.locator('#library-tab-plays[aria-selected=true]').waitFor();
  assert.equal(await page.locator('#library-tab-videos').count(),0);
  const clip=base+'/sessions/fixture-session?play=fixture-play-2';
  await page.goto(clip+'&view=stats');
  await page.getByRole('button',{name:'Stats',exact:true,pressed:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Add clips',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'Export CSV',exact:true}).count(),0);
  const documents=counts.documents;
  identity.workspace={revision:2,start:'sessions',tools:[]};
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.waitForURL(clip);
  await page.locator('video[src*="fixture-play-2"]').waitFor();
  assert.equal(counts.documents,documents);
  assert.equal(await page.getByRole('button',{name:'Stats',exact:true}).count(),0);
  assert.equal(await page.getByRole('tab',{name:'Discussion'}).count(),0);
  await page.goto(base+'/?view=breakdown');
  await page.waitForURL(base+'/');
  await page.locator('#library-tab-games[aria-selected=true]').waitFor();
  assert.equal(await page.locator('#library-tab-plays').count(),0);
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

test('paired entry window follows clip selection and shares autosaved edits', async t => {
  const { page, films } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Open entry window', exact: true }).click();
  const popup = await popupPromise;
  await popup.locator('.focusedPlayEntry').waitFor();
  await popup.locator('.playMetadata[aria-label="Play information for First play"]').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('entry'), null);
  await page.getByRole('button', { name: 'Play 2: Second play', exact: true }).click();
  await popup.locator('.playMetadata[aria-label="Play information for Second play"]').waitFor();
  await popup.locator('.entryCurrentClip').filter({ hasText: 'Second play' }).waitFor();
  await popup.reload();
  await popup.locator('.focusedPlayEntry').waitFor();
  await popup.locator('.playMetadata[aria-label="Play information for Second play"]').waitFor();
  await popup.getByRole('tab', { name: 'Offense', exact: true }).click();
  await popup.locator('[name=formation]').fill('Wing');
  await popup.locator('.playMetadata').getByRole('status').filter({ hasText: /^Saved$/ }).waitFor();
  assert.equal(await page.locator('.playListSelect[aria-current="true"]').getAttribute('aria-label'), 'Play 2: Second play');
  assert.equal(films[1].formation, 'Wing');
  assert.equal(await popup.getByRole('button', { name: 'Undo', exact: true }).count(), 0);
  await popup.close();
  await page.evaluate(() => { window.open = () => null; });
  await page.getByRole('button', { name: 'Open entry window', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'entry window was blocked' }).waitFor();
});

test('German session filters, logger, drawing controls and detached entry keep canonical data', async t => {
  const { page, films } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.getByRole('button', {name:'← Bibliothek'}).waitFor();
  const filters = page.getByRole('region', {name:'Clip-Filter'});
  await showSessionFilters(page);
  const filterTabs = filters.getByRole('tablist', {name:'Clip-Filterbereiche'});
  await filterTabs.getByRole('tab', {name:'Offense', exact:true}).click();
  const formation = filters.getByRole('combobox', {name:'Formation'});
  await formation.fill('Trip');
  assert.equal(await page.locator('.playListSelect').count(), 2);
  await formation.press('ArrowDown');
  await formation.press('Enter');
  assert.equal(await formation.inputValue(), 'Trips');
  assert.equal(await page.locator('.playListSelect').count(), 2);
  assert.equal(await films[0].formation, 'Trips');
  await filters.getByRole('button', {name:'Filter zurücksetzen'}).click();
  const metadata = page.locator('.playMetadata');
  await metadata.getByRole('tab', {name:'Allgemein', exact:true}).click();
  await metadata.getByRole('button', {name:'First Down'}).click();
  await page.waitForFunction(() => document.querySelector('.playMetadata .saveIndicator.saved'));
  assert.equal(films[0].scout.line_to_gain, 'FD');
  await metadata.getByRole('tab', {name:'Offense', exact:true}).click();
  await metadata.getByRole('button', {name:'Links'}).click();
  await page.waitForFunction(() => document.querySelector('.playMetadata .saveIndicator.saved'));
  assert.equal(films[0].scout.side, 'Left');
  assert.equal(films[0].title, 'First play');
  await page.getByRole('button', {name:'Zeichnen', exact:true}).waitFor();
  await page.getByRole('button', {name:'Zeichnen', exact:true}).click();
  await page.getByRole('button', {name:'Stifteinstellungen'}).click();
  assert.equal(await page.getByLabel('Strichstil').getByRole('button', {name:'Durchgezogen'}).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', {name:'Zeichnen', exact:true}).click();
  const popupPromise = page.waitForEvent('popup');
  await metadata.getByRole('button', {name:'Eingabefenster öffnen'}).click();
  const popup = await popupPromise;
  await popup.locator('.focusedPlayEntry').waitFor();
  await popup.getByRole('form', {name:'Spielzuginformationen für First play'}).waitFor();
  assert.equal(await popup.locator('html').getAttribute('lang'), 'de');
  await popup.getByRole('tab', {name:'Offense', exact:true}).click();
  assert.equal(await popup.getByRole('button', {name:'Links'}).getAttribute('aria-pressed'), 'true');
  await popup.close();
});

test('named playbook values appear as formation-dependent field suggestions', async t => {
  const { page } = await fixture(t);
  const presets = [
    { id: 'one', unit: 'O', name: 'Trips Mesh', position: 0, fields: { formation: 'Trips', offense_call: 'Mesh' } },
    { id: 'two', unit: 'O', name: 'Bunch Flood', position: 1, fields: { formation: 'Bunch', offense_call: 'Flood' } },
  ];
  await page.route('**/mock-api/api/playbook', route => route.fulfill({ json: presets }));
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  await page.locator('[name=offense_call]').click();
  await page.getByRole('option', {name:'Mesh', exact:true}).waitFor();
  assert.deepEqual(await page.getByRole('listbox', {name:'Play choices'}).getByRole('option').allTextContents(), ['Mesh']);
  await page.locator('[name=formation]').fill('Bunch');
  await page.locator('[name=offense_call]').click();
  assert.deepEqual(await page.getByRole('listbox', {name:'Play choices'}).getByRole('option').allTextContents(), ['Flood']);
});

test('a shared clip link survives sign-in', async t => {
  const { page } = await fixture(t, false);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-2`);
  await page.locator('#account-email').fill('fixture@example.test');
  await page.locator('#account-password').fill('synthetic fixture password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await selected(page, 2);
  await page.getByLabel('My profile').click();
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
  assert.equal(await page.getByRole('button', { name: 'Add clips', exact: true }).isDisabled(), true);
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

test('compact local upload queue keeps names, controls, progress and stop available on touch', async t => {
  const { page, films } = await fixture(t, true, 'coach', true);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let uploads = 0;
  await page.route('**/mock-api/api/films', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    uploads++;
    await gate;
    return route.fulfill({ status: 201, json: { ...films[0], id: 'local-' + uploads } });
  });
  await page.goto(base + '/sessions/fixture-session');
  await page.getByRole('button', {name:'Add clips', exact:true}).click();
  const panel = page.locator('#add-plays-panel');
  const longName = 'Wide camera – '.repeat(11) + 'Clip_017.webm';
  const names = [longName, 'Clip_018.webm', 'Clip_019.webm'];
  await panel.locator('input[type=file]').setInputFiles(names.map(name => ({
    name, mimeType:'video/webm', buffer:Buffer.alloc(1024)
  })));
  const queue = panel.getByRole('list', {name:'Upload queue'});
  await queue.waitFor();
  assert.deepEqual(await queue.locator('strong').allTextContents(), names);
  for (const [width, theme] of [[1440, 'light'], [390, 'dark'], [320, 'light']]) {
    await page.setViewportSize({width, height:800});
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
    await assertCompactQueue(queue, width);
    for (const locale of ['de', 'en']) {
      await page.locator('.localeSwitch select').selectOption(locale);
      assert.ok(await panel.locator('.queueHeading').evaluate(row => {
        const buttons = [...row.querySelectorAll('button')];
        return row.getBoundingClientRect().height <= 42 && row.scrollWidth <= row.clientWidth + 1 &&
          buttons.length === 2 && buttons.every(button => button.clientHeight >= 38 && button.scrollWidth <= button.clientWidth + 1) &&
          buttons[1].getBoundingClientRect().bottom <= row.nextElementSibling.getBoundingClientRect().top;
      }), 'wrap and upload share the queue header at ' + width);
    }
  }
  const wrap = panel.getByRole('button', {name:'Wrap file names'});
  await wrap.tap();
  assert.equal(await wrap.getAttribute('aria-pressed'), 'true');
  const firstName = queue.locator('strong').first();
  assert.ok(await firstName.evaluate(el => el.clientHeight > 40 && el.scrollWidth <= el.clientWidth + 1));
  await wrap.tap();
  await panel.getByRole('button', {name:'Move Clip_018.webm earlier'}).tap();
  await panel.getByRole('button', {name:'Remove from queue: Clip_019.webm'}).tap();
  assert.deepEqual(await queue.locator('strong').allTextContents(), ['Clip_018.webm', longName]);
  await panel.getByRole('button', {name:'Upload 2 clips'}).tap();
  try {
    await panel.getByRole('progressbar', {name:'Uploading Clip_018.webm'}).waitFor();
    await assertCompactQueue(queue, 320);
    await panel.getByRole('button', {name:'Stop after current file'}).tap();
  } finally {
    release();
  }
  await panel.getByText('Stopped after the current file. Completed uploads are saved.').waitFor();
  assert.equal(uploads, 1);
  await panel.getByRole('button', {name:'Upload 1 clip'}).tap();
  await panel.getByText('1 uploaded.', {exact:true}).waitFor();
  assert.equal(uploads, 2);
});

async function assertCompactQueue(queue, width) {
  const compact = await queue.evaluate(list => {
    const bounds = list.getBoundingClientRect();
    return list.scrollWidth <= list.clientWidth + 1 && bounds.right <= innerWidth &&
      [...list.children].every(row => {
        const controls = [...row.querySelectorAll('button')].map(button => button.getBoundingClientRect());
        const file = row.querySelector('.queueFile').getBoundingClientRect();
        return row.getBoundingClientRect().height <= (innerWidth > 600 ? 42 : 48) &&
          controls.length === 3 && controls.every(button => button.width >= 32 &&
            button.left >= file.right && button.right <= bounds.right && button.top === controls[0].top);
      });
  });
  assert.ok(compact, width + 'px upload rows should keep all controls beside the filename');
}

test('pCloud password challenge, nested folders and explicit queue retry preserve session and order', async t=>{
  const {page,identity,films}=await fixture(t);
  identity.memberships=[{team_id: identity.team_id,team_name:identity.team_name,role:identity.role}];
  const link='https://e.pcloud.link/publink/show?code=exampleOnly',password='demo phrase';
  const requests=[],imports=[];
  const files=[
    {fileid:'10000000000000001',name:'Play 10.mp4',folders:['Week 1','Morning'],size:4096},
    {fileid:'2',name:'Play 2.mp4',folders:['Week 1','Morning'],size:4096},
    {fileid:'3',name:'Warmup.webm',folders:['Week 1','Evening'],size:1000},
    {fileid:'4',name:'Away.webm',folders:['Week 2'],size:800},
    {fileid:'5',name:'Team.webm',folders:[],size:800},
  ];
  await page.route('**/mock-api/api/pcloud/**',async route=>{
    const req=route.request(),data=req.postDataJSON();
    assert.equal(req.method(),'POST');
    assert.equal(req.headers()['x-filmhub-team'],identity.team_id);
    assert.equal(data.link,link);
    assert.equal(new URL(req.url()).search,'');
    if(req.url().endsWith('/resolve')){
      requests.push(data);
      if(!data.password)return route.fulfill({status:400,json:{detail:'pCloud password required.'}});
      if(data.password!==password)return route.fulfill({status:400,json:{detail:'Incorrect pCloud password.'}});
      return route.fulfill({json:{name:'Training',folder:true,files,skipped:1}});
    }
    assert.equal(data.game_id,'fixture-session');
    assert.equal(data.password,password);
    imports.push(data.fileid);
    if(imports.length===2)return route.abort();
    return route.fulfill({status:201,json:{...films[0],id:'import-'+data.fileid,position:6+imports.length}});
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  const panel=page.locator('#add-plays-panel');
  const button=name=>panel.getByRole('button',{name,exact:true});
  await page.getByRole('button',{name:'Add clips',exact:true}).click();
  await panel.getByRole('button',{name:/pCloud/}).click();
  const field=panel.getByLabel('pCloud link password');
  assert.equal(await field.count(),0);
  await panel.getByLabel('pCloud file or folder link').fill(link);
  await button('Open link').click();
  await field.waitFor();
  assert.equal(await field.getAttribute('type'),'password');
  await field.fill('wrong');
  await button('Unlock').click();
  await panel.getByText('Incorrect pCloud password.').waitFor();
  assert.equal(await field.inputValue(),'');
  await field.fill(password);
  await field.press('Enter');
  const folder=panel.getByLabel('Folder (includes subfolders)');
  await folder.selectOption('Week 1');
  assert.equal(await panel.getByRole('checkbox').count(),3);
  assert.deepEqual(requests,[{link},{link,password:'wrong'},{link,password}]);
  await folder.selectOption('Week 1/Morning');
  assert.equal(await panel.getByRole('checkbox').count(),2);
  assert.deepEqual(await panel.locator('.sharedFolder').allTextContents(), ['Week 1 / Morning']);
  assert.ok(await panel.getByRole('checkbox', {name:'Week 1 / Morning / Play 2.mp4'}).isChecked());
  await button('Clear selection').click();
  assert.ok(await button('Add to queue (0)').isDisabled());
  await button('Select all').click();
  await button('Add to queue (2)').click();
  assert.deepEqual(await panel.locator('.queueFile strong').allTextContents(),['Play 2.mp4','Play 10.mp4']);
  assert.deepEqual(imports,[]);
  assert.equal(await panel.getByLabel('pCloud file or folder link').inputValue(),'');
  assert.equal(await page.evaluate(secret=>[localStorage,sessionStorage].some(storage=>JSON.stringify(storage).includes(secret)),password),false);
  await button('Move Play 10.mp4 earlier').click();
  await button('Import 2 clips').click();
  await panel.getByText('Connection lost. Check the library before retrying this file.').waitFor();
  assert.deepEqual(imports,['10000000000000001','2']);
  await button('Retry Play 2.mp4').click();
  await panel.getByText('1 uploaded.', {exact:true}).waitFor();
  assert.deepEqual(imports,['10000000000000001','2','2']);
  assert.equal(await panel.locator('.queueFile small').filter({hasText:'uploaded'}).count(),2);
});

test('pCloud paused batch resumes once in order and skips completed files',async t=>{
  const {page,films}=await fixture(t);
  const files=['1','2','3'].map(fileid=>({fileid,name:'Clip '+fileid+'.mp4',size:1024,folders:[]}));
  const imports=[];
  await page.route('**/mock-api/api/pcloud/resolve',route=>route.fulfill({json:{name:'Practice',files,skipped:0}}));
  await page.route('**/mock-api/api/pcloud/import',route=>{
    const {fileid,game_id}=route.request().postDataJSON();
    assert.equal(game_id,'fixture-session');
    imports.push(fileid);
    if(imports.length===2)return route.fulfill({status:502,json:{detail:'Could not reach pCloud. Try again.'}});
    return route.fulfill({status:201,json:{...films[0],id:'import-'+fileid}});
  });
  await page.goto(base+'/sessions/fixture-session');
  await page.getByRole('button',{name:'Add clips',exact:true}).click();
  const panel=page.locator('#add-plays-panel');
  const button=name=>panel.getByRole('button',{name,exact:true});
  await panel.getByRole('button',{name:/pCloud/}).click();
  await panel.getByLabel('pCloud file or folder link').fill('https://e.pcloud.link/sample');
  await button('Open link').click();
  await button('Add to queue (3)').click();
  await button('Import 3 clips').click();
  await button('Retry and continue (2)').waitFor();
  assert.deepEqual(imports,['1','2']);
  await page.setViewportSize({width:320,height:780});
  await page.locator('.localeSwitch select').selectOption('de');
  await panel.getByText('Import pausiert. 1/3 hochgeladen',{exact:true}).waitFor();
  const resume=button('Erneut versuchen & weiter (2)');
  await resume.waitFor();
  assert.ok(await resume.evaluate(el=>el.getBoundingClientRect().right<=innerWidth && el.scrollWidth<=el.clientWidth+1));
  await resume.click();
  await panel.getByText('2 hochgeladen.',{exact:true}).waitFor();
  assert.deepEqual(imports,['1','2','2','3']);
  assert.equal(await panel.locator('.queueFile small').filter({hasText:'Hochgeladen'}).count(),3);
  assert.equal(await panel.getByRole('alert').count(),0);
});

test('pCloud import errors use the current language, not the one used when queueing', async t=>{
  const {page}=await fixture(t);
  const video={fileid:'1',name:'Practice.mp4',folders:[],size:800};
  await page.route('**/mock-api/api/pcloud/resolve',route=>route.fulfill({json:{name:video.name,files:[video],skipped:0}}));
  await page.route('**/mock-api/api/pcloud/import',route=>route.fulfill({status:400,json:{detail:'pCloud password required.'}}));
  await page.goto(base+'/sessions/fixture-session');
  await page.getByRole('button',{name:'Add clips',exact:true}).click();
  const panel=page.locator('#add-plays-panel');
  await panel.getByRole('button',{name:/pCloud/}).click();
  await panel.getByLabel('pCloud file or folder link').fill('https://e.pcloud.link/sample');
  await panel.getByRole('button',{name:'Open link'}).click();
  await panel.getByRole('button',{name:'Add to queue (1)'}).click();
  const language=page.locator('.localeSwitch select');
  await language.selectOption('de');
  await panel.getByRole('button',{name:'1 Clip importieren'}).click();
  const error=panel.getByRole('alert');
  await error.waitFor();
  assert.equal(await error.innerText(),'Passwort geändert. Entferne das Video und öffne den Link erneut.');
  await language.selectOption('en');
  assert.equal(await error.innerText(),'Password changed. Remove this video and open the link again.');
});

test('pCloud flat and empty shares handle long names without a folder or password prompt', async t=>{
  const {page}=await fixture(t);
  const files=Array.from({length:81},(_,i)=>({fileid:String(i),name:'Week'.repeat(28)+i+'.mp4',size:102400,folders:[]}));
  await page.route('**/mock-api/api/pcloud/resolve',route=>route.fulfill({json:{name:'Game',folder:true,files:route.request().postDataJSON().link.endsWith('empty')?[]:files,skipped:0}}));
  await page.goto(base+'/sessions/fixture-session');
  await page.setViewportSize({width:320,height:780});
  await page.locator('.localeSwitch select').selectOption('de');
  await page.getByRole('button',{name:'Clips hinzufügen',exact:true}).click();
  const panel=page.locator('#add-plays-panel');
  await panel.getByRole('button',{name:/pCloud/}).click();
  const link=panel.getByLabel('pCloud-Datei- oder Ordnerlink');
  await link.fill('https://e.pcloud.link/empty');
  await link.press('Enter');
  await panel.getByText('Keine MP4- oder WebM-Videos gefunden.').waitFor();
  await link.fill('https://e.pcloud.link/flat');
  await link.press('Enter');
  await panel.getByText('81/81 ausgewählt').waitFor();
  assert.equal(await panel.locator('input[type=password],select').count(),0);
  assert.equal(await panel.getByRole('checkbox').count(),81);
  const rows = panel.locator('.sharedVideos label');
  assert.ok(await rows.evaluateAll(items => items.every(row => row.getBoundingClientRect().height <= 40)));
  const wrap = panel.getByRole('button', {name:'Dateinamen umbrechen'});
  await wrap.click();
  const name = rows.first().locator('strong');
  assert.equal(await name.textContent(), files[0].name);
  assert.ok(await name.evaluate(el => el.clientHeight > 40 && el.scrollWidth <= el.clientWidth + 1));
  await wrap.click();
  const first = panel.getByRole('checkbox').first();
  const geometry = () => panel.evaluate(el =>
    [...el.querySelectorAll('.sharedSelection button, .sharedVideos label:first-child input')].map(control => {
      const {x, y, width, height} = control.getBoundingClientRect();
      return {x, y, width, height};
    })
  );
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({width,height:780});
    let reference;
    for (const locale of ['en', 'de']) {
      await page.locator('.localeSwitch select').selectOption(locale);
      await first.check();
      const clear = panel.getByRole('button', {name:locale === 'de' ? 'Auswahl löschen' : 'Clear selection', exact:true});
      await clear.waitFor();
      const before = await geometry();
      assert.equal(before.length, 4);
      assert.ok(before.slice(0, 3).every(box => box.height >= 40 && box.width >= 40 && box.y === before[0].y));
      assert.ok(await panel.locator('.sharedSelection').evaluate(row => {
        const bounds = row.getBoundingClientRect();
        const controls = [...row.children].map(el => el.getBoundingClientRect());
        const action = row.querySelector('.primary');
        return bounds.height <= 42 && controls.every((box, i) =>
          box.left >= (i ? controls[i-1].right : bounds.left) && box.right <= bounds.right+1) &&
          !action.innerText.includes('81') && action.scrollWidth <= action.clientWidth + 1;
      }), 'one compact action row without duplicate counts at ' + width);
      const positions = before.slice(0,3).map(({x,width,height}) => [x,width,height]);
      if (reference) assert.deepEqual(positions, reference, 'translation keeps the toolbar aligned');
      reference = positions;
      await first.uncheck();
      const select = panel.getByRole('button', {name:locale === 'de' ? 'Alle auswählen' : 'Select all', exact:true});
      await select.waitFor();
      assert.deepEqual(await geometry(), before, locale + ' selection controls must stay in place');
      await select.press('Space');
      await clear.press('Enter');
      await panel.locator('.sharedSelection [role=status]').filter({hasText:'0/81'}).waitFor();
      assert.deepEqual(await geometry(), before, 'zero selected must not move controls');
      assert.ok(await panel.locator('.sharedSelection .primary').isDisabled());
      await select.press('Space');
      await first.uncheck();
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth));
    }
  }
  await panel.getByText('80/81 ausgewählt').waitFor();
  assert.ok(await panel.locator('.sharedVideos').evaluate(el=>el.scrollHeight>el.clientHeight&&el.scrollWidth<=el.clientWidth+1));
  await panel.locator('.sharedSelection .primary').click();
  const queue = panel.getByRole('list', {name:'Warteschlange'});
  assert.equal(await queue.locator('li').count(), 80);
  await assertCompactQueue(queue, 320);
});

test('the upload panel exposes pCloud and retains its queue across clip changes', async t => {
  const { page } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  await page.route('**/mock-api/api/pcloud/resolve', route => route.fulfill({ json: { url: 'https://c1.pcloud.com/video.mp4', filename: 'video.mp4', name:'video.mp4', files:[{fileid:'13',name:'video.mp4',size:400,folders:[]}], skipped:0 } }));
  await page.getByRole('button', { name: 'Add clips', exact: true }).click();
  const panel = page.locator('#add-plays-panel');
  assert.equal(await panel.getAttribute('aria-labelledby'), 'add-plays-heading');
  assert.equal(await page.locator('#add-plays-heading').textContent(), 'Practice Fixture');
  assert.ok((await page.locator('#add-plays-heading').boundingBox()).width <= 1);
  await panel.getByRole('button', { name: /pCloud/ }).click();
  await panel.getByLabel('pCloud file or folder link').fill('https://u.pcloud.link/publink/show?code=test');
  await panel.getByRole('button', { name: 'Open link' }).click();
  await panel.getByRole('link', { name: 'Download video.mp4' }).waitFor();
  const linkField = panel.getByLabel('pCloud file or folder link');
  assert.equal(await linkField.count(), 0, 'resolved share does not expose the link or leave the keyboard open');
  await panel.getByRole('button', {name:'Use another link'}).press('Enter');
  await page.waitForFunction(() => document.activeElement?.type === 'url');
  assert.equal(await linkField.inputValue(), '');
  assert.equal(await panel.locator('.sharedResults').count(), 0);
  await panel.getByRole('button', { name: /Local files/ }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#add-plays-panel .chooseFiles').click();
  await (await chooser).setFiles({ name: 'synthetic.mp4', mimeType: 'video/mp4', buffer: Buffer.from('fixture') });
  await page.locator('.queueFile strong').filter({ hasText: 'synthetic.mp4' }).waitFor();
  await page.getByLabel('My profile').click();
  await page.getByRole('tab', { name: 'Security', exact: true }).click();
  await page.getByRole('heading', { name: 'Change password' }).waitFor();
  assert.equal(await panel.isVisible(), false);
  await page.getByRole('button', { name: 'Back to film' }).click();
  await panel.locator('.queueFile strong').filter({ hasText: 'synthetic.mp4' }).waitFor();
  await page.getByRole('button', { name: 'Play 2: Second play', exact: true }).click();
  await selected(page, 2);
  assert.equal(await page.locator('.queueFile strong').textContent(), 'synthetic.mp4');
  await page.locator('#add-plays-heading').getByText('Practice Fixture').waitFor();
});

test('cross-session Clips tab restores its own playlist position and follows selection without moving the page', async t => {
  const {page, films} = await fixture(t);
  const clip = films[0];
  films.splice(0, films.length, ...Array.from({length:78}, (_, i) => ({
    ...clip,id:'clip-'+i, title:'Play '+(i+1), position:i+1, status:'failed',
  })));
  await page.setViewportSize({width:1440,height:800});
  await page.goto(base);
  await page.locator('.allPlaysTab').click();
  const list = page.locator('.allPlaysList');
  const current = list.locator('[aria-current=true]');
  const checkVisible = async number => {
    await current.getByText('Play '+number, {exact:true}).waitFor();
    assert.equal(await current.locator('strong').innerText(),'Play '+number);
    const item = await current.boundingBox(), frame = await list.boundingBox();
    assert.ok(item.y >= frame.y - 1 && item.y+item.height <= frame.y+frame.height + 1,
      JSON.stringify({number,item,frame}));
  };
  await list.getByRole('button').nth(59).click();
  await checkVisible(60);
  const before = await list.evaluate(el=>el.scrollTop);
  assert.ok(before>0);
  await page.getByRole('button',{name:'Open in session'}).click();
  await page.waitForURL(base+'/sessions/fixture-session?play=clip-59');
  await page.getByRole('button',{name:'← Library'}).click();
  await checkVisible(60);
  assert.equal(await list.evaluate(el=>el.scrollTop),before);
  await page.setViewportSize({width:390,height:844});
  const next=page.getByRole('button',{name:'Next play',exact:true});
  await next.scrollIntoViewIfNeeded();
  const scrollY = await page.evaluate(()=>window.scrollY);
  for(let i=61;i<=72;i++){
    await next.click();
    await checkVisible(i);
  }
  assert.equal(await page.evaluate(()=>window.scrollY),scrollY);
  await page.locator('.allPlaysSearch input').fill('Play 72');
  assert.equal(await list.evaluate(el=>el.scrollTop),0);
  await page.locator('.allPlaysSearch input').clear();
  await checkVisible(72);
});

test('compact review opens Clips first and keeps playback and comment drafts across panels', async t => {
  for (const role of ['coach','player']) {
    const {page} = await fixture(t,true,role,true);
    await page.setViewportSize({width:390,height:844});
    await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
    await selected(page,1);
    const nav = page.locator('.compactGameViews');
    const view = name=>nav.getByRole('button',{name,exact:true});
    await view('Clips').waitFor();
    assert.equal(await view('Clips').getAttribute('aria-pressed'),'true');
    assert.equal(await view('Breakdown').count(),1);
    const player = await page.locator('.cinemaPlayer').boundingBox();
    const rows = await page.locator('.playListScroll').boundingBox();
    // Even the mock's unavailable-media message must leave two clips visible.
    assert.ok(rows.y - (player.y + player.height) <= 135);
    const second = await page.locator('.playListSelect').nth(1).boundingBox();
    assert.ok(second.y + second.height <= 844);
    assert.equal(await page.locator('.reviewDetails').isVisible(),false);
    assert.equal(await page.locator('.sessionClipFilters .libraryFilterToggle').getAttribute('aria-expanded'),'false');
    await mockDrawingVideo(page,4);
    const video=await page.locator('video').elementHandle();
    await video.evaluate(el=>el.play());
    await view('Discussion').tap();
    const comment=page.getByLabel('Your comment');
    await comment.fill('Pending note');
    for (const name of ['Play data','Stats','Breakdown','Clips','Discussion']){
      await view(name).tap();
      assert.equal(await view(name).getAttribute('aria-pressed'),'true');
      assert.ok(await video.evaluate(el=>el===document.querySelector('video') && !el.paused && el.currentTime===4));
      assert.equal(await page.locator('.playListScroll').isVisible(),name==='Clips');
      assert.equal(await page.locator('.playMetadata').isVisible(),name==='Play data');
      if (name==='Stats' || name==='Breakdown') {
        await page.getByRole('button',{name:'Expand video to browser width',exact:true}).tap();
        assert.equal(await view('Clips').getAttribute('aria-pressed'),'true');
        assert.equal(await page.locator('.playListScroll').isVisible(),true);
        assert.equal(await page.locator('.gameStats:visible, .scoutSheet:visible').count(),0);
        await page.getByRole('button',{name:'Restore video and play information',exact:true}).tap();
        assert.equal(await view(name).getAttribute('aria-pressed'),'true');
        assert.equal(await page.locator(name==='Stats'?'.gameStats':'.scoutSheet').isVisible(),true);
      }
    }
    assert.equal(await comment.inputValue(),'Pending note');
    await page.setViewportSize({width:1280,height:800});
    await page.locator('.playListScroll').waitFor();
    assert.equal(await page.locator('.playMetadata').isVisible(),true);
    await page.setViewportSize({width:390,height:844});
    await view('Discussion').waitFor();
    assert.equal(await comment.inputValue(),'Pending note');
    await view('Stats').tap();
    await page.setViewportSize({width:1440,height:850});
    await nav.waitFor({state:'detached'});
    await page.locator('.gameStats').waitFor();
    await page.setViewportSize({width:390,height:844});
    await view('Discussion').tap();
    assert.equal(await comment.inputValue(),'Pending note');
  }
});

test('comment drafts follow their clip after autoplay, clear on post and expire with the session', async t => {
  const {page} = await fixture(t,true,'player',true);
  await page.setViewportSize({width:390,height:844});
  const play = number=>base+'/sessions/fixture-session?play=fixture-play-'+number;
  await page.goto(play(1));
  await selected(page,1);
  await mockDrawingVideo(page,4);
  const comments = page.locator('.compactGameViews').getByRole('button',{name:'Discussion',exact:true});
  await comments.tap();
  const draft = page.getByLabel('Your comment');
  async function readyForClip(number) {
    await page.waitForURL(play(number) + "&view=comments");
    await page.locator('.cinemaPlayer').getByRole('heading', {
      name:number===1?'First play':'Second play', exact:true,
    }).waitFor();
    await page.locator('.playComments textarea:enabled').waitFor();
  }
  await readyForClip(1);
  await draft.fill('First draft');
  await page.locator('video').evaluate(video=>video.dispatchEvent(new Event('ended')));
  await readyForClip(2);
  assert.equal(await draft.inputValue(),'');
  await draft.fill('Second draft');
  await page.getByRole('button',{name:'Previous play',exact:true}).tap();
  await readyForClip(1);
  assert.equal(await draft.inputValue(),'First draft');
  await page.getByRole('button',{name:'Post comment',exact:true}).tap();
  await page.locator('.commentList article').getByText('First draft',{exact:true}).waitFor();
  assert.equal(await draft.inputValue(),'');
  await page.getByRole('button',{name:'Next play',exact:true}).tap();
  await readyForClip(2);
  assert.equal(await draft.inputValue(),'Second draft');
  await page.getByRole('button',{name:'Previous play',exact:true}).tap();
  await readyForClip(1);
  assert.equal(await draft.inputValue(),'');
  await draft.fill('Private draft');
  await page.evaluate(()=>window.dispatchEvent(new Event('filmhub-session-expired')));
  await page.locator('#account-email').fill('fixture@example.test');
  await page.locator('#account-password').fill('synthetic fixture password');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await comments.tap();
  await readyForClip(1);
  assert.equal(await draft.inputValue(),'');
});

test('session filter disclosure keeps badges, search and removable criteria usable after closing',async t=>{
  const {page,films}=await fixture(t);
  films[2].formation='Trips Left';
  await page.setViewportSize({width:320,height:800});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  const register=page.getByRole('region',{name:'Clip filters'});
  const toggle=register.getByRole('button',{name:'Filters',exact:true});
  const search=register.getByRole('combobox',{name:'Search clips'});
  const tracks=()=>register.locator('#clip-search,.libraryFilterToggle,.columnPicker summary,.libraryResultCount').evaluateAll(nodes=>nodes.map(el=>{
    const {x,width,height}=el.getBoundingClientRect();return [x,width,height];
  }));
  const before=await tracks();
  await toggle.press('Enter');
  await register.getByLabel('Tag',{exact:true}).selectOption('Pass');
  await register.getByRole('tab',{name:'Offense',exact:true}).click();
  const formation=register.getByRole('combobox',{name:'Formation'});
  await formation.fill('Trips');
  await formation.press('Enter');
  await formation.press('Escape');
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');
  assert.equal(await toggle.locator('.libraryFilterCount').innerText(),'2');
  assert.equal(await page.locator('.playListSelect').count(),1);
  assert.deepEqual(await tracks(),before);
  await register.getByRole('button',{name:'Remove filter: Formation: Trips'}).click();
  assert.equal(await page.locator('.playListSelect').count(),2);
  await search.fill('Third');
  assert.equal(await page.locator('.playListSelect').count(),2);
  assert.equal(await toggle.locator('.libraryFilterCount').innerText(),'1');
  await selected(page,1);
  await search.press('Enter');
  await selected(page,3);
  assert.equal(await page.locator('.playListSelect').count(),1);
  await register.getByRole('button',{name:'Clear filters'}).click();
  assert.equal(await page.locator('.playListSelect').count(),3);
  assert.equal(await search.inputValue(),'');
  assert.deepEqual(await tracks(),before);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test('clip search drafts leave selection, playback and layout alone until a filter is applied', async t => {
  const { page } = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-2');
  await selected(page, 2);
  const register = page.locator('.sessionClipFilters');
  const search = register.locator('#clip-search');
  const snapshot = () => register.evaluate(bar => ({
    url: location.href,
    video: document.querySelector('video')?.src,
    current: document.querySelector('.playListSelect[aria-current=true]')?.getAttribute('aria-label'),
    rows: Array.from(document.querySelectorAll('.playListSelect'), row => row.getAttribute('aria-label')),
    count: bar.querySelector('.libraryResultCount').textContent,
    badge: bar.querySelector('.libraryFilterCount')?.textContent,
    filters: bar.querySelector('.libraryActiveFilters')?.textContent,
    empty: !!bar.querySelector('.emptyState'),
    height: bar.getBoundingClientRect().height,
  }));
  const initial = await snapshot();
  const video = await page.locator('video').elementHandle();
  assert.match(initial.video, /fixture-play-2\/video$/);
  await search.fill('does not match');
  await register.getByRole('option', {name:'Search: does not match'}).waitFor();
  assert.deepEqual(await snapshot(), initial);
  await search.press('Escape');
  await search.press('Tab');
  assert.equal(await search.inputValue(), 'does not match');
  assert.deepEqual(await snapshot(), initial);
  await search.fill('Trips');
  await search.press('ArrowDown');
  await search.press('ArrowUp');
  assert.deepEqual(await snapshot(), initial);
  assert.ok(await video.evaluate(node => node === document.querySelector('video')));
  await search.press('Enter');
  await selected(page, 1);
  const stacked = await snapshot();
  assert.equal(stacked.rows.length, 2);
  assert.equal(stacked.badge, '1');
  assert.match(stacked.video, /fixture-play-1\/video$/);
  await search.fill('Third');
  await search.press('Tab');
  assert.deepEqual(await snapshot(), stacked);
  await search.focus();
  await search.press('Enter');
  await selected(page, 3);
  assert.equal(await page.locator('.playListSelect').count(), 1);
  assert.equal(await register.locator('.libraryFilterCount').innerText(), '2');
  await search.fill('not applied');
  await search.press('Escape');
  await register.getByRole('button', {name:'Clear filters'}).click();
  assert.equal(await search.inputValue(), '');
  assert.equal(await page.locator('.playListSelect').count(), 3);
  await search.fill('another draft');
  await page.getByRole('link', {name:/^Film Hub/}).click();
  await page.getByRole('button', {name:/Comparison Game/}).click();
  await page.waitForURL(base + '/sessions/comparison?play=compare-1');
  assert.equal(await search.inputValue(), '');
  assert.equal(await register.locator('.libraryActiveFilters').count(), 0);
});

test('clip search pins exact and free-text filters with Enter, intersects them and clears independently', async t => {
  const { page, films } = await fixture(t);
  films[0].formation = films[2].formation = 'Spread';
  films[1].formation = 'Spread Left';
  films[0].comment = films[1].comment = 'read the edge';
  films[2].comment = 'check the edge';
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  const register = page.locator('.sessionClipFilters');
  const search = register.getByRole('combobox', {name:'Search clips'});
  const rows = page.locator('.playListSelect');
  const active = register.locator('.libraryFilterCount');
  async function pin(text) {
    await search.fill(text);
    await search.press('Enter');
    assert.equal(await search.inputValue(), '');
    assert.ok(await search.evaluate(el => el === document.activeElement));
    assert.equal(await search.getAttribute('aria-expanded'), 'false');
  }
  await search.fill('spread');
  assert.equal(await rows.count(), 3);
  assert.equal(await register.getByRole('option', {selected:true}).getAttribute('title'), 'Formation: Spread');
  await search.press('Enter');
  assert.equal(await rows.count(), 2);
  await pin('Spread');
  assert.equal(await active.innerText(), '1', 'Repeated terms do not add redundant filters');
  await pin('edge');
  await pin('  read the  ');
  assert.equal(await active.innerText(), '3');
  assert.equal(await rows.count(), 1);
  await selected(page, 1);
  await pin('READ THE');
  assert.equal(await active.innerText(), '3');
  await pin('nothing-matches');
  assert.equal(await rows.count(), 0);
  await register.getByRole('button', {name:'Remove filter: Search: nothing-matches'}).click();
  assert.equal(await rows.count(), 1);
  await register.getByRole('button', {name:'Remove filter: Search: read the'}).click();
  assert.equal(await rows.count(), 2);
  await register.getByRole('button', {name:'Remove filter: Formation: Spread'}).click();
  assert.equal(await rows.count(), 3);
  assert.equal(await active.innerText(), '1');
  await register.getByRole('button', {name:'Clear filters'}).click();
  assert.equal(await active.count(), 0);
  assert.equal(await rows.count(), 3);
});

test('clip search supports keyboard, IME and touch choices without replacing active filters', async t => {
  const {page, films} = await fixture(t, true, 'player', true);
  films[0].scout.receiver = 'Trips';
  films[0].scout.alignment = 'Wide';
  films[2].formation = 'Trips Left';
  await page.setViewportSize({width:390, height:844});
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  const register = page.locator('.sessionClipFilters');
  const search = register.locator('#clip-search');
  const selectedOption = register.getByRole('option', {selected:true});
  await search.fill('Trips');
  assert.equal(await selectedOption.getAttribute('title'), 'Search: Trips', 'Ambiguous query remains free text');
  await search.dispatchEvent('keydown', {key:'Enter', isComposing:true});
  assert.equal(await search.inputValue(), 'Trips');
  await search.press('Escape');
  assert.equal(await search.inputValue(), 'Trips');
  assert.equal(await register.getByRole('listbox').count(), 0);
  await search.fill('Tri');
  await search.press('ArrowDown');
  assert.equal(await selectedOption.getAttribute('title'), 'Formation: Trips');
  assert.equal(await search.getAttribute('aria-activedescendant'), await selectedOption.getAttribute('id'));
  await search.press('ArrowUp');
  assert.equal(await selectedOption.getAttribute('title'), 'Search: Tri');
  await search.press('ArrowDown');
  await search.press('Enter');
  assert.equal(await page.locator('.playListSelect').count(), 1);
  await search.fill('Trips Left');
  await search.press('Enter');
  assert.equal(await register.locator('.libraryFilterCount').innerText(), '2');
  assert.equal(await page.locator('.playListSelect').count(), 0);
  await register.getByRole('button', {name:'Remove filter: Search: Trips Left'}).click();
  await search.fill('ali');
  assert.equal(await page.locator('.playListSelect').count(), 1);
  assert.equal(await register.locator('.libraryFilterCount').innerText(), '1');
  await register.getByRole('option', {name:'Alignment: Wide'}).tap();
  assert.equal(await search.inputValue(), '');
  assert.equal(await page.locator('.playListSelect').count(), 1);
  await search.fill('Pass');
  await register.getByRole('option', {name:'Tag: Pass'}).click();
  assert.equal(await register.locator('.libraryFilterCount').innerText(), '3');
  await register.getByRole('button', {name:'Clear filters'}).click();
  await search.fill('Slot B');
  assert.equal(await register.getByRole('option').count(), 1, 'No suggestions from other sessions');
  await search.fill('review');
  await search.press('Enter');
  await selected(page, 2);
  await register.getByRole('button', {name:'Remove filter: For review'}).click();
  assert.equal(await page.locator('.playListSelect').count(), 3);
});

test('clip search retains unused fields with the same value without automatically pinning a duplicate', async t => {
  const { page, films } = await fixture(t, true, 'coach', true);
  films[0].formation = films[1].formation = 'Spread';
  films[0].tags = ['Spread'];
  films[2].formation = 'Spread tight';
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  const register = page.locator('.sessionClipFilters');
  const search = register.locator('#clip-search');
  const chips = register.locator('.libraryFilterChip');
  const formation = register.getByRole('option', {name:'Formation: Spread', exact:true});
  const tag = register.getByRole('option', {name:'Tag: Spread', exact:true});
  await search.fill('Spread');
  await formation.tap();
  await search.fill('spread');
  assert.equal(await formation.count(), 0);
  assert.equal(await tag.isVisible(), true);
  assert.equal(await search.getAttribute('aria-activedescendant'), null);
  await search.press('Enter');
  assert.deepEqual(await chips.allTextContents(), ['Formation: Spread']);
  assert.equal(await page.locator('.playListSelect').count(), 2);
  await search.fill('Spread');
  await search.press('ArrowDown');
  assert.equal(await tag.getAttribute('aria-selected'), 'true');
  await search.press('Enter');
  assert.deepEqual(await chips.allTextContents(), ['Formation: Spread', 'Tag: Spread']);
  assert.equal(await page.locator('.playListSelect').count(), 1);
  await register.locator('.allPlaysClear').click();
  await search.fill('Spread');
  await search.press('Enter');
  await search.fill('Spread');
  assert.equal(await formation.isVisible(), true);
  assert.equal(await tag.isVisible(), true);
  await search.press('Enter');
  assert.deepEqual(await chips.allTextContents(), ['Search: Spread']);
  await search.fill('Spread');
  await tag.tap();
  assert.deepEqual(await chips.allTextContents(), ['Search: Spread', 'Tag: Spread']);
  assert.equal(await page.locator('.playListSelect').count(), 1);
});

test('clip search keeps the result count beside Columns across digit changes and locales', async t => {
  const { page, films } = await fixture(t);
  for (let i=0; i<10; i++) films.push({...films[2], id:'extra-'+i, position:i+10});
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  const register = page.locator('.sessionClipFilters');
  const search = register.locator('#clip-search');
  const geometry = () => register.locator('#clip-search,.libraryFilterToggle,.columnPicker summary,.libraryResultCount')
    .evaluateAll(nodes => nodes.map(node => {
      const {x,width,height} = node.getBoundingClientRect();
      return {x,width,height};
    }));
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({width,height:900});
    for (const locale of ['en','de']) {
      await page.locator('.localeSwitch select').selectOption(locale);
      const before = await geometry();
      const [, , columns, count] = before;
      const gap = count.x - columns.x - columns.width;
      assert.ok(gap >= 4 && gap <= 8, JSON.stringify({width, locale, gap}));
      await search.fill('First');
      assert.equal(await register.getByRole('option', {selected:true}).getAttribute('title'),
        locale === 'de' ? 'Suche: First' : 'Search: First');
      await search.press('Enter');
      assert.equal(await register.locator('.libraryResultCount [aria-hidden=true]').innerText(), '1/13');
      assert.deepEqual(await geometry(), before);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await register.locator('.allPlaysClear').click();
    }
  }
});

test('clip search suggestions fit above a low toolbar and keep keyboard navigation inside the list', async t => {
  const { page, films } = await fixture(t);
  films[0].tags = Array.from({length:10}, (_, i) => 'Call ' + i);
  await page.setViewportSize({width:390, height:420});
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  const search = page.locator('#clip-search');
  await search.fill('Call');
  await search.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom + 10 - innerHeight));
  await page.waitForFunction(() => {
    const list = document.querySelector('.clipSearchSuggestions').getBoundingClientRect();
    const search = document.querySelector('#clip-search').getBoundingClientRect();
    return list.top >= 0 && list.bottom <= search.top && list.height > 100;
  });
  const scroll = await page.evaluate(() => scrollY);
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => scrollY), scroll);
  assert.ok(await page.locator('.clipSearchSuggestions').evaluate(menu => {
    const selected = menu.querySelector('[aria-selected=true]').getBoundingClientRect();
    return selected.bottom <= menu.getBoundingClientRect().bottom && selected.top >= 0;
  }));
  await page.setViewportSize({width:390, height:1000});
  await page.waitForFunction(() => {
    const list = document.querySelector('.clipSearchSuggestions').getBoundingClientRect();
    const search = document.querySelector('#clip-search').getBoundingClientRect();
    return list.top >= search.bottom && list.bottom <= innerHeight;
  });
});

test('grouped clip filters intersect and set playback; clearing retains the clip', async t => {
  const { page, films } = await fixture(t);
  films[0].scout = { unit: 'O', situation: 'Red zone', alignment: 'Even', defense_note: 'Watch the edge' };
  films[2].scout = { unit: 'D', situation: 'Red zone', alignment: 'Even', defense_note: 'Watch the edge' };
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  await showSessionFilters(page);
  await page.getByRole('region', {name:'Clip filters'}).getByRole('combobox', { name: 'Situation' }).fill('Red zone');
  await page.getByRole('tablist', { name: 'Clip filter sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  await page.getByRole('region', {name:'Clip filters'}).getByRole('combobox', { name: 'Formation' }).fill('Trips');
  await page.getByRole('tablist', { name: 'Clip filter sections' }).getByRole('tab', { name: 'Defense', exact: true }).click();
  await page.getByRole('region', {name:'Clip filters'}).getByRole('combobox', { name: 'Alignment' }).fill('Even');
  await page.getByRole('region', {name:'Clip filters'}).getByRole('searchbox', { name: 'Defense comment' }).fill('EDGE');
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 2);
  assert.equal(await page.getByRole('tab', { name: 'General (1)' }).count(), 1);
  assert.equal(await page.getByRole('tab', { name: 'Offense (1)' }).count(), 1);
  await page.getByRole('button', { name: 'Next play', exact: true }).click();
  await selected(page, 3);
  assert.equal(await page.getByRole('button', { name: 'Next play', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 3);
  await selected(page, 3);
});

test('autosaved prefix does not shadow a playbook suggestion', async t => {
  const { page } = await fixture(t);
  await page.route('**/mock-api/api/playbook-options', route => route.fulfill({json:[{id:'choice-1',field:'formation',value:'Spread'}]}));
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await page.getByRole('tablist', {name:'Play log sections'}).getByRole('tab', {name:'Offense', exact:true}).click();
  const formation = page.locator('input[name=formation]');
  await formation.fill('spr');
  await page.waitForRequest(request => request.method() === 'PATCH' && request.postDataJSON().formation === 'spr');
  await formation.press('Enter');
  assert.equal(await formation.inputValue(), 'Spread');
});

test('filter choice keyboard selection and panel order', async t => {
  const { page, films } = await fixture(t);
  films[0].formation = 'Trips';
  films[2].formation = 'Trips Left';
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  const panel = page.getByRole('region', {name:'Clip filters'});
  await showSessionFilters(page);
  const order = await panel.evaluate(el => {
    const tabs = el.querySelector('[role=tablist]');
    const fields = el.querySelector('.playMetadataFields');
    const search = el.querySelector('#clip-search');
    return Boolean(tabs.compareDocumentPosition(fields) & Node.DOCUMENT_POSITION_FOLLOWING) && Boolean(search.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  assert.equal(order, true);
  await panel.getByRole('tab', {name:'Offense', exact:true}).click();
  const choice = panel.getByRole('combobox', {name:'Formation'});
  await choice.fill('Trips');
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 2);
  await choice.press('Enter');
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 1);
  await choice.click();
  assert.equal(await panel.getByRole('listbox').getByRole('option').count(), 3);
  await choice.press('Escape');
  assert.equal(await choice.getAttribute('aria-expanded'), 'false');
  await panel.getByRole('button', {name:'Clear filters'}).click();
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 3);
});

test('General review filter combines with other filters and survives filter presets', async t => {
  const { page, films } = await fixture(t);
  films[0].tags = ['rEvIeW'];
  await page.goto(base);
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  const filters = page.locator('.allPlays .clipFilterRegister');
  await showLibraryPanel(page);
  const review = filters.getByRole('button', {name:'For review', exact:true});
  await review.click();
  const rows = page.locator('.allPlaysList li');
  assert.equal(await rows.count(), 2);
  await filters.getByRole('tab', {name:'Offense', exact:true}).click();
  assert.equal(await review.isVisible(), false);
  await filters.getByRole('tab', {name:'General (1)'}).waitFor();
  await filters.getByRole('combobox', {name:'Formation'}).fill('Trips');
  assert.equal(await rows.count(), 1);
  await showLibraryPanel(page, 'Filter presets');
  await filters.getByRole('textbox', {name:'Preset name'}).fill('Review trips');
  await filters.getByRole('button', {name:'Save new preset'}).click();
  await filters.getByRole('button', {name:'Clear filters'}).click();
  assert.equal(await rows.count(), 5);
  await filters.getByRole('button', {name:'Apply preset'}).click();
  await showLibraryPanel(page, 'Filters', 'General (1)');
  assert.equal(await review.getAttribute('aria-pressed'), 'true');
  assert.equal(await rows.count(), 1);
});

test('review stars persist, do not switch clips and survive saving play information', async t => {
  const { page, films } = await fixture(t);
  films[0].tags = ['Pass', 'Meeting'];
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  const autoSave = page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith('/fixture-play-1') && request.postDataJSON().tags?.includes('Meeting'));
  await page.getByRole('button', { name: 'Mark for review: First play', exact: true }).click();
  assert.ok((await autoSave).postDataJSON().tags.includes('Meeting'));
  await page.getByRole('button', { name: 'Remove from review: First play', exact: true, pressed: true }).waitFor();
  await selected(page, 1);
  assert.equal(await page.locator('.notice[role="status"]').count(), 0);
  await page.reload();
  await selected(page, 1);
  await page.getByRole('button', { name: 'Remove from review: First play', exact: true }).waitFor();
  await showSessionFilters(page);
  await page.getByRole('button', { name: 'For review', exact: true }).click();
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 2);
  await page.getByRole('button', { name: 'Remove current play from review', exact: true, pressed: true }).click();
  await selected(page, 2);
  assert.deepEqual(films[0].tags, ['Pass', 'Meeting']);
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(), 1);
  assert.equal(await page.locator('.notice[role="status"]').count(), 0);
});

test('failed review updates still show an error and leave the star unchanged', async t => {
  const { page } = await fixture(t);
  await page.route('**/mock-api/api/films/fixture-play-1', route =>
    route.fulfill({ status: 409, json: { detail: 'Could not save this review mark.' } }));
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  const star = page.getByRole('button', { name: 'Mark current play for review', exact: true });
  await star.click();
  await page.getByRole('alert').filter({ hasText: 'Could not save this review mark.' }).waitFor();
  assert.equal(await star.getAttribute('aria-pressed'), 'false');
  await selected(page, 1);
});

test('players can view and filter review marks without editing actions', async t => {
  const { page } = await fixture(t, true, 'player');
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-2`);
  await selected(page, 2);
  assert.equal(await page.getByRole('button', { name: /Mark.*review|Remove.*review/ }).count(), 0);
  assert.equal(await page.getByRole('columnheader', { name: 'Actions', exact: true }).count(), 0);
  assert.equal(await page.locator('.reviewFlag svg[aria-hidden=true]').count(), 2);
  assert.equal(await page.locator('.playListSelect[aria-current] .playListNumber svg').count(), 1);
  await showSessionFilters(page);
  await page.getByRole('button', { name: 'For review', exact: true }).click();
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
  await page.locator('#clip-search').fill('First play');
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
  await page.keyboard.press('ArrowDown');
  await selected(page, 2);
});

test('player arrows step 0.25s or 0.5s with Ctrl, preserve playback and stop at clip boundaries', async t => {
  const { page } = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await mockDrawingVideo(page, 0.25);
  const video = page.locator('video');
  const state = () => video.evaluate(v => [v.currentTime, v.paused]);
  const search = page.locator('#clip-search');
  await search.press('ArrowRight');
  await search.press('Control+ArrowLeft');
  await search.press('ArrowDown');
  await search.blur();
  for (const key of ['Shift+ArrowRight', 'Control+Shift+ArrowLeft', 'Control+ArrowDown', 'Shift+ArrowDown', 'Control+Space'])
    await page.keyboard.press(key);
  assert.deepEqual(await state(), [0.25, true]);
  await selected(page, 1);
  await page.keyboard.press('Control+ArrowLeft');
  assert.deepEqual(await state(), [0, true]);
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await state(), [0.25, true]);
  await page.keyboard.press('Control+ArrowRight');
  assert.deepEqual(await state(), [0.75, true]);
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await state(), [0.5, true]);
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await state(), [0.75, false]);
  await page.keyboard.press('Control+ArrowLeft');
  assert.deepEqual(await state(), [0.25, false]);
  await video.evaluate(v => { v.currentTime = 29.5; });
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await state(), [29.75, false]);
  await page.keyboard.press('Control+ArrowRight');
  assert.deepEqual(await state(), [29.99, true]);
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await state(), [29.99, true]);
  await selected(page, 1);
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await state(), [29.74, true]);
  await page.keyboard.press('Space');
  await video.evaluate(v => v.dispatchEvent(new Event('ended')));
  await selected(page, 2);
});

test('rapid arrow taps accumulate against the pending seek, not the last decoded frame', async t => {
  const { page } = await fixture(t, true, 'player');
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await mockDrawingVideo(page, 3);
  const video = page.locator('video');
  await video.evaluate(v => Object.defineProperty(v, 'seeking', {value:true, configurable:true}));
  await page.keyboard.press('Control+ArrowRight');
  await page.keyboard.press('Control+ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.evaluate(() => document.body.dispatchEvent(
    new KeyboardEvent('keydown', {key:'ArrowRight', ctrlKey:true, repeat:true, bubbles:true, cancelable:true})
  ));
  assert.equal(await video.evaluate(v => v.currentTime), 3);
  await video.evaluate(v => {
    delete v.seeking;
    v.dispatchEvent(new Event('seeked'));
  });
  assert.equal(await video.evaluate(v => v.currentTime), 3.75);
});

test('up and down move only within the filtered session, without wrapping or auto-repeating', async t => {
  const { page } = await fixture(t, true, 'player');
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  const search = page.locator('#clip-search');
  await search.fill('Trips');
  await search.press('Enter');
  await search.blur();
  await page.waitForFunction(() => document.querySelectorAll('.playListSelect').length === 2);
  await page.keyboard.press('ArrowUp');
  await selected(page, 1);
  await page.keyboard.press('ArrowDown');
  await selected(page, 3);
  await page.keyboard.press('ArrowDown');
  await selected(page, 3);
  await page.keyboard.press('ArrowUp');
  await selected(page, 1);
  const prevented = await page.evaluate(() => !document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowDown', repeat: true, cancelable: true, bubbles: true })
  ));
  assert.equal(prevented, true);
  await selected(page, 1);
});

test('desktop shortcut help opens on demand, stays inside the viewport and dismisses', async t => {
  const { page } = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  const help = page.getByRole('button', { name: 'Keyboard shortcuts', exact: true });
  const panel = page.getByRole('region', { name: 'Keyboard shortcuts', exact: true });
  assert.equal(await help.innerText(), '?');
  assert.equal(await panel.isVisible(), false);
  const bar = page.locator('.replayBar');
  const before = await bar.boundingBox();
  await help.press('Enter');
  await page.locator('.shortcutPanel:focus').waitFor();
  assert.deepEqual(await panel.locator('kbd').allTextContents(), ['Space', '↑', '↓', '← / →', 'Ctrl + ← / →', 'R', 'L', 'M', 'D']);
  const labels = await panel.locator('dt').allTextContents();
  assert.deepEqual(labels.slice(1, 5), ['Previous play', 'Next play', 'Back / forward 0.25 s', 'Back / forward 0.5 s']);
  assert.deepEqual(await bar.boundingBox(), before);
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  assert.ok(await help.evaluate(el => el === document.activeElement));
  await help.click();
  await panel.waitFor();
  await page.locator('.playPosition').click();
  await panel.waitFor({state:'hidden'});
  await page.getByLabel('Language').selectOption('de');
  await page.setViewportSize({width:768, height:360});
  await page.getByRole('button', {name:'Tastenkombinationen'}).click();
  const german = page.getByRole('region', {name:'Tastenkombinationen'});
  await german.getByText('Zeichnung löschen').waitFor();
  await german.getByText('Leertaste').waitFor();
  await german.getByText('0,25 s zurück / vor').waitFor();
  await german.getByText('0,5 s zurück / vor').waitFor();
  await german.getByText('Strg + ← / →').waitFor();
  assert.ok(await german.evaluate(el => {
    const box = el.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight && el.scrollWidth <= el.clientWidth;
  }));
  await page.locator('.shortcutPanel:focus').waitFor();
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.querySelector('.shortcutPanel')?.scrollTop > 0);
  assert.equal(new URL(page.url()).searchParams.get('play'), 'fixture-play-1');
  await page.keyboard.press('Escape');
  await german.waitFor({state:'hidden'});
  assert.ok(await page.locator('.shortcutHelp').evaluate(el => el === document.activeElement));
  await page.locator('.shortcutHelp').click();
  await german.waitFor();
  await page.setViewportSize({width:375, height:800});
  await german.waitFor({state:'hidden'});
});

test('shortcut help omits coach-only keys for players and stays off touch phones in landscape', async t => {
  for (const touch of [false, true]) {
    const { page } = await fixture(t, true, 'player', touch);
    await page.setViewportSize({width:844, height:390});
    await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
    await selected(page, 1);
    const help = page.locator('.shortcutHelp');
    assert.equal(await help.isVisible(), !touch);
    if (!touch) {
      await help.click();
      assert.deepEqual(await page.locator('.shortcutPanel kbd').allTextContents(), ['Space', '↑', '↓', '← / →', 'Ctrl + ← / →', 'R', 'L', 'M']);
      await help.click();
      await page.locator('.shortcutPanel').waitFor({state:'hidden'});
    }
  }
});

test('small screens keep playback icons on one row and hide keyboard shortcuts', async t => {
  const { page } = await fixture(t);
  for (const width of [320, 375, 384, 393, 430, 601, 667, 760]) {
    await page.setViewportSize({ width, height: width > 600 ? 375 : 800 });
    await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
    await selected(page, 1);
    const layout = await page.locator('.replayActions').evaluate(actions => ({
      rows: [...actions.querySelectorAll('button, select')].map(control => Math.round(control.getBoundingClientRect().y)),
      timeline: actions.closest('.replayBar').querySelector('.replayTimeline').getBoundingClientRect().toJSON(),
      left: actions.getBoundingClientRect().left,
      hintDisplay: getComputedStyle(actions.closest('.fullscreenPlayer').querySelector('.shortcutHelp')).display,
      right: actions.getBoundingClientRect().right,
      lastRight: actions.querySelector('.replayOptions button:last-child').getBoundingClientRect().right,
      buttonWidth: actions.querySelector('button').getBoundingClientRect().width,
      speedWidth: actions.querySelector('select').getBoundingClientRect().width,
      speedAppearance: getComputedStyle(actions.querySelector('select')).appearance,
      heights: [...actions.querySelectorAll('button, select')].map(control => control.getBoundingClientRect().height),
      seekWidth: actions.closest('.replayBar').querySelector('.replaySeekTrack').getBoundingClientRect().width,
      barFits: actions.closest('.replayBar').scrollWidth <= actions.closest('.replayBar').clientWidth,
      fits: actions.scrollWidth <= actions.clientWidth,
      leftGap: actions.querySelector('button').getBoundingClientRect().left - actions.getBoundingClientRect().left,
      rightGap: actions.getBoundingClientRect().right - actions.querySelector('.replayOptions button:last-child').getBoundingClientRect().right,
    }));
    assert.equal(new Set(layout.rows).size, 1);
    assert.ok(layout.fits, 'Playback controls must fit without a horizontal scrollbar');
    assert.ok(layout.lastRight <= layout.right + 1, 'Every control must remain visible');
    assert.ok(layout.buttonWidth >= 24, 'All buttons must remain usable');
    assert.ok(Math.abs(layout.timeline.left - layout.left) < 1);
    assert.ok(Math.abs(layout.timeline.right - layout.right) < 1, 'Both rows must use the full bar width');
    assert.equal(new Set(layout.heights).size, 1, 'Speed and playback buttons must stay aligned');
    assert.equal(layout.speedAppearance, 'none', 'A native disclosure can truncate the speed on iOS');
    assert.ok(layout.speedWidth >= 54, 'Reserve room for 0.25× and its disclosure');
    assert.ok(layout.barFits && layout.seekWidth >= 72, 'The full timeline must remain usable in landscape');
    assert.ok(Math.abs(layout.leftGap - layout.rightGap) <= 2, 'Playback icons should be centered');
    assert.equal(layout.hintDisplay, 'none');
  }
});

test('home-screen launch keeps the Film Hub player outside browser chrome', async t => {
  const { page } = await fixture(t);
  await page.goto(base);
  const manifestUrl = await page.locator('link[rel=manifest]').getAttribute('href');
  const response = await page.request.get(new URL(manifestUrl, base).href);
  assert.ok(response.ok());
  const manifest = await response.json();
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(await page.locator('meta[name=mobile-web-app-capable]').getAttribute('content'), 'yes');
  for (const {src} of manifest.icons) {
    assert.ok((await page.request.get(new URL(src, base).href)).ok(), src);
  }
});

test('inline mobile video fits the decoded frame and caps portrait footage in both players', async t => {
  const { page } = await fixture(t);
  await page.setViewportSize({width:390,height:844});
  await page.goto(base);
  const wide = Buffer.from(await recordFixtureVideo(page, 160, 90));
  const portrait = Buffer.from(await recordFixtureVideo(page, 90, 160));
  await page.route('**/mock-api/api/films/*/video', route => route.fulfill({
    contentType:'video/webm', body:route.request().url().includes('fixture-play-2') ? portrait : wide
  }));
  const video = page.locator('video');
  async function checkWide() {
    await page.waitForFunction(() => document.querySelector('video')?.videoWidth === 160);
    for (const width of [390,768,390]) {
      await page.setViewportSize({width,height:844});
      const box = await video.boundingBox();
      assert.ok(Math.abs(box.height - box.width * 9/16) < 1, JSON.stringify(box));
    }
  }
  await page.locator('.allPlaysTab').click();
  await checkWide();
  await page.getByRole('button', {name:'Open in session'}).click();
  await selected(page, 1);
  await checkWide();
  await page.getByRole('button', {name:'Play 2: Second play'}).click();
  await page.waitForFunction(() => document.querySelector('video')?.videoWidth === 90);
  const box = await video.boundingBox();
  assert.ok(box.height > box.width && box.height <= 844 * .6);
  assert.equal(await video.evaluate(el => getComputedStyle(el).objectFit), 'contain');
});

for (const mode of ['unavailable', 'rejected']) {
  test(`viewport fullscreen keeps Film Hub controls when element fullscreen is ${mode}`, async t => {
    const { page } = await fixture(t, true, 'coach', true);
    await page.setViewportSize({width:384, height:830});
    await page.addInitScript(mode => {
      Object.defineProperty(document, 'fullscreenEnabled', {value:mode === 'rejected'});
      HTMLElement.prototype.requestFullscreen = async options => {
        window.fullscreenUI = options.navigationUI;
        throw new Error('Unsupported');
      };
      HTMLVideoElement.prototype.webkitEnterFullscreen = () => { window.videoOnly = true; };
    }, mode);
    await page.goto(base);
    const library = mode === 'rejected';
    if (library) {
      const bytes = await recordFixtureVideo(page);
      await page.route('**/mock-api/api/films/*/video', route =>
        route.fulfill({ contentType:'video/webm', body:Buffer.from(bytes) }));
      await page.getByRole('tab', {name:'Clips', exact:true}).click();
      await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
    } else {
      await page.getByRole('button', {name:/Practice Fixture/}).click();
      await selected(page, 1);
    }
    await mockDrawingVideo(page);
    const button = name => page.getByRole('button', {name,exact:true});
    const enter = button('Enter fullscreen');
    // A compact inline video may now fit above the fold. Force a scrolled
    // starting point even when the fixture has very few clips.
    await page.evaluate(() => {
      document.body.style.minHeight = '175vh';
      scrollTo(0, 100);
    });
    const before = await page.evaluate(() => scrollY);
    assert.ok(before > 0, 'Use a scrolled page to verify restoration');
    const video = await page.locator('video').elementHandle();
    await enter.tap();
    const viewer = page.getByRole('dialog', {name:'Play preview'});
    await viewer.waitFor();
    assert.equal(await page.evaluate(() => window.videoOnly), undefined);
    if (mode === 'rejected') assert.equal(await page.evaluate(() => window.fullscreenUI), 'hide');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), 'hidden');
    for (const [width, height] of [[384,830],[830,384],[384,830]]) {
      await page.setViewportSize({width,height});
      await page.waitForFunction(() => {
        const box = document.querySelector('.viewportFullscreen video').getBoundingClientRect();
        return box.width === innerWidth && box.height === innerHeight;
      });
      assert.equal(await viewer.getByRole('slider').isVisible(), true);
      if (width > height) {
        // Safari's browser controls can appear *after* the layout viewport rotates.
        await page.evaluate(() => {
          Object.defineProperties(visualViewport, {
            height: {value:320, configurable:true},
            offsetTop: {value:16, configurable:true},
          });
          visualViewport.dispatchEvent(new Event('resize'));
        });
        await page.waitForFunction(() => {
          const box = document.querySelector('.viewportFullscreen video').getBoundingClientRect();
          return box.height === 320 && box.top === 16;
        });
        const bar = await viewer.locator('.replayBar').boundingBox();
        assert.ok(bar.y + bar.height <= 336);
        await page.evaluate(() => {
          delete visualViewport.height;
          delete visualViewport.offsetTop;
          visualViewport.dispatchEvent(new Event('resize'));
        });
        await page.waitForFunction(() => document.querySelector('.viewportFullscreen video').clientHeight === innerHeight);
      }
    }
    await button('Next play').tap();
    await page.waitForFunction(() => document.querySelector('video')?.src.includes('/fixture-play-2/'));
    await button('Previous play').tap();
    await page.waitForFunction(() => document.querySelector('video')?.src.includes('/fixture-play-1/'));
    assert.ok(await video.evaluate(el => el === document.querySelector('.viewportFullscreen video')));
    if (library) await page.keyboard.press('Escape');
    else await button('Exit fullscreen').tap();
    await viewer.waitFor({state:'detached'});
    assert.equal(await page.evaluate(() => document.querySelector('.appTopbar').inert), false);
    assert.equal(await page.evaluate(() => scrollY), before);
    await mockDrawingVideo(page);
    await enter.tap();
    await viewer.waitFor();
    if (library) await button('Open in session').tap();
    else await page.goBack();
    await viewer.waitFor({state:'detached'});
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), 'hidden');
    assert.equal(await page.evaluate(() => document.querySelector('.appTopbar').inert), false);
  });
}

test('iPhone portrait fullscreen keeps Film Hub controls unless the user opts into iOS playback', async t => {
  const { page } = await fixture(t, true, 'coach', true);
  await page.setViewportSize({width:390, height:844});
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {value:'Mobile Safari (iPhone)'});
    Object.defineProperty(document, 'fullscreenEnabled', {value:false, configurable:true});
    window.entries = [];
    HTMLVideoElement.prototype.webkitEnterFullscreen = function () {
      window.entries.push([navigator.userActivation.isActive, this.currentTime, this.paused]);
    };
  });
  const open = async () => {
    await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
    await selected(page, 1);
    await page.waitForFunction(() => document.querySelector('video')?.error != null);
    await mockDrawingVideo(page, 8);
  };
  const tap = name => page.getByRole('button', {name, exact:true}).tap();
  await open();
  await tap('Enter fullscreen');
  await page.locator('.viewportFullscreen .replayBar').waitFor();
  await tap('Exit fullscreen');
  assert.deepEqual(await page.evaluate(() => window.entries), []);
  await page.goto(base + '/profile');
  await page.getByRole('tab', {name:'Preferences'}).tap();
  const setting = page.getByLabel('Portrait fullscreen on this iPhone');
  assert.equal(await setting.inputValue(), 'inline');
  await setting.selectOption('native');
  await open();
  const video = await page.locator('video').elementHandle();
  await video.evaluate(el => el.play());
  await tap('Enter fullscreen');
  await tap('Enter fullscreen');
  assert.deepEqual(await page.evaluate(() => window.entries), [[true, 8, false]]);
  await video.evaluate(el => {
    el.dispatchEvent(new Event('webkitbeginfullscreen'));
    el.currentTime = 17;
    el.dispatchEvent(new Event('seeked'));
    document.body.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowLeft', bubbles:true}));
  });
  assert.equal(await page.locator('.viewportFullscreen').count(), 0);
  assert.ok(await video.evaluate(el => el === document.querySelector('video') && !el.paused && el.currentTime === 17));
  await video.evaluate(el => {
    el.pause();
    el.dispatchEvent(new Event('webkitendfullscreen'));
  });
  await page.getByText('0:17', {exact:true}).waitFor();
  await page.setViewportSize({width:844, height:390});
  await tap('Enter fullscreen');
  await tap('Exit fullscreen');
  assert.equal(await page.evaluate(() => window.entries.length), 1, 'direct landscape keeps Film Hub controls');
  await page.setViewportSize({width:390, height:844});
  await page.evaluate(() => Object.defineProperty(navigator, 'standalone', {value:true}));
  await tap('Enter fullscreen');
  await tap('Exit fullscreen');
  assert.equal(await page.evaluate(() => window.entries.length), 1, 'Home Screen keeps Film Hub controls');
  await page.goto(base + '/profile');
  await page.getByRole('tab', {name:'Preferences'}).tap();
  assert.equal(await setting.inputValue(), 'native');
  await setting.selectOption('inline');
  await open();
  await tap('Enter fullscreen');
  await tap('Exit fullscreen');
  assert.deepEqual(await page.evaluate(() => window.entries), []);
});

test('iPhone portrait fullscreen prefers the whole player and falls back on rejected or ignored requests', async t => {
  const { page } = await fixture(t, true, 'coach', true);
  await page.setViewportSize({width:390, height:844});
  await page.addInitScript(() => {
    localStorage.setItem('filmhub.iphone.inlineControls', 'false');
    Object.defineProperty(navigator, 'userAgent', {value:'Mobile Safari (iPhone)'});
    window.requests = [];
    HTMLVideoElement.prototype.webkitEnterFullscreen = function () {
      window.requests.push('native');
      if (window.failure === 'throw') throw new Error('Unsupported');
      if (window.failure === 'reject') return Promise.reject(new Error('Unsupported'));
    };
  });
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await page.waitForFunction(() => document.querySelector('video')?.error != null);
  await mockDrawingVideo(page);
  const tap = name => page.getByRole('button', {name, exact:true}).tap();
  await tap('Enter fullscreen');
  await page.waitForFunction(() => document.fullscreenElement?.classList.contains('cinemaPlayer'));
  await tap('Exit fullscreen');
  await page.waitForFunction(() => !document.fullscreenElement);
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  await page.evaluate(() => {
    HTMLElement.prototype.requestFullscreen = async () => {
      window.requests.push('element');
      throw new Error('Not available');
    };
  });
  for (const failure of ['throw', 'reject', 'silent']) {
    await page.evaluate(mode => { window.failure = mode; window.requests = []; }, failure);
    await tap('Enter fullscreen');
    await page.getByRole('dialog', {name:'Play preview'}).waitFor();
    assert.deepEqual(await page.evaluate(() => window.requests), ['element', 'native']);
    await tap('Exit fullscreen');
  }
});

test('late iPhone fullscreen requests cannot take over a profile hiding the player', async t => {
  const { page } = await fixture(t, true, 'coach', true);
  await page.setViewportSize({width:390, height:844});
  await page.addInitScript(() => {
    localStorage.setItem('filmhub.iphone.inlineControls', 'false');
    Object.defineProperty(navigator, 'userAgent', {value:'Mobile Safari (iPhone)'});
    HTMLElement.prototype.requestFullscreen = () => new Promise((_, reject) => {
      window.rejectFullscreen = () => reject(new Error('Unavailable'));
    });
    HTMLVideoElement.prototype.webkitEnterFullscreen = () => { window.nativeRequested = true; };
  });
  const tap = name => page.getByRole('button', {name, exact:true}).tap();
  for (const element of [false, true]) {
    await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
    await selected(page, 1);
    await page.waitForFunction(() => document.querySelector('video')?.error != null);
    await mockDrawingVideo(page);
    await page.evaluate(enabled => Object.defineProperty(document, 'fullscreenEnabled', {value:enabled}), element);
    await tap('Enter fullscreen');
    await page.waitForFunction(() => window.nativeRequested || !!window.rejectFullscreen);
    await tap('My profile');
    await page.locator('.profilePage').waitFor();
    assert.ok(await page.locator('video').evaluate(video => !!video.closest('[hidden]')));
    if (element) {
      await page.evaluate(() => window.rejectFullscreen());
      assert.equal(await page.evaluate(() => window.nativeRequested), undefined);
    } else {
      // WebKit can silently ignore the void API; wait past its entry timeout.
      await page.waitForTimeout(1750);
    }
    assert.equal(await page.locator('.viewportFullscreen').count(), 0);
    assert.ok(await page.locator('.profilePage, .appTopbar').evaluateAll(nodes => nodes.every(el => !el.closest('[inert]'))));
    await page.getByRole('tab', {name:'Preferences'}).tap();
    await page.getByLabel('Portrait fullscreen on this iPhone').waitFor();
  }
});

test('iPhone viewport fullscreen lets Safari pan in landscape and refits after rotation settles', async t => {
  const {page} = await fixture(t, true, 'coach', true);
  const portrait = {width:390, height:844};
  const landscape = {width:844, height:390};
  await page.setViewportSize(portrait);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {value:'Mobile Safari (iPhone)'});
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === 'filmhub.iphone.inlineControls') throw new DOMException('Storage blocked');
      return get.call(this, key);
    };
    HTMLVideoElement.prototype.webkitEnterFullscreen = () => { window.nativeRequested = true; };
    Object.defineProperty(document, 'fullscreenEnabled', {value:false});
  });
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  // Let the fixture's empty media response settle before mocking metadata.
  await page.waitForFunction(() => document.querySelector('video')?.error != null);
  await mockDrawingVideo(page);
  const video = await page.locator('video').elementHandle();
  const tap = name => page.getByRole('button', {name, exact:true}).tap();
  const overflow = () => page.evaluate(() => getComputedStyle(document.documentElement).overflowY);
  await page.evaluate(() => {
    document.body.style.minHeight = '175vh';
    scrollTo(0, 100);
  });
  await tap('Enter fullscreen');
  assert.equal(await page.evaluate(() => window.nativeRequested), undefined);
  assert.equal(await overflow(), 'hidden');
  await page.setViewportSize(landscape);
  await page.waitForFunction(() => getComputedStyle(document.documentElement).overflowY === 'auto');
  assert.equal(await page.evaluate(() => document.querySelector('.appTopbar').inert), true);

  // The user can collapse browser bars with a vertical gesture on the video.
  // Browser emulation exercises the scroll path, not Safari's browser chrome.
  const before = await page.evaluate(() => scrollY);
  if (browser.browserType().name() === 'chromium') {
    // A wheel event would miss a touch-action rule blocking the actual swipe.
    const input = await page.context().newCDPSession(page);
    for (const y of [225, 185, 145, 105]) {
      await input.send('Input.dispatchTouchEvent', {
        type: y === 225 ? 'touchStart' : 'touchMove', touchPoints: [{x:380, y}],
      });
    }
    await page.waitForFunction(y => scrollY > y, before);
    await input.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
    await input.detach();
  } else {
    await page.mouse.move(380, 150);
    await page.mouse.wheel(0, 64);
    await page.waitForFunction(y => scrollY > y, before);
  }
  assert.deepEqual(await video.boundingBox(), {x:0, y:0, ...landscape});

  // Simulate transient WebKit metrics followed by a silent, late change.
  await page.evaluate(() => {
    window.dispatchEvent(new Event('orientationchange'));
    setTimeout(() => {
      Object.defineProperty(visualViewport, 'height', {value:315, configurable:true});
    }, 75);
  });
  await page.waitForFunction(() => document.querySelector('.viewportFullscreen video').clientHeight === 315);
  const bar = await page.locator('.viewportFullscreen .replayBar').boundingBox();
  assert.ok(bar.y + bar.height <= 315);
  await page.evaluate(async () => {
    Object.defineProperty(visualViewport, 'scale', {value:2, configurable:true});
    delete visualViewport.height;
    visualViewport.dispatchEvent(new Event('resize'));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal((await video.boundingBox()).height, 315, 'Do not resize the player during pinch zoom');
  await page.evaluate(() => {
    delete visualViewport.scale;
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await page.setViewportSize(portrait);
  await page.waitForFunction(() => getComputedStyle(document.documentElement).overflowY === 'hidden');
  assert.ok(await video.evaluate(el => el === document.querySelector('.viewportFullscreen video')));
  await tap('Exit fullscreen');
  assert.equal(await page.evaluate(() => scrollY), 100);

  // Entering in landscape also works, but Home Screen apps have no bars to hide.
  await page.setViewportSize(landscape);
  // Use DOM activation to avoid Playwright scrolling the inline button into view.
  await page.getByRole('button', {name:'Enter fullscreen'}).evaluate(button => {
    scrollTo(0, 0);
    button.click();
  });
  assert.equal(await overflow(), 'auto');
  assert.ok(await page.evaluate(() => scrollY > 0 && document.documentElement.scrollHeight - innerHeight - scrollY >= 96));
  await tap('Exit fullscreen');
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.evaluate(() => Object.defineProperty(navigator, 'standalone', {value:true}));
  await tap('Enter fullscreen');
  assert.equal(await overflow(), 'hidden');
  await tap('Exit fullscreen');
  assert.equal(await page.evaluate(() => document.querySelector('.appTopbar').inert), false);
});

for (const viewport of [true, false]) {
  test(`visible fullscreen controls stay above drawings in ${viewport ? 'rotated viewport' : 'desktop fullscreen'}`, async t => {
    const {page} = await fixture(t, true, 'coach', viewport);
    await page.setViewportSize(viewport ? {width:405,height:720} : {width:1280,height:720});
    if (viewport) await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', {value:false}));
    await page.goto(base);
    const bytes = Buffer.from(await recordFixtureVideo(page, 160, 90));
    await page.route('**/mock-api/api/films/*/video', route => route.fulfill({ contentType:'video/webm', body:bytes }));
    await page.getByRole('button', {name:/Practice Fixture/}).click();
    await selected(page, 1);
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
    const button = name => page.getByRole('button', {name,exact:true});
    const activate = name => viewport ? button(name).tap() : button(name).click();
    await activate('Enter fullscreen');
    await activate('Draw');
    if (viewport) await page.setViewportSize({width:720,height:405});
    // Use a 16:9 player so the drawing surface actually extends under transport.
    await page.waitForFunction(() => {
      const area = document.querySelector('.drawingEditable')?.getBoundingClientRect();
      return area && Math.abs(area.width-innerWidth) < 1 && Math.abs(area.height-innerHeight) < 1;
    });
    const hittable = locator => locator.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width/2, box.y + box.height/2));
    });
    assert.ok(await hittable(button('Draw')));
    assert.ok(await hittable(button('Exit fullscreen')));
    assert.ok(await hittable(page.getByRole('slider', {name:'Playback position'})));
    await activate('Draw');
    await page.locator('.drawingToolbar').waitFor({state:'detached'});
    await activate('Draw');
    await page.locator('.drawingToolbar').waitFor();
    await activate('Exit fullscreen');
    await button('Enter fullscreen').waitFor();
    assert.equal(await button('Draw').getAttribute('aria-pressed'), 'true');
  });
}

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
  const slider = page.getByRole('slider', { name: 'Playback position', exact: true });
  await slider.click();
  const scrollY = await page.evaluate(() => window.scrollY);
  await slider.press('Space');
  assert.equal(await page.locator('video').evaluate(video => video.paused), true);
  assert.equal(await page.evaluate(() => window.scrollY), scrollY);
  await slider.press('Space');
  assert.equal(await page.locator('video').evaluate(video => video.paused), false);
  await page.locator('video').evaluate(video => { video.currentTime = 30; video.dispatchEvent(new Event('timeupdate')); });
  await page.waitForFunction(() => document.querySelector('.replayTimeline output')?.textContent === '0:30');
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
  assert.equal(await page.locator('.shortcutHelp').isVisible(), false);
  assert.equal(await page.locator('.cinemaPlayer .sectionTitle h3').evaluate(title => getComputedStyle(title).color), 'rgb(255, 255, 255)');
  await page.locator('video').hover();
  assert.equal(await page.locator('.replayPlay').evaluate(button => getComputedStyle(button).backgroundColor), 'rgba(0, 0, 0, 0)');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.replayBar')).opacity === '0', null, { timeout: 5000 });
  assert.equal(await page.locator('.replayPlay').evaluate(button => {
    const box = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(box.x + box.width/2, box.y + box.height/2));
  }), false, 'Invisible transport must not consume taps');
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
  assert.equal(await page.locator('.shortcutHelp').isVisible(), true);
});

test('confirmation dialog protects video shortcuts, returns focus and cancels stale approvals', async t => {
  const {page, films} = await fixture(t);
  const patches = [];
  page.on('request', request => {
    if(request.method()==='PATCH') patches.push(request.url());
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await mockDrawingVideo(page,4);
  const reset = page.getByRole('button',{name:'Reset play statistics',exact:true});
  const prompt = page.getByRole('alertdialog',{name:'Reset play statistics',exact:true});
  await reset.click();
  await prompt.waitFor();
  assert.equal(await prompt.getAttribute('aria-describedby'),'confirm-message');
  assert.match(await prompt.innerText(), /First play/);
  const focused = () => prompt.evaluate(el=>document.activeElement?.textContent);
  assert.equal(await focused(),'Cancel');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await focused(),'Reset');
  await page.keyboard.press('Tab');
  assert.equal(await focused(),'Cancel');
  for(const key of ['ArrowRight','ArrowDown','r','l','d']) await page.keyboard.press(key);
  assert.equal(await page.locator('video').evaluate(video=>video.currentTime),4);
  assert.equal(await page.locator('video').evaluate(video=>video.paused),true);
  assert.equal(page.url(),base+'/sessions/fixture-session?play=fixture-play-1');
  await page.keyboard.press('Escape');
  await prompt.waitFor({state:'detached'});
  assert.equal(await reset.evaluate(el=>document.activeElement===el),true);
  await reset.click();
  await prompt.waitFor();
  await page.mouse.click(2,2);
  await prompt.waitFor({state:'detached'});
  assert.equal(await reset.evaluate(el=>document.activeElement===el),true);
  await reset.click();
  await prompt.waitFor();
  await page.keyboard.press('Enter');
  await prompt.waitFor({state:'detached'});
  await reset.click();
  await prompt.waitFor();
  await page.locator('video').evaluate(video=>video.dispatchEvent(new Event('ended')));
  await selected(page,2);
  await prompt.waitFor({state:'detached'});
  await reset.click();
  await prompt.waitFor();
  assert.match(await prompt.innerText(), /Second play/);
  await page.evaluate(()=>window.dispatchEvent(new Event('filmhub-session-expired')));
  await page.locator('#account-email').waitFor();
  assert.equal(await page.getByRole('alertdialog').count(),0);
  assert.deepEqual(patches,[]);
});

test('play edits autosave and confirmed reset clears only selected statistics', async t => {
  const { page, films } = await fixture(t);
  films[0].scout = {unit:'O', motion:'Orbit', coverage:'Cover 2', defense_note:'Hold'};
  films[0].comment = 'Offense note';
  films[0].tags = ['Pass', 'Review'];
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  const comment = page.locator('textarea[name=comment]');
  await comment.fill('Updated');
  await page.locator('.playMetadata').getByRole('status').filter({hasText:/^Saved$/}).waitFor();
  assert.equal(films[0].comment,'Updated');
  const reset = page.getByRole('button',{name:'Reset play statistics'});
  await reset.click();
  await answerConfirmation(page, 'Reset', false);
  assert.equal(films[0].comment,'Updated');
  await page.route('**/mock-api/api/films/fixture-play-1',route => route.fulfill({status:500,json:{detail:'Reset unavailable'}}),{times:1});
  await reset.click();
  await answerConfirmation(page, 'Reset');
  await page.getByRole('alert').filter({hasText:'Reset unavailable'}).waitFor();
  assert.equal(films[0].comment,'Updated');
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await answerConfirmation(page, 'Reset');
  await page.locator('.playMetadata').getByRole('status').filter({hasText:/^Saved$/}).waitFor();
  assert.equal(films[0].comment,'');
  assert.equal(films[0].formation,'');
  assert.equal(films[0].down,null);
  assert.equal(films[0].scout.motion,'');
  assert.equal(films[0].scout.coverage,'');
  assert.deepEqual(films[0].tags,['Pass','Review']);
  assert.equal(films[1].formation,'Bunch');
  await page.reload();
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  assert.equal(await comment.inputValue(),'');
});

test('column controls hide matching headers and cells without hiding play selection', async t => {
  const { page } = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await page.locator('.columnPicker summary').click();
  await page.getByRole('checkbox', { name: 'Formation', exact: true }).uncheck();
  assert.equal(await page.getByRole('columnheader', { name: 'Formation', exact: true }).count(), 0);
  assert.equal(await page.locator('.clipMetadataTable tbody tr').first().locator('td').count(), 3);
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

test('Playbook access keeps a readable route banner and stable controls at phone and desktop widths', async t => {
  const {page} = await fixture(t, false);
  await page.goto(base);
  const card = page.locator('.playbookAccess .accessCard');
  await card.waitFor();
  const illustration = page.locator('.accessIllustration');
  assert.equal(await illustration.getAttribute('aria-hidden'), 'true');
  assert.equal((await page.request.get(base + '/login-play.svg')).status(), 200);
  for (const [width, height] of [[320,568],[384,588],[690,820],[691,500],[992,550],[1440,900],[2560,1080]]) {
    await page.setViewportSize({width,height});
    await page.locator('.localeSwitch select').selectOption(width % 2 || width === 320 ? 'de' : 'en');
    for (const theme of ['light','dark']) for (const palette of ['indigo','charcoal','orange']) {
      const layout = await page.evaluate(({theme, palette}) => {
        Object.assign(document.documentElement.dataset, {theme, palette});
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const art = rect('.accessIllustration'), form = rect('.accessCard'), header = rect('.appTopbar');
        const mark = getComputedStyle(document.querySelector('.playbookAccess .brandMark')).color;
        return { mark, overflow:document.documentElement.scrollWidth > innerWidth, formWidth:form.width,
          split:art.right <= form.left, banner:art.bottom <= form.top && art.height <= 145,
          clear:header.bottom <= form.top && rect('.accessPasswordField label').right <= rect('.accountTextButton').left + 1 };
      }, {theme, palette});
      assert.equal(layout.mark, 'rgb(255, 255, 255)');
      assert.ok(!layout.overflow && layout.formWidth <= 360 && layout.clear, JSON.stringify({width, theme, palette, layout}));
      assert.ok(width <= 690 ? layout.banner : layout.split, JSON.stringify({width, layout}));
    }
  }
  await page.locator('.localeSwitch select').selectOption('en');
  const password = page.locator('#account-password');
  await password.fill('fixture password');
  const bounds = () => card.locator('input, button').evaluateAll(elements => elements.map(el => {
    const {x,y,width,height} = el.getBoundingClientRect();
    return [x,y,width,height];
  }));
  const before = await bounds();
  await page.getByRole('button', {name:'Show password'}).press('Space');
  assert.equal(await password.getAttribute('type'), 'text');
  assert.deepEqual(await bounds(), before);
  await page.getByRole('button', {name:'Hide password'}).click();
  assert.equal(await password.getAttribute('type'), 'password');
  assert.equal(await password.inputValue(), 'fixture password');
  assert.deepEqual(await bounds(), before);
});

test('same-tab recovery links start a fresh form without exposing the previous password', async t => {
  const {page, counts} = await fixture(t, false);
  let resetRequest;
  await page.route('**/mock-api/auth/forgot-password', route => {
    resetRequest = route.request().postDataJSON();
    return route.fulfill({json:{ok:true}});
  });
  await page.goto(base);
  const button = name => page.getByRole('button', {name,exact:true});
  const password = page.locator('#account-password');
  await page.locator('#account-email').fill('coach@example.test');
  await password.fill('fixture password');
  await button('Show password').click();
  await button('Forgot password?').click();
  assert.equal(await password.count(), 0);
  await button('Send reset link').click();
  await page.getByRole('status').filter({hasText:'If this address has an account'}).waitFor();
  assert.deepEqual(resetRequest, {email:'coach@example.test'});
  const openLink = async (hash, name) => {
    await page.evaluate(hash => { location.hash = hash; }, hash);
    await page.getByRole('heading', {name,exact:true}).waitFor();
    await page.waitForFunction(() => !location.hash);
    assert.equal(await password.getAttribute('type'), 'password');
    assert.equal(await password.inputValue(), '');
    assert.equal(await page.locator('.accessCard .notice').count(), 0);
    assert.equal(counts.documents, 1);
  };
  await openLink('reset=first', 'Choose a new password');
  await password.fill('new fixture password');
  await page.locator('#account-confirmation').fill('new fixture password');
  await button('Update password').click();
  await page.getByRole('heading', {name:'Welcome back'}).waitFor();
  assert.equal(await password.inputValue(), '');
  await openLink('reset=second', 'Choose a new password');
  await password.fill('previous secret');
  await button('Show password').click();
  await openLink('reset=third', 'Choose a new password');
  await openLink('invite=new', 'Join your team');
});

test('signed-out language switch persists through login and keeps account data intact', async t => {
  const { page } = await fixture(t, false);
  await page.goto(base);
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.getByRole('heading', {name:'Willkommen zurück'}).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'de');
  for (const width of [1440,768,390,320]) {
    await page.setViewportSize({width,height:800});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await page.reload();
  await page.getByRole('heading', {name:'Willkommen zurück'}).waitFor();
  await page.getByLabel('E-Mail', {exact:true}).fill('coach@example.com');
  await page.getByLabel('Passwort', {exact:true}).fill('fixture-password');
  await page.getByRole('button', {name:'Anmelden', exact:true}).click();
  await page.getByRole('tab', {name:'Einheiten', exact:true}).waitFor();
  await page.getByRole('button', {name:/Practice Fixture/}).waitFor();
  assert.equal(await page.getByLabel(/^(Language|Sprache)$/).inputValue(), 'de');
});

test('German invitation and reset validation preserve drafts', async t => {
  const { page } = await fixture(t, false);
  await page.goto(`${base}/#invite=fixture-token`);
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.getByRole('heading', {name:'Team beitreten'}).waitFor();
  await page.getByLabel('Dein Name').fill('Fixture Teammate');
  await page.getByLabel('Neues Passwort', {exact:true}).fill('synthetic password one');
  await page.getByLabel('Passwort bestätigen').fill('synthetic password two');
  await page.getByRole('button', {name:'Einladung annehmen'}).click();
  await page.getByRole('alert').getByText('Die Passwörter stimmen nicht überein.').waitFor();
  assert.equal(await page.getByLabel('Dein Name').inputValue(), 'Fixture Teammate');
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('en');
  await page.getByRole('alert').getByText('The passwords do not match.').waitFor();
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.goto(`${base}/#reset=fixture-token`);
  await page.getByRole('heading', {name:'Neues Passwort wählen'}).waitFor();
  await page.getByLabel('Neues Passwort', {exact:true}).fill('synthetic password one');
  await page.getByLabel('Passwort bestätigen').fill('synthetic password two');
  await page.getByRole('button', {name:'Passwort ändern'}).click();
  await page.getByRole('alert').getByText('Die Passwörter stimmen nicht überein.').waitFor();
});

test('known login errors follow locale without losing credentials or unknown details', async t => {
  const { page } = await fixture(t, false);
  let submitted, rejectUnknown = false;
  await page.route('**/mock-api/auth/login', route => {
    submitted = route.request().postDataJSON();
    return route.fulfill({status:401, json:{detail:rejectUnknown ? 'Fixture-specific error' : 'Invalid email or password.'}});
  });
  await page.goto(base);
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.getByLabel('E-Mail', {exact:true}).fill('coach@example.com');
  await page.getByLabel('Passwort', {exact:true}).fill('fixture-password');
  await page.getByRole('button', {name:'Anmelden', exact:true}).click();
  await page.getByRole('alert').getByText('E-Mail-Adresse oder Passwort ist falsch.').waitFor();
  assert.deepEqual(submitted, {email:'coach@example.com', password:'fixture-password'});
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('en');
  await page.getByRole('alert').getByText('Invalid email or password.').waitFor();
  assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), 'coach@example.com');
  assert.equal(await page.getByLabel('Password', {exact:true}).inputValue(), 'fixture-password');
  rejectUnknown = true;
  await page.getByRole('button', {name:'Sign in', exact:true}).click();
  await page.getByRole('alert').getByText('Fixture-specific error').waitFor();
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.getByRole('alert').getByText('Fixture-specific error').waitFor();
});

for (const action of ['invite', 'reset']) {
  test(`expired ${action} link error follows locale and preserves its form`, async t => {
    const { page } = await fixture(t, false);
    let submitted;
    await page.route(`**/mock-api/auth/${action === 'invite' ? 'accept-invite' : 'reset-password'}`, route => {
      submitted = route.request().postDataJSON();
      return route.fulfill({status:400, json:{detail:'This link is invalid or expired.'}});
    });
    await page.goto(`${base}/#${action}=fixture-token`);
    await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
    await page.getByLabel('Neues Passwort', {exact:true}).fill('fixture password value');
    await page.getByLabel('Passwort bestätigen').fill('fixture password value');
    if (action === 'invite') await page.getByLabel('Dein Name').fill('Fixture Teammate');
    await page.getByRole('button', {name:action === 'invite' ? 'Einladung annehmen' : 'Passwort ändern'}).click();
    await page.getByRole('alert').getByText('Dieser Link ist ungültig oder abgelaufen.').waitFor();
    assert.equal(submitted.token, 'fixture-token');
    assert.equal(submitted.password, 'fixture password value');
    if (action === 'invite') assert.equal(submitted.name, 'Fixture Teammate');
    await page.getByLabel(/^(Language|Sprache)$/).selectOption('en');
    await page.getByRole('alert').getByText('This link is invalid or expired.').waitFor();
    assert.equal(await page.getByLabel('New password', {exact:true}).inputValue(), 'fixture password value');
    await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
    await page.getByRole('alert').getByText('Dieser Link ist ungültig oder abgelaufen.').waitFor();
  });
}

test('wide video button expands within viewport and restores details without losing drafts', async t => {
  const { page } = await fixture(t);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  const comment = page.locator('textarea[name="comment"]');
  await comment.fill('Keep while watching wide');
  const expand = page.getByRole('button', { name: 'Expand video to browser width', exact: true });
  const normalWidth = await page.locator('video').evaluate(video => video.getBoundingClientRect().width);
  assert.equal(await expand.evaluate(button => button.nextElementSibling.classList.contains('fullscreenToggle')), true);
  await expand.click();
  assert.equal(await page.locator('.playMetadata').isVisible(), false);
  assert.equal(await page.evaluate(() => document.fullscreenElement === null), true);
  const width = await page.locator('video').evaluate(video => video.getBoundingClientRect().width);
  assert.ok(width <= 1440 && width > normalWidth);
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
async function drawStroke(page) {
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  await stroke(page);
}
async function stroke(page) {
  const rect=await page.getByLabel('Video drawing surface',{exact:true}).boundingBox();
  await page.mouse.move(rect.x+rect.width*.2,rect.y+rect.height*.7);
  await page.mouse.down();await page.mouse.move(rect.x+rect.width*.7,rect.y+rect.height*.8,{steps:3});await page.mouse.up();
}

test('freehand autosaves multiple timestamp dots and pen edits the selected scene', async t => {
  const { page } = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);await mockDrawingVideo(page);
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  assert.equal(await page.locator('.drawingDot').count(),0);
  assert.equal(await page.getByRole('button',{name:'Save drawing',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'Done',exact:true}).count(),0);
  await stroke(page);
  const first=page.getByRole('button',{name:'Drawing at 2.000s',exact:true});
  await first.waitFor();
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  await page.locator('video').evaluate(video=>{video.currentTime=5;});
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  await stroke(page);
  const second=page.getByRole('button',{name:'Drawing at 5.000s',exact:true});
  await second.waitFor();
  await first.click();
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  const updated=page.waitForRequest(request=>request.method()==='PUT'&&request.url().endsWith('/drawing-1'));
  await stroke(page);
  await updated;
  await page.waitForFunction(()=>!document.querySelector('.drawingDirty'));
  assert.equal(await page.locator('.drawingDot').count(),2);
  assert.equal(await page.locator('.drawingSurface g').count(),2);
  await page.reload();await selected(page,1);await mockDrawingVideo(page,0);
  await first.waitFor();
  await page.locator('video').evaluate(video=>video.play());
  await page.locator('video').evaluate(video=>{video.currentTime=2.1;});
  await page.waitForFunction(()=>document.querySelector('video').paused&&document.querySelector('video').currentTime===2);
  await page.locator('.replaySeekTrack.drawingPaused').waitFor();
  assert.equal(await page.locator('.drawingSurface g').count(),2);
  await page.locator('video').evaluate(video=>video.play());
  await page.locator('video').evaluate(video=>{video.currentTime=5.1;});
  await page.waitForFunction(()=>document.querySelector('video').paused&&document.querySelector('video').currentTime===5);
  assert.equal(await page.locator('.drawingSurface g').count(),1);
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  await page.getByRole('button',{name:'Clear',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.drawingDot').length===1);
});

test('pen settings save color thickness and dashed styles; undo redo and touch work', async t=>{
  const {page}=await fixture(t,true,'coach',true);
  await page.setViewportSize({width:393,height:852});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page);
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  await page.getByRole('button',{name:'Pen settings',exact:true}).click();
  assert.equal(await page.getByLabel('Drawing color',{exact:true}).inputValue(),'#ffffff');
  assert.equal(await page.getByRole('button',{name:'Drawing color #ffffff'}).getAttribute('aria-pressed'),'true');
  await page.getByLabel('Drawing color',{exact:true}).fill('#ff0000');
  await page.getByLabel('Stroke width',{exact:true}).fill('8');
  await page.getByRole('button',{name:'Dash-dotted',exact:true}).click();
  await page.getByRole('button',{name:'Pen settings',exact:true}).click();
  await stroke(page);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  assert.equal(await page.locator('.drawingSurface g').count(),0);
  await page.getByRole('button',{name:'Redo',exact:true}).click();
  await page.getByRole('button',{name:'Drawing at 2.000s',exact:true}).waitFor();
  const line=page.locator('.drawingSurface polyline');
  assert.equal(await line.getAttribute('stroke'),'#ff0000');
  assert.equal(await line.getAttribute('stroke-width'),'8');
  assert.equal(await line.getAttribute('stroke-dasharray'),'18 10 2 10');
  const dots=await page.locator('.drawingDot').boundingBox();
  const track=await page.locator('.replaySeekTrack').boundingBox();
  assert.ok(Math.abs(dots.y+dots.height/2-(track.y+track.height/2))<1);
  await page.waitForFunction(()=>!document.querySelector('.drawingDirty'));
  const surface=page.getByLabel('Video drawing surface',{exact:true});
  await surface.scrollIntoViewIfNeeded();
  const bounds=await surface.boundingBox();
  const updated=page.waitForRequest(request=>request.method()==='PUT'&&request.url().endsWith('/drawing-1'));
  await surface.tap({position:{x:bounds.width*.5,y:bounds.height*.5}});
  await page.waitForFunction(()=>document.querySelectorAll('.drawingSurface polyline').length===2);
  await updated;
  await page.waitForFunction(()=>!document.querySelector('.drawingDirty'));
  assert.equal(await page.locator('.drawingSurface polyline').count(),2);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test('autosave continues across library navigation and preserves edits made during a save', async t=>{
  const {page}=await fixture(t);
  await page.goto(base);await page.getByRole('button',{name:/Practice Fixture/}).click();await selected(page,1);await mockDrawingVideo(page);
  await page.route('**/mock-api/api/films/fixture-play-1/drawings',async route=>{
    if(route.request().method()==='POST') await new Promise(resolve=>setTimeout(resolve,500));
    return route.fallback();
  });
  await drawStroke(page);
  await page.waitForRequest(request=>request.method()==='POST'&&request.url().endsWith('/drawings'));
  await stroke(page);
  await page.getByRole('button',{name:'← Library',exact:true}).click();
  await page.waitForTimeout(1200);
  await page.goForward();await selected(page,1);await mockDrawingVideo(page);
  const dot=page.getByRole('button',{name:'Drawing at 2.000s',exact:true});
  await dot.waitFor();await dot.click();
  assert.equal(await page.locator('.drawingSurface polyline').count(),2);
});

test('failed autosave keeps strokes and retries on reopening the pen', async t=>{
  const {page}=await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page);
  await page.route('**/mock-api/api/films/fixture-play-1/drawings',route=>route.fulfill({status:503,json:{detail:'Save unavailable'}}),{times:1});
  await drawStroke(page);
  await page.getByRole('alert').filter({hasText:'Save unavailable'}).waitFor();
  assert.equal(await page.locator('.drawingSurface polyline').count(),1);
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  await page.getByRole('button',{name:'Drawing at 2.000s',exact:true}).waitFor();
});

test('players can navigate dots without pen or editing controls', async t=>{
  const {page}=await fixture(t,true,'player');
  await page.route('**/mock-api/api/films/fixture-play-1/drawings',route=>route.fulfill({json:[{id:'read-only',film_id:'fixture-play-1',time_us:2000000,schema_version:1,shapes:[{id:'stroke',type:'freehand',color:'#ffcc00',width:.004,points:[{x:.1,y:.1},{x:.5,y:.5}]}],revision:1,author:'Coach'}]}));
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page);
  const dot=page.getByRole('button',{name:'Drawing at 2.000s',exact:true});
  await dot.waitFor();await dot.click();
  assert.equal(await page.locator('.drawingSurface g').count(),1);
  assert.equal(await page.getByRole('button',{name:'Draw',exact:true}).count(),0);
  assert.equal(await page.locator('.drawingToolbar').count(),0);
});

test('same-frame scenes each pause once and timeline dot cycles selected scenes', async t=>{
  const {page}=await fixture(t);
  const scenes=[1,2].map(n=>({id:'same-'+n,film_id:'fixture-play-1',time_us:0,schema_version:1,shapes:[{id:'stroke-'+n,type:'freehand',color:'#ffcc00',width:.004,points:[{x:.1,y:.1},{x:n*.2,y:.5}]}],revision:1,author:'Coach'}));
  await page.route('**/mock-api/api/films/fixture-play-1/drawings',route=>route.fulfill({json:scenes}));
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page,0);
  const dot=page.getByRole('button',{name:'Drawing at 0.000s (2 scenes)',exact:true});await dot.waitFor();
  for(const n of [1,2]) {
    await page.locator('video').evaluate(video=>video.play());
    await page.waitForFunction(()=>document.querySelector('video').paused);
    assert.equal(await page.locator('.drawingSurface g').getAttribute('data-shape'),'stroke-'+n);
  }
  await page.locator('video').evaluate(video=>video.play());await page.waitForTimeout(100);
  assert.equal(await page.locator('video').evaluate(video=>video.paused),false);
  await dot.click();await dot.click();await page.locator('video').evaluate(video=>video.dispatchEvent(new Event('seeked')));
  assert.equal(await page.locator('.drawingSurface g').getAttribute('data-shape'),'stroke-2');
});

for (const scenario of ['late seeking event', 'new seek target', 'media source change']) {
test(`decoded frame tracking handles ${scenario}`, async t => {
  const { page } = await fixture(t);
  await page.addInitScript(() => {
    let callbacks = new Map(), nextId = 0;
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
      const id = ++nextId; callbacks.set(id, callback); return id;
    };
    HTMLVideoElement.prototype.cancelVideoFrameCallback = id => callbacks.delete(id);
    window.presentFixtureFrame = mediaTime => {
      const pending = [...callbacks.values()]; callbacks.clear();
      for (const callback of pending) callback(performance.now(), {mediaTime});
    };
  });
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await mockDrawingVideo(page, .35);
  await page.locator('video').evaluate((video, scenario) => {
    window.presentFixtureFrame(.302);
    if (scenario === 'new seek target') video.currentTime = .7;
    video.dispatchEvent(new Event(scenario === 'media source change' ? 'emptied' : 'seeking'));
  }, scenario);
  const saved = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/drawings'));
  await drawStroke(page);
  assert.equal((await saved).postDataJSON().time_us, scenario === 'late seeking event' ? 302000 : scenario === 'new seek target' ? 700000 : 350000);
});
}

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
  const saved=page.waitForRequest(request=>request.method()==='POST'&&request.url().endsWith('/drawings'));
  await drawStroke(page);
  const box=await page.getByLabel('Video drawing surface',{exact:true}).boundingBox();
  assert.ok(Math.abs(box.width/box.height - 4/3)<.01);
  assert.equal((await saved).postDataJSON().time_us,Math.round(mediaTime*1000000));
  await page.waitForFunction(()=>!document.querySelector('.drawingDirty'));
  const secondSave=page.waitForRequest(request=>request.method()==='PUT'&&request.url().endsWith('/drawing-1'));
  await stroke(page);
  assert.equal((await secondSave).postDataJSON().time_us,Math.round(mediaTime*1000000));
  await page.waitForFunction(()=>!document.querySelector('.drawingDirty'));
  assert.equal(await page.locator('.drawingDot').count(),1);
  assert.equal(await page.locator('.drawingSurface polyline').count(),2);

  await page.getByRole('button',{name:'Draw',exact:true}).click();
  await page.locator('video').evaluate(async video=>{
    video.pause();
    await new Promise(resolve=>{video.addEventListener('seeked',resolve,{once:true});video.currentTime=0;});
    window.drawingSeekBacks=0;
    video.addEventListener('seeking',()=>{window.drawingSeekBacks++;});
    await video.play();
  });
  await page.waitForFunction(()=>document.querySelector('video').paused && document.querySelector('.replaySeekTrack.drawingPaused'));
  assert.equal(await page.locator('video').evaluate(video=>video.paused),true);
  assert.equal(await page.evaluate(()=>window.drawingSeekBacks),0);
  assert.equal(await page.getByRole('slider',{name:'Playback position',exact:true}).inputValue(),String(Math.round(mediaTime*1000000)/1000000));
  await page.keyboard.press('d');
  await page.waitForTimeout(50);
  assert.equal(await page.getByRole('slider',{name:'Playback position',exact:true}).inputValue(),String(Math.round(mediaTime*1000000)/1000000));
  await page.waitForFunction(()=>!document.querySelector('.drawingDot')&&!document.querySelector('video').paused);
  assert.equal(await page.locator('.replaySeekTrack.drawingPaused').count(),0);


});

test('clicking a drawing dot then play continues with a single click, including rewind',async t=>{
  const {page}=await fixture(t);
  const scene={id:'viewed',film_id:'fixture-play-1',time_us:2000000,schema_version:1,shapes:[{id:'stroke',type:'freehand',color:'#ffcc00',width:.004,points:[{x:.1,y:.1},{x:.5,y:.5}]}],revision:1,author:'Coach'};
  await page.route('**/mock-api/api/films/fixture-play-1/drawings',route=>route.fulfill({json:[scene]}));
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page,8);
  const dot=page.getByRole('button',{name:'Drawing at 2.000s',exact:true});await dot.waitFor();await page.waitForTimeout(100);
  await dot.click();await page.waitForTimeout(100);
  await page.locator('video').evaluate(video=>video.dispatchEvent(new Event('seeked')));
  await page.getByRole('button',{name:'Play',exact:true}).click();
  await page.locator('video').evaluate(video=>{video.currentTime=2.1;});
  await page.waitForTimeout(100);
  assert.equal(await page.locator('video').evaluate(video=>video.paused),false);
});

test('play enter and replay close the editor and continue playback',async t=>{
  const {page}=await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page);
  for(const command of ['play','enter','replay']) {
    await page.getByRole('button',{name:'Draw',exact:true}).click();
    await page.locator('.drawingToolbar').waitFor();
    if(command==='enter') {await page.getByRole('button',{name:'Draw',exact:true}).evaluate(button=>button.blur());await page.keyboard.press('Enter');}
    else await page.getByRole('button',{name:command==='play'?'Play':'Replay',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('.drawingToolbar'));
    assert.equal(await page.locator('video').evaluate(video=>video.paused),false);
  }
});

for (const strokeBeforeResponse of [true,false]) test('an in-flight save never rebases onto another timestamp scene: '+strokeBeforeResponse,async t=>{
  const {page}=await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page);
  await drawStroke(page);await page.getByRole('button',{name:'Drawing at 2.000s',exact:true}).waitFor();
  await page.getByRole('button',{name:'Draw',exact:true}).click();await page.locator('video').evaluate(video=>{video.currentTime=5;});
  await drawStroke(page);await page.getByRole('button',{name:'Drawing at 5.000s',exact:true}).waitFor();
  await page.getByRole('button',{name:'Drawing at 2.000s',exact:true}).click();await page.getByRole('button',{name:'Draw',exact:true}).click();
  let release;
  const held=new Promise(resolve=>release=resolve);
  await page.route('**/mock-api/api/films/fixture-play-1/drawings/drawing-1',async route=>{
    if(route.request().method()==='PUT'){await held;await route.fallback();}else await route.fallback();
  });
  const pending=page.waitForRequest(request=>request.method()==='PUT'&&request.url().endsWith('/drawing-1'));
  await stroke(page);await pending;
  await page.getByRole('button',{name:'Drawing at 5.000s',exact:true}).click();
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  await answerConfirmation(page, 'Discard');
  const next=page.waitForRequest(request=>request.method()==='PUT'&&request.url().endsWith('/drawing-2'));
  if(strokeBeforeResponse)await stroke(page);
  release();
  if(!strokeBeforeResponse){await page.waitForTimeout(75);await stroke(page);}
  await next;await page.waitForFunction(()=>!document.querySelector('.drawingDirty'));
  await page.reload();await selected(page,1);await mockDrawingVideo(page);
  await page.getByRole('button',{name:'Drawing at 2.000s',exact:true}).waitFor();
  assert.equal(await page.locator('.drawingDot').count(),2);
});

test('D deletes the viewed drawing point while typing D leaves it intact',async t=>{
  const {page}=await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page);
  await drawStroke(page);
  const dot=page.getByRole('button',{name:'Drawing at 2.000s',exact:true});await dot.waitFor();
  await page.getByRole('button',{name:'Draw',exact:true}).click();await dot.click();
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  await page.locator('textarea[name="comment"]').fill('D');
  await page.locator('textarea[name="comment"]').press('d');
  assert.equal(await dot.count(),1);
  await dot.click();await page.keyboard.press('d');
  await page.waitForFunction(()=>!document.querySelector('.drawingDot'));
  await page.locator('textarea[name="comment"]').fill('');
  await page.reload();await selected(page,1);await mockDrawingVideo(page);
  await page.getByRole('button',{name:'Draw',exact:true}).waitFor();
  assert.equal(await page.locator('.drawingDot').count(),0);
});

test('pointer-clicked pen does not capture Space; deletion fades then resumes playback',async t=>{
  const {page}=await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page);
  const pen=page.getByRole('button',{name:'Draw',exact:true});await pen.click();
  assert.equal(await pen.evaluate(button=>document.activeElement===button),false);
  await page.keyboard.press('Space');
  await page.waitForFunction(()=>!document.querySelector('.drawingToolbar')&&!document.querySelector('video').paused);
  await page.keyboard.press('Space');
  await drawStroke(page);
  const dot=page.getByRole('button',{name:'Drawing at 2.000s',exact:true});await dot.waitFor();
  await pen.click();await dot.click();
  await page.keyboard.press('d');
  await page.locator('.drawingDot.drawingDeleting').waitFor();
  await page.waitForFunction(()=>!document.querySelector('.drawingDot')&&!document.querySelector('video').paused);
  assert.equal(await page.locator('.drawingSurface').count(),0);
});


test('expanded video fits both viewport dimensions using intrinsic video aspect ratio',async t=>{
  const {page}=await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);
  await page.getByRole('button',{name:'Expand video to browser width',exact:true}).click();
  for(const [width,height,vw,vh] of [[1440,900,1920,1080],[1440,500,1920,1080],[900,900,1080,1920],[393,852,640,480],[852,393,640,480]]) {
    await page.setViewportSize({width,height});
    await page.locator('video').evaluate((video,[w,h])=>{
      Object.defineProperty(video,'videoWidth',{get:()=>w,configurable:true});
      Object.defineProperty(video,'videoHeight',{get:()=>h,configurable:true});
      video.dispatchEvent(new Event('resize'));
    },[vw,vh]);
    await page.waitForFunction(({ratio,maxHeight})=>{
      const video=document.querySelector('video').getBoundingClientRect();
      const panel=document.querySelector('.cinemaPlayer').getBoundingClientRect();
      return Math.abs(video.width/video.height-ratio)<.01 && panel.height<=maxHeight;
    },{ratio:vw/vh,maxHeight:height});
    const rect=await page.locator('video').boundingBox();
    assert.ok(rect.width<=width);
    assert.ok(rect.height<=height);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
});

test('incomplete passes replay only the missed snaps in game order for coaches and players', async t=>{
  for(const role of ['coach','player']){
    const mobile=role==='player';
    const {page,films}=await fixture(t,true,role,mobile);
    const results=['Inc','Catch FD',mobile?'Incomplete':'','Catch'];
    const snaps=results.map((result,index)=>({
      ...films[index],game_id:'fixture-session',title:'Snap '+(index+1),result,pass_outcome:null,
    }));
    // The library response order need not match game order.
    films.splice(0,4,...snaps.reverse());
    const writes=[];
    page.on('request',req=>{
      if(!['GET','HEAD','OPTIONS'].includes(req.method())) writes.push([req.method(),new URL(req.url()).pathname]);
    });
    await page.setViewportSize({width:mobile?390:1350,height:844});
    await page.goto(base+'/sessions/fixture-session?play=fixture-play-3');
    await selected(page,3);
    const stats=page.getByRole('button',{name:'Stats',exact:true});
    const offense=page.locator('.gameStats').getByRole('region',{name:'Offense',exact:true});
    await stats.click();
    if(!mobile){
      await offense.getByText('2/3 (67%)',{exact:true}).waitFor();
      await offense.getByRole('button',{name:'Incomplete passes 1',exact:true}).waitFor();
      await page.getByRole('button',{name:'Clips',exact:true}).click();
      const editor=page.locator('.playMetadata');
      await editor.getByRole('combobox',{name:'Result',exact:true}).fill('Incomplete');
      await editor.locator('.saveIndicator.saved').waitFor();
      assert.equal(films.find(film=>film.id==='fixture-play-3').result,'Incomplete');
      await stats.click();
    }
    await offense.getByText('2/4 (50%)',{exact:true}).waitFor();
    const shortcut=offense.getByRole('button',{name:'Incomplete passes 2',exact:true});
    if(mobile){
      await shortcut.waitFor();
      await page.getByLabel('Language').selectOption('de');
      const translated=offense.getByRole('button',{name:'Unvollständige Pässe 2',exact:true});
      assert.ok(await translated.evaluate(el=>el.clientHeight>=44 && el.clientWidth>=44));
      await translated.tap();
      await page.getByRole('button',{name:'Filter entfernen: Offense · Unvollständig',exact:true}).waitFor();
      await page.getByLabel('Sprache').selectOption('en');
    }else{
      await offense.getByRole('button',{name:/Pass completions/}).focus();
      await page.keyboard.press('Tab');
      assert.ok(await shortcut.evaluate(el=>el===document.activeElement));
      await page.keyboard.press('Enter');
    }
    await selected(page,1);
    await page.getByRole('button',{name:'Remove filter: Offense · Incomplete',exact:true}).waitFor();
    const playlist=page.locator('.playListSelect strong');
    assert.deepEqual(await playlist.allTextContents(),['Snap 1','Snap 3']);
    await page.getByRole('button',{name:'Next play',exact:true}).click();
    await selected(page,3);
    assert.equal(await page.locator('.playPosition').textContent(),'2 / 2');
    await page.getByRole('button',{name:'Previous play',exact:true}).click();
    await selected(page,1);
    await page.locator('video').evaluate(video=>video.dispatchEvent(new Event('ended')));
    await selected(page,3);
    await page.getByRole('button',{name:'Clear filters',exact:true}).click();
    await selected(page,3);
    assert.equal(await page.locator('.playPosition').textContent(),'3 / 4');
    assert.deepEqual(await playlist.allTextContents(),['Snap 1','Snap 2','Snap 3','Snap 4']);
    assert.deepEqual(writes,mobile?[]:[['PATCH','/mock-api/api/films/fixture-play-3']]);
  }
});

test('unit summaries count only our catches and their scores, with matching replay and CSV', async t => {
  const { page, films } = await fixture(t);
  const template = films[0];
  const comparison = films.at(-1);
  const plays = [
    // Recognized outcomes override even a contradictory legacy field.
    ['O', ' Catch ', 1, 'Sam', 'incomplete'],
    ['O', 'catch  FD', 2, 'sam'],
    ['O', 'Catch TD', 3],
    ['O', 'Run TD', 1, 'Sam'],
    ['O', 'Drop', 4, 'Sam'],
    ['O', 'Run FD', 2],
    ['O', 'Inc', 1],
    ['O', 'Spike', 3],
    ['O', 'Pick', 1],
    ['O', 'Sack', 2],
    ['O', 'TD', 3, 'Other'],
    ['O', 'Touchdown', 1, 'Alex', 'complete'],
    ['O', 'Run', 1],
    ['D', 'TD', 2],
    ['D', 'Catch TD', 1, 'Sam'],
    ['D', 'Catch FD', 3],
    ['D', 'Run FD', 4],
    ['D', 'Interception', 4],
    ['D', 'TD', 0],
    ['D', '', null],
    ['D', 'TD called back', 1],
    ['', 'Catch TD', 1, 'Sam', 'complete'],
  ];
  films.splice(0,films.length,...plays.map(([unit,result,down,receiver,pass = null],i) => ({
    ...template, id:'snap-'+i, title:'Snap '+i, position:i+1, scout:{unit,receiver}, result, down, pass_outcome:pass,
  })), {...comparison,result:'Catch',scout:{unit:'O',receiver:'Sam'}});
  films.push(
    {...comparison,id:'other-miss',result:'Inc'},
    {...template,id:'deleted-miss',result:'Inc',status:'deleting'},
    {...template,id:'unknown-miss',result:'Incomplete',scout:{}},
  );
  await page.goto(base+'/sessions/fixture-session?play=snap-0');
  const stats = page.locator('.gameStats');
  const side = unit => stats.getByRole('region',{name:unit,exact:true});
  const offense = side('Offense'), defense = side('Defense');
  const report = stats.getByRole('combobox',{name:'Breakdown'});
  const showStats = () => page.getByRole('button',{name:'Stats',exact:true}).click();
  const metric = (card,label) => card.getByRole('button',{name:label}).locator('strong').innerText();
  await showStats();
  assert.equal(await metric(offense,/Offensive snaps/),'13');
  assert.equal(await metric(defense,/Defensive snaps/),'8');
  assert.equal(await metric(offense,/Pass completions/),'4/8 (50%)');
  assert.equal(await metric(offense,/Incomplete passes/),'3');
  assert.equal(await defense.getByRole('button',{name:/Incomplete passes/}).count(),0);
  assert.equal(await metric(offense,/Touchdowns/),'4');
  assert.equal(await metric(offense,/First downs/),'2');
  assert.equal(await metric(defense,/TDs allowed/),'2');
  assert.equal(await metric(defense,/First downs allowed/),'2');
  assert.equal(await metric(defense,/Interceptions/),'1');
  await defense.getByText('Results logged: 7/8').waitFor();
  await defense.getByRole('button',{name:/Snaps by down/}).click();
  assert.equal(await report.inputValue(),'down');
  await stats.getByRole('button',{name:'Downs: Down 4, 2 clips in Practice Fixture'}).waitFor();
  await stats.getByRole('button',{name:'Downs: PAT, 1 clip in Practice Fixture'}).waitFor();
  await offense.getByRole('button',{name:/Catches by receiver/}).click();
  assert.equal(await report.inputValue(),'catches');
  await stats.getByLabel('Compare game').selectOption('*');
  await stats.getByRole('button',{name:'Catches by receiver: Unlogged, 1 clip in Practice Fixture'}).waitFor();
  assert.equal(await stats.locator('tfoot').innerText(),'Total\t4\t1\t5');
  const download=page.waitForEvent('download');
  await stats.getByRole('button',{name:'Export CSV'}).click();
  const csv=require('node:fs').readFileSync(await (await download).path(),'utf8');
  assert.match(csv,/"Sam","2","1","3"/);
  assert.doesNotMatch(csv,/Other/);
  const replay = async (control, first, total, chip) => {
    await control.click();
    await page.waitForURL(base+'/sessions/fixture-session?play=snap-'+first);
    await page.getByRole('button',{name:'Remove filter: '+chip,exact:true}).waitFor();
    assert.equal(await page.locator('.playPosition').textContent(),'1 / '+total);
    await showStats();
  };
  await replay(stats.getByRole('button',{name:'Catches by receiver: Sam, 2 clips in Practice Fixture'}),0,2,'Catches by receiver: Sam');
  await replay(defense.getByRole('button',{name:/TDs allowed/}),13,2,'Defense · Touchdowns');
  await replay(defense.getByRole('button',{name:/First downs allowed/}),15,2,'Defense · First downs');
  await replay(offense.getByRole('button',{name:/Touchdowns/}),2,4,'Offense · Touchdowns');
  await replay(offense.getByRole('button',{name:/Incomplete passes/}),4,3,'Offense · Incomplete');
  await offense.getByRole('button',{name:/Pass completions/}).click();
  await stats.getByRole('button',{name:'Offensive passing: No pass attempt, 4 clips in Practice Fixture'}).waitFor();
  await stats.getByRole('button',{name:'Offensive passing: Incomplete, 3 clips in Practice Fixture'}).waitFor();
  await stats.getByRole('button',{name:'Offensive passing: Intercepted, 1 clip in Practice Fixture'}).waitFor();
});

test('unit cards fit multi-digit counts and distinguish missing defense results from zero', async t => {
  const {page,films}=await fixture(t);
  for(let i=0;i<122;i++) films.push({
    ...films[0],id:'sample-'+i,position:i+4,scout:{unit:'O', receiver:'LongName'.repeat(12)},
  });
  Object.assign(films[1], {scout:{unit:'D'},result:''});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  const defense=page.locator('.gameStats').getByRole('region',{name:'Defense',exact:true});
  await defense.getByText('Results logged: 0/1').waitFor();
  assert.deepEqual(await defense.locator('.unitMetrics strong').allTextContents(),['—','—','—']);
  await page.getByText('123/124 (99%)',{exact:true}).waitFor();
  for(const locale of ['en','de']){
    await page.getByLabel(/^(Language|Sprache)$/).selectOption(locale);
    for(const width of [320,390,880,881,1280]){
      await page.setViewportSize({width,height:800});
      const fits=await page.locator('.gameStats').evaluate(el=>{
        const gap=getComputedStyle(el.querySelector('.reportControls')).columnGap;
        return parseFloat(gap)>0 && document.documentElement.scrollWidth<=innerWidth &&
          [...el.querySelectorAll('.unitSummary')].every(card=>{
            const head=card.querySelector('.unitHeading').getBoundingClientRect();
            const strip=card.querySelector('.unitMetrics').getBoundingClientRect();
            const footer=card.querySelector('.unitDetail').getBoundingClientRect();
            return strip.top-head.bottom<5 && head.height<80 && strip.bottom<=footer.top+1 &&
              [...card.querySelectorAll('.unitMetrics button')].every(button=>
                button.scrollHeight<=button.clientHeight+1 && button.scrollWidth<=button.clientWidth+1);
          });
      });
      assert.ok(fits,locale+' '+width);
    }
  }
});

test('one shared result survives switching units and invalidates a stale pass classification', async t => {
  const { page, films } = await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  const form=page.locator('.playMetadata');
  const result=form.getByRole('combobox',{name:'Result',exact:true});
  const switchUnit=name => form.getByRole('group',{name:'O/D'}).getByRole('button',{name}).click();
  const saved = () => form.locator('.saveIndicator.saved').waitFor();
  await switchUnit('Defense');
  await result.fill('Run TD');
  await saved();
  assert.equal(films[0].pass_outcome,null);
  assert.equal(films[0].result,'Run TD');
  assert.equal(films[0].scout.unit,'D');
  await form.getByRole('tab',{name:'Defense'}).click();
  assert.equal(await result.inputValue(),'Run TD');
  await form.getByRole('tab',{name:'General'}).click();
  await switchUnit('Offense');
  assert.equal(await result.inputValue(),'Run TD');
  await form.getByText('Offensive pass: No pass attempt').waitFor();
  await result.fill('Team custom result');
  await saved();
  assert.equal(films[0].result,'Team custom result');
  assert.equal(await form.getByText(/Offensive pass:/).count(),0);
  await page.getByRole('button',{name:'Breakdown',exact:true}).click();
  const sheet=page.locator('.scoutSheet');
  await sheet.locator('.scoutGroups').getByRole('button',{name:'Defense'}).click();
  const cell=sheet.getByLabel('Result for Third play');
  assert.ok(await cell.evaluate(el => [...el.list.options].some(option=>option.value==='Catch TD')));
  await cell.fill('TD');
  await cell.press('Enter');
  await sheet.getByText('All changes saved').waitFor();
  assert.equal(films[2].pass_outcome,null);
  assert.equal(films[2].result,'TD');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByText('No recorded attempts',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:/Incomplete passes/}).count(),0);
});

test('scout logging, game comparisons and stat drill-down use the matching clips', async t => {
  const { page } = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  await page.getByRole("group",{name:"Strong side"}).getByRole("button",{name:"Right"}).click();
  await page.getByRole('combobox',{name:'Receiver',exact:true}).fill('Slot A');
  await page.locator('.playMetadata').getByRole('status').filter({hasText:/^Saved$/}).waitFor();
  await page.getByRole('button', {name:'Next play',exact:true}).click();
  await selected(page,2);
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  await page.getByRole("combobox",{name:"Result",exact:true}).fill('Catch FD');
  await page.waitForFunction(() => document.querySelector('.playMetadata [role=status]')?.textContent === 'Saving…');
  await page.waitForFunction(() => document.querySelector('.playMetadata [role=status]')?.textContent === 'Saved');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByText('2/3 (67%)',{exact:true}).waitFor();
  await page.getByRole('combobox',{name:'Breakdown',exact:true}).selectOption('side');
  await page.getByRole('button',{name:'Sides: Right, 1 clip in Practice Fixture'}).click();
  await selected(page,1);
  assert.equal(await page.locator('.playPosition').textContent(), '1 / 1');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByRole('combobox',{name:'Breakdown',exact:true}).selectOption('receiver');
  await page.getByRole("group",{name:"Unit",exact:true}).getByRole("button",{name:"Offense"}).click();
  await page.getByLabel('Compare game').selectOption('comparison');
  await page.getByRole('button',{name:'Receivers: Slot A, 1 clip in Practice Fixture'}).waitFor();
  await page.getByRole('button',{name:'Receivers: Slot B, 1 clip in Comparison Game'}).click();
  await page.waitForURL(base + '/sessions/comparison?play=compare-1');
  assert.equal(await page.locator('.playPosition').textContent(),'1 / 1');
  await page.reload();
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByText('No recorded attempts',{exact:true}).waitFor();
});

test('players can replay a filtered pair and never advance into another clip', async t => {
  const {page} = await fixture(t,true,'player');
  await page.setViewportSize({width:390,height:844});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByRole('button',{name:'Formations / motions: Trips, 2 clips in Practice Fixture'}).click();
  await selected(page,1);
  assert.equal(await page.getByRole('button',{name:'Save and next'}).count(),0);
  await page.locator('video').evaluate(video=>video.dispatchEvent(new Event('ended')));
  await selected(page,3);
  assert.equal(await page.locator('.playPosition').textContent(),'2 / 2');
  await page.locator('video[autoplay]').waitFor();
  await mockDrawingVideo(page, 30);
  await page.locator('video').evaluate(video => {
    video.pause();
    video.dispatchEvent(new Event('ended'));
  });
  // Wait for the end handler's state update, not the already selected last clip.
  await page.locator('video:not([autoplay])').waitFor();
  await selected(page, 3);
  assert.equal(await page.locator('.notice[role="status"]').count(), 0);
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  assert.ok(await page.locator('video').evaluate(video => !video.paused && video.currentTime === 0));
  await page.getByRole('button',{name:'Clear filters',exact:true}).click();
  await selected(page,3);
  assert.equal(await page.locator('.playPosition').textContent(),'3 / 3');
});

test('stat percentages keep their sample size visible in cells and column totals', async t => {
  const {page} = await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  // Pass completions already show the fraction with its denominator.
  await page.getByText('1/2 (50%)',{exact:true}).waitFor();
  // Count mode keeps plain counts.
  assert.equal(
    await page.getByRole('button',{name:'Formations / motions: Trips, 2 clips in Practice Fixture'}).textContent(),
    '2 ›',
  );
  // Share mode shows the column denominator beside every percentage.
  await page.getByRole('combobox',{name:'Show',exact:true}).selectOption('share');
  const trips = page.getByRole('button',{name:'Formations / motions: Trips, 2 of 3 clips in Practice Fixture'});
  await trips.waitFor();
  assert.equal(await trips.textContent(),'2 (67% of 3) ›');
  const bunch = page.getByRole('button',{name:'Formations / motions: Bunch, 1 of 3 clips in Practice Fixture'});
  await bunch.waitFor();
  assert.equal(await bunch.textContent(),'1 (33% of 3) ›');
  // The total row still shows the raw sample size of the column.
  assert.equal(await page.locator('.scoutReport tfoot').textContent(),'Total3');
});

test('side-by-side game comparison keeps per-column sample sizes and honest totals', async t => {
  const {page} = await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByLabel('Compare game').selectOption('comparison');
  // Wait for the compared column to render before reading headers and cells.
  const compareTrips = page.getByRole('button',{name:'Formations / motions: Trips, 1 clip in Comparison Game'});
  await compareTrips.waitFor();
  const head = page.locator('.scoutReport thead tr');
  assert.equal(await head.locator('th').nth(1).textContent(),'Practice Fixture3 clips');
  assert.equal(await head.locator('th').nth(2).textContent(),'Comparison Game1 clip');
  assert.equal(await head.locator('th').nth(3).textContent(),'Total4 clips');
  // Count mode keeps per-column counts and the combined total column.
  assert.equal(
    await page.getByRole('button',{name:'Formations / motions: Trips, 2 clips in Practice Fixture'}).textContent(),
    '2 ›',
  );
  assert.equal(await compareTrips.textContent(),'1 ›');
  assert.equal(await page.locator('.scoutReport tbody tr').first().locator('td').nth(2).textContent(),'3');
  // Share mode keeps each column's own denominator and a combined one for the total.
  await page.getByRole('combobox',{name:'Show',exact:true}).selectOption('share');
  const shareTrips = page.getByRole('button',{name:'Formations / motions: Trips, 2 of 3 clips in Practice Fixture'});
  await shareTrips.waitFor();
  const shareCompareTrips = page.getByRole('button',{name:'Formations / motions: Trips, 1 of 1 clip in Comparison Game'});
  await shareCompareTrips.waitFor();
  assert.equal(await shareTrips.textContent(),'2 (67% of 3) ›');
  assert.equal(await shareCompareTrips.textContent(),'1 (100% of 1) ›');
  assert.equal(await page.locator('.scoutReport tbody tr').first().locator('td').nth(2).textContent(),'3 (75% of 4)');
  // Drill-down from the compared game still replays that game's clips.
  await shareCompareTrips.click();
  await page.waitForURL(base+'/sessions/comparison?play=compare-1');
  assert.equal(await page.locator('.playPosition').textContent(),'1 / 1');
});

test('trend markers cluster downs, situations and sequences with honest support', async t => {
  const {page,films} = await fixture(t);
  films[0].down = 3; films[1].down = 3; films[2].down = 1;
  films[0].scout.situation = 'Red zone'; films[1].scout.situation = 'Red zone';
  // Four extra clips: positions 1,1,1,2 -> ranks 2,3,4,6 of 7 -> thirds 1,1,2,3.
  for (const [index,down] of [[4,1],[5,1],[6,2],[7,1]]) {
    films.push({
      id:`trend-play-${index}`, game_id:'fixture-session', position:index===7?2:1,
      title:`Extra play ${index}`, opponent:'', notes:'', size_bytes:100,
      created_at:`2026-01-01T00:00:0${index}`, status:'original', processing_error:'',
      processing_progress:null, down, distance:null, scout:{unit:'O'},
      formation:'Spread', offense_call:'', defense_call:'', pass_outcome:null,
      result:'', tags:[], comment:'',
    });
  }
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByRole('combobox',{name:'Breakdown',exact:true}).selectOption('unit');
  const offense = page.getByRole('button',{name:'Units: Offense, 7 clips in Practice Fixture'});
  await offense.waitFor();
  // Rows stay intact: one row per unit value, no extra rows.
  assert.equal(await page.locator('.scoutReport tbody tr').count(),1);
  assert.equal(await offense.textContent(),'7 ›');
  // Downs 3,3,1,1,1,2,1 -> Down 1 with 4 of 7 clips.
  assert.equal(await page.getByRole('img',{name:'Down 1 · 4 of 7 clips'}).count(),1);
  // Situations 2x Red zone -> marker with its support, 2 of 7.
  assert.equal(await page.getByRole('img',{name:'Situation: Red zone · 2 of 7 clips'}).count(),1);
  // Sequence thirds are 1,1,1,2,2,3,3 -> early third with 3 of 7 clips.
  assert.equal(await page.getByRole('img',{name:'Early in the game · 3 of 7 clips'}).count(),1);
  // The same row also clusters per value: formation rows reuse the same ranks.
  await page.getByRole('combobox',{name:'Breakdown',exact:true}).selectOption('formation');
  await page.getByRole('button',{name:'Formations / motions: Trips, 2 clips in Practice Fixture'}).waitFor();
  assert.equal(await page.locator('.scoutReport tbody tr').count(),3);
  // Spread: thirds 1,1,2,3 (early, 2 of 4) and downs 1,1,2,1 (Down 1, 3 of 4).
  assert.equal(await page.getByRole('img',{name:'Early in the game · 2 of 4 clips'}).count(),1);
  assert.equal(await page.getByRole('img',{name:'Down 1 · 3 of 4 clips'}).count(),1);
  // Trips: downs 3 and 1 tie -> no down marker, but the lone logged situation is kept honest.
  assert.equal(await page.getByRole('img',{name:'Situation: Red zone · 1 of 2 clips'}).count(),1);
  assert.equal(await page.locator('.scoutReport tbody tr', {hasText:'Trips'}).locator('img[aria-label^="Down"]').count(),0);
  // Bunch: a single clip still describes itself (1 of 1) instead of being hidden.
  assert.equal(await page.getByRole('img',{name:'Mid-game · 1 of 1 clip'}).count(),1);
  // Switching to German localizes every marker label.
  await page.getByLabel('Language').selectOption('de');
  assert.equal(await page.getByRole('img',{name:'Down 1 · 3 von 4 Clips'}).count(),1);
  assert.equal(await page.getByRole('img',{name:'Mittlere Spielphase · 1 von 1 Clip'}).count(),1);
  assert.equal(await page.getByRole('img',{name:'Frühe Spielphase · 2 von 4 Clips'}).count(),1);
  assert.equal(await page.getByRole('img',{name:'Situation: Red zone · 1 von 2 Clips'}).count(),1);
});

test('stat report keeps sample sizes and markers compact on small screens in both locales', async t => {
  const {page,films} = await fixture(t);
  await page.setViewportSize({width:390,height:844});
  films[0].down = 3; films[1].down = 3; films[2].down = 3;
  films[0].scout.situation = 'Red zone';
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByRole('combobox',{name:'Show',exact:true}).selectOption('share');
  const trips = page.getByRole('button',{name:'Formations / motions: Trips, 2 of 3 clips in Practice Fixture'});
  await trips.waitFor();
  assert.equal(await trips.textContent(),'2 (67% of 3) ›');
  assert.equal(await page.getByRole('img',{name:'Down 3 · 2 of 2 clips'}).count(),1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  await page.getByLabel('Language').selectOption('de');
  const tripsDe = page.getByRole('button',{name:'Formationen / Motions: Trips, 2 von 3 Clips in Practice Fixture'});
  await tripsDe.waitFor();
  assert.equal(await tripsDe.textContent(),'2 (67% von 3) ›');
  assert.equal(await page.getByRole('img',{name:'Down 3 · 2 von 2 Clips'}).count(),1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
});

test('stat report cells stay keyboard reachable and trend markers never capture focus', async t => {
  const {page,films} = await fixture(t);
  films[0].down = 3; films[1].down = 3;
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  assert.ok(await page.getByRole('img',{name:'Down 3 · 2 of 2 clips'}).count() >= 1);
  const focusableInBadges = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.statTrends'))
      .flatMap(el=>Array.from(el.querySelectorAll('button, a, input, select, [tabindex]'))).length,
  );
  assert.equal(focusableInBadges,0);
  // Tab through the page controls until a report cell is reached.
  let reached = false;
  for (let i=0;i<60;i++) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(()=>document.activeElement?.closest('.scoutReport td') !== null);
    if (reached) break;
  }
  assert.ok(reached,'a stat cell button is reachable by Tab');
  await page.keyboard.press('Enter');
  await selected(page,1);
  assert.equal(await page.locator('.playPosition').textContent(),'1 / 2');
  await page.getByRole('button',{name:'Clear filters',exact:true}).click();
  assert.equal(await page.locator('.playPosition').textContent(),'1 / 3');
});

test('CSV export keeps its canonical format while on-screen sample sizes change', async t => {
  const {page} = await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByLabel('Compare game').selectOption('*');
  await page.getByRole('combobox',{name:'Show',exact:true}).selectOption('share');
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export CSV',exact:true}).click();
  const csv=require('node:fs').readFileSync(await (await download).path(),'utf8');
  const expected=[
    '"Formations / motions","Practice Fixture","Comparison Game","Total"',
    '"Trips","2 (67%)","1 (100%)","3 (75%)"',
    '"Bunch","1 (33%)","0 (0%)","1 (25%)"',
    '"Total","3 (100%)","1 (100%)","4 (100%)"',
  ].join('\r\n');
  assert.equal(csv,'\uFEFF'+expected);
});

test('members use the same play logger and session Breakdown with team-scoped editing, not coaching tools', async t => {
  const {page,identity,films} = await fixture(t,true,'player');
  const writes=[];
  await page.route('**/mock-api/api/films/fixture-play-1',route=>{
    assert.equal(route.request().method(),'PATCH');
    const change=route.request().postDataJSON();writes.push(change);
    Object.assign(films[0],change);
    return route.fulfill({json:films[0]});
  });
  const optionWrites=[];
  await page.route('**/mock-api/api/playbook-options**',route=>{
    if(route.request().method()!=='GET') optionWrites.push(route.request().method());
    return route.fulfill({json:[{id:'one',field:'formation',value:'Trips'}]});
  });
  const logger=page.locator('.playMetadata');
  const sheet=page.locator('.scoutSheet');
  const button = name=>page.getByRole('button',{name,exact:true});
  for (const granted of [false,true,false]) {
    Object.assign(identity,{can_edit_stats:granted,team_id:granted?'editable':'restricted'});
    await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
    await selected(page,1);
    assert.deepEqual(await logger.getByRole('tab').allTextContents(),['General','O#','D#','Discussion']);
    assert.equal(await logger.getByLabel('Distance',{exact:true}).isEnabled(), granted);
    assert.equal(await logger.getByRole('button',{name:'Offense',exact:true}).isEnabled(),granted);
    assert.equal(await page.locator('.playMetadata .statsReadOnly').count(),Number(!granted));
    assert.equal(await button('Add clips').count(),0);
    assert.equal(await button('Draw').count(),0);
    assert.equal(await button('Edit session details').count(),0);
    assert.equal(await page.locator('.reviewStar[aria-label="Mark for review: First play"]').count(),Number(granted));
    await logger.getByRole('tab',{name:'Offense'}).click();
    const formation=logger.getByRole('combobox',{name:'Formation'});
    assert.equal(await formation.isEnabled(),granted);
    if(granted) {
      await formation.click();
      assert.equal(await logger.getByRole('button',{name:/Delete choice/}).count(),0);
      await formation.fill('Spread');await formation.press('Enter');
      await page.waitForFunction(()=>document.querySelector('.playMetadata .saveIndicator.saved'));
      assert.deepEqual(writes,[{formation:'Spread'}]);
    }
    await button('Breakdown').click();
    const cell=sheet.getByLabel('Formation for First play');
    assert.equal(await cell.isEnabled(),granted);
    assert.equal(await sheet.getByRole('group',{name:'Down for First play'}).getByRole('button',{name:'1st'}).isEnabled(),granted);
    if(granted){
      assert.equal(await cell.inputValue(),'Spread');
      await cell.fill('Stack');await cell.press('Enter');
      await sheet.getByText('All changes saved').waitFor();
    } else {
      await sheet.getByText('View only').waitFor();
      assert.equal(await sheet.locator('input:enabled,.segments button:enabled').count(),0);
    }
    await sheet.locator('.scoutGroups').getByRole('button',{name:'Situation',exact:true}).click();
    assert.equal(await sheet.getByLabel('D# Call for First play').isEnabled(),granted);
    assert.equal(await sheet.getByLabel('Coverage for First play').isEnabled(),granted);
    await sheet.locator('.scoutGroups').getByRole('button',{name:'Defense',exact:true}).click();
    for (const field of ['Alignment','Blitz','Assignment','Result','Comment']) {
      assert.equal(await sheet.getByLabel(field+' for First play',{exact:true}).isEnabled(),granted);
    }
    await sheet.getByRole('button',{name:'Second play',exact:true}).click();
    await selected(page,2);
  }
  assert.deepEqual(writes,[{formation:'Spread'},{formation:'Stack'}]);
  assert.deepEqual(optionWrites,[]);
});

test('Defense Breakdown keeps five fields in logger order and saves its own comment across views', async t => {
  const { page, films } = await fixture(t);
  const play = films[0];
  play.scout = {unit:'D', coverage:'Zone', defense_note:'Initial note'};
  play.defense_call = 'Contain';
  play.comment = 'Offensive comment';
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Breakdown',exact:true}).click();
  const sheet = page.locator('.scoutSheet');
  const group = name => sheet.locator('.scoutGroups').getByRole('button',{name,exact:true}).click();
  const headers = () => sheet.getByRole('columnheader').allTextContents();
  const fields = ['Alignment','Blitz','Assignment','Result','Comment'];
  const values = ['Even','Left','Man','Catch FD','Protect the edge'];
  await group('Defense');
  assert.deepEqual(await headers(),['Clip',...fields]);
  const cell = field => sheet.getByLabel(field+' for First play',{exact:true});
  assert.equal(await cell('Comment').inputValue(),'Initial note');
  for (const [i,field] of fields.entries()) await cell(field).fill(values[i]);
  await cell('Comment').press('Enter');
  await sheet.getByText('All changes saved').waitFor();
  assert.deepEqual(play.scout,{unit:'D', coverage:'Zone', alignment:'Even', blitz:'Left', assignment:'Man', defense_note:'Protect the edge'});
  assert.equal(play.result,'Catch FD');
  assert.equal(play.comment,'Offensive comment');
  await group('Outcome');
  assert.equal(await cell('Result').inputValue(),'Catch FD');
  assert.equal(await cell('Comment').inputValue(),'Offensive comment');
  await group('Situation');
  assert.equal(await cell('D# Call').inputValue(),'Contain');
  assert.equal(await cell('Coverage').inputValue(),'Zone');

  await page.goto(base);
  await page.locator('#library-tab-plays').click();
  await page.locator('.libraryBreakdownToggle').click();
  await page.getByLabel('Language').selectOption('de');
  await group('Defense');
  assert.deepEqual(await headers(),['Clip','Aufstellung','Blitz','Aufgabe','Ergebnis','Kommentar']);
  const row = sheet.locator('tbody tr').filter({has:page.getByRole('button',{name:'Practice Fixture · First play',exact:true})});
  assert.deepEqual(await row.locator('input').evaluateAll(inputs=>inputs.map(input=>input.value)),values);
});

test('empty session Breakdown only recommends uploading to users with upload access', async t=>{
  for (const [role,granted] of [['player',false],['player',true],['coach',true],['manager',true]]) {
    const {page,identity,films}=await fixture(t,true,role);
    identity.can_edit_stats=granted;
    films.length=0;
    await page.goto(base+'/sessions/fixture-session');
    await page.getByRole('button',{name:'Breakdown',exact:true}).click();
    const sheet=page.locator('.scoutSheet');
    await sheet.getByText('No clips to scout yet.',{exact:true}).waitFor();
    const uploads=role!=='player';
    assert.equal(await page.getByRole('button',{name:'Add clips',exact:true}).isVisible(),uploads);
    assert.equal(await sheet.getByText('Select Add clips to start your breakdown.',{exact:true}).isVisible(),uploads);
    assert.equal(await sheet.getByText('View only',{exact:true}).isVisible(),!granted);
  }
});

test('Clips Breakdown follows filters, includes ungrouped clips and replays the right session for all roles', async t=>{
  for (const role of ['coach','player','manager']) {
    const {page}=await fixture(t,true,role);
    await page.goto(base);
    await page.locator('#library-tab-plays').click();
    const toggle=page.locator('.libraryBreakdownToggle');
    const sheet=page.locator('.allPlays .scoutSheet');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'),'true');
    await sheet.getByRole('button',{name:'Ungrouped · Unassigned play'}).waitFor();
    assert.equal(await sheet.locator('tbody tr').count(),5);
    assert.equal(await sheet.getByLabel('Formation for Practice Fixture · First play',{exact:true}).isEnabled(),role!=='player');
    assert.equal(await sheet.getByLabel('Formation for Comparison Game · First play',{exact:true}).isEnabled(),role!=='player');
    const search=page.locator('.allPlaysSearch input');
    await search.fill('Trips');
    assert.equal(await sheet.locator('tbody tr').count(),3);
    const selected=sheet.getByRole('button',{name:'Comparison Game · First play'});
    for (const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:820});
      assert.ok(await sheet.evaluate(el=>document.documentElement.scrollWidth<=innerWidth &&
        el.getBoundingClientRect().right<=innerWidth && !document.querySelector('.libraryFilterBar').matches('[hidden]')));
    }
    await selected.click();
    assert.equal(await toggle.getAttribute('aria-pressed'),'false');
    assert.equal(await search.inputValue(),'Trips');
    assert.match(await page.locator('.allPlaysHeader h3').innerText(),/Comparison Game/);
    await page.getByRole('button',{name:'Open in session'}).click();
    await page.waitForURL(url=>url.pathname==='/sessions/comparison'&&url.searchParams.get('play')==='compare-1');
  }
});

test('Clips Breakdown saves filtered edits to the correct play and shares failed drafts with the session workbook', async t=>{
  const {page,films}=await fixture(t);
  const patches=[];
  await page.route('**/mock-api/api/films/compare-1',route=>{
    const change=route.request().postDataJSON();patches.push(change);
    if(patches.length===1)return route.fulfill({status:503,json:{detail:'Try again'}});
    return route.fulfill({json:{...films.at(-1),...change}});
  });
  await page.goto(base);
  await page.locator('#library-tab-plays').click();
  await page.locator('.libraryBreakdownToggle').click();
  await page.locator('.allPlaysSearch input').fill('Trips');
  const edit=page.locator('#scout-compare-1-formation');
  await edit.fill('Bunch');await edit.press('Enter');
  await page.getByRole('alert').filter({hasText:'Try again'}).waitFor();
  await page.getByRole('button',{name:'Comparison Game · First play'}).click();
  await page.getByRole('button',{name:'Open in session'}).click();
  await page.getByRole('button',{name:'Breakdown'}).click();
  assert.equal(await edit.inputValue(),'Bunch');
  await page.locator('.scoutSheet').getByText('All changes saved').waitFor();
  assert.deepEqual(patches,[{formation:'Bunch'},{formation:'Bunch'}]);
});

test('players see stat sample sizes and trend markers without editing controls', async t => {
  const {page,films} = await fixture(t,true,'player');
  films[0].down = 3; films[1].down = 3;
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Breakdown',exact:true}).waitFor();
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByRole('combobox',{name:'Show',exact:true}).selectOption('share');
  const trips = page.getByRole('button',{name:'Formations / motions: Trips, 2 of 3 clips in Practice Fixture'});
  await trips.waitFor();
  assert.equal(await trips.textContent(),'2 (67% of 3) ›');
  assert.equal(await page.getByRole('img',{name:'Down 3 · 2 of 2 clips'}).count(),1);
  await page.getByText('1/2 (50%)',{exact:true}).waitFor();
  await trips.click();
  await selected(page,1);
  assert.equal(await page.getByRole('button',{name:'Save and next'}).count(),0);
  assert.equal(await page.locator('.playPosition').textContent(),'1 / 2');
});

test('a formation draft preserves scouting fields changed by another coach during a refresh', async t => {
  const {page, films} = await fixture(t);
  let refresh = false, formation = '';
  await page.route('**/mock-api/api/films/shared', async route => {
    formation = route.request().postDataJSON().formation;
    await route.fulfill({json:{...films[0],id:'shared',title:'Shared play',game_id:'fixture-session',position:1,status:'original',created_at:'2026-01-01',formation,offense_call:'',defense_call:'',result:'',scout:{},down:null,distance:null,pass_outcome:null,tags:[],comment:''}});
  });
  await page.route('**/mock-api/api/films', async route => {
    const original = {
      ...films[0], id:'shared', title:'Shared play', game_id:'fixture-session', position:1, created_at:'2026-01-01', status:'original',
      result:'', down:null, distance:null, formation, offense_call:'', defense_call:'', tags:[], comment:'',
      scout: refresh ? {receiver:'Updated by teammate'} : {}, pass_outcome:null,
    };
    await route.fulfill({json:[original,{...original,id:'pending',title:'Pending',position:2,status:'processing'}]});
  });
  await page.goto(base + '/sessions/fixture-session?play=shared');
  const save = page.waitForRequest(r=>r.method()==='PATCH' && r.url().endsWith('/shared'));
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  await page.getByRole('combobox',{name:'Formation',exact:true}).fill('Bunch');
  assert.deepEqual((await save).postDataJSON(),{formation:'Bunch'});
  refresh = true;
  await page.reload();
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  await page.waitForFunction(()=>document.querySelector('[name="receiver"]')?.value === 'Updated by teammate');
  assert.equal(await page.getByRole('combobox',{name:'Formation',exact:true}).inputValue(),'Bunch');
});

test('workbook rows retain drafts on replay and failure and merge scouting fields on save', async t => {
  const {page,films} = await fixture(t);
  await page.setViewportSize({width:390,height:844});
  const button = name => page.getByRole('button',{name,exact:true});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await button('Breakdown').click();
  await page.getByLabel('Formation for First play', {exact:true}).fill('Singleback');
  await page.getByLabel('Formation for First play', {exact:true}).press('Alt+ArrowDown');
  assert.ok(await page.getByLabel('Formation for Second play', {exact:true}).evaluate(el=>el===document.activeElement));
  await button('Second play').click();
  await selected(page,2);
  await button('Breakdown').click();
  assert.equal(await page.getByLabel('Formation for First play', {exact:true}).inputValue(),'Singleback');
  await page.locator('.scoutGroups').getByRole('button',{name:'Offense',exact:true}).click();
  const endpoint = '**/mock-api/api/films/fixture-play-1';
  await page.route(endpoint, route => route.fulfill({status:503,json:{detail:'Try again'}}),{times:1});
  assert.equal(await page.getByRole('group',{name:'Unit for First play'}).getByRole('button',{name:'Offense'}).getAttribute('aria-pressed'),'true');
  await page.getByRole('group',{name:'Side for First play'}).getByRole('button',{name:'Right'}).click();
  const receiver = page.getByLabel('Receiver for First play',{exact:true});
  await receiver.fill('Slot A');
  await receiver.press('Enter');
  await page.getByRole('alert').filter({hasText:'Try again'}).waitFor();
  const saveCell = page.getByRole('alert').filter({hasText:'Try again'}).locator('..');
  for (const name of ['Retry', 'Discard']) {
    const action = saveCell.getByRole('button', {name, exact:true});
    const style = await action.evaluate(el => { const s = getComputedStyle(el), r = el.getBoundingClientRect(); return {appearance:s.appearance, border:s.borderTopStyle, height:r.height, radius:parseFloat(s.borderRadius)}; });
    assert.notEqual(style.border, 'outset');
    assert.ok(style.height <= 36 && style.height >= 25 && style.radius < style.height / 2);
  }
  const patch = page.waitForRequest(r => r.method()==='PATCH');
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  assert.equal((await patch).postDataJSON().scout.receiver,'Slot A');
  await page.getByText('All changes saved').waitFor();
  assert.deepEqual(films[0].scout,{unit:'O',side:'Right',receiver:'Slot A'});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  await button('Stats').click();
  await page.getByLabel('Compare game').selectOption('*');
  await page.getByRole('combobox',{name:'Show',exact:true}).selectOption('share');
  await page.getByRole('button',{name:'Formations / motions: Singleback, 1 of 3 clips in Practice Fixture'}).getByText(/33%/).waitFor();
  const download=page.waitForEvent('download');
  await button('Export CSV').click();
  const csv=require('node:fs').readFileSync(await (await download).path(),'utf8');
  assert.match(csv,/"Singleback","1 \(33%\)","0 \(0%\)","1 \(25%\)"/);
  assert.match(csv,/"Total","3 \(100%\)","1 \(100%\)","4 \(100%\)"/);
});

test('workbook Retry all retries only failed rows, preserves partial failures and sends canonical values', async t => {
  const {page, films} = await fixture(t);
  await page.setViewportSize({width:320,height:800});
  const attempts = {'fixture-play-1':[], 'fixture-play-2':[], 'fixture-play-3':[]};
  let releaseFirst, startedFirst;
  const gate = new Promise(resolve => { releaseFirst = resolve; });
  const started = new Promise(resolve => { startedFirst = resolve; });
  await page.route('**/mock-api/api/films/*', async route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const id = route.request().url().split('/').pop();
    if (!attempts[id]) return route.fallback();
    const payload = route.request().postDataJSON();
    attempts[id].push(payload);
    const n = attempts[id].length;
    if (n === 1 || (id === 'fixture-play-2' && n === 2))
      return route.fulfill({status:503,json:{detail:`Failure ${id}`}});
    if (id === 'fixture-play-1' && n === 2) { startedFirst(); await gate; }
    Object.assign(films.find(film => film.id === id), payload);
    return route.fulfill({json:films.find(film => film.id === id)});
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Breakdown',exact:true}).click();
  for (const [title,value] of [['First play','  Spread  '],['Second play','  Bunch  ']]) {
    const field = page.getByLabel(`Formation for ${title}`, {exact:true});
    await field.fill(value);
    await field.press('Enter');
    await page.getByRole('alert').filter({hasText:`Failure fixture-play-${title === 'First play' ? 1 : 2}`}).waitFor();
  }
  await page.getByRole('button',{name:'Situation',exact:true}).click();
  const invalid = page.getByLabel('Distance for Third play');
  await invalid.fill('-1'); await invalid.press('Enter');
  await page.getByRole('alert').filter({hasText:'Distance must be a whole number'}).waitFor();
  await page.getByLabel('Language').selectOption('de');
  const retry = page.getByRole('button',{name:'Alle erneut versuchen',exact:true});
  await retry.focus(); await page.keyboard.press('Enter');
  await started;
  assert.equal(await retry.evaluate(el=>document.activeElement === el),true);
  await page.getByRole('alert').filter({hasText:'Failure fixture-play-2'}).waitFor();
  assert.equal(attempts['fixture-play-1'].length,2);
  assert.equal(attempts['fixture-play-2'].length,2);
  assert.equal(attempts['fixture-play-3'].length,0);
  assert.equal(attempts['fixture-play-1'][1].formation,'Spread');
  assert.equal(attempts['fixture-play-2'][1].formation,'Bunch');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  await retry.click();
  assert.equal(attempts['fixture-play-1'].length,2);
  await page.locator('tr').filter({has:page.getByRole('button',{name:'Second play',exact:true})}).getByRole('status').filter({hasText:'Gespeichert'}).waitFor();
  releaseFirst();
  await page.waitForFunction(()=>document.querySelector('#scout-fixture-play-1-distance')?.disabled === false);
  assert.equal(attempts['fixture-play-2'].length,3);
  assert.equal(attempts['fixture-play-3'].length,0);
  assert.equal(await page.getByLabel('Distanz für Third play').inputValue(),'-1');
  assert.equal(films[0].formation,'Spread');
  assert.equal(films[1].formation,'Bunch');
});

test('workbook Retry all excludes permanent HTTP errors while retaining their drafts and details', async t => {
  const {page, films} = await fixture(t);
  const attempts = {'fixture-play-1':[], 'fixture-play-2':[]};
  await page.route('**/mock-api/api/films/*', async route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const id = route.request().url().split('/').pop();
    if (!attempts[id]) return route.fallback();
    attempts[id].push(route.request().postDataJSON());
    if (id === 'fixture-play-1') return route.fulfill({status:404,json:{detail:'Film not found'}});
    if (attempts[id].length === 1) return route.fulfill({status:503,json:{detail:'Service unavailable'}});
    Object.assign(films[1], attempts[id].at(-1));
    return route.fulfill({json:films[1]});
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Breakdown',exact:true}).click();
  for (const [title,value,detail] of [['First play','Lost draft','Film not found'],['Second play',' Retry me ','Service unavailable']]) {
    const input = page.getByLabel(`Formation for ${title}`, {exact:true});
    await input.fill(value); await input.press('Enter');
    await page.getByRole('alert').filter({hasText:detail}).waitFor();
  }
  await page.getByRole('button',{name:'Retry all',exact:true}).click();
  const second = page.locator('tr').filter({has:page.getByRole('button',{name:'Second play',exact:true})});
  await second.getByRole('status').filter({hasText:'Saved'}).waitFor();
  assert.equal(attempts['fixture-play-1'].length,1);
  assert.equal(attempts['fixture-play-2'].length,2);
  assert.equal(attempts['fixture-play-2'][1].formation,'Retry me');
  assert.equal(await page.getByLabel('Formation for First play', {exact:true}).inputValue(),'Lost draft');
  await page.getByRole('alert').filter({hasText:'Film not found'}).waitFor();
  const retry = page.getByRole('button',{name:'Retry all',exact:true});
  assert.equal(await retry.getAttribute('aria-disabled'),'true');
  await retry.focus(); await page.keyboard.press('Enter');
  assert.equal(attempts['fixture-play-1'].length,1);
  assert.equal(attempts['fixture-play-2'].length,2);
});

test('workbook Retry all classifies null HTTP error bodies and localizes the fallback', async t => {
  const {page, films} = await fixture(t);
  const attempts = {'fixture-play-1':0, 'fixture-play-2':0};
  await page.route('**/mock-api/api/films/*', async route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const id = route.request().url().split('/').pop();
    if (!(id in attempts)) return route.fallback();
    attempts[id]++;
    if (id === 'fixture-play-1' || attempts[id] === 1)
      return route.fulfill({status:id === 'fixture-play-1' ? 404 : 503, json:null});
    Object.assign(films[1], route.request().postDataJSON());
    return route.fulfill({json:films[1]});
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Breakdown',exact:true}).click();
  for (const [title,value,status] of [['First play','Keep draft',404],['Second play','Retry draft',503]]) {
    const field = page.getByLabel(`Formation for ${title}`, {exact:true});
    await field.fill(value); await field.press('Enter');
    await page.getByRole('alert').filter({hasText:`Request failed (${status}). Please try again.`}).waitFor();
  }
  await page.getByLabel('Language').selectOption('de');
  await page.getByRole('alert').filter({hasText:'Anfrage fehlgeschlagen (503). Bitte versuche es erneut.'}).waitFor();
  await page.getByRole('alert').filter({hasText:'Anfrage fehlgeschlagen (404). Bitte versuche es erneut.'}).waitFor();
  await page.getByRole('button',{name:'Alle erneut versuchen',exact:true}).click();
  const second = page.locator('tr').filter({has:page.getByRole('button',{name:'Second play',exact:true})});
  await second.getByRole('status').filter({hasText:'Gespeichert'}).waitFor();
  assert.deepEqual(attempts, {'fixture-play-1':1, 'fixture-play-2':2});
  assert.equal(await page.getByLabel('Formation für First play', {exact:true}).inputValue(),'Keep draft');
  await page.getByRole('alert').filter({hasText:'Anfrage fehlgeschlagen (404). Bitte versuche es erneut.'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Alle erneut versuchen'}).getAttribute('aria-disabled'),'true');
});

test('workbook Retry all preserves edits made during retry and does not leak to another session', async t => {
  const {page, films} = await fixture(t);
  const payloads = [];
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const retryStarted = new Promise(resolve => { started = resolve; });
  await page.route('**/mock-api/api/films/fixture-play-1', async route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const body = route.request().postDataJSON(); payloads.push(body);
    if (payloads.length === 1) return route.fulfill({status:503,json:{detail:'Offline'}});
    if (payloads.length === 2) { started(); await gate; }
    Object.assign(films[0], {...body, scout:{...films[0].scout, ...body.scout}});
    return route.fulfill({json:films[0]});
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Breakdown',exact:true}).click();
  const field = page.getByLabel('Formation for First play', {exact:true});
  await field.fill('Trips modified'); await field.press('Enter');
  await page.getByRole('alert').filter({hasText:'Offline'}).waitFor();
  await page.getByRole('button',{name:'Retry all'}).click(); await retryStarted;
  await page.getByRole('group',{name:'Unit for First play'}).getByRole('button',{name:'Defense'}).click();
  release();
  await page.getByText('All changes saved',{exact:true}).waitFor();
  assert.equal(payloads.length,3);
  assert.equal(payloads[1].formation,'Trips modified');
  assert.equal(payloads[2].scout.unit,'D');
  await page.getByRole('button',{name:'← Library'}).click();
  await page.getByRole('button',{name:/Comparison Game/}).click();
  await page.getByRole('button',{name:'Breakdown',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Retry all'}).getAttribute('aria-disabled'),'true');
  assert.equal(payloads.length,3);
});

test('a saving workbook row stays locked across views while other rows remain editable',async t=>{
  const {page}=await fixture(t);
  const tab=name=>page.getByRole('button',{name,exact:true});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await tab('Breakdown').click();
  const first=page.getByLabel('Formation for First play', {exact:true});
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  await page.route('**/mock-api/api/films/fixture-play-1',async route=>{
    await gate; await route.fallback();
  });
  await first.fill('I formation');
  await first.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#scout-fixture-play-1-formation')?.disabled);
  await tab('Stats').click();
  await tab('Breakdown').click();
  assert.ok(await first.isDisabled());
  const second=page.getByLabel('Formation for Second play', {exact:true});
  await second.fill('Empty');
  release();
  await page.waitForFunction(()=>document.querySelector('#scout-fixture-play-1-formation')?.disabled===false);
  assert.equal(await first.inputValue(),'I formation');
  assert.equal(await second.inputValue(),'Empty');
  await page.getByText('1 unsaved field',{exact:true}).waitFor();
});

test('maintainer can create and rename a team, choose it for an invite and assign a member', async t => {
  const {page} = await fixture(t);
  const teams=[{id:'home',name:'Home team'}];
  const users=[{id:'p',email:'player@example.test',name:'Player',role:'player',team_id:'home',tags:[],tags_version:0,membership_id:'mp'}];
  let invitation;
  await page.route('**/mock-api/api/me', r => r.fulfill({json:{username:'Admin',role:'coach',mode:'accounts',is_maintainer:true,team_id:'home',team_name:'Home team'}}));
  await page.route('**/mock-api/admin/**',async route=>{
    const action=new URL(route.request().url()).pathname.split('/admin/')[1];
    const method=route.request().method();
    if(method==='GET') return route.fulfill({json:({teams,users,invitations:[],audit:[],diagnostics:{processing_failures:[]}})[action]});
    const body=route.request().postDataJSON();
    if(action==='teams') teams.push({id:'away',name:body.name});
    if(action==='teams/away') teams[1].name=body.name;
    if(action==='users/p') Object.assign(users[0],body);
    if(action==='invitations') invitation=body;
    return route.fulfill({json:{}});
  });
  const button = name=>page.getByRole('button',{name,exact:true});
  await page.goto(base);
  await page.getByLabel('My profile',{exact:true}).click();
  await button('Platform administration').click();
  await page.getByRole('tab',{name:'Teams',exact:true}).click();
  await page.getByLabel('New team name').fill('Varsity');
  await button('Create team').click();
  const rename=page.locator('form').filter({has:page.locator('input[value="Varsity"]')});
  await rename.getByLabel('Team name').fill('U18');
  await rename.getByRole('button',{name:'Rename team'}).click();
  await page.locator('input[value="U18"]').waitFor();
  await page.getByRole('tab',{name:'Invitations',exact:true}).click();
  await page.getByLabel('Team',{exact:true}).selectOption('away');
  await page.getByLabel('Email',{exact:true}).fill('new@example.test');
  await button('Send invitation').click();
  await page.getByRole('status').filter({hasText:'Changes saved.'}).waitFor();
  assert.equal(invitation.team_id,'away');
  await page.getByRole('tab',{name:'Users',exact:true}).click();
  await button('Memberships: player@example.test').click();
  await page.getByLabel('Add team', {exact:true}).selectOption('away');
  const replace = page.getByLabel('Replace current team instead');
  assert.equal(await replace.isChecked(), false);
  await replace.check();
  await button('Assign team').click();
  assert.match(await answerConfirmation(page, 'Transfer to team'), /Home team to U18/);
  await page.waitForFunction(()=>document.querySelector('[aria-label="Team for player@example.test"]')?.value==='away');
  assert.equal(users[0].team_id,'away');
});

test('return to same film with old response held',async t=>{
 const {page,films}=await fixture(t); await page.goto(base+'/sessions/fixture-session?play=fixture-play-1'); await selected(page,1);
 let release,seen; let first=true;
 const started=new Promise(r=>seen=r), gate=new Promise(r=>release=r);
 await page.route('**/api/films/fixture-play-1',async r=>{
  if(!first)return r.fallback();
  first=false; Object.assign(films[0],r.request().postDataJSON()); const snapshot={...films[0]}; seen(); await gate; await r.fulfill({json:snapshot});
 });
 await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
 const field=page.locator('[name=formation]'); await field.fill('Temporary'); await started;
 await page.getByRole('button',{name:'Play 2: Second play',exact:true}).click();
 await page.getByRole('button',{name:'Play 1: First play',exact:true}).click();
 await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
 await field.fill('Final'); await page.waitForTimeout(1000); assert.equal(films[0].formation,'Final');
 release();await page.waitForTimeout(1000); assert.equal(await field.inputValue(),'Final');
});

async function startupFailure(page) {
  const alert = page.getByRole('alert');
  await alert.getByRole('heading', {name:'Film Hub is unavailable'}).waitFor();
  assert.equal(await page.locator('.libraryScreen, .watchScreen, .profileButton, .gameList, [role=tab], #library-search').count(), 0);
  assert.doesNotMatch(await page.locator('body').innerText(), /No sessions yet|private-fixture|Unexpected token|<html>|Failed to fetch/i);
  return page.getByRole('button', {name:'Retry', exact:true});
}

test('session load errors use theme colors and remain until refresh succeeds', async t => {
  const {page, games, counts} = await fixture(t);
  let failing = true;
  await page.route('**/mock-api/api/games', route => failing
    ? route.fulfill({status:503, json:{detail:'private-fixture'}})
    : route.fulfill({json:games}));
  await page.goto(base);
  const retry = await startupFailure(page);
  for (const [theme, width] of [['light',1440], ['dark',320]]) {
    await page.setViewportSize({width,height:640});
    await page.locator('.appearanceMenu summary').click();
    await page.getByRole('combobox', {name:'Mode'}).selectOption(theme);
    await page.locator('.appearanceMenu summary').click();
    const card = page.locator('.startupCard');
    const styles = await card.evaluate(el => {
      const probe = document.createElement('span');
      probe.style.cssText = 'background:var(--theme-surface);color:var(--theme-text);border:1px solid var(--theme-border)';
      el.appendChild(probe);
      const colors = node => {
        const {backgroundColor, color, borderTopColor} = getComputedStyle(node);
        return [backgroundColor,color,borderTopColor];
      };
      const result = {actual:colors(el), expected:colors(probe)};
      probe.remove();
      return result;
    });
    assert.deepEqual(styles.actual, styles.expected);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.getByLabel('Language', {exact:true}).selectOption('de');
  await page.getByRole('heading', {name:'Film Hub ist nicht verfügbar'}).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const attempts = counts.me;
  const failed = page.waitForResponse('**/mock-api/api/games');
  await page.getByRole('button', {name:'Erneut versuchen', exact:true}).press('Enter');
  await failed;
  await page.getByRole('heading', {name:'Film Hub ist nicht verfügbar'}).waitFor();
  assert.equal(counts.me, attempts + 1);
  await page.getByLabel('Sprache', {exact:true}).selectOption('en');
  failing = false;
  await retry.click();
  await page.getByRole('button', {name:/Practice Fixture/}).waitFor();
  assert.equal(await page.locator('.startupScreen').count(), 0);
  assert.equal(counts.documents, 1);
});

test('admin skeleton gives way to data, keeps results mounted on refresh and clears filtered views', async t=>{
  const {page,identity}=await fixture(t);
  identity.is_maintainer=true;
  const routes = {
    users:[{id:'p',email:'player@example.test',name:'Player Fixture',role:'player',team_id:'fixture-team',is_maintainer:false,disabled:false}],
    teams:[{id:'fixture-team',name:'Harriers'}],
    invitations:[],
    diagnostics:{email_configured:false,processing_failures:[]},
    audit:[{id:'event-1',action:'film.upload',actor:'Fixture Coach',created_at:'2026-01-01'}],
  };
  let release;
  let gate = new Promise(resolve=>release=resolve);
  await page.route('**/mock-api/admin/**',async route=>{
    const action = new URL(route.request().url()).pathname.split('/').pop();
    if(action==='users') await gate;
    await route.fulfill({json:routes[action]});
  });
  await page.goto(base);
  await page.getByLabel('My profile').click();
  await page.getByRole('button',{name:'Platform administration'}).click();
  const panel=page.locator('.adminConsole');
  await panel.getByRole('status').filter({hasText:'Loading administration…'}).waitFor();
  assert.ok(await panel.locator('.stateSkeleton').isVisible());
  assert.equal(await panel.locator('.emptyState').count(),0);
  release();
  const row=panel.getByText('player@example.test',{exact:true});
  await row.waitFor();
  const element=await row.elementHandle();
  gate = new Promise(resolve=>release=resolve);
  await panel.getByRole('button',{name:'Refresh',exact:true}).click();
  await panel.getByRole('status').filter({hasText:'Loading administration…'}).waitFor();
  assert.ok(await element.isVisible());
  assert.equal(await panel.locator('.stateSkeleton').count(),0);
  release();
  await panel.getByRole('status').filter({hasText:'Loading administration…'}).waitFor({state:'detached'});
  const search=panel.getByLabel('Search accounts');
  await search.fill('Nonexistent');
  await panel.getByText('No matching accounts.',{exact:true}).waitFor();
  const clear=panel.getByRole('button',{name:'Clear filters'});
  await clear.click();
  await row.waitFor();
  assert.equal(await search.inputValue(),'');
  await panel.getByRole('tab',{name:'Audit history'}).click();
  const audit=panel.getByLabel('Filter audit history');
  await audit.fill('Nonexistent');
  await panel.getByText('No matching events.',{exact:true}).waitFor();
  await clear.click();
  await panel.getByRole('cell',{name:'Fixture Coach'}).waitFor();
  assert.equal(await audit.inputValue(),'');
});

test('loading skeletons wait for the real library and comments, respect reduced motion and retry', async t => {
  const { page } = await fixture(t);
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  let releaseLibrary, releaseComments;
  const libraryGate = new Promise(resolve=>releaseLibrary=resolve);
  const commentGate = new Promise(resolve=>releaseComments=resolve);
  await page.route('**/mock-api/api/games', async route=>{
    await libraryGate;
    await route.fallback();
  });
  await page.route('**/mock-api/api/films/fixture-play-1/comments', async route=>{
    await commentGate;
    await route.fulfill({status:503});
  },{times:1});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  const skeleton=page.locator('.stateSkeleton:visible');
  await skeleton.waitFor();
  await page.locator('.loadingState[data-kind=watch]').waitFor();
  assert.equal(await skeleton.getAttribute('aria-hidden'),'true');
  assert.equal(await skeleton.locator('a,button,input,[tabindex]').count(),0);
  assert.equal(await skeleton.evaluate(el=>getComputedStyle(el).animationName),'none');
  assert.equal(await page.locator('.emptyState:visible,.gameList:visible,.watchScreen:visible').count(),0);
  releaseLibrary();
  await selected(page,1);
  await page.locator('.compactGameViews').getByRole('button',{name:'Discussion'}).click();
  const panel = page.getByRole('complementary',{name:'Team comments'});
  await panel.getByRole('status').filter({hasText:'Loading comments…'}).waitFor();
  assert.equal(await panel.locator('.stateSkeleton').count(),1);
  assert.ok(await panel.getByLabel('Your comment').isDisabled());
  assert.equal(await panel.locator('.commentList').count(),0);
  releaseComments();
  await panel.getByRole('alert').waitFor();
  await panel.getByRole('button',{name:'Retry comments'}).click();
  await panel.getByText('No comments on this play yet.',{exact:true}).waitFor();
  assert.equal(await panel.getByLabel('Your comment').isEnabled(),true);
  assert.equal(await skeleton.count(),0);
});

test('empty libraries and sessions have one role-appropriate next step', async t => {
  for (const role of ['coach','player']) {
    const {page, films, games} = await fixture(t,true,role);
    const session = games[0];
    games.length=films.length=0;
    await page.setViewportSize({width:320,height:800});
    await page.goto(base);
    await page.getByText('No sessions yet.',{exact:true}).waitFor();
    const create=page.getByRole('button',{name:'New session',exact:true});
    assert.equal(await create.count(),role==='coach'?1:0);
    if(role==='coach') {
      assert.equal(await create.innerText(),'New session');
      await create.click();
      await page.getByRole('dialog',{name:'New session'}).waitFor();
      await page.keyboard.press('Escape');
    }
    const empty=page.locator('.emptyState:visible');
    for (const name of role==='coach' ? ['Clips','Manage videos'] : ['Clips']) {
      await page.getByRole('tab',{name,exact:true}).click();
      await empty.getByText(name==='Clips'?'No clips yet.':'No videos.',{exact:true}).waitFor();
      assert.equal(await page.locator('input[type=file]:visible').count(),0);
      assert.equal(await page.getByRole('button',{name:'Clear filters'}).count(),0);
      await empty.getByRole('button',{name:'Back to Sessions'}).click();
      await page.getByRole('tab',{name:'Sessions',selected:true}).waitFor();
    }
    games.push(session);
    await page.reload();
    await page.getByRole('button',{name:/Practice Fixture/}).click();
    await empty.waitFor();
    const add=page.getByRole('button',{name:'Add clips',exact:true});
    assert.equal(await add.count(),role==='coach'?1:0);
    if(role==='coach') {
      await add.click();
      await page.locator('#add-plays-panel').waitFor();
      assert.equal(await empty.count(),0);
      await page.getByRole('button',{name:'Close upload panel'}).click();
      await add.waitFor();
      assert.equal(await page.locator('#add-plays-panel').isVisible(),false);
    } else {
      await empty.getByRole('button',{name:'Return to library'}).click();
      await page.getByRole('tab',{name:'Sessions',selected:true}).waitFor();
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
});

test('no-result actions clear the complete filter without duplicate controls', async t => {
  const {page,games}=await fixture(t);
  games[0].tags=['Varsity'];
  games.push({...games[0],id:'empty-game',title:'Empty fixture'});
  await page.setViewportSize({width:390,height:844});
  await page.goto(base);
  const clear=async label=>{
    const state=page.locator('.emptyState:visible');
    await state.getByText(label,{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Clear filters',exact:true}).count(),1);
    await state.getByRole('button',{name:'Clear filters',exact:true}).click();
    await state.waitFor({state:'hidden'});
  };
  await page.locator('.libraryFilterButton').click();
  await page.getByRole('button',{name:'Varsity',exact:true}).click();
  await page.locator('#library-search').fill('Nothing here');
  await clear('No sessions match your search or filters.');
  assert.equal(await page.locator('#library-search').inputValue(),'');
  assert.equal(await page.getByRole('button',{name:'Varsity',exact:true}).getAttribute('aria-pressed'),'false');
  await page.getByRole('tab',{name:'Manage videos'}).click();
  await page.locator('.videoManager').getByRole('combobox',{name:'Sessions'}).selectOption('empty-game');
  await clear('No videos match this filter.');
  assert.equal(await page.locator('.videoManagerList li').count(),5);
  await page.getByRole('tab',{name:'Clips',exact:true}).click();
  await page.locator('.allPlaysSearch input').fill('Nothing here');
  await clear('No plays match your filters.');
  assert.equal(await page.locator('.allPlaysSearch input').inputValue(),'');
  await page.getByRole('tab',{name:'Sessions'}).click();
  await page.getByRole('button',{name:/Practice Fixture/}).click();
  await selected(page,1);
  await showSessionFilters(page);
  await page.locator('.sessionClipFilters').getByLabel('Tag',{exact:true}).selectOption('Review');
  await selected(page,2);
  const search = page.locator('#clip-search');
  await search.fill('Nothing here');
  assert.equal(await page.locator('.playListSelect').count(),1);
  assert.equal(await page.locator('.sessionClipFilters .emptyState').count(),0);
  await search.press('Enter');
  assert.equal(await page.locator('.playListSelect').count(),0);
  await search.fill('new draft');
  await search.press('Escape');
  await clear('No clips match your search or filters.');
  assert.equal(await page.locator('#clip-search').inputValue(),'');
  assert.equal(await page.locator('.playListSelect').count(),3);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test('a failed processing poll keeps empty session uploads available and recovers independently of action errors',async t=>{
  const {page,films,games}=await fixture(t);
  games.push({...games[0],id:'empty-game',title:'Empty fixture'});
  films[4].status='processing';
  films[0].tags=Array.from({length:20},(_,i)=>'Tag '+i);
  let requests=0, fail, recover;
  const failGate=new Promise(resolve=>fail=resolve);
  const recoveryGate=new Promise(resolve=>recover=resolve);
  await page.route('**/mock-api/api/films',async route=>{
    requests++;
    if(requests===2){
      await failGate;
      return route.fulfill({status:503,body:'private-upstream-detail'});
    }
    if(requests>2) await recoveryGate;
    return route.fallback();
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await page.getByRole('button',{name:'Mark for review: First play',exact:true}).click();
  const actionError=page.getByRole('alert').filter({hasText:'20 tags maximum'});
  await actionError.waitFor();
  await page.locator('a.teamBrand').click();
  await page.getByRole('button',{name:/Empty fixture/}).click();
  const add=page.getByRole('button',{name:'Add clips',exact:true});
  await add.waitFor();
  fail();
  const warning=page.getByRole('status').filter({hasText:'Could not refresh processing status.'});
  await warning.waitFor();
  assert.ok(await add.isEnabled());
  assert.ok(await actionError.isVisible());
  assert.doesNotMatch(await page.locator('body').innerText(),/private-upstream-detail/);
  await page.locator('.localeSwitch select').selectOption('de');
  const translated=page.getByRole('status').filter({hasText:'Der Verarbeitungsstatus konnte nicht aktualisiert werden.'});
  await translated.waitFor();
  recover();
  await translated.waitFor({state:'detached'});
  assert.ok(requests>=3);
  assert.ok(await actionError.isVisible());
  await page.getByRole('button',{name:'Clips hinzufügen',exact:true}).click();
  await page.locator('#add-plays-panel').waitFor();
});

test('sessions with only clips pending deletion explain the wait without a blank filter bar', async t=>{
  for (const role of ['coach','player']) {
    const {page,films}=await fixture(t,true,role);
    const clips=films.filter(film=>film.game_id==='fixture-session');
    for (const film of clips) film.status='deleting';
    await page.setViewportSize({width:320,height:820});
    await page.goto(base+'/sessions/fixture-session');
    const status=page.locator('.watchScreen .emptyState').getByRole('status');
    await status.getByText('All clips are pending deletion.',{exact:true}).waitFor();
    assert.equal(await page.locator('.watchScreen .emptyState button, .clipBrowser, .playListScroll, video').count(),0);
    assert.equal(await page.getByRole('button',{name:'Add clips',exact:true}).count(),role==='coach'?1:0);
    await page.locator('.gameViews').getByRole('button',{name:'Stats',exact:true}).click();
    await page.locator('.gameStats').getByRole('status').getByText('No clips in this breakdown.',{exact:true}).waitFor();
    assert.equal(await status.filter({hasText:'All clips are pending deletion.'}).count(),0);
    await page.locator('.gameViews').getByRole('button',{name:'Clips',exact:true}).click();
    await page.locator('.localeSwitch select').selectOption('de');
    await status.getByText('Alle Clips werden gelöscht.',{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    clips[0].status='original';
    await page.locator('.playListSelect').waitFor();
    assert.equal(await status.count(),0);
    assert.equal(await page.locator('.playListSelect').count(),1);
  }
});

test('German session counts for failures and processing fit narrow rows without a clip total', async t=>{
  const {page,films}=await fixture(t);
  films[0].status='failed';
  films[1].status='processing';
  await page.goto(base);
  await page.locator('.localeSwitch select').selectOption('de');
  const row=page.locator('.gameRow').filter({hasText:'Practice Fixture'});
  await row.getByText('1 fehlgeschlagen',{exact:true}).waitFor();
  await row.getByText('1 in Bearbeitung',{exact:true}).waitFor();
  for(const width of [320,390,421,600,601,768,1440]){
    await page.setViewportSize({width,height:800});
    assert.ok(await row.evaluate(el=>{
      const status=el.querySelector('.gameRowStatus');
      return document.documentElement.scrollWidth<=innerWidth && el.scrollWidth<=el.clientWidth+1 &&
        !/\d+\s+Clips?\b/.test(el.innerText) && status.children.length===2 &&
        [...status.children].every(item=>{
          const text=document.createRange();
          text.selectNodeContents(item);
          return text.getClientRects().length===1 && item.scrollWidth<=status.clientWidth+1;
        });
    }),String(width));
  }
});

test('startup hides the library while connecting and recovers a deep link from a proxy HTML 404', async t => {
  const {page, counts} = await fixture(t);
  const target = base + '/sessions/fixture-session?play=fixture-play-2';
  let offline = true, release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/config', route => route.fulfill({json:{apiUrl:offline ? '/backend' : '/mock-api'}}));
  await page.route('**/backend/**', async route => {
    if (route.request().url().endsWith('/api/me')) await gate;
    await route.fulfill({status:404, contentType:'text/html', body:'<html>private-fixture</html>'});
  });
  const request = page.waitForRequest('**/backend/api/me');
  await page.goto(target);
  await request;
  await page.getByRole('status').filter({hasText:'Connecting to Film Hub…'}).waitFor();
  assert.equal(await page.locator('.libraryScreen, .watchScreen, .gameList, .libraryTabs').count(), 0);
  release();
  const retry = await startupFailure(page);
  assert.equal(page.url(), target);
  offline = false;
  await retry.click();
  await selected(page, 2);
  assert.equal(counts.documents, 1);
});

for (const [description, path, response] of [
  ['invalid configuration', '/config', {json:{apiUrl:null}}],
  ['network error', '/mock-api/api/me', null],
  ['invalid identity', '/mock-api/api/me', {json:{}}],
  ['non-JSON films', '/mock-api/api/films', {contentType:'text/html', body:'<html>private-fixture</html>'}],
  ['invalid film list', '/mock-api/api/films', {json:{detail:'private-fixture'}}],
  ['invalid session record', '/mock-api/api/games', {json:[null]}],
]) {
  test('startup handles ' + description + ' without showing a false empty library', async t => {
    const {page} = await fixture(t);
    const endpoint = '**' + path;
    await page.route(endpoint, route => response ? route.fulfill(response) : route.abort());
    await page.goto(base);
    const retry = await startupFailure(page);
    await page.unroute(endpoint);
    await retry.click();
    await page.getByRole('button', {name:/Practice Fixture/}).waitFor();
  });
}

test('startup rejects malformed play fields before rendering the selected clip', async t => {
  const {page, films} = await fixture(t);
  const target = base + '/sessions/fixture-session?play=fixture-play-1';
  const original = films[0];
  for (const field of ['down', 'distance', 'processing_error', 'opponent', 'notes', 'processing_progress', 'size_bytes', 'pass_outcome']) {
    films[0] = {...original, [field]:{bad:1}};
    await page.goto(target);
    await startupFailure(page);
    assert.equal(page.url(), target, field);
  }
  films[0] = {...original, down:null, distance:null};
  await page.getByRole('button', {name:'Retry', exact:true}).click();
  await selected(page, 1);
});

test('startup rejects invalid profile data and a missing accounts team ID', async t => {
  const {page, identity, counts} = await fixture(t);
  const team = identity.team_id;
  delete identity.team_id;
  await page.goto(base);
  await startupFailure(page);
  identity.team_id = team;
  identity.email = {bad:1};
  await page.goto(base + '/profile');
  const retry = await startupFailure(page);
  assert.equal(counts.films, 0);
  Object.assign(identity, {email:'coach@example.test', avatar_version:null, user_id:null});
  await retry.click();
  await page.locator('.profilePage').waitFor();
});

test('startup failure after sign-in preserves the requested clip without a second login', async t => {
  const {page, counts} = await fixture(t, false);
  const target = base + '/sessions/fixture-session?play=fixture-play-3';
  await page.route('**/mock-api/api/films', route => route.fulfill({status:502, body:'private-fixture'}), {times:1});
  await page.goto(target);
  await page.getByLabel('Email', {exact:true}).fill('coach@example.test');
  await page.getByLabel('Password', {exact:true}).fill('synthetic-password');
  await page.getByRole('button', {name:'Sign in', exact:true}).click();
  const retry = await startupFailure(page);
  assert.equal(page.url(), target);
  await retry.click();
  await selected(page, 3);
  assert.equal(counts.documents, 1);
});

test('startup distinguishes an empty library from a maintainer without a team', async t => {
  const {page, films, games, identity, counts} = await fixture(t);
  films.length = games.length = 0;
  await page.goto(base);
  await page.getByText('No sessions yet.', {exact:true}).waitFor();
  assert.equal(await page.locator('.startupScreen').count(), 0);
  Object.assign(identity, {team_id:null, team_name:null, is_maintainer:true, role:'player'});
  await page.reload();
  await page.getByRole('heading', {name:'Your account is ready'}).waitFor();
  await page.getByRole('button', {name:'My profile'}).click();
  await page.getByRole('button', {name:'Platform administration'}).waitFor();
  assert.equal(counts.films, 1);
  assert.equal(counts.games, 1);
});

test('library tabs preserve order, selection and geometry for coaches and players', async t => {
  for (const role of ['coach', 'player']) {
    const {page} = await fixture(t, true, role);
    await page.goto(base);
    const nav = page.getByRole('tablist', {name:'Library sections'});
    await nav.waitFor();
    await page.getByLabel('My profile').waitFor();
    if (role === 'coach') await page.locator('.manageVideosTab').waitFor();
    for (const locale of ['en','de']) {
      if (locale === 'de') await page.getByLabel('Language').selectOption('de');
      const tabs = page.locator('.libraryTabs').getByRole('tab');
      const plays = page.locator('.allPlaysTab');
      const videos = page.locator('.manageVideosTab');
      assert.equal(await page.locator('.libraryTabs').getByRole('tab',{name:'Playbook'}).count(), 0);
      assert.equal(await tabs.count(), role === 'coach' ? 3 : 2);
      assert.equal(await plays.innerText(), 'Clips');
      assert.equal(await videos.count(), role === 'coach' ? 1 : 0);
      for (const theme of ['light','dark']) {
        await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
        for (const width of [320,360,390,768,1440]) {
          await page.setViewportSize({width,height:800});
          let initialTracks;
          for (let i=0; i<await tabs.count(); i++) {
            await tabs.nth(i).click();
            assert.equal(await tabs.nth(i).getAttribute('aria-selected'), 'true');
            if (i===1 && width===320 && theme==='light') {
              await page.locator('#library-panel-plays').getByRole('list',{name:'Clips',exact:true}).waitFor();
            }
            for (let j=0; j<await tabs.count(); j++) {
              const tab = tabs.nth(j);
              assert.equal(await tab.getAttribute('tabindex'), j === i ? '0' : '-1');
              assert.equal(await tab.getAttribute('aria-selected'), j === i ? 'true' : 'false');
              const panelId = await tab.getAttribute('aria-controls');
              const panel = page.locator(`[id="${panelId}"]`);
              assert.equal(await panel.count(), 1);
              assert.equal(await panel.getAttribute('role'), 'tabpanel');
              assert.equal(await panel.getAttribute('aria-labelledby'), await tab.getAttribute('id'));
              assert.equal(await panel.isVisible(), j === i);
            }
            const bounds = await page.locator('.libraryTabs').evaluate(el => {
              const nav = el.getBoundingClientRect(), tabs = [...el.querySelectorAll('[role=tab]')].map(tab => tab.getBoundingClientRect());
              return {overflow:document.documentElement.scrollWidth > innerWidth, nav: {left:nav.left,right:nav.right}, tabs:tabs.map(r => ({left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}))};
            });
            assert.equal(bounds.overflow, false, JSON.stringify(bounds));
            assert.ok(bounds.tabs.every(r => r.top === bounds.tabs[0].top && r.bottom === bounds.tabs[0].bottom), JSON.stringify(bounds));
            assert.ok(bounds.tabs[0].right <= bounds.tabs[1].left, JSON.stringify(bounds));
            const tracks = bounds.tabs.map(({left,width}) => ({left,width}));
            if (!initialTracks) initialTracks = tracks;
            else assert.deepEqual(tracks, initialTracks, 'selection must not shift tab tracks');
            assert.ok(bounds.tabs.every(r => r.width >= 44 && r.height >= 44), JSON.stringify(bounds));
            const [sessions, allPlays, manageVideos] = bounds.tabs;
            assert.ok(Math.abs(sessions.left - bounds.nav.left - 8) < 1, JSON.stringify(bounds));
            assert.ok(allPlays.left - sessions.right <= 8, JSON.stringify(bounds));
            if (role === 'coach')
              assert.ok(Math.abs(bounds.nav.right - manageVideos.right - 8) < 1, JSON.stringify(bounds));
          }
        }
      }
      await tabs.nth(0).focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await plays.getAttribute('aria-selected'), 'true');
      assert.equal(await plays.evaluate(el => el === document.activeElement), true);
      await page.keyboard.press('ArrowLeft');
      assert.equal(await tabs.nth(0).getAttribute('aria-selected'), 'true');
    }
  }
});

managerTest('team presets prepared in the library supply logger suggestions', async t => {
  const { page } = await fixture(t);
  const presets = [];
  await page.route('**/mock-api/api/playbook', async route => {
    if (route.request().method() === 'POST') {
      const preset = { id: 'prepared-preset', position: 0, ...route.request().postDataJSON() };
      presets.push(preset);
      return route.fulfill({ status: 201, json: preset });
    }
    return route.fulfill({ json: presets });
  });
  await page.goto(base);
  await page.getByRole('button', { name: 'Playbook', exact: true }).click();
  await page.getByLabel('Formation', { exact: true }).fill('Trips');
  await page.getByLabel('O# call', { exact: true }).fill('Mesh');
  await page.getByLabel('Preset name').fill('Trips Mesh');
  await page.getByRole('button', { name: 'Save preset' }).click();
  await page.getByText('Trips Mesh', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Sessions', exact: true }).click();
  await page.getByRole('button', { name: /Practice Fixture/ }).click();
  await selected(page, 1);
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  await page.locator('[name=offense_call]').click();
  await page.getByRole('option', {name:'Mesh', exact:true}).waitFor();
});

test('stored team presets supply logger suggestions', async t => {
  const { page } = await fixture(t);
  const presets = [{id:'prepared-preset', unit:'O', name:'Trips Mesh', position:0, fields:{formation:'Trips', offense_call:'Mesh'}}];
  await page.route('**/mock-api/api/playbook', async route => {
    if (route.request().method() === 'POST') {
      const preset = { id: 'prepared-preset', position: 0, ...route.request().postDataJSON() };
      presets.push(preset);
      return route.fulfill({ status: 201, json: preset });
    }
    return route.fulfill({ json: presets });
  });
  await page.goto(base);
  await page.getByRole('button', { name: /Practice Fixture/ }).click();
  await selected(page, 1);
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  await page.locator('[name=offense_call]').click();
  await page.getByRole('option', {name:'Mesh', exact:true}).waitFor();
});

managerTest('playbook suggestions follow parents and deleting an edited preset clears its editor', async t => {
  const { page } = await fixture(t);
  const presets = [
    { id: 'one', unit: 'O', name: 'Trips Mesh', position: 0, fields: { formation: 'Trips', offense_call: 'Mesh' } },
    { id: 'two', unit: 'O', name: 'Bunch Flood', position: 1, fields: { formation: 'Bunch', offense_call: 'Flood' } },
  ];
  await page.route('**/mock-api/api/playbook**', async route => {
    if (route.request().method() === 'DELETE') {
      presets.splice(presets.findIndex(p => route.request().url().endsWith('/' + p.id)), 1);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: presets });
  });
  await page.goto(base);
  await page.getByRole('button', { name: 'Playbook', exact: true }).click();
  await page.getByLabel('Formation', { exact: true }).fill('Trips');
  assert.deepEqual(await page.locator('#manager-O-offense_call option').evaluateAll(options => options.map(o => o.value)), ['Mesh']);
  await page.getByRole('button', { name: 'Edit Trips Mesh' }).click();
  await answerConfirmation(page, 'Discard');
  await page.getByRole('button', { name: 'Delete Trips Mesh' }).click();
  await page.getByRole('heading', { name: 'Add preset' }).waitFor();
  assert.equal(await page.getByLabel('Preset name').inputValue(), '');
  assert.equal(await page.getByLabel('Formation', { exact: true }).inputValue(), '');
});

managerTest('playbook guards materially dirty presets without prompting for clean drafts or locale changes', async t => {
  const { page } = await fixture(t);
  const presets = [
    {id:'one', unit:'O', name:'Trips Mesh', position:0, fields:{formation:'Trips', offense_call:'Mesh'}},
    {id:'two', unit:'O', name:'Bunch Flood', position:1, fields:{formation:'Bunch'}},
  ];
  let releaseSave;
  const saveGate = new Promise(resolve => { releaseSave = resolve; });
  let saving = false;
  await page.route('**/mock-api/api/playbook**', async route => {
    const method = route.request().method();
    if (method === 'POST' || method === 'PUT') {
      saving = true;
      await saveGate;
      const body = route.request().postDataJSON();
      return route.fulfill({json:{id:'saved', ...body}});
    }
    if (method === 'DELETE') return route.fulfill({status:204});
    return route.fulfill({json:presets});
  });
  await page.goto(base);
  await page.getByRole('button', {name:'Playbook', exact:true}).click();
  const unit = page.getByRole('group', {name:'Unit'});
  const defense = unit.getByRole('button', {name:'Defense'});
  const offense = unit.getByRole('button', {name:'Offense'});
  const formation = page.getByLabel('Formation', {exact:true});
  const name = page.getByLabel('Preset name');
  await formation.fill('temporary');
  await formation.fill('');
  await defense.click();
  await offense.click();
  assert.equal(await page.getByRole('alertdialog').count(), 0);
  await name.fill('Draft');
  await formation.fill('Trips');
  await defense.focus();
  await page.keyboard.press('Enter');
  assert.equal(await answerConfirmation(page, 'Discard', false), 'Discard unsaved preset changes?');
  assert.equal(await offense.getAttribute('aria-pressed'), 'true');
  assert.equal(await name.inputValue(), 'Draft');
  assert.equal(await defense.evaluate(el => document.activeElement === el), true);
  await page.getByRole('button', {name:'Edit Trips Mesh'}).click();
  assert.equal(await answerConfirmation(page, 'Discard', false), 'Discard unsaved preset changes?');
  assert.equal(await name.inputValue(), 'Draft');
  await page.getByLabel('Language').selectOption('de');
  assert.equal(await page.getByRole('alertdialog').count(), 0);
  await page.getByRole('group', {name:'Einheit'}).getByRole('button', {name:'Defense'}).click();
  assert.equal(await answerConfirmation(page, 'Verwerfen', false), 'Ungespeicherte Änderungen an der Vorlage verwerfen?');
  assert.equal(await page.getByLabel('Vorlagenname').inputValue(), 'Draft');
  await page.getByLabel('Sprache').selectOption('en');
  await page.getByRole('button', {name:'Edit Trips Mesh'}).click();
  assert.equal(await answerConfirmation(page, 'Discard', true), 'Discard unsaved preset changes?');
  await formation.fill('Changed');
  await page.getByRole('button', {name:'Edit Bunch Flood'}).click();
  assert.equal(await answerConfirmation(page, 'Discard', false), 'Discard unsaved preset changes?');
  await page.getByRole('button', {name:'Cancel edit'}).click();
  assert.equal(await answerConfirmation(page, 'Discard', false), 'Discard unsaved preset changes?');
  await page.getByRole('button', {name:'Delete Trips Mesh'}).click();
  assert.equal(await answerConfirmation(page, 'Discard', false), 'Discard unsaved preset changes?');
  assert.equal(await formation.inputValue(), 'Changed');
  await formation.fill('Trips');
  await name.fill('  Trips Mesh  ');
  await formation.fill('  Trips  ');
  await page.getByRole('button', {name:'Cancel edit'}).click();
  assert.equal(await page.getByRole('alertdialog').count(), 0);
  await name.fill('Saved play');
  await formation.fill('Trips');
  await page.getByRole('button', {name:'Save preset'}).click();
  await page.waitForFunction(() => document.querySelector('.playbookSave input[aria-label="Preset name"]')?.disabled);
  assert.equal(saving, true);
  assert.equal(await defense.isDisabled(), true);
  releaseSave();
  await page.waitForFunction(() => !document.querySelector('.playbookSave input[aria-label="Preset name"]')?.disabled);
  await defense.click();
  assert.equal(await page.getByRole('alertdialog').count(), 0);
});

managerTest('logout combines pending upload and playbook warnings and resets the hidden tab on sign-in', async t => {
  const { page } = await fixture(t);
  await page.goto(base);
  await page.getByRole('button', {name:/Practice Fixture/}).click();
  await selected(page, 1);
  await page.goBack();
  await page.getByRole('button', {name:'Playbook', exact:true}).click();
  await page.getByLabel('Preset name').fill('Draft');
  await page.goForward();
  await selected(page, 1);
  await page.getByRole('button', {name:'Add clips', exact:true}).click();
  await page.locator('#add-plays-panel input[type=file]').setInputFiles({name:'pending.webm', mimeType:'video/webm', buffer:Buffer.from('fixture')});
  await page.getByLabel('My profile').click();
  await page.getByRole('button', {name:'Log out', exact:true}).click();
  const warning = await answerConfirmation(page, 'Log out', false);
  assert.match(warning, /pending uploads/);
  assert.match(warning, /unsaved preset changes/);
  assert.equal(await page.getByLabel('Preset name').inputValue(), 'Draft');
  await page.getByRole('button', {name:'Log out', exact:true}).click();
  assert.equal(await answerConfirmation(page, 'Log out'), warning);
  await page.locator('#account-email').fill('fixture@example.test');
  await page.locator('#account-password').fill('synthetic fixture password');
  await page.getByRole('button', {name:'Sign in', exact:true}).click();
  await page.getByRole('tab', {name:'Sessions', exact:true}).waitFor();
  await page.getByRole('button', {name:'Playbook', exact:true}).click();
  await page.getByRole('heading', {name:'Team playbook'}).waitFor();
  assert.equal(await page.getByLabel('Preset name').inputValue(), '');
});

managerTest('logout combines pending upload and playbook warnings in German', async t => {
  const { page } = await fixture(t);
  await page.goto(base);
  await page.getByRole('button', {name:/Practice Fixture/}).click();
  await selected(page, 1);
  await page.goBack();
  await page.getByRole('button', {name:'Playbook', exact:true}).click();
  await page.getByLabel('Preset name').fill('Draft');
  await page.goForward();
  await selected(page, 1);
  await page.getByRole('button', {name:'Add clips', exact:true}).click();
  await page.locator('#add-plays-panel input[type=file]').setInputFiles({name:'pending.webm', mimeType:'video/webm', buffer:Buffer.from('fixture')});
  await page.getByLabel('Language').selectOption('de');
  await page.getByLabel('Mein Profil').click();
  await page.getByRole('button', {name:'Abmelden', exact:true}).click();
  const warning = await answerConfirmation(page, 'Abmelden', false);
  assert.match(warning, /ausstehende Uploads/);
  assert.match(warning, /Ungespeicherte Änderungen an der Vorlage/);
  assert.equal(await page.getByLabel('Vorlagenname').inputValue(), 'Draft');
});

managerTest('playbook drafts survive cancelled tab exits and browser history, and confirmed exits discard', async t => {
  const { page } = await fixture(t);
  await page.route('**/mock-api/api/playbook', route => {
    if (route.request().method() === 'POST')
      return route.fulfill({json:{id:'saved', ...route.request().postDataJSON()}});
    return route.fulfill({json:[]});
  });
  await page.goto(base);
  await page.getByRole('button', {name:/Practice Fixture/}).click();
  await page.goBack();
  await page.getByRole('button', {name:'Playbook', exact:true}).click();
  await page.getByLabel('Preset name').fill('Draft');
  await page.getByLabel('Formation', {exact:true}).fill('Trips');
  await page.locator('a.teamBrand').click();
  assert.equal(await answerConfirmation(page, 'Discard', false), 'Discard unsaved preset changes?');
  assert.equal(await page.getByLabel('Preset name').inputValue(), 'Draft');
  const sessions = page.getByRole('tab', {name:'Sessions', exact:true});
  await sessions.focus();
  await page.keyboard.press('Enter');
  assert.equal(await answerConfirmation(page, 'Discard', false), 'Discard unsaved preset changes?');
  assert.equal(await sessions.evaluate(el => document.activeElement === el), true);
  assert.equal(await page.getByLabel('Preset name').inputValue(), 'Draft');
  await page.goForward();
  await page.goBack();
  assert.equal(await page.getByRole('alertdialog').count(), 0);
  assert.equal(await page.getByLabel('Preset name').inputValue(), 'Draft');
  await sessions.click();
  assert.equal(await answerConfirmation(page, 'Discard', true), 'Discard unsaved preset changes?');
  await page.getByRole('button', {name:'Playbook', exact:true}).click();
  assert.equal(await page.getByLabel('Preset name').inputValue(), '');
  await sessions.click();
  assert.equal(await page.getByRole('alertdialog').count(), 0);
  await page.getByRole('button', {name:'Playbook', exact:true}).click();
  await page.getByLabel('Preset name').fill('Saved');
  await page.getByLabel('Formation', {exact:true}).fill('Trips');
  await page.getByRole('button', {name:'Save preset'}).click();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Preset name"]')?.value === '');
  await sessions.click();
  assert.equal(await page.getByRole('alertdialog').count(), 0);
});

test('scout controls, reusable choices and wide detached entry work together', async t => {
  const { page, films } = await fixture(t);
  const options = [];
  await page.route('**/mock-api/api/playbook-options', route => {
    if (route.request().method() === 'POST') {
      const item = { id: String(options.length + 1), ...route.request().postDataJSON() };
      options.push(item);
      return route.fulfill({ json: item });
    }
    return route.fulfill({ json: options });
  });
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  const general = page.getByRole('region', {name:'General',exact:true});
  assert.equal(await general.getByRole('button',{name:'Offense',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await general.getByRole('button',{name:'Goal',exact:true}).getAttribute('aria-pressed'),'false');
  await general.getByRole('button',{name:'Goal',exact:true}).click();
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  const motion = page.locator('input[name=motion]');
  await motion.fill('Orbit');
  await motion.press('Enter');
  await page.waitForFunction(() => document.querySelector('input[name=motion]')?.value === 'Orbit');
  assert.deepEqual(options.map(({field,value}) => ({field,value})), [{field:'motion',value:'Orbit'}]);
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button',{name:'Open entry window',exact:true}).click();
  const popup = await popupPromise;
  await popup.setViewportSize({width:1200,height:800});
  await popup.getByRole('region',{name:'Defense',exact:true}).waitFor();
  const positions = await popup.locator('.playLogSection').evaluateAll(sections => sections.map(section => ({visible:getComputedStyle(section).display !== 'none', x:section.getBoundingClientRect().x})));
  assert.ok(positions.every(item => item.visible));
  assert.ok(positions[0].x < positions[1].x && positions[1].x < positions[2].x);
  // A field with a layout box can still be clipped by a zero-height ancestor.
  assert.ok(await popup.locator('input[name=distance]').evaluate(input => {
    const box = input.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === input;
  }), 'the detached board must expose its fields before any keyboard or scroll action');
  await popup.locator('input[name=assignment]').fill('Contain');
  await popup.locator('textarea[name=defense_note]').fill('Hold edge');
  await popup.waitForFunction(() => document.querySelector('.playMetadata [role=status]')?.textContent === 'Saved');
  assert.equal(films[0].scout.assignment,'Contain');
  assert.equal(films[0].scout.defense_note,'Hold edge');
  await popup.close();
});

test('new field choices persist across games without naming or submitting a preset', async t => {
  const { page, films } = await fixture(t);
  const options = [];
  await page.route('**/mock-api/api/playbook-options', route => {
    if (route.request().method() === 'POST') {
      const item = {id:String(options.length + 1), ...route.request().postDataJSON()};
      options.push(item);
      return route.fulfill({json:item});
    }
    return route.fulfill({json:options});
  });
  films[0].formation = '';
  films.find(film => film.id === 'compare-1').formation = '';
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  await page.locator('[name=formation]').fill('Spread');
  await page.locator('[name=formation]').press('Enter');
  await page.locator('[name=formation]').click();
  await page.getByRole('option', {name:'Spread', exact:true}).waitFor();
  assert.deepEqual(options.map(({field,value}) => ({field,value})), [{field:'formation',value:'Spread'}]);
  await page.reload();
  await page.goto(`${base}/sessions/comparison?play=compare-1`);
  const panelSurface = await page.getByRole('region', { name: 'Clip filters' }).evaluate(el => {
    const style = getComputedStyle(el);
    return { radius: style.borderRadius, shadow: style.boxShadow };
  });
  assert.equal(panelSurface.radius, '12px');
  assert.match(panelSurface.shadow, /rgba\(0, 0, 0, 0\.2\) 0px 10px 40px/);
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  assert.equal(await page.locator('[name=formation]').inputValue(), '');
  await page.locator('[name=formation]').click();
  await page.getByRole('option', {name:'Spread', exact:true}).waitFor();
  await page.locator('[name=motion]').click();
  assert.equal(await page.getByRole('option', {name:'Spread', exact:true}).count(), 0);
  await page.locator('[name=offense_call]').click();
  assert.equal(await page.getByRole('option', {name:'Spread', exact:true}).count(), 0);
  assert.equal(await page.getByLabel('New preset name').count(), 0);
});

test('reset locks the paired window and synchronizes the cleared play', async t => {
  const { page, films } = await fixture(t);
  films[0].comment = 'Saved comment';
  films[0].scout = {unit:'O',motion:'Orbit',defense_note:'Edge'};
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  const opened = page.waitForEvent('popup');
  await page.getByRole('button',{name:'Open entry window',exact:true}).click();
  const popup = await opened;
  await popup.getByRole('tab',{name:'Offense',exact:true}).click();
  assert.equal(await popup.locator('[name=motion]').inputValue(),'Orbit');
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let started;
  const requestStarted = new Promise(resolve => { started = resolve; });
  await page.route('**/mock-api/api/films/fixture-play-1', async route => {
    started();
    await held;
    const {scout, ...fields} = route.request().postDataJSON();
    Object.assign(films[0], fields, {scout:{...films[0].scout,...scout}});
    await route.fulfill({json:films[0]});
  }, {times:1});
  await page.getByRole('button',{name:'Reset play statistics'}).click();
  await answerConfirmation(page, 'Reset');
  await requestStarted;
  await popup.waitForFunction(() => document.querySelector('.playMetadata fieldset')?.disabled);
  release();
  await popup.waitForFunction(() => !document.querySelector('.playMetadata fieldset')?.disabled);
  await page.waitForFunction(() => document.querySelector('.playMetadata [role=status]')?.textContent === 'Saved');
  assert.equal(films[0].scout.motion,'');
  await popup.waitForFunction(() => document.querySelector('[name=motion]')?.value === '');
  assert.equal(films[0].comment,'');
  assert.equal(films[0].scout.defense_note,'');
  await popup.close();
});

test('paired drafts have one autosave owner and block reset during an in-flight save', async t => {
  const { page, films } = await fixture(t);
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  const opened = page.waitForEvent('popup');
  await page.getByRole('button',{name:'Open entry window',exact:true}).click();
  const popup = await opened;
  await popup.getByRole('tab',{name:'Offense',exact:true}).click();
  await popup.locator('[name=motion]').fill('First');
  await popup.locator('.playMetadata').getByRole('status').filter({hasText:/^Saved$/}).waitFor();
  let popupWrites = 0;
  await popup.route('**/mock-api/api/films/fixture-play-1',route => { popupWrites++; return route.fallback(); });
  let release, started;
  const held = new Promise(resolve => { release = resolve; });
  const requestStarted = new Promise(resolve => { started = resolve; });
  await page.route('**/mock-api/api/films/fixture-play-1', async route => {
    started(); await held;
    const {scout, ...fields} = route.request().postDataJSON();
    Object.assign(films[0], fields, {scout:{...films[0].scout,...scout}});
    await route.fulfill({json:films[0]});
  }, {times:1});
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  await page.locator('[name=motion]').fill('Second');
  await requestStarted;
  await popup.getByRole('button',{name:'Reset play statistics'}).waitFor();
  await popup.waitForFunction(() => document.querySelector('.resetPlayButton')?.disabled);
  await page.waitForTimeout(1000);
  assert.equal(popupWrites,0);
  release();
  await page.locator('.playMetadata').getByRole('status').filter({hasText:/^Saved$/}).waitFor();
  await popup.waitForFunction(() => !document.querySelector('.resetPlayButton')?.disabled);
  assert.equal(films[0].scout.motion,'Second');
  await popup.close();
});

test('scout toggles keep table columns and form geometry stable while saving', async t => {
  const { page, films } = await fixture(t);
  await page.setViewportSize({width:1440,height:900});
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  const geometry = () => page.evaluate(() => ({
    columns:[...document.querySelectorAll('.clipMetadataTable thead th')].map(el => {const r=el.getBoundingClientRect();return [r.x,r.width];}),
    form:[...document.querySelectorAll('.playLogSection[aria-label=General] .playMetadataFields input, .playLogSection[aria-label=General] .playMetadataFields select, .playLogSection[aria-label=General] .playMetadataFields .playToggle')].filter(el=>el.offsetParent).map(el => {const r=el.getBoundingClientRect();return [r.x,r.width];}),
    scrollWidth:document.documentElement.scrollWidth,
  }));
  await selected(page,1);
  await page.locator('.playMetadataFields input[name=situation]').waitFor();
  await page.locator('.clipMetadataTable thead th').first().waitFor();
  const before = await geometry();
  assert.ok(before.columns.length > 0);
  assert.ok(before.form.length > 0);
  let release, started;
  const held = new Promise(resolve => { release = resolve; });
  const requestStarted = new Promise(resolve => { started = resolve; });
  await page.route('**/mock-api/api/films/fixture-play-1',async route => {
    started(); await held;
    const {scout,...fields}=route.request().postDataJSON();
    Object.assign(films[0],fields,{scout:{...films[0].scout,...scout}});
    await route.fulfill({json:films[0]});
  },{times:1});
  await page.locator('.playMetadata').getByRole('group',{name:'O/D'}).getByRole('button',{name:'Defense'}).click();
  await page.locator('.playMetadata').getByRole('group',{name:'Distance to'}).getByRole('button',{name:'Goal'}).click();
  await requestStarted;
  assert.deepEqual(await geometry(),before);
  const selectedPlay = page.getByRole('button',{name:'Play 1: First play'});
  assert.equal(await selectedPlay.getAttribute('aria-describedby'),'draft-fixture-play-1');
  release();
  await page.locator('.playMetadata').getByRole('status').filter({hasText:/^Saved$/}).waitFor();
  assert.deepEqual(await geometry(),before);
  assert.equal(await selectedPlay.getAttribute('aria-describedby'),null);
});

test('keyboard listeners tolerate events without a key while normal shortcuts work', async t => {
  const {page}=await fixture(t);
  await page.route('**/mock-api/api/playbook-options', route => {
    if (route.request().method()==='POST') return route.fulfill({json:{id:'choice',...route.request().postDataJSON()}});
    return route.fulfill({json:[]});
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1); await mockDrawingVideo(page); await drawStroke(page);
  const dot=page.getByRole('button',{name:'Drawing at 2.000s',exact:true});
  await dot.waitFor();
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  await dot.click();
  await page.getByRole('tablist', { name: 'Play log sections' }).getByRole('tab', { name: 'Offense', exact: true }).click();
  const formation=page.locator('input[name=formation]');
  await formation.fill('Spread');
  await formation.evaluate(input=>input.dispatchEvent(new Event('keydown',{bubbles:true})));
  await page.evaluate(()=>document.body.dispatchEvent(new Event('keydown',{bubbles:true})));
  await formation.press('Enter');
  await page.waitForFunction(()=>document.querySelector('input[name=formation]')?.value==='Spread');
  assert.equal(await dot.count(),1);
  await dot.click(); await page.keyboard.press('d');
  await page.waitForFunction(()=>!document.querySelector('.drawingDot'));
});

test('kind-first panel creates a Scout session; kind badges show on rows and watch header', async t => {
  const { page } = await fixture(t);
  const games = [
    { id: 'fixture-session', title: 'Practice Fixture', opponent: '', created_at: '2026-01-01', session_type: 'training', event: '', participants: '', played_on: null, notes: '', tags: [] },
    { id: 'comparison', title: 'Comparison Game', opponent: '', created_at: '2026-01-02', session_type: 'match', event: '', participants: '', played_on: null, notes: '', tags: [] },
  ];
  const created = [];
  await page.route('**/mock-api/api/games**', route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      const session = { opponent: '', event: '', participants: '', season: '', played_on: null, notes: '', tags: [], id: `created-${created.length + 1}`, created_at: '2026-02-01', ...body };
      created.push(session);
      games.push(session);
      return route.fulfill({ status: 201, json: session });
    }
    return route.fulfill({ json: games });
  });
  await page.goto(base);
  await page.getByRole('button', { name: /Practice Fixture/ }).waitFor();
  const fixtureRow = page.getByRole('button', { name: /Practice Fixture/ });
  assert.equal(await fixtureRow.locator('.gameRowKind').textContent(), 'Training');
  const ungroupedRow = page.getByRole('button', { name: /Ungrouped uploads/ });
  assert.equal(await ungroupedRow.locator('.gameRowKind').count(), 0);
  await page.getByRole('button', { name: 'New session', exact: true }).click();
  await page.getByRole('heading', { name: 'New session', exact: true }).waitFor();
  const panel = page.getByRole('dialog', { name: 'New session' });
  const panelStyle = () =>
    panel.evaluate(el => {
      const style = getComputedStyle(el);
      return { radius: style.borderRadius, bounded: el.getBoundingClientRect().width <= innerWidth };
    });
  assert.equal((await panelStyle()).radius, '14px');
  assert.equal((await panelStyle()).bounded, true);
  await page.setViewportSize({ width: 760, height: 600 });
  assert.equal((await panelStyle()).bounded, true);
  const kinds = page.getByRole('radiogroup', { name: 'Session kind' });
  for (const label of ['Match', 'Training', 'Camp', 'Scout', 'Other']) {
    await kinds.getByRole('radio', { name: label, exact: true }).waitFor();
  }
  assert.equal(await kinds.getByRole('radio', { name: 'Match', exact: true }).isChecked(), true);
  await kinds.locator('label', { hasText: 'Scout' }).click();
  const scoutRadio = kinds.getByRole('radio', { name: 'Scout', exact: true });
  assert.equal(await scoutRadio.isChecked(), true);
  await scoutRadio.focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await kinds.getByRole('radio', { name: 'Camp', exact: true }).isChecked(), true);
  await page.keyboard.press('ArrowRight');
  assert.equal(await scoutRadio.isChecked(), true);
  for (const name of ['Home team','Away team']) assert.equal(await panel.getByLabel(name).inputValue(),'');
  await panel.getByLabel('Home team').fill('VIE');
  await panel.getByLabel('Away team').fill('GRA');
  await panel.getByLabel('Custom title').fill('U14 Scout Trip');
  await panel.getByLabel('Week',{exact:true}).fill('8');
  assert.ok(await page.getByLabel('Session date', { exact: true }).inputValue());
  await page.getByRole('button', { name: 'Create session', exact: true }).click();
  await page.waitForURL(`${base}/sessions/created-1`);
  assert.equal(created.length, 1);
  assert.equal(created[0].session_type, 'scout');
  assert.equal(created[0].title, 'U14 Scout Trip');
  assert.equal(created[0].week,8);
  assert.deepEqual([created[0].home_team,created[0].away_team],['VIE','GRA']);
  await page.locator('.watchSessionSummary').getByText(/VIE vs GRA/).waitFor();
  await page.getByRole('heading', { name: 'U14 Scout Trip', level: 1, exact: true }).waitFor();
  assert.equal(await page.locator('.watchKindBadge').textContent(), 'Scout');
  await page.getByRole('button', { name: '← Library', exact: true }).click();
  await page.locator('.libraryScreen').waitFor();
  const createdRow = page.getByRole('button', { name: /U14 Scout Trip/ });
  assert.equal(await createdRow.locator('.gameRowKind').textContent(), 'Scout');
  await page.getByLabel('Search library').fill('GRA');
  assert.equal(await createdRow.count(),1);
  assert.match(await createdRow.textContent(), /VIE vs GRA/);
  await page.getByRole('tab',{name:'Clips',exact:true}).click();
  await showLibraryPanel(page,'Filters','Sessions');
  await page.getByLabel('Find session').fill('gra');
  await page.getByRole('checkbox',{name:/U14 Scout Trip/}).waitFor();
});

test('locale persists while session names remain user content', async t => {
  const { page } = await fixture(t);
  await page.goto(base);
  await page.getByRole('button', { name: /Practice Fixture/ }).waitFor();
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.getByRole('tab', { name: 'Einheiten', exact: true }).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'de');
  await page.getByRole('button', { name: /Practice Fixture/ }).waitFor();
  await page.reload();
  await page.getByRole('tab', { name: 'Einheiten', exact: true }).waitFor();
  assert.equal(await page.getByLabel(/^(Language|Sprache)$/).inputValue(), 'de');
  await page.getByRole('button', { name: 'Neue Einheit' }).click();
  const dialog=page.getByRole('dialog', {name:'Neue Einheit'});
  for(const name of ['Heimteam','Gastteam']) assert.equal(await dialog.getByLabel(name).inputValue(),'');
});

test('cross-session Clips tab combines seasons, exact play choices and comments with removable filters', async t => {
  const { page, games, films } = await fixture(t);
  games[0].season = '2026';
  games[1].season = '2025';
  films[0].comment = 'Quick throw';
  films[0].scout.defense_note = 'Cover two';
  films[2].formation = 'Trips right';
  await page.goto(base);
  await page.locator('.allPlaysTab').click();
  const register = page.locator('.allPlays .clipFilterRegister');
  const button = name => register.getByRole('button', {name, exact:true});
  const tab = name => register.getByRole('tab', {name, exact:true});
  const results = register.locator('.libraryResultCount');
  assert.equal(await button('Filters').getAttribute('aria-expanded'), 'false');
  await button('Filters').press('Enter');
  await tab('General').press('End');
  assert.equal(await tab('Tags').getAttribute('aria-selected'), 'true');
  await page.keyboard.press('ArrowLeft');
  assert.ok(await tab('Sessions').evaluate(el => el === document.activeElement));
  await register.getByRole('combobox', {name:'Season'}).selectOption('2026');
  assert.equal(await results.innerText(), '3 clips');
  await tab('Offense').click();
  const formation = register.getByRole('combobox', {name:'Formation'});
  await formation.fill('Trips');
  assert.equal(await results.innerText(), '2 clips');
  await register.getByRole('option', {name:'Trips', exact:true}).click();
  assert.equal(await results.innerText(), '1 clip');
  await register.getByRole('searchbox', {name:'Offense comment'}).fill('quick');
  await tab('Defense').click();
  const note = register.getByRole('searchbox', {name:'Defense comment'});
  await note.fill('zero');
  assert.equal(await page.locator('.allPlaysList li').count(), 0);
  await note.fill('two');
  await note.press('Escape');
  assert.equal(await button('Filters').getAttribute('aria-expanded'), 'false');
  assert.ok(await button('Filters').evaluate(el => el === document.activeElement));
  assert.equal(await register.locator('.libraryFilterCount').innerText(), '4');
  assert.equal(await register.locator('.libraryFilterChip').count(), 4);
  assert.equal(await page.locator('.allPlaysList strong').innerText(), 'First play');
  await button('Remove filter: Formation: Trips').click();
  await button('Remove filter: Defense comment: two').click();
  await button('Remove filter: Offense comment: quick').click();
  assert.equal(await results.innerText(), '3 clips');
  await showLibraryPanel(page, 'Filter presets');
  await register.getByLabel('Preset name').fill('Season only');
  await button('Save new preset').click();
  await button('Clear filters').click();
  assert.equal(await results.innerText(), '5 clips');
  await button('Apply preset').click();
  assert.equal(await results.innerText(), '3 clips');
  await button('Remove filter: Season: 2026').click();
  assert.equal(await results.innerText(), '5 clips');
  await showLibraryPanel(page, 'Filters', 'Sessions');
  assert.equal(await register.locator('.savedViews').isVisible(), false);
  await register.getByRole('checkbox', {name:'Ungrouped'}).check();
  assert.equal(await page.locator('.allPlaysList strong').innerText(), 'Unassigned play');
});

test('all plays filters intersect and return from the selected session without losing state', async t => {
  const { page } = await fixture(t);
  const games = [
    { id:'fixture-session', title:'Practice Fixture', opponent:'', created_at:'2026-01-01', session_type:'training', season:'', event:'', participants:'', played_on:null, notes:'', tags:['Youth'] },
    { id:'comparison', title:'Comparison Game', opponent:'', created_at:'2026-01-02', session_type:'match', season:'', event:'', participants:'', played_on:null, notes:'', tags:['Senior'] },
  ];
  await page.route('**/mock-api/api/games', route => route.fulfill({ json: games }));
  await page.goto(base);
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  const library = page.locator('.allPlays');
  await showLibraryPanel(page, 'Filters', 'Sessions');
  await library.getByLabel('Practice Fixture', {exact:true}).check();
  await library.locator('.segments[aria-label="Session type"]').getByRole('button',{name:'Training'}).click();
  await showLibraryPanel(page, 'Filters', 'Tags');
  await library.getByLabel('Youth', {exact:true}).check();
  await library.getByLabel('Pass', {exact:true}).check();
  await library.getByLabel('Search plays').fill('First');
  assert.equal(await library.locator('.allPlaysList li').count(), 1);
  await library.getByRole('button', {name:/First play/}).click();
  await library.getByRole('region', {name:'Selected play'}).waitFor();
  await library.getByLabel('Search plays').fill('Second');
  assert.equal(await library.locator('video').count(), 0);
  await library.getByLabel('Search plays').fill('First');
  await library.getByRole('button', {name:/First play/}).click();
  await library.getByRole('button', {name:'Open in session'}).click();
  await page.waitForURL(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await page.getByRole('button', {name:'← Library'}).click();
  await library.getByLabel('Search plays').waitFor();
  assert.equal(await library.getByLabel('Search plays').inputValue(), 'First');
  assert.equal(await library.locator('.allPlaysList li').count(), 1);
  await library.getByRole('button', {name:'Clear filters'}).click();
  assert.equal(await library.locator('.allPlaysList li').count(), 5);
});

test('wide library views stay centered while the session workspace uses the full width', async t => {
  const {page} = await fixture(t);
  await page.goto(base);
  await page.locator('.gameRow').first().waitFor();
  async function checkLibrary(...selectors) {
    for (const width of [320, 768, 1440, 1920, 3440]) {
      await page.setViewportSize({width,height:900});
      const gutter = (width <= 760 ? 10 : 28) + Math.max(0, width - 1440) / 2;
      for (const selector of ['.appTopbar', '.libraryTabs', ...selectors]) {
        const box = await page.locator(selector).first().boundingBox();
        assert.equal(box.x, gutter, selector + ' left at ' + width);
        assert.equal(box.x + box.width, width - gutter, selector + ' right at ' + width);
      }
    }
  }
  await checkLibrary('.libraryFilters', '.gameList');
  await page.locator('.allPlaysTab').click();
  await checkLibrary('.allPlays .clipFilterRegister', '.allPlaysWorkspace');
  await page.getByRole('button', {name:'Open in session', exact:true}).click();
  await page.locator('.reviewWorkspace').waitFor();
  const frame = await page.locator('.reviewWorkspace').boundingBox();
  assert.equal(frame.x, 28);
  assert.equal(frame.width, 3440 - 56);
});

// Compare each row with itself: active filter chips intentionally add a row.
async function filterTracks(page, selector) {
  const tracks = [];
  for (const [width, locale] of [[320,'de'], [390,'en'], [541,'de'], [741,'de'], [980,'de'], [1140,'de'], [1440,'en'], [2560,'en']]) {
    await page.setViewportSize({width,height:850});
    await page.locator('.localeSwitch select').selectOption(locale);
    const layout = await page.evaluate(selector => {
      const boxes = [...document.querySelectorAll(selector)].filter(el => el.offsetWidth).map(el => {
        const {x,y,width,height} = el.getBoundingClientRect();
        const row = el.closest('.libraryFilters, .libraryFilterBar, .playLogTabs, .videoBulkControls');
        return [x, y - row.getBoundingClientRect().y, width, height];
      });
      const overlaps = [...document.querySelectorAll('.filterCount')].some(badge => {
        const b = badge.getBoundingClientRect();
        const t = badge.closest('[role=tab]').getBoundingClientRect();
        const label = badge.parentElement.getBoundingClientRect();
        return b.left < t.left || b.right > t.right || b.top < t.top || b.bottom > t.bottom ||
          (b.left < label.right && b.bottom > label.top);
      });
      return {boxes, overlaps, overflow:document.documentElement.scrollWidth > innerWidth};
    }, selector);
    assert.ok(layout.boxes.length && !layout.overlaps && !layout.overflow, JSON.stringify({width,locale,layout}));
    tracks.push(layout.boxes);
  }
  return tracks;
}

test('library and clip filter counts never resize buttons, search or adjacent tracks', async t => {
  const {page, films, games} = await fixture(t);
  games[0].tags = Array.from({length:10}, (_,i) => 'Team ' + i);
  for (let i=0; i<10; i++) films.push({...films[0], id:'extra-' + i, position:10 + i});
  await page.goto(base);
  await page.locator('.libraryFilterButton').click();
  const sessionTools = '#library-search, #library-sort, .libraryFilterButton, .libraryNewSession';
  const sessions = await filterTracks(page, sessionTools);
  const tags = page.locator('.sessionFilters .sessionTag');
  for (let i=0; i<10; i++) {
    await tags.nth(i).click();
    if (i !== 0 && i !== 9) continue;
    assert.equal(await page.locator('.libraryFilterButton .libraryFilterCount').innerText(), String(i+1));
    assert.deepEqual(await filterTracks(page, sessionTools), sessions);
  }
  await page.getByRole('button', {name:'Clear filters'}).click();
  assert.deepEqual(await filterTracks(page, sessionTools), sessions);
  await page.evaluate(() => {
    const views = [10,101].map(count => ({
      id:String(count), name:String(count),
      filters:{query:'', group:'General', fields:{}, exact:[], type:'', sessionTags:[], playTags:[],
        sessions:['fixture-session', ...Array.from({length:count-1}, (_,i) => 'previous-' + i)]},
    }));
    localStorage.setItem('filmhub:saved-views:v1:team:fixture-team', JSON.stringify(views));
  });
  await page.locator('.allPlaysTab').click();
  await showLibraryPanel(page);
  const controls = '.allPlaysSearch input, .libraryFilterToggle, .librarySavedToggle, .libraryResultCount, .allPlays .playLogTabs [role=tab]';
  const initial = await filterTracks(page, controls);
  const register = page.locator('.allPlays .clipFilterRegister');
  assert.equal(await register.locator('.libraryResultCount').innerText(), '15 clips');
  await register.locator('.reviewFilter').click();
  assert.equal(await register.locator('.libraryResultCount').innerText(), '1 clip');
  assert.deepEqual(await filterTracks(page, controls), initial);
  for (const count of [10,101]) {
    await showLibraryPanel(page, 'Filter presets');
    if(count===10) await register.getByRole('button',{name:'Import to My filters'}).click();
    await register.getByRole('combobox', {name:'Filter presets'}).selectOption(String(count));
    await register.getByRole('button', {name:'Apply preset'}).click();
    await showLibraryPanel(page, 'Filters', 'Sessions (' + count + ')');
    const text = count > 99 ? '99+' : String(count);
    assert.equal(await register.locator('.libraryFilterCount').innerText(), text);
    assert.equal(await register.locator('.filterCount').innerText(), text);
    assert.equal(await register.locator('.libraryFilterToggle').getAttribute('aria-description'), 'Active filters: ' + count);
    assert.deepEqual(await filterTracks(page, controls), initial);
  }
  await register.locator('.allPlaysClear').click();
  assert.deepEqual(await filterTracks(page, controls), initial);
  await page.locator('.manageVideosTab').click();
  const managerTools = '.videoBulkControls:first-child :is(select,button,.videoSelectionCount)';
  const manager = await filterTracks(page, managerTools);
  await page.locator('.videoManagerList input[type=checkbox]').first().check();
  assert.deepEqual(await filterTracks(page, managerTools), manager);
  await page.getByRole('button', {name:'Select all',exact:true}).click();
  assert.deepEqual(await filterTracks(page, managerTools), manager);
  await page.getByRole('button', {name:'Clear selection',exact:true}).click();
  assert.deepEqual(await filterTracks(page, managerTools), manager);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await showSessionFilters(page);
  const clipTabs = '.clipFilterRegister .playLogTabs [role=tab]';
  const clips = await filterTracks(page, clipTabs);
  await page.locator('.reviewFilter').click();
  assert.deepEqual(await filterTracks(page, clipTabs), clips);
  await page.getByRole('button', {name:'Clear filters',exact:true}).click();
  assert.deepEqual(await filterTracks(page, clipTabs), clips);
});

test('library and session tabs share the clip frame gutters', async t => {
  const { page, games } = await fixture(t);
  games[0].tags = ['WWMATCHDAY'.repeat(4)];
  const button = name => page.getByRole('button', {name, exact:true});
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({width, height:800});
    await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
    await selected(page, 1);
    const frame = await page.locator('.reviewWorkspace').boundingBox();
    assert.ok(frame.x > 0 && frame.x * 2 + frame.width === width);
    async function checkEdges(...selectors) {
      for (const selector of selectors) {
        const box = await page.locator(selector).boundingBox();
        assert.equal(box.x, frame.x, `${width}px: ${selector} left gutter`);
        assert.equal(box.width, frame.width, `${width}px: ${selector} width`);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await checkEdges('.gameViews', '.clipFilterRegister', '.playListScroll');
    await button('Add clips').click();
    await checkEdges('.watchUpload');
    await button('Close upload panel').click();
    await button('Breakdown').click();
    await checkEdges('.scoutSheetHeader', '.scoutGroups', '.scoutSheetScroll');
    await button('Stats').click();
    await checkEdges('.gameStats');
    await button('← Library').click();
    await button('Filters').click();
    await page.locator('.sessionFilters .sessionTag').waitFor();
    await checkEdges('.libraryTabs', '.gameList');
    await page.getByRole('tab', {name:'Clips', exact:true}).click();
    await checkEdges('.allPlays .clipFilterRegister', '.allPlaysWorkspace');
    await page.getByRole('tab', {name:'Manage videos', exact:true}).click();
    await checkEdges('.videoBulk', '.videoManagerList');
  }
});

test('session deletion from the library pencil confirms saved details, retries, restores and keeps filters', async t=>{
  const {page,identity,games,films}=await fixture(t);
  identity.memberships=[{team_id:identity.team_id,team_name:identity.team_name,role:'coach'}];
  const game=games[0];
  Object.assign(game,{week:4,season:'Spring',played_on:'2026-03-01'});
  const clips=films.slice(0,3);
  const writes=[];
  const path='**/mock-api/api/games/';
  let release;
  const submitted=new Promise(resolve=>{release=resolve;});
  let attempts=0;
  const deleted_at='2027-01-01T10:00:00.123456+00:00';
  await page.route(path+'fixture-session/trash',async route=>{
    const req=route.request();
    assert.equal(req.method(),'POST');
    assert.equal(req.headers()['x-filmhub-team'],identity.team_id);
    writes.push(req.postDataJSON());
    if(writes.length===1)return route.fulfill({status:409,json:{detail:'Session changed. Refresh and try again.'}});
    await submitted;
    games.shift(); films.splice(0,3);
    return route.fulfill({json:{id:game.id,action:'trash'}});
  });
  await page.route(path+'trash',route=>{
    if(!attempts++)return route.fulfill({status:503});
    return route.fulfill({json:[{...game,deleted_at,purge_at:'2027-01-31T10:00:00+00:00',film_count:3,restorable:true}]});
  });
  await page.route(path+'fixture-session/restore',route=>{
    assert.deepEqual(route.request().postDataJSON(),{deleted_at});
    games.unshift(game); films.unshift(...clips);
    return route.fulfill({json:{id:game.id,action:'restore'}});
  });
  await page.goto(base);
  const search=page.locator('#library-search');
  await search.fill('Practice');
  await page.getByRole('button',{name:'Edit session details'}).click();
  const dialog=page.locator('.sessionDialog');
  const remove=dialog.getByRole('button',{name:'Delete session'});
  await dialog.getByLabel('Training name').fill('Discarded title');
  await remove.click();
  const message=await answerConfirmation(page,'Move to Trash',false);
  assert.match(message,/Practice Fixture[\s\S]*Spring.*Week 4.*3 Clips[\s\S]*notes, drawings and comments[\s\S]*30 days[\s\S]*Unsaved session changes/);
  assert.doesNotMatch(message,/Discarded title/);
  assert.ok(await remove.evaluate(el=>el===document.activeElement));
  assert.equal(writes.length,0);
  await remove.click();
  await answerConfirmation(page,'Move to Trash');
  await dialog.getByRole('alert').getByText('Session changed. Refresh and try again.').waitFor();
  assert.equal(await dialog.getByLabel('Training name').inputValue(),'Discarded title');
  await remove.click();
  await answerConfirmation(page,'Move to Trash');
  await page.waitForFunction(()=>document.querySelector('.trashSession')?.matches(':disabled'));
  assert.ok(await dialog.getByRole('button',{name:'Close'}).isDisabled());
  await page.keyboard.press('Escape');
  assert.ok(await dialog.isVisible());
  release();
  await dialog.waitFor({state:'detached'});
  assert.equal(writes.length,2);
  assert.deepEqual(writes[1],{id:game.id,title:game.title,season:'Spring',week:4,played_on:game.played_on,film_ids:clips.map(f=>f.id)});
  assert.equal(await search.inputValue(),'Practice');
  await page.waitForFunction(()=>document.activeElement?.id==='library-search');
  assert.equal(await page.locator('.gameRow').count(),0);
  await page.getByRole('tab',{name:'Clips',exact:true}).click();
  assert.equal(await page.locator('.allPlaysList li').count(),2);
  await page.getByRole('tab',{name:'Sessions',exact:true}).click();
  const trash=page.getByRole('button',{name:'Session Trash'});
  await trash.click();
  await dialog.getByRole('button',{name:'Retry'}).click();
  const restore=dialog.getByRole('button',{name:'Restore session'});
  await restore.waitFor();
  assert.match(await dialog.textContent(),/Practice Fixture[\s\S]*3 Clips[\s\S]*Permanently deleted on/);
  await restore.click();
  await answerConfirmation(page,'Restore session',false);
  assert.equal(games.length,1);
  await restore.click();
  await answerConfirmation(page,'Restore session');
  await dialog.waitFor({state:'detached'});
  await page.locator('.gameRow').filter({hasText:'Practice Fixture'}).waitFor();
  assert.equal(await search.inputValue(),'Practice');
  await page.getByRole('tab',{name:'Clips',exact:true}).click();
  assert.equal(await page.locator('.allPlaysList li').count(),5);
});

test('session deletion inside an empty session returns to Sessions and shows expired entries without Restore',async t=>{
  const {page,games,films}=await fixture(t,true,'manager');
  const game=games[0];
  games.splice(1);films.length=0;
  Object.assign(game,{week:null,title:'Sommerferien'});
  let writes=0;
  await page.route('**/mock-api/api/games/fixture-session/trash',route=>{
    assert.deepEqual(route.request().postDataJSON().film_ids,[]);
    writes++; games.shift();
    return route.fulfill({json:{id:game.id,action:'trash'}});
  });
  await page.route('**/mock-api/api/games/trash',route=>route.fulfill({json:[{
    ...game, deleted_at:'2026-01-01T12:00:00Z',purge_at:'2026-01-31T12:00:00Z',film_count:0,restorable:false,
  }]}));
  await page.setViewportSize({width:320,height:660});
  await page.goto(base+'/sessions/fixture-session');
  await page.getByLabel('Language').selectOption('de');
  await page.getByRole('button',{name:'Einheit bearbeiten'}).first().click();
  const dialog=page.locator('.sessionDialog');
  assert.ok(await dialog.getByRole('button',{name:'Verschieben oder kopieren'}).isVisible());
  await dialog.getByRole('button',{name:'Einheit löschen'}).click();
  assert.match(await answerConfirmation(page,'In den Papierkorb'),/Sommerferien[\s\S]*0 Clips[\s\S]*30 Tage/);
  await page.waitForURL(base+'/');
  await page.locator('#library-panel-games').getByText('Einheit in den Papierkorb verschoben · Sommerferien').waitFor();
  assert.equal(writes,1);
  await page.getByRole('button',{name:'Papierkorb für Einheiten'}).click();
  await dialog.getByText('Frist abgelaufen').waitFor();
  assert.equal(await dialog.getByRole('button',{name:'Einheit wiederherstellen'}).count(),0);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Neue Einheit',exact:true}).click();
  assert.equal(await dialog.locator('.trashSession').count(),0);
});

test('session deletion protects active drafts and recovered uploads',async t=>{
  const {page,identity}=await fixture(t);
  await page.goto(base+'/sessions/fixture-session');
  await page.locator('.reviewWorkspace').waitFor();
  const owner=JSON.stringify([identity.mode,identity.username,identity.team_id]);
  const key='filmhub:uploads:v1:'+JSON.stringify([owner,'fixture-session']);
  await page.evaluate(key=>sessionStorage.setItem(key,JSON.stringify([{name:'test.mp4',size:10,modified:1}])),key);
  await page.getByRole('button',{name:'Edit session details'}).first().click();
  const dialog=page.locator('.sessionDialog');
  await dialog.getByRole('button',{name:'Delete session'}).click();
  await dialog.getByRole('alert').getByText(/Finish uploads/).waitFor();
  assert.equal(await page.getByRole('alertdialog').count(),0);
  await page.keyboard.press('Escape');
  await page.evaluate(key=>sessionStorage.removeItem(key),key);
  await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  await page.locator('.playComments textarea').fill('Keep this comment');
  await page.getByRole('button',{name:'Edit session details'}).first().click();
  await dialog.getByRole('button',{name:'Delete session'}).click();
  await dialog.getByRole('alert').getByText(/Finish uploads/).waitFor();
  assert.equal(await page.getByRole('alertdialog').count(),0);
});

test('session dialog fits populated legacy matchups, suppresses redundant labels and keeps full editing access',async t=>{
  const {page,games}=await fixture(t,true,'manager');
  Object.assign(games[0],{session_type:'match',title:'SAI vs PAN',home_team:'SAI',away_team:'PAN',participants:'SAI - PAN',opponent:'PAN',event:'Cup',week:4,season:'Spring',played_on:'2026-04-04',tags:Array.from({length:20},(_,i)=>'Youth team '+i),notes:'Notes'});
  await page.goto(base+'/sessions/fixture-session');
  // Simulate native iOS date sizing that adds padding outside the grid track.
  await page.addStyleTag({content:'input[type=date] { box-sizing: content-box; }'});
  const summary=page.locator('.watchSessionSummary');
  await summary.waitFor();
  assert.doesNotMatch(await summary.textContent(),/SAI - PAN|SAI vs PAN/);
  for(const locale of ['en','de']){
    await page.locator('.localeSwitch select').selectOption(locale);
    for(const [width,height] of [[1280,720],[390,844],[384,724],[320,660],[320,568],[844,390],[568,320],[561,611]]){
      await page.setViewportSize({width,height});
      await page.getByRole('button',{name:locale==='de'?'Einheit bearbeiten':'Edit session details'}).first().click();
      const dialog=page.locator('.sessionDialog');
      assert.equal(await dialog.locator('input[name=participants],input[name=opponent],input[name=event]').count(),0);
      const date=dialog.locator('input[type=date]');
      const week=dialog.locator('input[name=week]');
      assert.equal(await date.inputValue(),'2026-04-04');
      const [d,w]=await Promise.all([date.boundingBox(),week.boundingBox()]);
      assert.equal(d.y,w.y);
      assert.equal(d.height,w.height);
      assert.ok(d.x+d.width < w.x, 'Date must not overlap Week');
      const fits=async()=>assert.ok(await dialog.evaluate(el=>{
        const area=el.querySelector('.sessionFormScroll');
        return [el,area].every(item=>item.scrollHeight<=item.clientHeight+1&&item.scrollWidth<=item.clientWidth+1)
          && [...el.querySelectorAll('footer button')].every(button=>button.getBoundingClientRect().height>=44&&button.scrollWidth<=button.clientWidth+1);
      }),locale+' '+width+'x'+height);
      await fits();
      await dialog.locator('.sessionAdditionalTrigger').click();
      await fits();
      await dialog.locator('.additionalHeading button').click();
      await fits();
      if(await dialog.locator('.sessionSections').isVisible()) await dialog.locator('.sessionSections button').last().click();
      assert.equal(await dialog.locator('.sessionTag button').count(),20);
      assert.equal(await dialog.locator('textarea').inputValue(),'Notes');
      assert.ok(await dialog.locator('textarea').isVisible());
      await fits();
      await page.keyboard.press('Escape');
    }
  }
});

test('session row edit stays in the filtered library and returns focus in both languages', async t=>{
  for(const [role,locale,width] of [['coach','en',1440],['manager','de',320]]){
    const {page,games}=await fixture(t,true,role);
    const de=locale==='de';
    Object.assign(games[0],{season:'League',week:3,tags:['Youth']});
    const writes=[];
    await page.route('**/mock-api/api/games/fixture-session',route=>{
      assert.equal(route.request().method(),'PUT');
      const body=route.request().postDataJSON();
      writes.push(body);
      if(writes.length===1) return route.fulfill({status:500,json:{detail:'Save failed'}});
      return route.fulfill({json:Object.assign(games[0],body)});
    });
    await page.setViewportSize({width,height:720});
    await page.goto(base);
    if(de) await page.getByLabel('Language').selectOption('de');
    const list=page.locator('.gameList');
    const actionName=de?'Einheit bearbeiten':'Edit session details';
    const row=list.locator('.gameListEntry').filter({hasText:'Practice'});
    const open=row.locator('.gameRow');
    const pencil=row.getByRole('button',{name:actionName,exact:true});
    await pencil.waitFor();
    assert.equal(await list.getByRole('button',{name:actionName,exact:true}).count(),2);
    assert.equal(await list.locator('button button').count(),0);
    assert.equal(await list.locator('.gameListEntry').filter({hasText:/Ungrouped uploads|Nicht zugeordnete Uploads/}).locator('.gameRowEdit').count(),0);
    assert.equal(await pencil.getAttribute('aria-description'),'Practice Fixture');
    await page.locator('.libraryFilterButton').click();
    const season=page.locator('.sessionFilters select').last();
    await season.selectOption('League');
    const tag=page.locator('.sessionFilters').getByRole('button',{name:'Youth'});
    await tag.click();
    const search=page.locator('#library-search');
    await search.fill('Practice');
    const dialog=page.locator('.sessionDialog');
    const name=dialog.getByLabel(de?'Trainingsname':'Training name');
    const week=dialog.getByLabel(de?'Woche':'Week',{exact:true});
    const save=dialog.getByRole('button',{name:de?'Einheit speichern':'Save session'});
    const closed=async()=>{
      await dialog.waitFor({state:'detached'});
      await page.waitForFunction(()=>document.activeElement?.classList.contains('gameRowEdit'));
      assert.ok(await pencil.evaluate(el=>el===document.activeElement));
      assert.equal(page.url(),base+'/');
      assert.equal(await search.inputValue(),'Practice');
      assert.equal(await season.inputValue(),'League');
      assert.equal(await tag.getAttribute('aria-pressed'),'true');
    };
    await open.focus();
    await page.keyboard.press('Tab');
    assert.ok(await pencil.evaluate(el=>el===document.activeElement));
    await page.keyboard.press('Enter');
    assert.equal(await name.inputValue(),'Practice Fixture');
    assert.equal(await week.inputValue(),'3');
    assert.equal(await dialog.locator('.transferOpen').count(),0);
    await name.fill('Discard me');
    await page.keyboard.press('Escape');
    await closed();
    await pencil.click();
    assert.equal(await name.inputValue(),'Practice Fixture');
    await dialog.getByRole('button',{name:de?'Abbrechen':'Cancel'}).click();
    await closed();
    assert.equal(writes.length,0);
    await pencil.click();
    await name.fill('Practice revised');
    await week.fill('4');
    await save.click();
    await dialog.getByRole('alert').getByText('Save failed').waitFor();
    assert.equal(await name.inputValue(),'Practice revised');
    await save.click();
    await closed();
    assert.equal(writes.length,2);
    assert.equal(writes[1].week,4);
    assert.match(await open.textContent(),de?/Practice revised.*Woche 4/:/Practice revised.*Week 4/);
    await pencil.click();
    await name.fill('Changed');
    await dialog.locator('input[name=season]').fill('New league');
    if (await dialog.locator('.sessionSections').isVisible()) await dialog.locator('.sessionSections button').last().click();
    await dialog.locator('.sessionTag button').click();
    await save.click();
    await dialog.waitFor({state:'detached'});
    await page.waitForFunction(()=>document.activeElement?.id==='library-search');
    assert.equal(await list.locator('.gameRow').count(),0);
    assert.equal(await search.inputValue(),'Practice');
    assert.equal(await season.inputValue(),'League');
    assert.equal(await tag.getAttribute('aria-pressed'),'true');
    await page.getByRole('button',{name:de?'Filter zurücksetzen':'Clear filters',exact:true}).click();
    await page.getByRole('button',{name:/Changed/}).click();
    await page.waitForURL(base+'/sessions/fixture-session?play=fixture-play-1');
    await page.getByRole('heading',{name:'Changed',exact:true}).waitFor();
    await page.getByRole('button',{name:actionName,exact:true}).first().click();
    assert.equal(await name.inputValue(),'Changed');
    assert.equal(await dialog.locator('.transferOpen').count(),Number(role==='manager'));
  }
});

test('session row edit is unavailable to players even with statistics access',async t=>{
  const {page,identity}=await fixture(t,true,'player');
  identity.can_edit_stats=true;
  await page.goto(base);
  const open=page.getByRole('button',{name:/Practice Fixture/});
  await open.waitFor();
  assert.equal(await page.locator('.gameRowEdit, .libraryTrash').count(),0);
  await open.click();
  await page.waitForURL(base+'/sessions/fixture-session?play=fixture-play-1');
  assert.equal(await page.getByRole('button',{name:'Edit session details'}).count(),0);
});

test('session row tracks align without clip totals across kinds, roles and screen sizes', async t => {
  for (const role of ['coach','player']) {
    const {page,games,films}=await fixture(t,true,role);
    const kinds=['training','other','match','scout','camp'];
    games[1].session_type='other';
    for (const kind of kinds.slice(2)) games.push({
      ...games[0],id:kind,session_type:kind,week:999,played_on:'2026-09-26',
      title:kind==='camp'?'LongName'.repeat(15):kind,
    });
    films[0].status='failed';
    films[1].status='processing';
    films[3].status='queued';
    await page.goto(base);
    const list=page.locator('.gameList');
    await list.getByRole('button',{name:/Practice Fixture/}).waitFor();
    for(const locale of ['en','de']){
      await page.locator('.localeSwitch select').selectOption(locale);
      const ungrouped=list.locator('.gameRow').filter({hasText:locale==='de'?'Nicht zugeordnete Uploads':'Ungrouped uploads'});
      await ungrouped.getByText(locale==='de'?'1 in Bearbeitung':'1 processing',{exact:true}).waitFor();
      assert.equal(await ungrouped.locator('.gameRowKind').count(),0);
      assert.equal(await list.locator('.gameRow').count(),kinds.length+1);
      assert.equal(await list.locator('.gameRowKind').count(),kinds.length);
      assert.equal(await list.locator('.gameRowEdit').count(),role==='coach'?kinds.length:0);
      assert.equal(await list.getByRole('button',{name:/\d+\s+clips?\b/i}).count(),0);
      assert.doesNotMatch(await list.innerText(),/\d+\s+clips?\b/i);
      for(const width of [1440,768,601,600,541,421,390,320]){
        await page.setViewportSize({width,height:800});
        const rows=await list.locator('.gameListEntry').evaluateAll(entries=>entries.map(entry=>{
          const main=entry.querySelector('.gameRow');
          const badge=main.querySelector('.gameRowKind');
          const edit=entry.querySelector('.gameRowEdit');
          const action=edit||main.querySelector('.gameRowEnd');
          const rect=main.getBoundingClientRect();
          const control=action.getBoundingClientRect();
          const title=main.querySelector('.gameRowTitle').getBoundingClientRect();
          const kind=badge?.getBoundingClientRect();
          const center=box=>box.top+box.height/2;
          return {
            title:title.x, action:control.x+control.width/2,
            touch:!edit||(control.width>=44&&control.height>=44&&rect.right<=control.left+1&&control.top>=rect.top&&control.bottom<=rect.bottom),
            fits:main.scrollWidth<=main.clientWidth+1&&(!badge||badge.scrollWidth<=badge.clientWidth+1),
            badge:kind&&[kind.x,kind.width],
            aligned:!kind||(Math.abs(center(kind)-center(control))<1&&Math.abs(center(kind)-center(rect))<1&&
              title.right<=kind.left&&kind.right<=control.left&&control.left-kind.right<=40),
          };
        }));
        const first=rows.find(row=>row.badge);
        for(const row of rows){
          const context=JSON.stringify({role,locale,width,row});
          assert.ok(row.fits&&row.aligned&&row.touch,context);
          assert.equal(row.title,first.title,context);
          assert.equal(row.action,first.action,context);
          if(row.badge) assert.deepEqual(row.badge,first.badge,context);
        }
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
    }
  }
});

test('session dialog closes with Escape and restores focus at narrow viewports', async t => {
  const { page } = await fixture(t);
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({width, height:800});
    if (width === 1440) await page.goto(base);
    const open = page.getByRole('button', {name:'New session', exact:true});
    await open.click();
    const dialog = page.getByRole('dialog', {name:'New session'});
    await dialog.waitFor();
    assert.equal(await dialog.evaluate(el => el.getBoundingClientRect().width <= innerWidth), true);
    assert.equal(await dialog.getByLabel('Notes (optional)').isVisible(), true);
    await page.keyboard.press('Escape');
    assert.equal(await dialog.count(), 0);
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-expanded') === 'false' && document.activeElement?.getAttribute('aria-label') === 'New session');
  }
});

test('session week is optional, validated, searchable in both languages and independent of the title', async t=>{
  const {page,games}=await fixture(t);
  games[1].week=30;
  const writes=[];
  await page.route('**/mock-api/api/games**',route=>{
    const req=route.request();
    if(req.method()==='GET') return route.fulfill({json:games});
    const body=req.postDataJSON();
    writes.push(body);
    if(req.method()==='POST') games.push({...body,id:'final',created_at:'2026-03-01'});
    else Object.assign(games.at(-1),body);
    return route.fulfill({json:games.at(-1)});
  });
  await page.goto(base);
  await page.getByRole('button',{name:'New session',exact:true}).click();
  const dialog=page.locator('.sessionDialog');
  const week=dialog.getByLabel('Week',{exact:true});
  const create=dialog.getByRole('button',{name:'Create session'});
  assert.equal(await week.inputValue(),'');
  assert.equal(await week.getAttribute('inputmode'),'numeric');
  await dialog.getByLabel('Home team').fill('SAI');
  await dialog.getByLabel('Away team').fill('PAN');
  for(const invalid of ['0','-1','1.5','1e2','1000','not a number']){
    await week.fill(invalid);
    await create.click();
    await dialog.getByRole('alert').getByText('Enter a whole week number from 1 to 999.').waitFor();
    assert.equal(await week.getAttribute('aria-invalid'),'true');
    assert.ok(await week.evaluate(el=>el===document.activeElement));
    assert.equal(writes.length,0);
  }
  await week.fill('3');
  await create.click();
  await page.waitForURL(base+'/sessions/final');
  assert.equal(writes[0].week,3);
  assert.equal(writes[0].title,'SAI vs PAN');
  await page.locator('.watchSessionSummary').getByText(/Week 3/).waitFor();
  await page.getByRole('button',{name:'← Library',exact:true}).click();
  const search=page.getByLabel('Search library');
  for(const query of ['Week 3','wOCHe 3']){
    await search.fill(query);
    assert.equal(await page.locator('.gameRow').count(),1);
    assert.match(await page.locator('.gameRow').textContent(),/SAI vs PAN.*Week 3/);
  }
  await page.getByRole('tab',{name:'Clips',exact:true}).click();
  await showLibraryPanel(page,'Filters','Sessions');
  const find=page.getByLabel('Find session');
  for(const query of ['Woche 3','week 3']){
    await find.fill(query);
    assert.equal(await page.getByRole('checkbox',{name:/Comparison Game/}).count(),0);
    assert.ok(await page.getByRole('checkbox',{name:/SAI vs PAN.*Week 3/}).isVisible());
  }
  await page.goto(base);
  await page.getByLabel('Language').selectOption('de');
  await page.getByLabel('Bibliothek durchsuchen').fill('Woche 3');
  await page.getByRole('button',{name:/SAI vs PAN.*Woche 3/}).click();
  await page.locator('.watchSessionSummary').getByText(/Woche 3/).waitFor();
  await page.getByRole('button',{name:'Einheit bearbeiten'}).first().click();
  const woche=dialog.getByLabel('Woche',{exact:true});
  assert.equal(await woche.inputValue(),'3');
  await woche.fill('1,5');
  const save=dialog.getByRole('button',{name:'Einheit speichern'});
  await save.click();
  await dialog.getByRole('alert').getByText('Bitte gib eine ganze Wochennummer von 1 bis 999 ein.').waitFor();
  assert.equal(writes.length,1);
  await woche.fill('');
  await save.click();
  await dialog.waitFor({state:'detached'});
  assert.equal(writes[1].week,null);
  assert.equal(writes[1].title,'SAI vs PAN');
  assert.doesNotMatch(await page.locator('.watchSessionSummary').textContent(),/Woche/);
});

test('session creation and editing preserve full payload and draft on save error', async t => {
  const { page } = await fixture(t);
  let saved;
  let fail = true;
  await page.route('**/mock-api/api/games**', async route => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: [
      {id:'fixture-session', title:'Practice Fixture', opponent:'', created_at:'2026-01-01', session_type:'training', season:'', event:'', participants:'', played_on:null, notes:'', tags:[]}
    ] });
    const body = request.postDataJSON();
    if (fail) { fail = false; return route.fulfill({status:500, json:{detail:'Save failed'}}); }
    saved = {...body, id:'saved', created_at:'2026-01-01'};
    return route.fulfill({json:saved});
  });
  await page.goto(base);
  await page.getByRole('button', {name:'New session', exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'New session'});
  await dialog.getByLabel('Home team').fill('SAI');
  await dialog.getByLabel('Away team').fill('PAN');
  await dialog.getByLabel('Session date').fill('2026-02-03');
  await dialog.getByRole('combobox',{name:'Season',exact:true}).fill('2026');
  await dialog.getByLabel('Tags', {exact:true}).fill('Youth');
  await dialog.getByLabel('Notes (optional)').fill('Private note');
  await dialog.getByRole('button', {name:'Create session'}).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await dialog.getByLabel('Home team').inputValue(), 'SAI');
  assert.equal(await dialog.getByLabel('Away team').inputValue(), 'PAN');
  assert.equal(await dialog.getByLabel('Tags', {exact:true}).inputValue(), 'Youth');
  await dialog.getByRole('button', {name:'Create session'}).click();
  await page.waitForURL(`${base}/sessions/saved`);
  assert.deepEqual({title:saved.title, season:saved.season, event:saved.event, participants:saved.participants, played_on:saved.played_on, tags:saved.tags, notes:saved.notes}, {title:'SAI vs PAN', season:'2026', event:'', participants:'', played_on:'2026-02-03', tags:['Youth'], notes:'Private note'});
  await page.getByRole('button', {name:'Edit session details'}).click();
  const edit = page.getByRole('dialog', {name:'Edit session'});
  assert.equal(await edit.getByRole('combobox',{name:'Season',exact:true}).inputValue(), '2026');
  assert.equal(await edit.getByLabel('Home team').inputValue(),'SAI');
  await edit.getByRole('button',{name:'Swap teams'}).click();
  await edit.getByRole('button',{name:'Save session'}).click();
  await edit.waitFor({state:'detached'});
  assert.equal(saved.title,'PAN vs SAI');
  await page.getByRole('button', {name:'Edit session details'}).click();
  await edit.getByRole('button', {name:'Cancel'}).click();
  assert.equal(await edit.count(), 0);
});

test('session form separates all five drafts and creates a named camp from ungrouped uploads', async t => {
  const { page, games } = await fixture(t);
  let saved;
  await page.route('**/mock-api/api/games', route => {
    if(route.request().method()==='GET') return route.fulfill({json:games});
    saved={...route.request().postDataJSON(),id:'camp',created_at:'2026-03-01'};
    games.push(saved);
    return route.fulfill({status:201,json:saved});
  });
  await page.goto(base);
  await page.locator('.organizePlays summary').click();
  await page.locator('.organizeList input').first().check();
  await page.getByRole('button',{name:'Create a new session'}).click();
  const dialog=page.locator('.sessionDialog');
  const kind=name=>dialog.locator('.sessionKind').filter({hasText:name}).click();
  const field=name=>dialog.getByLabel(name,{exact:true});
  for(const name of ['Home team','Away team']) assert.equal(await field(name).inputValue(),'');
  await field('Home team').fill('SAI');
  await field('Away team').fill('PAN');
  await field('Session date').fill('2026-06-02');
  await field('Week').fill('999');
  await field('Season').fill('Summer 2026');
  await field('Tags').fill('Youth, camp');
  await field('Notes (optional)').fill('Keep me');
  await kind('Training');
  await field('Training name').fill('Tuesday');
  await field('Training focus (optional)').fill('Blocking');
  await kind('Camp');
  await field('Camp name').fill('Spring camp');
  await field('Location (optional)').fill('Graz');
  await kind('Scout');
  for(const name of ['Home team','Away team']) assert.equal(await field(name).inputValue(),'');
  await field('Home team').fill('VIE');
  await kind('Other');
  await field('Session name').fill('Film study');
  await field('Event (optional)').fill('Review');
  await kind('Match');
  assert.equal(await field('Home team').inputValue(),'SAI');
  assert.equal(await field('Away team').inputValue(),'PAN');
  await kind('Training');
  assert.equal(await field('Training focus (optional)').inputValue(),'Blocking');
  await kind('Camp');
  await dialog.getByRole('button',{name:'Create session'}).click();
  await dialog.waitFor({state:'detached'});
  assert.equal(await page.getByLabel('Destination session').inputValue(),'camp');
  assert.ok(await page.locator('.organizeList input').first().isChecked());
  assert.deepEqual(saved,{title:'Spring camp',session_type:'camp',event:'Graz',home_team:'',away_team:'',opponent:'',participants:'',
    tags:['Youth','camp'],notes:'Keep me',season:'Summer 2026',week:999,played_on:'2026-06-02',id:'camp',created_at:'2026-03-01'});
});

test('session editing can correct or clear existing event and opponent without reintroducing participants',async t=>{
  for(const [locale,kind,width,height] of [['en','match',568,320],['de','scout',320,568]]){
    const {page,games}=await fixture(t,true,'manager');
    const de=locale==='de';
    Object.assign(games[0],{session_type:kind,title:'Original',event:'Cup',opponent:'Guest',participants:'Old names'});
    const writes=[];
    await page.route('**/mock-api/api/games/fixture-session',route=>{
      assert.equal(route.request().method(),'PUT');
      const body=route.request().postDataJSON();
      writes.push(body);
      return route.fulfill({json:Object.assign(games[0],body)});
    });
    await page.setViewportSize({width,height});
    await page.goto(base+'/sessions/fixture-session');
    if(de) await page.getByLabel('Language').selectOption('de');
    const dialog=page.locator('.sessionDialog');
    const edit=page.getByRole('button',{name:de?'Einheit bearbeiten':'Edit session details'}).first();
    const button=name=>dialog.getByRole('button',{name,exact:true});
    const more=button(de?'Weitere Angaben':'Additional details');
    const back=button(de?'Zurück zu den Einheitsdetails':'Back to session details');
    const save=button(de?'Einheit speichern':'Save session');
    const event=dialog.getByLabel(de?'Wettbewerb / Veranstaltung':'Competition / event',{exact:true});
    const opponent=dialog.getByLabel(de?'Gegner':'Opponent',{exact:true});
    await edit.click();
    const bounds=await dialog.boundingBox();
    await more.click();
    assert.deepEqual(await dialog.boundingBox(),bounds);
    assert.ok(await back.evaluate(el=>el===document.activeElement));
    assert.equal(await dialog.locator('[name=participants]').count(),0);
    assert.equal(await event.inputValue(),'Cup');
    assert.equal(await opponent.inputValue(),'Guest');
    await opponent.fill('Visitors');
    await button(de?'Verschieben oder kopieren':'Move or copy').click();
    await dialog.getByRole('alert').waitFor();
    assert.equal(writes.length,0);
    await event.fill('Final');
    await back.click();
    await page.waitForFunction(()=>document.activeElement?.classList.contains('sessionAdditionalTrigger'));
    await more.click();
    assert.equal(await opponent.inputValue(),'Visitors');
    assert.equal(await event.inputValue(),'Final');
    await save.click();
    await dialog.waitFor({state:'detached'});
    await edit.click();
    await more.click();
    await event.fill('');
    await opponent.fill('');
    await save.click();
    await dialog.waitFor({state:'detached'});
    assert.deepEqual(writes.map(r=>[r.session_type,r.title,r.participants,r.event,r.opponent]),[
      [kind,'Original','Old names','Final','Visitors'],[kind,'Original','Old names','',''],
    ]);
    await edit.click();
    assert.equal(await more.count(),0);
  }
});

test('session editing preserves legacy fields, custom titles and transfer guards', async t => {
  const {page,games}=await fixture(t,true,'manager');
  Object.assign(games[0],{title:'Week 1',session_type:'match',opponent:'Opp',participants:'A - B',event:'Cup',season:'League'});
  let writes=0;
  await page.route('**/mock-api/api/games/fixture-session',route=>{
    assert.equal(route.request().method(),'PUT');
    Object.assign(games[0],route.request().postDataJSON());
    writes++;
    return route.fulfill({json:games[0]});
  });
  await page.goto(base+'/sessions/fixture-session');
  const edit=page.getByRole('button',{name:'Edit session details'});
  const dialog=page.locator('.sessionDialog');
  const field=name=>dialog.getByLabel(name,{exact:true});
  const save=async()=>{
    await dialog.getByRole('button',{name:'Save session'}).click();
    await dialog.waitFor({state:'detached'});
  };
  await edit.click();
  assert.equal(await dialog.locator('input[name=participants], input[name=opponent], input[name=event]').count(),0);
  await field('Notes (optional)').fill('Added note');
  await save();
  assert.equal(writes,1);
  assert.deepEqual([games[0].title,games[0].event,games[0].participants,games[0].opponent,games[0].notes],['Week 1','Cup','A - B','Opp','Added note']);
  await edit.click();
  await field('Home team').fill('SAI');
  await field('Away team').fill('PAN');
  await dialog.getByRole('button',{name:'Move or copy'}).click();
  await dialog.getByRole('alert').getByText('Save your session changes before moving or copying.').waitFor();
  await save();
  assert.equal(games[0].title,'Week 1');
  await edit.click();
  await dialog.getByRole('button',{name:'Swap teams'}).click();
  await save();
  assert.deepEqual([games[0].title,games[0].home_team,games[0].away_team],['Week 1','PAN','SAI']);
  await edit.click();
  await dialog.locator('.sessionKind').filter({hasText:'Training'}).click();
  await field('Training name').fill('Practice');
  assert.equal(await page.getByRole('alertdialog').count(),0);
  await dialog.getByRole('button',{name:'Save session'}).click();
  assert.match(await answerConfirmation(page,'Change session kind',false),/PAN vs SAI/);
  assert.equal(writes,3);
  assert.equal(await field('Training name').inputValue(),'Practice');
  await dialog.getByRole('button',{name:'Save session'}).click();
  await answerConfirmation(page,'Change session kind');
  await dialog.waitFor({state:'detached'});
  assert.equal(writes,4);
  assert.deepEqual([games[0].title,games[0].home_team,games[0].away_team],['Practice','','']);
  assert.deepEqual([games[0].event,games[0].participants,games[0].opponent],['Cup','A - B','Opp']);
});

test('session editing preserves stored legacy metadata across kind changes', async t=>{
  const {page,games}=await fixture(t);
  Object.assign(games[0],{title:'Week 1',session_type:'match',opponent:'Opp',participants:'A - B',event:'Cup'});
  const writes=[];
  await page.route('**/mock-api/api/games/fixture-session',route=>{
    const body=route.request().postDataJSON();
    writes.push(body);
    return route.fulfill({json:Object.assign(games[0],body)});
  });
  await page.goto(base+'/sessions/fixture-session');
  const dialog=page.locator('.sessionDialog');
  const edit=page.getByRole('button',{name:'Edit session details'});
  const save=dialog.getByRole('button',{name:'Save session'});
  await edit.click();
  await dialog.locator('.sessionKind').filter({hasText:'Training'}).click();
  assert.equal(await page.getByRole('alertdialog').count(),0);
  await dialog.getByLabel('Training name').fill('Training');
  assert.equal(await dialog.getByLabel('Training focus').inputValue(),'Cup');
  await save.click();
  await dialog.waitFor({state:'detached'});
  assert.equal(writes.length,1);
  assert.deepEqual([writes[0].event,writes[0].participants,writes[0].opponent],['Cup','A - B','Opp']);
  await edit.click();
  await dialog.locator('.sessionKind').filter({hasText:'Camp'}).click();
  await dialog.getByLabel('Camp name').fill('Summer camp');
  await dialog.getByLabel('Location').fill('Graz');
  await save.click();
  assert.match(await answerConfirmation(page,'Change session kind',false),/Cup/);
  assert.equal(writes.length,1);
  assert.equal(await dialog.getByLabel('Location').inputValue(),'Graz');
  await save.click();
  await answerConfirmation(page,'Change session kind');
  await dialog.waitFor({state:'detached'});
  assert.deepEqual([writes[1].event,writes[1].participants,writes[1].opponent],['Graz','A - B','Opp']);
});

test('season choices skip removal buttons on Tab and reserve Delete for an explicit arrow selection', async t=>{
  const {page}=await fixture(t);
  const items=Array.from({length:17},(_,index)=>({id:String(index),field:'season',value:'Season '+String(index).padStart(2,'0')}));
  const removed=[];
  await page.route('**/mock-api/api/playbook-options**',route=>{
    const req=route.request();
    if(req.method()==='GET') return route.fulfill({json:items});
    assert.equal(req.method(),'DELETE');
    removed.push(req.url().split('/').pop());
    return route.fulfill({status:204});
  });
  await page.goto(base);
  await page.getByRole('button',{name:'New session',exact:true}).click();
  const dialog=page.locator('.sessionDialog');
  const season=dialog.getByRole('combobox',{name:'Season',exact:true});
  await season.focus();
  await dialog.getByRole('option',{name:'Season 16'}).waitFor();
  await season.press('Tab');
  assert.ok(await dialog.getByLabel('Session date').evaluate(el=>el===document.activeElement));
  await season.fill('Season 00');
  await season.press('Home');
  await season.press('Delete');
  assert.equal(await season.inputValue(),'eason 00');
  assert.equal(await page.getByRole('alertdialog').count(),0);
  await season.fill('');
  await season.press('ArrowDown');
  await season.press('ArrowDown');
  await season.press('Delete');
  assert.match(await answerConfirmation(page,'Delete',false),/Season 01/);
  assert.deepEqual(removed,[]);
  await season.press('ArrowDown');
  await season.press('Delete');
  assert.match(await answerConfirmation(page,'Delete'),/Season 00/);
  await dialog.getByText('Season removed',{exact:true}).waitFor();
  assert.deepEqual(removed,['0']);
  assert.ok(await season.evaluate(el=>el===document.activeElement));
});

test('season choices support exact typed Enter, delayed loading, selection, deletion and recovery', async t => {
  const {page,identity}=await fixture(t);
  identity.memberships=[{team_id:identity.team_id,team_name:identity.team_name,role:identity.role}];
  const items=[{id:'original',field:'season',value:'FLAM 26/27'}];
  let failDelete=true, firstLoad=true, releaseLoad, releaseSave;
  const delayedLoad=new Promise(resolve=>{releaseLoad=resolve;});
  const delayedSave=new Promise(resolve=>{releaseSave=resolve;});
  await page.route('**/mock-api/api/playbook-options**',async route=>{
    const req=route.request();
    assert.equal(req.headers()['x-filmhub-team'],identity.team_id);
    if(req.method()==='GET'){
      assert.equal(new URL(req.url()).searchParams.get('field'),'season');
      const snapshot=[...items];
      if(firstLoad){firstLoad=false;await delayedLoad;}
      return route.fulfill({json:snapshot});
    }
    if(req.method()==='POST'){
      const body=req.postDataJSON();
      assert.equal(body.field,'season');
      const saved={...body,id:'saved-'+items.length};
      items.push(saved);
      if(body.value==='Second') await delayedSave;
      return route.fulfill({json:saved});
    }
    assert.equal(req.method(),'DELETE');
    if(failDelete){failDelete=false;return route.fulfill({status:500,json:{detail:'Deletion failed'}});}
    const index=items.findIndex(i=>req.url().endsWith('/'+i.id));
    assert.notEqual(index,-1);
    items.splice(index,1);
    return route.fulfill({status:204});
  });
  await page.goto(base);
  const open=page.getByRole('button',{name:'New session',exact:true});
  await open.click();
  const dialog=page.locator('.sessionDialog');
  const season=dialog.getByRole('combobox',{name:'Season',exact:true});
  const option=value=>dialog.getByRole('option',{name:value,exact:true});
  const button=name=>dialog.getByRole('button',{name,exact:true});
  await season.fill('Extra');
  await season.press('Enter');
  await dialog.getByText('Season saved',{exact:true}).waitFor();
  releaseLoad();
  await season.click();
  await option('FLAM 26/27').waitFor();
  await option('Extra').waitFor();
  await season.press('Escape');
  assert.equal(await dialog.count(),1);
  assert.equal(await season.getAttribute('aria-expanded'),'false');
  await season.fill('FLAM 26');
  await season.press('Enter');
  await dialog.getByText('Season saved',{exact:true}).waitFor();
  assert.deepEqual(items.map(i=>i.value),['FLAM 26/27','Extra','FLAM 26']);
  await button('Cancel').click();
  await open.click();
  await button('Show Season choices').click();
  await option('FLAM 26/27').click();
  assert.equal(await season.inputValue(),'FLAM 26/27');
  const remove=async accept=>{
    await season.click();
    await button('Delete FLAM 26/27').click();
    assert.match(await answerConfirmation(page,'Delete',accept),/Existing sessions will not change/);
  };
  await remove(false); assert.equal(items.length,3);
  await remove(true); await dialog.getByRole('alert').getByText('Deletion failed').waitFor();
  assert.equal(await season.inputValue(),'FLAM 26/27');
  await remove(true); await dialog.getByText('Season removed',{exact:true}).waitFor();
  assert.equal(await season.inputValue(),'');
  await season.click();
  assert.equal(await option('FLAM 26/27').count(),0);
  await season.fill('Second');
  await season.press('Enter');
  await season.fill('Newer draft');
  releaseSave();
  await page.waitForFunction(()=>!document.querySelector('.sessionDialog button[type=submit]').disabled);
  assert.equal(await season.inputValue(),'Newer draft');
  assert.equal(await dialog.getByText('Season saved',{exact:true}).count(),0);
});

test('session transfer protects unsaved work, confirms the correct team and keeps copies independent', async t=>{
  const {page,identity,films,games}=await fixture(t,true,'manager');
  const dialog=page.locator('.sessionDialog');
  const button=name=>dialog.getByRole('button',{name,exact:true});
  const edit=page.getByRole('button',{name:'Edit session details'});
  const writes=[];
  const path='**/mock-api/api/games/fixture-session/';
  await page.route(path+'transfer-targets',route=>route.fulfill({json:[{id:'women',name:'Damen'}]}));
  await page.route(path+'transfer',route=>{
    const req=route.request(),body=req.postDataJSON();
    assert.equal(req.method(),'POST');
    assert.equal(req.headers()['x-filmhub-team'],identity.team_id);
    assert.deepEqual(body,{destination_team_id:'women',action:writes.length?'move':'copy'});
    writes.push(body.action);
    if(body.action==='move'){
      games.splice(0,1);
      films.splice(0,3);
    }
    return route.fulfill({json:{action:body.action,id:body.action==='move'?'fixture-session':'new-id',team_id:'women'}});
  });
  const team={team_id:identity.team_id,team_name:identity.team_name,role:'manager',organization_id:'club',organization_name:'Saints'};
  Object.assign(identity,{memberships:[team]});
  await page.goto(base+'/sessions/fixture-session');
  await edit.click();
  const title=dialog.locator('input[name=title]');
  await title.fill('Unsaved edit');
  await button('Move or copy').click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await title.inputValue(),'Unsaved edit');
  await title.fill('Practice Fixture');
  await dialog.getByLabel('Week',{exact:true}).fill('1');
  await button('Move or copy').click();
  await dialog.getByRole('alert').getByText('Save your session changes before moving or copying.').waitFor();
  await dialog.getByLabel('Week',{exact:true}).fill('');
  await button('Move or copy').click();
  const target=dialog.getByLabel('Destination team');
  await target.waitFor();
  assert.ok(await button('Move session').isDisabled());
  await target.selectOption('women');
  await button('Move session').click();
  assert.match(await answerConfirmation(page,'Move session',false),/Harriers → Damen[\s\S]*Practice Fixture[\s\S]*lose access/);
  assert.deepEqual(writes,[]);
  await button('Copy').click();
  await button('Copy session').click();
  await answerConfirmation(page,'Copy session');
  await page.getByRole('status').filter({hasText:'Session copied · Damen'}).waitFor();
  assert.ok(page.url().includes('/sessions/fixture-session'));
  await edit.click();
  await button('Move or copy').click();
  await target.selectOption('women');
  await button('Move session').click();
  await answerConfirmation(page,'Move session');
  await page.waitForURL(base+'/');
  await page.getByRole('status').filter({hasText:'Session moved · Damen'}).waitFor();
  assert.deepEqual(writes,['copy','move']);
  assert.equal(await page.locator('.gameRow').filter({hasText:'Practice Fixture'}).count(),0);
  assert.ok(await page.locator('.gameRow').filter({hasText:'Comparison Game'}).isVisible());
});

test('session transfer recovers from missing destinations and respects team authority on narrow screens', async t=>{
  const {page,identity}=await fixture(t);
  const edit=page.getByRole('button',{name:'Edit session details'});
  const dialog=page.locator('.sessionDialog');
  await page.goto(base+'/sessions/fixture-session');
  await edit.click();
  assert.equal(await dialog.locator('.transferOpen').count(),0);
  await page.keyboard.press('Escape');
  Object.assign(identity,{is_maintainer:true});
  let attempts=0;
  await page.route('**/mock-api/api/games/fixture-session/transfer-targets',route=>{
    attempts++;
    return route.fulfill({json:attempts===1?[{id:'women',name:'Very long team name '.repeat(6)}]:[]});
  });
  await page.route('**/mock-api/api/games/fixture-session/transfer',r=>r.fulfill({status:404,json:{detail:'Destination team not found.'}}));
  await page.reload();
  await edit.waitFor();
  await page.setViewportSize({width:320,height:680});
  await page.locator('.localeSwitch select').selectOption('de');
  await page.getByRole('button',{name:'Einheit bearbeiten',exact:true}).first().click();
  await dialog.locator('.transferOpen').click();
  await dialog.getByLabel('Zielteam').selectOption('women');
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth));
  await dialog.getByRole('button',{name:'Einheit verschieben'}).click();
  await answerConfirmation(page,'Einheit verschieben');
  await dialog.getByRole('alert').waitFor();
  assert.equal(await dialog.locator('.transferSubmit').count(),0);
  await dialog.getByRole('button',{name:'Erneut versuchen'}).click();
  await dialog.getByText('In diesem Verein stehen dir keine weiteren Teams zur Verfügung.').waitFor();
  await dialog.locator('.transferBack').click();
  assert.equal(await dialog.locator('input[name=title]').inputValue(),'Practice Fixture');
});

test('session dialog keeps all common controls fixed across five kinds and responsive layouts', async t => {
  const { page } = await fixture(t);
  await page.goto(base);
  for (const locale of ['en', 'de']) {
    await page.getByLabel(/^(Language|Sprache)$/).selectOption(locale);
    for (const [width, height] of [[1440,900], [768,620], [390,844], [320,568], [844,390]]) {
      await page.setViewportSize({width,height});
      await page.getByRole('button', {name: locale === 'en' ? 'New session' : 'Neue Einheit', exact:true}).click();
      const dialog = page.locator('.sessionDialog');
      const geometry = () => dialog.evaluate(el => {
        const box = target => {
          const r = target.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height];
        };
        const content = el.querySelector('.sessionFormScroll');
        return {
          outer:box(el),header:box(el.querySelector('header')),footer:box(el.querySelector('footer')),
          kinds:box(el.querySelector('.sessionKindTiles')), season:box(el.querySelector('input[name=season]')),
          date:box(el.querySelector('input[type=date]')), week:box(el.querySelector('input[name=week]')), tags:box(el.querySelector('.sessionTagsField input')),
          notes:box(el.querySelector('textarea')),
          overflow:el.scrollWidth>el.clientWidth+1 || el.scrollHeight>el.clientHeight+1 || content.scrollWidth>content.clientWidth+1,
          scrolls:content.scrollHeight>content.clientHeight+1,
        };
      });
      const initial=await geometry();
      assert.equal(initial.overflow,false);
      assert.ok(initial.outer[0]>=0 && initial.outer[0]+initial.outer[2]<=width && initial.outer[1]+initial.outer[3]<=height);
      assert.equal(initial.scrolls,false,locale+' '+width+' '+height);
      assert.equal(await dialog.locator('.trashSession').count(),0);
      assert.equal(initial.date[1],initial.week[1]);
      assert.equal(initial.date[3],initial.week[3]);
      assert.ok(initial.week[0]>=initial.date[0]+initial.date[2] && initial.week[2]>=80);
      if (width===1440) {
        assert.equal(initial.date[1],initial.season[1]);
        assert.equal(initial.notes[1],initial.tags[1]);
        assert.ok(initial.date[0]>initial.season[0] && initial.notes[0]>initial.tags[0]);
      } else if (width<=390) {
        assert.ok(initial.season[1]<initial.date[1]);
        if (height>=800) assert.ok(initial.date[1]<initial.tags[1] && initial.tags[1]<initial.notes[1]);
        else assert.ok(await dialog.locator('.sessionSections').isVisible());
      }
      for(const type of ['training','camp','scout','other','match']) {
        await dialog.locator('.sessionKind').filter({has:page.locator('input[value='+type+']')}).click();
        assert.deepEqual(await geometry(),initial,locale+' '+width+' '+type+' immediate');
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.deepEqual(await geometry(),initial,locale+' '+width+' '+type+' settled');
      }
      if (await dialog.locator('.sessionSections').isVisible()) await dialog.locator('.sessionSections button').last().click();
      const tag=dialog.locator('.sessionTagsField input');
      await tag.fill('Youth'); await tag.press('Enter');
      await dialog.locator('.sessionTag').waitFor();
      const tagged=await geometry();
      assert.equal(tagged.overflow,false);
      assert.equal(tagged.scrolls,false);
      if (width<=390) assert.ok(tagged.tags[1]<tagged.notes[1]);
      assert.ok(await dialog.locator('textarea').isVisible());
      assert.deepEqual(tagged.footer,initial.footer);
      assert.deepEqual(tagged.outer,initial.outer);
      await page.keyboard.press('Escape');
    }
  }
});

test('session dialog keyboard order follows visible fields and German validation is localized', async t => {
  const { page } = await fixture(t);
  await page.setViewportSize({width:390, height:800});
  await page.goto(base);
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.getByRole('button', {name:'Neue Einheit', exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'Neue Einheit'});
  const season = dialog.getByRole('combobox', {name:'Saison',exact:true});
  await season.focus();
  await page.keyboard.press('Tab');
  assert.equal(await dialog.getByLabel('Datum der Einheit').evaluate(el => el === document.activeElement), true);
  await dialog.getByLabel('Woche',{exact:true}).focus();
  for (const name of ['Heimteam','Teams tauschen','Gastteam','Eigener Titel (optional)']) {
    await page.keyboard.press('Tab');
    assert.equal(await dialog.getByLabel(name).evaluate(el => el === document.activeElement),true);
  }
  await dialog.getByLabel('Gastteam').fill('   ');
  await dialog.getByRole('button', {name:'Einheit erstellen'}).click();
  await dialog.getByRole('alert').getByText('Bitte gib beide Teamnamen ein.').waitFor();
  await dialog.locator('.sessionKind').filter({hasText:'Training'}).click();
  await dialog.getByLabel('Trainingsname').fill('   ');
  await dialog.getByRole('button', {name:'Einheit erstellen'}).click();
  await dialog.getByRole('alert').getByText('Bitte gib einen Namen für die Einheit ein.').waitFor();
  await dialog.getByRole('button', {name:'Schließen'}).click();
  await page.locator('.organizePlays summary').click();
  await page.getByRole('button', {name:'Neue Einheit erstellen'}).click();
  await page.getByRole('dialog', {name:'Neue Einheit'}).waitFor();
  assert.equal(await dialog.getByLabel('Heimteam').inputValue(),'');
});

async function recordFixtureVideo(page, width = 64, height = 64) {
  return page.evaluate(async ({width, height}) => {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const stream = canvas.captureStream(10), chunks = [];
    const recorder = new MediaRecorder(stream, {mimeType:'video/webm;codecs=vp8'});
    recorder.ondataavailable = event => chunks.push(event.data);
    const stopped = new Promise(resolve => recorder.onstop = resolve);
    recorder.start();
    for (let i=0; i<6; i++) {
      canvas.getContext('2d').fillStyle = i % 2 ? 'blue' : 'green';
      canvas.getContext('2d').fillRect(0,0,width,height);
      await new Promise(resolve => setTimeout(resolve,100));
    }
    recorder.stop(); await stopped; stream.getTracks().forEach(track => track.stop());
    const buffer = new Uint8Array(await new Blob(chunks, {type:'video/webm'}).arrayBuffer());
    return Array.from(buffer);
  }, {width, height});
}

test('all plays reports unavailable and HTTP media errors and recovers with actual WebM playback', async t => {
  const { page, films } = await fixture(t);
  films[0].status = 'failed';
  await page.goto(base);
  const bytes = await recordFixtureVideo(page);
  await page.route('**/mock-api/api/films/*/video', route => {
    if (route.request().url().includes('fixture-play-2')) return route.fulfill({status:409, body:'Not ready'});
    return route.fulfill({status:200, contentType:'video/webm', body:Buffer.from(bytes)});
  });
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  const library = page.locator('.allPlays');
  await library.getByRole('button', {name:/First play Practice Fixture/}).click();
  await library.getByRole('status').getByText('Preview unavailable.').waitFor();
  assert.equal(await library.locator('.shortcutHelp').count(), 0);
  assert.equal(await library.locator('video').count(), 0);
  await library.getByRole('button', {name:/Second play/}).click();
  await library.getByRole('status').getByText('Preview unavailable.').waitFor();
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await library.getByRole('status').getByText('Vorschau nicht verfügbar.').waitFor();
  await library.getByRole('button', {name:/Third play/}).click();
  const video = library.locator('video');
  await video.waitFor();
  await page.waitForFunction(() => document.querySelector('.allPlaysViewer video')?.readyState >= 2);
  await video.evaluate(video => video.play());
  await page.waitForFunction(() => document.querySelector('.allPlaysViewer video')?.currentTime > 0);
  await video.evaluate(v => v.pause());
  assert.equal(await library.getByText('Vorschau nicht verfügbar.').count(), 0);
  await library.getByRole('button', {name:'Tastenkombinationen'}).click();
  const panel = library.getByRole('region', {name:'Tastenkombinationen'});
  await panel.getByText('Wiedergabe / Pause').waitFor();
  assert.equal(await panel.locator('kbd').count(), 8);
  await panel.getByText('Strg + ← / →').waitFor();
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
});

test('Clips keyboard seeks use quarter-second steps or half a second with Ctrl', async t => {
  const { page } = await fixture(t);
  // Keep the mock clock independent of real WebM metadata, playback and ended events.
  let releaseMedia;
  const heldMedia = new Promise(resolve => { releaseMedia = resolve; });
  t.after(() => releaseMedia());
  await page.route('**/mock-api/api/films/*/video', async route => {
    await heldMedia;
    await route.fulfill({status:204});
  });
  await page.goto(base);
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  const viewer = page.locator('.allPlaysViewer');
  const video = viewer.locator('video');
  await mockDrawingVideo(page, 3);
  await viewer.locator('input[type=range][max="30"]:enabled').waitFor();
  const help = viewer.locator('.shortcutHelp');
  await help.press('Enter');
  await viewer.locator('.shortcutPanel:focus').waitFor();
  await page.keyboard.press('Escape');
  await viewer.locator('.shortcutHelp:focus').waitFor();
  await help.blur();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await video.evaluate(v => v.currentTime), 2.75);
  await page.keyboard.press('Control+ArrowRight');
  assert.equal(await video.evaluate(v => v.currentTime), 3.25);
});

test('all plays viewer advances across filtered sessions and respects boundaries and filter changes', async t => {
  const { page } = await fixture(t);
  await page.goto(base);
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 64;
    const stream = canvas.captureStream(10), chunks = [];
    const recorder = new MediaRecorder(stream, {mimeType:'video/webm;codecs=vp8'});
    recorder.ondataavailable = event => chunks.push(event.data);
    const stopped = new Promise(resolve => recorder.onstop = resolve);
    recorder.start();
    for (let i=0; i<10; i++) {
      canvas.getContext('2d').fillStyle = i % 2 ? 'blue' : 'green';
      canvas.getContext('2d').fillRect(0,0,64,64);
      await new Promise(resolve => setTimeout(resolve,100));
    }
    recorder.stop(); await stopped; stream.getTracks().forEach(track => track.stop());
    return Array.from(new Uint8Array(await new Blob(chunks, {type:'video/webm'}).arrayBuffer()));
  });
  const requested = [];
  await page.route('**/mock-api/api/films/*/video', route => {
    requested.push(route.request().url());
    return route.fulfill({status:200, contentType:'video/webm', body:Buffer.from(bytes)});
  });
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  const library = page.locator('.allPlays');
  await library.getByLabel('Search plays').fill('First');
  const first = library.getByRole('button', {name:/First play.*Practice Fixture/});
  const second = library.getByRole('button', {name:/First play.*Comparison Game/});
  await first.click();
  const viewer = library.getByRole('region', {name:'Selected play'});
  await page.waitForFunction(() => document.querySelector('.allPlaysViewer video')?.readyState >= 2);
  assert.equal(await viewer.getByRole('button', {name:'Previous play'}).isDisabled(), true);
  const originalVideo = await viewer.locator('video').elementHandle();
  await showLibraryPanel(page, 'Filters', 'Sessions');
  await showLibraryPanel(page, 'Filter presets');
  await page.keyboard.press('Escape');
  assert.ok(await originalVideo.evaluate(video => video === document.querySelector('.allPlaysViewer video') && video.readyState >= 2));
  await viewer.getByRole('button', {name:'Play', exact:true}).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.allPlaysList button')].some(button => button.getAttribute('aria-current') === 'true' && button.textContent.includes('Comparison Game')));
  assert.equal(await second.getAttribute('aria-current'), 'true');
  assert.equal(await viewer.getByRole('button', {name:'Next play'}).isDisabled(), true);
  await page.waitForFunction(() => document.querySelector('.allPlaysViewer video')?.ended === true);
  assert.equal(await second.getAttribute('aria-current'), 'true');
  assert.ok(requested.some(url => url.includes('/fixture-play-1/video')));
  assert.ok(requested.some(url => url.includes('/compare-1/video')));
  assert.equal(await library.locator('video').count(), 1);
  await page.keyboard.press('ArrowDown');
  assert.equal(await second.getAttribute('aria-current'), 'true');
  await page.keyboard.press('ArrowUp');
  assert.equal(await first.getAttribute('aria-current'), 'true');
  await page.keyboard.press('ArrowDown');
  assert.equal(await second.getAttribute('aria-current'), 'true');
  await viewer.getByRole('button', {name:'Previous play'}).click();
  assert.equal(await first.getAttribute('aria-current'), 'true');
  await library.getByLabel('Search plays').fill('Second');
  await library.getByRole('button', {name:/Second play/}).waitFor();
  assert.equal(await library.getByRole('button', {name:/Second play/}).getAttribute('aria-current'), 'true');
  assert.equal(await library.locator('video').count(), 1);
  assert.match(await library.locator('video').getAttribute('src'), /fixture-play-2\/video$/);
  assert.equal(await library.locator('video').evaluate(video => video.paused), true);
  for (const width of [1440,768,390,320]) {
    await page.setViewportSize({width,height:800});
    const rects = await library.evaluate(el => {
      const a=el.querySelector('.allPlaysViewer').getBoundingClientRect();
      const b=el.querySelector('.allPlaysList').getBoundingClientRect();
      return {ax:a.x, ay:a.y, right:a.right, bx:b.x, by:b.y};
    });
    if (width === 1440) assert.ok(rects.bx >= rects.right);
    else assert.ok(rects.by > rects.ay);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await library.getByRole('region', {name:'Ausgewählter Spielzug'}).getByRole('button', {name:'Nächster Spielzug'}).waitFor();
  await library.getByRole('button', {name:/Second play/}).waitFor();
});

test('all plays long unbroken titles stay inside playlist and unavailable viewer panes', async t => {
  const { page, films } = await fixture(t);
  const title = 'X'.repeat(120);
  films[0].title = title;
  films[0].status = 'failed';
  const playableTitle = 'Y'.repeat(120);
  films[1].title = playableTitle;
  let releaseMedia;
  const heldMedia = new Promise(resolve => { releaseMedia = resolve; });
  t.after(() => releaseMedia());
  await page.route('**/mock-api/api/films/fixture-play-2/video', async route => {
    await heldMedia;
    await route.fulfill({status:204});
  });
  await page.goto(base);
  await page.getByRole('tab', {name:'Clips', exact:true}).click();
  const library = page.locator('.allPlays');
  const row = library.getByRole('button', {name:new RegExp(title)});
  await row.click();
  assert.ok((await row.getAttribute('aria-current')) === 'true');
  assert.ok((await row.innerText()).includes(title));
  const viewer = library.getByRole('region', {name:'Selected play'});
  await viewer.getByText('Preview unavailable.').waitFor();
  for (const width of [1440,390,320]) {
    await page.setViewportSize({width,height:800});
    const measurements = await library.evaluate(el => {
      const box = element => {
        const rect = element.getBoundingClientRect();
        return {left:rect.left, right:rect.right, top:rect.top, bottom:rect.bottom, width:element.clientWidth, scroll:element.scrollWidth};
      };
      return {
        list:box(el.querySelector('.allPlaysList')),
        row:box(el.querySelector('.allPlaysList button[aria-current="true"]')),
        viewer:box(el.querySelector('.allPlaysViewer')),
        title:box(el.querySelector('.allPlaysHeader h3')),
        status:box(el.querySelector('.allPlaysUnavailable [role=status]')),
        previous:box(el.querySelector('.allPlaysTransport button:first-child')),
        next:box(el.querySelector('.allPlaysTransport button:last-child')),
      };
    });
    for (const name of ['list','row','viewer']) assert.ok(measurements[name].scroll <= measurements[name].width + 1, `${width}: ${name} overflows`);
    for (const name of ['title','status','previous','next']) {
      assert.ok(measurements[name].left >= measurements.viewer.left - 1 && measurements[name].right <= measurements.viewer.right + 1, `${width}: ${name} clipped`);
      assert.ok(measurements[name].top >= measurements.viewer.top && measurements[name].bottom <= measurements.viewer.bottom, `${width}: ${name} outside viewer`);
    }
    assert.equal(await viewer.getByRole('status').isVisible(), true);
    assert.equal(await viewer.getByRole('button', {name:'Next play'}).isVisible(), true);
  }
  await library.getByRole('button', {name:new RegExp(playableTitle)}).click();
  for (const width of [1440,390,320]) {
    await page.setViewportSize({width,height:800});
    const geometry = await viewer.evaluate(el => {
      const title = el.querySelector('h3');
      const parent = el.getBoundingClientRect(), bounds = title.getBoundingClientRect();
      return {scroll:el.scrollWidth, width:el.clientWidth, left:bounds.left-parent.left, right:bounds.right-parent.right, text:title.textContent};
    });
    assert.equal(geometry.text, 'Practice Fixture · ' + playableTitle);
    assert.ok(geometry.scroll <= geometry.width + 1 && geometry.left >= -1 && geometry.right <= 1, `${width}: playable title clipped`);
  }
  releaseMedia();
});

test('session uploads retry against the chosen session and Manage videos only manages existing clips', async t => {
  const { page, films } = await fixture(t);
  let uploadAttempts = 0, uploadedBody = '', patchFail = true, orderBody;
  await page.route('**/mock-api/api/films', async route => {
    if (route.request().method() === 'GET') return route.fulfill({json:films});
    uploadAttempts++;
    uploadedBody = route.request().postData();
    if (uploadAttempts === 1) return route.fulfill({status:500, json:{detail:'Upload fixture failed'}});
    const film = {...films[0], id:'uploaded-video', title:'new-video', game_id:'comparison', position:5};
    films.push(film);
    return route.fulfill({status:201, json:film});
  });
  await page.route('**/mock-api/api/plays/order', route => {
    orderBody = route.request().postDataJSON();
    const ordered = orderBody.film_ids.map((id, index) => {
      const film = films.find(item => item.id === id);
      film.position = index + 1;
      return film;
    });
    return route.fulfill({json:ordered});
  });
  await page.route('**/mock-api/api/films/fixture-play-1', route => {
    if (route.request().method() === 'DELETE') {
      films[0].status = 'deleting';
      return route.fulfill({json:films[0]});
    }
    if (route.request().method() !== 'PATCH') return route.fallback();
    if (patchFail) { patchFail = false; return route.fulfill({status:500, json:{detail:'Edit fixture failed'}}); }
    Object.assign(films[0], route.request().postDataJSON());
    return route.fulfill({json:films[0]});
  });
  await page.route('**/mock-api/api/films/fixture-play-1/game', route => {
    Object.assign(films[0], {game_id:route.request().postDataJSON().game_id});
    return route.fulfill({json:films[0]});
  });
  await page.goto(base);
  await page.getByRole('button', {name:/Comparison Game/}).click();
  await page.getByRole('button', {name:'Add clips',exact:true}).click();
  const session = page.locator('#add-plays-panel');
  await session.locator('input[type=file]').setInputFiles({name:'new-video.webm', mimeType:'video/webm', buffer:Buffer.from('fixture')});
  await session.getByRole('button', {name:'Upload 1 clip'}).click();
  await session.getByRole('alert').getByText('Upload fixture failed').waitFor();
  await session.getByRole('button', {name:'Retry new-video.webm'}).click();
  await session.getByText('1 uploaded.', {exact:true}).waitFor();
  await page.getByRole('button', {name:'← Library'}).click();
  await page.getByRole('tab', {name:'Manage videos'}).click();
  const manager = page.getByRole('region', {name:'Video management'});
  await manager.getByRole('button', {name:'Video actions: First play · Practice Fixture'}).waitFor();
  assert.equal(await manager.locator('input[type=file], .uploadQueue').count(), 0);
  assert.equal(await manager.getByText('Upload videos').count(), 0);
  assert.equal(await manager.getByLabel('Upload destination').count(), 0);
  await manager.getByText('new-video', {exact:true}).waitFor();
  assert.match(uploadedBody, /name="game_id"\r\n\r\ncomparison/);
  await manager.getByRole('button', {name:'Video actions: First play · Practice Fixture'}).click();
  let dialog = page.locator('.clipActionsDialog');
  await dialog.getByLabel('Clip name').fill('Renamed play');
  await dialog.getByRole('button', {name:'Rename clip'}).click();
  await dialog.getByRole('alert').getByText('Edit fixture failed').waitFor();
  assert.equal(await dialog.getByLabel('Clip name').inputValue(), 'Renamed play');
  await dialog.getByRole('button', {name:'Rename clip'}).click();
  await manager.getByText('Renamed play', {exact:true}).waitFor();
  await manager.getByRole('button', {name:'Video actions: Renamed play · Practice Fixture'}).click();
  dialog = page.locator('.clipActionsDialog');
  await dialog.getByLabel('Play tags (comma separated)').fill('Youth, Review');
  await dialog.getByRole('button', {name:'Save tags'}).click();
  assert.deepEqual(films[0].tags, ['Youth','Review']);
  await manager.getByRole('button', {name:'Video actions: Renamed play · Practice Fixture'}).click();
  await dialog.getByRole('button', {name:'Later',exact:true}).click();
  assert.equal(orderBody.game_id, 'fixture-session');
  assert.equal(orderBody.film_ids.length, 3);
  await manager.getByRole('button', {name:'Video actions: Renamed play · Practice Fixture'}).click();
  await dialog.getByLabel('Destination game').selectOption('comparison');
  await dialog.getByRole('button', {name:'Move clip'}).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.videoManagerList li')].some(row => row.textContent.includes('Renamed play') && row.textContent.includes('Comparison Game')));
  await manager.getByRole('button', {name:'Video actions: Renamed play · Comparison Game'}).click();
  await dialog.getByRole('button', {name:'Delete clip'}).click();
  assert.match(await answerConfirmation(page, 'Delete', false), /Permanently delete “Renamed play”/);
  assert.notEqual(films[0].status, 'deleting');
  assert.equal(await dialog.getByRole('button',{name:'Delete clip'}).evaluate(el=>el===document.activeElement), true);
  await dialog.getByRole('button', {name:'Delete clip'}).click();
  await answerConfirmation(page, 'Delete');
  await manager.getByText('deleting', {exact:true}).waitFor();
  assert.equal(films[0].status, 'deleting');
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.getByRole('tab', {name:'Videos verwalten'}).waitFor();
  for (const width of [1440,768,390,320]) {
    await page.setViewportSize({width,height:800});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, JSON.stringify(await page.evaluate(() => ({width:innerWidth, scroll:document.documentElement.scrollWidth, overflowing:[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(el=>[el.tagName,el.className,el.getBoundingClientRect().right])}))));
  }
});

test('players cannot access video management', async t => {
  const { page } = await fixture(t, true, 'player');
  await page.goto(base);
  await page.getByRole('tab', {name:'Clips', exact:true}).waitFor();
  assert.equal(await page.getByRole('tab', {name:'Manage videos'}).count(), 0);
  assert.equal(await page.locator('.videoManager').count(), 0);
});

test('in-flight session upload stays with the original session across paired selections', async t => {
  const { page, films } = await fixture(t);
  let releaseUpload;
  const release = new Promise(resolve => { releaseUpload = resolve; });
  let requests = 0;
  t.after(() => releaseUpload());
  await page.route('**/mock-api/api/films', async route => {
    if (route.request().method() === 'GET') return route.fulfill({json:films});
    requests++;
    await release;
    const film = {...films[0], id:'held-upload', title:'held-upload', game_id:'fixture-session'};
    films.push(film);
    return route.fulfill({status:201, json:film});
  });
  await page.goto(base + '/?entryPair=manager-queue-fixture');
  await page.getByRole('button', {name:/Practice Fixture/}).click();
  await page.waitForURL(/\/sessions\/fixture-session/);
  await page.getByRole('button', {name:'Add clips'}).click();
  const session = page.locator('#add-plays-panel');
  await session.locator('input[type=file]').setInputFiles({name:'held-upload.webm', mimeType:'video/webm', buffer:Buffer.from('fixture')});
  await session.getByRole('button', {name:'Upload 1 clip'}).click();
  await session.locator('progress').waitFor();
  await page.evaluate(() => {
    const channel = new BroadcastChannel('filmhub-play-entry:manager-queue-fixture');
    channel.postMessage({type:'selection', gameId:'comparison', filmId:'compare-1'});
    channel.close();
  });
  await page.waitForURL(/\/sessions\/comparison\?play=compare-1/);
  releaseUpload();
  await page.getByRole('button', {name:'← Library'}).click();
  await page.getByRole('tab', {name:'Manage videos'}).click();
  const manager = page.getByRole('region', {name:'Video management'});
  await manager.getByRole('button', {name:'Video actions: held-upload · Practice Fixture'}).waitFor();
  assert.equal(requests, 1);
});

test('session queue survives a paired clip change and clears its warning on removal', async t => {
  const { page } = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1&entryPair=pending-fixture');
  await page.getByRole('button', {name:'Add clips'}).click();
  const session = page.locator('#add-plays-panel');
  await session.locator('input[type=file]').setInputFiles({name:'pending.webm', mimeType:'video/webm', buffer:Buffer.from('fixture')});
  await page.evaluate(() => {
    const channel = new BroadcastChannel('filmhub-play-entry:pending-fixture');
    channel.postMessage({type:'selection', gameId:'fixture-session', filmId:'fixture-play-2'});
    channel.close();
  });
  await page.waitForURL(/play=fixture-play-2/);
  await page.getByRole('button', {name:'Add clips'}).click();
  await session.getByText('pending.webm').waitFor();
  assert.ok(await session.getByRole('button', {name:'Upload 1 clip'}).isEnabled());
  const guardsUnload = expected => page.waitForFunction(
    value => !window.dispatchEvent(new Event('beforeunload', {cancelable:true})) === value, expected,
  );
  await guardsUnload(true);
  await session.getByRole('button', {name:'Remove from queue: pending.webm'}).click();
  await guardsUnload(false);
});

test('session default order is profile-specific and independent of temporary sorting', async t => {
  const {page,identity,games,counts} = await fixture(t);
  identity.user_id = 'first';
  Object.assign(games[0], {season:'2026',week:3});
  await page.goto(base);
  const sort = page.getByRole('combobox', {name:'Sort library'});
  assert.equal(await sort.inputValue(), 'recent');
  await sort.selectOption('title');
  await page.locator('#library-search').fill('Practice');
  await page.locator('.libraryFilterButton').click();
  await page.getByRole('link', {name:'Profile → Preferences'}).press('Enter');
  await page.locator('#default-session-sort:focus').waitFor();
  const preference = page.getByRole('combobox', {name:'Default session order'});
  assert.equal(await preference.inputValue(), 'recent');
  await preference.selectOption('week-asc');
  await page.getByRole('button',{name:'Back to film'}).click();
  assert.equal(await sort.inputValue(), 'week-asc');
  assert.equal(await page.locator('#library-search').inputValue(), 'Practice');
  await page.getByRole('heading', {name:'Week 3'}).waitFor();
  assert.equal(counts.documents,1);
  await sort.selectOption('recent');
  await page.reload();
  assert.equal(await sort.inputValue(), 'week-asc');
  identity.user_id = 'second';
  await page.reload();
  assert.equal(await sort.inputValue(), 'recent');
  identity.user_id = 'first';
  await page.goto(base + '/profile?tab=preferences');
  assert.equal(await preference.inputValue(), 'week-asc');
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('Unavailable'); };
  });
  await preference.selectOption('title');
  await page.getByText('Could not save your default order in this browser.').waitFor();
  assert.equal(await preference.inputValue(), 'week-asc');
});

test('session filters align sort, season and choice tracks without squeezing phone labels', async t => {
  const { page, games } = await fixture(t);
  games[0].season = '2026';
  games[0].tags = ['Spring'];
  games[1].season = '2025';
  await page.goto(base);
  await page.getByRole('button', {name:'Filters',exact:true}).click();
  const panel = page.locator('#session-filters');
  const sort = page.getByRole('combobox', {name:'Sort library'});
  const season = panel.getByRole('combobox', {name:'Season',exact:true});
  await sort.selectOption('title');
  await season.selectOption('2026');
  await page.getByRole('button', {name:/Practice Fixture/}).waitFor();
  assert.equal(await page.getByRole('button', {name:/Comparison Game/}).count(), 0);
  await panel.getByRole('button', {name:'Spring'}).click();
  await sort.selectOption('week-desc');
  await page.getByLabel('Language').selectOption('de');
  const germanSort = page.getByRole('combobox', {name:'Bibliothek sortieren'});
  assert.equal(await germanSort.locator('option:checked').getAttribute('aria-label'), 'Saison · Woche absteigend');
  const create = page.getByRole('button', {name:'Neue Einheit', exact:true});
  assert.equal(await create.getAttribute('title'), 'Neue Einheit');
  assert.equal(await create.innerText(), '');
  assert.ok(await create.locator('svg').isVisible());
  for (const width of [320, 360, 361, 375, 420, 520, 521, 641, 768, 901, 1101, 1440]) {
    await page.setViewportSize({width,height:800});
    const layout = await panel.evaluate(el => {
      const select = document.querySelector('#library-sort');
      const sort = select.getBoundingClientRect();
      const search = document.querySelector('#library-search').getBoundingClientRect();
      const create = document.querySelector('.libraryNewSession').getBoundingClientRect();
      const style = getComputedStyle(select);
      const canvas = document.createElement('canvas').getContext('2d');
      canvas.font = style.font;
      const available = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const labelsFit = [...select.options].every(option => canvas.measureText(option.textContent).width <= available);
      const season = el.querySelector('select').getBoundingClientRect();
      const choices = [...el.querySelectorAll('.segments button')];
      const rows = new Map();
      for (const button of choices) {
        const {top} = button.getBoundingClientRect();
        rows.set(top, (rows.get(top) || 0) + 1);
      }
      return { sortWidth:sort.width, seasonWidth:season.width, sortTop:sort.top, searchTop:search.top,
        labelsFit, createTop:create.top, createSize:[create.width,create.height],
        seasonTop:season.top, typeTop:el.querySelector('.segments').getBoundingClientRect().top,
        rowLengths:[...rows.values()], fit:el.scrollWidth <= el.clientWidth &&
          new Set([...el.querySelector('.sessionSortHint a').getClientRects()].map(rect => rect.top)).size === 1 &&
          choices.every(button => button.scrollWidth <= button.clientWidth + 1) };
    });
    assert.ok(layout.fit);
    assert.ok(layout.seasonWidth >= 180);
    assert.equal(new Set(layout.rowLengths).size,1);
    assert.ok(layout.labelsFit && layout.sortWidth <= 190, JSON.stringify({width,layout}));
    assert.deepEqual(layout.createSize,[40,40]);
    assert.equal(layout.createTop,layout.sortTop);
    if (width <= 520) assert.ok(layout.sortTop > layout.searchTop);
    else assert.equal(layout.sortTop, layout.searchTop);
    if (width > 900) assert.equal(layout.seasonTop,layout.typeTop);
    else assert.ok(layout.typeTop > layout.seasonTop);
  }
  await panel.getByRole('button',{name:'Filter zurücksetzen'}).click();
  assert.equal(await page.locator('#library-sort').inputValue(), 'week-desc');
  await page.getByRole('button', {name:/Comparison Game/}).waitFor();
});

test('session week sorting restarts in each season and keeps missing metadata and uploads separate', async t => {
  const { page, games } = await fixture(t);
  const latest = 'FLAM 27/28', previous = 'FLAM 26/27';
  Object.assign(games[0], {week:10, season:latest, played_on:'2026-03-08'});
  Object.assign(games[1], {week:2, season:previous, played_on:'2025-09-10'});
  games.push(
    {...games[0], id:'second', title:'Scrimmage', season:'  flam  27 / 28 ', week:2, played_on:'2026-02-01'},
    {...games[0], id:'other', title:'Week 1', week:null, played_on:'2026-04-04'},
    {...games[1], id:'old', title:'Old practice', week:10},
    {...games[0], id:'none', title:'No league', season:' ', week:2},
    {...games[0], id:'legacy', title:'Legacy', season:undefined, week:undefined},
  );
  await page.goto(base);
  await page.getByRole('button', {name:'Filters', exact:true}).click();
  const sort = page.getByRole('combobox', {name:'Sort library'});
  const season = page.getByRole('combobox', {name:'Season',exact:true});
  const list = page.locator('.gameList');
  const headings = list.getByRole('heading');
  const titles = list.locator('.gameRowTitle strong');
  const unassigned = ['No league','Legacy','Ungrouped uploads'];
  assert.equal(await sort.inputValue(), 'recent');
  assert.equal(await headings.count(), 0);
  assert.equal(await titles.first().textContent(), 'Week 1');
  await sort.selectOption({label:'Season · Week ↑'});
  assert.deepEqual(await season.locator('option').allTextContents(), ['All seasons',latest,previous]);
  assert.deepEqual(await list.getByRole('heading', {level:2}).allTextContents(), [latest,previous,'No season']);
  assert.deepEqual(await headings.allTextContents(),
    [latest,'Week 2','Week 10','No week',previous,'Week 2','Week 10','No season','Week 2','No week']);
  assert.deepEqual(await titles.allTextContents(),
    ['Scrimmage','Practice Fixture','Week 1','Comparison Game','Old practice',...unassigned]);
  assert.equal(await list.locator('.gameRowWeek').count(), 0);
  assert.doesNotMatch((await list.locator('.gameRow').allTextContents()).join(' '), /flam/i);
  assert.deepEqual(await list.locator('.gameRow').evaluateAll(rows => rows.map(row =>
    row.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent) ?? null)),
    [[latest,'Week 2'],[latest,'Week 10'],[latest,'No week'],[previous,'Week 2'],[previous,'Week 10'],
      ['No season','Week 2'],['No season','No week'],null]);
  await sort.selectOption({label:'Season · Week ↓'});
  assert.deepEqual(await titles.allTextContents(),
    ['Practice Fixture','Scrimmage','Week 1','Old practice','Comparison Game',...unassigned]);
  await page.locator('#library-search').fill('FLAM 27/28');
  assert.deepEqual(await titles.allTextContents(), ['Practice Fixture','Scrimmage','Week 1']);
  await season.selectOption(latest);
  await page.locator('#library-search').fill('Woche 2');
  assert.deepEqual(await headings.allTextContents(), [latest,'Week 2']);
  assert.deepEqual(await titles.allTextContents(), ['Scrimmage']);
  await page.locator('#library-search').fill('No results');
  assert.equal(await headings.count(), 0);
  await list.getByRole('button', {name:'Clear filters'}).click();
  await page.getByLabel('Language').selectOption('de');
  assert.equal(await page.locator('#library-sort option:checked').textContent(), 'Saison · Woche ↓');
  assert.deepEqual(await headings.allTextContents(),
    [latest,'Woche 10','Woche 2','Ohne Woche',previous,'Woche 10','Woche 2','Ohne Saison','Woche 2','Ohne Woche']);
  for (const width of [320,401]) {
    await page.setViewportSize({width,height:800});
    assert.ok(await headings.evaluateAll(nodes => nodes.every(node =>
      node.clientWidth === node.parentElement.clientWidth && node.scrollWidth <= node.clientWidth)));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await page.locator('#library-sort').evaluate(select => {
      const style = getComputedStyle(select);
      const canvas = document.createElement('canvas').getContext('2d');
      canvas.font = style.font;
      const available = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return [...select.options].every(option => canvas.measureText(option.text).width <= available);
    }), 'German sort labels should fit in the closed select');
  }
  await page.locator('#library-sort').selectOption('oldest');
  assert.equal(await headings.count(), 0);
  assert.equal(await list.locator('.gameRowWeek').count(), 5);
  assert.equal(await titles.last().textContent(), 'Week 1');
});

test('session week order supports compact and international season names, free text and stable ties', async t => {
  const {page,games} = await fixture(t,true,'player');
  const long = 'Long'.repeat(20);
  const seasons = [
    'FLAM 27/28','FLAM 27/28 U17/18','Team 16-19 FLAM 27/28','U16-19 FLAM 27/28','U17/18 FLAM 27/28',
    'ALFA 2026/27','FLAM 2627','FLAM2627','FLAM 2025–26','Fall 2','Fall 10',long,'U17/18',
  ];
  Object.assign(games[0], {season:seasons[0],week:1,title:'Zulu',played_on:'2026-03-01'});
  Object.assign(games[1], {season:seasons[0],week:1,title:'Alpha',played_on:'2026-03-01'});
  games.push(
    ...seasons.slice(1).reverse().map((season,i) => ({...games[0],id:'season'+i,season,title:season})),
    {...games[0], id:'newer', title:'Newer', played_on:null, created_at:'2026-03-02'},
  );
  await page.setViewportSize({width:320,height:800});
  await page.goto(base);
  await page.locator('.libraryFilterButton').click();
  await page.locator('#library-sort').selectOption('week-desc');
  const list = page.locator('.gameList');
  assert.deepEqual(await list.getByRole('heading',{level:2}).allTextContents(), seasons);
  assert.deepEqual(await list.locator('.gameRowTitle strong').allTextContents(),
    ['Newer','Alpha','Zulu',...seasons.slice(1),'Ungrouped uploads']);
  assert.equal(await list.locator('.gameRowEdit').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('#library-search').fill('Ungrouped uploads');
  assert.equal(await list.getByRole('heading').count(), 0);
  await list.getByRole('button',{name:/Ungrouped uploads/}).click();
  await page.getByRole('heading',{name:'Ungrouped uploads'}).waitFor();
});

test('editing a session season and week regroups the visible rows without losing pencil focus', async t => {
  const {page,games} = await fixture(t);
  Object.assign(games[0], {season:'FLAM 26/27',week:8});
  Object.assign(games[1], {season:'FLAM 27/28',week:2});
  await page.route('**/mock-api/api/games/fixture-session', route =>
    route.fulfill({json:Object.assign(games[0],route.request().postDataJSON())}));
  await page.goto(base);
  await page.locator('.libraryFilterButton').click();
  await page.locator('#library-sort').selectOption('week-asc');
  const list = page.locator('.gameList');
  const pencil = list.locator('.gameListEntry').filter({hasText:'Practice Fixture'}).locator('.gameRowEdit');
  await pencil.press('Enter');
  const dialog = page.getByRole('dialog',{name:'Edit session'});
  await dialog.locator('input[name=season]').fill('FLAM 27/28');
  await dialog.getByLabel('Week',{exact:true}).fill('1');
  await dialog.getByRole('button',{name:'Save session'}).click();
  await dialog.waitFor({state:'detached'});
  await page.waitForFunction(() => document.activeElement?.classList.contains('gameRowEdit'));
  assert.ok(await pencil.evaluate(button => button === document.activeElement));
  assert.deepEqual(await list.getByRole('heading').allTextContents(), ['FLAM 27/28','Week 1','Week 2']);
  assert.equal(await list.locator('.gameRowTitle strong').first().textContent(),'Practice Fixture');
  assert.equal(await page.locator('#library-sort').inputValue(), 'week-asc');
});

test('session type filter includes Scout and filters rows by kind', async t => {
  const { page } = await fixture(t);
  const games = [
    { id: 'fixture-session', title: 'Practice Fixture', opponent: '', created_at: '2026-01-01', session_type: 'training', event: '', participants: '', played_on: null, notes: '', tags: [] },
    { id: 'comparison', title: 'Comparison Game', opponent: '', created_at: '2026-01-02', session_type: 'scout', event: '', participants: '', played_on: null, notes: '', tags: [] },
  ];
  await page.route('**/mock-api/api/games', route => route.fulfill({ json: games }));
  await page.goto(base);
  await page.getByRole('button', { name: /Practice Fixture/ }).waitFor();
  await page.getByRole('button', { name: /Comparison Game/ }).waitFor();
  await page.getByRole('button', { name: /Filters/ }).click();
  const typeFilter = page.getByRole('group',{name:'Session type'});
  assert.deepEqual(await typeFilter.getByRole('button').allTextContents(), ['All types', 'Match', 'Training', 'Camp', 'Scout', 'Other']);
  await typeFilter.getByRole('button',{name:'Scout'}).click();
  assert.equal(await page.getByRole('button', { name: /Comparison Game/ }).count(), 1);
  assert.equal(await page.getByRole('button', { name: /Practice Fixture/ }).count(), 0);
  assert.equal(await page.getByRole('button', { name: /Comparison Game/ }).locator('.gameRowKind').textContent(), 'Scout');
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: /Practice Fixture/ }).count(), 1);
});

test('compact German session dialog and header controls remain aligned', async t => {
  const { page } = await fixture(t);
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto(base);
  await page.getByLabel('Language').selectOption('de');
  await page.getByRole('button', { name: 'Neue Einheit', exact: true }).click();
  const dialog = page.locator('.sessionDialog');
  const geometry = await dialog.evaluate(element => {
    const header = element.querySelector('header');
    const buttons = [...element.querySelectorAll('footer button')].map(button => {
      const rect = button.getBoundingClientRect();
      return { top: rect.top, height: rect.height, right: rect.right };
    });
    return { border: getComputedStyle(header).borderBottomWidth, buttons };
  });
  assert.equal(geometry.border, '0px');
  assert.equal(geometry.buttons[0].top, geometry.buttons[1].top);
  assert.equal(geometry.buttons[0].height, geometry.buttons[1].height);
  await page.keyboard.press('Escape');
  assert.equal(await dialog.count(), 0);
  assert.equal(await page.getByLabel('Sprache').inputValue(), 'de');
  assert.equal(await page.locator('.profileButton').getAttribute('aria-label'), 'Mein Profil');
});

test('cross-session Clips tab keeps its compact toolbar and follows the theme palette', async t => {
  const { page } = await fixture(t);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(base);
  await page.locator('.profileButton').waitFor();
  assert.equal(await page.locator('.teamBrand .brandMark').count(), 1);
  const icon = await page.locator('link[rel="icon"]').getAttribute('href');
  const response = await page.request.get(new URL(icon, base).href);
  assert.equal(response.status(), 200);
  assert.match(response.headers()['content-type'], /image\/svg\+xml/);
  assert.match(await response.text(), /<svg/);
  await page.getByRole('tab', { name: 'Clips', exact: true }).click();
  const register = page.locator('.allPlays .clipFilterRegister');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({width, height:800});
    for (const locale of ['en','de']) {
      await page.locator('.localeSwitch select').selectOption(locale);
      assert.equal(await register.getByRole('tab').count(), 0);
      assert.equal(await register.locator('.savedViews').isVisible(), false);
      assert.ok(await register.getByRole('searchbox').evaluate(input => {
        const css = getComputedStyle(input);
        const canvas = document.createElement('canvas').getContext('2d');
        canvas.font = css.font;
        return canvas.measureText(input.placeholder).width <=
          input.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
      }), 'The clip search prompt fits without truncation');
      const box = await register.boundingBox();
      assert.ok(box.height <= (width >= 768 ? 90 : 150), JSON.stringify({width, locale, box}));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.ok((await page.locator('.allPlaysWorkspace').boundingBox()).y < 350);
    }
  }
  for (const theme of ['light', 'dark']) {
    const colors = await page.evaluate(theme => {
      const root = document.documentElement;
      root.dataset.theme = theme;
      root.style.setProperty('--theme-bg', 'rgb(11, 22, 33)');
      root.style.setProperty('--theme-surface', 'rgb(44, 55, 66)');
      root.style.setProperty('--theme-border', 'rgb(77, 88, 99)');
      root.style.setProperty('--theme-accent', 'rgb(111, 122, 133)');
      const color = (selector, property) => getComputedStyle(document.querySelector(selector))[property];
      return { bg: color('body', 'backgroundColor'), surface: color('.allPlays .clipFilterRegister', 'backgroundColor'), border: color('.allPlays .clipFilterRegister', 'borderTopColor'), brand: color('.brandMark', 'color') };
    }, theme);
    assert.deepEqual(colors, { bg: 'rgb(11, 22, 33)', surface: 'rgb(44, 55, 66)', border: 'rgb(77, 88, 99)', brand: theme === 'light' ? 'rgb(20, 20, 20)' : 'rgb(244, 243, 239)' });
  }
});

test('language picker shows a themed keyboard ring on its visible pill, not after a click', async t => {
  for (const signedIn of [true, false]) {
    const { page } = await fixture(t, signedIn);
    await page.goto(base);
    await page.locator(signedIn ? '.profileButton' : '#access-title').waitFor();
    await page.evaluate(() => document.documentElement.style.setProperty('--theme-focus', 'rgb(125, 86, 21)'));
    const picker = page.locator('.localeSwitch select');
    const rings = () => picker.evaluate(el => {
      const face = getComputedStyle(el.parentElement, '::before');
      return [getComputedStyle(el).outlineStyle, face.outlineStyle, face.outlineColor, face.height];
    });
    await picker.click();
    await picker.locator('option[value=de]').click();
    assert.equal(await picker.inputValue(), 'de');
    assert.deepEqual((await rings()).slice(0, 2), ['none', 'none']);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    assert.deepEqual(await rings(), ['none', 'solid', 'rgb(125, 86, 21)', '32px']);
    await picker.press('Home');
    assert.equal(await picker.inputValue(), 'en');
    assert.equal((await rings())[1], 'solid');
  }
});

test('language and profile controls align with equal session action tracks in German on desktop and phone', async t => {
  const { page } = await fixture(t);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base);
    const language = page.getByLabel(/^(Language|Sprache)$/);
    await language.selectOption('de');
    await language.focus();
    await page.keyboard.press('Home');
    assert.equal(await language.inputValue(), 'en');
    await page.keyboard.press('End');
    assert.equal(await language.inputValue(), 'de');
    const menu = page.locator('.profileButton');
    assert.equal(await menu.getAttribute('aria-label'), 'Mein Profil');
    assert.equal(await menu.getAttribute('title'), 'Mein Profil');
    const mode = page.locator('.accountActions > .localeSwitch + .modeToggle');
    await mode.waitFor();
    assert.equal(await page.locator('.accountActions > .modeToggle + .profileButton').count(), 1);
    assert.equal(await mode.evaluate(el => getComputedStyle(el, '::before').height), '32px');
    const controls = await page.locator('.accountActions > .localeSwitch select, .accountActions > .modeToggle, .accountActions > .profileButton').evaluateAll(elements => elements.map(element => {
      const rect = element.getBoundingClientRect(); return [rect.width, rect.height, rect.top];
    }));
    assert.equal(controls.length, 3);
    assert.ok(controls[0][0] >= 44 && controls[0][1] === 44);
    assert.deepEqual(controls[1].slice(0,2), [44,44]);
    assert.deepEqual(controls[2].slice(0,2), [44,44]);
    assert.equal(new Set(controls.map(rect => rect[2])).size, 1);
    const avatar = await menu.locator('.profileAvatar').boundingBox();
    assert.equal(avatar.width, 32);
    assert.equal(avatar.height, 32);
    assert.equal(await language.evaluate(el => getComputedStyle(el.parentElement, '::before').height), '32px');
    assert.ok(controls[0][0] <= (width === 320 ? 86 : 112));
    await page.getByRole('button', { name: 'Neue Einheit', exact: true }).click();
    const actions = await page.locator('.sessionDialog footer button').evaluateAll(elements => elements.map(element => {
      const rect = element.getBoundingClientRect(); return { x: rect.x, right: rect.right, y: rect.y, width: rect.width, height: rect.height };
    }));
    assert.equal(actions[0].width, actions[1].width);
    assert.equal(actions[0].height, actions[1].height);
    assert.equal(actions[0].y, actions[1].y);
    assert.equal(actions[1].x - actions[0].right, 8);
    const dialog = await page.locator('.sessionDialog').boundingBox();
    assert.ok(actions[1].right <= dialog.x + dialog.width && actions[0].x >= dialog.x);
    await page.keyboard.press('Escape');
  }
});

test('long session choices scroll below a stationary legend and the last is selectable', async t => {
  const { page, games } = await fixture(t);
  games.splice(0, games.length, ...Array.from({ length: 100 }, (_, index) => ({
    id: `long-${index}`, title: `Session ${String(index + 1).padStart(3, '0')} with an exceptionally long descriptive title`,
    opponent: '', created_at: '2026-01-01', session_type: 'training', event: '', participants: '', played_on: null, notes: '', tags: [],
  })));
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(base);
  await page.getByRole('tab', { name: 'Clips', exact: true }).click();
  await showLibraryPanel(page, 'Filters', 'Sessions');
  const group = page.getByRole('group', { name: 'Sessions', exact: true });
  const scroll = group.locator('.allPlaysFilterChoices');
  const legend = group.locator('legend');
  const before = await legend.boundingBox();
  const dimensions = await scroll.evaluate(element => ({ height: element.clientHeight, total: element.scrollHeight }));
  assert.ok(dimensions.height <= 140 && dimensions.total > dimensions.height);
  await scroll.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const after = await legend.boundingBox();
  assert.equal(after.y, before.y);
  const last = group.getByRole('checkbox', { name: 'Session 100 with an exceptionally long descriptive title' });
  const bounds = await last.locator('..').evaluate(element => {
    const label = element.getBoundingClientRect(), container = element.parentElement.getBoundingClientRect();
    return { top: label.top, bottom: label.bottom, containerTop: container.top, containerBottom: container.bottom };
  });
  assert.ok(bounds.top >= bounds.containerTop && bounds.bottom <= bounds.containerBottom);
  await last.check();
  assert.equal(await last.isChecked(), true);
});

test('session search retains hidden selections with many sessions at 320px', async t => {
  const {page, games} = await fixture(t);
  for (let i=0;i<100;i++) games.push({...games[0], id:`extra-${i}`, title:`Extra session ${i}`});
  await page.setViewportSize({width:320,height:800});
  await page.goto(base);
  await page.getByRole('tab',{name:'Clips',exact:true}).click();
  await showLibraryPanel(page, 'Filters', 'Sessions');
  const sessions = page.getByRole('group',{name:/^(Sessions|Einheiten)$/});
  assert.ok(await page.locator('.allPlaysFilters').evaluate(panel=>{
    const nodes=['.sessionSelect select', '.segments','.allPlaysFilterChoices','.sessionSearch input'].map(s=>panel.querySelector(s));
    return nodes.every((node,i)=>node && (!i||nodes[i-1].getBoundingClientRect().bottom<=node.getBoundingClientRect().top+1));
  }),'Season, type, session list, search appear in that order');
  await sessions.getByLabel('Practice Fixture').check();
  await sessions.getByLabel('Find session').fill('EXTRA SESSION 9');
  assert.equal(await sessions.locator('input[type=checkbox]').count(),11);
  assert.ok(await sessions.locator('.allPlaysFilterChoices').evaluate(el=>el.clientHeight<=140));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.getByLabel('Language').selectOption('de');
  await sessions.getByLabel('Einheit suchen').fill('does not exist');
  await sessions.getByText('Keine passenden Einheiten.').waitFor();
  const clear = sessions.getByRole('button',{name:'Einheitssuche löschen'});
  assert.equal(await clear.getAttribute('title'), 'Einheitssuche löschen');
  await clear.click();
  assert.ok(await sessions.getByLabel('Einheit suchen').evaluate(input=>input===document.activeElement));
  assert.equal(await sessions.getByLabel('Practice Fixture').isChecked(),true);
  for (const width of [421, 901]) {
    await page.setViewportSize({width,height:800});
    assert.ok(await sessions.getByLabel('Einheit suchen').evaluate(input => {
      const css = getComputedStyle(input);
      const canvas = document.createElement('canvas').getContext('2d');
      canvas.font = css.font;
      return canvas.measureText(input.placeholder).width <=
        input.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    }), 'The session search placeholder fits at the narrowest grid tracks');
  }
});

test('localized statistics drill down with canonical values', async t => {
  const {page} = await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByLabel('Language').selectOption('de');
  await page.getByRole('combobox',{name:'Auswertung'}).selectOption('pass_outcome');
  await page.getByRole('button',{name:'Offensivpässe: Gefangen, 1 Clip in Practice Fixture'}).click();
  await page.waitForURL(base+'/sessions/fixture-session?play=fixture-play-1');
  assert.equal(await page.locator('.playPosition').textContent(),'1 / 1');
});

test('down buttons toggle PAT and replace selections in logger and filters', async t => {
  const {page, films} = await fixture(t);
  await page.setViewportSize({width:320,height:800});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await page.getByRole('button', {name:'Play data', exact:true}).click();
  const logger = page.locator('.playMetadata').getByRole('group',{name:'Down',exact:true});
  await logger.getByRole('button',{name:'PAT'}).click();
  await page.waitForFunction(()=>document.querySelector('.playMetadata [role=status]')?.textContent === 'Saved');
  assert.equal(films[0].down,0);
  await logger.getByRole('button',{name:'PAT'}).click();
  await page.waitForFunction(()=>document.querySelector('.playMetadata [role=status]')?.textContent === 'Saved');
  assert.equal(films[0].down,null);
  await logger.getByRole('button',{name:'1st'}).click();
  await logger.getByRole('button',{name:'2nd'}).click();
  await page.waitForFunction(()=>document.querySelector('.playMetadata [role=status]')?.textContent === 'Saved');
  assert.equal(films[0].down,2);
  await page.getByRole('button',{name:'← Library'}).click();
  await page.getByRole('tab',{name:'Clips',exact:true}).click();
  await showLibraryPanel(page);
  const filter = page.getByRole('group',{name:'Down',exact:true});
  await filter.getByRole('button',{name:'PAT'}).click();
  assert.equal(await filter.getByRole('button',{name:'PAT'}).getAttribute('aria-pressed'),'true');
  await filter.getByRole('button',{name:'PAT'}).click();
  assert.equal(await filter.getByRole('button',{name:'PAT'}).getAttribute('aria-pressed'),'false');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

managerTest('playbook locale switches preserve drafts and allow localized save and edit', async t => {
  const {page} = await fixture(t);
  const presets = [];
  await page.route('**/mock-api/api/playbook', route => {
    if (route.request().method() === 'POST') {
      const preset = {id:'localized-preset', ...route.request().postDataJSON()};
      presets.push(preset); return route.fulfill({json:preset});
    }
    return route.fulfill({json:presets});
  });
  await page.goto(base);
  await page.getByRole('button',{name:'Playbook',exact:true}).click();
  await page.getByLabel('Formation',{exact:true}).fill('Trips custom');
  await page.getByLabel('Preset name').fill('Coach draft');
  await page.getByLabel('Language').selectOption('de');
  assert.equal(await page.getByLabel('Formation',{exact:true}).inputValue(),'Trips custom');
  assert.equal(await page.getByLabel('Vorlagenname').inputValue(),'Coach draft');
  await page.getByRole('button',{name:'Vorlage speichern'}).click();
  await page.getByRole('button',{name:'Coach draft bearbeiten'}).click();
  assert.equal(await page.getByLabel('Vorlagenname').inputValue(),'Coach draft');
  await page.getByLabel('Sprache').selectOption('en');
  assert.equal(await page.getByLabel('Preset name').inputValue(),'Coach draft');
  assert.equal(presets[0].fields.formation,'Trips custom');
});

managerTest('playbook player access and unknown server errors survive locale changes', async t => {
  const {page} = await fixture(t,true,'player');
  await page.route('**/mock-api/api/playbook', route => route.fulfill({status:503,json:{detail:'Custom backend failure'}}));
  await page.goto(base);
  await page.getByRole('button',{name:'Playbook',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Custom backend failure'}).waitFor();
  await page.getByLabel('Language').selectOption('de');
  await page.getByRole('alert').filter({hasText:'Custom backend failure'}).waitFor();
  assert.equal(await page.getByLabel('Vorlagenname').count(),0);
  assert.equal(await page.getByRole('button',{name:'Option hinzufügen'}).count(),0);
  await page.getByRole('button',{name:'Playbook erneut laden'}).waitFor();
});

test('German maintainer console localizes teams, role access, invites and audit', async t => {
  const {page} = await fixture(t);
  const teams = [{id:'home', name:'Heimteam'}];
  const users = [{id:'p', email:'spieler@example.test', name:'Spieler Fixtur', role:'player', team_id:'home', is_maintainer:false, disabled:false, tags:[], tags_version:0, membership_id:'mp'}];
  let invitation, userPatch;
  await page.route('**/mock-api/api/me', r => r.fulfill({json:{username:'Admin Fixtur', role:'coach', mode:'accounts', is_maintainer:true, team_id:'home', team_name:'Heimteam'}}));
  await page.route('**/mock-api/admin/**', async route => {
    const action = new URL(route.request().url()).pathname.split('/admin/')[1];
    const method = route.request().method();
    if (method === 'GET') return route.fulfill({json: ({teams, users, invitations: [], audit: [{id:'a1', actor_name:'Admin Fixtur', action:'film.upload', target:'clip-1', created_at:'2026-01-01', details:{title:'Erster Clip', filename:'clip-1.mp4', size_bytes:1048576}}], diagnostics:{email_configured:false, processing_failures:[]}})[action]});
    const body = route.request().postDataJSON();
    if (action === 'teams') teams.push({id:'away', name:body.name});
    if (action === 'teams/away') teams[1].name = body.name;
    if (action === 'users/p' || action === 'teams/away/memberships/mp') { userPatch = body; Object.assign(users[0], body); }
    if (action === 'invitations') invitation = body;
    return route.fulfill({json:{}});
  });
  const button = name => page.getByRole('button', {name, exact:true});
  await page.goto(base);
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.getByLabel('Mein Profil', {exact:true}).click();
  await button('Plattformverwaltung').click();
  await page.getByRole('heading', {name:'Admin-Konsole', exact:true}).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'de');
  await page.getByRole('tab',{name:'Teams',exact:true}).click();
  await page.getByLabel('Name des neuen Teams').fill('Nachwuchs');
  await button('Team erstellen').click();
  await page.getByRole('status').filter({hasText:'Änderungen gespeichert.'}).waitFor();
  const rename = page.locator('form').filter({has: page.locator('input[value="Nachwuchs"]')});
  await rename.getByLabel('Teamname').fill('U18');
  await rename.getByRole('button', {name:'Team umbenennen'}).click();
  await page.locator('input[value="U18"]').waitFor();
  await page.getByRole('tab', {name:'Einladungen', exact:true}).click();
  await page.getByLabel('Team', {exact:true}).selectOption('away');
  await page.getByLabel('E-Mail', {exact:true}).fill('neu@example.test');
  await page.getByLabel('Teamrolle', {exact:true}).selectOption('coach');
  await button('Einladung senden').click();
  await page.getByRole('status').filter({hasText:'Änderungen gespeichert.'}).waitFor();
  assert.equal(invitation.team_id, 'away');
  assert.equal(invitation.role, 'coach');
  await page.getByRole('tab', {name:'Nutzer', exact:true}).click();
  await page.getByRole('columnheader', {name:'Admin', exact:true}).waitFor();
  await button('Mitgliedschaften: spieler@example.test').click();
  await page.getByLabel('Team hinzufügen',{exact:true}).selectOption('away');
  await page.getByLabel('Bisheriges Team ersetzen').check();
  await button('Team zuordnen').click();
  await answerConfirmation(page, 'Zum Team übertragen', false);
  assert.equal(await page.getByLabel('Team für spieler@example.test').inputValue(), 'home');
  assert.equal(userPatch, undefined);
  await button('Team zuordnen').click();
  const assigned = page.waitForResponse(r => r.url().endsWith('/admin/users/p') && r.request().method()==='PATCH');
  await answerConfirmation(page, 'Zum Team übertragen');
  assert.deepEqual((await assigned).request().postDataJSON(), {team_id:'away',role:'player'});
  assert.equal(users[0].team_id, 'away');
  await page.getByRole('status').filter({hasText:'Änderungen gespeichert.'}).waitFor();
  await page.getByLabel('Teamrolle für spieler@example.test').selectOption('coach');
  await answerConfirmation(page, 'Rolle ändern', false);
  assert.equal(await page.getByLabel('Teamrolle für spieler@example.test').inputValue(), 'player');
  assert.deepEqual(userPatch, {team_id:'away',role:'player'});
  await page.getByLabel('Teamrolle für spieler@example.test').selectOption('coach');
  const changed = page.waitForResponse(r => r.url().endsWith('/admin/teams/away/memberships/mp') && r.request().method()==='PATCH');
  await answerConfirmation(page, 'Rolle ändern');
  assert.deepEqual((await changed).request().postDataJSON(), {role:'coach'});
  assert.deepEqual(userPatch, {role:'coach'});
  await page.getByRole('status').filter({hasText:'Änderungen gespeichert.'}).waitFor();
  await page.getByRole('tab', {name:'Audit-Verlauf', exact:true}).click();
  await page.getByRole('cell', {name:'Spielzug hochgeladen'}).waitFor();
  await page.getByRole('cell', {name:/1.0 MB/}).waitFor();
  await page.getByRole('tab', {name:'Betrieb', exact:true}).click();
  await page.getByRole('heading', {name:'Betrieb', exact:true}).waitFor();
  await page.getByText('E-Mail-Versand:').waitFor();
  assert.equal(users[0].role, 'coach');
});

test('German session upload feedback, unavailable session and silent end of clips', async t => {
  const {page, films} = await fixture(t);
  let uploadBody = '';
  await page.route('**/mock-api/api/films', async route => {
    if (route.request().method() === 'GET') return route.fulfill({json: films});
    uploadBody = route.request().postData();
    const film = {...films[0], id:'de-upload', title:'de-clip', game_id:'fixture-session', position: 5};
    films.push(film);
    return route.fulfill({status: 201, json: film});
  });
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await page.locator('.playListSelect[aria-current="true"]').waitFor();
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.getByRole('button', {name:'Clips hinzufügen', exact:true}).click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#add-plays-panel .chooseFiles').click();
  await (await chooser).setFiles({name:'de-clip.webm', mimeType:'video/webm', buffer:Buffer.from('fixture')});
  await page.locator('#add-plays-heading').getByText('Practice Fixture').waitFor();
  await page.getByRole('button', {name:'1 Clip hochladen', exact:true}).click();
  await page.getByRole('status').filter({hasText:'1 hochgeladen.'}).waitFor();
  assert.match(uploadBody, /name="game_id"\r\n\r\nfixture-session/);
  await page.getByRole('button', {name:'Spielzug 4: de-clip', exact:true}).click();
  const current = page.locator('.playListSelect[aria-current="true"][aria-label="Spielzug 4: de-clip"]');
  await current.waitFor();
  await page.locator('video[autoplay]').evaluate(video => video.dispatchEvent(new Event('ended')));
  await page.locator('video:not([autoplay])').waitFor();
  assert.ok(await current.isVisible());
  assert.equal(await page.locator('.notice[role="status"]').count(), 0);
  await page.goto(`${base}/sessions/missing-session?play=fixture-play-1`);
  await page.getByRole('heading', {name:'Einheit nicht verfügbar', exact:true}).waitFor();
  await page.getByText('Diese Einheit wurde möglicherweise entfernt oder ist für dein Team nicht verfügbar.').waitFor();
  await page.getByRole('button', {name:'Zurück zur Bibliothek', exact:true}).click();
  await page.locator('.libraryScreen').waitFor();
  await page.getByRole('tab', {name:'Einheiten', exact:true}).waitFor();
  await page.getByRole('button', {name:/Nicht zugeordnete Uploads/}).waitFor();
});

test('scouting workbook localizes validation and preserves an unsaved draft across locale switches', async t => {
  const {page,films} = await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Breakdown',exact:true}).click();
  await page.getByRole('button',{name:'Situation',exact:true}).click();
  const distance=page.getByLabel('Distance for First play');
  await distance.fill('-1');
  await distance.press('Enter');
  await page.getByRole('alert').filter({hasText:'whole number'}).waitFor();
  await page.getByLabel('Language').selectOption('de');
  assert.equal(await page.getByLabel('Distanz für First play').inputValue(),'-1');
  await page.getByRole('alert').filter({hasText:'ganze Zahl'}).waitFor();
  await page.getByLabel('Distanz für First play').fill('2');
  await page.getByLabel('Distanz für First play').press('Enter');
  await page.getByText('Alle Änderungen gespeichert').waitFor();
  assert.equal(films[0].distance,2);
});

managerTest('playbook localizes only client-generated HTTP fallback while preserving draft and server details', async t => {
  const {page} = await fixture(t); let attempts=0;
  await page.route('**/mock-api/api/playbook', route => {
    if (route.request().method()==='POST') return route.fulfill({status:503,json:++attempts===1?{}:{detail:'Request failed (503). Please try again.'}});
    return route.fulfill({json:[]});
  });
  await page.goto(base);
  await page.getByRole('button',{name:'Playbook',exact:true}).click();
  await page.getByLabel('Formation',{exact:true}).fill('Trips');
  await page.getByLabel('Preset name').fill('Draft');
  await page.getByRole('button',{name:'Save preset'}).click();
  await page.getByRole('alert').filter({hasText:'Request failed (503). Please try again.'}).waitFor();
  await page.getByLabel('Language').selectOption('de');
  await page.getByRole('alert').filter({hasText:'Anfrage fehlgeschlagen (503). Bitte versuche es erneut.'}).waitFor();
  assert.equal(await page.getByLabel('Vorlagenname').inputValue(),'Draft');
  await page.getByRole('button',{name:'Vorlage speichern'}).click();
  await page.getByRole('alert').filter({hasText:'Request failed (503). Please try again.'}).waitFor();
});

test('workbook localizes HTTP fallback, preserves backend details, and clears discarded error', async t => {
  const {page} = await fixture(t); let attempts=0;
  await page.route('**/mock-api/api/films/fixture-play-1', route => route.fulfill({status:503,json:++attempts===1?{}:{detail:'Request failed (503). Please try again.'}}));
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Breakdown',exact:true}).click();
  await page.getByLabel('Formation for First play', {exact:true}).fill('Draft');
  await page.getByLabel('Formation for First play', {exact:true}).press('Enter');
  await page.getByRole('alert').filter({hasText:'Request failed (503). Please try again.'}).waitFor();
  await page.getByLabel('Language').selectOption('de');
  await page.getByRole('alert').filter({hasText:'Anfrage fehlgeschlagen (503). Bitte versuche es erneut.'}).waitFor();
  assert.equal(await page.getByLabel('Formation für First play', {exact:true}).inputValue(),'Draft');
  await page.getByRole('button',{name:'Erneut versuchen',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Request failed (503). Please try again.'}).waitFor();
  await page.locator('tr').filter({has:page.getByRole('button',{name:'First play',exact:true})}).getByRole('button',{name:'Verwerfen'}).click();
  await page.getByRole('alert').filter({hasText:'Request failed (503). Please try again.'}).waitFor({state:'hidden'});
});

test('German workbook distance validation formats maximum and retains draft without PATCH', async t => {
  const {page} = await fixture(t); let patches=0;
  page.on('request',req=>{if(req.method()==='PATCH' && req.url().includes('/api/films/')) patches++;});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Breakdown',exact:true}).click();
  await page.getByLabel('Language').selectOption('de');
  await page.getByRole('button',{name:'Situation',exact:true}).click();
  const field=page.getByLabel('Distanz für First play');
  await field.fill('2147483648'); await field.press('Enter');
  await page.getByRole('alert').filter({hasText:'Distanz muss eine ganze Zahl zwischen 0 und 2.147.483.647 sein.'}).waitFor();
  assert.equal(await field.inputValue(),'2147483648'); assert.equal(patches,0);
  await page.getByLabel('Sprache').selectOption('en');
  await page.getByRole('alert').filter({hasText:'Distance must be a whole number from 0 to 2,147,483,647.'}).waitFor();
  assert.equal(await page.getByLabel('Distance for First play').inputValue(),'2147483648');
});

managerTest('field choice errors retain provenance and draft through locale switching and retry', async t => {
  const {page} = await fixture(t); let posts=0, deletes=0;
  await page.route('**/mock-api/api/playbook-options**', route => {
    const method=route.request().method();
    if(method==='GET') return route.fulfill({json:[{id:'choice1',field:'formation',value:'Existing'}]});
    if(method==='POST') return route.fulfill({status:503,json:++posts===1?{}:{detail:'Request failed (503). Please try again.'}});
    if(method==='DELETE') return route.fulfill({status:503,json:++deletes===1?{}:{detail:'Request failed (503). Please try again.'}});
  });
  await page.goto(base); await page.getByRole('button',{name:'Playbook',exact:true}).click();
  await page.getByLabel('New field choice').fill('Draft choice');
  await page.getByRole('button',{name:'Add choice'}).click();
  await page.getByRole('alert').filter({hasText:'Request failed (503). Please try again.'}).waitFor();
  await page.getByLabel('Language').selectOption('de');
  await page.getByRole('alert').filter({hasText:'Anfrage fehlgeschlagen (503). Bitte versuche es erneut.'}).waitFor();
  assert.equal(await page.getByLabel('Neue Feldoption').inputValue(),'Draft choice');
  await page.getByRole('button',{name:'Option hinzufügen'}).click();
  await page.getByRole('alert').filter({hasText:'Request failed (503). Please try again.'}).waitFor();
  await page.getByRole('button',{name:'Existing löschen'}).click();
  await page.getByRole('alert').filter({hasText:'Anfrage fehlgeschlagen (503). Bitte versuche es erneut.'}).waitFor();
  await page.getByRole('button',{name:'Existing löschen'}).click();
  await page.getByRole('alert').filter({hasText:'Request failed (503). Please try again.'}).waitFor();
  assert.equal(await page.getByLabel('Neue Feldoption').inputValue(),'Draft choice');
});

managerTest('field choice GET errors follow locale in both playbook and logger without changing backend details', async t => {
  const {page} = await fixture(t); let calls=0;
  await page.route('**/mock-api/api/playbook-options', route => route.fulfill({status:503,json:++calls===1?{}:{detail:'Request failed (503). Please try again.'}}));
  await page.goto(base); await page.getByRole('button',{name:'Playbook',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Request failed (503). Please try again.'}).waitFor();
  await page.getByLabel('Language').selectOption('de');
  await page.getByRole('alert').filter({hasText:'Anfrage fehlgeschlagen (503). Bitte versuche es erneut.'}).waitFor();
  await page.getByRole('tab',{name:'Einheiten',exact:true}).click();
  await page.getByRole('button',{name:/Practice Fixture/}).click();
  await page.locator('.playMetadata').getByRole('alert').filter({hasText:'Request failed (503). Please try again.'}).waitFor();
  await page.getByLabel('Sprache').selectOption('en');
  await page.locator('.playMetadata').getByRole('alert').filter({hasText:'Request failed (503). Please try again.'}).waitFor();
});

test('field choice GET errors retain backend details in the logger across locales', async t => {
  const {page} = await fixture(t);
  await page.route('**/mock-api/api/playbook-options', route => route.fulfill({status:503,json:{detail:'Custom backend failure'}}));
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.locator('.playMetadata').getByRole('alert').filter({hasText:'Custom backend failure'}).waitFor();
  await page.getByLabel('Language').selectOption('de');
  await page.locator('.playMetadata').getByRole('alert').filter({hasText:'Custom backend failure'}).waitFor();
});

test('all plays surfaces stay aligned with long names across viewports and themes', async t => {
  const { page, games, films } = await fixture(t);
  games[0].title = 'Session' + 'LongName'.repeat(20);
  games[0].tags = ['SessionTag'.repeat(20)];
  films[0].title = 'Play' + 'LongName'.repeat(20);
  films[0].tags = ['PlayTag'.repeat(20)];
  await page.goto(base);
  for (const width of [320, 390, 768, 1440]) for (const locale of ['en', 'de']) for (const theme of ['light', 'dark']) {
    await page.setViewportSize({width, height: 900});
    await page.evaluate(({locale, theme}) => {
      localStorage.setItem('filmhub-locale', locale);
      localStorage.setItem('filmhub-theme', theme);
      localStorage.setItem('filmhub:saved-views:v1:team:fixture-team', JSON.stringify([{id:'long', name:'SavedView'.repeat(30), filters:{query:'',fields:{},exact:[],group:'General',sessions:[],type:'',sessionTags:[],playTags:[]}}]));
    }, {locale, theme});
    await page.reload();
    await page.locator('.libraryTabs .allPlaysTab').click();
    await page.locator('.allPlaysList button').first().waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), locale);
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
    await showLibraryPanel(page, locale === 'de' ? 'Filtervorlagen' : 'Filter presets');
    await page.getByRole('button',{name:locale==='de'?'In meine Filter importieren':'Import to My filters'}).click();
    const saved = page.locator('.savedViews select');
    await saved.selectOption('long');
    assert.equal(await saved.locator('option:checked').textContent(), 'SavedView'.repeat(30));
    assert.equal(await page.locator('.savedViews input').inputValue(), 'SavedView'.repeat(30));
    await page.locator('.savedViews').getByRole('button', {name:locale === 'de' ? 'Vorlage anwenden' : 'Apply preset'}).click();
    assert.equal(await page.locator('.allPlaysList li').count(), 5, 'v1 saved view without a season still loads');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await showLibraryPanel(page, locale === 'de' ? 'Filter' : 'Filters');
    const layout = await page.evaluate(() => {
      const rect = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return {left:r.left,right:r.right}; };
      return { viewport: innerWidth, scroll: document.documentElement.scrollWidth, shell:rect('.allPlays'), filter:rect('.allPlays .clipFilterRegister'), tabs:rect('.allPlays .playLogHeader'), workspace:rect('.allPlaysWorkspace'), viewer:rect('.allPlaysViewer'), list:rect('.allPlaysList'), border:getComputedStyle(document.querySelector('.allPlaysList')).borderTopWidth };
    });
    assert.ok(layout.tabs.left - layout.filter.left > 1 && layout.filter.right - layout.tabs.right > 1, `tab header must clear filter outline: ${JSON.stringify(layout)}`);
    assert.ok(layout.scroll <= layout.viewport, JSON.stringify({width, locale, theme, layout}));
    for (const key of ['filter', 'workspace']) for (const edge of ['left','right']) assert.ok(Math.abs(layout[key][edge] - layout.shell[edge]) < 1, JSON.stringify({width, locale, theme, layout}));
    assert.ok(Math.abs(layout.list.right - layout.shell.right) < 1 && Math.abs(layout.viewer.left - layout.shell.left) < 1, JSON.stringify({width, locale, theme, layout}));
    assert.equal(layout.border, '1px');
    if (process.env.FILMHUB_RENDER_DIR) await page.screenshot({path:`${process.env.FILMHUB_RENDER_DIR}/allplays-${width}-${locale}-${theme}.png`, fullPage:true});
  }
});


test('appearance preferences work independently in both account states and languages', async t => {
  for (const signedIn of [true, false]) {
    const { page } = await fixture(t, signedIn);
    await page.setViewportSize({width:320,height:900});
    await page.emulateMedia({colorScheme:'dark'});
    await page.goto(base);
    if (!signedIn) await page.getByRole('button', {name:'Sign in', exact:true}).waitFor();
    const opener = page.locator(signedIn ? '.profileButton' : '.appearanceMenu summary');
    await opener.waitFor();
    async function openPreferences() {
      if (signedIn) {
        if (new URL(page.url()).pathname !== '/profile') await opener.press('Enter');
        await page.getByRole('tab', {name:/^(Preferences|Einstellungen)$/}).click();
      } else {
        await opener.press('Enter');
      }
    }
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    for (const [locale, modeLabel, paletteLabel] of [['en','Mode','Palette'], ['de','Modus','Farbpalette']]) {
      await page.getByLabel(/^(Language|Sprache)$/).selectOption(locale);
      await openPreferences();
      if (signedIn) {
        const button = page.getByRole('button', {name:locale === 'de' ? 'Hellen Modus aktivieren' : 'Switch to light mode'});
        await button.press('Enter');
        await page.getByRole('button', {name:locale === 'de' ? 'Stadion-Orange' : 'Stadium Orange'}).click();
      } else {
        await page.getByLabel(modeLabel).selectOption('light');
        await page.getByLabel(paletteLabel).selectOption('orange');
      }
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
      assert.equal(await page.locator('html').getAttribute('data-palette'), 'orange');
      if (process.env.FILMHUB_RENDER_DIR) await page.screenshot({path:`${process.env.FILMHUB_RENDER_DIR}/appearance-${signedIn}-${locale}-light.png`,fullPage:true});
      await page.reload();
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
      assert.equal(await page.locator('html').getAttribute('data-palette'), 'orange');
      await openPreferences();
      if (signedIn) {
        const button = page.getByRole('button', {name:locale === 'de' ? 'Dunklen Modus aktivieren' : 'Switch to dark mode'});
        await button.press('Space');
        assert.equal(await page.locator('.paletteStatus').innerText(), locale === 'de' ? 'Stadion-Orange · Dunkel' : 'Stadium Orange · Dark');
      } else {
        await page.getByLabel(modeLabel).selectOption('dark');
      }
      assert.equal(await page.locator('html').getAttribute('data-palette'), 'orange');
      if (signedIn) await page.getByRole('button', {name:locale === 'de' ? 'Anthrazit' : 'Charcoal'}).click();
      else await page.getByLabel(paletteLabel).selectOption('charcoal');
      assert.equal(await page.locator('html').getAttribute('data-palette'), 'charcoal');
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.FILMHUB_RENDER_DIR) await page.screenshot({path:`${process.env.FILMHUB_RENDER_DIR}/appearance-${signedIn}-${locale}-dark.png`,fullPage:true});
      if (signedIn) await opener.click(); else await opener.press('Enter');
    }
  }
});

test('paired scheme previews match both modes and remain compact on desktop and phone', async t => {
  const {page} = await fixture(t, true, 'player');
  await page.emulateMedia({colorScheme:'light'});
  await page.goto(base + '/profile');
  await page.getByRole('tab', {name:'Preferences'}).click();
  const panel = page.locator('#account-panel-Preferences');
  const grid = panel.getByRole('group', {name:/^(Color scheme|Farbschema)$/});
  const options = grid.getByRole('button');
  assert.equal(await panel.locator('select:not(#default-session-sort), .profileLanguage, [lang]').count(), 0);
  assert.equal(await page.locator('.accountActions .appearanceMenu').count(), 0);
  assert.deepEqual(await options.allTextContents(), ['Indigo','Charcoal','Stadium Orange','Ocean','Forest','Orchid']);
  const toggle = page.locator('.modeToggle');
  const colors = el => ['--theme-bg','--theme-surface','--theme-accent'].map(k => getComputedStyle(el).getPropertyValue(k));
  const accents = new Set();
  for (const id of ['indigo','charcoal','orange','ocean','forest','orchid']) {
    const option = grid.getByRole('button').filter({has:page.locator('[data-palette="'+id+'"]')});
    await option.press('Enter');
    assert.equal(await options.and(page.locator('[aria-pressed=true]')).count(), 1);
    assert.equal(await option.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('html').getAttribute('data-palette'), id);
    for (const mode of ['light','dark']) {
      const preview = option.locator('.palettePreview[data-theme="'+mode+'"]');
      const current = await page.locator('html').evaluate(colors);
      assert.equal(await page.locator('html').getAttribute('data-theme'), mode);
      assert.deepEqual(await preview.evaluate(colors), current);
      accents.add(current[2]);
      if (mode === 'dark') assert.match(await preview.evaluate(el => getComputedStyle(el).clipPath), /^polygon/);
      await toggle.click();
    }
  }
  assert.equal(accents.size, 12);
  for (const width of [320,350,375,390,540,541,600,610,768,1440]) {
    await page.locator('.localeSwitch select').selectOption(width === 390 ? 'en' : 'de');
    await options.first().click();
    // Nothing may be activated between the resize and the first measurement.
    await page.setViewportSize({width,height:900});
    const bounds = () => options.evaluateAll(items => items.map(el => {
      const r = el.getBoundingClientRect();
      return [r.x,r.y,r.width,r.height];
    }));
    const before = await bounds();
    assert.equal(new Set(before.map(b=>b[0])).size, width <= 540 ? 2 : 3);
    assert.ok(before.every(([x,,w,h])=>w <= 176 && x >= 0 && x+w <= width && Math.abs(h - before[0][3]) < 1));
    const frames = await grid.locator('.paletteFrame').evaluateAll(nodes => nodes.map(el => {
      const r = el.getBoundingClientRect();
      return Math.abs(r.width * 100 / 188 - r.height);
    }));
    assert.ok(frames.every(delta => delta < 1), 'Every thumbnail keeps its aspect ratio after a resize');
    await options.nth(2).click(); // Longest label in both languages.
    assert.deepEqual(await bounds(), before, 'First scheme selection after resize at ' + width);
    await toggle.click();
    assert.deepEqual(await bounds(), before);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  }
  await options.nth(3).click();
  await page.reload();
  await page.locator('.modeToggle').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-palette'), 'ocean');
});

test('header mode follows the system until explicitly chosen, including with blocked storage', async t => {
  const {page} = await fixture(t);
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
    get() { throw new DOMException('Unavailable', 'SecurityError'); },
  }));
  await page.emulateMedia({colorScheme:'light'});
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await page.emulateMedia({colorScheme:'dark'});
  await page.getByRole('button', {name:'Switch to light mode'}).waitFor();
  const player = await page.locator('video').elementHandle();
  await page.locator('.modeToggle').click();
  await page.emulateMedia({colorScheme:'light'});
  await page.emulateMedia({colorScheme:'dark'});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  assert.ok(await player.evaluate(el=>el === document.querySelector('video')));
  await selected(page, 1);
});

test('fixed play choices appear in both filters and both logger windows with usable localized tracks', async t => {
  const {page,films} = await fixture(t);
  films[0].scout.line_to_gain='Historical marker';
  const choices=(root,name)=>root.getByRole('group',{name,exact:true});
  for(const locale of ['en','de']) {
    const de=locale==='de', general=de?'Allgemein':'General', target=de?'Distanz bis':'Distance to';
    const expected=[["O/D",['Offense','Defense']],['Down',de?['1.','2.','3.','4.','PAT']:['1st','2nd','3rd','4th','PAT']],[target,[de?'First Down':'First down',de?'Endzone':'Goal','Historical marker']]];
    await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
    await page.getByLabel(/^(Language|Sprache)$/).selectOption(locale);
    async function check(root, width, tag) {
      await root.getByRole('tab',{name:general,exact:true}).click();
      for(const [name,labels] of expected) assert.deepEqual(await choices(root,name).getByRole('button').allTextContents(),labels);
      async function geometry(tab) {
        const bad=await root.evaluate(el=>[...el.querySelectorAll('.segments button, .playMetadataFields input')].filter(e=>e.offsetWidth).flatMap(e=>{
          const box=e.getBoundingClientRect(), panel=el.getBoundingClientRect();
          return box.left<panel.left-1 || box.right>panel.right+1 || e.scrollWidth>e.clientWidth+1 ? [e.textContent || e.name] : [];
        }));
        assert.deepEqual(bad,[],`${tag}/${tab}/${width}`);
        if(process.env.FILMHUB_RENDER_DIR && locale==='de' && [320,1440].includes(width)) await root.screenshot({path:`${process.env.FILMHUB_RENDER_DIR}/${tag}-${tab}-${width}.png`});
      }
      await geometry('general');
      await root.getByRole('tab',{name:'Offense',exact:true}).click();
      assert.deepEqual(await choices(root,de?'Starke Seite':'Strong side').getByRole('button').allTextContents(),de?['Links','Rechts']:['Left','Right']);
      await geometry('offense');
      await root.getByRole('tab',{name:'Defense',exact:true}).click();
      await geometry('defense');
      await root.getByRole('tab',{name:general,exact:true}).click();
    }
    const log=page.locator('.playMetadata'), clips=page.locator('.clipFilterRegister');
    for (const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:900});
      if (width < 1100) await page.getByRole('button', {name:de ? 'Daten' : 'Play data', exact:true}).click();
      await check(log,width,'logger');
      if (width < 1100) await page.getByRole('button', {name:'Clips',exact:true}).click();
      await showSessionFilters(page);
      await check(clips,width,'clips');
    }
    const popupEvent=page.waitForEvent('popup');
    await log.getByRole('button',{name:de?'Eingabefenster öffnen':'Open entry window'}).click();
    const popup=await popupEvent;
    await popup.setViewportSize({width:390,height:900});
    await check(popup.locator('.playMetadata'),390,'detached');
    await popup.close();
    await page.goto(base); await page.locator('.libraryTabs .allPlaysTab').click();
    const library=page.locator('.allPlays .clipFilterRegister');
    await showLibraryPanel(page, de ? 'Filter' : 'Filters');
    for(const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:900}); await check(library,width,'all-plays');
      const tabs=library.getByRole('tab');
      assert.equal(await tabs.count(),5);
      assert.ok(await tabs.evaluateAll(items=>items.every(tab=>tab.scrollWidth<=tab.clientWidth+1)));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    const historic=choices(library,target).getByRole('button',{name:'Historical marker'});
    await historic.focus(); await page.keyboard.press('Space');
    assert.equal(await historic.getAttribute('aria-pressed'),'true'); assert.equal(await page.locator('.allPlaysList li').count(),1);
    await historic.click(); assert.equal(await page.locator('.allPlaysList li').count(),5);
  }
});

test('workbook fixed choices preserve legacy values and save canonical values, PAT and unset',async t=>{
  const {page,films}=await fixture(t); films[0].scout.line_to_gain='Legacy line';
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Breakdown',exact:true}).click();
  const board=page.locator('.scoutSheet');
  for(const locale of ['en','de']) {
    const de=locale==='de'; await page.getByLabel(/^(Language|Sprache)$/).selectOption(locale);
    const field=(en,german)=>board.getByRole('group',{name:`${de?german:en} ${de?'für':'for'} First play`,exact:true});
    const tab=name=>board.locator('.scoutGroups').getByRole('button',{name,exact:true}).click();
    await tab('Situation');
    const line=field('Line to gain','Ziellinie');
    if(!de) assert.equal(await line.getByRole('button',{name:'Legacy line'}).getAttribute('aria-pressed'),'true');
    const set=async (group,name,check)=>{
      const request=page.waitForRequest(r=>r.method()==='PATCH' && r.url().endsWith('/fixture-play-1'));
      await group.getByRole('button',{name,exact:true}).click(); await request;
      await board.getByText(de?'Alle Änderungen gespeichert':'All changes saved',{exact:true}).waitFor(); check();
    };
    await set(line,de?'Endzone':'First down',()=>assert.equal(films[0].scout.line_to_gain,de?'GL':'FD'));
    const down=field('Down','Down');
    await set(down,'PAT',()=>assert.equal(films[0].down,0)); await set(down,'PAT',()=>assert.equal(films[0].down,null));
    await tab('Offense');
    await set(field('Side','Seite'),de?'Links':'Right',()=>assert.equal(films[0].scout.side,de?'Left':'Right'));
    assert.equal(await field('Pass outcome','Passergebnis').count(),0);
    const result=board.getByLabel(de?'Ergebnis für First play':'Result for First play',{exact:true});
    await result.fill(de?'Catch FD':'Incomplete');
    await result.press('Enter');
    await board.getByText(de?'Alle Änderungen gespeichert':'All changes saved',{exact:true}).waitFor();
    assert.equal(films[0].result,de?'Catch FD':'Incomplete');
    assert.equal(films[0].pass_outcome,null);
  }
})

test('segmented keyboard focus survives autosave and cleared historical values', async t => {
  const { page, films } = await fixture(t);
  films[0].scout.line_to_gain = 'Historical marker';
  let patches = 0;
  await page.route('**/mock-api/api/films/fixture-play-1', async route => {
    if (route.request().method() === 'PATCH') {
      patches++;
      const { scout, ...fields } = route.request().postDataJSON();
      Object.assign(films[0], fields, { scout: { ...films[0].scout, ...scout } });
      await new Promise(resolve => setTimeout(resolve, 150));
      return route.fulfill({ json: films[0] });
    }
    return route.fulfill({ json: films[0] });
  });
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Open entry window', exact: true }).click();
  const popup = await popupPromise;
  await popup.locator('.playMetadata').waitFor();
  const historic = popup.getByRole('group', { name: 'Distance to' }).getByRole('button', { name: 'Historical marker' });
  const patch = popup.waitForRequest(r => r.method() === 'PATCH' && r.url().endsWith('/fixture-play-1'));
  await historic.focus();
  await popup.keyboard.press('Space');
  assert.equal((await patch).postDataJSON().scout.line_to_gain, '');
  await popup.waitForFunction(() => ![...document.querySelectorAll('.segments button')].some(button => button.textContent === 'Historical marker'));
  assert.equal(await popup.evaluate(() => document.activeElement === document.body), false);
  const focus = await popup.evaluate(() => ({ group: document.activeElement?.closest('.segments[aria-label="Distance to"]') !== null, pressed: document.activeElement?.getAttribute('aria-pressed') }));
  assert.deepEqual(focus, { group: true, pressed: 'false' });
  await popup.close();
  await page.getByRole('button', { name: 'Breakdown', exact: true }).click();
  await page.locator('.scoutGroups').getByRole('button', { name: 'Situation', exact: true }).click();
  const pat = page.getByRole('group', { name: 'Down for First play' }).getByRole('button', { name: 'PAT' });
  const rowStatus = page.locator('.scoutSaveCell [role=status]').first();
  await pat.focus();
  await page.keyboard.press('Space');
  assert.equal(await pat.getAttribute('aria-pressed'), 'true');
  await rowStatus.getByText('Saving…').waitFor();
  await rowStatus.getByText('Saved', { exact: true }).waitFor();
  assert.equal(films[0].down, 0);
  assert.equal(patches, 1);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-pressed')), 'true');
  const before = patches;
  await page.keyboard.press('Space');
  await rowStatus.getByText('Saving…').waitFor();
  await rowStatus.getByText('Saved', { exact: true }).waitFor();
  assert.equal(films[0].down, null);
  assert.equal(patches, before + 1);
});

test('all plays playlist follows the viewer frame, not the number of plays', async t => {
  const { page, games, films } = await fixture(t);
  games[0].title = 'Vorbereitung: ' + 'Meisterschaftswochenende'.repeat(2);
  films[0].title = 'Review · Überzahlverteidigung';
  films[1].title = 'Review · Spielzugwiederholung';
  films[1].status = 'failed';
  films.splice(2);
  while (films.length < 79) films.push({...films[0], id:`depth-${films.length}`, title:`Spielzug ${films.length + 1}`});
  await page.goto(base);
  const bytes = await recordFixtureVideo(page);
  await page.route('**/mock-api/api/films/*/video', route => route.fulfill({contentType:'video/webm', body:Buffer.from(bytes)}));
  await page.getByLabel('Language').selectOption('de');
  await page.locator('.libraryTabs .allPlaysTab').click();
  const workspace = page.locator('.allPlaysWorkspace');
  const buttons = workspace.locator('.allPlaysList button');
  const open = workspace.getByRole('button', {name:'In Einheit öffnen'});
  const search = page.locator('.allPlaysSearch input');
  for (const index of [0,1]) {
    await buttons.nth(index).focus();
    await page.keyboard.press('Enter');
    if (index === 0) await page.waitForFunction(() => document.querySelector('.allPlaysViewer video')?.readyState >= 2);
    else await workspace.getByRole('status', {name:''}).filter({hasText:'Vorschau nicht verfügbar.'}).waitFor();
    const heights = new Map();
    for (const count of [79,2]) {
      await search.fill(count === 79 ? '' : 'Review ·');
      assert.equal(await buttons.count(), count);
      assert.equal(await workspace.locator('.allPlaysHeader h3').textContent(), `${games[0].title} · ${films[index].title}`);
      assert.equal(await workspace.locator('.playPosition').textContent(), `${index + 1} / ${count}`);
      for (const [width, height] of [[1440,900],[1440,620],[768,800],[390,800],[320,640]]) {
        await page.setViewportSize({width,height});
        const box = await workspace.evaluate(el => {
          const box = selector => el.querySelector(selector).getBoundingClientRect();
          const viewer = box('.allPlaysViewer'), list = box('ul'), counter = box('.playPosition'), action = box('.playTitleMeta button');
          return {viewerHeight:viewer.height, top:list.top-viewer.top, bottom:list.bottom-viewer.bottom,
            gap:list.top-viewer.bottom, listHeight:list.height, listOverflow:el.querySelector('ul').scrollHeight - el.querySelector('ul').clientHeight,
            actionOffset:(action.top+action.height/2)-(counter.top+counter.height/2), pageOverflow:document.documentElement.scrollWidth-innerWidth};
        });
        assert.ok(Math.abs(box.actionOffset)<1 && box.pageOverflow<=0, JSON.stringify(box));
        if (width === 1440) {
          assert.ok(Math.abs(box.top)<1 && Math.abs(box.bottom)<1, JSON.stringify(box));
          if (count === 79) heights.set(height,box.viewerHeight);
          else assert.equal(box.viewerHeight, heights.get(height));
        } else assert.ok(box.gap>=0 && box.listHeight<=height*.41, JSON.stringify(box));
        if (count === 79) assert.ok(box.listOverflow>0);
        if (process.env.FILMHUB_RENDER_DIR && height!==620) await workspace.screenshot({style:".appTopbar { visibility: hidden; }", path:`${process.env.FILMHUB_RENDER_DIR}/workspace-${index?'unavailable':'playable'}-${count}-${width}.png`});
      }
    }
    await open.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(`${base}/sessions/fixture-session?play=${films[index].id}`);
    await page.goBack();
    await workspace.waitFor();
    assert.equal(await search.inputValue(), 'Review ·');
    assert.equal(await buttons.nth(index).getAttribute('aria-current'),'true');
    await search.fill('');
  }
});

test('compact video toolbar exposes move and delete only for selected videos', async t => {
  const { page } = await fixture(t);
  await page.goto(base);
  await page.getByRole('tab', {name:'Manage videos'}).click();
  const manager = page.locator('.videoManager');
  const toolbar = manager.locator('.videoBulk');
  const action = name => toolbar.getByRole('button', {name,exact:true});
  for (const [width, locale] of [[1440,'en'], [320,'de']]) {
    const de = locale === 'de';
    await page.setViewportSize({width,height:800});
    await page.locator('.localeSwitch select').selectOption(locale);
    const all = action(de ? 'Alle auswählen' : 'Select all');
    const clear = action(de ? 'Auswahl löschen' : 'Clear selection');
    const move = action(de ? 'Ausgewählte Videos verschieben' : 'Move selected videos');
    const remove = action(de ? 'Ausgewählte Videos löschen' : 'Delete selected videos');
    assert.equal(await move.count(), 0);
    assert.equal(await remove.count(), 0);
    assert.ok(await clear.isDisabled());
    assert.ok((await all.innerText()).trim(), 'Select all has a visible label');
    assert.ok((await clear.innerText()).trim(), 'Clear selection has a visible label');
    const info = action(de ? 'Videos auswählen' : 'Selecting videos');
    const tip = toolbar.locator('.videoSelectionHelp');
    await info.click();
    await tip.waitFor();
    const trigger = await info.boundingBox();
    const panel = await tip.boundingBox();
    assert.ok(panel.x >= 0 && panel.x + panel.width <= width + 1);
    assert.ok(panel.x <= trigger.x + trigger.width && panel.x + panel.width >= trigger.x);
    assert.ok(Math.abs(panel.y - trigger.y - trigger.height) <= 16, 'Help opens beside its trigger');
    await page.keyboard.press('Escape');
    await tip.waitFor({state:'hidden'});
    await info.press('Enter');
    await tip.waitFor();
    await toolbar.locator('.videoSelectionCount').click();
    await tip.waitFor({state:'hidden'});
    await all.click();
    assert.equal(await manager.locator('input:checked').count(), 5);
    assert.ok(await move.isDisabled());
    assert.ok(await remove.isEnabled());
    assert.ok(await toolbar.evaluate(el => el.scrollWidth <= el.clientWidth));
    const bounds = await toolbar.boundingBox();
    const filter = await toolbar.getByRole('combobox',{name:de ? 'Einheiten' : 'Sessions', exact:true}).boundingBox();
    assert.ok(bounds.height <= (width === 320 ? 156 : 64));
    if (width === 320) {
      assert.ok(filter.width >= bounds.width - 20, 'The session filter has its own full-width track');
      assert.ok(filter.y + filter.height <= (await all.boundingBox()).y);
    }
    await clear.click();
    assert.equal(await manager.locator('input:checked').count(), 0);
    assert.equal(await remove.count(), 0);
  }
});

function repeatMatchups(games) {
  const match = {title:'RIV vs LAK',session_type:'match',home_team:'RIV',away_team:'LAK'};
  Object.assign(games[0], match, {played_on:'2026-10-03'});
  Object.assign(games[1], match, {played_on:'2026-10-17'});
  games.push({...games[0],id:'undated',played_on:null}, {...games[0],id:'other',title:'Unique game'});
}

test('repeat matchups stay distinct when filtering clips, opening workbook rows and comparing stats', async t => {
  const {page,games,films} = await fixture(t,true,'player',true);
  repeatMatchups(games);
  // Identical titles, clip names, formation and counts must still produce distinct buttons.
  films[2].formation = 'Spread';
  await page.setViewportSize({width:390,height:844});
  await page.goto(base);
  const search = page.getByLabel('Search library');
  await search.fill('2026-10-17');
  await page.getByRole('button',{name:/RIV vs LAK.*Oct 17, 2026/}).waitFor();
  assert.equal(await page.locator('.gameRow').count(),1);
  await page.getByRole('tab',{name:'Clips',exact:true}).tap();
  await showLibraryPanel(page,'Filters','Sessions');
  const before = 'Oct 3, 2026 · RIV vs LAK';
  const after = 'Oct 17, 2026 · RIV vs LAK';
  const option = name => page.getByRole('checkbox',{name,exact:true});
  await option(before).waitFor();
  await option('RIV vs LAK').waitFor();
  await option('Unique game').waitFor();
  const find = page.getByLabel('Find session');
  for (const query of ['oct 17, 2026','2026-10-17']) {
    await find.fill(query);
    assert.equal(await page.locator('.allPlaysFilterChoices input').count(),1);
    await option(after).waitFor();
  }
  await option(after).check();
  await page.getByRole('button',{name:'Filters',exact:true}).tap();
  await page.getByRole('button',{name:'Remove filter: Sessions: '+after,exact:true}).waitFor();
  assert.equal(await page.locator('.allPlaysList li').count(),1);
  assert.match(await page.locator('.allPlaysList li').innerText(),/Oct 17, 2026 · RIV vs LAK/);
  const clip = after+' · First play';
  await page.getByRole('heading',{name:clip,exact:true}).waitFor();
  await page.locator('.libraryBreakdownToggle').tap();
  const workbook = page.locator('.allPlays .scoutSheet');
  await workbook.getByLabel('Formation for '+clip,{exact:true}).waitFor();
  await workbook.getByRole('button',{name:clip,exact:true}).tap();
  await page.getByRole('button',{name:'Open in session'}).tap();
  await page.waitForURL(base+'/sessions/comparison?play=compare-1');
  await page.getByRole('button',{name:'Stats',exact:true}).tap();
  await page.getByLabel('Compare game').selectOption('fixture-session');
  const drill = name => page.getByRole('button',{name:'Formations / motions: Trips, 1 clip in '+name,exact:true});
  await drill(after).waitFor();
  await drill(before).tap();
  await page.waitForURL(base+'/sessions/fixture-session?play=fixture-play-1');
  assert.match(await page.locator('.watchSessionSummary').innerText(),/Oct 3, 2026/);
});

test('repeat matchups identify the source and destination for video management on phones', async t => {
  const {page,games,films} = await fixture(t,true,'coach',true);
  repeatMatchups(games);
  const first = 'Oct 3, 2026 · RIV vs LAK', last = 'Oct 17, 2026 · RIV vs LAK';
  const existing = films.at(-1);
  // After earlier moves, the next upload is stored in position 10 but is Play 4.
  films.push({...existing,id:'compare-2',title:'Snap 2',position:7},
    {...existing,id:'compare-3',title:'Snap 3',position:9});
  const moves = [], deletes = [];
  await page.route('**/mock-api/api/films/assign-session',route=>{
    const body = route.request().postDataJSON();
    moves.push(body);
    const updated = body.film_ids.map(id=>{
      const film = films.find(item=>item.id===id);
      if (film.game_id !== body.game_id) {
        film.position = 1 + Math.max(0,...films.filter(item=>item.game_id===body.game_id).map(item=>item.position));
        film.game_id = body.game_id;
      }
      return film;
    });
    return route.fulfill({json:updated});
  });
  await page.route('**/mock-api/api/films/*',route=>{
    if (route.request().method() !== 'DELETE') return route.fallback();
    const id = new URL(route.request().url()).pathname.split('/').pop();
    deletes.push(id);
    return route.fulfill({status:202,json:{...films.find(item=>item.id===id),status:'deleting'}});
  });
  await page.setViewportSize({width:320,height:740});
  await page.goto(base);
  await page.locator('.organizePlays summary').tap();
  const assign = page.locator('#organize-session');
  await assign.selectOption({label:last});
  assert.equal(await assign.inputValue(),'comparison');
  await page.getByRole('tab',{name:'Manage videos'}).tap();
  const manager = page.locator('.videoManager');
  const filter = manager.getByRole('combobox',{name:'Sessions',exact:true});
  const box = label => manager.getByRole('checkbox',{name:'Select video: '+label,exact:true});
  const actions = label => manager.getByRole('button',{name:'Video actions: '+label,exact:true});
  const destination = manager.getByLabel('Destination session');
  const move = manager.getByRole('button',{name:'Move selected videos'});
  await filter.selectOption({label:first});
  assert.equal(await filter.getAttribute('title'),first);
  await actions('First play · '+first).tap();
  const dialog = page.locator('.clipActionsDialog');
  await dialog.getByText(first,{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Delete clip'}).tap();
  assert.ok((await answerConfirmation(page,'Delete',false)).includes(first));
  await dialog.getByRole('button',{name:'Close clip actions'}).tap();
  await box('First play · '+first).check();
  await destination.selectOption({label:first});
  assert.ok(await move.isDisabled());
  await destination.selectOption({label:last});
  assert.ok(await move.isEnabled());
  assert.equal(await destination.getAttribute('title'),last);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  await filter.selectOption('*');
  await box('First play · '+first).check();
  assert.equal(await destination.inputValue(),'');
  await destination.selectOption({label:last});
  await manager.getByRole('button',{name:'Clear selection'}).tap();
  await box('First play · '+last).check();
  assert.equal(await destination.inputValue(),'');
  await destination.selectOption({label:last});
  assert.ok(await move.isDisabled());
  await box('First play · '+first).check();
  await move.tap();
  await manager.getByText('1 video moved.').waitFor();
  assert.deepEqual(moves,[{game_id:'comparison',film_ids:['fixture-play-1']}]);
  await box('Play 4 · First play · '+last).check();
  assert.equal(await destination.inputValue(),'');
  await manager.getByRole('button',{name:'Delete selected videos'}).tap();
  assert.ok((await answerConfirmation(page,'Delete',false)).includes('Play 4 · First play · '+last));
  await page.getByLabel('Language').selectOption('de');
  await manager.getByRole('combobox',{name:'Einheiten',exact:true}).selectOption({label:'17.10.2026 · RIV vs LAK'});
  for (const number of [1,4]) {
    const row = manager.getByRole('checkbox',{name:`Video auswählen: Spielzug ${number} · First play · 17.10.2026 · RIV vs LAK`,exact:true});
    await row.waitFor();
    assert.equal(await row.locator('..').locator('strong').innerText(),`Spielzug ${number} · First play`);
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  await page.getByLabel('Sprache').selectOption('en');
  await page.getByRole('tab',{name:'Clips',exact:true}).tap();
  await page.getByLabel('Search plays',{exact:true}).fill('First play');
  await page.locator('.libraryBreakdownToggle').tap();
  const sheet = page.locator('.allPlays .scoutSheet');
  await sheet.getByRole('button',{name:last+' · Play 1 · First play',exact:true}).waitFor();
  await sheet.getByRole('button',{name:last+' · Play 4 · First play',exact:true}).tap();
  await page.getByRole('heading',{name:last+' · Play 4 · First play',exact:true}).waitFor();
  await page.getByRole('tab',{name:'Manage videos'}).tap();
  await actions('Play 4 · First play · '+last).tap();
  await dialog.getByRole('heading',{name:'Play 4 · First play',exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Delete clip'}).tap();
  const message = await answerConfirmation(page,'Delete');
  assert.ok(message.includes(last) && message.includes('Play 4 · First play'));
  await box('Play 4 · First play · '+last).locator('..').getByText(/deleting/i).waitFor();
  assert.deepEqual(deletes,['fixture-play-1']);
});

test('same-day and undated sessions use week, season and stable labels across views', async t => {
  const {page,games}=await fixture(t);
  const title='RIV vs LAK';
  Object.assign(games[0],{title,week:7,played_on:'2026-10-03'});
  Object.assign(games[1],{title,week:8,played_on:'2026-10-03'});
  games.push({...games[0],id:'fall',played_on:null,week:null,season:'Fall'},
    {...games[0],id:'spring',played_on:null,week:null,season:'Spring'},
    {...games[0],id:'season-ae3100',played_on:null,week:null,season:''},
    {...games[0],id:'season-3bd000',played_on:null,week:null,season:''});
  const labels = ['Week 7 · Oct 3, 2026','Week 8 · Oct 3, 2026','Fall','Spring','#ae3100','#3bd000']
    .map(hint=>hint+' · '+title);
  await page.goto(base);
  await page.locator('.gameRowEdit').first().waitFor();
  assert.deepEqual((await page.locator('.gameRowEdit').evaluateAll(rows=>rows.map(row=>row.getAttribute('aria-description')))).sort(),[...labels].sort());
  await page.getByRole('tab',{name:'Manage videos'}).click();
  const manager=page.locator('.videoManager');
  await manager.getByRole('button',{name:'Video actions: First play · '+labels[0],exact:true}).click();
  const destination=page.locator('.clipActionsDialog').getByLabel('Destination game');
  for(let i=1;i<labels.length;i++) {
    await destination.selectOption({label:labels[i]});
    assert.equal(await destination.inputValue(),games[i].id);
  }
  await page.getByRole('button',{name:'Close clip actions'}).click();
  await page.getByRole('tab',{name:'Clips',exact:true}).click();
  await showLibraryPanel(page,'Filters','Sessions');
  for (const label of labels) await page.getByRole('checkbox',{name:label,exact:true}).waitFor();
  await page.getByLabel('Find session').fill('Spring');
  assert.equal(await page.locator('.allPlaysFilterChoices input').count(),1);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  await page.getByLabel('Compare game').selectOption({label:labels[1]});
  await page.getByRole('button',{name:'Formations / motions: Trips, 1 clip in '+labels[1],exact:true}).click();
  await page.waitForURL(base+'/sessions/comparison?play=compare-1');
});

test('video manager selects ranges and applies bulk actions safely', async t => {
  const {page, films} = await fixture(t);
  let moved, deletes = [];
  films[2].status = 'processing';
  await page.route('**/mock-api/api/films/assign-session', route => {
    moved = route.request().postDataJSON();
    const updated = moved.film_ids.map(id => {
      const film = films.find(item => item.id === id);
      film.position = 1 + Math.max(0,...films.filter(item=>item.game_id===moved.game_id).map(item=>item.position));
      film.game_id = moved.game_id;
      return film;
    });
    return route.fulfill({json:updated});
  });
  await page.route('**/mock-api/api/films/fixture-play-*', route => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    const id = new URL(route.request().url()).pathname.split('/').pop();
    deletes.push(id);
    if (id === 'fixture-play-2') return route.fulfill({status:409,json:{detail:'fixture failure'}});
    const film = films.find(item => item.id === id);
    film.status = 'deleting';
    return route.fulfill({status:202,json:film});
  });
  await page.goto(base);
  assert.equal(await page.getByRole('heading', {name:'Sessions',exact:true}).count(), 0);
  await page.getByRole('tab', {name:'Clips',exact:true}).click();
  assert.equal(await page.getByRole('heading', {name:'Clips',exact:true}).count(), 0);
  await page.getByRole('tab', {name:'Manage videos'}).click();
  const manager = page.getByRole('region', {name:'Video management'});
  assert.equal(await manager.getByRole('heading', {name:'Manage videos'}).count(), 0);
  const rows = manager.locator('.videoManagerList li');
  const row = title => rows.filter({has:page.getByRole('checkbox', {name:new RegExp(`^Select video: ${title} · Practice Fixture$`)})});
  const first = row('First play'), second = row('Second play'), third = row('Third play');
  const checked = () => manager.locator('.videoManagerList input:checked').count();
  await first.locator('strong').click();
  await third.locator('strong').click({modifiers:['Shift']});
  assert.equal(await checked(), 3);
  assert.equal(await manager.getByRole('button', {name:'Delete selected videos'}).isDisabled(), true);
  await first.getByRole('checkbox').click({modifiers:['Shift']});
  assert.equal(await checked(), 1);
  await third.click({modifiers:['Control']});
  assert.equal(await checked(), 2);
  await second.getByRole('checkbox').check();
  assert.equal(await checked(), 3);
  await first.getByRole('button', {name:/Video actions/}).click();
  assert.equal(await checked(), 3);
  await page.getByRole('button', {name:'Close clip actions'}).click();
  await manager.getByLabel('Destination session').selectOption('comparison');
  await manager.getByRole('button', {name:'Move selected videos'}).click();
  await manager.getByText('3 videos moved.').waitFor();
  assert.deepEqual(new Set(moved.film_ids), new Set(['fixture-play-1','fixture-play-2','fixture-play-3']));
  assert.equal(await checked(), 0);
  await manager.getByRole('combobox', {name:'Sessions',exact:true}).selectOption('comparison');
  await manager.getByRole('checkbox', {name:'Select video: Second play · Comparison Game'}).locator('..').click({modifiers:['Shift']});
  assert.equal(await checked(), 1);
  await manager.getByRole('combobox', {name:'Sessions',exact:true}).selectOption('*');
  assert.equal(await checked(), 0);
  await manager.getByRole('checkbox', {name:'Select video: Play 2 · First play · Comparison Game',exact:true}).check();
  await manager.getByRole('checkbox', {name:'Select video: Second play · Comparison Game'}).check();
  await manager.getByRole('button', {name:'Delete selected videos'}).click();
  assert.match(await answerConfirmation(page, 'Delete', false), /Permanently delete 2 videos/);
  assert.deepEqual(deletes, []);
  await manager.getByRole('button', {name:'Delete selected videos'}).click();
  await answerConfirmation(page, 'Delete');
  await manager.getByRole('alert').getByText('1 video queued for deletion; 1 failed. Please try again.').waitFor();
  assert.deepEqual(deletes, ['fixture-play-1','fixture-play-2']);
  assert.equal(await checked(), 1);
  assert.equal(await manager.getByRole('checkbox', {name:'Select video: Second play · Comparison Game'}).isChecked(), true);
});

for (const mode of ['unauthorized', 'forbidden', 'session-expired']) {
  test(`bulk deletion stops on ${mode} and never resumes`, async t => {
    const {page} = await fixture(t);
    const calls = [];
    let release, started;
    const startedPromise = new Promise(resolve => { started = resolve; });
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/mock-api/api/films/**', async route => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      calls.push(route.request().url());
      started();
      if (mode === 'session-expired') {
        await held;
        return route.fulfill({status:202,json:{id:'fixture-play-1',status:'deleting'}}).catch(() => {});
      }
      return route.fulfill({status:mode === 'unauthorized' ? 401 : 403,json:{detail:'Access denied'}});
    });
    await page.goto(base);
    await page.getByRole('tab', {name:'Manage videos'}).click();
    const manager = page.getByRole('region', {name:'Video management'});
    await manager.getByRole('button', {name:'Select all',exact:true}).click();
    await manager.getByRole('button', {name:'Delete selected videos'}).click();
    await answerConfirmation(page, 'Delete');
    await startedPromise;
    if (mode === 'session-expired') {
      await page.evaluate(() => window.dispatchEvent(new Event('filmhub-session-expired')));
      release();
    }
    if (mode !== 'forbidden') await page.getByRole('button', {name:'Sign in',exact:true}).waitFor();
    else await manager.getByRole('alert').getByText(/operation stopped; 5 videos remain selected/).waitFor();
    await page.waitForTimeout(300);
    assert.equal(calls.length, 1);
    if (mode !== 'forbidden') {
      await page.locator('#account-email').fill('fixture@example.test');
      await page.locator('#account-password').fill('synthetic fixture password');
      await page.getByRole('button', {name:'Sign in',exact:true}).click();
      await page.getByRole('tab', {name:'Manage videos'}).waitFor();
      await page.waitForTimeout(300);
      assert.equal(calls.length, 1);
    }
  });
}

test('profile changes login email and initials, preserving the selected clip and workbook draft', async t => {
  const {page, identity, counts} = await fixture(t);
  Object.assign(identity, {user_id:'coach-a', email:'coach@example.test'});
  const writes = [];
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/mock-api/api/me', async route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const body = route.request().postDataJSON();
    writes.push(body);
    if (body.current_password === 'wrong')
      return route.fulfill({status:400, json:{detail:'Current password is incorrect.'}});
    await pending;
    Object.assign(identity, {username:body.first_name+" "+body.last_name, first_name:body.first_name, last_name:body.last_name, email:body.email.toLowerCase()});
    return route.fulfill({json:identity});
  });
  const button = name => page.getByRole('button', {name, exact:true});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await button('Breakdown').click();
  await page.getByLabel('Formation for First play', {exact:true}).fill('Unsaved motion');
  await button('My profile').click();
  await button('Edit profile').click();
  const editor = page.locator('.profileEditor');
  assert.ok(await button('Save changes').isDisabled());
  await editor.getByLabel('First name').fill('Alexander');
  await editor.getByLabel('Last name').fill('Willert');
  await editor.getByLabel('Email', {exact:true}).fill('New@Example.test');
  const password = editor.getByLabel('Current password');
  await password.fill('wrong');
  await button('Save changes').click();
  await editor.getByRole('alert').getByText('Current password is incorrect.').waitFor();
  assert.equal(await password.inputValue(), '');
  assert.equal(await button('My profile').innerText(), 'FC');
  await page.locator('.localeSwitch select').selectOption('de');
  await editor.getByRole('alert').getByText('Das aktuelle Passwort ist falsch.').waitFor();
  await page.setViewportSize({width:320,height:760});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await editor.getByLabel('Aktuelles Passwort').fill('fixture password');
  const started = page.waitForRequest(request => request.method()==='PATCH' && request.url().endsWith('/api/me'));
  await button('Änderungen speichern').click();
  await started;
  await button('Zurück zum Film').click();
  await button('Mein Profil').click();
  assert.ok(await editor.locator('button[type=submit]').isDisabled());
  assert.ok(await button('Abmelden').isDisabled());
  release();
  await page.getByText('Profil gespeichert.', {exact:true}).waitFor();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], {first_name:'Alexander', last_name:'Willert', email:'New@Example.test', expected_user_id:'coach-a', current_password:'fixture password'});
  assert.equal(await button('Mein Profil').innerText(), 'AW');
  await page.getByText('new@example.test', {exact:true}).waitFor();
  await page.locator('.localeSwitch select').selectOption('en');
  await button('Back to film').click();
  assert.equal(new URL(page.url()).searchParams.get('play'), 'fixture-play-1');
  assert.equal(await page.getByLabel('Formation for First play', {exact:true}).inputValue(), 'Unsaved motion');
  assert.equal(counts.documents, 1);
});

test('players can cancel or save just their name without changing a legacy login', async t => {
  const {page, identity} = await fixture(t, true, 'player');
  Object.assign(identity, {email:'legacy', user_id:'player-a'});
  let writes = 0;
  await page.route('**/mock-api/api/me', route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    writes++;
    assert.deepEqual(route.request().postDataJSON(), {expected_user_id:'player-a', first_name:'New', last_name:'Player'});
    if (writes === 1) return route.fulfill({json:{...identity,username:'Different user',user_id:'other'}});
    identity.username = 'New Player';
    return route.fulfill({json:identity});
  });
  const button = name => page.getByRole('button', {name, exact:true});
  await page.goto(base+'/profile');
  await button('Edit profile').click();
  await page.getByLabel('Username or email').fill('other@example.test');
  await button('Cancel').click();
  assert.equal(writes,0);
  await button('Edit profile').click();
  assert.equal(await page.getByLabel('Username or email').inputValue(),'legacy');
  await page.getByLabel('First name').fill(' New ');
  await page.getByLabel('Last name').fill(' Player ');
  assert.equal(await page.locator('#profile-password').count(),0);
  await button('Save changes').click();
  await page.getByText('Could not update your profile. Please try again.').waitFor();
  assert.equal(await button('My profile').innerText(), 'FC');
  await button('Save changes').click();
  await page.getByText('Profile saved.').waitFor();
  await page.reload();
  await page.getByText('New Player', {exact:true}).waitFor();
  await page.getByText('legacy', {exact:true}).waitFor();
  assert.equal(await button('My profile').innerText(), 'NP');
  for (const mode of ['development','proxy']) {
    identity.mode = mode;
    await page.reload();
    await page.locator('.profilePage').waitFor();
    assert.equal(await button('Edit profile').count(),0);
  }
});

test('unnamed accounts can edit unrelated details before adding a name', async t => {
  const {page,identity} = await fixture(t);
  const id = 'a4b16952-2873-4568-8608-c0781405321a';
  Object.assign(identity,{username:'',user_id:id,email:'member@example.test',is_maintainer:true});
  const updates = [];
  await page.route('**/mock-api/api/me',route=>{
    if(route.request().method()!=='PATCH') return route.fallback();
    const update = route.request().postDataJSON();
    updates.push(update);
    if(update.position) identity.position = update.position;
    if(update.first_name) identity.username = update.first_name+' '+update.last_name;
    return route.fulfill({json:identity});
  });
  const button = name => page.getByRole('button',{name,exact:true});
  await page.goto(base+'/profile');
  await page.locator('.profileName').getByText('#A4B16952').waitFor();
  await button('My profile').locator('svg').waitFor();
  await button('Edit profile').click();
  const first = page.locator('#profile-first-name'), last = page.locator('#profile-last-name');
  assert.equal(await first.inputValue(),'');
  assert.equal(await last.inputValue(),'');
  await page.locator('#profile-position').fill('Safety');
  await button('Save changes').click();
  await page.getByText('Profile saved.').waitFor();
  assert.deepEqual(updates,[{expected_user_id:id,position:'Safety'}]);
  await button('Edit profile').click();
  await last.fill('Lee');
  assert.equal(await first.evaluate(el=>el.checkValidity()),false);
  await first.fill('Sam');
  await button('Save changes').click();
  await page.locator('.profileName').getByText('Sam Lee').waitFor();
  assert.equal(await button('My profile').innerText(),'SL');
  assert.deepEqual(updates[1],{expected_user_id:id,first_name:'Sam',last_name:'Lee'});
});

test('maintainers can edit a blank-name account without copying a login or member reference',async t=>{
  const {page,identity} = await fixture(t);
  Object.assign(identity,{user_id:'owner',is_maintainer:true});
  await stubManagement(page);
  const user = {id:'abcde987-1234',name:'',email:'blank@example.test',memberships:[],disabled:false};
  const updates = [];
  await page.route('**/mock-api/admin/users',route=>route.fulfill({json:[user]}));
  await page.route('**/mock-api/admin/users/*/profile',route=>{
    const update = route.request().postDataJSON();
    updates.push(update);
    user.jersey_number = update.jersey_number;
    return route.fulfill({json:user});
  });
  await page.goto(base+'/profile/admin');
  await page.locator('#admin-account-search').fill('#ABCDE987');
  await page.locator('.adminIdentity strong').getByText('#ABCDE987').waitFor();
  await page.getByRole('button',{name:'Edit user: '+user.email}).click();
  const dialog = page.locator('#admin-user-editor');
  assert.equal(await dialog.locator('#admin-member-first-name').inputValue(),'');
  assert.equal(await dialog.locator('#admin-member-last-name').inputValue(),'');
  await dialog.locator('#admin-member-jersey-number').fill('07');
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(updates,[{expected_actor_id:'owner',expected_name:'',expected_email:user.email,
    expected_profile:{first_name:null,last_name:null,position:null,jersey_number:null},jersey_number:'07'}]);
});

test('profile keeps explicit name boundaries and player details across tabs and reload', async t => {
  const {page,identity} = await fixture(t);
  Object.assign(identity, {user_id:'self',username:'Sam Taylor',email:'coach@example.test',is_maintainer:true});
  const updates = [];
  await page.route('**/mock-api/api/me', async route=>{
    if(route.request().method()!=='PATCH') return route.fallback();
    const update=route.request().postDataJSON();
    updates.push(update);
    if(update.first_name) Object.assign(identity, {first_name:update.first_name, last_name:update.last_name, username:[update.first_name,update.last_name].filter(Boolean).join(' ')});
    for(const key of ['jersey_number','position']) if(key in update) identity[key]=update[key]||null;
    return route.fulfill({json:identity});
  });
  await page.goto(base+'/profile');
  const profile=page.locator('.profilePage');
  const button = name => profile.getByRole('button',{name,exact:true});
  const tab = name => profile.getByRole('tab',{name,exact:true});
  const first = profile.locator('#profile-first-name'), last=profile.locator('#profile-last-name');
  const jersey = profile.locator('#profile-jersey-number'), position = profile.locator('#profile-position');
  const save = button('Save changes');
  for(const name of ['Profile','Preferences','Security']){
    await tab(name).click();
    assert.ok(await button('Log out').isVisible());
    assert.equal(await button('Admin console').count(),0);
    assert.ok(await page.locator('.appTopbar .platformButton').isVisible());
  }
  await button('Edit profile').click();
  assert.equal(await first.inputValue(),'Sam');
  assert.equal(await last.inputValue(),'Taylor');
  await first.fill('María José'); await last.fill('de la Cruz');
  await jersey.fill('A'); await save.click();
  await profile.getByRole('alert').getByText('Use up to three digits for your jersey number.').waitFor();
  assert.equal(updates.length,0);
  await jersey.fill('00');await position.fill('QB / Safety');
  await tab('Preferences').click();await tab('Profile').click();
  assert.equal(await first.inputValue(),'María José');
  await save.click();
  await profile.getByText('María José de la Cruz',{exact:true}).waitFor();
  assert.deepEqual(updates,[{expected_user_id:'self',first_name:'María José',last_name:'de la Cruz',jersey_number:'00',position:'QB / Safety'}]);
  await page.reload();
  await profile.getByText('#00',{exact:true}).waitFor();
  await profile.getByText('QB / Safety',{exact:true}).waitFor();
  await button('Edit profile').click();
  assert.deepEqual(await Promise.all([first,last,jersey,position].map(el=>el.inputValue())),['María José','de la Cruz','00','QB / Safety']);
  await last.fill(''); await first.fill('光'); await jersey.fill(''); await position.fill('');
  await save.click();await profile.getByText('光',{exact:true}).last().waitFor();
  assert.deepEqual(updates[1],{expected_user_id:'self',first_name:'光',last_name:'',jersey_number:'',position:''});
  await page.locator('.localeSwitch select').selectOption('de');
  for(const width of [320,390,540,768,1440]){
    await page.setViewportSize({width,height:844});
    const buttons=await profile.locator('.profileActions button').evaluateAll(elements=>elements.map(el=>{
      const {x,y,right,height}=el.getBoundingClientRect();return {x,y,right,height};
    }));
    assert.equal(buttons.length,2);
    for(const [index,box] of buttons.entries()) {
      assert.equal(box.y,buttons[0].y);
      assert.equal(box.height,buttons[0].height);
      if(index)assert.ok(box.x-buttons[index-1].right<=12,'Account actions stay together');
    }
    for(const key of ['Profile','Preferences','Security']){
      await page.locator('#account-tab-'+key).click();
      assert.ok(await profile.evaluate(el=>document.documentElement.scrollWidth<=innerWidth &&
       [...el.querySelectorAll('button,input')].filter(e=>e.offsetWidth).every(e=>{
         const r=e.getBoundingClientRect();
         return r.x>=0&&r.right<=innerWidth+1&&(!(e instanceof HTMLButtonElement)||e.scrollWidth<=e.clientWidth+1);
       })),key+' at '+width);
    }
  }
});

test('profile avatar upload, replacement, reload and removal respect the signed-in user', async t => {
  const { page, identity } = await fixture(t);
  identity.username = 'Alexander Willert';
  identity.email = 'alexander@example.test';
  const photo = require('node:fs').readFileSync(require.resolve('../frontend/app/apple-icon.png'));
  let writes = 0;
  await page.route('**/mock-api/api/me/avatar**', route => {
    const request = route.request();
    if (request.method() === 'GET') {
      assert.equal(new URL(request.url()).searchParams.get('v'), identity.avatar_version);
      return route.fulfill({ contentType:'image/png', body:photo });
    }
    if (request.method() === 'DELETE') {
      identity.avatar_version = null;
      return route.fulfill({status:204});
    }
    assert.equal(request.method(), 'PUT');
    assert.equal(request.headers()['content-type'], 'image/png');
    assert.deepEqual(request.postDataBuffer(), photo);
    identity.avatar_version = 'photo-' + (++writes);
    return route.fulfill({json:{avatar_version:identity.avatar_version}});
  });
  const button = name => page.getByRole('button', {name, exact:true});
  await page.goto(base);
  const avatar = button('My profile');
  assert.equal(await avatar.innerText(), 'AW');
  await avatar.click();
  await page.waitForURL(base+'/profile');
  await page.getByText(identity.email, {exact:true}).waitFor();
  for (const width of [320,390,481,768,1440]) {
    await page.setViewportSize({width,height:800});
    const geometry = await page.locator('.avatarEditor').evaluate(el=>{
      const text = document.createRange();
      text.selectNodeContents(el.querySelector('.profileAvatar'));
      const initials = text.getBoundingClientRect();
      const camera = el.querySelector('.profileCamera');
      const target = camera.getBoundingClientRect();
      const face = camera.querySelector('svg').getBoundingClientRect();
      const cx = face.x + face.width/2, cy = face.y + face.height/2;
      return {
        gap: Math.hypot(Math.max(0,cx-initials.right),Math.max(0,cy-initials.bottom)) - face.width/2,
        available: target.width>=40 && target.height>=40 && camera.contains(document.elementFromPoint(cx,cy)),
        separate: target.right<=el.querySelector('.profileIdentity').getBoundingClientRect().left &&
          target.bottom<=document.querySelector('.profileActions').getBoundingClientRect().top,
      };
    });
    assert.ok(geometry.gap>=0 && geometry.available && geometry.separate, JSON.stringify({width,geometry}));
  }
  const picker = page.locator('.avatarEditor input[type=file]');
  await picker.setInputFiles({name:'invalid.txt', mimeType:'text/plain', buffer:Buffer.from('invalid')});
  await page.getByRole('alert').filter({hasText:'JPEG, PNG or WebP'}).waitFor();
  assert.equal(writes, 0);
  for (const action of ['Upload photo','Change photo']) {
    const chooser = page.waitForEvent('filechooser');
    await button(action).click();
    await (await chooser).setFiles({name:'photo.png',mimeType:'image/png',buffer:photo});
    await page.waitForFunction(version => {
      const images = [...document.querySelectorAll('.profileAvatar img')];
      return images.length === 2 && images.every(img => img.naturalWidth && img.src.endsWith(version));
    }, action === 'Upload photo' ? 'photo-1' : 'photo-2');
  }
  await page.reload();
  await avatar.locator('img').waitFor();
  await button('Remove photo').click();
  await button('Upload photo').waitFor();
  assert.equal(await avatar.innerText(), 'AW');
  await page.reload();
  assert.equal(await avatar.innerText(), 'AW');
});

test('pending photo changes stay locked across profile navigation and recover on failure', async t => {
  const { page } = await fixture(t);
  const photo = require('node:fs').readFileSync(require.resolve('../frontend/app/apple-icon.png'));
  const button = name => page.getByRole('button', {name, exact:true});
  let release;
  let writes = 0;
  await page.route('**/mock-api/api/me/avatar**', async route => {
    if (route.request().method() === 'GET')
      return route.fulfill({ contentType:'image/png', body:photo });
    writes++;
    await new Promise(resolve => { release = resolve; });
    if (writes === 1) return route.fulfill({json:{avatar_version:'first'}});
    return route.fulfill({status:503, json:{}});
  });
  await page.goto(base);
  await button('My profile').click();
  for (const method of ['PUT','DELETE']) {
    const started = page.waitForRequest(r => r.method() === method && r.url().endsWith('/api/me/avatar'));
    if (method === 'PUT')
      await page.locator('.avatarEditor input[type=file]').setInputFiles({ name:'photo.png', mimeType:'image/png', buffer:photo });
    else await button('Remove photo').click();
    await started;
    await button('Back to film').click();
    await page.getByRole('tab', {name:'Sessions',exact:true}).waitFor();
    await button('My profile').click();
    await page.locator('.avatarEditor').waitFor();
    assert.ok(await page.locator('.avatarEditor input[type=file]').isDisabled());
    for (const action of await page.locator('.avatarActions button').all()) assert.ok(await action.isDisabled());
    release();
    await page.waitForFunction(()=>!document.querySelector('.avatarEditor input[type=file]').disabled);
    await button('Change photo').waitFor();
    assert.ok(await button('Remove photo').isEnabled());
  }
  await page.locator('.avatarEditor').getByRole('alert').waitFor();
  assert.equal(writes, 2);
  assert.match(await page.locator('.profileButton img').getAttribute('src'), /v=first$/);
});

async function stubManagement(page) {
  const calls = [];
  await page.route('**/mock-api/admin/**', async route => {
    const operation = new URL(route.request().url()).pathname.split('/').pop();
    calls.push(operation);
    await route.fulfill({ json: operation === 'diagnostics'
      ? {email_configured:true, email_delivery_failed:false, processing_failures:[]} : [] });
  });
  return calls;
}

for (const maintainer of [true, false]) {
  const path = maintainer ? '/profile/admin' : '/profile/team';
  const action = maintainer ? 'Platform administration' : 'Team members';
  test(`${action} has a reloadable URL, browser history and a safe return to the clip`, async t => {
    const {page, identity, counts} = await fixture(t,true,maintainer?'coach':'manager');
    identity.is_maintainer = maintainer;
    const calls = await stubManagement(page);
    const button = name => page.getByRole('button', {name, exact:true});
    const panel = page.locator(maintainer ? '#admin-panel' : '#team-members-title');
    const profile = page.locator('.profilePage');
    await page.goto(base + '/sessions/fixture-session?play=fixture-play-2');
    await selected(page, 2);
    const baseline = {...counts};
    await button('My profile').click();
    await page.waitForURL(base + '/profile');
    await button(action).click();
    await panel.waitFor();
    assert.equal(page.url(), base + path);
    assert.deepEqual(counts, baseline);
    assert.equal(await page.locator('.playListSelect').first().isVisible(), false);
    await page.reload();
    await panel.waitFor();
    assert.equal(page.url(), base + path);
    await page.goBack();
    await profile.waitFor();
    assert.equal(page.url(), base + '/profile');
    await page.goBack();
    await selected(page, 2);
    await page.goForward();
    await profile.waitFor();
    await page.goForward();
    await panel.waitFor();
    assert.equal(page.url(), base + path);
    if(!maintainer) await button('Invite').click();
    const field = maintainer ? page.locator('#admin-account-search') : page.getByLabel('Email', {exact:true});
    const draft = 'member@example.test';
    const requests = calls.length;
    await field.fill(draft);
    for (const close of [() => page.goBack(), () => button('Back to film').click()]) {
      await button('My profile').click();
      await profile.waitFor();
      assert.equal(await panel.isVisible(), false);
      assert.equal(page.url(), base + '/profile');
      await close();
      await panel.waitFor();
      assert.equal(page.url(), base + path);
      assert.equal(await field.inputValue(), draft);
      assert.equal(calls.length, requests);
    }
    await button('Back to Film Hub').click();
    await selected(page, 2);
    await page.goto(base + path);
    await panel.waitFor();
    await page.evaluate(() => history.replaceState({filmhubProfile:'//example.invalid/unsafe'}, '', location.href));
    await button('Back to Film Hub').click();
    await page.locator('#library-tab-games[aria-selected=true]').waitFor();
    assert.equal(page.url(), base + '/');
    assert.equal(calls.length > 0, maintainer);
  });
}

test('management detour preserves a mounted session filter and queued uploads', async t => {
  const {page, identity, counts} = await fixture(t);
  identity.is_maintainer = true;
  await stubManagement(page);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  const baseline = {...counts};
  const button = name => page.getByRole('button', {name, exact:true});
  await showSessionFilters(page);
  await page.locator('.sessionClipFilters .reviewFilter').click();
  await selected(page, 2);
  await button('Add clips').click();
  await page.locator('#add-plays-panel input[type=file]').setInputFiles({
    name:'queued.webm', mimeType:'video/webm', buffer:Buffer.from('fixture')
  });
  await page.locator('.queueFile strong').waitFor();
  // A position fallback on a closed popover can stall WebKit when hiding its player.
  assert.ok(await page.locator('.shortcutPanel').evaluate(node =>
    !CSS.supports('position-try-fallbacks', 'flip-block') || getComputedStyle(node).positionTryFallbacks === 'none'));
  await button('My profile').click();
  await button('Platform administration').click();
  await page.locator('#admin-panel').waitFor();
  await page.locator('a.teamBrand').click();
  await answerConfirmation(page, 'Discard', false);
  assert.equal(page.url(), base + '/profile/admin');
  await button('Back to Film Hub').click();
  await selected(page, 2);
  assert.equal(await page.locator('.queueFile strong').innerText(), 'queued.webm');
  assert.equal(await page.locator('.reviewFilter').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(counts, baseline);
});

test('management preserves paired clip navigation through console and film reloads', async t => {
  const {page, identity} = await fixture(t);
  identity.is_maintainer = true;
  await stubManagement(page);
  const target = number => `/sessions/fixture-session?play=fixture-play-${number}&entryPair=console-pair`;
  const send = async number => {
    await page.evaluate(number => {
      const channel = new BroadcastChannel('filmhub-play-entry:console-pair');
      channel.postMessage({type:'selection', gameId:'fixture-session', filmId:'fixture-play-' + number});
      channel.close();
    }, number);
    await page.waitForURL(base + target(number));
    await page.locator(`.playListSelect[aria-current=true][aria-label^="Play ${number}:"]`).waitFor();
  };
  const button = name => page.getByRole('button', {name, exact:true});
  await page.goto(base + target(1));
  await page.locator('.playListSelect[aria-current=true]').waitFor();
  await send(2);
  await page.evaluate(() => history.replaceState(null, '', location.href + '&unrelated=private#unrelated'));
  await button('My profile').click();
  await button('Platform administration').click();
  await page.locator('#admin-panel').waitFor();
  assert.equal(page.url(), base + '/profile/admin');
  assert.equal(await page.evaluate(() => history.state.filmhubProfile), target(2));
  await page.reload();
  await page.locator('#admin-panel').waitFor();
  await button('Back to Film Hub').click();
  await page.waitForURL(base + target(2));
  await page.locator('.playListSelect[aria-current=true]').waitFor();
  await send(1);
  await page.reload();
  await page.locator('.playListSelect[aria-current=true]').waitFor();
  await send(2);
});

test('management URLs enforce role checks and restore a teamless maintainer after login', async t => {
  for (const [role, path] of [['player','admin'], ['player','team'], ['coach','admin']]) {
    const {page} = await fixture(t, true, role);
    const calls = await stubManagement(page);
    await page.goto(base + '/profile/' + path);
    await page.locator('.profilePage').waitFor();
    assert.equal(page.url(), base + '/profile');
    assert.equal(await page.locator('.adminConsole, #team-members-title').count(), 0);
    assert.deepEqual(calls, []);
  }
  const {page, identity, counts} = await fixture(t, false);
  Object.assign(identity, {is_maintainer:true, role:'player', team_id:null, team_name:null});
  const calls = await stubManagement(page);
  await page.goto(base + '/profile/admin?section=audit');
  await page.locator('#account-email').fill('maintainer@example.test');
  await page.locator('#account-password').fill('synthetic-password');
  assert.deepEqual(calls, []);
  await page.getByRole('button', {name:'Sign in', exact:true}).click();
  await page.locator('#admin-panel').waitFor();
  assert.equal(page.url(), base + '/profile/admin?section=audit');
  assert.equal(counts.films + counts.games, 0);
  assert.ok(calls.includes('users'));
});

test('profile tabs preserve the film selection and filters without playing the hidden video', async t => {
  const {page} = await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await showSessionFilters(page);
  await page.locator('.clipFilterRegister .reviewFilter').click();
  await selected(page,2);
  await mockDrawingVideo(page);
  await page.locator('video').evaluate(video => video.play());
  await page.getByRole('button', {name:'My profile'}).click();
  await page.getByRole('tab', {name:'Profile', exact:true}).waitFor();
  await page.keyboard.press('Space');
  assert.ok(await page.locator('video').evaluate(video => video.paused));
  await page.getByRole('tab', {name:'Profile', exact:true}).press('ArrowRight');
  await page.getByRole('group', {name:'Color scheme'}).waitFor();
  await page.locator('.localeSwitch select').selectOption('de');
  await page.getByRole('tab', {name:'Sicherheit'}).click();
  await page.getByLabel('Aktuelles Passwort').waitFor();
  await page.waitForURL(base+'/profile?tab=security');
  await page.goBack();
  await page.locator('#account-panel-Preferences').waitFor();
  await page.goBack();
  await page.locator('#account-panel-Profile').waitFor();
  await page.goBack();
  await page.locator('.clipFilterRegister .reviewFilter').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('play'), 'fixture-play-2');
  assert.equal(await page.locator('.reviewFilter').getAttribute('aria-pressed'),'true');
  await page.goForward();
  await page.getByRole('heading', {name:'Mein Profil'}).waitFor();
  await page.goForward();
  await page.locator('#account-panel-Preferences').waitFor();
  await page.goForward();
  await page.locator('#account-panel-Security').waitFor();
  await page.getByRole('button', {name:'Zurück zum Film'}).click();
  await page.locator('.clipFilterRegister .reviewFilter').waitFor();
  assert.equal(await page.locator('.clipMetadataTable tbody tr').count(),1);
});

test('account manager can invite and directly create team members by email', async t => {
  const {page} = await fixture(t,true,'manager');
  let created, invited, delivered = false;
  await page.route('**/mock-api/api/team/members', route => {
    if(route.request().method()==='GET') return route.fulfill({json:[]});
    created = route.request().postDataJSON();
    return route.fulfill({status:201, json:{id:'new-member'}});
  });
  await page.route('**/mock-api/api/team/invitations', route => {
    invited = route.request().postDataJSON();
    return route.fulfill({status:201, json:{link:'https://example.test/#invite=secret', expires_at:'2030-01-01T00:00:00Z', delivered}});
  });
  await page.goto(base);
  await page.getByLabel('My profile', {exact:true}).click();
  await page.getByRole('button', {name:'Team members', exact:true}).click();
  await page.getByRole('heading', {name:'Team members'}).waitFor();
  await page.getByRole('button',{name:'Invite',exact:true}).click();
  await page.getByLabel('Email', {exact:true}).fill('invite@example.com');
  await page.getByLabel('Team role', {exact:true}).selectOption('player');
  await page.getByRole('button', {name:'Send invitation'}).click();
  await page.getByRole('status').filter({hasText:'Email was not sent'}).waitFor();
  assert.deepEqual(invited, {email:'invite@example.com', role:'player', team_id:'fixture-team'});
  delivered = true;
  await page.getByLabel('Email', {exact:true}).fill('sent@example.com');
  await page.getByRole('button', {name:'Send invitation'}).click();
  await page.getByRole('status').filter({hasText:'Invitation email sent'}).waitFor();
  await page.getByRole('group', {name:'Member registration'}).getByRole('button', {name:'Create', exact:true}).click();
  await page.getByLabel('Email', {exact:true}).fill('direct@example.com');
  await page.getByLabel('Password', {exact:true}).fill('a secure password');
  await page.getByLabel('Team role', {exact:true}).selectOption('coach');
  await page.locator('.adminForm').getByRole('button', {name:'Create member', exact:true}).click();
  await page.getByRole('status').filter({hasText:'Member created'}).waitFor();
  assert.deepEqual(created, {email:'direct@example.com', role:'coach', team_id:'fixture-team', password:'a secure password'});
  assert.equal(await page.getByLabel('Password', {exact:true}).inputValue(), '');
  await page.setViewportSize({width:320,height:900});
  await page.getByLabel('Language').selectOption('de');
  await page.getByRole('status').filter({hasText:'Mitglied erstellt'}).waitFor();
  await page.getByRole('button', {name:'Einladen', exact:true}).waitFor();
  await page.getByRole('group', {name:'Mitgliederregistrierung'}).getByRole('button', {name:'Erstellen', exact:true}).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByLabel('Sprache').selectOption('en');
  await page.getByRole('button', {name:'Back to Film Hub'}).click();
  await page.getByRole('tab', {name:'Sessions', exact:true}).waitFor();
});

test('players and non-account coaches cannot access team member creation', async t => {
  for (const role of ['player', 'coach']) {
    const {page} = await fixture(t, true, role);
    if (role === 'coach') await page.route('**/mock-api/api/me', r => r.fulfill({json:{username:'Proxy coach', role:'coach', mode:'proxy', team_id:'fixture-team'}}));
    await page.goto(base);
    await page.getByLabel('My profile', {exact:true}).click();
    assert.equal(await page.getByRole('button', {name:'Team members', exact:true}).count(), 0);
  }
});

test('account password change validates confirmation and submits current password', async t => {
  const { page } = await fixture(t);
  let body;
  await page.route('**/mock-api/auth/change-password', route => {
    body = route.request().postDataJSON();
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto(base);
  await page.getByLabel('My profile').click();
  await page.getByRole('tab', { name: 'Security', exact: true }).click();
  const submit = page.locator('form').getByRole('button', { name: 'Change password' });
  const style = await submit.evaluate(el => { const s = getComputedStyle(el), r = el.getBoundingClientRect(); return {height:r.height, radius:parseFloat(s.borderRadius), background:s.backgroundColor}; });
  assert.ok(style.height >= 40 && style.radius < style.height / 2 && style.background !== 'rgba(0, 0, 0, 0)');
  await page.getByLabel('Current password').fill('current password');
  await page.getByLabel('New password', { exact: true }).fill('new password value');
  await page.getByLabel('Confirm password').fill('different password');
  await page.locator('form').getByRole('button', { name: 'Change password' }).click();
  await page.getByRole('alert').filter({ hasText: 'The passwords do not match.' }).waitFor();
  await page.locator('.localeSwitch select').selectOption('de');
  await page.getByRole('alert').filter({ hasText: 'Die Passwörter stimmen nicht überein.' }).waitFor();
  await page.locator('.localeSwitch select').selectOption('en');
  await page.getByLabel('Confirm password').fill('new password value');
  await page.locator('form').getByRole('button', { name: 'Change password' }).click();
  await page.getByRole('status').filter({ hasText: 'Password changed.' }).waitFor();
  assert.deepEqual(body, { current_password: 'current password', password: 'new password value' });
  assert.equal(await page.getByLabel('Current password').inputValue(), '');
});

test('session upload source panels match dimensions in both themes', async t => {
  const { page } = await fixture(t);
  await page.route('**/mock-api/api/pcloud/resolve', route => route.fulfill({ json: { url: 'https://c1.pcloud.com/video.mp4', filename: 'long'.repeat(39) + '.mp4', name:'long'.repeat(39)+'.mp4', files:[{fileid:'13',name:'long'.repeat(39)+'.mp4',size:400,folders:[]}], skipped:0 } }));
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['light', 'dark']) {
      await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
      await selected(page, 1);
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
      await page.getByRole('button', { name: 'Add clips', exact: true }).click();
      const session = page.locator('#add-plays-panel');
      const sourceBoxes = await Promise.all(['Local files', 'pCloud', 'Close upload panel'].map(name => session.getByRole('button', { name: new RegExp(name) }).boundingBox()));
      assert.ok(sourceBoxes.every(box => box && Math.abs(box.y - sourceBoxes[0].y) < 1), 'source choices and close share a row');
      await checkPanels(session);
    }
  }
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  await page.getByLabel(/^(Language|Sprache)$/).selectOption('de');
  await page.getByRole('button', { name: 'Clips hinzufügen', exact: true }).click();
  const germanPanel = page.locator('#add-plays-panel');
  assert.ok(await germanPanel.locator('.uploadSource').evaluateAll(buttons => buttons.every(button => {
    const range = document.createRange();
    range.selectNodeContents(button);
    return range.getBoundingClientRect().height <= 20 && button.scrollWidth <= button.clientWidth + 1;
  })), 'German source names stay on one line at 320px');
  const localText = await germanPanel.getByText('Videos hier ablegen', { exact: true }).boundingBox();
  const chooser = await germanPanel.getByText('Dateien auswählen', { exact: true }).boundingBox();
  assert.ok(localText && chooser && localText.y < chooser.y + chooser.height && chooser.y < localText.y + localText.height, 'German local controls share a row');
  assert.ok(await germanPanel.locator('.dropClips > span').evaluate(el => el.scrollWidth <= el.clientWidth + 1),
    'German drop hint must not overlap the file picker at 320px');
  await germanPanel.getByRole('button', { name: /pCloud/ }).click();
  const link = await germanPanel.getByLabel('pCloud-Datei- oder Ordnerlink').boundingBox();
  const action = await germanPanel.getByRole('button', { name: 'Link öffnen' }).boundingBox();
  assert.ok(link && action && action.x >= link.x + link.width - 1, 'German download action remains right of link');
  assert.ok(await germanPanel.evaluate(el => el.scrollWidth <= el.clientWidth), 'German upload controls fit');
  async function checkPanels(container) {
    await container.getByRole('button', { name: /Local files/ }).click();
    const local = await container.locator('.dropClips').boundingBox();
    const localText = await container.getByText('Drop videos here', { exact: true }).boundingBox();
    const chooseFiles = await container.getByText('Choose files', { exact: true }).boundingBox();
    assert.ok(localText && chooseFiles && localText.y < chooseFiles.y + chooseFiles.height && chooseFiles.y < localText.y + localText.height, `local text and chooser share a row ${JSON.stringify({localText, chooseFiles})}`);
    await container.getByRole('button', { name: /pCloud/ }).click();
    const cloud = await container.locator('.pcloudImport').boundingBox();
    const cloudLabel = await container.locator('.pcloudImport > label').boundingBox();
    assert.ok(cloud && cloudLabel && cloudLabel.y - cloud.y <= 12, 'cloud link label is top aligned');
    assert.ok(cloud.height <= 54, 'empty source panel is compact');
    const linkInput = await container.getByLabel('pCloud file or folder link').boundingBox();
    const linkButton = await container.getByRole('button', { name: 'Open link' }).boundingBox();
    assert.ok(linkInput && linkButton && linkButton.x >= linkInput.x + linkInput.width - 1 && Math.abs(linkInput.y - linkButton.y) < 1, 'download action is beside the link');
    assert.ok(local && cloud);
    assert.ok(Math.abs(local.width - cloud.width) < 1, 'source panel widths match');
    assert.ok(Math.abs(local.height - cloud.height) < 1, 'source panel heights match');
    assert.ok(await container.locator('.pcloudImport').evaluate(el => el.scrollWidth <= el.clientWidth), 'cloud controls fit');
    await container.getByLabel('pCloud file or folder link').fill('https://u.pcloud.link/publink/show?code=test');
    await container.getByRole('button', { name: 'Open link' }).click();
    await container.getByRole('link', { name: /Download long/ }).waitFor();
    assert.ok(await container.locator('.pcloudImport').evaluate(el => el.scrollWidth <= el.clientWidth), 'resolved cloud filename fits');
  }
});

test('scouting columns sort display independently and QB remains editable and filterable', async t => {
  const { page, films } = await fixture(t);
  films[0].scout.quarterback = 'QB 12';
  films[1].scout.quarterback = 'QB 3';
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  const metadata = page.getByRole('form', { name: 'Play information for First play' });
  await metadata.getByRole('tab', { name: 'General' }).click();
  await metadata.getByRole('combobox', { name: 'Quarterback' }).waitFor();
  await page.getByText('Columns', { exact: true }).click();
  await page.getByLabel('Quarterback', { exact: true }).last().check();
  await page.locator('.clipMetadataTable thead').getByRole('button', { name: 'Sort by Quarterback' }).click();
  const rows = page.locator('.clipMetadataTable tbody tr');
  assert.match(await rows.nth(0).textContent(), /QB 3/);
  assert.match(await rows.nth(1).textContent(), /QB 12/);
  await page.getByRole('button', { name: 'Next play', exact: true }).click();
  await selected(page, 2);
  await showSessionFilters(page);
  await page.getByRole('region', { name: 'Clip filters' }).getByRole('tab', { name: /Offense/ }).click();
  await page.getByRole('region', { name: 'Clip filters' }).getByRole('combobox', { name: 'Quarterback' }).fill('QB 3');
  assert.equal(await rows.count(), 1);
  assert.match(await rows.first().textContent(), /Second play/);
});

test('removing a custom choice keeps saved plays and does not restore it from history', async t => {
  const { page, films } = await fixture(t);
  films[0].formation = 'Typo';
  films[1].formation = 'Typo';
  let choices = [{id:'choice-1', field:'formation', value:'Typo'}];
  await page.route('**/mock-api/api/playbook-options**', route => {
    if (route.request().method() === 'DELETE') { choices = []; return route.fulfill({status:204}); }
    return route.fulfill({json:choices});
  });
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  const form = page.getByRole('form', {name:'Play information for First play'});
  const formation = form.getByRole('combobox', {name:'Formation'});
  for (const locale of ['de','en']) {
    await page.locator('.localeSwitch select').selectOption(locale);
    const combo = page.locator('.playMetadata').getByRole('combobox', {name:'Formation', exact:true});
    await combo.click();
    const remove = page.getByRole('button', {name:locale==='de'?'Löschen Typo':'Delete Typo', exact:true});
    await remove.focus();
    await page.keyboard.press('Enter');
    const prompt = page.getByRole('alertdialog');
    await prompt.waitFor();
    assert.equal(await prompt.locator('.confirmMessage').textContent(), locale==='de'
      ? '„Typo“ löschen? Bestehende Spielzugdaten bleiben unverändert.'
      : 'Delete “Typo”? Existing play data will not change.');
    await page.keyboard.press('Escape');
    await prompt.waitFor({state:'detached'});
    assert.ok(await combo.evaluate(el=>document.activeElement===el));
    assert.equal(await combo.inputValue(),'Typo');
    assert.equal(choices.length,1);
  }
  await formation.click();
  const deleted = page.waitForResponse(r => r.url().endsWith('/playbook-options/choice-1') && r.request().method() === 'DELETE');
  await form.getByRole('button', {name:'Delete Typo'}).click();
  assert.equal(await answerConfirmation(page, 'Delete'), 'Delete “Typo”? Existing play data will not change.');
  assert.equal((await deleted).status(), 204);
  await form.getByRole('button', {name:'Delete Typo'}).waitFor({state:'detached'});
  assert.equal(films[0].formation, 'Typo');
  assert.equal(films[1].formation, 'Typo');
  await formation.click();
  await form.getByRole('option', {name:'Typo', exact:true}).waitFor({state:'detached'});
});

test('sorting leaves visible clip columns in place', async t => {
  const { page } = await fixture(t);
  const headers = page.locator('.clipMetadataTable thead th');
  const bounds = () => headers.evaluateAll(cells => cells.map(cell => ({
    left: cell.offsetLeft, width: cell.getBoundingClientRect().width,
  })));
  for (const width of [1440, 320]) {
    await page.setViewportSize({width, height:800});
    await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
    await selected(page, 1);
    const original = await bounds();
    for (const [label, direction] of [
      ['Down & Distance', 'ascending'], ['Down & Distance', 'descending'], ['Formation', 'ascending'],
    ]) {
      const header = headers.filter({has: page.getByRole('button', {name:'Sort by ' + label, exact:true})});
      await header.getByRole('button').click();
      assert.equal(await header.getAttribute('aria-sort'), direction);
      assert.deepEqual(await bounds(), original, `${width}px: sorting ${label} ${direction}`);
    }
  }
});

test('down and distance sort keeps missing values last and clears when hidden', async t => {
  const { page, films } = await fixture(t);
  Object.assign(films[0], {down:null, distance:null});
  Object.assign(films[1], {down:0, distance:10});
  Object.assign(films[2], {down:1, distance:2});
  await page.goto(`${base}/sessions/fixture-session?play=fixture-play-1`);
  await selected(page, 1);
  const rows = page.locator('.clipMetadataTable tbody tr');
  const sort = page.getByRole('button', {name:'Sort by Down & Distance'});
  await sort.click();
  assert.match(await rows.nth(0).textContent(), /Second play/);
  assert.match(await rows.nth(2).textContent(), /First play/);
  await sort.click();
  assert.match(await rows.nth(0).textContent(), /Third play/);
  assert.match(await rows.nth(2).textContent(), /First play/);
  await page.getByText('Columns', {exact:true}).click();
  await page.locator('.columnPicker').getByRole('checkbox', {name:'Down & Distance', exact:true}).uncheck();
  assert.match(await rows.nth(0).textContent(), /First play/);
  assert.equal(await page.locator('.clipMetadataTable th[aria-sort]').count(), 0);
});

test('text annotations autosave multiline safely and retain undo at frame', async t => {
  const { page } = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1); await mockDrawingVideo(page);
  await page.getByRole('button', {name:'Draw', exact:true}).click();
  await page.getByRole('button', {name:'Add text annotation'}).click();
  const bounds = await page.getByLabel('Video drawing surface').boundingBox();
  await page.mouse.move(bounds.x+bounds.width*.5,bounds.y+bounds.height*.65);
  await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width*.85,bounds.y+bounds.height*.9,{steps:5});
  await page.mouse.up();
  await page.getByLabel('Annotation text').fill('Read this\n<script>safe</script>');
  const saved = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/drawings'));
  await page.getByLabel('Annotation text').press('Enter');
  const request = await saved;
  const shape = request.postDataJSON().shapes[0];
  assert.equal(shape.type, 'text');
  assert.equal(shape.points.length, 1);
  assert.equal(shape.text, 'Read this\n<script>safe</script>');
  await page.waitForFunction(() => !document.querySelector('.drawingDirty'));
  assert.equal(await page.locator('.drawingCardText').count(), 1);
  assert.equal(await page.locator('.drawingCard script').count(), 0);
  await page.getByRole('button', {name:'Undo', exact:true}).click();
  assert.equal(await page.locator('.drawingCard').count(), 0);
  await page.getByRole('button', {name:'Redo', exact:true}).click();
  await page.waitForFunction(() => !document.querySelector('.drawingDirty'));
  await page.reload(); await selected(page,1); await mockDrawingVideo(page);
  await page.getByRole('button', {name:'Drawing at 2.000s'}).click();
  assert.match(await page.locator('.drawingCardText').textContent(), /<script>safe<\/script>/);
  assert.equal(await page.locator('video').evaluate(video => video.paused), true);
});

test('text cards accept blur, move after reload and delete one card with undo', async t => {
  const {page} = await fixture(t);
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1); await mockDrawingVideo(page);
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  await page.getByRole('button',{name:'Add text annotation'}).click();
  const surface=page.getByLabel('Video drawing surface');
  let rect=await surface.boundingBox();
  await surface.click({position:{x:rect.width*.12,y:rect.height*.3}});
  await page.getByLabel('Annotation text').fill('Blur accepted');
  await surface.click({position:{x:rect.width*.92,y:rect.height*.95}});
  await page.getByText('Blur accepted').waitFor();
  assert.equal(await page.getByLabel('Annotation text').count(),0);
  await page.waitForFunction(()=>!document.querySelector('.drawingDirty'));
  await page.reload(); await selected(page,1); await mockDrawingVideo(page);
  await page.getByRole('button',{name:'Drawing at 2.000s'}).click();
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  const card=page.locator('.drawingCard').first();
  assert.match(await card.textContent(),/Fixture Coach/);
  const before=await card.boundingBox();
  await page.mouse.move(before.x+40,before.y+15); await page.mouse.down();
  await page.mouse.move(before.x+120,before.y+40,{steps:5}); await page.mouse.up();
  await page.waitForFunction(()=>!document.querySelector('.drawingDirty'));
  const after=await card.boundingBox(); assert.ok(after.x > before.x+20);
  await page.getByRole('button',{name:'Delete text annotation'}).click();
  assert.equal(await card.count(),0);
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await card.waitFor();
  await page.waitForFunction(()=>!document.querySelector('.drawingDirty'));
  await page.reload(); await selected(page,1); await mockDrawingVideo(page);
  await page.getByRole('button',{name:'Drawing at 2.000s'}).click();
  await page.getByText('Blur accepted').waitFor();
  const persisted=await page.locator('.drawingCard').boundingBox();
  assert.ok(persisted.x > before.x+20);
});

test('text cards stay mounted and visible across delayed create and move saves', async t => {
  const {page}=await fixture(t); let release, notify;
  let held=new Promise(resolve=>{release=resolve}); let started=new Promise(resolve=>{notify=resolve});
  await page.route('**/mock-api/api/films/fixture-play-1/drawings**',async route=>{
    if(['POST','PUT'].includes(route.request().method())) {notify();await held;}
    await route.fallback();
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page);
  await page.getByRole('button',{name:'Draw',exact:true}).click();await page.getByRole('button',{name:'Add text annotation'}).click();
  const surface=page.getByLabel('Video drawing surface');const bounds=await surface.boundingBox();
  await surface.click({position:{x:bounds.width*.1,y:bounds.height*.2}});await page.getByLabel('Annotation text').fill('Stable card');await page.getByLabel('Annotation text').press('Enter');
  const card=page.locator('.drawingCard');await card.waitFor();await started;
  await card.evaluate(el=>{window.cardNode=el;window.cardLost=false;window.cardWatcher=new MutationObserver(()=>{if(!el.isConnected||!el.getClientRects().length)window.cardLost=true});window.cardWatcher.observe(document.body,{subtree:true,childList:true,attributes:true});});
  release();await page.waitForFunction(()=>!document.querySelector('.drawingDirty'));await page.waitForTimeout(100);
  assert.equal(await card.evaluate(el=>el===window.cardNode&&!window.cardLost),true);
  held=new Promise(resolve=>{release=resolve});started=new Promise(resolve=>{notify=resolve});
  const before=await card.boundingBox();await page.mouse.move(before.x+30,before.y+15);await page.mouse.down();await page.mouse.move(before.x+80,before.y+35,{steps:5});await page.mouse.up();await started;
  const moved=await card.boundingBox();release();await page.waitForFunction(()=>!document.querySelector('.drawingDirty'));await page.waitForTimeout(100);
  const after=await card.boundingBox();assert.equal(await card.evaluate(el=>el===window.cardNode&&!window.cardLost),true);assert.ok(Math.abs(after.x-moved.x)<1);
});

test('team comments preserve authors and follow selected play for players', async t => {
  const {page} = await fixture(t, true, 'player');
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  const comments = page.getByRole('complementary', {name:'Team comments'});
  await comments.getByLabel('Your comment').fill('First note');
  await comments.getByRole('button', {name:'Post comment'}).click();
  await comments.locator('article').getByText('First note',{exact:true}).waitFor();
  await comments.getByLabel('Your comment').fill('Second note');
  await comments.getByRole('button', {name:'Post comment'}).click();
  await comments.locator('article').getByText('Second note',{exact:true}).waitFor();
  assert.deepEqual(await comments.locator('article p').allTextContents(), ['Second note','First note']);
  assert.deepEqual(await comments.locator('article strong').allTextContents(), ['Fixture Coach','Fixture Coach']);
  await page.getByRole('button', {name:'Play 2: Second play'}).click();
  await selected(page,2);
  await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  await comments.getByText('No comments on this play yet.').waitFor();
  await page.getByRole('button', {name:'Play 1: First play'}).click();
  await selected(page,1);
  await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  await comments.locator('article').getByText('Second note',{exact:true}).waitFor();
  assert.deepEqual(await comments.locator('article p').allTextContents(), ['Second note','First note']);
});

test('discussion shows the new comment on top after posting from a scrolled thread and reloading', async t => {
  const {page}=await fixture(t);
  const thread=Array.from({length:20},(_,i)=>({
    id:String(20-i),film_id:'fixture-play-1',author:'Coach',body:'Note '+(20-i),
    created_at:new Date(Date.UTC(2026,0,20-i)).toISOString(),can_delete:false,
  }));
  await page.route('**/mock-api/api/films/fixture-play-1/comments',route=>{
    const request=route.request();
    if(request.method()==='GET') return route.fulfill({json:thread});
    assert.equal(request.method(),'POST');
    const note={...thread[0],id:'21',body:request.postDataJSON().body,created_at:'2026-01-21T00:00:00Z',can_delete:true};
    thread.unshift(note);
    return route.fulfill({status:201,json:note});
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  const discussion=page.getByRole('tab',{name:'Discussion'});
  await discussion.click();
  const list=page.locator('.commentList');
  const first=list.locator('article').first();
  await first.getByText('Note 20',{exact:true}).waitFor();
  assert.ok(await list.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop>0;}));
  await page.getByLabel('Your comment').fill('Latest note');
  await page.getByRole('button',{name:'Post comment'}).click();
  await first.getByText('Latest note').waitFor();
  assert.equal(await list.evaluate(el=>el.scrollTop),0);
  assert.equal(await list.locator('article').count(),21);
  await page.reload();
  await discussion.click();
  await first.getByText('Latest note').waitFor();
  assert.equal(await list.locator('article p').nth(1).innerText(),'Note 20');
});

test('text placement preserves short right-side anchors and fits long text', async t => {
  const {page} = await fixture(t);
  await page.setViewportSize({width:320,height:800});
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1); await mockDrawingVideo(page);
  await page.getByRole('button', {name:'Draw', exact:true}).click();
  await page.getByRole('button', {name:'Add text annotation'}).click();
  let surface = page.getByLabel('Video drawing surface');
  let bounds = await surface.boundingBox();
  await surface.click({position:{x:bounds.width * .8,y:bounds.height * .8}});
  await page.getByLabel('Annotation text').fill('QB');
  await page.getByLabel('Annotation text').press('Enter');
  const short = page.locator('.drawingCard').first();
  await short.waitFor();
  assert.match(await short.textContent(), /Fixture Coach/);
  bounds = await surface.boundingBox();
  await surface.click({position:{x:bounds.width * .1,y:bounds.height * .25}});
  // Emulate WebKit's follow-up mouse press landing on the editor padding.
  await page.locator('.drawingTextBox').click({position:{x:4,y:50}});
  assert.ok(await page.locator('.drawingTextBox textarea:focus').isVisible());
  await page.getByLabel('Annotation text').fill('W'.repeat(120));
  await page.getByLabel('Annotation text').press('Enter');
  const long = page.locator('.drawingCard').last();
  await long.waitFor();
  const textBox = await long.boundingBox();
  const svgBox = await surface.boundingBox();
  assert.ok(textBox.x >= svgBox.x - 1 && textBox.x + textBox.width <= svgBox.x + svgBox.width + 1);
});
test('changing language during a comment post does not reload or lose it', async t => {
  const {page} = await fixture(t);
  let release, started;
  const wait = new Promise(resolve => {release = resolve;});
  const postStarted = new Promise(resolve => {started = resolve;});
  let gets = 0;
  await page.route('**/mock-api/api/films/fixture-play-1/comments', async route => {
    if (route.request().method() === 'GET') { gets++; return route.fulfill({json:[]}); }
    started(); await wait;
    return route.fulfill({status:201, json:{id:'held-comment', film_id:'fixture-play-1', author:'Fixture Coach', body:'Saved through switch', created_at:'2026-01-01T00:00:00Z'}});
  });
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1'); await selected(page,1);
  await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  const comments = page.getByRole('complementary', {name:'Team comments'});
  await comments.getByLabel('Your comment').fill('Saved through switch');
  await comments.getByRole('button', {name:'Post comment'}).click();
  await postStarted;
  const getsBeforeLanguageChange = gets;
  await page.getByLabel('Language').selectOption('de');
  release();
  await page.getByText('Saved through switch').waitFor();
  assert.ok(getsBeforeLanguageChange >= 1);
  assert.equal(gets, getsBeforeLanguageChange);
});

test('comments remain below metadata and hide with wide video without losing draft', async t => {
  const {page} = await fixture(t);
  await page.setViewportSize({width:1440,height:900});
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1'); await selected(page,1);
  await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  const comments = page.getByRole('complementary', {name:'Team comments'});
  await comments.getByLabel('Your comment').fill('Unsent draft');
  const metadataBox = await page.locator('.reviewDetails .playMetadata').boundingBox();
  const commentBox = await comments.boundingBox();
  assert.ok(commentBox.y >= metadataBox.y + metadataBox.height - 1);
  assert.ok(Math.abs(commentBox.x - metadataBox.x) < 2);
  await page.getByRole('button', {name:'Expand video to browser width'}).click();
  assert.equal(await comments.isVisible(), false);
  await page.getByRole('button', {name:'Restore video and play information'}).click();
  assert.equal(await comments.getByLabel('Your comment').inputValue(), 'Unsent draft');
});

test('discussion tab fits compact header and long threads do not stretch video', async t => {
  const {page}=await fixture(t);
  await page.route('**/mock-api/api/films/fixture-play-1/comments', route=>route.fulfill({json:Array.from({length:25},(_,i)=>({id:String(i),film_id:'fixture-play-1',author:'Coach',body:'A long discussion '.repeat(20),created_at:'2026-01-01'}))}));
  await page.setViewportSize({width:320,height:800});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1'); await selected(page,1);
  for(const language of ['en','de']) {
    await page.getByLabel(/^(Language|Sprache)$/).selectOption(language);
    const header=page.locator('.gameViews');
    const buttons=header.locator('button'); const bounds=await buttons.evaluateAll(items=>items.map(el=>{const b=el.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom}}));
    const outer=await header.boundingBox();
    assert.ok(bounds.every(b=>b.left>=outer.x-0.1 && b.right<=outer.x+outer.width+0.1 && Math.abs(b.top-bounds[0].top)<2));
    assert.ok(bounds.slice(0,4).every(b=>b.right-b.left>=44));
    assert.ok(bounds.every((b,i)=>!i || b.left>=bounds[i-1].right));
    assert.ok(bounds.every(b=>b.bottom-b.top>=44));
    const comment=header.getByRole('button',{name:language==='de'?'Dialog':'Discussion',exact:true});
    const videoBefore=await page.locator('.cinemaPlayer video').boundingBox();
    await comment.click(); await page.locator('.commentList article').first().waitFor();
    const videoAfter=await page.locator('.cinemaPlayer video').boundingBox();
    assert.equal(videoAfter.height,videoBefore.height);
    assert.ok(await page.locator('.commentList').evaluate(el=>el.scrollHeight>el.clientHeight));
    await header.getByRole('button',{name:language==='de'?'Daten':'Play data',exact:true}).click();
    const logTabs = page.locator('.reviewDetails .playLogHeader [role=tab]');
    const widths = await logTabs.evaluateAll(tabs=>tabs.map(tab=>tab.getBoundingClientRect().width));
    assert.equal(widths.length, 3);
    assert.ok(widths.every(width => width >= 44));
    assert.ok(Math.abs(widths[1] - widths[2]) < 2);
    await page.locator('.reviewDetails').getByRole('tab',{name:language==='de'?'Allgemein':'General',exact:true}).click();
  }
});


test('logger controls remain evenly sized at desktop and phone widths', async t => {
  const {page}=await fixture(t);
  for(const width of [320,1440]) {
    await page.setViewportSize({width,height:900}); await page.goto(base+'/sessions/fixture-session?play=fixture-play-1'); await selected(page,1);
    if (width < 1100) await page.getByRole('button', {name:'Play data',exact:true}).click();
    const form=page.getByRole('form',{name:'Play information for First play'});
    if(width === 1440) { const details=await page.locator('.reviewDetails').boundingBox(); const player=await page.locator('.cinemaPlayer').boundingBox(); assert.ok(Math.abs(details.height-player.height)<2); }
    const distance=await form.getByLabel('Distance',{exact:true}).boundingBox();
    const situation=await form.getByLabel('Situation',{exact:true}).boundingBox();
    assert.ok(Math.abs(distance.y-situation.y)<1 && situation.x>distance.x+distance.width-1);
    for(const [unit,field] of [['Offense','Formation'],['Defense','Alignment']]) {
      const toggle=form.getByRole('group',{name:'O/D'}).getByRole('button',{name:unit});
      if(await toggle.getAttribute('aria-pressed')!=='true') await toggle.click();
      const previous=await form.getByRole('group',{name:'Distance to'}).boundingBox();
      const next=await form.getByLabel(field,{exact:true}).evaluate(el=>el.closest('.searchableChoice').getBoundingClientRect().top);
      assert.ok(next-previous.y-previous.height >= 8 && next-previous.y-previous.height <= 25);
    }
    for(const name of ['General','Offense','Defense']) {
      await form.getByRole('tab',{name,exact:true}).click();
      const measurements=await form.locator('.playLogSection.active .playMetadataFields').evaluateAll(sections=>sections.flatMap(section=>Array.from(section.querySelectorAll('input, .playToggle')).filter(el=>el.getClientRects().length).map(el=>{const r=el.getBoundingClientRect();return {height:r.height,width:r.width}})));
      assert.ok(measurements.length>0); assert.ok(measurements.every(m=>Math.abs(m.height-38)<1&&m.width>0));
    }
  }
});

async function assertWhiteAnnotation(card) {
  const colors = await card.evaluate(el => [
    getComputedStyle(el).backgroundColor,
    getComputedStyle(el.querySelector('.drawingCardHeader span')).color,
    getComputedStyle(el.querySelector('textarea, .drawingCardText')).color,
  ]);
  assert.deepEqual(colors, ['rgba(20, 23, 30, 0.86)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)']);
}

test('text cards stay white and keep their placement without changing the pen color', async t => {
  const {page}=await fixture(t);
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1); await mockDrawingVideo(page);
  const button = name => page.getByRole('button',{name,exact:true});
  await button('Draw').click();
  await button('Pen settings').click();
  await page.getByLabel('Drawing color',{exact:true}).fill('#15171c');
  await button('Add text annotation').click();
  const surface=page.getByLabel('Video drawing surface');
  const rect=await surface.boundingBox();
  await surface.click({position:{x:rect.width*.92,y:rect.height*.92}});
  const editor=page.locator('.drawingTextBox');
  const before=await editor.boundingBox();
  await editor.getByLabel('Annotation text').fill('Read the blitz');
  await assertWhiteAnnotation(editor);
  const saved=page.waitForRequest(r=>r.method()==='POST' && r.url().endsWith('/drawings'));
  await editor.getByLabel('Annotation text').press('Enter');
  assert.equal((await saved).postDataJSON().shapes[0].color,'#ffffff');
  const card=page.locator('.drawingCard').first();
  const after=await card.boundingBox();
  assert.ok(Math.abs(before.x-after.x)<1 && Math.abs(before.y-after.y)<1 && Math.abs(before.width-after.width)<1);
  await assertWhiteAnnotation(card);
  await button('Pen settings').click();
  assert.equal(await page.getByLabel('Drawing color',{exact:true}).inputValue(),'#15171c');
  await page.getByLabel('Drawing color',{exact:true}).fill('#ff384c');
  await button('Pen settings').click();
  await surface.click({position:{x:rect.width*.05,y:rect.height*.3}});
  await page.getByLabel('Annotation text').fill('Motion');
  await assertWhiteAnnotation(editor);
  await page.getByLabel('Annotation text').press('Enter');
  await assertWhiteAnnotation(page.locator('.drawingCard').last());
  await button('Draw freehand').click();
  await stroke(page);
  assert.equal(await page.locator('.drawingSurface polyline').getAttribute('stroke'),'#ff384c');
});

test('players see legacy colored text in white in either theme without rewriting the scene', async t=>{
  const {page}=await fixture(t,true,'player');
  const shapes=[
    {id:'note',type:'text',color:'#003366',width:.004,points:[{x:.2,y:.2}],text:'Look left',author:'Original coach'},
    {id:'stroke',type:'freehand',color:'#ffcc00',width:.004,points:[{x:.1,y:.1},{x:.5,y:.5}]},
  ];
  const writes=[];
  await page.route('**/mock-api/api/films/fixture-play-1/drawings**',route=>{
    if(route.request().method()!=='GET') writes.push(route.request().method());
    return route.fulfill({json:[{id:'scene',film_id:'fixture-play-1',time_us:2000000,schema_version:1,shapes,revision:1,author:'Coach'}]});
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);await mockDrawingVideo(page);
  await page.getByRole('button',{name:'Drawing at 2.000s',exact:true}).click();
  const card=page.locator('.drawingCard');
  await card.getByText('Look left').waitFor();
  await card.getByText('Original coach').waitFor();
  for(const theme of ['light','dark']){
    await page.evaluate(value=>{document.documentElement.dataset.theme=value},theme);
    await assertWhiteAnnotation(card);
    assert.equal(await page.locator('.drawingSurface polyline').getAttribute('stroke'),'#ffcc00');
  }
  assert.deepEqual(writes,[]);
});

test('annotation editor keeps wrapped text and caret inside the card at screen edges', async t => {
  const {page}=await fixture(t);
  for(const width of [320,1440]) {
    await page.setViewportSize({width,height:800});await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page);
    await page.getByRole('button',{name:'Draw',exact:true}).click();await page.getByRole('button',{name:'Add text annotation'}).click();
    const surface=page.getByLabel('Video drawing surface');const frame=await surface.boundingBox();
    await surface.click({position:{x:frame.width*.97,y:frame.height*.97}});
    const editor=page.getByLabel('Annotation text');await editor.fill('W'.repeat(220));await editor.press('End');
    const dims=await editor.evaluate(el=>{const box=el.getBoundingClientRect();const parent=el.parentElement.getBoundingClientRect();const style=getComputedStyle(el);return {left:box.left,right:box.right,top:box.top,bottom:box.bottom,parentLeft:parent.left,parentRight:parent.right,parentTop:parent.top,parentBottom:parent.bottom,client:el.clientWidth,scroll:el.scrollWidth,clientHeight:el.clientHeight,scrollHeight:el.scrollHeight,scrollTop:el.scrollTop,padding:parseFloat(style.paddingLeft),background:style.backgroundColor,color:style.color}});
    assert.ok(dims.left>=dims.parentLeft && dims.right<=dims.parentRight && dims.top>=dims.parentTop && dims.bottom<=dims.parentBottom);
    assert.ok(dims.padding===0 && dims.scroll<=dims.client+1 && dims.scrollHeight>dims.clientHeight && dims.scrollTop>0);
    assert.equal(dims.background,'rgba(0, 0, 0, 0)'); assert.equal(dims.color,'rgb(255, 255, 255)');
    await editor.fill('Read the blitz');
    const author = await page.locator('.drawingTextBox .drawingCardHeader span').boundingBox();
    const typing = await editor.boundingBox();
    assert.ok(Math.abs(typing.x - author.x) < 1);
    await editor.press('Enter');
    const saved = await page.locator('.drawingCardText').last().boundingBox();
    assert.ok(Math.abs(saved.x - typing.x) < 1 && Math.abs(saved.y - typing.y) < 1);
  }
});

test('desktop short-frame comments and composer stay in panel with thread scrolling', async t=>{
  const {page}=await fixture(t);
  await page.route('**/mock-api/api/films/fixture-play-1/comments',route=>route.fulfill({json:Array.from({length:20},(_,i)=>({id:String(i),film_id:'fixture-play-1',author:'Coach',body:'Long comment '.repeat(30),created_at:'2026-01-01'}))}));
  await page.setViewportSize({width:1200,height:400});await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);await mockDrawingVideo(page);
  const player=page.locator('.cinemaPlayer');const before=await player.boundingBox();await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  const aside=page.getByRole('complementary',{name:'Team comments'});await aside.locator('article').first().waitFor();
  const details=await page.locator('.reviewDetails').boundingBox();const area=await aside.boundingBox();const input=await aside.getByLabel('Your comment').boundingBox();const submit=await aside.getByRole('button',{name:'Post comment'}).boundingBox();const after=await player.boundingBox();
  assert.ok(Math.abs(before.height-after.height)<1 && Math.abs(details.height-after.height)<2);
  assert.ok(area.y+area.height<=details.y+details.height+1 && input.y+input.height<=details.y+details.height && submit.y+submit.height<=details.y+details.height);
  assert.equal(await aside.getByLabel('Your comment').evaluate(el=>getComputedStyle(el).resize),'none');
  const list=aside.locator('.commentList');assert.ok(await list.evaluate(el=>el.clientHeight>0 && el.scrollHeight>el.clientHeight));
});

test('comments connect directly to tabs without an empty panel for coaches and players', async t => {
  for (const role of ['coach', 'player']) {
    const {page} = await fixture(t, true, role);
    for (const width of [320, 1440]) {
      await page.setViewportSize({width, height: 900});
      await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
      await selected(page, 1);
      const compact = width < 1100;
      const tabs = page.locator(compact ? '.gameViews' : '.reviewDetails .playLogTabs');
      const commentTab = tabs.getByRole(compact ? 'button' : 'tab', {name:'Discussion', exact:true});
      await commentTab.click();
      const before = await commentTab.boundingBox();
      for (const [locale,name] of [['de','Dialog'],['en','Discussion']]) {
        await page.locator('.localeSwitch select').selectOption(locale);
        const active = tabs.getByRole(compact ? 'button' : 'tab', {name,exact:true});
        assert.equal(await active.getAttribute(compact?'aria-pressed':'aria-selected'),'true');
        assert.ok(await active.evaluate(el=>{
          const text=document.createRange();text.selectNodeContents(el);
          const label=text.getBoundingClientRect(), button=el.getBoundingClientRect();
          return label.left>=button.left && label.right<=button.right && el.scrollWidth<=el.clientWidth+1;
        }),name+' label must fit its button at '+width+'px');
        // Both editable and read-only views have the same four fixed tracks.
        if (!compact) assert.deepEqual(await active.boundingBox(),before);
      }
      const metadata = page.locator('.reviewDetails > .playMetadata');
      const comments = page.getByRole('complementary', {name:'Team comments'});
      const tabBox = await tabs.boundingBox();
      const commentBox = await comments.boundingBox();
      if (compact) {
        assert.equal(await metadata.isVisible(), false);
        assert.ok(Math.abs(tabBox.y + tabBox.height - commentBox.y) <= 10);
      } else {
        const metadataBox = await metadata.boundingBox();
        assert.ok(Math.abs((tabBox.y + tabBox.height) - commentBox.y) <= 2);
        assert.ok(Math.abs((metadataBox.y + metadataBox.height) - commentBox.y) <= 1);
        assert.equal(await metadata.evaluate(el => getComputedStyle(el).borderBottomLeftRadius), '0px');
      }
      await comments.getByLabel('Your comment').fill('Draft remains');
      if (compact) await tabs.getByRole('button', {name:'Play data', exact:true}).click();
      else await tabs.getByRole('tab', {name:'General', exact:true}).click();
      await commentTab.click();
      assert.equal(await comments.getByLabel('Your comment').inputValue(), 'Draft remains');
    }
  }
});

for (const status of [404,409]) {
  test(`stale comment posts keep a copyable draft when the play is unavailable (${status})`, async t => {
    const {page} = await fixture(t,true,'player',true);
    let posts=0, restores=0;
    await page.route('**/mock-api/api/films/fixture-play-1/comments',route=>{
      if (route.request().method() !== 'POST') {
        if (posts && status===404 && !restores++) return route.fulfill({status:404,json:{detail:'Film not found.'}});
        return route.fallback();
      }
      posts++;
      const detail=status===404 ? 'Film not found.' : 'Film is being deleted.';
      return route.fulfill({status,json:{detail}});
    });
    await page.setViewportSize({width:320,height:740});
    await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
    await page.getByRole('button',{name:'Discussion',exact:true}).tap();
    const panel=page.locator('.playComments');
    const draft=panel.locator('textarea'), submit=panel.locator('button[type="submit"]');
    const original='  Check the late safety rotation.  ';
    await draft.fill(original);
    await submit.tap();
    await panel.getByRole('alert').getByText('This play is unavailable. Copy your draft before refreshing.').waitFor();
    assert.equal(await draft.inputValue(),original);
    assert.ok(await submit.isDisabled());
    assert.equal(await panel.locator('.commentList article').count(),0);
    assert.equal(await panel.getByText('Start the discussion above.').count(),0);
    await page.getByLabel('Language').selectOption('de');
    await panel.getByRole('alert').getByText(/Kopiere deinen Entwurf/).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    await draft.focus();
    await draft.press('Control+a');
    assert.equal(await draft.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),original);
    await page.getByLabel('Sprache').selectOption('en');
    await page.getByRole('button',{name:'Next play',exact:true}).tap();
    await page.waitForURL(/play=fixture-play-2/);
    await panel.locator('textarea:enabled').waitFor();
    await page.getByRole('button',{name:'Previous play',exact:true}).tap();
    await page.waitForURL(/play=fixture-play-1/);
    await page.getByRole('button',{name:'Discussion',exact:true}).tap();
    if (status===404) await panel.getByRole('button',{name:'Retry comments'}).waitFor();
    else await panel.getByText('No comments on this play yet.').waitFor();
    assert.ok(await panel.getByRole('alert').getByText(/Copy your draft/).isVisible());
    assert.equal(await draft.inputValue(),original);
    assert.ok(await draft.isEnabled() && await submit.isDisabled());
    await draft.fill('');
    await panel.getByRole('alert').getByText(/Refresh Film Hub/).waitFor();
    assert.ok(await draft.isDisabled());
    assert.equal(posts,1);
    if (status===404) {
      await panel.getByRole('button',{name:'Retry comments'}).tap();
      await panel.locator('textarea:enabled').waitFor();
      assert.ok(await submit.isEnabled());
    } else {
      await page.evaluate(()=>window.dispatchEvent(new Event('filmhub-session-expired')));
      await page.locator('#account-email').fill('fixture@example.test');
      await page.locator('#account-password').fill('synthetic fixture password');
      await page.getByRole('button',{name:'Sign in',exact:true}).click();
      await page.getByRole('button',{name:'Discussion',exact:true}).tap();
      await panel.locator('textarea:enabled').waitFor();
      assert.ok(await submit.isEnabled());
    }
  });
}

test('a processing poll preserves a rejected comment separately until explicit discard', async t=>{
  const {page,films}=await fixture(t,true,'player',true);
  films[2].status='processing';
  await page.route('**/mock-api/api/films/fixture-play-1/comments',route=>{
    if(route.request().method()!=='POST') return route.fallback();
    films[0].status='deleting';
    return route.fulfill({status:409,json:{detail:'Film is being deleted.'}});
  });
  await page.setViewportSize({width:320,height:540});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Discussion',exact:true}).tap();
  const panel=page.locator('.playComments');
  const original='  Check the late rotation.\nThe safety starts 12 yards deep.  ';
  await panel.getByLabel('Your comment').fill(original);
  await panel.getByRole('button',{name:'Post comment'}).tap();
  await page.waitForURL(/play=fixture-play-2/);
  const notice=page.getByRole('complementary',{name:'Practice Fixture · First play'});
  const saved=notice.getByRole('textbox',{name:/Unsent comment.*First play/});
  await notice.getByRole('alert').getByText(/Copy your draft/).waitFor();
  await page.waitForFunction(()=>{
    const box=document.querySelector('.commentDraftNotice textarea')?.getBoundingClientRect();
    return box && box.top>=0 && box.bottom<=innerHeight;
  });
  assert.ok(await saved.evaluate(el=>el.readOnly && !el.disabled));
  await saved.focus();
  await saved.press('Control+a');
  assert.equal(await saved.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),original);
  const composer=panel.locator('textarea:enabled');
  await composer.waitFor();
  assert.equal(await composer.inputValue(),'');
  await composer.fill('Draft for the second play');
  const refreshed=page.waitForResponse(r=>r.url().endsWith('/api/films'));
  films.shift(); // Worker completed deletion. The recovery field must remain.
  await refreshed;
  await page.getByLabel('Language').selectOption('de');
  await notice.getByRole('alert').getByText(/Kopiere deinen Entwurf/).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const discard=notice.getByRole('button',{name:/Entwurf verwerfen.*First play/});
  await discard.tap();
  assert.match(await answerConfirmation(page,'Entwurf verwerfen',false),/First play/);
  assert.equal(await notice.getByRole('textbox').inputValue(),original);
  await discard.tap();
  await answerConfirmation(page,'Entwurf verwerfen');
  await notice.waitFor({state:'detached'});
  assert.equal(await composer.inputValue(),'Draft for the second play');
  const guardsUnload=()=>page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
  assert.ok(await guardsUnload());
  await composer.fill('');
  assert.equal(await guardsUnload(),false);
});

test('an unsent comment survives failed polls, removal and restoration of its original play', async t=>{
  const {page,films,identity}=await fixture(t,true,'player');
  films[2].status='processing';
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  const discussion=page.getByRole('tab',{name:'Discussion',exact:true});
  await discussion.click();
  const composer=page.getByLabel('Your comment');
  await composer.fill('Look for the checkdown');
  let valid=false;
  await page.route('**/mock-api/api/films',route=>valid ? route.fallback() : route.fulfill({status:503}));
  const first=films.shift();
  await page.getByText('Could not refresh processing status.').waitFor();
  assert.equal(await composer.inputValue(),'Look for the checkdown');
  const saved=page.getByRole('textbox',{name:/Unsent comment.*First play/});
  assert.equal(await saved.count(),0);
  valid=true;
  await saved.waitFor();
  assert.equal(await saved.inputValue(),'Look for the checkdown');
  await discussion.click();
  assert.equal(await composer.inputValue(),'');
  films.unshift(first);
  await saved.waitFor({state:'detached'});
  await page.getByRole('button',{name:'Previous play',exact:true}).click();
  await selected(page,1);
  await discussion.click();
  assert.equal(await composer.inputValue(),'Look for the checkdown');
  films.shift();
  await saved.waitFor();
  await page.evaluate(()=>window.dispatchEvent(new Event('filmhub-session-expired')));
  identity.user_id='replacement-player';
  identity.team_id='different-team';
  await page.locator('#account-email').fill('other@example.test');
  await page.locator('#account-password').fill('synthetic fixture password');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await discussion.click();
  assert.equal(await composer.inputValue(),'');
  assert.equal(await saved.count(),0);
});

test('comment deletion distinguishes missing comments, missing films and permanent deletion', async t=>{
  const {page}=await fixture(t,true,'player',true);
  const responses=[
    [404,'Comment not found.'],[404,'Film not found.'],[409,'Film is being deleted.'],
  ];
  await page.route('**/mock-api/api/films/fixture-play-1/comments/*',route=>{
    const [status,detail]=responses.shift();
    return route.fulfill({status,json:{detail}});
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  const panel=page.locator('.playComments');
  const discussion=page.getByRole('button',{name:'Discussion',exact:true});
  const draft=panel.getByLabel('Your comment');
  const submit=panel.getByRole('button',{name:'Post comment'});
  const remove=panel.getByRole('button',{name:'Delete comment'}).first();
  const unavailable=panel.getByRole('alert').getByText(/Copy your draft/);
  const reopen = async () => {
    await page.getByRole('button',{name:'Next play',exact:true}).tap();
    await page.waitForURL(/play=fixture-play-2/);
    await panel.locator('textarea:enabled').waitFor();
    assert.ok(await submit.isEnabled());
    await page.getByRole('button',{name:'Previous play',exact:true}).tap();
    await page.waitForURL(/play=fixture-play-1/);
    await discussion.tap();
    await panel.getByText('Second note',{exact:true}).waitFor();
    assert.equal(await draft.inputValue(),'Unsent draft');
  };
  await discussion.tap();
  await draft.fill('First note');
  await submit.tap();
  await panel.getByText('First note',{exact:true}).waitFor();
  await remove.tap();
  await panel.getByText('No comments on this play yet.').waitFor();
  assert.ok(await submit.isEnabled());
  assert.equal(await panel.getByRole('alert').count(),0);
  await draft.fill('Second note');
  await submit.tap();
  await panel.getByText('Second note',{exact:true}).waitFor();
  await draft.fill('Unsent draft');
  await remove.tap();
  await unavailable.waitFor();
  assert.ok(await submit.isDisabled() && await remove.isDisabled());
  await reopen(); // Restored after a temporary 404.
  assert.ok(await submit.isEnabled() && await remove.isEnabled());
  await remove.tap();
  await unavailable.waitFor();
  assert.ok(await submit.isDisabled() && await remove.isDisabled());
  await reopen(); // The worker has not removed readable comments after a permanent 409.
  assert.ok(await unavailable.isVisible());
  assert.ok(await submit.isDisabled() && await remove.isDisabled());
  assert.deepEqual(responses,[]);
});

test('a transient comment failure allows retry and clears the draft only on success', async t => {
  const {page}=await fixture(t,true,'player');
  let posts=0;
  await page.route('**/mock-api/api/films/fixture-play-1/comments',route=>{
    if (route.request().method()==='POST' && !posts++) return route.fulfill({status:503});
    return route.fallback();
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  const panel=page.locator('.playComments');
  const draft=panel.getByLabel('Your comment'), post=panel.getByRole('button',{name:'Post comment'});
  await draft.fill('Read the safety');
  await post.click();
  await panel.getByRole('alert').getByText('Could not post your comment. Try again.').waitFor();
  assert.equal(await draft.inputValue(),'Read the safety');
  await post.click();
  await panel.locator('article').getByText('Read the safety').waitFor();
  assert.equal(await draft.inputValue(),'');
  assert.equal(posts,2);
});

test('comment deletion updates count and retains the comment after a failed request', async t => {
  const {page} = await fixture(t,true,'player');
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1'); await selected(page,1);
  await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  const comments=page.getByRole('complementary',{name:'Team comments'});
  await comments.getByLabel('Your comment').fill('My comment');
  await comments.getByRole('button',{name:'Post comment'}).click();
  await comments.getByText('My comment').waitFor();
  let attempts=0;
  await page.route('**/mock-api/api/films/fixture-play-1/comments/comment-1',route=>{
    attempts++; if(attempts===1) return route.fulfill({status:500});
    return route.fallback();
  });
  await comments.getByRole('button',{name:'Delete comment'}).click();
  await comments.getByRole('alert').waitFor();
  assert.equal(await comments.getByText('My comment').count(),1);
  await comments.getByRole('button',{name:'Delete comment'}).click();
  await comments.getByText('No comments on this play yet.').waitFor();
  assert.equal(await comments.locator('.sectionTitle span').textContent(),'0');
});

test('pending comment deletion does not affect a newly selected play', async t => {
  const {page} = await fixture(t,true,'player');
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1'); await selected(page,1);
  await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  let comments=page.getByRole('complementary',{name:'Team comments'});
  await comments.getByLabel('Your comment').fill('First note');
  await comments.getByRole('button',{name:'Post comment'}).click();
  await comments.getByText('First note').waitFor();
  let release, started;
  const waiting=new Promise(resolve=>{started=resolve});
  const held=new Promise(resolve=>{release=resolve});
  await page.route('**/mock-api/api/films/fixture-play-1/comments/comment-1',async route=>{
    started(); await held; await route.fallback().catch(()=>{});
  });
  await comments.getByRole('button',{name:'Delete comment'}).click(); await waiting;
  await page.getByRole('button',{name:'Play 2: Second play'}).click(); await selected(page,2);
  await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  comments=page.getByRole('complementary',{name:'Team comments'});
  await comments.getByLabel('Your comment').fill('Second note');
  await comments.getByRole('button',{name:'Post comment'}).click();
  await comments.getByText('Second note').waitFor();
  release();
  assert.equal(await comments.getByText('Second note').count(),1);
  assert.equal(await comments.getByRole('button',{name:'Delete comment'}).isEnabled(),true);
});

test('comments without server delete permission have no delete control', async t => {
  const {page} = await fixture(t,true,'player');
  await page.route('**/mock-api/api/films/fixture-play-1/comments',route=>route.fulfill({json:[
    {id:'other',film_id:'fixture-play-1',author:'Coach',body:'Read only',created_at:'2026-01-01',can_delete:false}
  ]}));
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');await selected(page,1);
  await page.getByRole('tab',{name:'Discussion',exact:true}).click();
  const comments=page.getByRole('complementary',{name:'Team comments'});
  await comments.getByText('Read only').waitFor();
  assert.equal(await comments.getByRole('button',{name:'Delete comment'}).count(),0);
});


test('long comment authors do not overlap delete action or waste space for read-only comments', async t => {
  const {page} = await fixture(t,true,'player');
  const author = 'A name of unusually long but regular length with more words and more letters';
  const compactAuthor = 'Read only author';
  await page.route('**/mock-api/api/films/fixture-play-1/comments',route=>route.fulfill({json:[
    {id:'own',film_id:'fixture-play-1',author,body:'My note',created_at:'2026-01-01',can_delete:true},
    {id:'other',film_id:'fixture-play-1',author:compactAuthor,body:'Read only',created_at:'2026-01-01',can_delete:false}
  ]}));
  for (const width of [320,1440]) {
    await page.setViewportSize({width,height:900});
    await page.goto(base+'/sessions/fixture-session?play=fixture-play-1'); await selected(page,1);
    await page.getByRole(width<1100?'button':'tab',{name:'Discussion',exact:true}).click();
    const card=page.getByRole('complementary',{name:'Team comments'});
    const strong=card.getByText(author,{exact:true}); await strong.waitFor();
    const text=await strong.boundingBox();
    const action=await card.getByRole('button',{name:'Delete comment'}).boundingBox();
    const row=await card.locator('article').first().boundingBox();
    assert.ok(text.x+text.width <= action.x && action.x+action.width <= row.x+row.width);
    assert.ok(text.height > 20);
    const readOnly=card.locator('article').nth(1);
    assert.equal(await readOnly.getByRole('button',{name:'Delete comment'}).count(),0);
    const parent=await readOnly.locator('.commentHeader').boundingBox();
    const name=await readOnly.getByText(compactAuthor).boundingBox();
    assert.ok(Math.abs((name.x+name.width)-(parent.x+parent.width))<1);
  }
});

test('private layouts skip unavailable columns and keep old browser presets intact during a stale save', async t => {
  const {page,identity,films}=await fixture(t);
  identity.user_id='layout-owner';
  const browserKey='filmhub:filter-presets:v2:'+JSON.stringify(['accounts',identity.user_id,identity.team_id]);
  await page.addInitScript(key=>localStorage.setItem(key,'[{"name":"Local fixture"}]'),browserKey);
  const row={owner:identity.user_id,team_id:identity.team_id,revision:1,active:'meeting',filters:null,last:null,
    layouts:[{id:'meeting',name:'Meeting',columns:['custom:lost','custom:rate','Formation'],wide:false}]};
  await page.route('**/mock-api/api/fields',route=>route.fulfill({json:[
    {id:'rate',label:'Rating',kind:'number',options:[],version:1},
  ]}));
  const values=[-1.5,0,0.5];
  films.slice(0,3).forEach((film,i)=>{film.custom_fields={rate:values[i]}});
  const writes=[];
  await page.route('**/mock-api/api/me/desk',route=>{
    if(route.request().method()==='GET') return route.fulfill({json:row});
    writes.push(route.request().postDataJSON());
    return route.fulfill({status:409,json:{detail:'Workspace changed.'}});
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('columnheader',{name:'Rating'}).waitFor();
  const table=page.locator('.clipMetadataTable');
  assert.equal(await table.getByRole('columnheader').count(),4);
  assert.deepEqual(await table.locator('tbody tr td:first-of-type').allInnerTexts(),['-1.5','0','0.5']);
  await table.getByRole('button',{name:'Sort by Rating'}).click();
  await table.getByRole('button',{name:'Sort by Rating'}).click();
  assert.deepEqual(await table.locator('tbody tr td:first-of-type').allInnerTexts(),['0.5','0','-1.5']);
  const picker=page.locator('.columnPicker');
  await picker.locator('summary').click();
  row.revision=2;
  row.layouts[0].name='Meeting revised';
  await picker.getByRole('button',{name:'Update layout'}).click();
  await picker.getByRole('alert').filter({hasText:'A newer workspace'}).waitFor();
  assert.equal(writes.length,1);
  assert.equal(writes[0].revision,1);
  await picker.getByRole('button',{name:'Refresh'}).click();
  await picker.locator('option:checked').filter({hasText:'Meeting revised'}).waitFor({state:'attached'});
  assert.equal(writes.length,1);
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),browserKey),'[{"name":"Local fixture"}]');
});

test('column picker searches translated choices and shows all columns', async t => {
  const {page} = await fixture(t);
  await page.setViewportSize({width:320,height:800});
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1'); await selected(page,1);
  const picker=page.locator('.columnPicker'); await picker.locator('summary').click();
  const panel = await picker.locator(':scope > div').boundingBox();
  assert.ok(panel.x >= 0 && panel.x + panel.width <= 320);
  await picker.getByLabel('Search columns').fill('quarterback');
  await picker.getByLabel('Quarterback', {exact:true}).check();
  assert.equal(await picker.getByLabel('Quarterback', {exact:true}).count(),1);
  assert.equal(await picker.getByLabel('Formation', {exact:true}).count(),0);
  await picker.getByRole('button',{name:'Show all columns'}).click();
  assert.equal(await picker.getByLabel('Quarterback',{exact:true}).isChecked(),true);
  await picker.getByLabel('Search columns').fill('');
  assert.equal(await picker.getByLabel('Formation',{exact:true}).isChecked(),true);
  await picker.getByLabel('Search columns').fill('zzzz');
  await picker.getByRole('status').getByText('No matching columns').waitFor();
  await picker.getByRole('button',{name:'Restore defaults'}).click();
  await picker.getByLabel('Search columns').fill('quarterback');
  assert.equal(await picker.getByLabel('Quarterback',{exact:true}).isChecked(),false);
  await picker.locator('summary').click();
  await page.getByLabel('Language').selectOption('de');
  await picker.locator('summary').click();
  await picker.getByLabel('Spalten suchen').fill('gegner');
  assert.equal(await picker.getByLabel('Gegner',{exact:true}).count(),1);
  await picker.getByRole('button',{name:'Alle Spalten anzeigen'}).click();
  assert.equal(await picker.getByLabel('Gegner',{exact:true}).isChecked(),true);
});


test('column picker stays within viewport across narrow widths and themes', async t => {
  const {page} = await fixture(t);
  for (const width of [320,375,480,481]) {
    await page.setViewportSize({width,height:800});
    await page.goto(base + '/sessions/fixture-session?play=fixture-play-1'); await selected(page,1);
    const picker=page.locator('.columnPicker');
    for (const theme of ['light','dark']) {
      await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
      const before=await page.evaluate(() => document.documentElement.scrollWidth);
      await picker.locator('summary').click();
      const panel=await picker.locator(':scope > div').boundingBox();
      assert.ok(panel.x >= 0 && panel.x + panel.width <= width);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),before);
      await picker.getByLabel('Formation',{exact:true}).uncheck();
      await picker.getByLabel('Formation',{exact:true}).check();
      await picker.locator('summary').click();
    }
  }
});

test('phone report controls leave enough room for localized report options', async t => {
  const { page } = await fixture(t);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(base + '/sessions/fixture-session?play=fixture-play-1');
  await selected(page, 1);
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  for (const language of ['en', 'de']) {
    await page.getByLabel(/^(Language|Sprache)$/).selectOption(language);
    const controls = page.locator('.reportControls');
    const compare = controls.locator('select').nth(1);
    const show = controls.locator('select').nth(2);
    await show.selectOption('share');
    for (const select of [compare, show]) {
      assert.ok(await select.evaluate(el => {
        const styles = getComputedStyle(el);
        const context = document.createElement('canvas').getContext('2d');
        context.font = styles.font;
        const textWidth = context.measureText(el.selectedOptions[0].textContent).width;
        return textWidth + parseFloat(styles.paddingLeft) + 24 <= el.clientWidth;
      }));
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
});

test('workbook keeps the current row, save controls and keyboard focus visible behind pinned labels', async t => {
  const { page, films } = await fixture(t);
  for (let i=4; i<=30; i++) films.push({
    ...films[0], id:'drill-'+i, position:i, title:'Sunset tournament clip '+i,
  });
  await page.setViewportSize({width:320,height:660});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  const button = name => page.getByRole('button',{name,exact:true});
  await button('Breakdown').click();
  const sheet = page.locator('.scoutSheet');
  const scroll = sheet.locator('.scoutSheetScroll');
  const tabs = sheet.locator('.scoutGroups');
  const help = sheet.getByRole('button',{name:'Workbook shortcuts'});
  await help.focus();
  await page.keyboard.press('Enter');
  const popup = sheet.locator('.reportHelp:popover-open');
  await popup.getByText('Save text entry').waitFor();
  assert.ok(await popup.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
  }));
  await page.keyboard.press('Escape');
  await popup.waitFor({state:'hidden'});
  assert.ok(await help.evaluate(el=>document.activeElement===el));
  await tabs.getByRole('button',{name:'Offense',exact:true}).click();
  const deep = sheet.getByLabel('Receiver for Sunset tournament clip 18',{exact:true});
  await deep.focus();
  await page.waitForFunction(()=>{
    const input=document.activeElement;
    const rect=input.getBoundingClientRect();
    const pin=document.querySelector('.scoutSheet thead th').getBoundingClientRect();
    return input.id==='scout-drill-18-receiver' && rect.left>=pin.right && rect.right<=innerWidth &&
      rect.top>=pin.bottom && input===document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
  });
  const position = await scroll.evaluate(el=>[el.scrollLeft,el.scrollTop]);
  assert.ok(position[0]>0 && position[1]>0);
  await tabs.getByRole('button',{name:'Overview'}).click();
  assert.deepEqual(await scroll.evaluate(el=>[el.scrollLeft,el.scrollTop]),[0,position[1]]);
  const tracks = () => sheet.locator('.scoutRetryAll, .reportHelpButton').evaluateAll(nodes=>
    nodes.map(el=>[el.offsetLeft,el.offsetWidth,el.offsetHeight]));
  const before = await tracks();
  const first = sheet.getByLabel('Formation for First play',{exact:true});
  await page.route('**/mock-api/api/films/fixture-play-1',route=>
    route.fulfill({status:503,json:{detail:'Try again'}}),{times:1});
  await first.fill('Stack');await first.press('Enter');
  await sheet.getByRole('alert').getByText('Try again').waitFor();
  const row=sheet.locator('tbody tr').first();
  assert.ok(await scroll.evaluate(el=>el.scrollLeft>0));
  for (const name of ['Retry','Discard']) {
    assert.ok(await row.getByRole('button',{name,exact:true}).evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }));
  }
  assert.deepEqual(await tracks(),before);
  await row.getByRole('button',{name:'Discard',exact:true}).click();
  assert.equal(await first.inputValue(),'Trips');
  await sheet.getByRole('button',{name:'Sunset tournament clip 18'}).click();
  await page.waitForURL(/play=drill-18/);
  await page.waitForFunction(()=>document.querySelector('video').getBoundingClientRect().top >=
    document.querySelector('.appTopbar').getBoundingClientRect().bottom);
});

test('stat bars share one column scale, keep long comparisons readable and drill down on phones', async t => {
  const {page,films,games}=await fixture(t);
  for(let i=4;i<=13;i++)films.push({...films[0],id:'sample-'+i,position:i});
  games[1].title='Comparison '.repeat(10);
  for(let i=0;i<5;i++)games.push({...games[1],id:'empty-game-'+i});
  await page.setViewportSize({width:390,height:844});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  const stats=page.locator('.gameStats');
  const compare=stats.getByLabel('Compare game');
  const show=stats.getByRole('combobox',{name:'Show',exact:true});
  const bars = stats.locator('tbody tr td:first-of-type .statBar');
  async function checkBars() {
    const metrics=await bars.evaluateAll(nodes=>nodes.map(el=>({
      width:el.getBoundingClientRect().width,fill:el.firstElementChild.getBoundingClientRect().width,
    })));
    assert.equal(metrics.length,2);
    assert.ok(metrics[0].width>64);
    assert.equal(metrics[0].width,metrics[1].width);
    for(const [index,count] of [12,1].entries())
      assert.ok(Math.abs(metrics[index].fill-metrics[index].width*count/13)<1);
  }
  await checkBars();
  await show.selectOption('share');
  await compare.selectOption('*');
  for(const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:844});
    await checkBars();
    if (width<500)assert.equal((await compare.boundingBox()).y,(await show.boundingBox()).y);
    assert.ok(await stats.evaluate(el=>{
      const scroll=el.querySelector('.reportScroll');
      const pin=el.querySelector('thead th');
      const left=pin.getBoundingClientRect().left;
      scroll.scrollLeft=scroll.scrollWidth;
      const last=el.querySelector('thead th:last-child').getBoundingClientRect();
      const aligned=last.right<=scroll.getBoundingClientRect().right+1 && Math.abs(pin.getBoundingClientRect().left-left)<1;
      scroll.scrollLeft=0;
      return aligned && document.documentElement.scrollWidth <= innerWidth && pin.getBoundingClientRect().height<120;
    }));
  }
  // An empty comparison contributes zero, not a clickable or colored bar.
  assert.equal(await stats.locator('tbody tr:first-child td').nth(2).innerText(),'0');
  assert.equal(await stats.locator('tbody tr:first-child td').nth(2).locator('button,.statBar').count(),0);
  await page.setViewportSize({width:320,height:660});
  const cells=stats.locator('tbody tr:first-child td');
  const primary=cells.first();
  assert.ok(await primary.getByRole('button',{name:/^Add to playlist · Trips/}).isEnabled());
  const metric={name:/^Formations \/ motions: Trips,/};
  assert.ok(await primary.getByRole('button',metric).isEnabled());
  await cells.nth(1).getByRole('button',metric).click();
  await page.waitForURL(base+'/sessions/comparison?play=compare-1');
  await page.waitForFunction(()=>document.querySelector('video').getBoundingClientRect().top>=
    document.querySelector('.appTopbar').getBoundingClientRect().bottom);
});

test('stat help dismisses and a defense-only passing report can recover without losing comparison', async t => {
  const { page, films } = await fixture(t);
  for(const film of films)film.scout.unit='D';
  await page.setViewportSize({width:320,height:660});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  const stats=page.locator('.gameStats');
  await stats.getByRole('button',{name:'Reading the report'}).click();
  const guide=stats.locator('.reportHelp:popover-open');
  await guide.getByText(/^Bars show/).waitFor();
  await guide.getByRole('button',{name:'Close',exact:true}).click();
  await guide.waitFor({state:'hidden'});
  const compare=stats.getByLabel('Compare game');
  await compare.selectOption('*');
  await stats.getByRole('combobox',{name:'Breakdown'}).selectOption('pass_outcome');
  await stats.getByText('No clips in this breakdown.').waitFor();
  assert.equal(await stats.locator('.statBar').count(),0);
  await stats.getByRole('button',{name:'Clear filters'}).click();
  assert.equal(await compare.inputValue(),'*');
  await stats.getByRole('button',{name:'Formations / motions: Trips, 2 clips in Practice Fixture'}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test('German report help stays reachable with its trigger in the middle of a short viewport', async t => {
  const { page, films } = await fixture(t);
  for (let i=4; i<=24; i++) films.push({
    ...films[0], id:'help-'+i, position:i, formation:'Formation '+i,
  });
  await page.setViewportSize({width:320,height:640});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  await page.getByLabel('Language').selectOption('de');
  for (const [view, guide] of [['Statistik','Auswertung lesen'],['Auswertung','Tastenkürzel der Scouting-Tabelle']]) {
    await page.locator('.gameViews').getByRole('button',{name:view,exact:true}).click();
    const trigger=page.getByRole('button',{name:guide,exact:true});
    const help=page.locator('.reportHelp:popover-open');
    for (const [width,height] of [[320,640],[390,750],[568,320],[540,760]]) {
      await page.setViewportSize({width,height});
      await trigger.evaluate(el=>scrollBy(0,el.getBoundingClientRect().top-innerHeight/2-20));
      await trigger.click();
      await help.waitFor();
      assert.ok(await help.evaluate(el=>{
        const rect=el.getBoundingClientRect();
        el.scrollTop=el.scrollHeight;
        const end=el.lastElementChild.getBoundingClientRect();
        return rect.top>=0 && rect.left>=0 && rect.bottom<=innerHeight+1 && rect.right<=innerWidth+1 &&
          end.bottom<=rect.bottom+1 && el.scrollWidth<=el.clientWidth+1;
      }),guide+' at '+width+'×'+height);
      await page.keyboard.press('Escape');
      await help.waitFor({state:'hidden'});
    }
  }
});

test('team dropdown switches rooms and permissions independently of the sign-in preference', async t => {
  const { page, identity, games, films } = await fixture(t, true, 'player');
  const current = {team_id: identity.team_id, team_name: 'Saints · Herren', role: 'player'};
  const second = {team_id: 'women', team_name: 'Saints · Damen', role: 'coach'};
  Object.assign(identity, current, {user_id:'dual', memberships:[current,second], default_team_id:current.team_id});
  const paths = [];
  await page.route('**/mock-api/api/me/*-team', async route => {
    const req = route.request();
    assert.equal(req.method(), 'PUT');
    assert.equal(req.headers()['x-filmhub-team'], identity.team_id);
    assert.deepEqual(req.postDataJSON(), {team_id:second.team_id});
    if (req.url().endsWith('/default-team')) identity.default_team_id = second.team_id;
    else {
      Object.assign(identity, second);
      games[0].title = 'Women practice';
      films.splice(0);
    }
    paths.push(req.url().split('/').pop());
    await route.fulfill({ json: identity });
  });
  await page.setViewportSize({width:320,height:680});
  await page.goto(base);
  const menu = page.locator('.teamTrigger');
  await menu.waitFor();
  assert.equal(await page.locator('.manageVideosTab').count(), 0);
  await menu.press('Enter');
  assert.equal(await page.locator('.teamChoice').count(),2);
  assert.equal(await page.locator('.teamDropdown button:not(.teamChoice)').count(),1);
  assert.equal(await page.locator('.teamDropdown button:not(.teamChoice)').getAttribute('aria-label'),'Close');
  assert.ok(await page.locator('.teamChoice[aria-current=true]').evaluate(el => el === document.activeElement));
  assert.ok(await page.locator('.teamDropdown').evaluate(el => el.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth));
  await page.keyboard.press('Escape');
  assert.ok(await menu.evaluate(el => el === document.activeElement));
  await page.locator('.profileButton').click();
  await page.getByRole('tab',{name:'Preferences'}).click();
  const preference = page.getByLabel('Default team',{exact:true});
  await preference.selectOption('women');
  await page.getByText('Default team saved.').waitFor();
  assert.equal(await menu.innerText(), current.team_name);
  await menu.click();
  const team = page.locator('.teamChoice').filter({hasText:second.team_name});
  assert.match(await team.innerText(), /Coach · Default team/);
  await team.click();
  await page.waitForURL(base+'/');
  await page.getByRole('button',{name:/Women practice/}).waitFor();
  await page.locator('.manageVideosTab').waitFor();
  assert.equal(await menu.innerText(), second.team_name);
  assert.deepEqual(paths,['default-team','active-team']);
  await page.reload();
  await page.locator('.manageVideosTab').waitFor();
  assert.equal(await menu.innerText(), second.team_name);
});

test('team switch holds one stable library skeleton from confirmation to destination readiness', async t => {
  const {page,identity,counts,games,films}=await fixture(t);
  const oldTeam={team_id:identity.team_id,team_name:'Herren',role:'manager'};
  const newTeam={team_id:'second',team_name:'Damen',role:'player'};
  Object.assign(identity,oldTeam,{memberships:[oldTeam,newTeam],default_team_id:oldTeam.team_id});
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce',colorScheme:'dark'});
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.locator('.teamTrigger').waitFor();
  await page.locator('.localeSwitch select').selectOption('de');
  let accept,finish;
  const switchGate=new Promise(resolve=>accept=resolve);
  const libraryGate=new Promise(resolve=>finish=resolve);
  await page.route('**/mock-api/api/me/active-team',async route=>{
    await switchGate;
    assert.equal(route.request().headers()['x-filmhub-team'],oldTeam.team_id);
    Object.assign(identity,newTeam);
    games[0].title='Damen Training';
    films.length=0;
    await route.fulfill({json:identity});
  });
  await page.route('**/mock-api/api/games',async route=>{
    assert.equal(route.request().headers()['x-filmhub-team'],newTeam.team_id);
    await libraryGate;
    await route.fallback();
  });
  const shell=page.locator('.libraryLoading');
  async function checkShell(){
    await shell.getByRole('status').filter({hasText:'Verbindung zu Film Hub'}).waitFor();
    assert.equal(await page.locator('main:visible').count(),1);
    assert.equal(await shell.locator('a,button,input,select,[tabindex]').count(),0);
    assert.equal(await page.locator('.teamTrigger:visible, .watchScreen:visible, .gameRow:visible').count(),0);
    assert.equal(await shell.locator('.stateSkeleton').evaluate(el=>getComputedStyle(el).animationName),'none');
    const boxes=[];
    for(const width of [320,390,768,1600]){
      await page.setViewportSize({width,height:820});
      boxes.push(await shell.evaluate(el=>{
        const nodes=[...el.querySelectorAll('.appTopbar,.skeletonSearch,.stateSkeleton')];
        return nodes.map(node=>{
          const {x,y,width,height}=node.getBoundingClientRect();
          return [x,y,width,height];
        });
      }));
      assert.ok(await shell.evaluate(el=>document.documentElement.scrollWidth<=innerWidth &&
        [...el.querySelectorAll('div,span:not(.srOnly)')].every(node=>node.getBoundingClientRect().right<=innerWidth+1)));
    }
    return boxes;
  }
  await page.locator('.teamTrigger').click();
  await page.locator('.teamChoice').filter({hasText:'Damen'}).click();
  const switching=await checkShell();
  assert.equal(counts.documents,1);
  const nextGames=page.waitForRequest('**/mock-api/api/games');
  accept();
  await nextGames;
  assert.equal(counts.documents,2);
  assert.deepEqual(await checkShell(),switching);
  finish();
  await page.locator('.gameRow').filter({hasText:'Damen Training'}).waitFor();
  assert.equal(await shell.count(),0);
  assert.equal((await page.locator('.teamTrigger').innerText()).trim(),'Damen');
});

test('team switch failure restores the original room and default-team changes never cover the profile', async t=>{
  const {page,identity,counts}=await fixture(t);
  const current={team_id:identity.team_id,team_name:'Herren',role:'coach'};
  const other={team_id:'second',team_name:'Damen',role:'player'};
  Object.assign(identity,current,{memberships:[current,other],default_team_id:current.team_id});
  let fail,saveDefault;
  const switchGate=new Promise(resolve=>fail=resolve);
  const preferenceGate=new Promise(resolve=>saveDefault=resolve);
  await page.route('**/mock-api/api/me/active-team',async route=>{
    await switchGate;
    await route.fulfill({status:503,json:{}});
  });
  await page.route('**/mock-api/api/me/default-team',async route=>{
    await preferenceGate;
    identity.default_team_id=other.team_id;
    await route.fulfill({json:identity});
  });
  await page.goto(base);
  const shell=page.locator('.libraryLoading');
  const search=page.locator('#library-search');
  await search.fill('Practice');
  await page.locator('.teamTrigger').click();
  await page.locator('.teamChoice').filter({hasText:'Damen'}).click();
  await shell.waitFor();
  assert.equal(await search.isVisible(),false);
  fail();
  await page.getByText('Could not update your teams. Please try again.').waitFor();
  await page.locator('.teamChoice[aria-current=true]:focus').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.teamDropdown').waitFor({state:'detached'});
  assert.equal(await shell.count(),0);
  assert.equal(await search.inputValue(),'Practice');
  assert.equal((await page.locator('.teamTrigger').innerText()).trim(),'Herren');
  await page.locator('.profileButton').click();
  await page.getByRole('tab',{name:'Preferences'}).click();
  const preference=page.getByLabel('Default team',{exact:true});
  await preference.selectOption(other.team_id);
  await page.locator('.defaultTeam select:disabled').waitFor();
  assert.equal(await shell.count(),0);
  saveDefault();
  await page.getByText('Default team saved.').waitFor();
  assert.equal(counts.documents,1);
});

test('team switching protects a queued upload and stale tabs cannot silently change teams', async t => {
  const {page,identity} = await fixture(t);
  const current = { team_id: identity.team_id, team_name: identity.team_name, role: 'manager' };
  Object.assign(identity, current, { memberships: [current,{team_id:'second',team_name:'Second team',role:'player'}], default_team_id:current.team_id });
  let attempts = 0;
  await page.route('**/mock-api/api/me/active-team', route => {
    attempts++;
    return route.fulfill({status:409,json:{detail:'Active team changed. Reload Film Hub.'}});
  });
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Add clips',exact:true}).click();
  await page.locator('#add-plays-panel input[type=file]').setInputFiles({name:'queued.webm', mimeType:'video/webm', buffer:Buffer.from('fixture')});
  await page.locator('.queueFile strong').waitFor();
  const choose = async () => {
    await page.locator('.teamTrigger').click();
    await page.locator('.teamChoice').filter({hasText:'Second team'}).click();
  };
  await choose();
  assert.match(await answerConfirmation(page, 'Switch team', false), /pending uploads/);
  assert.equal(await page.locator('.queueFile strong').innerText(),'queued.webm');
  assert.equal(attempts,0);
  await choose();
  await answerConfirmation(page,'Switch team');
  await page.getByRole('button',{name:'Reload Film Hub'}).waitFor();
  assert.equal(attempts,1);
  assert.equal(await page.locator('.queueFile strong').innerText(),'queued.webm');
});

test('an account with no team can join by code but cannot provision a team', async t => {
  const { page, identity, games, films } = await fixture(t, true, 'player');
  Object.assign(identity, {team_id:null, team_name:null, default_team_id:null, memberships:[]});
  games.length = films.length = 0;
  await page.route('**/mock-api/api/me/*', async route => {
    const req = route.request();
    assert.equal(req.method(), 'POST');
    assert.ok(req.url().endsWith('/join-team'));
    if (req.postDataJSON().token === 'expired') {
      return route.fulfill({ status:400,json:{detail:'This team code is invalid or expired.'} });
    }
    assert.deepEqual(req.postDataJSON(), {token:'valid-code'});
    const team =
      {team_id:'other',team_name:'Existing team',role:'player'};
    identity.memberships.push(team);
    Object.assign(identity, team, {default_team_id:'other'});
    await route.fulfill({json:identity});
  });
  const button = name => page.getByRole('button',{name,exact:true});
  const menu = page.locator('.teamTrigger');
  await page.goto(base);
  await button('My teams').click();
  await page.waitForURL(base+'/teams');
  assert.equal(await menu.count(),0);
  await page.getByRole('heading',{name:'My teams',level:1}).waitFor();
  assert.equal(await page.locator('.profilePage:visible').count(),0);
  assert.equal(await button('Create team').count(),0);
  const field = page.locator('.teamsPage input');
  await button('Join team').click();
  assert.ok(await field.evaluate(el => el === document.activeElement));
  await field.fill('   ');
  assert.ok(await button('Join team').isDisabled());
  await field.fill('expired');
  await field.press('Enter');
  await page.locator('.teamsPage [role=alert]').filter({hasText:/invalid or expired/}).waitFor();
  assert.equal(await field.inputValue(), 'expired');
  await field.fill('valid-code');
  await field.press('Enter');
  await menu.filter({hasText:'Existing team'}).waitFor();
  assert.equal(await button('New session').count(),0);
  await menu.click();
  assert.equal(await button('Team members').count(),0);
  assert.match(await page.locator('.teamChoice').first().innerText(),/Member · Default team/);
});

test('cancelling a team switch preserves unsaved membership tags', async t => {
  const {page,identity} = await fixture(t);
  const current = {team_id:'first',team_name:'First team',role:'coach'};
  const other = {team_id:'second',team_name:'Second team',role:'player'};
  Object.assign(identity,current,{is_maintainer:true,memberships:[current,other]});
  const member = {...current,membership_id:'member',tags:[],tags_version:0};
  const user = {...member,id:'p',email:'p@example.test',name:'Player',memberships:[member]};
  await page.route('**/mock-api/admin/**',r => {
    const path = r.request().url().split('/admin/')[1];
    return r.fulfill({json:({users:[user],teams:[{id:'first',name:'First team'}],diagnostics:{processing_failures:[]}})[path] ?? []});
  });
  let attempts = 0;
  await page.route('**/mock-api/api/me/active-team',r => {
    attempts++;
    return r.fulfill({status:403,json:{}});
  });
  await page.goto(base+'/profile/admin');
  const tags = page.getByLabel('Member tags for p@example.test');
  await tags.fill('Linebacker');
  await page.locator('.teamTrigger').click();
  await page.locator('.teamChoice').filter({hasText:'Second team'}).click();
  await page.getByRole('alertdialog').waitFor();
  assert.equal(await page.locator('.libraryLoading').count(),0);
  await answerConfirmation(page,'Switch team',false);
  assert.equal(await page.locator('.libraryLoading').count(),0);
  assert.equal(attempts,0);
  assert.equal(await tags.inputValue(),'Linebacker');
});

test('My teams page keeps the default separate, opens the roster and switches in German on narrow screens', async t => {
  const { page, identity } = await fixture(t);
  const current = {team_id: identity.team_id, team_name: 'Saints · Herren', role: 'coach'};
  const other = {team_id:'next', team_name:'Damen' + 'x'.repeat(100), role:'player'};
  Object.assign(identity, current, {user_id:'dual', is_maintainer:true, memberships:[other,current], default_team_id:other.team_id});
  const changes = [];
  await page.route('**/mock-api/api/me/active-team', route => {
    changes.push(route.request().postDataJSON());
    Object.assign(identity, other);
    return route.fulfill({ json: identity });
  });
  await page.setViewportSize({width:320,height:680});
  await page.goto(base+'/teams');
  await page.getByLabel('Language').selectOption('de');
  const panel = page.getByRole('region', {name:'Meine Teams',exact:true});
  await panel.getByRole('heading', {name:'Meine Teams',level:1}).waitFor();
  await panel.getByRole('button',{name:'Zurück zu Film Hub'}).click();
  await page.waitForURL(base+'/');
  await page.locator('.profileButton').click();
  const link = page.getByRole('link',{name:'Meine Teams',exact:true});
  assert.equal(await link.getAttribute('href'),'/teams');
  assert.equal(await page.getByRole('tab',{name:'Teams',exact:true}).count(),0);
  await link.click();
  await page.waitForURL(base+'/teams');
  await panel.getByRole('button',{name:'Zurück zum Profil'}).click();
  await page.waitForURL(base+'/profile');
  await link.click();
  await panel.waitFor();
  assert.equal(await page.locator('.profilePage:visible').count(),0);
  assert.match(await panel.locator('[aria-current=true]').innerText(),/Coach/);
  assert.match(await panel.locator('.teamChoice').first().innerText(),/Aktuelles Team/);
  const choice = panel.getByRole('button',{name:/Damen/});
  assert.match(await choice.innerText(),/Mitglied · Standardteam/);
  const join = panel.getByRole('button', {name:'Team beitreten'});
  await join.click();
  await panel.getByLabel('Beitrittscode').press('Escape');
  await page.locator('.teamsActions button:focus').waitFor();
  assert.ok(await join.evaluate(el => el === document.activeElement));
  assert.equal(await panel.locator('select').count(),0);
  for (const width of [320,390,540,581,768,1440]) {
    await page.setViewportSize({width,height:820});
    assert.ok(await panel.evaluate(el =>
      document.documentElement.scrollWidth <= innerWidth &&
      [...el.querySelectorAll('button,.teamChoice')].filter(e => e.offsetWidth).every(e =>
        e.scrollWidth <= e.clientWidth+1 && e.getBoundingClientRect().right <= innerWidth+1
      )
    ),'Teams at '+width);
  }
  await panel.getByRole('button',{name:'Teammitglieder'}).click();
  await page.waitForURL(base+'/profile/team');
  await page.locator('#team-members-title').waitFor();
  await page.goBack();
  await panel.waitFor();
  await page.reload();
  await panel.waitFor();
  assert.equal(page.url(),base+'/teams');
  await choice.click();
  await page.waitForURL(base+'/');
  await page.locator('.teamTrigger').filter({hasText:'Damen'}).waitFor();
  assert.deepEqual(changes,[{team_id:other.team_id}]);
});

test('team joining from the profile respects unsaved drafts and a cancelled confirmation', async t => {
  const {page, identity} = await fixture(t);
  Object.assign(identity,{user_id:'coach', email:'coach@example.test', memberships:[
    {team_id:identity.team_id,team_name:identity.team_name,role:identity.role}
  ],default_team_id:identity.team_id});
  const writes = [];
  page.on('request',req => { if(req.method()==='POST') writes.push(req.url()); });
  await page.goto(base+'/profile');
  await page.getByRole('button',{name:'Edit profile'}).click();
  await page.locator('#profile-first-name').fill('Draft');
  await page.getByRole('link',{name:'My teams',exact:true}).click();
  await page.waitForURL(base+'/teams');
  const create = page.getByRole('button',{name:'Join team',exact:true});
  await create.click();
  const field = page.getByLabel('Join code',{exact:true});
  await field.fill('example-code');
  await create.click();
  await answerConfirmation(page,'Switch team',false);
  assert.equal(await field.inputValue(),'example-code');
  assert.deepEqual(writes,[]);
  await page.getByRole('button',{name:'Back to profile',exact:true}).click();
  await page.waitForURL(base+'/profile');
  assert.equal(await page.locator('#profile-first-name').inputValue(),'Draft');
});

test('a maintainer can reach both workspaces via My teams without losing a roster draft on cancel', async t => {
  const {page,identity} = await fixture(t,true,'manager');
  identity.is_maintainer = true;
  identity.memberships = [{team_id:identity.team_id, team_name:identity.team_name, role:identity.role}];
  await stubManagement(page);
  const button = name => page.getByRole('button',{name,exact:true});
  await page.goto(base+'/profile/team');
  await button('Invite').click();
  const email = page.getByLabel('Email',{exact:true});
  await email.fill('draft@example.test');
  await button('My profile').click();
  await button('Platform administration').click();
  await answerConfirmation(page,'Discard',false);
  await button('Back to film').click();
  await email.waitFor();
  assert.equal(await email.inputValue(),'draft@example.test');
  await button('My profile').click();
  await button('Platform administration').click();
  await answerConfirmation(page,'Discard');
  await page.locator('#admin-panel').waitFor();
  await button('My profile').click();
  await page.getByRole('link',{name:'My teams',exact:true}).click();
  await page.waitForURL(base+'/teams');
  await button('Team members').click();
  await button('Invite').click();
  await email.waitFor();
  assert.equal(page.url(),base+'/profile/team');
  await page.reload();
  await button('Invite').click();
  await email.waitFor();
  assert.equal(page.url(),base+'/profile/team');
  await page.goBack();
  await page.locator('.teamsPage').waitFor();
  assert.equal(page.url(),base+'/teams');
});

test('an invitation draft survives a cancelled switch from the maintainer console', async t => {
  const {page,identity} = await fixture(t);
  identity.is_maintainer = true;
  identity.memberships = [
    {team_id:identity.team_id,team_name:identity.team_name,role:identity.role},
    {team_id:'second',team_name:'Second team',role:'player'},
  ];
  await stubManagement(page);
  let changes=0;
  await page.route('**/mock-api/api/me/active-team', route => {
    changes++;
    return route.fulfill({status:403,json:{}});
  });
  await page.goto(base+'/profile/admin?section=invitations');
  const email=page.locator('#invite-email');
  await email.fill('draft@example.test');
  await page.locator('.teamTrigger').click();
  await page.locator('.teamDropdown .teamChoice').filter({hasText:'Second team'}).click();
  await answerConfirmation(page,'Switch team',false);
  assert.equal(changes,0);
  assert.equal(await email.inputValue(),'draft@example.test');
});

test('role workspace audit shows before and after settings in both languages', async t => {
  const {page,identity}=await fixture(t);
  identity.is_maintainer=true;
  await stubManagement(page);
  await page.route('**/mock-api/admin/audit',route=>route.fulfill({json:[{
    id:'settings',action:'team.workspaces',actor_name:'Alex',team_id:'fixture-team',
    created_at:'2026-03-01T10:00:00Z',details:{changes:{
      'coach.start':{before:'sessions',after:'videos'},
      'player.tools':{before:['clips','stats'],after:['clips']},
    }},
  }]}));
  await page.goto(base+'/profile/admin');
  await page.locator('#admin-tab-audit').click();
  const audit=page.locator('.adminAudit');
  await audit.getByText('Alex').waitFor();
  const english=await audit.innerText();
  assert.match(english,/Coach.*Starting view/);
  assert.match(english,/Player.*Available tools/);
  assert.match(english,/Sessions → Manage videos/);
  assert.match(english,/Clips, Stats → Clips/);
  assert.doesNotMatch(english,/\[object Object\]|team\.workspaces/);
  await page.getByLabel('Language').selectOption('de');
  const german=await audit.innerText();
  assert.match(german,/Coach.*Startansicht/);
  assert.match(german,/Spieler.*Verfügbare Werkzeuge/);
  assert.match(german,/Einheiten → Videos verwalten/);
  assert.match(german,/Clips, Statistik → Clips/);
  assert.doesNotMatch(german,/\[object Object\]|team\.workspaces/);
});

test('teamless maintainer can provision an organization and filter the platform audit before the event limit', async t => {
  const {page,identity,counts}=await fixture(t);
  Object.assign(identity,{is_maintainer:true,team_id:null,team_name:null,memberships:[],organizations:[]});
  const orgs=[{id:'one',name:'Saints'}], filters=[];
  const baseEvent={actor:'admin',actor_name:'Alex',created_at:'2026-03-01T10:00:00Z',details:{}};
  const all=[{...baseEvent,id:'1',action:'login',organization_id:null}];
  await page.route('**/mock-api/admin/**',async route=>{
    const url=new URL(route.request().url()),resource=url.pathname.split('/').pop();
    if(resource==='organizations'){
      if(route.request().method()==='POST'){
        assert.deepEqual(route.request().postDataJSON(),{name:'Wildcats'});
        orgs.push({id:'two',name:'Wildcats'});
        return route.fulfill({status:201,json:orgs[1]});
      }
      return route.fulfill({json:orgs});
    }
    if(resource==='audit'){
      filters.push(url.search);
      const event={...baseEvent,id:'2',action:'team.create',organization_id:'one',team_id:'men'};
      return route.fulfill({json:url.searchParams.has('organization_id')?[event]:all});
    }
    return route.fulfill({json:resource==='diagnostics'?{processing_failures:[]}:[]});
  });
  await page.route('**/mock-api/api/organizations/*',route=>route.fulfill({json:{
    ...orgs.find(o=>route.request().url().endsWith('/'+o.id)),teams:[],members:[],invitations:[],
  }}));
  await page.goto(base);
  await page.locator('#admin-panel').waitFor();
  assert.equal(page.url(),base+'/profile/admin');
  assert.equal(counts.films+counts.games,0);
  await page.locator('#admin-tab-audit').click();
  await page.locator('.adminAudit').getByText('Signed in').waitFor();
  await page.getByLabel('Audit scope').selectOption('one');
  await page.locator('.adminAudit').getByText('Team created').waitFor();
  assert.equal(await page.locator('.adminAudit').getByText('Signed in').count(),0);
  await page.getByLabel('Audit scope').selectOption('platform');
  await page.locator('.adminAudit').getByText('Signed in').waitFor();
  assert.ok(filters.includes('?organization_id=one') && filters.includes('?platform_only=true'));
  await page.getByRole('tab',{name:'Clubs',exact:true}).click();
  assert.equal(await page.locator('.adminTeamNew').count(),0);
  for(const width of [320,768,1440]) {
    await page.setViewportSize({width,height:820});
    assert.ok(await page.locator('.newClubForm').evaluate(form => {
      const [field,button] = ['input','button'].map(q=>form.querySelector(q).getBoundingClientRect());
      return document.documentElement.scrollWidth <= innerWidth &&
        (field.bottom<=button.top || (field.right<=button.left && Math.abs(field.y-button.y)<2));
    }), 'Organization name and action stay aligned at '+width);
  }
  await page.locator('.newClubForm input').fill('Wildcats');
  await page.getByRole('button',{name:'Create club',exact:true}).click();
  const card=page.locator('.platformClub').filter({hasText:'Wildcats'});
  await card.getByRole('button',{name:'Open club'}).click();
  await page.waitForURL(base+'/clubs?club=two');
  await page.locator('.clubAdd').waitFor();
  assert.equal(await page.getByRole('combobox',{name:'Switch club'}).inputValue(),'two');
  await page.reload();
  await page.locator('.clubAdd').waitFor();
  assert.equal(await page.locator('.orgSelector select').inputValue(),'two');
  assert.equal(counts.films+counts.games,0);
});

test('club manager manages only the chosen organization and its audit without a team or global calls', async t => {
  const {page,identity,counts}=await fixture(t);
  const orgs=[{id:'a',name:'Saints',is_admin:true},{id:'b',name:'Wildcats',is_admin:true},{id:'c',name:'Not managed',is_admin:false}];
  Object.assign(identity,{user_id:'club',team_id:null,team_name:null,memberships:[],organizations:orgs});
  const adminCalls=await stubManagement(page),created=[];
  const teams=[{id:'old',name:'Herren',organization_id:'a'}];
  const member={id:'coach',name:'Dana Coach',memberships:[{team_id:'old',membership_id:'old-link',role:'coach'}]};
  await page.route('**/mock-api/api/organizations/**',async route=>{
    const req=route.request(), [id,...parts]=new URL(req.url()).pathname.split('/organizations/')[1].split('/');
    const path=parts.join('/');
    assert.ok(['a','b'].includes(id));
    if(path==='audit')return route.fulfill({json:[{id:'event',actor_name:id==='a'?'Saints manager':'Wildcats manager',actor:'manager',action:'team.create',organization_id:id,created_at:'2026-01-01T00:00:00Z'}]});
    if(path==='teams' && req.method()==='POST'){
      assert.equal(id,'a');
      created.push(req.postDataJSON());
      teams.push({id:'new',name:'Damen',organization_id:id});
      return route.fulfill({status:201,json:teams[1]});
    }
    if(path==='teams/new/members/coach'){
      assert.equal(req.method(),'POST');
      assert.deepEqual(req.postDataJSON(),{role:'player'});
      member.memberships.push({team_id:'new',membership_id:'new-link',role:'player'});
      return route.fulfill({status:201,json:{membership_id:'new-link'}});
    }
    assert.equal(path,'');
    return route.fulfill({json:{...orgs.find(org=>org.id===id), teams:id==='a'?teams:[],members:id==='a'?[member]:[],invitations:[]}});
  });
  await page.goto(base);
  await page.locator('.clubAdd').waitFor();
  assert.equal(page.url(),base+'/clubs');
  assert.equal(await page.getByRole('button',{name:'New club'}).count(),0);
  assert.equal(await page.locator('.orgSelector option').count(),2);
  await page.locator('.clubAdd input').fill('Damen');
  await page.locator('.clubAdd button').click();
  await page.locator('.clubRow h3').filter({hasText:'Damen'}).waitFor();
  assert.deepEqual(created,[{name:'Damen'}]);
  const section=index=>page.locator('.orgSections button').nth(index).click();
  await section(1);
  const person=page.locator('details.clubRow').filter({hasText:'Dana Coach'});
  await person.locator('summary').click();
  await person.locator('form select').first().selectOption('new');
  assert.equal(await person.locator('form option[value=manager]').count(),0);
  await person.locator('form select').last().selectOption('player');
  await person.locator('form button').click();
  await answerConfirmation(page,'Assign team');
  await person.locator('summary').filter({hasText:'Damen · Member'}).waitFor();
  assert.match(await person.locator('summary').innerText(),/Herren · Coach/);
  await section(3);
  await page.locator('.adminAudit').getByText('Saints manager').waitFor();
  await page.locator('.orgSelector select').selectOption('b');
  await page.getByText('No teams yet.').waitFor();
  await section(3);
  await page.locator('.adminAudit').getByText('Wildcats manager').waitFor();
  assert.equal(await page.getByText('Saints manager').count(),0);
  await page.locator('.localeSwitch select').selectOption('de');
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:800});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      document.querySelector('.teamBrand').getBoundingClientRect().right<=document.querySelector('.accountActions').getBoundingClientRect().left),'Header and club audit at '+width);
  }
  assert.equal(counts.films+counts.games,0);
  assert.deepEqual(adminCalls,[]);
});

test('a coach can view team members and upload video but cannot onboard accounts or administer their club', async t => {
  const {page,identity}=await fixture(t);
  const team={team_id:identity.team_id,team_name:'Herren',role:'coach',organization_id:'a',organization_name:'Saints'};
  Object.assign(identity,team,{memberships:[team,{...team,team_id:'b',role:'player',organization_id:'b',organization_name:'Wildcats'}],organizations:[{id:'a',name:'Saints',is_admin:false},{id:'b',name:'Wildcats',is_admin:false}]});
  const calls=await stubManagement(page);
  await page.route('**/mock-api/api/team/members',route=>route.fulfill({json:[{name:'Test player',role:'player',membership_id:'m'}]}));
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await page.getByRole('button',{name:'Add clips',exact:true}).waitFor();
  await page.locator('.teamTrigger').click();
  assert.deepEqual(await page.locator('.teamOrgName').allTextContents(),['Saints','Wildcats']);
  assert.match(await page.locator('.teamTrigger').textContent(),/Saints · Herren/);
  await page.goto(base+'/profile/team');
  await page.getByText('Test player').waitFor();
  assert.equal(await page.getByRole('button',{name:'Team settings',exact:true}).count(),0);
  assert.equal(await page.locator('.teamRegistration,.teamIdentity,.teamRoster select,.teamRoster .adminDanger').count(),0);
  await page.goto(base+'/clubs');
  await page.locator('.profilePage').waitFor();
  assert.equal(page.url(),base+'/profile');
  assert.deepEqual(calls,[]);
});

test('an unavailable club link never opens a different workspace; switching protects invitation drafts', async t => {
  const {page,identity}=await fixture(t);
  const a={id:'a',name:'Saints',is_admin:true},b={id:'b',name:'Wildcats',is_admin:true};
  Object.assign(identity,{team_id:null,team_name:null,memberships:[],organizations:[a]});
  const requests=[];
  await page.route('**/mock-api/api/organizations/**',route=>{
    const id=route.request().url().split('/').pop();
    requests.push([route.request().method(),id]);
    return route.fulfill({json:{...id==='a'?a:b,teams:[],invitations:[],members:[]}});
  });
  const picker=page.locator('.orgSelector select');
  await page.goto(base+'/clubs?club=revoked');
  await page.getByRole('alert').filter({hasText:'unavailable'}).waitFor();
  assert.equal(await picker.inputValue(),'');
  assert.equal(await picker.isEnabled(),true);
  assert.equal(await page.locator('.clubPanel').count(),0);
  assert.deepEqual(requests,[]);
  await picker.selectOption('a');
  await page.locator('.clubAdd').waitFor();
  assert.equal(page.url(),base+'/clubs?club=a');
  assert.equal(await picker.count(),0);
  assert.match(await page.locator('.singleClub').innerText(),/Saints/);
  identity.organizations=[a,b];
  await page.reload();
  const section=name=>page.locator('.orgSections').getByRole('button',{name,exact:true});
  await section('Invitations').click();
  assert.ok(await page.getByRole('combobox',{name:'Switch club'}).isVisible());
  const email=page.locator('.orgConsole input[name=email]');
  await email.fill('keep-me@example.test');
  await section('Teams').click();
  await answerConfirmation(page,'Discard',false);
  assert.equal(await email.inputValue(),'keep-me@example.test');
  await picker.selectOption('b');
  await answerConfirmation(page,'Discard',false);
  assert.equal(await picker.inputValue(),'a');
  assert.equal(await email.inputValue(),'keep-me@example.test');
  assert.ok(requests.every(([method,id])=>method==='GET' && id==='a'));
  await picker.selectOption('b');
  await answerConfirmation(page,'Discard');
  await page.waitForURL(base+'/clubs?club=b');
  await page.locator('.clubAdd').waitFor();
  assert.deepEqual(requests.at(-1),['GET','b']);
  await page.setViewportSize({width:320,height:780});
  await page.locator('.localeSwitch select').selectOption('de');
  assert.ok(await page.getByRole('combobox',{name:'Verein wechseln'}).isVisible());
  await page.locator('.orgSections button').last().click();
  const save = page.locator('.clubSettings button.primary');
  assert.ok(await save.evaluate(el => el.scrollWidth <= el.clientWidth+1 &&
    el.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await email.count(),0);
});

test('the club huddle and platform shield are independent header destinations', async t => {
  for (const [role,admin,maintainer] of [
    ['manager',false,false], ['player',true,false], ['coach',false,false],
    ['player',false,false], ['player',false,true],
  ]) {
    const {page,identity}=await fixture(t,true,role);
    const club={id:'a',name:'Saints',is_admin:admin};
    const team={team_id:identity.team_id,team_name:'Herren',role,organization_id:club.id,organization_name:club.name};
    Object.assign(identity,team,{user_id:'member',memberships:[team],organizations:[club],is_maintainer:maintainer});
    await stubManagement(page);
    await page.route('**/mock-api/admin/organizations',route=>route.fulfill({json:[club]}));
    await page.route('**/mock-api/api/organizations/a',route=>route.fulfill({json:{
      ...club,teams:[{id:team.team_id,name:team.team_name,organization_id:club.id}],members:[],invitations:[],
    }}));
    await page.goto(base);
    await page.locator('.teamTrigger').waitFor();
    const header=page.locator('.appTopbar');
    const building=header.getByRole('button',{name:'Club management',exact:true});
    const shield=header.getByRole('button',{name:'Platform administration',exact:true});
    const canOpenClub=admin || maintainer || role==='manager';
    assert.equal(await header.locator('.organizationButton').count(),Number(canOpenClub));
    assert.equal(await header.locator('.platformButton').count(),Number(maintainer));
    assert.equal(await building.isVisible(),canOpenClub);
    assert.equal(await shield.isVisible(),maintainer);
    if(!canOpenClub)continue;
    const icon=await building.locator('svg path').getAttribute('d');
    assert.ok(icon);
    assert.notEqual(icon,await header.locator('.teamTrigger svg path').first().getAttribute('d'));
    if(maintainer)assert.notEqual(icon,await shield.locator('svg path').getAttribute('d'));
    await building.click();
    await page.waitForURL(url=>url.pathname==='/clubs');
    assert.equal(await building.getAttribute('aria-current'),'page');
    await page.locator('.orgConsole .adminHeading').waitFor();
    assert.equal(await page.locator('.orgConsole').getByRole('button',{name:'Admin console',exact:true}).count(),0);
    if(maintainer){
      await shield.click();
      await page.waitForURL(url=>url.pathname==='/profile/admin');
      await page.locator('#admin-panel').waitFor();
      assert.equal(await shield.getAttribute('aria-current'),'page');
      assert.equal(await building.getAttribute('aria-current'),null);
    }
  }
});

test('long club and team names leave both administration icons visible and separate on narrow screens', async t => {
  const {page,identity}=await fixture(t,true,'manager');
  const club={id:'a',name:'DeLaSalle Saints '+ 'International'.repeat(7),is_admin:true};
  const team={team_id:identity.team_id,team_name:'Herren '+ 'Varsity'.repeat(14),role:'manager',organization_id:club.id,organization_name:club.name};
  Object.assign(identity,team,{memberships:[team],organizations:[club],is_maintainer:true});
  await page.goto(base);
  await page.locator('.appTopbar .organizationButton').waitFor();
  await page.locator('.appTopbar .platformButton').waitFor();
  for(const width of [320,390,1440]){
    await page.setViewportSize({width,height:820});
    for(const locale of ['de','en']){
      await page.locator('.localeSwitch select').selectOption(locale);
      const geometry=await page.locator('.appTopbar').evaluate(el=>{
        const boxes=[...el.querySelectorAll('.teamBrand,.teamTrigger,.accountActions > *')]
          .filter(node=>node.getClientRects().length).map(node=>node.getBoundingClientRect());
        const icons=[...el.querySelectorAll('.organizationButton svg,.platformButton svg')];
        return {
          fits:document.documentElement.scrollWidth<=innerWidth && boxes.every(box=>
            box.left>=0 && box.right<=innerWidth+1 && box.width>0 && box.height>0),
          separate:boxes.every((box,i)=>boxes.slice(i+1).every(other=>
            box.right<=other.left+1 || other.right<=box.left+1 || box.bottom<=other.top+1 || other.bottom<=box.top+1)),
          icons:icons.length===2 && icons.every(svg=>{
            const b=svg.getBoundingClientRect(),button=svg.closest('button').getBoundingClientRect();
            return b.width>=14 && b.height>=14 && b.left>=button.left && b.right<=button.right &&
              b.top>=button.top && b.bottom<=button.bottom;
          }),
        };
      });
      assert.deepEqual(geometry,{fits:true,separate:true,icons:true},locale+' at '+width);
      const gaps=await page.locator('.appTopbar .accountActions').evaluate(el=>{
        const faces=[...el.children].map(node=>{
          const box=node.getBoundingClientRect();
          const width=node.classList.contains('localeSwitch')?box.width:node.classList.contains('profileButton')?node.firstElementChild.getBoundingClientRect().width:parseFloat(getComputedStyle(node,'::before').width);
          return {left:box.x+(box.width-width)/2,right:box.right-(box.width-width)/2};
        });
        return faces.slice(1).map((face,i)=>face.left-faces[i].right);
      });
      assert.ok(Math.max(...gaps)-Math.min(...gaps)<=1&&Math.min(...gaps)>=3,locale+' at '+width+' gaps '+gaps);

    }
  }
});

test('platform onboarding chooses the organization before a team and never carries an old team or role across clubs', async t=>{
  const {page,identity}=await fixture(t);
  Object.assign(identity,{is_maintainer:true,organizations:[],memberships:[],team_id:null,team_name:null});
  const orgs=[{id:'one',name:'Saints'},{id:'two',name:'Wildcats'}];
  const teams=orgs.map(org=>({organization_id:org.id,name:'Herren',id:'team-'+org.id}));
  const writes=[];
  await page.route('**/mock-api/admin/**',route=>{
    const req=route.request(),resource=new URL(req.url()).pathname.split('/').pop();
    if(req.method()==='POST'){
      writes.push(req.postDataJSON());
      return route.fulfill({status:201,json:{id:'member'}});
    }
    return route.fulfill({json:({organizations:orgs,teams,diagnostics:{processing_failures:[]}})[resource]||[]});
  });
  await page.goto(base+'/profile/admin?section=create');
  const org=page.locator('#member-organization'), team=page.locator('#member-team'), role=page.locator('#member-role');
  await org.waitFor();assert.equal(await team.count(),0);assert.equal(await role.count(),0);
  await org.selectOption('one');
  assert.equal(await team.locator('option[value="team-two"]').count(),0);
  await team.selectOption('team-one');assert.deepEqual(await role.locator('option').allTextContents(),['Member','Coach']);await role.selectOption('coach');
  await org.selectOption('two');assert.equal(await team.inputValue(),'');assert.equal(await role.count(),0);
  assert.equal(await team.locator('option[value="team-one"]').count(),0);
  await page.locator('#member-email').fill('pending@example.com');
  await page.locator('#member-password').fill('synthetic-password');
  await page.locator('.adminCreate form button').click();
  await page.getByText('Member created. They can sign in now.').waitFor();
  assert.equal(writes[0].organization_id,'two'); assert.equal(writes[0].team_id,null);
  assert.equal(writes[0].role,undefined);
  await page.locator('#admin-tab-invitations').click();
  await page.route('**/mock-api/api/organizations/one',route=>route.fulfill({json:{...orgs[0],members:[],teams:[teams[0]],invitations:[]}}));
  await page.route('**/mock-api/api/organizations/one/invitations',route=>{
    writes.push(route.request().postDataJSON());return route.fulfill({json:{id:'org-invite'}});
  });
  assert.equal(await page.locator('#invite-email').count(),0);
  await page.locator('#invite-organization').selectOption('one');
  await page.locator('.inviteForm button').click();
  await page.waitForURL(base+'/clubs?club=one&section=invitations');
  await page.locator('.clubPanel input[name=email]').fill('invitee@example.test');
  assert.ok(await page.locator('.clubPanel select[name=role]').isDisabled());
  await page.getByRole('button',{name:'Send invitation'}).click();
  await page.getByText('Changes saved.').waitFor();
  assert.deepEqual(writes[1],{email:'invitee@example.test',team_id:null});

});

test('club-only invitation, explicit member enrollment, team removal and empty organization deletion are separated',async t=>{
  const {page,identity}=await fixture(t);
  Object.assign(identity,{is_maintainer:true,team_id:null,team_name:null,memberships:[],organizations:[]});
  const org={id:'a',name:'Saints'},team={id:'h',name:'Herren',organization_id:'a'};
  const person={id:'p',name:'New Member',email:'p@example.test',memberships:[]};
  const data={...org,members:[],invitations:[],teams:[team]};
  const writes=[];let deleted=false;
  await page.route('**/mock-api/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname.split('/mock-api')[1];
    if(path==='/admin/organizations')return route.fulfill({json:deleted?[]:[org]});
    if(path==='/admin/teams')return route.fulfill({json:data.teams});
    if(path==='/admin/diagnostics')return route.fulfill({json:{processing_failures:[]}});
    if(path.startsWith('/admin/')&&req.method()==='GET'&&path!=='/admin/users')return route.fulfill({json:[]});
    if(path==='/admin/organizations/a'&&req.method()==='DELETE')deleted=true;
    if(path==='/admin/users')return route.fulfill({json:[person]});
    if(path==='/api/organizations/a')return route.fulfill({json:data});
    if(req.method()==='GET')return route.fallback();
    if(!path.includes('organizations/')) return route.fallback();
    if(path==='/admin/organizations/a/members/p')data.members=[person];
    if(path==='/api/organizations/a/teams/h/trash'){
      data.teams=[];org.trashed_team_count=1;
      data.trash=[{...team,deleted_at:new Date().toISOString(),purge_at:new Date(Date.now()+30*86400000).toISOString()}];
    }
    if(path==='/api/organizations/a/teams/h/restore'){data.teams=[team];org.trashed_team_count=0;data.trash=[];}
    if(path==='/api/organizations/a/members/p')data.members=[];
    if(path==='/api/organizations/a/invitations')assert.deepEqual(req.postDataJSON(),{email:'invite@example.test',team_id:null});
    writes.push(req.method()+' '+path);
    return route.fulfill({json:{ok:true}});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.goto(base+'/clubs');
  await page.locator('.clubAdd').waitFor();
  assert.equal(await button('Delete club').count(),0);
  assert.equal(await button('Create club').count(),0);
  await page.locator('.platformButton').click();
  await page.getByRole('tab',{name:'Clubs'}).click();
  await page.locator('.clubRemove summary').click();
  assert.ok(await button('Delete club').isDisabled());
  await button('Open club').click();
  await page.locator('.orgSections button').nth(1).click();
  await page.locator('.addClubAccount summary').click();
  await page.locator('select[name=account]').selectOption('p');await button('Add to club').click();
  await answerConfirmation(page,'Add to club');
  const member=page.locator('details.clubRow').filter({has:page.locator('summary').filter({hasText:'New Member'})});
  await member.locator('summary').click();
  assert.match(await member.innerText(),/No team membership/);
  assert.ok(await member.getByRole('button',{name:'Assign team'}).isVisible());
  await button('Remove from club').click();await answerConfirmation(page,'Remove from club');
  await member.waitFor({state:'detached'});
  await page.locator('.orgSections button').first().click();
  await button('Team settings: Herren').click();
  await button('Move to Trash').click();assert.match(await answerConfirmation(page,'Move to Trash',false),/Restore by/);
  assert.equal(writes.length,2);
  await button('Move to Trash').click();await answerConfirmation(page,'Move to Trash');
  await page.getByText('No teams yet.').waitFor();
  await button('Trash').click();
  await page.getByText(/Permanently deleted on/).waitFor();
  await button('Restore team').click();await answerConfirmation(page,'Restore team',false);
  assert.equal(writes.length,3);
  await button('Restore team').click();await answerConfirmation(page,'Restore team');
  await page.getByText('No teams in Trash.').waitFor();
  await page.locator('.orgSections button').first().click();
  await button('Team settings: Herren').click();
  await button('Move to Trash').click();await answerConfirmation(page,'Move to Trash');
  await page.getByText('No teams yet.').waitFor();
  await page.locator('.orgSections button').nth(2).click();
  await page.locator('.clubPanel input[name=email]').fill('invite@example.test');
  await button('Send invitation').click();
  await page.locator('.orgConsole > .notice[role=status]').waitFor();
  await page.locator('.platformButton').click();
  await page.getByRole('tab',{name:'Clubs'}).click();
  await page.locator('.clubRemove summary').click();
  assert.ok(await button('Delete club').isDisabled());
  await page.getByText(/Teams in Trash: 1/).waitFor();
  // Simulate the worker finishing retention, then refresh platform state.
  org.trashed_team_count=0;data.trash=[];
  await page.locator('.adminHeaderTools .uiIconButton').click();
  await button('Delete club').click();await answerConfirmation(page,'Delete club',false);
  assert.equal(writes.length,6);
  await button('Delete club').click();await answerConfirmation(page,'Delete club');
  await page.locator('.platformClub').waitFor({state:'detached'});
  assert.ok(deleted);
  assert.deepEqual(writes,['PUT /admin/organizations/a/members/p','DELETE /api/organizations/a/members/p','POST /api/organizations/a/teams/h/trash','POST /api/organizations/a/teams/h/restore','POST /api/organizations/a/teams/h/trash','POST /api/organizations/a/invitations','DELETE /admin/organizations/a']);
});

test('native organization chevrons are inset in both themes and keep keyboard and forced-color controls', async t => {
  const {page,identity}=await fixture(t);
  const clubs=[{id:'a',name:'Default organization',is_admin:true},{id:'b',name:'Long club name '.repeat(7),is_admin:true}];
  Object.assign(identity,{team_id:null,team_name:null,memberships:[],organizations:clubs});
  await page.route('**/mock-api/api/organizations/*',route=>route.fulfill({json:{
    ...clubs.find(club=>route.request().url().endsWith('/'+club.id)),teams:[],members:[],invitations:[],
  }}));
  await page.goto(base+'/clubs');
  const picker=page.locator('.orgSelector select');
  await picker.waitFor();
  const metrics=()=>picker.evaluate(el=>{
    const css=getComputedStyle(el);
    return {image:css.backgroundImage,appearance:css.appearance,inset:css.backgroundPositionX,
      end:parseFloat(css.paddingInlineEnd),width:el.offsetWidth,fits:document.documentElement.scrollWidth<=innerWidth};
  });
  for(const width of [1440,390,320]){
    await page.setViewportSize({width,height:820});
    const states=[];
    for(const mode of ['light','dark']){
      await page.emulateMedia({colorScheme:mode});
      await page.waitForFunction(mode=>document.documentElement.dataset.theme===mode,mode);
      const state=await metrics();
      assert.equal(state.appearance,'none');
      assert.match(state.image,/image\/svg\+xml/);
      assert.match(state.inset,/10px/);
      assert.ok(state.end>=30 && state.fits,mode+' at '+width);
      states.push(state);
    }
    assert.equal(states[0].width,states[1].width);
    assert.notEqual(states[0].image,states[1].image);
  }
  const initial=await metrics();
  await picker.press('ArrowDown');
  await page.waitForURL(base+'/clubs?club=b');
  assert.equal(await picker.inputValue(),'b');
  assert.equal((await metrics()).width,initial.width);
  await page.emulateMedia({forcedColors:'active'});
  const native=await metrics();
  assert.notEqual(native.appearance,'none');
  assert.equal(native.image,'none');
  assert.equal(native.width,initial.width);
});

test('native statistics selects have room for arrows without doubling custom session, speed or language icons', async t => {
  const {page}=await fixture(t);
  const background=locator=>locator.evaluate(el=>getComputedStyle(el).backgroundImage);
  await page.goto(base);
  await page.getByRole('button',{name:'Filters',exact:true}).click();
  assert.equal(await background(page.locator('.sessionSelect select').first()),'none');
  assert.equal(await background(page.locator('.localeSwitch select')),'none');
  await page.goto(base+'/sessions/fixture-session?play=fixture-play-1');
  await selected(page,1);
  assert.equal(await background(page.locator('.replayOptions select')),'none');
  await page.getByRole('button',{name:'Stats',exact:true}).click();
  const controls=page.locator('.reportControls select');
  await controls.first().waitFor();
  assert.ok(await controls.evaluateAll(items=>items.every(el=>{
    const css=getComputedStyle(el);
    return css.backgroundImage!=='none' && parseFloat(css.paddingInlineEnd)>=30;
  })));
});

test('organization admin explicitly adds themselves as a coach from the team and sees the whole directory', async t=>{
  const {page,identity,counts}=await fixture(t);
  const org={id:'a',name:'Saints',is_admin:true};
  const team={id:'men',name:'Herren',organization_id:'a'};
  Object.assign(identity,{team_id:null,team_name:null,user_id:'self',role:'player',organizations:[org],memberships:[]});
  const me={id:'self',name:'Test Admin',is_admin:true,memberships:[]};
  const data={...org,teams:[team],members:[me,{id:'other',name:'Other Person',memberships:[]}],invitations:[]};
  await page.route('**/mock-api/api/organizations/a',route=>route.fulfill({json:data}));
  let writes=0;
  await page.route('**/mock-api/api/organizations/a/teams/men/members/self',route=>{
    assert.equal(route.request().method(),'POST');
    assert.deepEqual(route.request().postDataJSON(),{role:'coach'});
    writes++;
    me.memberships=[{membership_id:'ms',team_id:'men',role:'coach'}];
    const role={team_id:'men',team_name:'Herren',organization_id:'a',organization_name:'Saints',role:'coach'};
    Object.assign(identity,role,{memberships:[role],default_team_id:'men'});
    return route.fulfill({status:201,json:{membership_id:'ms'}});
  });
  await page.goto(base);
  const row=page.locator('.clubRow').filter({has:page.getByRole('heading',{name:'Herren'})});
  await row.getByRole('button',{name:'Add member'}).click();
  const person=row.locator('select[name=person]'),role=row.locator('select[name=role]');
  await person.selectOption('self');
  assert.match(await person.locator('option:checked').innerText(),/Test Admin.*You/);
  assert.equal(await role.locator('option[value=manager]').count(),0);
  assert.equal(counts.films+counts.games,0);
  await role.selectOption('coach');
  await row.getByRole('button',{name:'Assign member'}).click();
  await answerConfirmation(page,'Assign member',false);
  assert.equal(writes,0);
  await row.getByRole('button',{name:'Assign member'}).click();
  await answerConfirmation(page,'Assign member');
  await page.locator('.teamTrigger').filter({hasText:'Herren'}).waitFor();
  assert.equal(writes,1);
  await row.getByRole('button',{name:'Members',exact:true}).click();
  await page.getByText('Herren · Coach',{exact:true}).waitFor();
  await page.getByRole('button',{name:'All members'}).click();
  await page.getByText('Other Person',{exact:true}).waitFor();
  assert.equal(await page.locator('.platformButton').count(),0);
});

test('selected team shows both club and team for a single organization, including mobile',async t=>{
  const {page,identity}=await fixture(t,true,'manager');
  const club={id:'a',name:'DeLaSalle Saints',is_admin:true};
  const team={team_id:identity.team_id,team_name:'Herren',role:'manager',organization_id:club.id,organization_name:club.name};
  Object.assign(identity,team,{memberships:[team],organizations:[club],is_maintainer:true});
  await page.goto(base);
  const control=page.getByRole('button',{name:'Switch team: DeLaSalle Saints · Herren',exact:true});
  await control.waitFor();
  for(const width of [320,390,540,768,1440]){
    await page.setViewportSize({width,height:820});
    const result=await control.evaluate(el=>{
      const club=el.querySelector('.currentClubName'),team=el.querySelector('.currentTeamName');
      const a=club.getBoundingClientRect(), b=team.getBoundingClientRect(), box=el.getBoundingClientRect();
      return {club:club.innerText,team:team.innerText,visible:a.width>0&&b.width>0&&a.top>=box.top&&b.bottom<=box.bottom+1&&team.scrollWidth<=team.clientWidth+1,
        stacked:a.bottom<=b.top+1, fits:box.right<=document.querySelector('.accountActions').getBoundingClientRect().left+1&&document.documentElement.scrollWidth<=innerWidth};
    });
    assert.deepEqual(result,{club:club.name,team:team.team_name,visible:true,stacked:width<=760,fits:true},'team label at '+width);
  }
});

test('standalone account has no automatic club or player role, and profile has no admin shortcut',async t=>{
  const {page,identity,counts}=await fixture(t);
  Object.assign(identity,{role:null,team_id:null,team_name:null,memberships:[],organizations:[],is_maintainer:true});
  await page.goto(base+'/profile');
  const profile=page.locator('.profilePage');
  await profile.getByText('No club',{exact:true}).waitFor();
  await profile.getByText('No team assigned',{exact:true}).waitFor();
  assert.equal(await profile.getByText('Member',{exact:true}).count(),0);
  assert.equal(await profile.getByRole('button',{name:'Admin console'}).count(),0);
  await page.locator('.platformButton').waitFor();
  assert.equal(counts.films+counts.games,0);
});

test('club settings show a live preview and save only intentional branding changes',async t=>{
  const {page,identity}=await fixture(t);
  const club={id:'a',name:'Saints',is_admin:true,color:'#123456'};
  Object.assign(identity,{role:null,team_id:null,team_name:null,memberships:[],organizations:[club]});
  const writes=[];
  await page.route('**/mock-api/api/organizations/a',r=>{
    if(r.request().method()==='PATCH'){
      const change=r.request().postDataJSON();writes.push(change);Object.assign(club,change);
    }
    return r.fulfill({json:{...club,members:[],invitations:[],teams:[]}});
  });
  await page.goto(base+'/clubs?section=settings');
  const form=page.locator('.clubSettings');
  await form.waitFor();
  await form.locator('input[name=name]').fill('DeLaSalle Saints');
  await form.locator('.clubSwatches button').first().click();
  assert.equal(await form.locator('.previewTitle').innerText(),'DeLaSalle Saints');
  assert.equal(writes.length,0);
  await page.locator('.orgSections button').first().click();await answerConfirmation(page,'Discard',false);
  await form.locator('button.primary').click();await form.getByText('Changes saved.').waitFor();
  assert.deepEqual(writes,[{name:'DeLaSalle Saints',color:'#4149a4'}]);
  await page.reload();await form.getByText('DeLaSalle Saints',{exact:true}).waitFor();
  await page.locator('.localeSwitch select').selectOption('de');
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:820});
    assert.ok(await form.evaluate(el=>document.documentElement.scrollWidth<=innerWidth &&
      [...el.querySelectorAll('button,label,input')].filter(n=>n.offsetWidth).every(n=>n.getBoundingClientRect().right<=innerWidth+1&&n.scrollWidth<=n.clientWidth+1)), 'settings fit at '+width);
  }
});

test('club managers configure statistics per team; team assignments never grant club access',async t=>{
  const {page,identity}=await fixture(t,true,'manager');
  const club={id:'a',name:'Saints',is_admin:true};
  const teams=['Herren','Damen'].map((name,i)=>({id:i?'women':identity.team_id,name,organization_id:club.id,members_can_edit_stats:false}));
  const members=[{id:'p',name:'Existing Member',memberships:[],is_admin:false,disabled:false}];
  Object.assign(identity,{user_id:'manager',organizations:[club],memberships:teams.map(team=>({
    team_id:team.id,team_name:team.name,organization_id:club.id,organization_name:club.name,role:'manager'
  }))});
  const changes=[];
  await page.route('**/mock-api/api/organizations/a',r=>r.fulfill({json:{...club,teams,members,invitations:[]}}));
  await page.route('**/mock-api/api/organizations/a/teams/*',route=>{
    assert.equal(route.request().method(),'PATCH');
    const id=route.request().url().split('/').pop();
    const team=teams.find(item=>item.id===id);
    const payload=route.request().postDataJSON();changes.push([id,payload]);
    Object.assign(team,payload);
    return route.fulfill({json:team});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.goto(base+'/clubs');
  await button('Team settings: Herren').click();
  const flag=page.getByLabel('Allow members to edit statistics');
  assert.equal(await flag.isChecked(),false);
  await flag.check();await button('Back to teams').click();
  await answerConfirmation(page,'Discard',false);
  assert.ok(await flag.isChecked());await button('Cancel').click();
  assert.equal(await flag.isChecked(),false);assert.deepEqual(changes,[]);
  await flag.check();await button('Save settings').click();await page.getByText('Changes saved.').waitFor();
  assert.deepEqual(changes,[[identity.team_id,{members_can_edit_stats:true}]]);
  await button('Back to teams').click();await button('Team settings: Damen').click();
  assert.equal(await flag.isChecked(),false);
  await button('Back to teams').click();await button('Team settings: Herren').click();
  assert.ok(await flag.isChecked());
  await page.locator('.orgSections').getByRole('button',{name:'Invitations'}).click();
  await page.locator('.clubPanel [name=team_id]').selectOption('women');
  assert.deepEqual(await page.locator('.clubPanel [name=role] option').allTextContents(),['Member','Coach']);
  await page.locator('.orgSections').getByRole('button',{name:'Teams',exact:true}).click();
  await page.locator('.clubRow').first().getByRole('button',{name:'Add member'}).click();
  await page.locator('.addTeamMember select[name=person]').selectOption('p');
  assert.deepEqual(await page.locator('.addTeamMember select[name=role] option').allTextContents(),['Member','Coach']);
});

test('team settings replace the list, protect drafts, preview inherited branding and target the selected team',async t=>{
  const {page,identity}=await fixture(t);
  const club={id:'a',name:'DeLaSalle Saints',is_admin:true,color:'#123456',logo_version:'crest'};
  const team={id:'women',name:'Damen',organization_id:club.id};
  Object.assign(identity,{role:null,team_id:null,team_name:null,memberships:[],organizations:[club]});
  const writes=[];
  const image=require('node:fs').readFileSync(require.resolve('../frontend/app/apple-icon.png'));
  await page.route('**/mock-api/api/organizations/a**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname.split('/organizations/a')[1];
    if(!path)return route.fulfill({json:{...club,teams:[{id:'men',name:'Herren'},team],members:[],invitations:[]}});
    if(req.method()==='GET')return route.fulfill({contentType:'image/png',body:image});
    writes.push([req.method(),path]);
    if(path==='/teams/women/logo'){
      team.logo_version=req.method()==='PUT'?'new':null;
      return route.fulfill({json:{logo_version:team.logo_version}});
    }
    const change=req.postDataJSON();
    if(change.name==='Herren')return route.fulfill({status:409,json:{detail:'Name in use.'}});
    Object.assign(team,change);
    return route.fulfill({json:team});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.goto(base+'/clubs');
  await page.locator('.clubAdd input').fill('Juniors');
  await button('Team settings: Damen').click();
  await answerConfirmation(page,'Discard',false);
  assert.equal(await page.locator('.clubAdd input').inputValue(),'Juniors');
  await button('Team settings: Damen').click();
  await answerConfirmation(page,'Discard');
  const editor=page.locator('.teamIdentity');
  await editor.waitFor();
  assert.equal(await page.locator('.clubRow,.clubAdd').count(),0);
  assert.ok(await button('Back to teams').evaluate(el=>el===document.activeElement));
  assert.equal(await editor.getByRole('button',{name:'Move to Trash'}).count(),0);
  assert.equal(await button('Remove logo').count(),0);
  const logo=editor.locator('.clubMark img');
  assert.match(await logo.getAttribute('src'),/organizations\/a\/logo\?v=crest$/);
  const title=editor.getByLabel('Team name');
  await title.fill('Saints Women');
  await button('#2075ce').click();
  assert.equal(await editor.locator('.previewTitle').innerText(),'Saints Women');
  assert.equal(await editor.locator('input[type=color]').inputValue(),'#2075ce');
  await button('Back to teams').click();
  assert.match(await answerConfirmation(page,'Discard',false),/team changes/);
  await button('Cancel').click();
  assert.equal(await title.inputValue(),'Damen');
  assert.equal(await editor.locator('input[type=color]').inputValue(),'#123456');
  assert.ok(await button('Save settings').isDisabled());
  assert.deepEqual(writes,[]);
  await title.fill('Herren');
  await button('Save settings').click();
  await editor.getByRole('alert').waitFor();
  assert.equal(await title.inputValue(),'Herren');
  await title.fill('Saints Women');
  await button('#2075ce').click();
  await button('Save settings').click();
  await editor.getByText('Changes saved.').waitFor();
  assert.equal(team.color,'#2075ce');
  await button('Use club color').click();
  await button('Save settings').click();
  await editor.getByText('Changes saved.').waitFor();
  assert.equal(team.color,null);
  await title.fill('Another draft');
  await editor.locator('input[type=file]').setInputFiles({name:'logo.png',mimeType:'image/png',buffer:image});
  await editor.getByText('Changed logo').waitFor();
  assert.match(await logo.getAttribute('src'),/teams\/women\/logo\?v=new$/);
  await button('Remove logo').click();await answerConfirmation(page,'Remove logo',false);
  assert.equal(team.logo_version,'new');
  await button('Remove logo').click();await answerConfirmation(page,'Remove logo');
  await editor.getByText('Logo removed').waitFor();
  assert.equal(await title.inputValue(),'Another draft');
  assert.match(await logo.getAttribute('src'),/organizations\/a\/logo\?v=crest$/);
  assert.deepEqual(writes,[['PATCH','/teams/women'],['PATCH','/teams/women'],['PATCH','/teams/women'],['PUT','/teams/women/logo'],['DELETE','/teams/women/logo']]);
  await button('Back to teams').click();await answerConfirmation(page,'Discard');
  const opener=button('Team settings: Saints Women');
  await opener.waitFor();
  assert.ok(await opener.evaluate(el=>document.activeElement===el));
});

test('legacy manager sessions retain the team editor without club administration and preserve the roster form',async t=>{
  const {page,identity}=await fixture(t,true,'manager');
  const club={id:'a',name:'DeLaSalle Saints',is_admin:false,color:'#123456'};
  const team={team_id:identity.team_id,team_name:'Herren',role:'manager',organization_id:club.id,organization_name:club.name};
  Object.assign(identity,team,{memberships:[team],organizations:[club]});
  const writes=[];
  await page.route('**/mock-api/api/team/members',route=>route.fulfill({json:[]}));
  await page.route('**/mock-api/api/team/settings',route=>{
    const change=route.request().postDataJSON();writes.push(change);
    team.team_name=identity.team_name=change.name;team.color=change.color;
    return route.fulfill({json:{...change,id:team.team_id}});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const editor=page.locator('.teamIdentity');
  await page.goto(base+'/clubs');
  await editor.waitFor();
  assert.equal(await page.locator('.orgSections,.clubAdd,.teamTrash,.orgSelector select').count(),0);
  assert.match(await page.locator('.singleClub').innerText(),/DeLaSalle Saints/);
  await editor.getByLabel('Team name').fill('Saints Men');
  assert.equal(await editor.locator('.clubMark').innerText(),'SM');
  await button('Save settings').click();
  await editor.getByText('Changes saved.').waitFor();
  assert.deepEqual(writes,[{name:'Saints Men',color:null}]);
  await button('Team members').click();
  await page.waitForURL(base+'/profile/team');
  await page.locator('.teamMemberModes button').nth(1).click();
  const email=page.locator('#team-member-email');
  await email.fill('draft@example.test');
  await button('Team settings').click();
  await editor.waitFor();
  assert.equal(await email.isVisible(),false);
  assert.equal(await editor.getByLabel('Team name').inputValue(),'Saints Men');
  assert.equal(await button('Move to Trash').count(),0);
  await button('#2075ce').click();
  await button('Back to members').click();
  await answerConfirmation(page,'Discard',false);
  await button('Switch to dark mode').click();
  await page.locator('.localeSwitch select').selectOption('de');
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:820});
    assert.ok(await editor.evaluate(el=>document.documentElement.scrollWidth<=innerWidth &&
      [...el.querySelectorAll('button,label,input')].filter(n=>n.offsetWidth).every(n=>n.getBoundingClientRect().right<=innerWidth+1&&n.scrollWidth<=n.clientWidth+1)), 'manager settings fit at '+width);
  }
  await page.locator('.localeSwitch select').selectOption('en');
  await button('Back to members').click();await answerConfirmation(page,'Discard');
  await email.waitFor();
  assert.equal(await email.inputValue(),'draft@example.test');
  assert.equal(writes.length,1);
});

test('one club has a static identity and compact, responsive team, member and invitation lists',async t=>{
  const {page,identity}=await fixture(t);
  const club={id:'a',name:'DeLaSalle Saints',is_admin:true};
  Object.assign(identity,{role:null,team_id:null,team_name:null,memberships:[],organizations:[club]});
  const teams=['Herren','Damen','Junior team with a very long name'].map((name,i)=>({name,id:'team'+i,organization_id:club.id}));
  const members=teams.map((team,i)=>({id:'m'+i,name:'Team coach '+i,is_admin:i===0,
    memberships:[{team_id:team.id,role:'coach',membership_id:'ms'+i}]}));
  const invitations=teams.map((team,i)=>({id:'invite'+i,email:'name'+i+'@example.test',team_id:team.id,role:'coach',expires_at:'2099-01-01'}));
  await page.route('**/mock-api/api/organizations/a',r=>r.fulfill({json:{...club,teams,members,invitations}}));
  await page.goto(base+'/clubs');
  await page.locator('.clubAdd').waitFor();
  assert.equal(await page.locator('.orgSelector select').count(),0);
  assert.equal(await page.locator('.singleClub .clubMark').innerText(),'DS');
  for(const [width,locale] of [[1280,'en'],[390,'de'],[320,'de']]){
    await page.setViewportSize({width,height:820});
    await page.locator('.localeSwitch select').selectOption(locale);
    assert.ok(await page.locator('.singleClub').evaluate(h=>getComputedStyle(h).color===getComputedStyle(h.lastElementChild).color));
    for(let i=0;i<3;i++){
      await page.locator('.orgSections button').nth(i).click();
      const rows=page.locator('.clubDirectory > .clubRow');
      await rows.first().waitFor();
      assert.equal(await rows.count(),3);
      assert.ok(await rows.first().evaluate(row=>row.offsetHeight<=62 && document.documentElement.scrollWidth<=innerWidth &&
        [...row.querySelectorAll('button,summary')].filter(el=>el.offsetWidth).every(el=>el.offsetHeight>=34 && el.getBoundingClientRect().right<=innerWidth+1)),
        'compact rows and usable controls at '+width+' section '+i);
    }
  }
  await page.locator('.orgSections button').first().click();
  await page.locator('.teamActions').first().getByRole('button',{name:'Teameinstellungen: Herren'}).click();
  await page.locator('.teamIdentity').waitFor();
  assert.equal(await page.locator('.clubDirectory').count(),0);
});

test('team settings survive browser history, warn on reload, and discard only after explicit confirmation',async t=>{
  const {page,identity}=await fixture(t,true,'manager');
  const club={id:'a',name:'Saints',is_admin:true,color:'#123456'};
  const team={team_id:identity.team_id,team_name:'Herren',role:'manager',organization_id:club.id,organization_name:club.name};
  Object.assign(identity,team,{memberships:[team],organizations:[club]});
  const writes=[];
  await page.route('**/mock-api/api/organizations/**',route=>{
    if(route.request().method()!=='GET')writes.push(route.request().method());
    return route.fulfill({json:{...club,teams:[{id:'women',name:'Damen'},{id:team.team_id,name:team.team_name}],members:[],invitations:[]}});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const guard=expected=>page.waitForFunction(value=>
    !window.dispatchEvent(new Event('beforeunload',{cancelable:true}))===value,expected);
  const title=page.locator('.teamIdentity input[name=name]');
  await page.goto(base);
  await page.locator('.organizationButton').click();
  await button('Team settings: Herren').click();
  await guard(false);
  await title.fill('Saints Men');
  await guard(true);
  await page.locator('.profileButton').click();
  await page.locator('.profileIdentity').waitFor();
  await guard(true);
  await page.locator('.profileButton').click();
  await title.waitFor();
  assert.equal(await title.inputValue(),'Saints Men');
  await button('#2075ce').click();
  await page.goBack();
  await page.waitForURL(base+'/');
  await title.waitFor({state:'detached'});
  await guard(true);
  await page.goForward();
  await title.waitFor();
  assert.equal(await title.inputValue(),'Saints Men');
  assert.equal(await page.locator('.teamIdentity input[type=color]').inputValue(),'#2075ce');
  await guard(true);
  await button('Back to teams').click();
  await answerConfirmation(page,'Discard',false);
  assert.equal(await title.inputValue(),'Saints Men');
  await button('Back to teams').click();
  await answerConfirmation(page,'Discard');
  await button('Team settings: Herren').waitFor();
  await guard(false);
  await page.goBack();await page.waitForURL(base+'/');
  await page.goForward();
  await button('Team settings: Herren').click();
  assert.equal(await title.inputValue(),'Herren');
  await guard(false);
  assert.deepEqual(writes,[]);
});

test('team settings survive browser history in the manager roster without leaking to Clubs',async t=>{
  const {page,identity}=await fixture(t,true,'manager');
  const club={id:'a',name:'Saints',is_admin:false};
  const team={team_id:identity.team_id,team_name:'Herren',role:'manager',organization_id:club.id,organization_name:club.name};
  Object.assign(identity,team,{memberships:[team],organizations:[club]});
  const writes=[];
  page.on('request',req=>{if(req.url().includes('/mock-api/') && req.method()!=='GET')writes.push(req.method())});
  const button=name=>page.getByRole('button',{name,exact:true});
  const guard=expected=>page.waitForFunction(value=>
    !window.dispatchEvent(new Event('beforeunload',{cancelable:true}))===value,expected);
  const title=page.locator('.teamIdentity input[name=name]');
  await page.route('**/mock-api/api/team/members',r=>r.fulfill({json:[]}));
  await page.goto(base+'/clubs');
  await button('Team members').click();
  await button('Team settings').click();
  await title.fill('Roster draft');
  await page.goBack();
  await page.locator('.ownTeam').waitFor();
  assert.equal(await title.inputValue(),'Herren');
  await page.goForward();
  await page.locator('.teamConsole .teamIdentity').waitFor();
  assert.equal(await title.inputValue(),'Roster draft');
  await button('Cancel').click();
  await guard(false);
  await button('Back to members').click();
  await page.locator('.teamRegistration').waitFor();
  assert.deepEqual(writes,[]);
});

test('empty team filter shows one assignment form and distinguishes a member search miss',async t=>{
  const {page,identity}=await fixture(t);
  const club={id:'a',name:'Saints',is_admin:true};
  const team={id:'women',name:'Damen',organization_id:club.id};
  const member={id:'p',name:'Kim Player',memberships:[]};
  const data={...club,teams:[team],members:[member,{id:'x',name:'Inactive',disabled:true,memberships:[]}],invitations:[]};
  Object.assign(identity,{is_maintainer:true,organizations:[club],memberships:[],team_id:null,team_name:null});
  await stubManagement(page);
  await page.route('**/mock-api/admin/organizations',r=>r.fulfill({json:[club]}));
  await page.route('**/mock-api/api/organizations/a',r=>r.fulfill({json:data}));
  const writes=[];
  await page.route('**/mock-api/api/organizations/a/teams/women/members/p',r=>{
    writes.push(r.request().postDataJSON());
    member.memberships=[{membership_id:'ms',team_id:team.id,role:'coach'}];
    return r.fulfill({status:201,json:{membership_id:'ms'}});
  });
  const panel=page.locator('.clubPanel'), form=panel.locator('.addTeamMember');
  const search=panel.locator('.clubFilters input'), filter=panel.locator('.clubFilters select');
  await page.goto(base+'/clubs');
  await panel.getByRole('button',{name:'Members',exact:true}).click();
  await panel.getByRole('heading',{name:'Add member · Damen'}).waitFor();
  assert.equal(await form.count(),1);
  assert.equal(await panel.locator('.clubInvitePrompt,.addClubAccount').count(),0);
  assert.doesNotMatch(await panel.innerText(),/No matching members|New invitation|No members yet/);
  assert.deepEqual(await form.locator('select[name=person] option').allTextContents(),['Choose member','Kim Player']);
  await search.fill('   ');
  assert.ok(await form.isVisible());
  await search.fill('Unknown');
  await panel.getByText('No matching members.').waitFor();
  assert.equal(await panel.locator('.clubInvitePrompt,.addTeamMember,.addClubAccount').count(),0);
  await panel.getByRole('button',{name:'All members'}).click();
  await panel.locator('.addClubAccount summary').click();
  await panel.locator('select[name=account]').waitFor();
  assert.equal(await search.inputValue(),'');
  assert.equal(await filter.inputValue(),'');
  await filter.selectOption(team.id);
  await page.locator('.localeSwitch select').selectOption('de');
  await page.setViewportSize({width:320,height:780});
  await panel.getByRole('heading',{name:'Mitglied hinzufügen · Damen'}).waitFor();
  assert.doesNotMatch(await panel.innerText(),/Keine passenden Mitglieder|Neue Einladung|Noch keine Mitglieder/);
  assert.ok(await form.evaluate(el=>document.documentElement.scrollWidth<=innerWidth &&
    [...el.querySelectorAll('button,select')].every(c=>c.getBoundingClientRect().right<=innerWidth+1)));
  await form.locator('select[name=person]').selectOption(member.id);
  await form.locator('select[name=role]').selectOption('coach');
  await form.getByRole('button',{name:'Mitglied zuweisen'}).click();
  await answerConfirmation(page,'Mitglied zuweisen');
  await panel.locator('.clubDirectory summary').getByText('Damen · Coach').waitFor();
  assert.deepEqual(writes,[{role:'coach'}]);
});

test('empty club and inactive-only team offer one invitation with the correct scope',async t=>{
  const {page,identity}=await fixture(t);
  const club={id:'a',name:'Saints',is_admin:true};
  const team={id:'women',name:'Damen',organization_id:club.id};
  const data={...club,teams:[team],members:[],invitations:[]};
  Object.assign(identity,{organizations:[club],memberships:[],team_id:null,team_name:null});
  await page.route('**/mock-api/api/organizations/a',r=>r.fulfill({json:data}));
  const panel=page.locator('.clubPanel');
  const invite=panel.getByRole('button',{name:'New invitation'});
  const section=name=>page.locator('.orgSections').getByRole('button',{name,exact:true});
  await page.goto(base+'/clubs?section=members');
  await panel.getByText('No members yet.').waitFor();
  await invite.click();
  assert.equal(await panel.locator('select[name=team_id]').inputValue(),'');
  assert.ok(await panel.locator('select[name=role]').isDisabled());
  await section('Members').click();
  await panel.locator('.clubFilters select').selectOption(team.id);
  await panel.getByText('No active club members.').waitFor();
  assert.equal(await invite.count(),1);
  await invite.click();
  assert.equal(await panel.locator('select[name=team_id]').inputValue(),team.id);
  assert.ok(await panel.locator('select[name=role]').isEnabled());
  data.members=[{id:'p',name:'Inactive',disabled:true,memberships:[]}];
  await section('Teams').click();
  await panel.getByRole('button',{name:'Add member'}).click();
  await invite.click();
  assert.equal(await panel.locator('select[name=team_id]').inputValue(),team.id);
  await section('Members').click();
  await panel.getByRole('button',{name:'Refresh'}).click();
  await panel.getByText('Inactive',{exact:true}).waitFor();
  await panel.locator('.clubFilters select').selectOption(team.id);
  await panel.getByText('No active club members.').waitFor();
  assert.equal(await invite.count(),1);
  assert.doesNotMatch(await panel.innerText(),/No matching members|No members yet|All active members already belong/);
});

test('club and team logos keep their full shape without changing the initials footprint',async t=>{
  const {page,identity}=await fixture(t);
  const club={id:'a',name:'Saints',is_admin:true,logo_version:'wide'};
  const teams=[{id:'one',name:'Herren'},{id:'two',name:'Damen',logo_version:'tall'},
    {id:'three',name:'Junior Squad',logo_version:'broken'}];
  Object.assign(identity,{role:null,team_id:null,team_name:null,memberships:[],organizations:[club]});
  const images=await page.evaluate(()=>[[320,80],[80,320]].map(([w,h])=>{
    const canvas=document.createElement('canvas');
    canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d');
    ctx.fillRect(0,0,w,h);
    return canvas.toDataURL().split(',')[1];
  }));
  await page.route('**/mock-api/api/organizations/a**',route=>{
    const url=new URL(route.request().url());
    const version=url.searchParams.get('v');
    if(!version)return route.fulfill({json:{...club,teams,members:[],invitations:[]}});
    if(version==='broken')return route.fulfill({status:404});
    return route.fulfill({contentType:'image/png',body:Buffer.from(images[version==='wide'?0:1],'base64')});
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  async function checkMark(mark,w,h,size){
    const metrics=await mark.evaluate(async el=>{
      const img=el.querySelector('img');
      await img.decode();
      const style=getComputedStyle(el);
      return [img.naturalWidth,img.naturalHeight,getComputedStyle(img).objectFit,
        el.offsetWidth,el.offsetHeight,img.offsetWidth,img.offsetHeight,
        style.borderTopWidth,style.borderRadius,style.boxShadow,style.backgroundColor];
    });
    assert.deepEqual(metrics,[w,h,'contain',size,size,size,size,'0px','0px','none','rgba(0, 0, 0, 0)']);
  }
  await page.goto(base+'/clubs');
  const marks=page.locator('.clubDirectory .clubMark');
  await marks.nth(2).filter({hasText:'JS'}).waitFor();
  await checkMark(page.locator('.singleClub .clubMark'),320,80,38);
  await checkMark(marks.nth(0),320,80,34);
  await checkMark(marks.nth(1),80,320,34);
  assert.deepEqual(await marks.nth(2).evaluate(el=>[el.innerText,el.offsetWidth,el.offsetHeight,getComputedStyle(el).borderTopWidth]),['JS',34,34,'1px']);
  await button('Team settings: Damen').click();
  const preview=page.locator('.identityPreview .clubMark');
  await checkMark(preview,80,320,92);
  await page.setViewportSize({width:320,height:820});
  await checkMark(preview,80,320,62);
  await button('Back to teams').click();
  await button('Team settings: Herren').click();
  await checkMark(preview,320,80,62);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test('upload recovery after refresh preserves order, skips completed clips and reconciles lost success', async t => {
  const { page, films } = await fixture(t);
  const panel = page.locator('#add-plays-panel');
  const button = name => panel.getByRole('button', { name, exact: true });
  const queued = () => panel.locator('.queueFile strong').allTextContents();
  const names = ['A.webm', 'B.webm', 'C.webm'];
  // Use the same modification time on both visits, as with real files on disk.
  const choose = (selected, modified = 1700000000000) =>
    panel.locator('input[type=file]').evaluate((input, { selected, modified }) => {
      const transfer = new DataTransfer();
      for (const name of selected)
        transfer.items.add(new File(['sample media ' + name], name, { type: 'video/webm', lastModified: modified }));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, { selected, modified });
  const requests = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  page.on('dialog', dialog => dialog.accept());
  await page.route('**/mock-api/api/films', async route => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    const body = req.postData();
    assert.match(body, /name="skip_duplicates"\r\n\r\ntrue/);
    const name = body.match(/filename="([^"]+)"/)[1];
    requests.push(name);
    const film = { ...films[0], id: 'uploaded-' + name, title: name, position: 4 + requests.length };
    if (requests.length === 3) return route.fulfill({ status: 200, json: { ...films.at(-1), duplicate: true } });
    films.push(film);
    if (requests.length === 2) {
      // The server committed the clip but the tab reloads before receiving the response.
      await gate;
      return route.abort();
    }
    return route.fulfill({ status: 201, json: film });
  });
  await page.goto(base + '/sessions/fixture-session');
  await page.getByRole('button', { name: 'Add clips', exact: true }).click();
  await choose(names);
  await button('Move B.webm earlier').click();
  await button('Move C.webm earlier').click();
  await button('Upload 3 clips').click();
  try {
    await panel.getByRole('progressbar', { name: 'Uploading C.webm' }).waitFor();
    await page.waitForFunction(() => JSON.stringify(sessionStorage).includes('C.webm') &&
      !JSON.stringify(sessionStorage).includes('B.webm'));
    assert.equal(await page.evaluate(() => JSON.stringify(sessionStorage).includes('sample media')), false);
    await page.reload();
  } finally { release(); }
  await panel.getByText('To reconnect: 2').waitFor();
  assert.deepEqual(await queued(), ['C.webm', 'A.webm']);
  assert.ok(await button('Upload 2 clips').isDisabled());
  await choose(['A.webm'], 1700000000001);
  await panel.getByText('No matching files. Check the original files or link.').waitFor();
  await choose(['C.webm']);
  await panel.getByText('To reconnect: 1').waitFor();
  assert.ok(await button('Upload 2 clips').isDisabled());
  await choose(names);
  await panel.getByText('Only files from the pending queue were selected.').waitFor();
  assert.deepEqual(await queued(), ['C.webm', 'A.webm']);
  assert.deepEqual(requests, ['B.webm', 'C.webm']);
  await button('Upload 2 clips').click();
  await panel.getByText('1 uploaded, 1 already saved.').waitFor();
  await panel.getByText('Already saved', { exact: true }).waitFor();
  assert.deepEqual(requests, ['B.webm', 'C.webm', 'C.webm', 'A.webm']);
  assert.equal(await page.locator('.playListSelect').filter({ hasText: 'C.webm' }).count(), 1);
  await page.reload();
  await selected(page, 1);
  assert.equal(await panel.isVisible(), false);
  assert.equal(await panel.locator('.queueFile').count(), 0);
});

test('pCloud upload recovery requires the original share, never saves credentials and skips unrelated files', async t => {
  const { page, films } = await fixture(t);
  const panel = page.locator('#add-plays-panel');
  const button = name => panel.getByRole('button', { name, exact: true });
  const link = 'https://e.pcloud.link/publink/show?code=private-Share123';
  const password = 'sample password';
  const files = ['1','2','3'].map(fileid => ({ fileid, name: 'Game ' + fileid + '.mp4', folders: [], size: 800 }));
  const imports = [];
  page.on('dialog', dialog => dialog.accept());
  await page.route('**/mock-api/api/pcloud/resolve', route => {
    const data = route.request().postDataJSON();
    if (!data.password) return route.fulfill({ status: 400, json: { detail: 'pCloud password required.' } });
    assert.equal(data.password, password);
    return route.fulfill({ json: { name: 'Videos', files, skipped: 0,
      url: 'https://c1.pcloud.com/signed-download', filename: 'Game 1.mp4' } });
  });
  await page.route('**/mock-api/api/pcloud/import', route => {
    const data = route.request().postDataJSON();
    assert.equal(data.skip_duplicates, true);
    assert.equal(data.link, link);
    assert.equal(data.password, password);
    imports.push(data.fileid);
    if (imports.length === 2) return route.abort();
    if (imports.length === 3) return route.fulfill({ status: 200, json: { ...films[0], duplicate: true } });
    return route.fulfill({ status: 201, json: { ...films[0], id: 'cloud-' + data.fileid } });
  });
  async function queue(link) {
    await panel.getByLabel('pCloud file or folder link').fill(link);
    await button('Open link').click();
    await panel.getByLabel('pCloud link password').fill(password);
    await button('Unlock').click();
    await button('Add to queue (3)').click();
  }
  await page.goto(base + '/sessions/fixture-session');
  await page.getByRole('button', { name: 'Add clips', exact: true }).click();
  await panel.getByRole('button', { name: /pCloud/ }).click();
  await queue(link);
  await button('Move Game 3.mp4 earlier').click();
  await button('Import 3 clips').click();
  await panel.getByText('Connection lost. Check the library before retrying this file.').waitFor();
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  assert.doesNotMatch(storage, /private-Share123|sample password|signed-download|https:\/\//);
  await page.reload();
  await panel.getByText('To reconnect: 2').waitFor();
  assert.equal(await panel.getByLabel('pCloud file or folder link').inputValue(), '');
  assert.deepEqual(await panel.locator('.queueFile strong').allTextContents(), ['Game 3.mp4','Game 2.mp4']);
  await queue(link + '-unrelated');
  await panel.getByText('No matching files. Check the original files or link.').waitFor();
  assert.ok(await button('Import 2 clips').isDisabled());
  await queue(link);
  await panel.getByText('Only files from the pending queue were selected.').waitFor();
  assert.deepEqual(imports, ['1','3']);
  await button('Import 2 clips').click();
  await panel.getByText('1 uploaded, 1 already saved.').waitFor();
  assert.deepEqual(imports, ['1','3','3','2']);
});

test('pending upload recovery is scoped by team, account and session, with explicit clear and discard', async t => {
  const { page, identity } = await fixture(t);
  const panel = page.locator('#add-plays-panel');
  const path = base + '/sessions/fixture-session';
  page.on('dialog', dialog => dialog.accept());
  identity.user_id = 'coach-1';
  await page.goto(path);
  const queue = async () => {
    await page.getByRole('button', { name: 'Add clips', exact: true }).click();
    await panel.locator('input[type=file]').setInputFiles({name:'queued.webm', mimeType:'video/webm', buffer:Buffer.from('fixture')});
    await panel.locator('.queueFile').waitFor();
  };
  await queue();
  const checkEmpty = async url => {
    await page.goto(url);
    await page.getByRole('button', { name: 'Add clips', exact: true }).waitFor();
    assert.equal(await panel.locator('.queueFile').count(), 0);
  };
  await checkEmpty(base + '/sessions/comparison');
  identity.team_id = 'second-team';
  await checkEmpty(path);
  identity.team_id = 'fixture-team';
  identity.user_id = 'coach-2';
  await checkEmpty(path);
  identity.user_id = 'coach-1';
  await page.goto(path);
  await page.setViewportSize({width:320,height:780});
  await page.locator('.localeSwitch select').selectOption('de');
  await panel.getByText('Neu verbinden: 1').waitFor();
  await panel.getByText(/Dateien starten bei 0\s%/).waitFor();
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth));
  const title = await panel.getByText('Neu verbinden: 1').boundingBox();
  const clear = await panel.getByRole('button', { name: 'Warteschlange leeren' }).boundingBox();
  assert.ok(clear.x >= title.x + title.width && clear.y <= title.y && clear.y + clear.height >= title.y + title.height);
  await panel.getByRole('button', { name: 'Warteschlange leeren' }).click();
  await page.locator('.localeSwitch select').selectOption('en');
  await checkEmpty(path);
  await queue();
  await page.locator('a.teamBrand').click();
  await answerConfirmation(page, 'Discard');
  await page.locator('#library-tab-games[aria-selected=true]').waitFor();
  await checkEmpty(path);
});

test('upload queue remains usable in memory without browser storage or Web Crypto', async t => {
  const { page, films } = await fixture(t);
  await page.addInitScript(() => {
    Object.defineProperty(crypto, 'subtle', { value: undefined });
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (this === sessionStorage && key.startsWith('filmhub:uploads:')) throw new DOMException('Full', 'QuotaExceededError');
      return set.call(this, key, value);
    };
  });
  const panel = page.locator('#add-plays-panel');
  const button = name => panel.getByRole('button', { name, exact: true });
  const video = { fileid: 'single', name: 'Training.mp4', folders: [], size: 12 };
  await page.route('**/mock-api/api/pcloud/resolve', route => route.fulfill({ json: { name: video.name, files: [video], skipped: 0 } }));
  await page.route('**/mock-api/api/pcloud/import', route => route.fulfill({ status: 201, json: { ...films[0], id: 'remote' } }));
  await page.route('**/mock-api/api/films', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 201, json: { ...films[0], id: 'local' } })
    : route.fallback());
  await page.goto(base + '/sessions/fixture-session');
  await page.getByRole('button', { name: 'Add clips', exact: true }).click();
  await panel.locator('input[type=file]').setInputFiles({ name:'play.webm', mimeType:'video/webm', buffer:Buffer.from('fixture') });
  await panel.getByText('This browser cannot save the queue. Keep this tab open.').waitFor();
  await panel.getByRole('button', { name: /pCloud/ }).click();
  await panel.getByLabel('pCloud file or folder link').fill('https://e.pcloud.link/sample');
  await button('Open link').click();
  await button('Add to queue (1)').click();
  await button('Import 2 clips').click();
  await panel.getByText('2 uploaded.', { exact: true }).waitFor();
  assert.equal(await panel.getByRole('alert').count(), 0);
});
