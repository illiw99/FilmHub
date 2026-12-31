// Run through check-studio.py only. It supplies throwaway accounts and loopback URLs.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {
  API_PUBLIC_URL: api,
  CORS_ORIGINS: base,
  STUDIO_PASSWORD: password,
} = process.env;
for (const url of [api, base]) assert.equal(new URL(url).hostname, "127.0.0.1");
const errors = [];
async function login(browser, user, mobile = false) {
  const page = await browser.newPage({
    ignoreHTTPSErrors: base.startsWith("https://"),
    ...(mobile
      ? {
          viewport: { width: 375, height: 812 },
          isMobile: true,
          hasTouch: true,
        }
      : { viewport: { width: 1440, height: 950 } }),
  });
  page.setDefaultTimeout(7500);
  page.on("pageerror", (error) => errors.push(error.message));
  await signIn(page, user);
  return page;
}
async function signIn(page, user) {
  const result = await page.request.post(api + "/auth/login", {
    headers: { Origin: base },
    data: { email: user + "@example.com", password },
  });
  assert.equal(result.status(), 200);
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
const combo = (page, name) => page.getByRole("combobox", { name, exact: true });
const get = async (page, path) =>
  (await page.request.get(api + path, { failOnStatusCode: true })).json();
async function save(page, id, action) {
  const response = page.waitForResponse(
    (r) =>
      r.url() === api + "/api/films/" + id && r.request().method() === "PATCH",
  );
  await action();
  const updated = await response;
  assert.equal(updated.status(), 200, await updated.text());
  return updated.json();
}
async function watch(page, id) {
  await page.waitForFunction(
    (id) =>
      Array.from(document.querySelectorAll("video")).some(
        (video) => video.currentSrc.includes(id) && video.readyState >= 2,
      ),
    id,
  );
}
function fits(page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= innerWidth,
  );
}
async function concurrentEdits(browser, page, session, play) {
  const editor = await login(browser, "coach");
  const headers = { Origin: base };
  async function create(label, option) {
    const response = await editor.request.post(api + "/api/fields", {
      headers,
      data: {
        label,
        kind: "choice",
        options: label === "Outcome" ? [option, "Lost"] : [option],
      },
    });
    assert.equal(response.status(), 201);
    const field = await response.json();
    return { [field.id]: field.options[0].id };
  }
  async function edit(custom_fields, scout = {}) {
    const response = await editor.request.patch(api + "/api/films/" + play.id, {
      headers,
      data: { custom_fields, scout },
    });
    assert.equal(response.status(), 200);
  }
  await page.goto(session + "?play=" + play.id);
  const logger = page.locator(".playMetadata");
  const drill = combo(logger, "Drill");
  await drill.waitFor();
  await edit(await create("Outcome", "Won"));
  await save(page, play.id, () => drill.selectOption({ label: "Return" }));
  await combo(logger, "Outcome").waitFor();
  assert.equal(
    await combo(logger, "Outcome").locator("option:checked").innerText(),
    "Won",
  );

  // A stale successful response must block partial downloads until a retry resolves the gap.
  const snapshot = await get(page, "/api/fields");
  await edit(
    {
      ...(await create("id", "Q1")),
      ...(await create("position", "Near")),
      ...(await create("custom.id", "Extra")),
    },
    { position: "Center" },
  );
  await page.route(
    api + "/api/fields",
    (route) => route.fulfill({ json: snapshot }),
    { times: 1 },
  );
  await save(page, play.id, () => drill.selectOption({ label: "Serve" }));
  await page.getByText("Could not load team fields.").waitFor();
  await button(page, "← Library").click();
  await page.locator(".allPlaysTab").click();
  const exportButton = button(page, "Export clips as CSV");
  assert.ok(await exportButton.isDisabled());
  await button(page, "Retry").click();
  const download = page.waitForEvent("download");
  await exportButton.click();
  const [header, first] = fs
    .readFileSync(await (await download).path(), "utf8")
    .replace(/^\uFEFF/, "")
    .split("\r\n")
    .map((row) => row.slice(1, -1).split('","'));
  assert.equal(new Set(header).size, header.length);
  assert.equal(first[header.indexOf("id")], play.id);
  assert.equal(first[header.indexOf("position")], String(play.position));
  assert.equal(first[header.indexOf("scout.position")], "Center");
  assert.equal(first[header.indexOf("Drill")], "Serve");
  assert.equal(first[header.indexOf("Outcome")], "Won");
  for (const value of ["Q1", "Near", "Extra"]) assert.ok(first.includes(value));
  await editor.close();
}

async function revertNumber(browser, session, plays) {
  const page = await login(browser, "coach", true);
  const patches = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH") patches.push(request.url());
  });
  const form = page.locator(".playMetadata");
  const tempo = form.getByLabel("Tempo", { exact: true });
  for (const [play, original] of plays) {
    await page.goto(session + "?view=data&play=" + play.id);
    assert.equal(await tempo.inputValue(), original);
    await tempo.fill("-");
    await form.getByRole("alert").waitFor();
    await tempo.fill(original);
    await form.getByRole("alert").waitFor({ state: "detached" });
    await form.locator(".saveIndicator.saved").waitFor();
    assert.equal(await tempo.inputValue(), original);
    assert.ok(await fits(page));
  }
  await page.close();
  assert.deepEqual(patches, []);
}

async function typedFields(browser, page, session, [first, second, third]) {
  await page.goto(base + "/?view=clips");
  await page.locator(".teamFieldManager > summary").click();
  const values = [
    ["Tempo", "number"],
    ["Ready", "checkbox"],
    ["Notiz ü", "text"],
    ["Server", "participant"],
  ];
  for (const [label, kind] of values) {
    await page.getByLabel("Field name").fill(label);
    await page.getByLabel("Field type").selectOption(kind);
    await button(page, "Add field").click();
    await page
      .locator(".teamFieldManager li")
      .getByText(label, { exact: true })
      .waitFor();
  }
  const fields = Object.fromEntries(
    (await get(page, "/api/fields")).map((f) => [f.label, f.id]),
  );
  // An unlogged checkbox is distinct from false. Keep the exact play when
  // a filter temporarily hides every result, including across clearing it.
  await page.goto(session + "?play=" + third.id);
  await watch(page, third.id);
  await button(page, "Filters").click();
  await combo(page, "Ready").selectOption("false");
  await page.getByText("No clips match your search or filters.").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("play"), third.id);
  await button(page, "Clear filters").click();
  await watch(page, third.id);
  assert.equal(new URL(page.url()).searchParams.get("play"), third.id);

  await page.goto(session + "?play=" + first.id);
  const form = page.locator(".playMetadata");
  const input = (name) => form.getByLabel(name, { exact: true });
  await input("Ready").waitFor();
  assert.ok(await input("Ready").evaluate((el) => el.indeterminate));
  const note = '=Über, "quoted"';
  const stored = await save(page, first.id, async () => {
    await input("Tempo").fill("0");
    await input("Ready").check();
    await input("Ready").uncheck();
    await input("Notiz ü").fill(note);
    await input("Server").fill("#12");
  });
  assert.equal(stored.custom_fields[fields.Tempo], 0);
  assert.equal(stored.custom_fields[fields.Ready], false);
  assert.equal(stored.custom_fields[fields.Server], "#12");
  assert.equal(stored.custom_fields[fields["Notiz ü"]], note);
  await revertNumber(browser, session, [
    [third, ""],
    [first, "0"],
  ]);
  await input("Tempo").fill("-");
  await form.getByRole("alert").waitFor();
  assert.equal(
    (await get(page, "/api/films"))[0].custom_fields[fields.Tempo],
    0,
  );
  await save(page, first.id, () => input("Tempo").fill("0.0"));
  await button(page, "Breakdown").click();
  const row = page.locator(".scoutSheet tbody tr").nth(1);
  const updated = await save(page, second.id, async () => {
    await row.getByLabel(/^Tempo for/).fill("0,5");
    await row.getByLabel(/^Ready for/).check();
  });
  assert.equal(updated.custom_fields[fields.Tempo], 0.5);
  assert.equal(updated.custom_fields[fields.Ready], true);
  await page.reload();
  await row.getByLabel(/^Tempo for/).waitFor();
  assert.equal(await row.getByLabel(/^Tempo for/).inputValue(), "0.5");
  assert.equal(await row.getByLabel(/^Ready for/).isChecked(), true);
  const [a, b, c] = await get(page, "/api/films");
  assert.equal(a.custom_fields[fields.Ready], false);
  assert.equal(b.custom_fields[fields.Ready], true);
  assert.equal(c.id, third.id);
  assert.ok(!(fields.Ready in c.custom_fields));
  await save(page, third.id, () =>
    page
      .locator(".scoutSheet tbody tr")
      .nth(2)
      .getByLabel(/^Tempo for/)
      .fill("-12.75"),
  );
  await button(page, "Stats").click();
  await combo(page, "Breakdown").selectOption({ label: "Ready" });
  await page.getByRole("button", { name: /Ready: No, 1 clip/ }).waitFor();
  await page.getByRole("button", { name: /Ready: Unlogged, 1 clip/ }).waitFor();
  await combo(page, "Breakdown").selectOption({ label: "Tempo" });
  const reportDownload = page.waitForEvent("download");
  await button(page, "Export CSV").click();
  assert.ok(
    fs
      .readFileSync(await (await reportDownload).path(), "utf8")
      .includes('"-12.75"'),
  );
  await page.getByRole("button", { name: /Tempo: 0.5, 1 clip/ }).click();
  await watch(page, second.id);
  await page.goto(base + "/?view=clips");
  await button(page, "Filters").click();
  await combo(page, "Ready").selectOption("false");
  await combo(page, "Tempo").selectOption("0");
  assert.equal(await page.locator(".allPlaysList li").count(), 1);
  await button(page, "Filter presets").click();
  await button(page, "Coach filters").click();
  await page.getByLabel("Preset name").fill("Zero and false");
  await button(page, "Save new preset").click();
  await page
    .locator(".savedViews option", { hasText: "Zero and false" })
    .waitFor({ state: "attached" });
  await page.reload();
  await button(page, "Filter presets").click();
  await button(page, "Coach filters").click();
  await combo(page, "Filter presets").selectOption({ label: "Zero and false" });
  await button(page, "Apply preset").click();
  assert.equal(await page.locator(".allPlaysList li").count(), 1);
  const download = page.waitForEvent("download");
  await button(page, "Export clips as CSV").click();
  const csv = fs
    .readFileSync(await (await download).path(), "utf8")
    .split("\r\n");
  assert.equal(csv.length, 2);
  assert.ok(csv[1].includes(first.id));
  for (const cell of ['"0"', '"false"', '"#12"', '"\'=Über, ""quoted"""'])
    assert.ok(csv[1].includes(cell), cell);
  await page.getByLabel("Language").selectOption("de");
  await page.getByText("Ready: Nein", { exact: false }).first().waitFor();
  assert.equal(await page.locator(".allPlaysList li").count(), 1);
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/typed.png",
    });
}
async function footballFields(page, first) {
  const form = page.locator(".playMetadata");
  await form.getByRole("tab", { name: "Defense" }).click();
  const updated = await save(page, first.id, async () => {
    await combo(form, "D# Call").fill("Contain");
    await combo(form, "Coverage").fill("Zone");
  });
  assert.equal(updated.defense_call, "Contain");
  assert.equal(updated.scout.coverage, "Zone");
  assert.equal(updated.scout.receiver, "#12");
  await form.getByRole("tab", { name: "Offense" }).click();
  await save(page, first.id, () => combo(form, "Quarterback").fill("QB 7"));
  await page.reload();
  await button(page, "Stats").click();
  await combo(page, "Breakdown").selectOption("quarterback");
  await page
    .getByRole("button", { name: /Quarterbacks: QB 7, 1 clip/ })
    .click();
  await watch(page, first.id);
  await page.goto(base + "/?view=clips");
  await button(page, "Filters").click();
  await page.getByRole("tab", { name: "Defense" }).click();
  await combo(page, "D# Call").fill("Contain");
  await combo(page, "Coverage").fill("Zone");
  assert.equal(await page.locator(".allPlaysList li").count(), 1);
}

async function unavailableTemplates(browser, play) {
  const page = await login(browser, "coach", true);
  const session = base + "/sessions/" + play.game_id + "?play=" + play.id;
  const failed = page.getByText("Could not load team fields.");
  const fake = (route) =>
    route.fulfill({ status: 503, json: { detail: "Offline" } });
  for (const view of ["stats", "data"]) {
    await page.route(api + "/api/templates", fake);
    await page.goto(session + "&view=" + view);
    await failed.waitFor();
    await watch(page, play.id);
    if (view === "stats") {
      assert.equal(await page.locator(".statHighlights").count(), 0);
      assert.equal(await button(page, "Export CSV").count(), 0);
      assert.equal(await combo(page, "Breakdown").count(), 0);
    } else {
      const log = page.locator(".playMetadata");
      await log.waitFor();
      assert.equal(await log.getByRole("tab", { name: "Offense" }).count(), 0);
      assert.equal(await log.getByLabel("Down").count(), 0);
      assert.ok(await button(log, "Reset play statistics").isDisabled());
      await button(page, "Clips").click();
      await button(page, "Filters").click();
      assert.equal(await page.getByRole("tab", { name: "Defense" }).count(), 0);
      assert.equal(
        await page
          .locator(".clipMetadataTable th")
          .filter({ hasText: "Down" })
          .count(),
        0,
      );
      await button(page, "Play data").click();
    }
    await page.unroute(api + "/api/templates", fake);
    await button(page, "Retry").click();
    await failed.waitFor({ state: "detached" });
    if (view === "stats") {
      await combo(page, "Breakdown").selectOption({ label: "Drill" });
      await page
        .getByRole("button", { name: /Drill: Serve, 2 clips/ })
        .waitFor();
      assert.ok(await button(page, "Export CSV").isEnabled());
    } else {
      const drill = combo(page.locator(".playMetadata"), "Drill");
      await drill.waitFor();
      assert.equal(await drill.locator("option:checked").innerText(), "Serve");
      assert.ok(await drill.isEnabled());
    }
    assert.equal(new URL(page.url()).searchParams.get("play"), play.id);
    await watch(page, play.id);
  }
  await page.close();
}

async function templateScenarios(browser, page, flag, [q1, q2, q3]) {
  const headers = { Origin: base };
  async function send(user, path, data, method = "POST") {
    const response = await user.request.fetch(api + path, {
      method,
      headers,
      data,
    });
    assert.ok(response.ok(), await response.text());
    return response.json();
  }
  async function manager(user) {
    await user.goto(base + "/?view=clips");
    await user.locator(".teamFieldManager > summary").click();
    const settings = user.locator(".templateManager");
    await settings.locator(":scope > summary").click();
    return settings;
  }
  async function submit(user, copy = false, status = copy ? 201 : 200) {
    const response = user.waitForResponse(
      (r) =>
        r.request().method() === (copy ? "POST" : "PUT") &&
        r.url() === api + "/api/templates" + (copy ? "/seasons" : ""),
    );
    await button(
      user,
      copy ? "Save season copy" : "Save team defaults",
    ).click();
    const saved = await response;
    assert.equal(saved.status(), status, await saved.text());
    return saved.json();
  }
  await page.getByLabel("Sprache").selectOption("en");
  const fields = await get(page, "/api/fields");
  const drill = fields.find((item) => item.label === "Drill");
  const outcome = fields.find((item) => item.label === "Outcome");
  const [serve, receive] = drill.options;
  const lost = outcome.options.find((item) => item.label === "Lost");
  for (const play of [q2, q3])
    await send(
      page,
      "/api/films/" + play.id,
      { custom_fields: { [outcome.id]: lost.id } },
      "PATCH",
    );
  const before = await get(page, "/api/films");
  const settings = await manager(page);
  await settings.getByLabel("Show flag football").uncheck();
  for (const [name, value] of [
    ["enSingular", "Rally"],
    ["enPlural", "Rallies"],
    ["deSingular", "Ballwechsel"],
    ["dePlural", "Ballwechsel"],
  ])
    await settings.locator('[name="' + name + '"]').fill(value);
  await settings
    .locator("summary")
    .filter({ hasText: /^Drill$/ })
    .click();
  await settings.getByLabel("Drill (DE)").fill("Übung");
  await settings
    .getByLabel("Aliases · Serve")
    .fill("SvAux\nStraße\nCafé   Nord");
  await settings.getByLabel("Aliases · Return").fill("sVAux");
  await submit(page, false, 409);
  await settings.getByRole("alert").waitFor();
  assert.equal((await get(page, "/api/templates")).revision, 0);
  await settings.getByLabel("Aliases · Return").fill("");
  await submit(page);
  const search = page.getByRole("searchbox", { name: "Search rallies" });
  for (const alias of ["svaux", "STRASSE", "Cafe\u0301 Nord"]) {
    await search.fill(alias);
    assert.equal(await page.locator(".allPlaysList li").count(), 2, alias);
  }
  await search.fill("");
  await unavailableTemplates(browser, q3);
  for (const season of ["2026", "2027"]) {
    const setup = await manager(page);
    if (season === "2027")
      await setup.getByLabel("Start from").selectOption("2026");
    await setup.getByLabel("Copy to a new season").check();
    await setup.getByLabel("New season", { exact: true }).fill(season);
    if (season === "2027") {
      await setup
        .locator("summary")
        .filter({ hasText: /^Drill$/ })
        .click();
      await setup.getByLabel("Drill (EN)").fill("Skill");
      await setup.getByLabel("Drill (DE)").fill("");
      await setup.getByLabel("Display name · Serve").fill("Service");
      await setup.getByLabel("Retired · Return").check();
      if (process.env.STUDIO_SCREENSHOTS)
        await page.screenshot({
          path: process.env.STUDIO_SCREENSHOTS + "/season.png",
        });
    }
    await submit(page, true);
  }
  assert.deepEqual(
    (await get(page, "/api/films")).map((f) => f.custom_fields),
    before.map((f) => f.custom_fields),
  );
  await page.goto(base + "/?view=clips");
  await button(page, "Filter presets").click();
  await button(page, "Coach filters").click();
  await combo(page, "Filter presets").selectOption({ label: "Serves" });
  await button(page, "Apply preset").click();
  await page.getByLabel("Language").selectOption("de");
  await page.getByText("Übung: Serve", { exact: false }).first().waitFor();
  assert.equal(await page.locator(".allPlaysList li").count(), 2);
  await page.getByLabel("Sprache").selectOption("en");
  const download = page.waitForEvent("download");
  await button(page, "Export clips as CSV").click();
  const csv = fs
    .readFileSync(await (await download).path(), "utf8")
    .split("\r\n");
  assert.equal(csv.length, 3);
  assert.match(csv[0], /"Drill"/);
  assert.ok(!csv[0].includes('"down"'));
  for (const [i, play] of [q1, q3].entries()) {
    assert.ok(csv[i + 1].includes(play.id));
    assert.ok(csv[i + 1].includes('"Serve"'));
  }
  await page.goto(base + "/sessions/" + q1.game_id + "?play=" + q1.id);
  await watch(page, q1.id);
  await button(page, "Next rally").waitFor();
  const form = page.locator(".playMetadata");
  assert.equal(await form.getByRole("tab", { name: "Offense" }).count(), 0);
  assert.equal(await form.getByLabel("Down").count(), 0);
  await button(page, "Filters").click();
  assert.equal(await page.getByRole("tab", { name: "Defense" }).count(), 0);
  await button(page, "Breakdown").click();
  assert.equal(
    await page
      .locator(".scoutSheet")
      .getByText("Down", { exact: true })
      .count(),
    0,
  );
  await button(page, "Stats").click();
  await combo(page, "Breakdown").selectOption({ label: "Drill" });
  await page.getByRole("button", { name: /Drill: Serve, 2 clips/ }).waitFor();
  assert.equal(await page.locator(".statHighlights").count(), 0);
  await page.getByLabel("Language").selectOption("de");
  await page.getByRole("button", { name: /Übung: Serve, 2 Clips/ }).click();
  await watch(page, q1.id);
  await button(page, "Nächster Ballwechsel").click();
  await watch(page, q3.id);
  const next = await send(page, "/api/games", {
    title: "Next season",
    session_type: "training",
    season: "2027",
  });
  await send(page, "/api/films/" + q2.id + "/game", { game_id: next.id });
  await page.goto(base + "/sessions/" + next.id + "?view=data");
  const skill = combo(form, "Skill");
  await skill.waitFor();
  assert.equal(await skill.inputValue(), receive.id);
  assert.ok(
    await skill
      .locator("option:checked")
      .evaluate((option) => option.disabled && option.matches(":disabled")),
  );
  await save(page, q2.id, () => skill.selectOption({ label: "Service" }));
  assert.equal(await skill.inputValue(), serve.id);
  assert.equal(
    await skill.locator('option[value="' + receive.id + '"]').count(),
    0,
  );
  const phone = await login(browser, "coach", true);
  const compact = await manager(phone);
  await compact.getByLabel("Start from").selectOption("2027");
  await compact
    .locator("summary")
    .filter({ hasText: /^Drill$/ })
    .click();
  assert.ok(await compact.getByLabel("Drill (EN)").isDisabled());
  assert.ok(await fits(phone));
  if (process.env.STUDIO_SCREENSHOTS)
    await phone.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/season-mobile.png",
    });
  await button(phone, "Previous version").tap();
  await compact.locator("summary").filter({ hasText: "Version 2" }).waitFor();
  assert.ok(await compact.getByLabel("Show flag football").isDisabled());
  assert.equal(
    await compact
      .getByLabel("Start from")
      .locator('option[value="2027"]')
      .count(),
    0,
  );
  await button(phone, "Current version").tap();
  await compact.locator("summary").filter({ hasText: "Version 3" }).waitFor();
  await phone.close();
  const [first, second] = (await get(flag, "/api/films")).filter(
    (film) => film.formation === "Trips",
  );
  await send(flag, "/api/playbook-options", {
    field: "offense_call",
    value: "Flood Right",
  });
  await send(
    flag,
    "/api/films/" + first.id,
    { offense_call: "Flood Right" },
    "PATCH",
  );
  await send(flag, "/api/films/" + second.id, { offense_call: "FRX" }, "PATCH");
  const calls = await manager(flag);
  await calls
    .locator("summary")
    .filter({ hasText: "Call abbreviations" })
    .click();
  await calls.getByLabel("O# Call · Flood Right").fill("FRX\nStraße   Süd");
  await submit(flag);
  await flag.getByRole("searchbox", { name: "Search plays" }).fill("FRX");
  assert.equal(await flag.locator(".allPlaysList li").count(), 2);
  await flag.getByRole("searchbox", { name: "Search plays" }).fill("");
  await button(flag, "Filters").click();
  await flag.getByRole("tab", { name: "Offense" }).click();
  await combo(flag, "Play").fill("STRASSE SU\u0308D");
  assert.equal(await flag.locator(".allPlaysList li").count(), 2);
  await flag.goto(base + "/sessions/" + first.game_id + "?view=stats");
  await combo(flag, "Breakdown").selectOption("offense_call");
  await flag
    .getByRole("button", { name: /Play calls: Flood Right, 2 clips/ })
    .waitFor();
  await flag.getByLabel("Language").selectOption("de");
  await flag.getByRole("button", { name: /Flood Right, 2 Clips/ }).click();
  await watch(flag, first.id);
  await button(flag, "Nächster Spielzug").click();
  await watch(flag, second.id);
  assert.equal(
    (await get(flag, "/api/films")).find((film) => film.id === second.id)
      .offense_call,
    "FRX",
  );
  console.log(
    "PASS bilingual templates, season labels, retired option, unchanged history, conflicting aliases, call groups, generic rallies and old saved filter",
  );
}

async function staffScenarios(browser) {
  const headers = { Origin: base };
  const manager = await login(browser, "manager");
  const p1 = (await get(manager, "/api/films")).find(
    (film) => film.formation === "Trips",
  );
  const target = p1.game_id;
  const other = await (
    await manager.request.post(api + "/api/games", {
      headers,
      failOnStatusCode: true,
      data: {
        title: "Restricted session",
        session_type: "training",
        season: "2026",
      },
    })
  ).json();
  await manager.goto(base + "/profile/team");
  const panel = manager.locator(".staffAssignments:not(.workspaceManager)");
  await panel.locator("summary").click();
  async function assign(id, mode, session) {
    await combo(panel, "Member").selectOption(id);
    await combo(panel, "Access level").selectOption(mode);
    if (session) await panel.getByRole("checkbox", { name: "flag" }).check();
    else await button(panel, "Clear assignments").click();
    const response = manager.waitForResponse(
      (r) =>
        r.request().method() === "PUT" && r.url() === api + "/api/staff/" + id,
    );
    await button(panel, "Save access").click();
    const result = await response;
    assert.equal(result.status(), 200, await result.text());
    assert.deepEqual((await result.json()).game_ids, session ? [target] : []);
    await panel.getByText("Access saved.").waitFor();
  }
  await assign("operator", "upload", true);
  await assign("analyst", "analyst", true);
  await manager.setViewportSize({ width: 375, height: 812 });
  assert.ok(await fits(manager));
  assert.ok(
    await combo(panel, "Access level").evaluate((el) => el.offsetWidth > 200),
  );
  if (process.env.STUDIO_SCREENSHOTS)
    await panel.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/grants.png",
    });
  await manager.setViewportSize({ width: 1440, height: 950 });
  const operator = await login(browser, "operator", true);
  const observed = [];
  operator.on("request", (r) => {
    if (r.url().includes("/api/")) observed.push(new URL(r.url()).pathname);
  });
  await operator.goto(base + "/sessions/" + other.id);
  const desk = operator.locator(".uploadDesk");
  await desk.waitFor();
  assert.ok(await fits(operator));
  assert.equal(
    await combo(desk, "Assigned sessions").locator("option").count(),
    1,
  );
  assert.equal(await operator.locator("video").count(), 0);
  assert.equal(await operator.getByText("pCloud").count(), 0);
  assert.ok(!observed.some((path) => path.includes("/api/films")));
  const video = fs.readFileSync(process.env.STUDIO_UPLOAD);
  const file = { name: "operator.webm", mimeType: "video/webm", buffer: video };
  await desk.locator('input[type="file"]').setInputFiles(file);
  const receipt = operator.waitForResponse(
    (r) => r.url() === api + "/api/films" && r.request().method() === "POST",
  );
  await button(desk, "Upload 1 clip").tap();
  const response = await receipt;
  assert.equal(response.status(), 201, await response.text());
  assert.deepEqual(await response.json(), {
    game_id: target,
    duplicate: false,
  });
  await desk.getByText("1 uploaded.", { exact: true }).waitFor();
  await desk.locator('input[type="file"]').setInputFiles(file);
  await operator.route(
    api + "/api/films",
    (route) => route.abort("connectionreset"),
    { times: 1 },
  );
  await button(desk, "Upload 1 clip").tap();
  await desk
    .getByText(
      "Connection lost. Retry the same file. Already saved files will be skipped.",
    )
    .waitFor();
  const retry = operator.waitForResponse(
    (r) => r.url() === api + "/api/films" && r.request().method() === "POST",
  );
  await button(desk, "Upload 1 clip").tap();
  const repeated = await retry;
  assert.equal(repeated.status(), 200);
  assert.deepEqual(await repeated.json(), { game_id: target, duplicate: true });
  await desk
    .getByText("0 uploaded, 1 already saved.", { exact: true })
    .waitFor();
  assert.equal(
    (await get(manager, "/api/films")).filter(
      (film) => film.title === "operator",
    ).length,
    1,
  );
  assert.equal(
    (
      await operator.request.get(api + "/api/films/" + p1.id + "/video")
    ).status() >= 400,
    true,
  );
  assert.ok(
    (
      await operator.request.post(api + "/api/films", {
        headers,
        multipart: { game_id: other.id, video: file, title: "Outside" },
      })
    ).status() >= 400,
  );
  if (process.env.STUDIO_SCREENSHOTS)
    await operator.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/operator.png",
    });
  const analyst = await login(browser, "analyst");
  await analyst.goto(base + "/sessions/" + target + "?play=" + p1.id);
  await watch(analyst, p1.id);
  const form = analyst.locator(".playMetadata");
  await form.getByRole("tab", { name: "Defense" }).click();
  const tagged = await save(analyst, p1.id, () =>
    combo(form, "Coverage").fill("Assigned coverage"),
  );
  assert.equal(tagged.scout.coverage, "Assigned coverage");
  assert.equal(await button(analyst, "Add clips").count(), 0);
  assert.deepEqual(
    (await get(analyst, "/api/games")).map((item) => item.id),
    [target],
  );
  assert.equal((await analyst.request.get(api + "/api/staff")).status(), 403);
  await button(analyst, "Breakdown").click();
  const selection = analyst.locator(`[data-pick="${p1.id}"]`);
  await selection.click();
  assert.equal(await selection.getAttribute("aria-pressed"), "true");
  assert.equal(
    await analyst.getByRole("button", { name: /Add to playlist/i }).count(),
    0,
  );
  await button(analyst, "Breakdown tools").click();
  const queue = analyst.locator(".logTools");
  await button(queue, "Use selected rows · 1").click();
  assert.equal(
    await button(queue, "Use selected rows · 1").getAttribute("aria-pressed"),
    "true",
  );
  await button(queue, "Close").click();
  await analyst.goto(base + "/?view=clips");
  const download = analyst.waitForEvent("download");
  await button(analyst, "Export clips as CSV").click();
  const csv = fs.readFileSync(await (await download).path(), "utf8");
  assert.ok(csv.includes(p1.id) && !csv.includes(other.id));
  await assign("operator", "upload", false);
  await operator.evaluate(() => window.dispatchEvent(new Event("focus")));
  await operator.getByText("No sessions assigned.").waitFor();
  // Hold a real export in flight while a second account removes the grant.
  let downloaded = false;
  analyst.once("download", () => {
    downloaded = true;
  });
  const check = api + "/api/exports/check";
  await analyst.route(
    check,
    async (route) => {
      await assign("analyst", "analyst", false);
      await route.continue();
    },
    { times: 1 },
  );
  const rejected = analyst.waitForResponse(
    (r) => r.url() === check && r.request().method() === "POST",
  );
  await button(analyst, "Export clips as CSV").click();
  assert.equal((await rejected).status(), 404);
  const denied = await analyst.request.get(
    api + "/api/films/" + p1.id + "/video",
    { headers: { Range: "bytes=0-63" } },
  );
  assert.ok([403, 404].includes(denied.status()));
  assert.deepEqual(await get(analyst, "/api/films"), []);
  await analyst.waitForURL(base + "/");
  await analyst.getByRole("tab", { name: "Sessions", exact: true }).waitFor();
  assert.equal(await analyst.locator("video").count(), 0);
  assert.equal(downloaded, false);

  // The team menu can receive new permissions before the next access poll.
  // Opening it must clear the old room even when the active team stays the same.
  async function revokeThroughMenu(page, id, mode) {
    await assign(id, mode, false);
    const refreshed = page.waitForResponse(
      (r) => r.url() === api + "/api/me" && r.request().method() === "GET",
    );
    await page.locator(".teamTrigger").click();
    assert.equal((await refreshed).status(), 200);
  }
  await assign("analyst", "analyst", true);
  await analyst.goto(base + "/sessions/" + target + "?play=" + p1.id);
  await watch(analyst, p1.id);
  await revokeThroughMenu(analyst, "analyst", "analyst");
  await analyst.waitForURL(base + "/");
  await analyst.getByRole("tab", { name: "Sessions", exact: true }).waitFor();
  assert.equal(await analyst.locator("video, .playMetadata").count(), 0);
  await assign("operator", "upload", true);
  await operator.goto(base + "/");
  await combo(desk, "Assigned sessions").waitFor();
  await revokeThroughMenu(operator, "operator", "upload");
  await desk.getByText("No sessions assigned.").waitFor();
  assert.equal(await combo(desk, "Assigned sessions").count(), 0);
  await Promise.all([operator.close(), analyst.close(), manager.close()]);
  console.log(
    "PASS manager grants, upload-only receipt and retry, scoped analyst tagging, CSV, direct media and team menu revocation",
  );
}

async function workspaceScenarios(browser) {
  const headers = { Origin: base };
  const manager = await login(browser, "manager", true);
  const films = await get(manager, "/api/films");
  const play = films.find((film) => film.formation === "Trips");
  const assigned = (await get(manager, "/api/staff")).find(
    (item) => item.membership_id === "analyst",
  );
  const grant = async (mode, revision) => {
    const response = await manager.request.put(api + "/api/staff/analyst", {
      headers,
      data: {
        mode,
        game_ids: mode === "member" ? [] : [play.game_id],
        revision,
      },
    });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  const granted = await grant("analyst", assigned.revision);
  await manager.goto(base + "/profile/team");
  const panel = manager.locator(".workspaceManager");
  await manager.route(
    api + "/api/workspaces",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await panel.locator("summary").tap();
  await panel
    .getByRole("alert")
    .filter({ hasText: "Could not load workspaces." })
    .waitFor();
  await button(panel, "Retry").tap();
  async function configure(role, start, hidden) {
    await combo(panel, "Team role").selectOption(role);
    await combo(panel, "Starting view").selectOption(start);
    for (const name of hidden)
      await panel.getByRole("checkbox", { name, exact: true }).uncheck();
  }
  await configure("coach", "videos", ["Add clips"]);
  await configure("analyst", "breakdown", ["Export CSV"]);
  await configure("player", "clips", ["Stats", "Discussion", "Breakdown"]);
  await manager.getByLabel("Language").selectOption("de");
  assert.equal(await combo(panel, "Startansicht").inputValue(), "clips");
  assert.equal(
    await panel.getByRole("checkbox", { name: "Auswertung" }).isChecked(),
    false,
  );
  assert.ok(await fits(manager));
  await manager.getByLabel("Sprache").selectOption("en");
  if (process.env.STUDIO_SCREENSHOTS)
    await panel.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/workspaces.png",
    });
  assert.ok(await fits(manager));
  await button(panel, "Save workspaces").tap();
  await panel.getByText("Workspaces saved.").waitFor();
  const flag = await login(browser, "flag");
  await flag.goto(base);
  await flag.waitForURL(base + "/?view=videos");
  await flag.locator("#library-tab-videos[aria-selected=true]").waitFor();
  await flag.goto(base + "/sessions/" + play.game_id + "?play=" + play.id);
  await watch(flag, play.id);
  assert.equal(await button(flag, "Add clips").count(), 0);
  await button(flag, "Stats").click();
  await flag.goBack();
  await watch(flag, play.id);
  const analyst = await login(browser, "analyst");
  await analyst.goto(base);
  await analyst.waitForURL(base + "/?view=breakdown");
  await analyst.locator(".libraryBreakdownToggle[aria-pressed=true]").waitFor();
  assert.equal(await button(analyst, "Export clips as CSV").count(), 0);
  assert.equal(await analyst.locator("#library-tab-videos").count(), 0);
  assert.equal(
    (
      await analyst.request.put(api + "/api/workspaces", {
        headers,
        data: await get(manager, "/api/workspaces"),
      })
    ).status(),
    403,
  );
  const viewer = await login(browser, "coach", true);
  await viewer.goto(base);
  await viewer.locator(".teamTrigger").tap();
  await viewer.locator("button.teamChoice:not([aria-current])").tap();
  await viewer.waitForURL(base + "/?view=clips");
  await viewer.locator("#library-tab-plays[aria-selected=true]").waitFor();
  assert.equal(await button(viewer, "Breakdown").count(), 0);
  assert.equal(await viewer.locator("#library-tab-videos").count(), 0);
  const session = base + "/sessions/" + play.game_id + "?play=" + play.id;
  await viewer.goto(session + "&view=stats");
  await watch(viewer, play.id);
  await viewer.waitForURL(session);
  assert.equal(await button(viewer, "Stats").count(), 0);
  assert.equal(await button(viewer, "Discussion").count(), 0);
  assert.equal(await button(viewer, "Breakdown").count(), 0);
  assert.ok(await fits(viewer));
  await grant("member", granted.revision);
  await analyst.evaluate(() => window.dispatchEvent(new Event("focus")));
  await analyst.waitForURL(base + "/?view=clips");
  await button(analyst, "Export clips as CSV").waitFor();
  assert.equal(await button(analyst, "Breakdown").count(), 0);
  await viewer.locator(".teamTrigger").tap();
  await viewer.locator("button.teamChoice:not([aria-current])").tap();
  await viewer.waitForURL(base + "/");
  await viewer.locator("#library-tab-games[aria-selected=true]").waitFor();
  await viewer.locator("#library-tab-videos").waitFor();
  // Another manager changes the player defaults while the editor is still open.
  const before = await get(manager, "/api/workspaces");
  assert.equal(before.player.start, "clips");
  const changed = await manager.request.put(api + "/api/workspaces", {
    headers,
    data: { ...before, player: { start: "sessions", tools: ["stats"] } },
  });
  assert.equal(changed.status(), 200);
  await analyst.evaluate(() => window.dispatchEvent(new Event("focus")));
  await analyst.locator("#library-tab-games[aria-selected=true]").waitFor();
  assert.equal(await analyst.locator("#library-tab-plays").count(), 0);
  await button(panel, "Reset this role").tap();
  await button(panel, "Save workspaces").tap();
  await panel
    .getByRole("alert")
    .filter({ hasText: "Workspaces changed" })
    .waitFor();
  await button(panel, "Refresh").tap();
  await panel.getByRole("checkbox", { name: "Stats", checked: true }).waitFor();
  assert.equal(await combo(panel, "Starting view").inputValue(), "sessions");
  assert.deepEqual((await get(manager, "/api/workspaces")).player.tools, [
    "stats",
  ]);
  await button(panel, "Reset this role").tap();
  await button(panel, "Save workspaces").tap();
  await panel.getByText("Workspaces saved.").waitFor();
  assert.ok(
    (await get(manager, "/api/workspaces")).player.tools.includes("clips"),
  );
  await Promise.all([
    viewer.close(),
    flag.close(),
    analyst.close(),
    manager.close(),
  ]);
  console.log(
    "PASS manager config, coach, analyst and player tools, team switch, role changes, direct links and Back",
  );
}

async function personalScenarios(browser) {
  const page = await login(browser, "flag");
  const other = await login(browser, "manager");
  const [first, second, third] = (await get(page, "/api/films")).filter(
    (f) => f.formation === "Trips" || f.formation === "Bunch",
  );
  // A prior scenario may have finished on either clip. Start a new watch event.
  const resumeTarget =
    (await get(page, "/api/me/desk")).last === second.id ? first : second;
  const session = base + "/sessions/" + first.game_id;
  const open = async (p, id) => {
    await p.goto(session + "?play=" + id);
    await watch(p, id);
  };
  const picker = page.locator(".columnPicker");
  async function write(p, action) {
    const pending = p.waitForResponse(
      (r) => r.url() === api + "/api/me/desk" && r.request().method() === "PUT",
    );
    await action();
    const response = await pending;
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  }
  await open(page, resumeTarget.id);
  await picker.locator("summary").click();
  await picker.getByLabel("Wide video").check();
  await picker.getByLabel("Result", { exact: true }).uncheck();
  await button(picker, "Move column left · Formation").click();
  await picker.getByLabel("New layout name").fill("Meeting");
  const meeting = await write(page, () =>
    button(picker, "Save new layout").click(),
  );
  assert.deepEqual(meeting.layouts[0].columns, [
    "Formation",
    "Down & Distance",
  ]);
  assert.ok(meeting.layouts[0].wide);
  await picker.getByLabel("Wide video").uncheck();
  await picker.getByLabel("Formation", { exact: true }).uncheck();
  await picker.getByLabel("Quarterback", { exact: true }).check();
  await picker.getByLabel("New layout name").fill("Scouting");
  await write(page, () => button(picker, "Save new layout").click());
  await write(page, () =>
    combo(picker, "My layouts").selectOption({ label: "Meeting" }),
  );
  await page.locator(".reviewWorkspace.wideVideoView").waitFor();
  await picker.locator("summary").click();
  const playBriefly = () =>
    page.locator("video").evaluate(async (video) => {
      video.muted = true;
      await video.play();
      video.pause();
    });
  await write(page, playBriefly);
  assert.equal((await get(page, "/api/me/desk")).last, resumeTarget.id);

  // Return to the known play before retrying. The connection may have been
  // lost either before or after the server committed the intervening play.
  const fromFirst = resumeTarget === first;
  for (const committed of [false, true]) {
    await page.route(
      api + "/api/me/desk",
      async (route) => {
        if (committed) assert.equal((await route.fetch()).status(), 200);
        await route.abort("connectionreset");
      },
      { times: 1 },
    );
    await button(page, fromFirst ? "Next play" : "Previous play").click();
    await watch(page, fromFirst ? second.id : first.id);
    await playBriefly();
    await picker.locator("summary").click();
    await picker.getByRole("alert").waitFor();
    await picker.locator("summary").click();
    await button(page, fromFirst ? "Previous play" : "Next play").click();
    await watch(page, resumeTarget.id);
    await playBriefly();
    await picker.locator("summary").click();
    const retried = page.waitForResponse(
      (r) => r.url() === api + "/api/me/desk" && r.request().method() === "PUT",
    );
    await button(picker, "Retry").click();
    const response = await retried;
    assert.equal(response.request().postDataJSON().last, resumeTarget.id);
    assert.equal(response.status(), committed ? 409 : 200);
    if (committed) await button(picker, "Refresh").click();
    await picker.locator("fieldset:enabled").waitFor();
    assert.equal(await picker.getByRole("alert").count(), 0);
    assert.ok(await picker.getByLabel("New layout name").isEnabled());
    await picker.locator("summary").click();
    if (committed) await write(page, playBriefly);
  }
  assert.equal((await get(page, "/api/me/desk")).last, resumeTarget.id);
  await page.goto(base + "/?view=clips");
  await page.getByRole("searchbox", { name: "Search plays" }).fill("Trips");
  await page.locator(".privateFilters summary").click();
  await page.route(
    api + "/api/me/desk",
    (route) => route.abort("connectionreset"),
    { times: 1 },
  );
  await button(page, "Save private filter").click();
  const personal = page.locator(".privateFilters");
  await personal.getByRole("alert").waitFor();
  function unsaved() {
    return page.evaluate(
      () =>
        !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  }
  assert.equal(await unsaved(), true);
  assert.equal((await get(page, "/api/me/desk")).filters, null);
  await write(page, () => button(personal, "Retry").click());
  await personal.getByText("Changes saved.").waitFor();
  assert.equal(await unsaved(), false);
  const phone = await login(browser, "flag", true);
  await phone.goto(base + "/?view=clips");
  await phone.locator(".privateFilters summary").tap();
  await button(phone, "Restore private filter").tap();
  assert.equal(
    await phone.getByRole("searchbox", { name: "Search plays" }).inputValue(),
    "Trips",
  );
  assert.equal(await phone.locator(".allPlaysList li").count(), 2);
  await phone.getByRole("tab", { name: "Sessions", exact: true }).tap();
  await phone.locator(".resumeFilm").tap();
  await watch(phone, resumeTarget.id);
  await phone.locator(".reviewWorkspace.wideVideoView").waitFor();
  const views = phone.locator(".gameViews");
  async function checkPanel(key, label, selector) {
    await views
      .getByRole("button", { name: label, exact: true, pressed: true })
      .waitFor();
    await phone.locator(selector).first().waitFor();
    assert.equal(new URL(phone.url()).searchParams.get("view"), key);
    assert.equal(await phone.locator(".wideVideoView").count(), 0);
  }
  await button(views, "Stats").tap();
  await checkPanel("stats", "Stats", ".gameStats");
  await phone.goBack();
  await phone.locator(".reviewWorkspace.wideVideoView").waitFor();
  await phone.goForward();
  await checkPanel("stats", "Stats", ".gameStats");
  for (const entry of [
    ["data", "Play data", ".playMetadata"],
    ["comments", "Discussion", ".playCommentsPanel"],
    ["stats", "Stats", ".gameStats"],
    ["breakdown", "Breakdown", ".scoutSheet"],
  ]) {
    // Let the requested panel open before restoring the saved wide layout.
    await phone.route(
      api + "/api/me/desk",
      async (route) => {
        await phone.locator(entry[2]).first().waitFor();
        await route.continue();
      },
      { times: 1 },
    );
    const loaded = phone.waitForResponse(
      (r) => r.url() === api + "/api/me/desk" && r.request().method() === "GET",
    );
    await phone.goto(session + "?play=" + third.id + "&view=" + entry[0]);
    await watch(phone, third.id);
    await (await loaded).finished();
    await checkPanel(...entry);
    await button(views, "Clips").tap();
    await phone.locator(".reviewWorkspace.wideVideoView").waitFor();
    await phone.goBack();
    await checkPanel(...entry);
    await watch(phone, third.id);
  }
  await button(views, "Clips").tap();
  await phone.locator(".reviewWorkspace.wideVideoView").waitFor();
  const columns = phone.locator(".columnPicker");
  await columns.locator("summary").tap();
  await columns.getByLabel("New layout name").fill("meETing ");
  assert.ok(await button(columns, "Save new layout").isDisabled());
  await columns.getByLabel("New layout name").clear();
  await combo(columns, "My layouts")
    .locator("option:checked")
    .filter({ hasText: "Meeting" })
    .waitFor({ state: "attached" });
  assert.ok(await fits(phone));
  if (process.env.STUDIO_SCREENSHOTS)
    await phone.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/layouts.png",
    });
  await write(phone, () =>
    combo(columns, "My layouts").selectOption({ label: "Scouting" }),
  );
  await phone
    .getByRole("columnheader", { name: "Quarterback", exact: true })
    .waitFor();
  await write(phone, () => button(columns, "Restore defaults").tap());
  await phone
    .getByRole("columnheader", { name: "Formation", exact: true })
    .waitFor();
  const empty = await get(other, "/api/me/desk");
  assert.deepEqual(empty.layouts, []);
  assert.equal(empty.last, null);
  assert.equal(empty.filters, null);
  const coach = await login(browser, "coach", true);
  const shared = await get(coach, "/api/filter-presets");
  await coach.goto(base + "/?view=clips");
  if (shared.some((item) => item.name === "Serves")) {
    await button(coach, "Filter presets").tap();
    await button(coach, "Coach filters").tap();
    await combo(coach, "Filter presets").selectOption({ label: "Serves" });
    await button(coach, "Apply preset").tap();
  }
  await coach.locator(".privateFilters summary").tap();
  const own = await write(coach, () =>
    button(coach, "Save private filter").tap(),
  );
  assert.equal(own.team_id, "rallies");
  assert.deepEqual(await get(coach, "/api/filter-presets"), shared);
  await coach.locator(".teamTrigger").tap();
  await coach.locator("button.teamChoice:not([aria-current])").tap();
  await coach.locator("#library-tab-games[aria-selected=true]").waitFor();
  const switched = await get(coach, "/api/me/desk");
  assert.equal(switched.owner, own.owner);
  assert.notEqual(switched.team_id, own.team_id);
  assert.equal(switched.filters, null);
  assert.deepEqual(switched.layouts, []);
  await Promise.all([
    page.close(),
    phone.close(),
    other.close(),
    coach.close(),
  ]);
  console.log(
    "PASS private layout order, meeting and scouting panels, offline filter retry, phone restore and account separation",
  );
}

async function teachingScenarios(browser) {
  await require("./check-teaching.cjs")(browser, {
    api,
    base,
    login,
    get,
    button,
    combo,
    watch,
    fits,
  });
}

async function run(browser) {
  const page = await login(browser, "coach");
  const [q1, q2, q3] = await get(page, "/api/films");
  assert.notEqual(q1.id, q3.id);
  assert.equal(q1.title, q3.title);
  const session = base + "/sessions/" + q1.game_id;
  await page.goto(base + "/?view=clips");
  await page.locator(".teamFieldManager > summary").click();
  await page.getByLabel("Field name").fill("Drill");
  await page.getByLabel("Choices, one per line").fill("Serve\nReturn");
  await button(page, "Add field").click();
  await page.locator(".teamFieldManager li").getByText("Drill").waitFor();
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/fields.png",
    });
  const [drill] = await get(page, "/api/fields");
  const [serve, receive] = drill.options;
  await page.goto(session + "?play=" + q1.id);
  await watch(page, q1.id);
  const log = combo(page.locator(".playMetadata"), "Drill");
  await log.waitFor();
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/logger.png",
    });
  const saved = await save(page, q1.id, () =>
    log.selectOption({ label: "Serve" }),
  );
  assert.deepEqual(saved.custom_fields, { [drill.id]: serve.id });
  await button(page, "Next play").click();
  await watch(page, q2.id);
  assert.equal(
    (await save(page, q2.id, () => log.selectOption({ label: "Return" })))
      .custom_fields[drill.id],
    receive.id,
  );
  await button(page, "Breakdown").click();
  const cells = page.locator(".scoutSheet tbody tr select");
  await save(page, q3.id, () => cells.nth(2).selectOption({ label: "Serve" }));
  await page.reload();
  await cells.nth(2).waitFor();
  assert.deepEqual(
    await cells.evaluateAll((nodes) => nodes.map((el) => el.value)),
    [serve.id, receive.id, serve.id],
  );
  await button(page, "Stats").click();
  await combo(page, "Breakdown").selectOption({ label: "Drill" });
  await page.getByRole("button", { name: /Drill: Serve, 2 clips/ }).click();
  await watch(page, q1.id);
  assert.equal(await page.locator(".playPosition").innerText(), "1 / 2");
  await button(page, "Next play").click();
  await watch(page, q3.id);
  assert.equal(await page.locator(".playPosition").innerText(), "2 / 2");
  await page.goto(base + "/?view=clips");
  await button(page, "Filters").click();
  await combo(page, "Drill").selectOption({ label: "Serve" });
  await button(page, "Filter presets").click();
  await button(page, "Coach filters").click();
  await page.getByLabel("Preset name").fill("Serves");
  await button(page, "Save new preset").click();
  await page
    .locator(".savedViews option", { hasText: "Serves" })
    .waitFor({ state: "attached" });
  await page.reload();
  await button(page, "Filter presets").click();
  await button(page, "Coach filters").click();
  await combo(page, "Filter presets").selectOption({ label: "Serves" });
  await button(page, "Apply preset").click();
  assert.equal(await page.locator(".allPlaysList li").count(), 2);
  const download = page.waitForEvent("download");
  await button(page, "Export clips as CSV").click();
  const csv = fs
    .readFileSync(await (await download).path(), "utf8")
    .split("\r\n");
  assert.equal(csv.length, 3);
  assert.match(csv[0], /"Drill"/);
  for (const [index, play] of [q1, q3].entries()) {
    assert.ok(csv[index + 1].startsWith('"' + play.id + '"'));
    assert.ok(csv[index + 1].includes('"Serve"'));
  }
  assert.ok(await fits(page));
  const mobile = await login(browser, "member", true);
  await mobile.goto(base + "/?view=clips");
  await button(mobile, "Filters").tap();
  await combo(mobile, "Drill").selectOption({ label: "Serve" });
  assert.equal(await mobile.locator(".allPlaysList li").count(), 2);
  assert.equal(await mobile.locator(".teamFieldManager").count(), 0);
  assert.ok(await fits(mobile));
  if (process.env.STUDIO_SCREENSHOTS)
    await mobile.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/mobile.png",
      fullPage: true,
    });
  await button(mobile, "Breakdown").tap();
  assert.ok(
    await mobile.locator(".scoutSheet tbody tr select").first().isDisabled(),
  );
  await concurrentEdits(browser, page, session, q1);
  const flag = await login(browser, "flag");
  assert.deepEqual(await get(flag, "/api/fields"), []);
  assert.equal(
    (await flag.request.get(api + "/api/films/" + q1.id + "/video")).status(),
    404,
  );
  const p1 = (await get(flag, "/api/films")).find(
    (film) => film.formation === "Trips",
  );
  await flag.goto(base + "/sessions/" + p1.game_id + "?view=stats");
  await flag
    .getByRole("button", { name: /Formations \/ motions: Trips, 2 clips/ })
    .click();
  await watch(flag, p1.id);
  await footballFields(flag, p1);
  await typedFields(browser, page, session, [q1, q2, q3]);
  await templateScenarios(browser, page, flag, [q1, q2, q3]);
  await Promise.all([page.close(), flag.close(), mobile.close()]);
  await personalScenarios(browser);
  await teachingScenarios(browser);
  await require("./check-presentation.cjs")(browser, {
    api,
    base,
    login,
    get,
    button,
    combo,
    watch,
    fits,
  });
  await require("./check-remote.cjs")(browser, {
    api,
    base,
    login,
    get,
    button,
    combo,
    watch,
    fits,
  });
  await require("./check-roster.cjs")(browser, {
    api,
    base,
    login,
    get,
    button,
    combo,
    save,
    fits,
  });
  await require("./check-logging.cjs")(browser, {
    api,
    base,
    login,
    get,
    button,
    combo,
    save,
    fits,
  });
  await require("./check-metrics.cjs")(browser, {
    api,
    base,
    login,
    get,
    button,
    combo,
    watch,
    fits,
  });
  await require("./check-scouting.cjs")(browser, {
    api,
    base,
    login,
    get,
    button,
    combo,
    watch,
    fits,
  });
  await require("./check-drives.cjs")(browser, {
    api,
    base,
    login,
    get,
    button,
    combo,
    watch,
    fits,
  });
  await require("./check-highlights.cjs")(browser, {
    api,
    base,
    login,
    get,
    button,
    combo,
    watch,
    fits,
  });
  await staffScenarios(browser);
  await require("./check-learning.cjs")(browser, {
    api,
    base,
    login,
    signIn,
    get,
    button,
    combo,
    watch,
    fits,
  });
  await workspaceScenarios(browser);
  assert.deepEqual(errors, []);
  console.log(
    "PASS typed values, defensive fields, QB grouping, Drill edits, reload, preset, Q1/Q3 replay and CSV, concurrent fields, retry, unique headers, mobile read-only and flag team separation",
  );
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.STUDIO_CHROME,
  });
  try {
    if (process.env.STUDIO_PLAYBACK === "1") {
      const helpers = { api, base, login, get, button, watch, fits };
      await require("./check-frames.cjs")(browser, helpers);
      await require("./check-preview.cjs")(browser, helpers);
      assert.deepEqual(errors, []);
    } else await run(browser);
  } catch (error) {
    for (const context of browser.contexts())
      for (const page of context.pages()) {
        console.error(
          page.url().split("#")[0],
          (await page.locator("body").innerText()).slice(0, 1200),
        );
      }
    throw error;
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
