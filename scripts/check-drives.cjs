const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
module.exports = async function drives(
  browser,
  { api, base, login, get, button, combo, watch, fits },
) {
  const page = await login(browser, "flag");
  const game = (await get(page, "/api/games")).find((g) => g.title === "flag");
  const films = async () =>
    (await get(page, "/api/films"))
      .filter((f) => f.game_id === game.id)
      .sort((a, b) => a.position - b.position);
  let [p1, p2, p3] = await films();
  const headers = {
    Origin: base,
    "X-Filmhub-Team": (await get(page, "/api/me")).team_id,
  };
  if (!p1.player_links?.receiver) {
    const id = randomUUID();
    await page.request.put(api + "/api/roster/" + id, {
      headers,
      data: {
        id,
        name: "Riley",
        number: "12",
        position: "Wing",
        season: game.season,
        active: true,
        revision: 0,
      },
      failOnStatusCode: true,
    });
    await page.request.patch(api + "/api/films/" + p2.id, {
      headers,
      data: { scout: { receiver: "#12" } },
      failOnStatusCode: true,
    });
    await page.request.post(api + "/api/roster/match", {
      headers,
      data: {
        changes: [p1, p2].map((f) => ({
          film_id: f.id,
          field: "receiver",
          season: game.season,
          label: "#12",
          expected: null,
          player_id: id,
        })),
      },
      failOnStatusCode: true,
    });
    [p1, p2, p3] = await films();
  }
  assert.equal(p1.player_links.receiver, p2.player_links.receiver);
  const url = base + "/sessions/" + game.id;
  const report = page.locator(".driveReports");
  const tab = (label) => button(report, label).click();
  const open = async () => {
    await page.goto(url + "?view=stats");
    await report.locator("summary").click();
    await button(report, "Drive chart").waitFor();
  };
  const edit = report.locator(".driveEditor");
  const endpoint = api + "/api/games/" + game.id + "/possessions";
  const unavailable = (route) =>
    route.fulfill({ status: 503, json: { detail: "Unavailable" } });
  await page.route(endpoint, unavailable);
  await open();
  await report.getByText(/Could not load possessions/).waitFor();
  await page.unroute(endpoint, unavailable);
  await tab("Refresh");
  await tab("Targets and catches");
  await button(report, "Catches · 1").waitFor();
  await button(report, "Documented targets · 0").waitFor();
  await report.getByText(/Wing.*0 \/ 0 · Unavailable/).waitFor();
  await tab("Log a possession");
  const fill = (label, value) =>
    edit.getByLabel(label, { exact: true }).fill(value);
  const save = async (label) => {
    const reply = page.waitForResponse(
      (r) => r.request().method() === "PUT" && r.url().endsWith("/possessions"),
    );
    await tab(label);
    const response = await reply;
    assert.equal(response.status(), 200, await response.text());
    await report.getByText("Changes saved.").waitFor();
  };
  await fill("Red zone distance", "10");
  await fill("Drive label", "A");
  await fill("Distance to goal", "20");
  await fill("Gain", "0.5");
  assert.ok(await button(edit, "Save play").isDisabled());
  await fill("Gain", "12");
  await report.locator("summary").click();
  await edit.waitFor({ state: "hidden" });
  await report.locator("summary").click();
  await edit.waitFor();
  assert.equal(
    await edit.getByLabel("Gain", { exact: true }).inputValue(),
    "12",
  );
  await edit
    .getByRole("checkbox", { name: /^Confirmed intended receiver/ })
    .check();
  await button(page, "Review sample").click();
  await watch(page, p1.id);
  await page.goBack();
  await edit.waitFor();
  assert.equal(await edit.getByLabel("Drive label").inputValue(), "A");
  assert.equal(
    await edit.getByLabel("Gain", { exact: true }).inputValue(),
    "12",
  );
  assert.ok(
    await edit
      .getByRole("checkbox", { name: /^Confirmed intended receiver/ })
      .isChecked(),
  );
  // Recover a lost response after the server committed this exact revision.
  const before = (await get(page, "/api/games/" + game.id + "/possessions"))
    .revision;
  const loseReceipt = async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    const saved = await route.fetch();
    assert.equal(saved.status(), 200, await saved.text());
    await unavailable(route);
  };
  await page.route(endpoint, loseReceipt);
  await tab("Save and next");
  await report.getByText(/Could not confirm changes/).waitFor();
  await page.unroute(endpoint, loseReceipt);
  assert.equal(await edit.getByLabel("Drive label").inputValue(), "A");
  await save("Save and next");
  assert.equal(
    (await get(page, "/api/games/" + game.id + "/possessions")).revision,
    before + 1,
  );
  await tab("Same drive · A");
  await fill("Distance to goal", "8");
  await fill("Gain", "0");
  await edit
    .getByRole("checkbox", { name: /^Confirmed intended receiver/ })
    .check();
  await save("Save and next");
  await tab("Same drive · A");
  await fill("Distance to goal", "8");
  await fill("Gain", "-1");
  await fill("Drive outcome", "Stopped");
  await save("Save play");
  await tab("Drive chart");
  await report.getByText("A · Incomplete").waitFor();
  await tab("Empty red zone drives · 10");
  await report.getByText("No matching drives.").waitFor();
  await tab("Log a possession");
  await combo(edit, "Source clip").selectOption(p3.id);
  await fill("Final points", "0");
  await save("Save play");
  await tab("Drive chart");
  await report.getByText(/Reached the red zone/).waitFor();
  await report.getByText(/Gain 11 · Final points 0/).waitFor();
  await tab("Review sample · 3");
  await watch(page, p1.id);
  await button(page, "Next play").click();
  await watch(page, p2.id);
  await button(page, "Next play").click();
  await watch(page, p3.id);
  await page.goBack();
  await report.getByText(/Reached the red zone/).waitFor();
  await tab("Targets and catches");
  await report.getByText(/Wing.*1 \/ 2 · 50%/).waitFor();
  await button(report, "Catches · 1").waitFor();
  await button(report, "Drops · 1").waitFor();
  await button(report, "Documented targets · 2").waitFor();
  const ready = page.waitForEvent("download");
  await tab("Report CSV");
  const rows = fs
    .readFileSync(await (await ready).path(), "utf8")
    .split("\r\n");
  assert.equal(rows.length, 4);
  assert.match(
    rows.find((row) => row.includes(p1.id)),
    /"true","true","false","false"$/,
  );
  assert.match(
    rows.find((row) => row.includes(p2.id)),
    /"false","true","true","false"$/,
  );
  assert.match(
    rows.find((row) => row.includes(p3.id)),
    /"false","false","false","true"$/,
  );
  if (process.env.STUDIO_SCREENSHOTS)
    await report.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/receivers.png",
    });
  await tab("Next play report");
  await combo(report, "Event value").selectOption({ label: "Catch" });
  await tab("Immediate successors · 1");
  await watch(page, p2.id);
  await page.goBack();
  // Remove the intervening source clip only from the sample. P3 cannot become P1's successor.
  await page.request.patch(api + "/api/films/" + p3.id, {
    headers,
    data: { formation: "Trips" },
    failOnStatusCode: true,
  });
  await page.request.patch(api + "/api/films/" + p2.id, {
    headers,
    data: { formation: "Bunch" },
    failOnStatusCode: true,
  });
  await page.goto(url + "?play=" + p1.id);
  const region = page.locator(".sessionClipFilters");
  const toggle = region.locator(".libraryFilterToggle");
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
  await region.getByRole("tab", { name: /^Offense/ }).click();
  await combo(region, "Formation").fill("Trips");
  await button(page, "Stats").click();
  await button(page, "Current selection · 2").click();
  await report.locator("summary").click();
  await tab("Next play report");
  await combo(report, "Event value").selectOption({ label: "Catch" });
  await button(report, "Next clip hidden · 1").waitFor();
  assert.ok(await button(report, "Immediate successors · 0").isDisabled());
  await tab("Drive chart");
  await report.getByText("A · Partial selection").waitFor();
  await page.request.patch(api + "/api/films/" + p2.id, {
    headers,
    data: { formation: p2.formation },
    failOnStatusCode: true,
  });
  await page.request.patch(api + "/api/films/" + p3.id, {
    headers,
    data: { formation: p3.formation },
    failOnStatusCode: true,
  });
  await open();
  await tab("Next play report");
  await combo(report, "Event value").selectOption({ label: "Drop" });
  await tab("Immediate successors · 1");
  await watch(page, p3.id);
  await page.goBack();
  await tab("Log a possession");
  await combo(edit, "Source clip").selectOption(p3.id);
  await fill("Drive label", "B");
  await save("Save play");
  await tab("Next play report");
  await button(report, "Boundary or missing possession · 1").waitFor();
  assert.ok(await button(report, "Immediate successors · 0").isDisabled());
  // Excluded attempts should not add a target even if a player was previously linked.
  await tab("Targets and catches");
  await button(report, "Documented targets · 2").waitFor();
  const patch = (data) =>
    page.request.patch(api + "/api/films/" + p2.id, {
      headers,
      data,
      failOnStatusCode: true,
    });
  for (const result of ["Sack", "Run", "Spike", "Throwaway"]) {
    await patch({ result, pass_outcome: null });
    await open();
    await tab("Targets and catches");
    await button(report, "Documented targets · 1").waitFor();
    await button(report, "Ineligible plays · 2").waitFor();
  }
  await patch({ result: "Drop", scout: { unit: "D" } });
  await open();
  await tab("Targets and catches");
  await button(report, "Ineligible plays · 2").waitFor();
  await patch({ scout: { unit: "O" } });
  await open();
  await tab("Targets and catches");
  await button(report, "Documented targets · 1").waitFor();
  await report
    .locator(".metricBreakdown")
    .getByRole("button", { name: "Target not confirmed · 1", exact: true })
    .waitFor();
  await page.setViewportSize({ width: 320, height: 680 });
  await page.getByLabel("Language").selectOption("de");
  await button(report, "Bestätigte Ziele · 1").waitFor();
  assert.ok(await fits(page));
  if (process.env.STUDIO_SCREENSHOTS)
    await report.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/receiver-phone.png",
    });
  await page.getByLabel("Sprache").selectOption("en");
  await page.request.patch(api + "/api/films/" + p3.id, {
    headers,
    data: { result: "Catch" },
    failOnStatusCode: true,
  });
  await open();
  await tab("Targets and catches");
  await button(report, "Unknown receiver · 1").waitFor();
  await tab("Unassigned catches · 1");
  await watch(page, p3.id);
  // A second coach changes the source after the room loaded but before
  // the first coach opens the possession editor. Old evidence must not be used.
  const second = await login(browser, "flag");
  await page.goto(url + "?view=stats");
  await report.locator("summary").waitFor();
  const revise = (result) =>
    second.request.patch(api + "/api/films/" + p1.id, {
      headers,
      data: { result, pass_outcome: null },
      failOnStatusCode: true,
    });
  await revise("Drop");
  await report.locator("summary").click();
  await report.getByText(/The session changed/).waitFor();
  assert.equal(await button(report, "Report CSV").count(), 0);
  await tab("Refresh");
  await tab("Log a possession");
  await edit
    .getByRole("checkbox", { name: /^Confirmed intended receiver.*Drop/ })
    .check();
  await save("Save play");
  await tab("Targets and catches");
  await report.getByText(/Wing.*0 \/ 1 · 0%/).waitFor();
  await button(report, "Drops · 1").waitFor();
  await revise("Catch");
  await second.close();
  await page.close();
  // The rally team uses its own event values and never needs a field position.
  const rally = await login(browser, "coach", true);
  const session = (await get(rally, "/api/games")).find(
    (g) => g.title === "coach",
  );
  const plays = (await get(rally, "/api/films"))
    .filter((f) => f.game_id === session.id)
    .sort((a, b) => a.position - b.position);
  const genericHeaders = { Origin: base };
  if (!(await get(rally, "/api/fields")).some((f) => f.label === "Drill")) {
    const drill = await (
      await rally.request.post(api + "/api/fields", {
        headers: genericHeaders,
        data: { label: "Drill", kind: "choice", options: ["Serve", "Return"] },
        failOnStatusCode: true,
      })
    ).json();
    await rally.request.put(api + "/api/templates", {
      headers: genericHeaders,
      data: { revision: 0, football: false },
      failOnStatusCode: true,
    });
    for (const [i, f] of plays.entries())
      await rally.request.patch(api + "/api/films/" + f.id, {
        headers: genericHeaders,
        data: { custom_fields: { [drill.id]: drill.options[i % 2].id } },
        failOnStatusCode: true,
      });
  }
  await rally.goto(base + "/sessions/" + session.id + "?view=stats");
  const panel = rally.locator(".driveReports");
  await panel.getByText("Possessions and sequences").tap();
  await button(panel, "Log a possession").tap();
  assert.equal(await button(panel, "Targets and catches").count(), 0);
  assert.equal(await button(panel, "Drive chart").count(), 0);
  assert.equal(await panel.getByLabel("Distance to goal").count(), 0);
  await panel.getByLabel("Possession label").fill("Rotation 1");
  await button(panel, "Save and next").tap();
  await button(panel, "Same possession · Rotation 1").tap();
  await button(panel, "Save").tap();
  await button(panel, "Next play report").tap();
  await combo(panel, "Event field").selectOption({ label: "Drill" });
  await combo(panel, "Event value").selectOption({ label: "Serve" });
  assert.ok(await fits(rally));
  await button(panel, "Immediate successors · 1").tap();
  await watch(rally, plays[1].id);
  await rally.close();
  console.log(
    "PASS drives, red zone, zero vs missing score, ordered replay, documented receiver rate, gaps, boundaries and sequence membership",
  );
};
