const assert = require("node:assert/strict");
const fs = require("node:fs");
module.exports = async function metrics(
  browser,
  { api, base, login, get, button, combo, watch, fits },
) {
  const host = await login(browser, "flag");
  const game = (await get(host, "/api/games")).find(
    (g) => g.title === "flag",
  ).id;
  const [first, second, third] = (await get(host, "/api/films"))
    .filter((f) => f.game_id === game)
    .sort((a, b) => a.position - b.position);
  const session = base + "/sessions/" + game;
  await host.goto(session + "?play=" + first.id);
  await watch(host, first.id);
  async function filter(value) {
    const region = host.locator(".sessionClipFilters");
    const toggle = region.locator(".libraryFilterToggle");
    if ((await toggle.getAttribute("aria-expanded")) !== "true")
      await toggle.click();
    await region.getByRole("tab", { name: /^Offense/ }).click();
    await combo(region, "Formation").fill(value);
  }
  await filter("Trips");
  await button(host, "Stats").click();
  const stats = host.locator(".gameStats");
  const current = button(stats, "Current selection · 2");
  await button(stats, "Whole session · 3").waitFor();
  await current.click();
  assert.equal(await current.getAttribute("aria-pressed"), "true");
  assert.equal(await combo(stats, "Compare game").count(), 0);
  await combo(stats, "Breakdown").selectOption("formation");
  assert.equal(await stats.locator("tbody tr").count(), 1);
  assert.ok(!(await stats.innerText()).includes("Bunch"));
  const csv = async (page, parent, label) => {
    const ready = page.waitForEvent("download");
    await button(parent, label).click();
    return fs.readFileSync(await (await ready).path(), "utf8").split("\r\n");
  };
  const rows = await csv(host, stats, "Sample CSV");
  assert.equal(rows.length, 3);
  assert.ok(rows[1].includes(first.id) && rows[2].includes(second.id));
  assert.ok(!rows.join().includes(third.id));
  if (process.env.STUDIO_SCREENSHOTS)
    await host.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/scope.png",
    });
  await stats
    .getByRole("button", { name: /^Formations \/ motions: Trips, 2/ })
    .click();
  await watch(host, first.id);
  await button(host, "Next play").click();
  await watch(host, second.id);
  assert.ok(await button(host, "Next play").isDisabled());
  await host.goBack();
  await current.waitFor();
  assert.equal(await current.getAttribute("aria-pressed"), "true");
  await button(host, "Clips").click();
  await filter("nothing matches");
  await host.getByText("No clips match your search or filters.").waitFor();
  await button(host, "Stats").click();
  await button(stats, "Current selection · 0").click();
  await stats.getByText("No clips in the current selection.").waitFor();
  assert.ok(await button(stats, "Review sample").isDisabled());
  const flagEditor = stats
    .locator(".customMetrics")
    .filter({ has: host.getByText("Custom statistics", { exact: true }) });
  await host.route(
    api + "/api/metrics",
    (r) => r.fulfill({ status: 503, json: { detail: "Unavailable" } }),
    { times: 1 },
  );
  await flagEditor.locator("summary").first().click();
  await flagEditor.getByText(/Could not load statistics/).waitFor();
  await button(flagEditor, "Refresh").click();
  const flags = flagEditor.locator(".metricRules").last();
  const flagField = flags.locator("select").nth(0);
  const operation = flags.locator("select").nth(1);
  await flagField.selectOption("distance");
  await operation.selectOption("gt");
  await flags.getByLabel("Condition value 1").fill("0");
  const calculate = button(flagEditor, "Calculate");
  await calculate.click();
  await flagEditor.getByText(/0 \/ 0 · Unavailable/).waitFor();
  const evaluation = api + "/api/games/" + game + "/metrics/evaluate";
  let release;
  const resume = new Promise((resolve) => {
    release = resolve;
  });
  const sent = host.waitForRequest(evaluation);
  await host.route(
    evaluation,
    async (r) => {
      const response = await r.fetch();
      await resume;
      await r.fulfill({ response });
    },
    { times: 1 },
  );
  await calculate.click();
  assert.deepEqual((await sent).postDataJSON().film_ids, []);
  await button(stats, "Whole session · 3").click();
  release();
  await flagEditor.getByText("The sample changed. Calculate again.").waitFor();
  await calculate.click();
  await flagEditor.getByText(/3 \/ 3 · 100%/).waitFor();
  await flagField.selectOption("defense_note");
  await flags.getByLabel("Condition value 1").fill("not recorded");
  await calculate.click();
  const missing = [first, second, third].filter(
    (f) => !f.scout.defense_note,
  ).length;
  await button(flagEditor, "Missing data · " + missing).waitFor();
  assert.ok(missing > 0);
  // A concurrent edit must not combine fresh calculations with old film values.
  const peer = await login(browser, "flag");
  const setFormation = (play, formation) =>
    peer.request.patch(api + "/api/films/" + play.id, {
      headers: { Origin: base },
      data: { formation },
      failOnStatusCode: true,
    });
  await flagField.selectOption("formation");
  await flags.getByLabel("Condition value 1").fill("Trips");
  await setFormation(third, "Trips");
  const change = host.waitForResponse(evaluation);
  await calculate.click();
  assert.equal((await change).status(), 409);
  await flagEditor.getByRole("alert").waitFor();
  assert.equal(await flagEditor.locator(".metricResult").count(), 0);
  await button(flagEditor, "Refresh clips").click();
  await flagEditor.getByText("The sample changed. Calculate again.").waitFor();
  await calculate.click();
  await flagEditor.getByText(/3 \/ 3 · 100%/).waitFor();
  assert.ok((await csv(host, stats, "Sample CSV"))[3].includes("Trips"));
  await flagEditor.locator("summary").first().click();
  await combo(stats, "Compare game").selectOption("*");
  assert.ok((await stats.locator("thead th").count()) >= 5);
  // Repeated titles must keep their original numbers when the middle play is hidden.
  await setFormation(second, "Other");
  await host.goto(session + "?play=" + first.id);
  await filter("Trips");
  await button(host, "Stats").click();
  await current.click();
  await flagEditor.locator("summary").first().click();
  await flagField.selectOption("formation");
  await operation.selectOption("set");
  await calculate.click();
  const counted = flagEditor.locator(".metricBreakdown").first();
  await counted.locator("summary").click();
  const choices = counted.locator("ol button");
  assert.deepEqual(await choices.allTextContents(), [
    "Play 1 · Practice",
    "Play 3 · Practice",
  ]);
  await choices.last().click();
  await watch(host, third.id);
  await host.goBack();
  await flagEditor.getByText(/2 \/ 2 · 100%/).waitFor();
  await setFormation(third, third.formation);
  await setFormation(second, second.formation);
  await peer.close();
  // Exercise the same field-based report on a team with no football mappings.
  const page = await login(browser, "coach", true);
  const fields = await get(page, "/api/fields");
  const headers = { Origin: base };
  const ensure = async (label, options) =>
    fields.find((f) => f.label === label) ??
    (await (
      await page.request.post(api + "/api/fields", {
        headers,
        data: { label, kind: "choice", options },
        failOnStatusCode: true,
      })
    ).json());
  const drill = await ensure("Drill", ["Serve", "Return"]),
    outcome = await ensure("Outcome", ["Won", "Lost"]);
  const teamGame = (await get(page, "/api/games")).find(
    (g) => g.title === "coach",
  ).id;
  const ordered = (await get(page, "/api/films"))
    .filter((f) => f.game_id === teamGame)
    .sort((a, b) => a.position - b.position);
  const q1 = ordered[0],
    q3 = ordered.at(-1);
  if (!fields.some((f) => f.label === "Drill")) {
    for (const [index, f] of [q1, q3].entries())
      await page.request.patch(api + "/api/films/" + f.id, {
        headers,
        data: {
          custom_fields: {
            [drill.id]: drill.options[0].id,
            [outcome.id]: outcome.options[index].id,
          },
        },
        failOnStatusCode: true,
      });
  }
  await page.goto(base + "/sessions/" + teamGame + "?view=stats");
  const editor = page.locator(".customMetrics").first();
  await editor.locator("summary").first().tap();
  const qualify = editor.locator(".metricRules").first(),
    count = editor.locator(".metricRules").last();
  const name = "Won among serves";
  await editor.getByLabel("Statistic name").fill(name);
  await button(qualify, "Add condition").tap();
  const field = (group) => group.locator("select").nth(0);
  await field(qualify).selectOption("custom:" + drill.id);
  if (ordered.length === 2)
    assert.equal(
      await field(qualify).locator('option[value="formation"]').count(),
      0,
    );
  await combo(qualify, "Condition value 1").selectOption({ label: "Serve" });
  await field(count).selectOption("custom:" + outcome.id);
  await combo(count, "Condition value 1").selectOption({ label: "Won" });
  await button(editor, "Save statistic").tap();
  await editor.getByText("Changes saved.").waitFor();
  const saved = (await get(page, "/api/metrics")).find((m) => m.name === name);
  assert.ok(saved);
  assert.ok(!(await get(host, "/api/metrics")).some((m) => m.id === saved.id));
  await page.reload();
  await editor.locator("summary").first().tap();
  await button(editor, "Calculate").tap();
  const result = editor.getByText(name + " · 1 / 2 · 50%");
  await result.waitFor();
  assert.ok(await fits(page));
  const sample = await csv(page, editor, "Statistic CSV");
  assert.ok(
    sample.find((row) => row.includes(q1.id)).includes('"true","true","false"'),
  );
  assert.ok(
    sample
      .find((row) => row.includes(q3.id))
      .includes('"false","true","false"'),
  );
  if (process.env.STUDIO_SCREENSHOTS)
    await editor.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/metrics.png",
    });
  await button(editor, "Qualifying plays · 2").tap();
  await watch(page, q1.id);
  await page.getByRole("button", { name: /^Next (play|rally)/i }).tap();
  await watch(page, q3.id);
  await page.goBack();
  await result.waitFor();
  await page.setViewportSize({ width: 320, height: 680 });
  await page.getByLabel("Language").selectOption("de");
  await editor.getByText(/1 \/ 2 · 50/).waitFor();
  assert.ok(await fits(page));
  await page.getByLabel("Sprache").selectOption("en");
  await combo(qualify, "Condition value 1").selectOption({ label: "Return" });
  await button(editor, "Calculate").tap();
  await editor.getByText(name + " · 0 / 0 · Unavailable").waitFor();
  await button(editor, "Delete statistic").tap();
  await button(editor, "Confirm deletion").tap();
  await editor.getByText("Statistic removed.").waitFor();
  assert.deepEqual(await get(page, "/api/metrics"), []);
  await page.close();
  await host.close();
  console.log(
    "PASS exact scope and CSV, replay, Back, empty selection, delayed calculation, missing cases, comparison and bilingual mobile Won among serves",
  );
};
