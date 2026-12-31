const assert = require("node:assert/strict");
module.exports = async function presentation(
  browser,
  { api, base, login, get, button, combo, watch, fits },
) {
  const host = await login(browser, "flag");
  const audience = await login(browser, "flag");
  const blocked = await login(browser, "manager");
  const list = (await get(host, "/api/teaching")).find(
    (b) => b.name === "Reads",
  );
  assert.equal(list.items.length, 6);
  const [first, second, repeat] = list.items;
  assert.equal(first.source, repeat.source);
  const before = await get(host, "/api/films/" + first.source + "/drawings");
  await host.goto(base + "/?view=clips");
  await host.getByRole("tab", { name: "Sessions", exact: true }).click();
  await host.locator("#library-tab-games[aria-selected=true]").waitFor();
  await button(host, "Playlists and collections").click();
  const desk = host.locator("dialog.teaching:not(.meeting)");
  await combo(desk, "Playlist").selectOption(list.id);
  await button(desk, "Prepare lesson").click();
  const cue = desk.locator(".cueEditor");
  const secret = "Personal note ● don't reveal the switch";
  const cueUrl =
    api + "/api/teaching/" + list.id + "/items/" + first.id + "/cue";
  const warns = () =>
    host.evaluate(
      () =>
        !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  const focus = () =>
    host.evaluate(() => window.dispatchEvent(new Event("focus")));
  async function failCatalog() {
    const url = api + "/api/teaching";
    await host.route(url, (r) => r.fulfill({ status: 503 }), { times: 1 });
    const failed = host.waitForResponse(
      (r) => r.url() === url && r.status() === 503,
    );
    await focus();
    await failed;
    await desk
      .locator("div.notice")
      .filter({ hasText: "Could not load playlists." })
      .waitFor({ state: "attached" });
  }
  await cue.getByLabel("Private prompt").fill(secret);
  async function checkFrame(expected) {
    await host.waitForFunction(() => {
      const video = document.querySelector(".cueEditor video");
      return video?.readyState >= 2 && !video.seeking && video.paused;
    });
    const time = await cue.locator("video").evaluate((v) => v.currentTime);
    assert.ok(
      Math.abs(time - expected) < 0.05,
      "Paused at " + time + " instead of " + expected,
    );
  }
  await checkFrame(0);
  await cue.locator("video").evaluate((v) => (v.currentTime = 3.25));
  await checkFrame(3.25);
  await button(cue, "Draw a layer").click();
  const draw = async (reverse = false) => {
    const rect = await cue.locator("svg").boundingBox();
    await host.mouse.move(
      rect.x + rect.width * 0.2,
      rect.y + rect.height * (reverse ? 0.76 : 0.32),
    );
    await host.mouse.down();
    await host.mouse.move(
      rect.x + rect.width * 0.68,
      rect.y + rect.height * (reverse ? 0.32 : 0.76),
      { steps: 10 },
    );
    await host.mouse.up();
  };
  await draw();
  const authorized = host.waitForResponse(
    (response) =>
      response.url() === cueUrl &&
      response.request().method() === "GET" &&
      response.ok(),
  );
  await focus();
  await authorized;
  await checkFrame(3.25);
  assert.equal(await cue.locator("svg polyline").count(), 1);
  await draw(true);
  assert.ok(await warns());
  await host.goBack();
  await cue.getByText("Discard unsaved notes?").waitFor();
  await button(cue, "Cancel").click();
  assert.equal(host.url(), base + "/?view=clips");
  await failCatalog();
  await cue.locator("textarea:enabled").waitFor();
  await checkFrame(3.25);
  assert.equal(await cue.getByLabel("Private prompt").inputValue(), secret);
  assert.equal(await cue.locator("svg polyline").count(), 2);
  assert.ok(await warns());
  // Fail the private read too. Conceal content but keep the draft until
  // the same login and the same item are confirmed.
  await host.route(cueUrl, (r) => r.fulfill({ status: 503 }), { times: 1 });
  await focus();
  await button(cue, "Retry").waitFor();
  assert.ok(await warns());
  assert.equal(await cue.locator("textarea,video").count(), 0);
  await button(cue, "Retry").click();
  await checkFrame(3.25);
  assert.equal(await cue.getByLabel("Private prompt").inputValue(), secret);
  assert.equal(await cue.locator("svg polyline").count(), 2);
  await host.keyboard.press("Escape");
  await button(cue, "Cancel").click();
  await button(cue, "Save teaching notes").click();
  await cue.getByText("Changes saved.").waitFor();
  await button(cue, "Back to playlist").click();
  await desk.locator('[data-item="' + repeat.id + '"]').click();
  await button(desk, "Prepare lesson").click();
  await cue.locator("textarea:enabled").waitFor();
  await checkFrame(0);
  assert.equal(await cue.getByLabel("Private prompt").inputValue(), "");
  assert.equal(await cue.locator("svg polyline").count(), 0);
  await button(cue, "Back to playlist").click();
  await desk.locator('[data-item="' + first.id + '"]').click();
  await button(desk, "Start presentation").click();
  const stage = desk.locator(".presenter");
  await stage.getByText(secret).waitFor();
  await stage.getByText(/15:00|14:5\d/).waitFor();
  assert.ok(
    (await stage.locator("aside p").last().innerText()).includes("Return"),
  );
  const link = await stage
    .getByRole("link", { name: "Open projection" })
    .getAttribute("href");
  const url = new URL(link, base);
  assert.equal(url.origin, base);
  const path = "/api/projection/" + url.hash.slice(1);
  assert.ok(
    [403, 404].includes((await blocked.request.get(api + path)).status()),
  );
  await blocked.close();
  const responses = [];
  audience.on("response", (response) => {
    if (response.url().includes("/api/")) responses.push(response);
  });
  await audience.emulateMedia({ reducedMotion: "reduce" });
  // Force the first autoplay to be denied as on a locked-down browser.
  await audience.addInitScript(() => {
    const original = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      HTMLMediaElement.prototype.play = original;
      return Promise.reject(
        new DOMException("Test autoplay policy", "NotAllowedError"),
      );
    };
  });
  await audience.goto(url.href);
  await watch(audience, first.source);
  assert.equal(await audience.locator("svg polyline").count(), 0);
  const frame = await get(audience, path);
  assert.deepEqual(frame.layers, []);
  assert.equal(JSON.stringify(frame).includes(secret), false);
  await button(stage, "Play").click();
  await button(audience, "Tap to start playback").click();
  await audience.waitForFunction(
    () =>
      document.querySelector("video")?.currentTime > 0.35 &&
      !document.querySelector("video").paused,
  );
  await failCatalog();
  await button(stage, "Pause").waitFor();
  assert.equal((await get(audience, path)).playing, true);
  assert.equal(await stage.getByText(secret).count(), 1);
  await button(stage, "Pause").click();
  await audience.waitForFunction(() => document.querySelector("video")?.paused);
  const seek = stage.getByRole("slider", { name: "Seek" });
  await seek.press("Home");
  await audience.waitForFunction(
    () => document.querySelector("video")?.currentTime < 0.05,
  );
  await button(stage, "Reveal next layer").click();
  const lines = audience.locator("svg polyline");
  await lines.first().waitFor();
  assert.equal(await lines.count(), 1);
  assert.equal(
    await lines.first().evaluate((el) => el.getAnimations().length),
    0,
  );
  await button(stage, "Reveal next layer").click();
  await lines.nth(1).waitFor();
  if (process.env.STUDIO_SCREENSHOTS) {
    await host.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/presenter.png",
    });
    await audience.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/projection.png",
    });
  }
  await button(stage, "Reset layers").click();
  await lines.first().waitFor({ state: "detached" });
  await button(stage, "Replay layers").click();
  await lines.nth(1).waitFor();
  // Lose the response *after* the command was committed. Repeating the
  // same command must keep both displays on item two.
  await host.route(
    api + "/api/presentations/*/commands",
    async (route) => {
      assert.ok((await route.fetch()).ok());
      await route.abort();
    },
    { times: 1 },
  );
  const forward = button(stage, "Next item");
  await forward.press("Enter");
  await button(stage, "Retry").click();
  await watch(audience, second.source);
  await stage
    .locator("h3")
    .filter({ hasText: /2 \/ 6/ })
    .waitFor();
  await forward.press("Enter");
  await watch(audience, first.source);
  assert.ok(await forward.evaluate((node) => node === document.activeElement));
  assert.equal(await stage.getByText(secret).count(), 0);
  assert.equal(await lines.count(), 0);
  assert.ok(!(await audience.locator("body").innerText()).includes(secret));
  assert.deepEqual(
    await get(host, "/api/films/" + first.source + "/drawings"),
    before,
  );
  for (const response of responses) {
    const href = response.url().slice(api.length);
    if (/^\/api\/films\/[^/]+\/video$/.test(href)) continue;
    assert.equal(href, path);
    const data = await response.json();
    assert.deepEqual(Object.keys(data).sort(), [
      "film_id",
      "id",
      "layers",
      "playing",
      "revision",
      "time",
    ]);
    assert.ok(!JSON.stringify(data).includes(secret));
  }
  await button(stage, "End presentation").click();
  await audience.locator("video").waitFor({ state: "detached" });
  await audience.close();
  await button(stage, "Back to playlist").click();
  await desk.locator('[data-item="' + first.id + '"]').click();
  await button(desk, "Prepare lesson").click();
  await cue.getByLabel("Private prompt").fill("Locally changed");
  // A confirmed denial must remove the stale private material and cached film.
  await host.route(cueUrl, (r) => r.fulfill({ status: 403 }), { times: 1 });
  await focus();
  await cue.getByText("Source unavailable").waitFor();
  assert.equal(await cue.locator("textarea,video,svg").count(), 0);
  assert.equal(await warns(), false);
  await host.close();
  const mobile = await login(browser, "coach", true);
  await mobile.goto(base);
  await mobile.getByLabel("Language").selectOption("de");
  await button(mobile, "Wiedergabelisten und Sammlungen").tap();
  const mobileBoard = mobile.locator("dialog.teaching:not(.meeting)");
  await button(mobileBoard, "Lektion vorbereiten").tap();
  const mobileMeeting = mobile.locator("dialog.meeting");
  await mobileMeeting.getByLabel("Private Notiz").fill("Aufschlag nach links");
  await button(mobileMeeting, "Lehrnotizen speichern").tap();
  await mobileMeeting.getByText("Änderungen gespeichert.").waitFor();
  await button(mobileMeeting, "Zurück zur Wiedergabeliste").tap();
  await button(mobileBoard, "Präsentation starten").tap();
  await mobileMeeting.getByText("Aufschlag nach links").waitFor();
  assert.ok(await fits(mobile));
  assert.ok(
    await mobileMeeting.evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  assert.ok(
    !/Quarterback|Down and distance|Formation/.test(
      await mobileMeeting.innerText(),
    ),
  );
  await button(mobileMeeting, "Wiedergabe").tap();
  await button(mobileMeeting, "Pause").tap();
  if (process.env.STUDIO_SCREENSHOTS)
    await mobile.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/presenter-mobile.png",
    });
  await button(mobileMeeting, "Präsentation beenden").tap();
  await button(mobileMeeting, "Zurück zur Wiedergabeliste").tap();
  await mobile.close();
  console.log(
    "PASS private presenter and separate projection, controlled playback, per-occurrence drawing steps, reset and replay, reduced motion and authorization",
  );
};
