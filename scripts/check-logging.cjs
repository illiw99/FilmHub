const assert = require("node:assert/strict");
module.exports = async function logging(
  browser,
  { api, base, login, get, button, combo, save, fits },
) {
  const host = await login(browser, "flag");
  const game = (await get(host, "/api/games")).find(
    (g) => g.title === "flag",
  ).id;
  const list = async () =>
    (await get(host, "/api/films"))
      .filter((f) => f.game_id === game)
      .sort((a, b) => a.position - b.position);
  const [first, second, third] = await list();
  const workbook = base + "/sessions/" + game + "?view=breakdown";
  const tools = host.locator(".logTools");
  const start = async () => {
    await host.goto(workbook);
    await button(host, "Breakdown tools").click();
  };
  await start();
  await button(tools, "Copy fields").click();
  await combo(tools, "Copy from").selectOption(first.id);
  await tools.getByRole("checkbox", { name: /^Formation/ }).check();
  assert.ok(await button(tools, "Copy to next clip · 0").isDisabled());
  await combo(tools, "Copy from").selectOption(third.id);
  await tools.getByText("End of session").waitFor();
  await button(tools, "Close").click();
  const patch = (id, data) =>
    host.request.patch(api + "/api/films/" + id, {
      data,
      headers: { Origin: base },
      failOnStatusCode: true,
    });
  await patch(second.id, { formation: "" });
  // An outstanding clip draft must never overwrite a later bulk edit.
  const secondURL = api + "/api/films/" + second.id;
  await host.goto(
    base + "/sessions/" + game + "?play=" + second.id + "&view=data",
  );
  const logger = host.locator(".playMetadata");
  await logger.getByRole("tab", { name: "Offense" }).click();
  await host.route(secondURL, (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 503, json: { detail: "Temporary failure" } })
      : route.continue(),
  );
  await combo(logger, "Formation").fill("UnsavedFormation");
  await button(logger, "Retry").waitFor();
  await button(host, "Breakdown").click();
  await button(host, "Breakdown tools").click();
  await button(tools, "Copy fields").click();
  assert.ok(
    await tools.getByRole("checkbox", { name: /^Formation/ }).isDisabled(),
  );
  await button(tools, "Import breakdown").click();
  assert.ok(await tools.getByLabel("Table data").isDisabled());
  assert.equal((await list())[1].formation, "");
  await tools.getByRole("button", { name: /^Review unsaved/ }).click();
  await button(logger, "Retry").waitFor();
  await host.unroute(secondURL);
  const recovered = await save(host, second.id, () =>
    button(logger, "Retry").click(),
  );
  assert.equal(recovered.formation, "UnsavedFormation");
  await patch(second.id, { formation: "" });
  await start();
  await button(tools, "Copy fields").click();
  await combo(tools, "Copy from").selectOption(first.id);
  await tools.getByRole("checkbox", { name: /^Formation/ }).check();
  await button(tools, "Copy to next clip · 1").click();
  await tools.getByText(/Copied fields · 1/).waitFor();
  const after = (await list())[1];
  assert.deepEqual(after, { ...second, formation: first.formation });
  await button(tools, "Missing data").click();
  await tools.getByRole("checkbox", { name: "Motion", exact: true }).check();
  await tools.getByText(/Incomplete · 3 \/ 3/).waitFor();
  await tools.locator("ul li button").first().click();
  await host
    .locator(".playMetadata")
    .getByRole("tab", { name: "Offense" })
    .click();
  const tagged = await save(host, first.id, () =>
    combo(host.locator(".playMetadata"), "Motion").fill("Return"),
  );
  assert.equal(tagged.scout.motion, "Return");
  await start();
  await tools.getByText(/Incomplete · 2 \/ 3/).waitFor();
  await button(tools, "Close").click();
  // Exported IDs disambiguate two plays with identical titles.
  assert.equal(first.title, third.title);
  const send = async (text) => {
    await tools.getByLabel("Table data").fill("id,distance,comments\n" + text);
    await button(tools, "Map columns").click();
    await combo(tools, "2 · distance").selectOption("distance");
    await combo(tools, "3 · comments").selectOption("comment");
    await button(tools, "Preview changes").click();
  };
  await button(host, "Breakdown tools").click();
  await button(tools, "Import breakdown").click();
  const foreign = (await get(host, "/api/films")).find(
    (f) => f.game_id !== game,
  );
  const file = tools.getByLabel("Open a CSV or TSV file");
  await file.setInputFiles({
    name: "broken.csv",
    mimeType: "text/csv",
    buffer: Buffer.from([255, 0, 255]),
  });
  await tools.getByText("Choose a UTF-8 table up to 1 MB.").waitFor();
  await file.setInputFiles({
    name: "mapped.tsv",
    mimeType: "text/tab-separated-values",
    buffer: Buffer.from("id\tcomment\n" + first.id + '\t"first\nsecond"\n'),
  });
  await button(tools, "Map columns").click();
  await combo(tools, "2 · comment").selectOption("comment");
  await button(tools, "Preview changes").click();
  await tools.getByText(/Comment · .*first\s+second/).waitFor();
  await button(tools, "Cancel").click();
  assert.equal((await list())[0].comment, first.comment);
  await combo(tools, "Separator").selectOption(",");
  await send(
    first.id +
      ",11,Test\n" +
      first.id +
      ",12,Test\n" +
      foreign.id +
      ",3,Test\n" +
      third.id +
      ",bad,Test",
  );
  await tools.getByText("Invalid value · Distance").waitFor();
  assert.equal(await tools.getByText("Duplicate clip ID").count(), 2);
  assert.equal(await tools.getByText("No matching clip ID").count(), 1);
  assert.ok(await button(tools, "Confirm import · 0").isDisabled());
  const before = await list();
  const valid =
    first.id + ',12,"Near, far"\n' + third.id + ',0,"quoted ""pass"""';
  await send(valid);
  await tools
    .getByText(/Near, far/)
    .last()
    .waitFor();
  assert.ok(await button(tools, "Confirm import · 2").isDisabled());
  await button(tools, "Close").click();
  assert.deepEqual(await list(), before);
  await button(host, "Breakdown tools").click();
  await button(tools, "Import breakdown").click();
  await send(valid);
  await tools.getByLabel("Replace existing values shown above").check();
  await patch(third.id, { distance: 24 });
  await button(tools, "Confirm import · 2").click();
  await tools.getByText("Play changed. Preview again.").waitFor();
  const changed = await list();
  assert.deepEqual(changed[0], before[0]);
  assert.equal(changed[2].distance, 24);
  await button(tools, "Refresh").click();
  await button(tools, "Preview changes").click();
  await tools.getByText("Distance · 24 → 0").waitFor();
  await tools.getByLabel("Replace existing values shown above").check();
  if (process.env.STUDIO_SCREENSHOTS)
    await host.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/import.png",
    });
  const endpoint = api + "/api/games/" + game + "/breakdown";
  await host.route(
    endpoint,
    async (route) => {
      const response = await route.fetch();
      assert.ok(response.ok(), await response.text());
      await route.abort();
    },
    { times: 1 },
  );
  await button(tools, "Confirm import · 2").click();
  await tools.getByText(/Could not confirm changes/).waitFor();
  const once = await list();
  assert.equal(once[0].comment, "Near, far");
  assert.equal(once[2].distance, 0);
  assert.equal(once[2].comment, 'quoted "pass"');
  assert.deepEqual(once[1], before[1]);
  await button(tools, "Confirm import · 2").click();
  await tools.getByText("Updated clips · 2").waitFor();
  assert.deepEqual(await list(), once);
  await button(tools, "Close").click();
  await host.goto(
    base + "/sessions/" + game + "?play=" + second.id + "&view=data",
  );
  const pad = host.locator(".shortcutPad");
  await button(pad, "Shortcut pad").click();
  await combo(pad, "Key").selectOption("7");
  await combo(pad, "Field").selectOption("motion");
  await pad.getByLabel("Shortcut value").fill("Return");
  await button(pad, "Add shortcut").click();
  const action = pad.getByRole("button", { name: /Motion · Return/ });
  await action.waitFor();
  assert.ok(
    await combo(pad, "Key")
      .locator('option[value="7"]')
      .evaluate((node) => node.disabled),
  );
  await pad.getByLabel("Shortcut value").focus();
  await host.keyboard.press("7");
  assert.equal(await pad.getByLabel("Shortcut value").inputValue(), "7");
  assert.equal((await list())[1].scout.motion ?? "", "");
  await host.evaluate(() => document.activeElement.blur());
  const logged = await save(host, second.id, () => host.keyboard.press("7"));
  assert.equal(logged.scout.motion, "Return");
  await host.close();
  const mobile = await login(browser, "flag", true);
  await mobile.goto(
    base + "/sessions/" + game + "?play=" + third.id + "&view=data",
  );
  const area = mobile.locator(".shortcutPad");
  const applied = await save(mobile, third.id, () =>
    area.getByRole("button", { name: /Motion · Return/ }).tap(),
  );
  assert.equal(applied.scout.motion, "Return");
  await button(area, "Shortcut pad").tap();
  await button(area, "Reset shortcuts").tap();
  await area
    .getByRole("button", { name: /Motion · Return/ })
    .waitFor({ state: "detached" });
  assert.ok(await fits(mobile));
  await mobile.close();
  // Restore the arithmetic fixture for selection, reports and drives.
  const cleanup = await login(browser, "flag");
  for (const f of [first, second, third]) {
    const response = await cleanup.request.patch(api + "/api/films/" + f.id, {
      data: {
        distance: f.distance,
        formation: f.formation,
        comment: f.comment,
        scout: { motion: f.scout.motion ?? "" },
      },
      headers: { Origin: base },
    });
    assert.ok(response.ok());
  }
  await cleanup.close();
  const rally = await login(browser, "coach", true);
  const fields = await get(rally, "/api/fields");
  const headers = { Origin: base };
  const ensure = async (label, kind) =>
    fields.find((f) => f.label === label) ??
    (await (
      await rally.request.post(api + "/api/fields", {
        headers,
        data: { label, kind, options: [] },
        failOnStatusCode: true,
      })
    ).json());
  const tempo = await ensure("Tempo", "number"),
    ready = await ensure("Ready", "checkbox");
  const rallies = (await get(rally, "/api/games")).find(
    (item) => item.title === "coach",
  ).id;
  const ordered = (await get(rally, "/api/films"))
    .filter((f) => f.game_id === rallies)
    .sort((a, b) => a.position - b.position);
  const q = ordered[0];
  await rally.request.patch(api + "/api/films/" + q.id, {
    headers,
    data: { custom_fields: { [tempo.id]: 0, [ready.id]: false } },
    failOnStatusCode: true,
  });
  await rally.goto(base + "/sessions/" + rallies + "?view=breakdown");
  await rally.locator(".scoutSheet .pickSource").first().tap();
  await button(rally, "Breakdown tools").tap();
  const queue = rally.locator(".logTools");
  await button(queue, "Use selected rows · 1").tap();
  for (const label of ["Tempo", "Ready"])
    await queue.getByRole("checkbox", { name: label, exact: true }).check();
  await queue.getByText(/Incomplete · 0 \/ 1/).waitFor();
  await button(queue, "Whole session · " + ordered.length).tap();
  await queue.getByRole("listitem").first().waitFor();
  assert.ok(await fits(rally));
  if (fields.some((f) => f.label === "Drill"))
    assert.equal(
      await queue.getByRole("checkbox", { name: "Formation" }).count(),
      0,
    );
  if (process.env.STUDIO_SCREENSHOTS)
    await rally.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/missing.png",
    });
  await button(queue, "Close").tap();
  await rally.evaluate(() => localStorage.setItem("filmhub-locale", "de"));
  await rally.setViewportSize({ width: 320, height: 680 });
  await rally.reload();
  await button(rally, "Analysewerkzeuge").tap();
  assert.ok(await fits(rally));
  await button(queue, "Analyse importieren").tap();
  await queue.getByLabel("Tabellendaten").fill("id;Wert\n" + q.id + ";5");
  await combo(queue, "Trennzeichen").selectOption(";");
  await button(queue, "Spalten zuordnen").tap();
  await combo(queue, "2 · Wert").selectOption("custom:" + tempo.id);
  await button(queue, "Änderungen prüfen").tap();
  await queue.getByText(/Tempo · 0 → 5/).waitFor();
  assert.ok(await fits(rally));
  await button(queue, "Schließen").tap();
  await rally.close();
  console.log(
    "PASS selected copy, empty and filled, end of session, missing review and correction, import cancel and retry, keyboard focus and phone shortcuts",
  );
};
