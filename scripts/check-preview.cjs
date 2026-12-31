const assert = require("node:assert/strict");
const fs = require("node:fs");

module.exports = async function preview(
  browser,
  { api, base, login, get, button, watch, fits },
) {
  const page = await login(browser, "coach", true);
  const teammate = await login(browser, "member");
  const outsider = await login(browser, "flag");
  const source = fs.readFileSync(process.env.STUDIO_SAMPLE);
  const game = (await get(page, "/api/games")).find(
    (row) => row.title === "Frames",
  );
  const headers = { Origin: base };
  const upload = await page.request.post(api + "/api/films", {
    headers,
    failOnStatusCode: true,
    multipart: {
      title: "Scrimmage",
      game_id: game.id,
      video: { name: "Scrimmage.mp4", mimeType: "video/mp4", buffer: source },
    },
  });
  const film = await upload.json();
  const path = api + "/api/films/" + film.id;
  const link = base + "/sessions/" + game.id + "?play=" + film.id;
  const url = path + "/preview";
  const tag = page.locator("video[data-film-id]");
  const stream = async (response) => {
    assert.equal(response.status(), 206);
    assert.equal((await response.body()).length, 64);
    assert.match(response.headers()["content-range"], /^bytes 0-63\//);
  };
  const range = { headers: { Range: "bytes=0-63" } };
  const loaded = async (suffix, time) =>
    page.waitForFunction(
      ([suffix, time]) => {
        const v = document.querySelector("video[data-film-id]");
        return (
          !!v &&
          v.currentSrc.endsWith(suffix) &&
          v.readyState >= 2 &&
          !v.seeking &&
          Math.abs(v.currentTime - time) < 0.06
        );
      },
      [suffix, time],
    );
  try {
    await page.goto(link);
    const open = button(page, "Watch mobile preview");
    await open.waitFor({ timeout: 45000 });
    const preparing = (await get(page, "/api/films")).find(
      (f) => f.id === film.id,
    );
    assert.equal(preparing.preview_status, "ready");
    assert.ok(["queued", "processing"].includes(preparing.status));
    assert.equal((await outsider.request.get(url, range)).status(), 404);
    assert.equal(
      (await outsider.request.get(path + "/frames?source=preview")).status(),
      404,
    );
    await stream(await teammate.request.get(url, range));
    const failed = (route) => route.fulfill({ status: 404 });
    await page.route(url, failed);
    await open.tap();
    await page
      .getByText("Preview unavailable. Normal playback is still preparing.", {
        exact: true,
      })
      .waitFor();
    await page.unroute(url, failed);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 80,
      downloadThroughput: 240000,
      uploadThroughput: 120000,
    });
    await button(page, "Retry preview").tap();
    await loaded("/preview", 0);
    assert.ok(
      await tag.evaluate((v) => v.videoWidth <= 640 && v.videoHeight <= 360),
    );
    await tag.evaluate((v) => {
      v.pause();
      v.playbackRate = 0.75;
      v.currentTime = 4.25;
    });
    await loaded("/preview", 4.25);
    await cdp.detach();
    if (process.env.STUDIO_SCREENSHOTS)
      await page.screenshot({
        path: process.env.STUDIO_SCREENSHOTS + "/preview.png",
      });
  } finally {
    fs.writeFileSync(process.env.STUDIO_RELEASE, "resume", { flag: "wx" });
  }
  const retry = button(page, "Retry processing");
  await retry.waitFor({ timeout: 30000 });
  await page
    .getByText("Full-quality processing failed.", { exact: true })
    .waitFor();
  const failedFilm = (await get(page, "/api/films")).find(
    (f) => f.id === film.id,
  );
  assert.equal(failedFilm.status, "failed");
  assert.equal(failedFilm.preview_status, "ready");
  await loaded("/preview", 4.25);
  assert.deepEqual(await tag.evaluate((v) => [v.paused, v.playbackRate]), [
    true,
    0.75,
  ]);
  assert.equal(await button(page, "Use full quality").count(), 0);
  await teammate.goto(link);
  await button(teammate, "Watch mobile preview").click();
  await teammate.waitForFunction(() => {
    const video = document.querySelector("video[data-film-id]");
    return video?.currentSrc.endsWith("/preview") && video.readyState >= 2;
  });
  assert.equal(await button(teammate, "Retry processing").count(), 0);
  assert.equal(await fits(page), true);
  await stream(await teammate.request.get(url, range));
  const memberVideo = teammate.locator("video[data-film-id]");
  await memberVideo.evaluate((video) => {
    video.pause();
    video.currentTime = 2.25;
  });
  await teammate.waitForFunction(() => {
    const video = document.querySelector("video[data-film-id]");
    return !video.seeking && Math.abs(video.currentTime - 2.25) < 0.02;
  });
  await retry.tap();
  await loaded("/preview", 4.25);
  await button(page, "Use full quality").waitFor({ timeout: 60000 });
  const unavailable = (route) => route.fulfill({ status: 503 });
  await teammate.route(api + "/api/films", unavailable);
  await button(teammate, "Check status").click();
  await teammate
    .getByText("Could not refresh processing status.", { exact: true })
    .waitFor();
  await teammate.unroute(api + "/api/films", unavailable);
  await button(teammate, "Check status").click();
  await button(teammate, "Use full quality").waitFor();
  assert.ok(
    await memberVideo.evaluate(
      (video) =>
        video.paused &&
        video.currentSrc.endsWith("/preview") &&
        Math.abs(video.currentTime - 2.25) < 0.02,
    ),
  );
  await loaded("/preview", 4.25);
  await button(page, "Use full quality").tap();
  await loaded("/video", 4.25);
  assert.deepEqual(await tag.evaluate((v) => [v.paused, v.playbackRate]), [
    true,
    0.75,
  ]);
  await stream(await page.request.get(path + "/video", range));
  const forced = (route) => route.fulfill({ status: 503 });
  await page.route(url, forced);
  await button(page, "Use mobile preview").tap();
  await page.getByText("Preview unavailable.", { exact: true }).waitFor();
  await loaded("/video", 4.25);
  await page.unroute(url, forced);
  await button(page, "Retry preview").tap();
  await loaded("/preview", 4.25);
  await button(page, "Frame stepping").tap();
  await button(page, "Next frame").tap();
  await page.waitForFunction(() => {
    const video = document.querySelector("video[data-film-id]");
    return (
      video.paused &&
      video.currentTime > 4.26 &&
      video.currentTime < 4.32 &&
      !video.seeking
    );
  });
  await page
    .locator(".frameSteps output")
    .filter({ hasText: /Frame / })
    .waitFor();
  await button(page, "Frame stepping").tap();
  await button(page, "Use full quality").tap();
  await loaded("/video", 4.292);
  const restore = await get(page, "/api/films");
  assert.equal(restore.find((r) => r.id === film.id).status, "ready");
  assert.ok(await fits(page));
  const older = restore.find((f) => f.title === "constant");
  await page.goto(base + "/sessions/" + older.game_id + "?play=" + older.id);
  await watch(page, older.id);
  const olderStream = await page
    .locator("video[data-film-id]")
    .evaluate((v) => v.currentSrc);
  await button(page, "Prepare mobile preview").tap();
  await button(page, "Use mobile preview").waitFor({ timeout: 30000 });
  assert.equal(
    await page.locator("video[data-film-id]").evaluate((v) => v.currentSrc),
    olderStream,
  );
  await button(page, "Use mobile preview").tap();
  await loaded("/preview", 0);
  await page.close();
  await outsider.close();
  await teammate.close();
  console.log(
    "PASS slow preview during queued playback, byte ranges, permissions, recovery from preview and full encode failures, preserved timestamp and speed",
  );
};
