const assert = require("node:assert/strict");
const fs = require("node:fs");
module.exports = async function scouting(
  browser,
  { api, base, login, get, button, combo, watch, fits },
) {
  const page = await login(browser, "flag");
  const games = await get(page, "/api/games");
  const [s1, s2, s3] = ["flag", "District week", "Tournament"].map((title) =>
    games.find((g) => g.title === title),
  );
  const all = await get(page, "/api/films");
  const ordered = (g) =>
    all
      .filter((f) => f.game_id === g.id)
      .sort((a, b) => a.position - b.position);
  const [first, second, third] = ordered(s1);
  const headers = { Origin: base };
  const stats = (g) => base + "/sessions/" + g.id + "?view=stats";
  const tendency = page.locator(".predictability");
  async function review() {
    await page.goto(stats(s1));
    await tendency.locator("summary").click();
  }
  await review();
  await tendency.getByText("Difference · +33.3 percentage points").waitFor();
  await tendency.getByText("Trips · 2 / 2 · 100.0%").waitFor();
  await tendency.getByText("Baseline · 2 / 3 · 66.7%").waitFor();
  await tendency.getByText(/Small sample/).waitFor();
  const download = async (scope, label) => {
    const ready = page.waitForEvent("download");
    await button(scope, label).click();
    return fs.readFileSync(await (await ready).path(), "utf8").split("\r\n");
  };
  const rows = await download(tendency, "Pass rate CSV");
  assert.equal(rows.length, 4);
  assert.ok(
    rows[1].includes(first.id) &&
      rows[2].includes(second.id) &&
      rows[3].includes(third.id),
  );
  assert.match(rows[1], /"pass","true","true"/);
  assert.match(rows[3], /"run","true","false"/);
  if (process.env.STUDIO_SCREENSHOTS)
    await tendency.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/tendency.png",
    });
  await button(tendency, "Formation sample · 2").click();
  await watch(page, first.id);
  await button(page, "Next play").click();
  await watch(page, second.id);
  assert.ok(await button(page, "Next play").isDisabled());
  await page.goBack();
  await tendency.getByText("Difference · +33.3 percentage points").waitFor();
  const patch = (film, data) =>
    page.request.patch(api + "/api/films/" + film.id, {
      headers,
      data,
      failOnStatusCode: true,
    });
  await patch(third, { result: "Unconfirmed", pass_outcome: null });
  await review();
  await tendency.getByText("Difference · 0.0 percentage points").waitFor();
  await button(tendency, "Unknown result · 1").click();
  await watch(page, third.id);
  await page.goBack();
  await combo(tendency, "Formation and situation").selectOption({ index: 1 });
  await tendency.getByText("Difference · Unavailable").waitFor();
  await patch(third, {
    result: third.result,
    pass_outcome: third.pass_outcome,
  });
  // Scout a third-party matchup under reversed listings, retaining the logged perspective.
  const change = async (g, home, away) =>
    page.request.put(api + "/api/games/" + g.id, {
      headers,
      data: {
        title: g.title,
        season: g.season,
        session_type: "scout",
        home_team: home,
        away_team: away,
        notes: "Fixture notes " + g.title,
      },
      failOnStatusCode: true,
    });
  const [p5] = ordered(s2),
    [p6] = ordered(s3);
  await change(s2, "Northern Lights", "South");
  await change(s3, "South", "NL");
  await patch(p5, { scout: { unit: "O" } });
  await patch(p6, { scout: { unit: "D" } });
  const directory = page.locator(".scoutingPanel");
  const open = async (game) => {
    await page.goto(stats(game));
    await directory.locator("summary").click();
    await combo(directory, "Team to study").waitFor();
  };
  const add = async (name, aliases, notes) => {
    await button(directory, "New opponent").click();
    await directory.getByLabel("Team name", { exact: true }).fill(name);
    await directory.getByLabel("Aliases, one per line").fill(aliases);
    await directory
      .getByRole("textbox", { name: "Notes", exact: true })
      .fill(notes);
    await button(directory, "Save opponent").click();
    await directory.getByText("Changes saved.").waitFor();
  };
  const unavailable = (route) =>
    route.fulfill({ status: 503, json: { detail: "Unavailable" } });
  await page.route(api + "/api/scouting", unavailable);
  await page.goto(stats(s2));
  await directory.locator("summary").click();
  await directory.getByText(/Could not load opponents/).waitFor();
  await page.unroute(api + "/api/scouting", unavailable);
  await button(directory, "Refresh").click();
  await combo(directory, "Team to study").waitFor();
  await add("Northern Lights", "NL", "Watch the left side");
  await button(directory, "New opponent").click();
  await directory.getByLabel("Team name", { exact: true }).fill("nl");
  await directory.getByLabel("Aliases, one per line").fill("NL");
  assert.ok(await button(directory, "Save opponent").isDisabled());
  await directory.getByLabel("Aliases, one per line").fill("");
  await button(directory, "Save opponent").click();
  await directory.getByText(/already uses this name/).waitFor();
  assert.equal(
    await directory.getByLabel("Team name", { exact: true }).inputValue(),
    "nl",
  );
  await button(directory, "Cancel").click();
  await add("South", "", "");
  await add("Southern", "", "Separate record");
  const peer = await login(browser, "flag");
  const other = (await get(peer, "/api/scouting")).opponents.find(
    (item) => item.name === "Southern",
  );
  await button(directory, "Edit opponent").click();
  await directory
    .getByRole("textbox", { name: "Notes", exact: true })
    .fill("Unsent draft");
  await directory.locator("summary").click();
  await directory.locator("summary").click();
  assert.equal(
    await directory
      .getByRole("textbox", { name: "Notes", exact: true })
      .inputValue(),
    "Unsent draft",
  );
  await peer.request.put(api + "/api/opponents/" + other.id, {
    data: { ...other, notes: "Independent change" },
    headers: {
      ...headers,
      "X-Filmhub-Team": (await get(peer, "/api/me")).team_id,
    },
    failOnStatusCode: true,
  });
  await peer.close();
  await button(directory, "Save opponent").click();
  await directory.getByText(/Opponent changed/).waitFor();
  await button(directory, "Refresh").click();
  await button(directory, "Load saved version").waitFor();
  assert.equal(
    await directory
      .getByRole("textbox", { name: "Notes", exact: true })
      .inputValue(),
    "Unsent draft",
  );
  await button(directory, "Load saved version").click();
  assert.equal(
    await directory
      .getByRole("textbox", { name: "Notes", exact: true })
      .inputValue(),
    "Independent change",
  );
  await button(directory, "Cancel").click();
  await combo(directory, "Offense logged as O").selectOption({
    label: "Northern Lights",
  });
  await button(directory, "Confirm matchup").click();
  await directory.getByText("Fixture notes District week").waitFor();
  await open(s3);
  await button(directory, "Confirm matchup").click();
  await directory.getByText(/Unknown side/).waitFor();
  await combo(directory, "Offense logged as O").selectOption({
    label: "South",
  });
  assert.equal(await directory.locator(".studyResults").count(), 0);
  await button(directory, "Confirm matchup").click();
  await button(
    directory.locator(".metricBreakdown").filter({ hasText: "Tournament" }),
    "Defense · 1",
  ).waitFor();
  await combo(directory, "Team to study").selectOption({
    label: "Northern Lights",
  });
  await directory.getByText("All linked sessions · 2").waitFor();
  assert.equal(await button(directory, "Offense · 1").count(), 2);
  assert.equal(await directory.getByText("Independent change").count(), 0);
  await button(directory, "Edit opponent").click();
  await directory.getByLabel("Team name", { exact: true }).fill("Aurora");
  await button(directory, "Save opponent").click();
  await directory.getByText(/Aliases · .*Northern Lights/).waitFor();
  await directory
    .locator(".studyResults")
    .getByText("Watch the left side")
    .waitFor();
  const report = await download(directory, "Matchup CSV");
  assert.equal(report.length, 3);
  for (const id of [p5.id, p6.id])
    assert.match(
      report.find((line) => line.includes(id)),
      /"offense"$/,
    );
  const match = directory
    .locator(".metricBreakdown")
    .filter({ hasText: "District week" });
  await button(match, "Offense · 1").click();
  await watch(page, p5.id);
  await page.goBack();
  await directory.getByText("All linked sessions · 2").waitFor();
  await combo(directory, "Team to study").selectOption({ label: "South" });
  assert.equal(await button(directory, "Defense · 1").count(), 2);
  await page.setViewportSize({ width: 320, height: 680 });
  await page.getByLabel("Language").selectOption("de");
  await directory.getByText("Alle verknüpften Einheiten · 2").waitFor();
  assert.ok(await fits(page));
  if (process.env.STUDIO_SCREENSHOTS)
    await directory
      .locator(".studyResults")
      .screenshot({ path: process.env.STUDIO_SCREENSHOTS + "/matchups.png" });
  await page.getByLabel("Sprache").selectOption("en");
  // Editing the fixture in place must invalidate saved side mappings, even after undoing the name.
  await page.setViewportSize({ width: 1440, height: 950 });
  const editHome = async (value) => {
    await button(page, "Edit session details").first().click();
    const modal = page.getByRole("dialog", { name: "Edit session" });
    await modal.getByLabel("Home team").fill(value);
    await button(modal, "Save session").click();
    await modal.waitFor({ state: "detached" });
  };
  await editHome("Southern");
  await directory.getByText("All linked sessions · 1").waitFor();
  await editHome("South");
  await directory.getByText("Matchup not confirmed.").waitFor();
  await directory.getByText("All linked sessions · 1").waitFor();
  assert.equal(await button(directory, "Defense · 1").count(), 1);
  const disassociated = (await get(page, "/api/scouting")).matchups.find(
    (item) => item.game_id === s3.id,
  );
  assert.equal(disassociated.offense_id, null);
  assert.equal((await download(directory, "Matchup CSV")).length, 2);
  await combo(directory, "Offense logged as O").selectOption({
    label: "South",
  });
  await button(directory, "Confirm matchup").click();
  await directory.getByText("All linked sessions · 2").waitFor();
  // Reverse the home and away labels in place and verify that a missing side cannot inherit a link.
  await change(s2, "South", "NL");
  await open(s2);
  await combo(directory, "Team to study").selectOption({ label: "Aurora" });
  assert.equal(await button(directory, "Offense · 1").count(), 2);
  await change(s2, "South", "Southern");
  await open(s2);
  await directory.getByText("Matchup not confirmed.").waitFor();
  await combo(directory, "Team to study").selectOption({ label: "Aurora" });
  await directory.getByText("All linked sessions · 1").waitFor();
  await change(s2, "NL", "Northern Lights");
  await open(s2);
  await directory
    .getByText("Both sides must resolve to different teams.")
    .waitFor();
  assert.equal(await button(directory, "Confirm matchup").count(), 0);
  await change(s2, "Northern Lights", "South");
  await open(s2);
  await directory.getByText("Matchup not confirmed.").waitFor();
  const rally = await login(browser, "coach", true);
  const neutral = (await get(rally, "/api/games")).find(
    (g) => g.title === "coach",
  );
  await rally.goto(stats(neutral));
  await rally.locator(".scoutingPanel summary").click();
  await combo(rally, "Team to study").waitFor();
  assert.equal(
    await combo(rally, "Team to study").locator("option").count(),
    1,
  );
  if ((await get(rally, "/api/fields")).some((f) => f.label === "Drill"))
    assert.equal(await rally.locator(".predictability").count(), 0);
  await rally.close();
  await page.close();
  console.log(
    "PASS predictability, unknown outcomes, CSV and replay, third-party scouting, reversed sides, rename and alias history, team isolation",
  );
};
