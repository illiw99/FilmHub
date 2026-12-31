const assert = require("node:assert/strict");
async function bars(page, number) {
  const video = page.locator("video[data-film-id]");
  await page.waitForFunction((expected) => {
    const v = document.querySelector("video[data-film-id]");
    if (!v || v.readyState < 2 || v.seeking || !v.paused) return false;
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(v, 0, 0, 160, 90);
    let frame = 0;
    for (let bit = 0; bit < 3; bit++) {
      if (ctx.getImageData(32 + 48 * bit, 77, 1, 1).data[0] > 130)
        frame |= 1 << bit;
    }
    return frame === expected;
  }, number);
  assert.equal(await video.evaluate((v) => v.paused), true);
}
module.exports = async function frames(
  browser,
  { api, base, login, get, button, watch, fits },
) {
  const page = await login(browser, "coach", true);
  const films = await get(page, "/api/films");
  const outsider = await login(browser, "flag");
  for (const [name, times] of [
    ["constant", [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]],
    ["variable", [0, 0.1, 0.4, 0.5, 1.1, 1.3, 1.8, 2.7]],
  ]) {
    const film = films.find((f) => f.title === name);
    const url = api + "/api/films/" + film.id + "/frames?source=playback";
    const open = base + "/sessions/" + film.game_id + "?play=" + film.id;
    assert.equal((await outsider.request.get(url)).status(), 404);
    await page.goto(open);
    await watch(page, film.id);
    const toggle = button(page, "Frame stepping");
    const index = page.waitForResponse(url);
    await toggle.tap();
    const result = await index;
    assert.equal(result.status(), 200);
    const known = await result.json();
    assert.deepEqual(known.times, times);
    const previous = button(page, "Previous frame"),
      next = button(page, "Next frame");
    await previous.waitFor();
    assert.equal(await previous.isDisabled(), true);
    await bars(page, 0);
    const confirm = async (i) => {
      await page
        .locator(".frameSteps output")
        .filter({ hasText: "Frame " + (i + 1) + " / 8" })
        .waitFor();
      await bars(page, i);
    };
    for (let i = 1; i < times.length; i++) {
      await next.tap();
      await confirm(i);
    }
    assert.equal(await next.isDisabled(), true);
    await page.setViewportSize({ width: 320, height: 680 });
    assert.ok(await fits(page));
    if (process.env.STUDIO_SCREENSHOTS)
      await page.screenshot({
        path: process.env.STUDIO_SCREENSHOTS + "/frames-" + name + ".png",
      });
    for (let i = times.length - 2; i >= 0; i--) {
      await previous.tap();
      await confirm(i);
    }
    assert.equal(await previous.isDisabled(), true);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(
      () =>
        Math.abs(
          document.querySelector("video[data-film-id]").currentTime - 0.25,
        ) < 0.001,
    );
    await bars(page, name === "constant" ? 2 : 1);
    await toggle.tap();
    const offline = (route) =>
      route.fulfill({ status: 422, json: { detail: "Unavailable" } });
    await page.route(url, offline);
    await toggle.tap();
    await page
      .getByText("Exact frame timing is unavailable for this video.", {
        exact: false,
      })
      .first()
      .waitFor();
    assert.equal(await next.count(), 0);
    await page.unroute(url, offline);
    await button(page.locator(".frameSteps"), "Retry").tap();
    await next.waitFor();
  }
  await page.evaluate(() => localStorage.setItem("filmhub-locale", "de"));
  await page.reload();
  await button(page, "Einzelbildsteuerung").tap();
  await button(page, "Nächstes Bild").tap();
  await bars(page, 1);
  assert.ok(await fits(page));
  await page.close();
  await outsider.close();
  console.log(
    "PASS numbered frames forward and backward in CFR and VFR, ends, separate quarter-second shortcut, unsupported timing, retry, team access",
  );
};
