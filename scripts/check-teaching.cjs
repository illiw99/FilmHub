const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
module.exports = async function teaching(
  browser,
  { api, base, login, get, button, combo, watch, fits },
) {
  const page = await login(browser, "flag");
  const films = await get(page, "/api/films");
  const games = await get(page, "/api/games");
  const original = films.map(({ id, game_id, position }) => [
    id,
    game_id,
    position,
  ]);
  const [s1, s2, s3] = ["flag", "District week", "Tournament"].map((title) =>
    games.find((g) => g.title === title),
  );
  const [p1, p2, p3] = films.filter((f) => f.game_id === s1.id);
  const a = films.find((f) => f.game_id === s2.id),
    b = films.find((f) => f.game_id === s3.id);
  const catalog = () => get(page, "/api/teaching");
  const lesson = async () =>
    (await catalog()).find((row) => row.name === "Reads");
  const dialog = page.locator("dialog.teaching");
  const refocus = async () => {
    const checked = page.waitForResponse(
      (r) =>
        r.url() === api + "/api/teaching" && r.request().method() === "GET",
    );
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await checked;
    await page.locator('dialog.teaching[aria-busy="false"]').waitFor();
  };
  const close = async () => {
    await button(dialog, "Close").click();
    await dialog.waitFor({ state: "detached" });
  };
  const save = async (name) => {
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().startsWith(api + "/api/teaching/"),
    );
    await button(dialog, name).click();
    const res = await response;
    assert.ok(res.ok(), await res.text());
    await dialog
      .getByRole("status")
      .filter({ hasText: /Added|Changes saved/ })
      .waitFor();
    return res.json();
  };
  await page.goto(base + "/sessions/" + s1.id + "?view=stats");
  await button(page, "Add to playlist · Trips").click();
  await dialog.getByLabel("Playlist name").fill("Reads");
  const initial = await save("Add 2 clips");
  assert.deepEqual(
    initial.items.map((i) => i.source),
    [p1.id, p2.id],
  );
  await close();
  assert.ok(
    await button(page, "Add to playlist · Trips").evaluate(
      (el) => el === document.activeElement,
    ),
  );
  await page.goto(base + "/sessions/" + s1.id + "?play=" + p1.id);
  await watch(page, p1.id);
  await page.locator("video").evaluate((v) => (v.currentTime = 2));
  await button(page, "Add to playlist").click();
  await combo(dialog, "Playlist").selectOption(initial.id);
  // Drop only the response, after the server persisted the occurrence.
  await page.route(
    api + "/api/teaching/" + initial.id,
    async (route) => {
      assert.ok((await route.fetch()).ok());
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await button(dialog, "Add 1 clip").click();
  await dialog.getByRole("alert").waitFor();
  await button(dialog, "Retry").click();
  await dialog.getByRole("status").filter({ hasText: /Added/ }).waitFor();
  assert.equal((await lesson()).items.length, 3);
  await close();
  await watch(page, p1.id);
  assert.ok(
    Math.abs((await page.locator("video").evaluate((v) => v.currentTime)) - 2) <
      0.1,
  );
  await page.goto(base + "/?view=breakdown");
  for (const id of [a.id, b.id, p3.id])
    await page.locator('.scoutSheet [data-pick="' + id + '"]').click();
  await button(page, "Add selected to playlist").click();
  await combo(dialog, "Playlist").selectOption(initial.id);
  const six = await save("Add 3 clips");
  await close();
  assert.equal(new Set(six.items.map((i) => i.id)).size, 6);
  assert.deepEqual(
    six.items.slice(0, 3).map((i) => i.source),
    [p1.id, p2.id, p1.id],
  );
  assert.deepEqual(
    new Set(six.items.slice(3).map((i) => i.source)),
    new Set([a.id, b.id, p3.id]),
  );
  await page.goto(base);
  await button(page, "Playlists and collections").click();
  await combo(dialog, "Playlist").selectOption(initial.id);
  const order = six.items.map((i) => i.id);
  [order[4], order[5]] = [order[5], order[4]];
  await save("Move earlier · 6");
  await page.reload();
  await button(page, "Playlists and collections").click();
  await combo(dialog, "Playlist").selectOption(initial.id);
  assert.deepEqual(
    (await lesson()).items.map((i) => i.id),
    order,
  );
  await dialog
    .locator(".teachingItems li")
    .nth(2)
    .getByRole("button")
    .first()
    .click();
  await watch(page, p1.id);
  await dialog.locator("video").evaluate((v) => (v.currentTime = 3));
  await button(dialog, "Original sequence").click();
  assert.ok(await button(dialog, "Previous source clip").isDisabled());
  await button(dialog, "Next source clip").click();
  await watch(page, p2.id);
  await dialog.locator("video").evaluate((v) => (v.currentTime = 1));
  await refocus();
  await watch(page, p2.id);
  assert.ok(
    Math.abs(
      (await dialog.locator("video").evaluate((v) => v.currentTime)) - 1,
    ) < 0.1,
  );
  await button(dialog, "Return to playlist").click();
  await watch(page, p1.id);
  assert.equal(
    await dialog
      .locator(".teachingItems [aria-current=true]")
      .getAttribute("data-item"),
    order[2],
  );
  assert.ok(
    Math.abs(
      (await dialog.locator("video").evaluate((v) => v.currentTime)) - 3,
    ) < 0.1,
  );
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/lesson.png",
    });
  await page.setViewportSize({ width: 375, height: 812 });
  assert.ok(await fits(page));
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  for (const theme of ["dark", "light"]) {
    const palette = await dialog.evaluate((el, theme) => {
      document.documentElement.dataset.theme = theme;
      const sample = el.querySelector("header button");
      const css = getComputedStyle(sample);
      return [css.color, css.backgroundColor, getComputedStyle(el).color];
    }, theme);
    assert.equal(palette[0], palette[2]);
    assert.notEqual(palette[0], palette[1]);
  }
  if (process.env.STUDIO_SCREENSHOTS)
    await page.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/lesson-mobile.png",
    });
  await button(dialog, "Collections").click();
  for (const name of ["Week one", "Summer cup"]) {
    await combo(dialog, "Collection").selectOption("");
    await dialog.getByLabel("Collection name").fill(name);
    await save("Create");
    await combo(dialog, "Source session").selectOption(s1.id);
    const stored = await save("Add session");
    assert.equal(stored.items[0].source, s1.id);
    assert.equal(
      await combo(dialog, "Source session")
        .locator('option[value="' + s1.id + '"]')
        .count(),
      0,
    );
  }
  const grouped = (await catalog()).filter((b) => b.kind === "collection");
  assert.equal(
    grouped.filter((row) => row.items.some((i) => i.source === s1.id)).length,
    2,
  );
  const empty = await save("Remove item · 1");
  assert.equal(empty.items.length, 0);
  await button(dialog, "Delete collection").click();
  await button(dialog, "Remove list").click();
  await combo(dialog, "Collection")
    .locator("option:checked")
    .filter({ hasText: "Week one" })
    .waitFor({ state: "attached" });
  await dialog.locator(".teachingItems .itemLabel").first().click();
  await watch(page, p1.id);
  await button(page, "Stats").click();
  await page
    .getByRole("button", { name: /Formations \/ motions: Trips, 2 clips/ })
    .waitFor();
  assert.deepEqual(
    (await get(page, "/api/films")).map(({ id, game_id, position }) => [
      id,
      game_id,
      position,
    ]),
    original,
  );
  const coach = await login(browser, "coach", true);
  await coach.goto(base + "/?view=clips");
  await button(coach, "Add to playlist").tap();
  const popup = coach.locator("dialog.teaching");
  await popup.getByLabel("Playlist name").fill("Rally lesson");
  await button(popup, "Add 1 clip").tap();
  await popup.getByText("Added 1 · Rally lesson").waitFor();
  await button(popup, "Close").tap();
  assert.equal((await get(coach, "/api/teaching")).length, 1);
  await coach.locator(".teamTrigger").tap();
  await coach.locator("button.teamChoice:not([aria-current])").tap();
  await button(coach, "Playlists and collections").waitFor();
  await coach.getByLabel("Language").selectOption("de");
  await button(coach, "Wiedergabelisten und Sammlungen").tap();
  await popup.locator(".teachingItems li").nth(5).waitFor();
  await watch(coach, p1.id);
  assert.equal(await popup.locator(".teachingOrder").count(), 0);
  assert.equal(await popup.getByText("Rally lesson").count(), 0);
  assert.ok(await popup.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await button(popup, "Nächster Eintrag").tap();
  await watch(coach, p2.id);
  await coach.close();
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto(base);
  const manager = await login(browser, "manager");
  const me = await get(manager, "/api/me");
  const headers = { Origin: base, "X-Filmhub-Team": me.team_id };
  // Another coach commits the same name after we opened the picker.
  await button(page, "Playlists and collections").click();
  await combo(dialog, "Playlist").selectOption("");
  await dialog.getByLabel("Playlist name").fill("TRAINING  SERIES");
  const long = {
    id: randomUUID(),
    revision: 0,
    name: "Training series",
    kind: "playlist",
    items: Array.from({ length: 32 }, (_, i) => ({
      id: randomUUID(),
      source: i % 2 ? p2.id : p1.id,
    })),
  };
  await manager.request.put(api + "/api/teaching/" + long.id, {
    data: long,
    headers,
    failOnStatusCode: true,
  });
  await button(dialog, "Create").click();
  await dialog.getByText("Choose a different name.").waitFor();
  assert.equal(
    await dialog.getByLabel("Playlist name").inputValue(),
    "TRAINING  SERIES",
  );
  assert.ok(await button(dialog, "Create").isDisabled());
  await close();
  await button(page, "Playlists and collections").click();
  await combo(dialog, "Playlist").selectOption(long.id);
  const advance = button(dialog, "Next item");
  await advance.focus();
  const playerTop = () =>
    dialog
      .locator(".lessonReview")
      .evaluate((el) => el.getBoundingClientRect().top);
  const top = await playerTop();
  for (let i = 0; i < 17; i++) await page.keyboard.press("Enter");
  await dialog
    .locator('[aria-current=true][data-item="' + long.items[17].id + '"]')
    .waitFor();
  assert.ok(
    await dialog.locator(".teachingItems").evaluate((list) => {
      const selected = list
        .querySelector('[aria-current="true"]')
        .closest("li")
        .getBoundingClientRect();
      const bounds = list.getBoundingClientRect();
      return (
        list.scrollTop > 0 &&
        selected.top >= bounds.top - 1 &&
        selected.bottom <= bounds.bottom + 1
      );
    }),
  );
  assert.ok(Math.abs((await playerTop()) - top) < 1);
  assert.ok(await advance.evaluate((el) => el === document.activeElement));
  await button(dialog, "Delete playlist").click();
  await button(dialog, "Remove list").click();
  await combo(dialog, "Playlist")
    .locator("option:checked")
    .filter({ hasText: "Reads" })
    .waitFor({ state: "attached" });
  // A stale tab must drop a cached stream, its label and source picker entry.
  const { id, title, season, week, played_on } = s2;
  const trash = () =>
    manager.request.post(api + "/api/games/" + id + "/trash", {
      data: { id, title, season, week, played_on, film_ids: [a.id] },
      headers,
      failOnStatusCode: true,
    });
  const restore = async () => {
    const { deleted_at } = (await get(manager, "/api/games/trash")).find(
      (g) => g.id === id,
    );
    await manager.request.post(api + "/api/games/" + id + "/restore", {
      data: { deleted_at },
      headers,
      failOnStatusCode: true,
    });
  };
  const occurrence = (await lesson()).items.find((i) => i.source === a.id);
  const placeholder = dialog.locator('[data-item="' + occurrence.id + '"]');
  const unavailable = async () => {
    await placeholder.filter({ hasText: /Source unavailable/ }).waitFor();
    assert.equal(await placeholder.getAttribute("aria-current"), "true");
    assert.equal(
      await dialog.locator(".lessonReview h3").innerText(),
      "Source unavailable",
    );
    assert.equal(await dialog.getByText(/District week/).count(), 0);
    assert.equal(
      await dialog
        .locator("option")
        .filter({ hasText: /District week/ })
        .count(),
      0,
    );
    assert.equal(await dialog.locator("video").count(), 0);
  };
  await placeholder.click();
  await watch(page, a.id);
  await button(dialog, "Rename").click();
  await dialog.getByLabel("Playlist name").fill("Unfinished rename");
  await combo(dialog, "Source clip").selectOption(a.id);
  await trash();
  await refocus();
  await unavailable();
  assert.equal(
    await dialog.getByLabel("Playlist name").inputValue(),
    "Unfinished rename",
  );
  assert.equal(await combo(dialog, "Source clip").inputValue(), "");
  assert.ok(await button(dialog, "Add clip").isDisabled());
  await button(dialog, "Cancel").click();
  await restore();
  await refocus();
  await watch(page, a.id);
  assert.equal(await placeholder.getAttribute("aria-current"), "true");
  // Disable HTTP caching and trigger a real media failure without first refocusing.
  const videoUrl = api + "/api/films/" + a.id + "/video";
  await page.route(videoUrl, (route) => route.continue());
  await dialog.locator(".teachingItems .itemLabel").first().click();
  await watch(page, p1.id);
  await trash();
  const missing = page.waitForResponse(
    (response) => response.url() === videoUrl && response.status() === 404,
  );
  await placeholder.click();
  await missing;
  await unavailable();
  await close();
  await button(page, "Playlists and collections").click();
  await placeholder.click();
  await unavailable();
  assert.equal(
    (await page.request.get(api + "/api/films/" + a.id + "/video")).status(),
    404,
  );
  await close();
  await restore();
  await manager.close();
  await page.reload();
  await button(page, "Playlists and collections").click();
  await placeholder.click();
  await watch(page, a.id);
  assert.equal(
    await dialog
      .locator(".teachingItems [aria-current=true]")
      .getAttribute("data-item"),
    occurrence.id,
  );
  await button(dialog, "Original sequence").click();
  assert.ok(await button(dialog, "Previous source clip").isDisabled());
  assert.ok(await button(dialog, "Next source clip").isDisabled());
  await page.route(
    api + "/api/teaching",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await refocus();
  await dialog.getByRole("alert").waitFor();
  assert.equal(
    await dialog.locator("video, .sourcePicker, .teachingItems").count(),
    0,
  );
  await button(dialog, "Refresh").click();
  await placeholder.click();
  await watch(page, a.id);
  await page.close();
  console.log(
    "PASS teaching occurrences, report and selected rows, interrupted retry, playback clocks, name conflict, long-list focus and open lesson access checks",
  );
};
