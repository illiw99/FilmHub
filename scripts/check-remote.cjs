const assert = require("node:assert/strict");
const { PNG } = require("pngjs");
const decode = require("jsqr");

module.exports = async function remote(
  browser,
  { api, base, login, get, button, combo, watch, fits },
) {
  const host = await login(browser, "flag");
  const audience = await login(browser, "flag");
  const phone = await login(browser, "flag", true);
  const other = await login(browser, "flag", true);
  const denied = await login(browser, "manager", true);
  const list = (await get(host, "/api/teaching")).find(
    (b) => b.name === "Reads",
  );
  const [first, second, repeat] = list.items;
  await host.goto(base);
  await button(host, "Playlists and collections").click();
  const desk = host.locator("dialog.teaching:not(.meeting)");
  await combo(desk, "Playlist").selectOption(list.id);
  await button(desk, "Start presentation").click();
  const stage = desk.locator(".presenter");
  await stage.getByText("Personal note", { exact: false }).waitFor();
  const link = await stage
    .getByRole("link", { name: "Open projection" })
    .getAttribute("href");
  const url = new URL(link, base);
  const id = url.hash.slice(1);
  const endpoint = api + "/api/remote/" + id;
  const projections = [];
  audience.on("response", (response) => {
    if (response.url().startsWith(api + "/api/")) projections.push(response);
  });
  await audience.goto(url.href);
  await watch(audience, first.source);
  const pair = async () => {
    await button(stage, "Pair phone").click();
    const image = stage.getByRole("img", {
      name: "Scan to pair this presentation",
    });
    const png = PNG.sync.read(await image.screenshot());
    const scan = decode(new Uint8ClampedArray(png.data), png.width, png.height);
    assert.ok(scan, "QR was unreadable");
    const code = new URL(scan.data);
    assert.equal(code.origin, base);
    assert.equal(code.pathname, "/remote");
    assert.equal(code.search, "");
    const values = new URLSearchParams(code.hash.slice(1));
    assert.equal(values.get("id"), id);
    assert.ok(values.get("challenge").length >= 32);
    return code;
  };
  const cancelled = await pair();
  await button(stage, "Cancel pairing").click();
  const code = await pair();
  const noAccess = async (page) =>
    page.getByText(/No active connection|Keine Verbindung/).waitFor();
  await other.goto(cancelled.href);
  await noAccess(other);
  await denied.goto(code.href);
  await noAccess(denied);
  const phoneRequests = [];
  phone.on("request", (request) => phoneRequests.push(request.url()));
  const challenge = new URLSearchParams(code.hash.slice(1)).get("challenge");
  // The pairing itself may be committed without an acknowledgement.
  await phone.route(
    endpoint + "/pair",
    async (route) => {
      assert.ok((await route.fetch()).ok());
      await route.abort();
    },
    { times: 1 },
  );
  await phone.goto(code.href);
  await button(phone, "Play").waitFor();
  assert.equal(phone.url().includes(challenge), false);
  assert.ok(!phoneRequests.some((href) => href.includes(challenge)));
  await button(stage, "Revoke phone").waitFor();
  await other.goto(code.href);
  await noAccess(other);
  assert.ok(await fits(phone));
  const snapshot = await get(phone, "/api/remote/" + id);
  assert.deepEqual(Object.keys(snapshot).sort(), [
    "can_reveal",
    "id",
    "index",
    "playing",
    "revision",
    "total",
  ]);
  assert.ok(!JSON.stringify(snapshot).includes(first.source));
  if (process.env.STUDIO_SCREENSHOTS)
    await phone.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/remote.png",
    });
  await button(phone, "Play").tap();
  await audience.waitForFunction(
    () => document.querySelector("video")?.currentTime > 0.3,
  );
  await button(phone, "Pause").tap();
  await audience.waitForFunction(() => document.querySelector("video")?.paused);
  const stopped = await audience
    .locator("video")
    .evaluate((node) => node.currentTime);
  assert.ok(stopped > 0 && stopped < 5);
  await button(phone, "Play").tap();
  await audience.waitForFunction((time) => {
    const node = document.querySelector("video");
    return !node.paused && node.currentTime >= time;
  }, stopped);
  await audience.waitForFunction(() => {
    const node = document.querySelector("video");
    return node.paused && node.currentTime >= node.duration - 0.04;
  });
  await button(phone, "Play").tap();
  await audience.waitForFunction(() => {
    const node = document.querySelector("video");
    return !node.paused && node.currentTime > 0 && node.currentTime < 3;
  });
  await button(phone, "Pause").tap();
  await button(phone, "Reveal next layer").tap();
  const lines = audience.locator("svg polyline");
  await lines.first().waitFor();
  // Simulate acknowledgement loss on the way back to the phone.
  await phone.route(
    endpoint + "/commands",
    async (route) => {
      assert.ok((await route.fetch()).ok());
      await route.abort();
    },
    { times: 1 },
  );
  await button(phone, "Next item").tap();
  await button(phone, "Retry").tap();
  await watch(audience, second.source);
  await phone.getByText("2 / 6").waitFor();
  assert.equal((await get(phone, "/api/remote/" + id)).index, 1);
  await phone.context().setOffline(true);
  await phone.getByText("Reconnecting…").waitFor();
  assert.ok(await button(phone, "Next item").isDisabled());
  await button(stage, "Next item").click();
  await watch(audience, repeat.source);
  await phone.context().setOffline(false);
  await phone.getByText("3 / 6").waitFor();
  await phone.reload();
  await phone.getByText("3 / 6").waitFor();
  await button(phone, "Previous item").tap();
  await watch(audience, second.source);
  await button(phone, "Previous item").tap();
  await watch(audience, first.source);
  assert.equal(await lines.count(), 0);
  await button(stage, "Revoke phone").click();
  await noAccess(phone);
  assert.ok([403, 404].includes((await phone.request.get(endpoint)).status()));
  const replacement = await pair();
  await other.evaluate(() => localStorage.setItem("filmhub-locale", "de"));
  await other.setViewportSize({ width: 320, height: 650 });
  await other.goto(replacement.href);
  await button(other, "Wiedergabe").waitFor();
  assert.ok(await fits(other));
  await button(other, "Nächster Eintrag").focus();
  await other.keyboard.press("Enter");
  await watch(audience, second.source);
  assert.ok(
    await button(other, "Nächster Eintrag").evaluate(
      (el) => el === document.activeElement,
    ),
  );
  await button(other, "Vorheriger Eintrag").tap();
  await watch(audience, first.source);
  await button(stage, "Revoke phone").waitFor();
  await phone.reload();
  await noAccess(phone);
  // Signing out of the phone must retire control without ending the host's meeting.
  await other.request.post(api + "/auth/logout", {
    headers: { Origin: base },
    failOnStatusCode: true,
  });
  await noAccess(other);
  const again = await pair();
  await phone.goto(again.href);
  await button(phone, "Play").waitFor();
  await button(stage, "Revoke phone").waitFor();
  for (const response of projections) {
    if (response.url().includes("/api/films/")) continue;
    assert.equal(response.url(), api + "/api/projection/" + id);
    const data = await response.json();
    assert.deepEqual(Object.keys(data).sort(), [
      "film_id",
      "id",
      "layers",
      "playing",
      "revision",
      "time",
    ]);
  }
  await button(stage, "End presentation").click();
  await noAccess(phone);
  await audience.locator("video").waitFor({ state: "detached" });
  for (const page of [phone, other, denied, audience, host]) await page.close();
  console.log(
    "PASS decoded QR, presenter, clean projection and emulated phone, competing browsers, dropped command response, offline recovery, reload, revoke, replacement and end",
  );
};
