const assert = require("node:assert/strict");
module.exports = async function roster(
  browser,
  { api, base, login, get, button, combo, save, fits },
) {
  const host = await login(browser, "flag");
  const s1 = (await get(host, "/api/games")).find((g) => g.title === "flag");
  const [p1, p2] = (await get(host, "/api/films"))
    .filter((f) => f.game_id === s1.id)
    .sort((a, b) => a.position - b.position);
  const clip = (id) =>
    get(host, "/api/films").then((rows) => rows.find((f) => f.id === id));
  assert.equal(p1.scout.receiver, "#12");
  const headers = { Origin: base };
  const patch = async (id, data) =>
    (
      await host.request.patch(api + "/api/films/" + id, {
        headers,
        data,
        failOnStatusCode: true,
      })
    ).json();
  await patch(p2.id, { scout: { receiver: "#12" } });
  const check = host.locator(".rosterDialog");
  const directory = () => get(host, "/api/roster");
  await host.route(
    api + "/api/roster",
    (route) => route.fulfill({ status: 503, json: { detail: "Unavailable" } }),
    { times: 1 },
  );
  await host.goto(base);
  await button(host, "Season roster").click();
  await button(check, "Retry").click();
  await combo(check, "Season").selectOption("2026");
  const make = async (name, position) => {
    await button(check, "New player").click();
    await check.getByLabel("Name", { exact: true }).fill(name);
    await check.getByLabel("Jersey number").fill("12");
    await check.getByLabel("Position").fill(position);
    await button(check, "Save").click();
    await check.locator("li").filter({ hasText: position }).waitFor();
  };
  await make("Riley", "Wing");
  await make("Riley", "Center");
  await button(check, "New player").click();
  await check.getByLabel("Name", { exact: true }).fill("Draft");
  await host.keyboard.press("Escape");
  await button(check, "Discard").waitFor();
  await host.keyboard.press("Escape");
  assert.equal(
    await check.getByLabel("Name", { exact: true }).inputValue(),
    "Draft",
  );
  await button(check, "Cancel").click();
  await button(check, "Discard").click();
  const people = await directory();
  const r = people.find((p) => p.position === "Wing");
  assert.ok(r.id);
  assert.notEqual(people.find((p) => p.position === "Center").id, r.id);
  assert.equal((await clip(p1.id)).player_links.receiver, undefined);
  await button(check, "Match old entries").click();
  await combo(check, "Participant field").selectOption("receiver");
  await check.getByLabel("Original label").fill("#12");
  await combo(check, "Link to player").selectOption(r.id);
  const ambiguous = check.getByRole("checkbox");
  assert.equal(await ambiguous.count(), 2);
  const pending = check
    .locator("li")
    .filter({ hasText: p1.id.slice(0, 8) })
    .getByRole("checkbox");
  assert.equal(await pending.count(), 1);
  assert.ok(!(await pending.isChecked()));
  await check
    .locator("li")
    .filter({ hasText: p1.id.slice(0, 8) })
    .getByRole("button", { name: /Preview/ })
    .click();
  await host.waitForFunction((id) => {
    const node = document.querySelector(".rosterDialog video");
    return node?.currentSrc.includes(id) && node.readyState >= 2;
  }, p1.id);
  await pending.check();
  await host.route(
    api + "/api/roster/match",
    async (route) => {
      assert.ok((await route.fetch()).ok());
      await route.abort();
    },
    { times: 1 },
  );
  await button(check, "Confirm links · 1").click();
  await check.getByRole("alert").waitFor();
  assert.ok(await pending.isChecked());
  await button(check, "Confirm links · 1").click();
  await check.getByText("Linked clips · 1").waitFor();
  const linked = await clip(p1.id);
  assert.equal(linked.player_links.receiver, r.id);
  assert.equal(linked.scout.receiver, "#12");
  assert.equal((await clip(p2.id)).player_links.receiver, undefined);
  await button(check, "Undo links · 1").click();
  await check.getByText("Links removed · 1").waitFor();
  assert.equal((await clip(p1.id)).player_links.receiver, undefined);
  assert.equal((await clip(p1.id)).scout.receiver, "#12");
  await pending.check();
  await button(check, "Confirm links · 1").click();
  await check.getByText("Linked clips · 1").waitFor();
  await button(check, "Back to roster").click();
  await button(
    check.locator("li").filter({ hasText: "Wing" }),
    "Add season",
  ).click();
  await check.getByLabel("Season", { exact: true }).fill("2027");
  await check.getByLabel("Jersey number").fill("31");
  await button(check, "Save").click();
  await check.locator("li").filter({ hasText: "#31" }).waitFor();
  assert.deepEqual(
    (await directory())
      .filter((p) => p.id === r.id)
      .map((p) => p.number)
      .sort(),
    ["12", "31"],
  );
  await button(check, "Close").click();
  const form = host.locator(".playMetadata");
  await host.goto(
    base + "/sessions/" + s1.id + "?play=" + p2.id + "&view=data",
  );
  await form.getByRole("tab", { name: "Offense" }).click();
  await button(form, "Choose player · Receiver").click();
  // Another editor changes the receiver after the roster opens.
  await check.locator("li").filter({ hasText: "Wing" }).waitFor();
  await patch(p2.id, { scout: { receiver: "#99" } });
  const conflict = host.waitForResponse(
    (r) =>
      r.request().method() === "PATCH" &&
      r.url() === api + "/api/films/" + p2.id,
  );
  await button(
    check.locator("li").filter({ hasText: "Wing" }),
    "Select",
  ).click();
  assert.equal((await conflict).status(), 409);
  assert.equal((await clip(p2.id)).player_links.receiver, undefined);
  await button(form, "Reload participant fields").click();
  await host.waitForFunction(() =>
    Array.from(document.querySelectorAll(".playMetadata input")).some(
      (input) => input.value === "#99",
    ),
  );
  await save(host, p2.id, () => combo(form, "Receiver").fill("#12"));
  await button(form, "Choose player · Receiver").click();
  await check.getByRole("searchbox").fill("12");
  await check.locator("li").nth(1).waitFor();
  assert.equal(await check.locator("li").count(), 2);
  if (process.env.STUDIO_SCREENSHOTS)
    await host.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/player-choices.png",
    });
  const added = await save(host, p2.id, () =>
    button(check.locator("li").filter({ hasText: "Wing" }), "Select").click(),
  );
  assert.equal(added.player_links.receiver, r.id);
  assert.equal(added.scout.receiver, "#12");
  await host.reload();
  await form.getByRole("tab", { name: "Offense" }).click();
  await button(form, "Choose player · Receiver")
    .filter({ hasText: "Wing" })
    .waitFor();
  // Editing a participant as plain text must drop only that explicit link.
  const plain = await save(host, p2.id, () =>
    combo(form, "Receiver").fill("#12?"),
  );
  assert.equal(plain.player_links.receiver, undefined);
  assert.equal(plain.scout.receiver, "#12?");
  await button(form, "Choose player · Receiver").click();
  const restored = await save(host, p2.id, () =>
    button(check.locator("li").filter({ hasText: "Wing" }), "Select").click(),
  );
  assert.equal(restored.player_links.receiver, r.id);
  assert.equal(restored.result, "Drop");
  assert.equal((await clip(p1.id)).player_links.receiver, r.id);
  assert.equal((await clip(p1.id)).scout.receiver, "#12");
  // Verify quick-add on a catch with no existing roster identity.
  const extra = (await get(host, "/api/films")).find(
    (f) => f.game_id !== s1.id,
  );
  await patch(extra.id, { result: "Catch", scout: { unit: "O" } });
  await host.goto(
    base + "/sessions/" + extra.game_id + "?play=" + extra.id + "&view=data",
  );
  await form.getByRole("tab", { name: "Offense" }).click();
  await button(form, "Choose player · Receiver").click();
  await button(check, "New player").click();
  await check.getByLabel("Name", { exact: true }).fill("Guest");
  const caught = await save(host, extra.id, () =>
    button(check, "Save and select").click(),
  );
  assert.equal(caught.result, "Catch");
  assert.equal(caught.scout.receiver, "Guest");
  assert.equal(
    caught.player_links.receiver,
    (await directory()).find((p) => p.name === "Guest").id,
  );
  await button(form, "Choose player · Receiver").click();
  await save(host, extra.id, () =>
    button(check.locator("li").filter({ hasText: "Wing" }), "Select").click(),
  );
  await button(form, "Choose player · Receiver")
    .filter({ hasText: "#12" })
    .waitFor();
  await button(host, "Edit session details").first().click();
  const edit = host.getByRole("dialog", { name: "Edit session" });
  await combo(edit, "Season").fill("2027");
  await combo(edit, "Season").blur();
  await button(edit, "Save session").click();
  await edit.waitFor({ state: "detached" });
  await button(form, "Choose player · Receiver")
    .filter({ hasText: "Roster" })
    .waitFor();
  assert.equal((await clip(extra.id)).player_links.receiver, undefined);
  assert.equal((await clip(extra.id)).scout.receiver, "Guest");
  await host.goto(base + "/?view=clips");
  const download = host.waitForEvent("download");
  await button(host, "Export clips as CSV").click();
  const csv = require("node:fs")
    .readFileSync(await (await download).path(), "utf8")
    .split("\r\n");
  assert.ok(csv[0].includes('"player_id.receiver"'));
  const legacy = csv.find((line) => line.includes(p1.id));
  assert.ok(legacy.includes('"#12"') && legacy.includes(r.id));
  await host.close();
  const visitor = await login(browser, "coach", true);

  const fields = await get(visitor, "/api/fields");
  const player =
    fields.find((field) => field.kind === "participant") ??
    (await (
      await visitor.request.post(api + "/api/fields", {
        headers,
        data: { label: "Server", kind: "participant", options: [] },
        failOnStatusCode: true,
      })
    ).json());
  assert.ok(player);
  const q = (await get(visitor, "/api/films")).find(
    (f) => !f.custom_fields[player.id],
  );
  assert.ok(q);
  await visitor.goto(
    base + "/sessions/" + q.game_id + "?play=" + q.id + "&view=data",
  );
  const roster = visitor.locator(".rosterDialog");
  await button(visitor, "Choose player · " + player.label).tap();
  await button(roster, "New player").tap();
  await roster.getByLabel("Jersey number").fill("27");
  await visitor.route(
    api + "/api/roster/*",
    (route) => route.fulfill({ status: 503, json: { detail: "Unavailable" } }),
    { times: 1 },
  );
  await button(roster, "Save and select").tap();
  await roster.getByRole("alert").waitFor();
  assert.equal(await roster.getByLabel("Jersey number").inputValue(), "27");
  assert.ok(await fits(visitor));
  if (process.env.STUDIO_SCREENSHOTS)
    await visitor.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/guest.png",
    });
  const tagged = await save(visitor, q.id, () =>
    button(roster, "Save and select").tap(),
  );
  const guest = (await get(visitor, "/api/roster")).find(
    (p) => p.number === "27",
  );
  assert.equal(guest.name, "");
  assert.equal(tagged.custom_fields[player.id], "#27");
  assert.equal(tagged.player_links["custom:" + player.id], guest.id);
  assert.ok(!(await get(visitor, "/api/roster")).some((p) => p.id === r.id));
  await visitor.evaluate(() => localStorage.setItem("filmhub-locale", "de"));
  await visitor.setViewportSize({ width: 320, height: 680 });
  await visitor.reload();
  const choose = visitor
    .getByRole("button", { name: /^Spieler auswählen/ })
    .filter({ hasText: "#27" });
  await choose.focus();
  await visitor.keyboard.press("Enter");
  await roster.getByRole("searchbox").fill("27");
  assert.ok(await fits(visitor));
  // Escape in a nonempty native search input clears the search first.
  await roster.getByRole("button", { name: "Schließen" }).focus();
  await visitor.keyboard.press("Escape");
  await roster.waitFor({ state: "detached" });
  assert.ok(await choose.evaluate((el) => document.activeElement === el));
  await visitor.close();
  console.log(
    "PASS explicit roster choice, duplicate numbers, historical raw text preserved, season change, subset undo and mobile guest",
  );
};
