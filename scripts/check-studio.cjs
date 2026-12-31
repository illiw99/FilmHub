// Run through check-studio.py only. It supplies throwaway accounts and loopback URLs.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { API_PUBLIC_URL: api, CORS_ORIGINS: base, STUDIO_PASSWORD: password } = process.env;
for (const url of [api, base]) assert.equal(new URL(url).hostname, "127.0.0.1");
const errors = [];
async function login(browser, user, mobile = false) {
  const page = await browser.newPage(
    mobile
      ? {
          viewport: { width: 375, height: 812 },
          isMobile: true,
          hasTouch: true,
        }
      : { viewport: { width: 1440, height: 950 } },
  );
  page.setDefaultTimeout(7500);
  page.on("pageerror", (error) => errors.push(error.message));
  const result = await page.request.post(api + "/auth/login", {
    headers: { Origin: base },
    data: { email: user + "@example.com", password },
  });
  assert.equal(result.status(), 200);
  return page;
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
const combo = (page, name) => page.getByRole("combobox", { name, exact: true });
const get = async (page, path) =>
  (await page.request.get(api + path, { failOnStatusCode: true })).json();
async function save(page, id, action) {
  const response = page.waitForResponse(
    (r) => r.url() === api + "/api/films/" + id && r.request().method() === "PATCH",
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
  return page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
}
async function concurrentEdits(browser, page, session, play) {
  const editor = await login(browser, "coach");
  const headers = { Origin: base };
  async function create(label, option) {
    const response = await editor.request.post(api + "/api/fields", {
      headers,
      data: { label, kind: "choice", options: [option] },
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
  assert.equal(await combo(logger, "Outcome").locator("option:checked").innerText(), "Won");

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
  await page.route(api + "/api/fields", (route) => route.fulfill({ json: snapshot }), { times: 1 });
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
  await page.locator(".teamFieldManager summary").click();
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
    await page.locator(".teamFieldManager li").getByText(label, { exact: true }).waitFor();
  }
  const fields = Object.fromEntries((await get(page, "/api/fields")).map((f) => [f.label, f.id]));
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
  assert.equal((await get(page, "/api/films"))[0].custom_fields[fields.Tempo], 0);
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
  assert.ok(fs.readFileSync(await (await reportDownload).path(), "utf8").includes('"-12.75"'));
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
  const csv = fs.readFileSync(await (await download).path(), "utf8").split("\r\n");
  assert.equal(csv.length, 2);
  assert.ok(csv[1].includes(first.id));
  for (const cell of ['"0"', '"false"', '"#12"', '"\'=Über, ""quoted"""'])
    assert.ok(csv[1].includes(cell), cell);
  await page.getByLabel("Language").selectOption("de");
  await page.getByText("Ready: Nein", { exact: false }).first().waitFor();
  assert.equal(await page.locator(".allPlaysList li").count(), 1);
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({ path: process.env.STUDIO_SCREENSHOTS + "/typed.png" });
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
  await page.getByRole("button", { name: /Quarterbacks: QB 7, 1 clip/ }).click();
  await watch(page, first.id);
  await page.goto(base + "/?view=clips");
  await button(page, "Filters").click();
  await page.getByRole("tab", { name: "Defense" }).click();
  await combo(page, "D# Call").fill("Contain");
  await combo(page, "Coverage").fill("Zone");
  assert.equal(await page.locator(".allPlaysList li").count(), 1);
}

async function run(browser) {
  const page = await login(browser, "coach");
  const [q1, q2, q3] = await get(page, "/api/films");
  assert.notEqual(q1.id, q3.id);
  assert.equal(q1.title, q3.title);
  const session = base + "/sessions/" + q1.game_id;
  await page.goto(base + "/?view=clips");
  await page.locator(".teamFieldManager summary").click();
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
  const saved = await save(page, q1.id, () => log.selectOption({ label: "Serve" }));
  assert.deepEqual(saved.custom_fields, { [drill.id]: serve.id });
  await button(page, "Next play").click();
  await watch(page, q2.id);
  assert.equal(
    (await save(page, q2.id, () => log.selectOption({ label: "Return" }))).custom_fields[drill.id],
    receive.id,
  );
  await button(page, "Breakdown").click();
  const cells = page.locator(".scoutSheet tbody tr select");
  await save(page, q3.id, () => cells.nth(2).selectOption({ label: "Serve" }));
  await page.reload();
  await cells.nth(2).waitFor();
  assert.deepEqual(await cells.evaluateAll((nodes) => nodes.map((el) => el.value)), [
    serve.id,
    receive.id,
    serve.id,
  ]);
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
  await page.locator(".savedViews option", { hasText: "Serves" }).waitFor({ state: "attached" });
  await page.reload();
  await button(page, "Filter presets").click();
  await button(page, "Coach filters").click();
  await combo(page, "Filter presets").selectOption({ label: "Serves" });
  await button(page, "Apply preset").click();
  assert.equal(await page.locator(".allPlaysList li").count(), 2);
  const download = page.waitForEvent("download");
  await button(page, "Export clips as CSV").click();
  const csv = fs.readFileSync(await (await download).path(), "utf8").split("\r\n");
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
  assert.ok(await mobile.locator(".scoutSheet tbody tr select").first().isDisabled());
  await concurrentEdits(browser, page, session, q1);
  const flag = await login(browser, "flag");
  assert.deepEqual(await get(flag, "/api/fields"), []);
  assert.equal((await flag.request.get(api + "/api/films/" + q1.id + "/video")).status(), 404);
  const [p1] = await get(flag, "/api/films");
  await flag.goto(base + "/sessions/" + p1.game_id + "?view=stats");
  await flag.getByRole("button", { name: /Formations \/ motions: Trips, 2 clips/ }).click();
  await watch(flag, p1.id);
  await footballFields(flag, p1);
  await typedFields(browser, page, session, [q1, q2, q3]);
  assert.deepEqual(errors, []);
  console.log(
    "PASS typed values, defensive fields, QB grouping, Drill edits, reload, preset, Q1/Q3 replay and CSV, concurrent fields, retry, unique headers, mobile read-only and flag team separation",
  );
}
(async () => {
  const browser = await chromium.launch();
  try {
    await run(browser);
  } catch (error) {
    for (const context of browser.contexts())
      for (const page of context.pages()) {
        console.error(page.url(), (await page.locator("body").innerText()).slice(0, 1200));
      }
    throw error;
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
