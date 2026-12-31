const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { randomUUID, createHash } = require("node:crypto");
// Only the two solid-colour WebM fixtures are in this reel. Check decoded
// pixels at each private annotation time, including the reversed play order.
function inspectReel(path, marker) {
  const file = readFileSync(path);
  assert.equal(file.includes(Buffer.from(marker)), false);
  for (const [seconds, expected] of [
    [2, [0, 0, 255]],
    [8, [255, 0, 0]],
  ]) {
    const pixels = execFileSync(
      process.env.FFMPEG_PATH || "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "file",
        "-ss",
        String(seconds),
        "-i",
        path,
        "-frames:v",
        "1",
        "-vf",
        "scale=320:180",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
      ],
      { timeout: 15000 },
    );
    assert.equal(pixels.length, 320 * 180 * 3);
    const overlay = pixels.findIndex(
      (value, i) => Math.abs(value - expected[i % 3]) > 12,
    );
    assert.equal(
      overlay,
      -1,
      "Unexpected drawing or wrong source at " + seconds + " seconds",
    );
  }
}
module.exports = async function highlights(
  browser,
  { api, base, login, get, button, combo, watch, fits },
) {
  const host = await login(browser, "coach");
  const phone = await login(browser, "member", true);
  const outsider = await login(browser, "flag");
  const identity = await get(host, "/api/me");
  const headers = {
    Origin: base,
    "X-Filmhub-Team": identity.team_id,
    "X-Filmhub-Actor": identity.user_id,
  };
  const game = (await get(host, "/api/games")).find((g) => g.title === "coach");
  const ordered = (await get(host, "/api/films"))
    .filter((f) => f.game_id === game.id)
    .sort((a, b) => a.position - b.position);
  // The season scenario moves the middle clip. First and last stay in
  // this session and have the same title, so rely on source IDs.
  const clips = [ordered[0], ordered.at(-1)];
  assert.notEqual(clips[0].id, clips[1].id);
  assert.equal(clips[0].title, clips[1].title);
  const digest = async (clip) =>
    createHash("sha256")
      .update(
        await (
          await host.request.get(api + "/api/films/" + clip.id + "/video", {
            failOnStatusCode: true,
          })
        ).body(),
      )
      .digest("hex");
  const originals = await Promise.all(clips.map(digest));
  const marker = "Private tactical note";
  for (const clip of clips) {
    await host.request.post(api + "/api/films/" + clip.id + "/drawings", {
      headers,
      failOnStatusCode: true,
      data: {
        schema_version: 1,
        time_us: 2000000,
        shapes: [
          {
            id: "line",
            type: "line",
            points: [
              { x: 0.1, y: 0.8 },
              { x: 0.8, y: 0.1 },
            ],
            color: "#ffffff",
            width: 0.025,
          },
          {
            id: "caption",
            type: "text",
            points: [{ x: 0.2, y: 0.4 }],
            color: "#ffffff",
            width: 0.01,
            text: marker,
          },
        ],
      },
    });
  }
  const open = async (page) => {
    await page.goto(base);
    await button(page, "Highlights").click();
    const dialog = page.locator(".reelRoom");
    await combo(dialog, "Source clip").waitFor();
    return dialog;
  };
  const mobile = await open(phone);
  await phone.setViewportSize({ width: 320, height: 680 });
  for (const clip of clips) {
    await combo(mobile, "Source clip").selectOption(clip.id);
    await button(mobile, "Nominate clip").tap();
    await mobile
      .getByText("Clip nominated.", { exact: true })
      .first()
      .waitFor();
    await mobile.locator("ol li button[aria-pressed=true]").waitFor();
  }
  assert.equal(await button(mobile, "Export clean reel").count(), 0);
  assert.equal(await mobile.getByLabel("Coach approval").count(), 0);
  assert.ok(await fits(phone));
  if (process.env.STUDIO_SCREENSHOTS)
    await mobile.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/highlight-phone.png",
    });
  await button(mobile, "Close").tap();
  await phone.evaluate(() => localStorage.setItem("filmhub-locale", "de"));
  await phone.reload();
  await button(phone, "Highlights").tap();
  await mobile.getByText("Vorschläge", { exact: true }).waitFor();
  assert.equal(
    await mobile.evaluate((el) => el.scrollWidth > el.clientWidth),
    false,
  );
  await button(mobile, "Schließen").tap();
  const dialog = await open(host);
  const catalog = async () =>
    (
      await host.request.get(api + "/api/highlights", {
        headers,
        failOnStatusCode: true,
      })
    ).json();
  const job = async (clip) => {
    const item = (await catalog()).items.find((i) => i.film_id === clip.id);
    return host.request.post(api + "/api/highlights", {
      headers,
      data: {
        id: randomUUID(),
        owner: identity.user_id,
        team_id: identity.team_id,
        items: [{ film_id: clip.id, revision: item.revision }],
      },
    });
  };
  assert.equal((await job(clips[0])).status(), 409);
  const save = async () => {
    const saved = host.waitForResponse(
      (r) => r.request().method() === "PUT" && r.url().endsWith("/nomination"),
    );
    await button(dialog, "Save review").click();
    assert.ok((await saved).ok());
  };
  for (const clip of clips) {
    await combo(dialog, "Source clip").selectOption(clip.id);
    await dialog.getByLabel("Coach approval").check();
    await save();
    await dialog
      .locator("ol li button[aria-pressed=true]")
      .getByText(/Missing consent/)
      .or(
        dialog
          .locator("ol li button[aria-pressed=true]")
          .filter({ hasText: /Missing consent/ }),
      )
      .first()
      .waitFor();
    assert.equal((await job(clip)).status(), 409);
    await dialog.getByLabel("I checked consent for this clip.").check();
    await save();
    await button(dialog, "Withdraw consent").waitFor();
    const approved = dialog
      .locator("ol li")
      .filter({ has: host.locator('button[aria-pressed="true"]') });
    await approved.getByRole("button", { name: /^Add to reel/ }).click();
  }
  await button(dialog, "Move earlier · 2").click();
  const consent = dialog.getByLabel("I checked consent for this clip.");
  await consent.uncheck();
  assert.equal(await button(dialog, "Export clean reel").isDisabled(), true);
  const preview = dialog.getByLabel("Highlight source");
  await preview.evaluate((video) => {
    video.pause();
    video.currentTime = 3.5;
  });
  await host.waitForFunction(
    () =>
      Math.abs(document.querySelector(".reelRoom video").currentTime - 3.5) <
      0.05,
  );
  const refreshed = host.waitForResponse(
    (r) =>
      r.request().method() === "GET" && r.url().endsWith("/api/highlights"),
  );
  await host.evaluate(() => window.dispatchEvent(new Event("focus")));
  await refreshed;
  await consent.waitFor();
  await host.waitForFunction(() => {
    const v = document.querySelector(".reelRoom video");
    return (
      v?.paused && v.readyState >= 2 && Math.abs(v.currentTime - 3.5) < 0.05
    );
  });
  assert.equal(await consent.isChecked(), false);
  await consent.check();
  await host.keyboard.press("Escape");
  await dialog.getByText("Discard changes?", { exact: true }).waitFor();
  await button(dialog, "Keep editing").click();

  // The job reached the server but the UI lost its receipt. A refresh
  // must find that same id once and clear the pending order.
  const endpoint = api + "/api/highlights";
  const dropReceipt = async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    assert.ok(response.ok(), await response.text());
    await route.abort("connectionreset");
  };
  await host.route(endpoint, dropReceipt);
  const offered = host.waitForRequest(
    (r) => r.method() === "POST" && r.url() === endpoint,
  );
  await button(dialog, "Export clean reel").click();
  const id = (await offered).postDataJSON().id;
  await dialog.getByText("Reel queued.", { exact: true }).waitFor();
  await host.unroute(endpoint, dropReceipt);
  const { jobs } = await catalog();
  assert.equal(jobs.length, 1);
  const [reel] = jobs;
  assert.equal(reel.id, id);
  assert.equal(await button(dialog, "Export clean reel").isDisabled(), true);
  assert.deepEqual(reel.film_ids, [clips[1].id, clips[0].id]);
  const download = dialog.getByRole("link", { name: "Download reel" }).first();
  await download.waitFor({ timeout: 45000 });
  const url = await download.getAttribute("href");
  assert.equal(url, api + "/api/highlights/" + reel.id + "/video");
  assert.equal((await outsider.request.get(url)).ok(), false);
  assert.equal((await phone.request.get(url)).ok(), false);
  const done = host.waitForEvent("download");
  await download.click();
  const result = await done;
  assert.equal(await result.failure(), null);
  inspectReel(await result.path(), marker);
  const response = await host.request.get(url, {
    headers: { Range: "bytes=0-31" },
  });
  assert.equal(response.status(), 206);
  assert.equal((await response.body()).toString("ascii", 4, 8), "ftyp");
  assert.deepEqual(await Promise.all(clips.map(digest)), originals);
  if (process.env.STUDIO_SCREENSHOTS)
    await dialog.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/highlights.png",
    });
  await button(dialog, "Withdraw consent").click();
  await dialog
    .locator("ol li button[aria-pressed=true]")
    .filter({ hasText: /Missing consent/ })
    .waitFor();
  assert.equal((await host.request.get(url)).ok(), false);
  assert.equal(await download.count(), 0);
  assert.equal((await job(clips[1])).status(), 409);
  await dialog.getByLabel("I checked consent for this clip.").check();
  await save();
  assert.equal((await host.request.get(url)).ok(), false);
  await button(dialog, "Withdraw consent").waitFor();
  await consent.uncheck();
  const current = (await catalog()).items.find(
    (i) => i.film_id === clips[1].id,
  );
  await host.request.put(api + "/api/films/" + clips[1].id + "/nomination", {
    headers,
    data: { revision: current.revision, approved: false, consent: true },
    failOnStatusCode: true,
  });
  await host.evaluate(() => window.dispatchEvent(new Event("focus")));
  await dialog.getByText(/^The review changed/).waitFor();
  assert.equal(await consent.isChecked(), false);
  assert.equal(await consent.isDisabled(), true);
  assert.equal(await button(dialog, "Save review").isDisabled(), true);
  await button(dialog, "Discard draft").click();
  assert.equal(await consent.isChecked(), true);
  assert.equal(await dialog.getByLabel("Coach approval").isChecked(), false);
  await Promise.all([host.close(), phone.close(), outsider.close()]);
  console.log(
    "PASS nominations, explicit approval, missing and withdrawn consent, queue order, authorized MP4 ranges, immutable originals and phone layout",
  );
};
