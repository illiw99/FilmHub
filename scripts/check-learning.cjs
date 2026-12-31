const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
module.exports = async function learning(
  browser,
  { api, base, login, signIn, get, button, combo, watch, fits },
) {
  const host = await login(browser, "coach");
  const phone = await login(browser, "member", true);
  const outsider = await login(browser, "flag");
  const identity = await get(host, "/api/me");
  const headers = { Origin: base, "X-Filmhub-Team": identity.team_id };
  const expected = async (page) => {
    const me = await get(page, "/api/me");
    return { "X-Filmhub-Team": me.team_id, "X-Filmhub-Actor": me.user_id };
  };
  const playerHeaders = await expected(phone);
  const actorHeaders = await expected(host);
  const teamHeaders = await expected(outsider);
  const participants = async (page, headers) =>
    (
      await page.request.get(api + "/api/participants", {
        headers,
        failOnStatusCode: true,
      })
    ).json();
  const game = (await get(host, "/api/games")).find((g) => g.title === "coach");
  const p1 = (await get(host, "/api/films"))
    .filter((f) => f.game_id === game.id)
    .sort((a, b) => a.position - b.position)[0];
  const source = "/sessions/" + game.id + "?play=" + p1.id;
  const ids = [randomUUID(), randomUUID()];
  for (const [i, name] of ["Morgan", "Rae"].entries()) {
    await host.request.put(api + "/api/roster/" + ids[i], {
      headers,
      data: {
        id: ids[i],
        name,
        number: String(42 + i),
        position: "Wing",
        season: game.season,
        active: true,
        revision: 0,
      },
      failOnStatusCode: true,
    });
  }
  await host.goto(base + source);
  await watch(host, p1.id);
  await button(host, "Tag players").click();
  const desk = host.locator(".learningDialog");
  const pop = phone.locator(".learningDialog");
  for (const [person, role] of [
    [0, "Setter"],
    [0, "Decoy"],
    [1, "Cover"],
  ]) {
    await combo(desk, "Roster entry").selectOption(ids[person]);
    await desk.getByLabel("Role on this play").fill(role);
    await button(desk, "Add role").click();
  }
  await button(desk, "Save tags").click();
  await desk.getByText("Changes saved.").waitFor();
  await button(desk, "Close").click();
  await phone.goto(base);
  await button(phone, "My snaps").tap();
  for (const id of ids) {
    await combo(pop, "Roster entry").selectOption(id);
    await phone.waitForFunction(
      (id) => document.querySelector(".learningDialog select")?.value === id,
      id,
    );
    await pop.locator("video").waitFor();
    assert.equal(await pop.locator("ol li").count(), 1);
  }
  await combo(pop, "Roster entry").selectOption(ids[0]);
  await pop.getByText(/Setter, Decoy/).waitFor();
  await phone.reload();
  await button(phone, "My snaps").tap();
  await pop.getByText(/Setter, Decoy/).waitFor();
  assert.equal(await combo(pop, "Roster entry").inputValue(), ids[0]);
  await watch(phone, p1.id);
  await button(pop, "Nominate this clip").tap();
  await pop.getByText("Clip nominated.", { exact: true }).waitFor();
  assert.equal((await participants(host, actorHeaders)).selection, null);
  assert.equal(
    (await participants(outsider, teamHeaders)).plays.some(
      (p) => p.film_id === p1.id,
    ),
    false,
  );
  assert.equal(
    (
      await outsider.request.get(api + "/api/films/" + p1.id + "/video")
    ).status(),
    404,
  );
  assert.ok(await fits(phone));
  if (process.env.STUDIO_SCREENSHOTS)
    await pop.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/my-snaps.png",
    });
  await button(pop, "Close").tap();
  const id = randomUUID();
  const occurrence = randomUUID();
  const lesson = {
    id,
    revision: 0,
    kind: "playlist",
    name: "Watch the lane",
    items: [
      { id: occurrence, source: p1.id },
      { id: randomUUID(), source: p1.id },
    ],
  };
  await host.request.put(api + "/api/teaching/" + id, {
    headers,
    data: lesson,
    failOnStatusCode: true,
  });
  const quiz = api + "/api/teaching/" + id + "/items/" + occurrence + "/quiz";
  const secondQuiz =
    api + "/api/teaching/" + id + "/items/" + lesson.items[1].id + "/quiz";
  const playlist = async (page) => {
    await page.goto(base);
    await button(page, "Playlists and collections").click();
    const modal = page.locator("dialog.teaching");
    await combo(modal, "Playlist").selectOption(id);
    await watch(page, p1.id);
    return modal;
  };
  const editor = await playlist(host);
  await editor.locator("video").evaluate((v) => {
    v.pause();
    v.currentTime = 4;
  });
  await button(editor, "Add question at current time").click();
  assert.equal(await editor.getByLabel("Pause at (seconds)").inputValue(), "4");
  await editor
    .getByLabel("Question", { exact: true })
    .fill("Which lane is open?");
  const explanation = "Watch the left sideline.";
  await editor
    .getByRole("textbox", { name: "Explanation", exact: true })
    .fill(explanation);
  const pause = editor.getByLabel("Pause at (seconds)");
  await button(editor, "Next item").click();
  await button(editor, "Add question at current time").waitFor();
  await button(editor, "Previous item").click();
  await pause.waitFor();
  assert.equal(
    await editor
      .getByRole("textbox", { name: "Explanation", exact: true })
      .inputValue(),
    explanation,
  );
  for (const value of ["", "-1", "99"]) {
    await pause.fill(value);
    assert.ok(await button(editor, "Save question").isDisabled());
  }
  await pause.fill("4");
  await button(editor, "Save question").click();
  await button(editor, "Edit question").waitFor();
  await button(editor, "Close").click();
  const actual = await phone.request.get(quiz, {
    headers: playerHeaders,
    failOnStatusCode: true,
  });
  assert.equal((await actual.text()).includes(explanation), false);
  const unauthorized = await outsider.request.get(quiz, {
    headers: teamHeaders,
  });
  assert.equal(unauthorized.status(), 404);
  const player = await playlist(phone);
  const video = player.locator("video");
  const approach = () =>
    video.evaluate(async (v) => {
      v.currentTime = 3.65;
      await v.play();
    });
  await approach();
  const answer = player.getByLabel("Your answer");
  await answer.waitFor();
  assert.equal(await player.getByText(explanation).count(), 0);
  assert.ok(await button(player, "Show explanation").isDisabled());
  assert.ok(
    await video.evaluate((v) => v.paused && Math.abs(v.currentTime - 4) < 0.05),
  );
  // Native controls cannot bypass an unanswered prompt.
  await video.evaluate((v) => {
    v.currentTime = 5.1;
    void v.play().catch(() => {});
  });
  await phone.waitForFunction(() => {
    const node = document.querySelector(".lessonReview video");
    return node?.paused && Math.abs(node.currentTime - 4) < 0.05;
  });
  assert.equal(await player.getByText(explanation).count(), 0);
  await answer.fill("Near the left line");
  const deny = (route) =>
    route.fulfill({ status: 503, json: { detail: "Unavailable" } });
  await phone.route(quiz + "/answer", deny);
  await button(player, "Show explanation").tap();
  await player.getByText(/Could not confirm the question/).waitFor();
  await phone.unroute(quiz + "/answer", deny);
  assert.equal(await answer.inputValue(), "Near the left line");
  assert.equal(await player.getByText(explanation).count(), 0);
  await button(player, "Show explanation").tap();
  await player.getByText(explanation).waitFor();
  if (process.env.STUDIO_SCREENSHOTS)
    await player.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/lesson-question.png",
    });
  // A native seek to the end while gated cannot skip the rest of the lesson.
  await video.evaluate((v) => (v.currentTime = v.duration));
  await button(player, "Continue lesson").tap();
  await phone.waitForFunction(() => {
    const v = document.querySelector(".lessonReview video");
    return v && !v.paused && v.currentTime > 4.05 && v.currentTime < v.duration;
  });
  await button(player, "Replay question").tap();
  await phone.waitForFunction(() => {
    const video = document.querySelector(".lessonReview video");
    return video && !video.paused && video.currentTime < 2;
  });
  await approach();
  await answer.waitFor();
  assert.equal(await answer.inputValue(), "");
  assert.equal(await player.getByText(explanation).count(), 0);
  const secondOccurrence = () =>
    phone.waitForResponse(
      (r) => r.url() === secondQuiz && r.request().method() === "GET",
    );
  const emptyOccurrence = secondOccurrence();
  await button(player, "Next item").tap();
  assert.equal(await (await emptyOccurrence).json(), null);
  await video.evaluate((v) => (v.currentTime = 4.5));
  assert.equal(await answer.count(), 0);

  // The repeated clip gets its own prompt at the very last millisecond.
  await button(player, "Previous item").tap();
  await host.request.put(secondQuiz, {
    headers: { ...headers, ...actorHeaders },
    data: {
      revision: 0,
      question: "What happened at the end?",
      seconds: 5.999,
      explanation: "The lane closed.",
    },
    failOnStatusCode: true,
  });
  const loaded = secondOccurrence();
  await button(player, "Next item").tap();
  assert.equal((await (await loaded).json()).seconds, 5.999);
  await player
    .getByText("Loading…", { exact: true })
    .waitFor({ state: "hidden" });
  await phone.waitForFunction(
    () => document.querySelector(".lessonReview video")?.readyState >= 2,
  );
  await video.evaluate(async (v) => {
    v.currentTime = 5.5;
    await v.play();
  });
  await player.getByText("What happened at the end?").waitFor();
  assert.equal(await player.getByText("The lane closed.").count(), 0);
  await answer.fill("The defender moved over.");
  await button(player, "Show explanation").tap();
  await player.getByText("The lane closed.").waitFor();
  await video.evaluate((v) => (v.currentTime = 1));
  await phone.waitForFunction(() => {
    const v = document.querySelector(".lessonReview video");
    return v?.paused && v.ended;
  });
  await button(player, "Continue lesson").tap();
  await answer.waitFor({ state: "detached" });
  // Let any scheduled play() and its native events run before checking the end.
  await video.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  assert.ok(
    await video.evaluate(
      (v) => v.ended && v.paused && v.currentTime === v.duration,
    ),
  );
  await button(player, "Replay question").tap();
  await phone.waitForFunction(() => {
    const v = document.querySelector(".lessonReview video");
    return v && !v.paused && v.currentTime < 2;
  });
  await video.evaluate((v) => (v.currentTime = v.duration));
  await answer.waitFor();
  assert.equal(await answer.inputValue(), "");
  assert.equal(await player.getByText("The lane closed.").count(), 0);
  await button(player, "Close").tap();
  await phone.goto(base + source);
  await watch(phone, p1.id);
  await phone.locator(".cinemaPlayer video").evaluate((v) => {
    v.pause();
    v.currentTime = 4;
  });
  await button(phone.locator(".compactGameViews"), "Discussion").tap();
  await button(phone, "Ask at this moment").tap();
  await pop
    .getByLabel("Question", { exact: true })
    .fill("Was I late on the cover?");
  await button(pop, "Send question").tap();
  await pop.getByText("Awaiting reply").waitFor();
  const link = phone.url();
  const key = new URL(link).hash.slice("#question=".length);
  assert.match(key, /^[a-f0-9-]+$/i);
  await host.reload();
  await host.getByRole("button", { name: /^Questions · [1-9]/ }).click();
  await desk.getByRole("button", { name: /Was I late/ }).click();
  await host.waitForFunction(
    () =>
      Math.abs(
        document.querySelector(".learningDialog video")?.currentTime - 4,
      ) < 0.05,
  );
  const secondCoach = await login(browser, "coach");
  await secondCoach.goto(link);
  const concurrent = secondCoach.locator(".learningDialog");
  const unsentReply = "Compare your angle with the next clip.";
  await concurrent.getByLabel("Reply", { exact: true }).fill(unsentReply);
  await desk
    .getByLabel("Reply", { exact: true })
    .fill("Your timing was right.");
  await button(desk, "Send reply").click();
  await desk.getByText(/Your timing was right/).waitFor();
  await secondCoach.evaluate(() => window.dispatchEvent(new Event("focus")));
  await concurrent.getByText(/Your timing was right/).waitFor();
  const retained = concurrent.getByRole("textbox", {
    name: "Your draft",
    exact: true,
  });
  assert.equal(await retained.inputValue(), unsentReply);
  assert.equal(await retained.isEditable(), false);
  assert.equal(await button(concurrent, "Send reply").count(), 0);
  assert.ok(await button(concurrent, "All questions").isDisabled());
  await button(concurrent, "Discard draft").click();
  await retained.waitFor({ state: "detached" });
  await button(concurrent, "All questions").click();
  await concurrent.getByRole("button", { name: /Was I late/ }).waitFor();
  await secondCoach.close();
  await phone.goto(base);
  await phone.getByRole("button", { name: /^Questions · [1-9]/ }).tap();
  await pop.getByRole("button", { name: /New reply/ }).tap();
  await pop.getByText(/Your timing was right/).waitFor();
  await phone.waitForFunction(
    () =>
      Math.abs(
        document.querySelector(".learningDialog video")?.currentTime - 4,
      ) < 0.05,
  );
  await pop.locator("video").evaluate((v) => (v.currentTime = 1));
  await button(pop, "Return to question time").tap();
  await phone.waitForFunction(
    () =>
      Math.abs(
        document.querySelector(".learningDialog video")?.currentTime - 4,
      ) < 0.05,
  );
  await phone.goto(link);
  await phone.reload();
  await pop.getByText(/Your timing was right/).waitFor();
  await phone.setViewportSize({ width: 320, height: 680 });
  assert.ok(await fits(phone));
  if (process.env.STUDIO_SCREENSHOTS)
    await pop.screenshot({
      path: process.env.STUDIO_SCREENSHOTS + "/question-reply.png",
    });
  await phone.evaluate(() => localStorage.setItem("filmhub-locale", "de"));
  await phone.reload();
  await button(pop, "Zurück zum Zeitpunkt der Frage").waitFor();
  assert.ok(
    await pop.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  );
  await outsider.goto(base + "/#question=" + key);
  await outsider.getByText("Question unavailable.").waitFor();
  assert.equal(await outsider.getByText(/Your timing was right/).count(), 0);
  assert.equal(await outsider.locator(".learningDialog video").count(), 0);
  // A later sign-in on this browser must not change who sends a draft.
  const shared = await login(browser, "member");
  await shared.goto(base + source);
  await watch(shared, p1.id);
  await shared.getByRole("tab", { name: "Discussion", exact: true }).click();
  await button(shared, "Ask at this moment").click();
  const older = shared.locator("dialog.learningDialog");
  const unsent = "Draft for the original account";
  await older.getByLabel("Question", { exact: true }).fill(unsent);
  await signIn(shared, "coach");
  const refused = shared.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/questions"),
  );
  await button(older, "Send question").click();
  assert.equal((await refused).status(), 409);
  await older.waitFor({ state: "detached" });
  const reviewed = await shared.request.get(api + "/api/questions", {
    headers: actorHeaders,
    failOnStatusCode: true,
  });
  assert.ok(!(await reviewed.text()).includes(unsent));
  await shared.close();
  // Withdraw this disposable player's membership while the reply is open.
  const manager = await login(browser, "manager");
  const club = (await get(manager, "/api/me")).organizations.find(
    (org) => org.is_admin,
  );
  await manager.request.delete(
    api +
      "/api/organizations/" +
      club.id +
      "/teams/" +
      identity.team_id +
      "/memberships/member",
    { headers: { Origin: base }, failOnStatusCode: true },
  );
  await phone.evaluate(() => window.dispatchEvent(new Event("focus")));
  await phone.waitForFunction(
    () =>
      !document.querySelector(".learningDialog video") &&
      !document.body.innerText.includes("Your timing was right."),
  );
  for (const uri of [
    "/api/questions",
    "/api/questions/" + key,
    "/api/films/" + p1.id + "/video",
  ]) {
    const denied = await phone.request.get(api + uri, {
      headers: uri.endsWith("/video") ? {} : playerHeaders,
    });
    if (uri === "/api/questions" && denied.ok())
      assert.deepEqual(await denied.json(), []);
    else if (denied.status() === 409 && uri.startsWith("/api/questions"))
      assert.deepEqual(await denied.json(), {
        detail: "Active team changed. Reload Film Hub.",
      });
    else
      assert.ok(
        [401, 403, 404].includes(denied.status()),
        uri + " " + denied.status(),
      );
  }
  // Revocation can trigger navigation in the original tab. Re-open the
  // bookmarked URL in a fresh tab using the same signed-in browser.
  const revoked = await browser.newPage({
    storageState: await phone.context().storageState(),
    ignoreHTTPSErrors: base.startsWith("https://"),
  });
  await revoked.goto(link);
  await revoked.waitForLoadState("networkidle");
  assert.equal(await revoked.getByText(/Your timing was right/).count(), 0);
  assert.equal(await revoked.locator(".learningDialog video").count(), 0);
  await revoked.close();
  await Promise.all([
    host.close(),
    phone.close(),
    outsider.close(),
    manager.close(),
  ]);
  console.log(
    "PASS off-ball tags, unique My snaps, private selection, coach pause at four seconds, replay, question links, inbox, reply, cross-team denial and mobile layout",
  );
};
