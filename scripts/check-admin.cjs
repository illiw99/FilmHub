// Browser regression against a running frontend. Requires Playwright/Chromium.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const base = process.env.NAVIGATION_BASE_URL || "http://127.0.0.1:3100";

for (const locale of ["en", "de"]) {
  test(`admin roster, tags and invitation (${locale})`, async () => {
    const browser = await chromium.launch({
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
    });
    const context = await browser.newContext({
      viewport: { width: 320, height: 900 },
    });
    const page = await context.newPage();
    await page.addInitScript(
      (lang) => localStorage.setItem("filmhub-locale", lang),
      locale,
    );
    const invitedEmail = "averylongstaffaccountinvitations@example.test";
    const users = [
      {
        id: "a",
        name: "Alice",
        email: "alice@example.com",
        role: "coach",
        team_id: "one",
        disabled: false,
        is_maintainer: true,
        tags: [],
        tags_version: 0,
        membership_id: "ma",
      },
      {
        id: "b",
        name: "Bob",
        email: "bob@example.com",
        role: "player",
        team_id: "two",
        disabled: true,
        is_maintainer: false,
        tags: ["Defense"],
        tags_version: 1,
        membership_id: "mb",
      },
    ];
    const teams = [
      { id: "one", name: "One" },
      { id: "two", name: "Two" },
      { id: "three", name: "Three" },
    ];
    const transfers = [];
    let sentInvite,
      createdMember,
      emailDelivered = false,
      writes = 0, resetRequests = 0, cancellations = 0;
    await context.route("**/config", (route) =>
      route.fulfill({ json: { apiUrl: `${base}/mock-api` } }),
    );
    await context.route("**/mock-api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace("/mock-api", "");
      if (path === "/api/me")
        return route.fulfill({
          json: {
            username: "Alice",
            role: "coach",
            mode: "accounts",
            team_id: "one",
            team_name: "One",
            is_maintainer: true,
          },
        });
      if (path === "/auth/status")
        return route.fulfill({ json: { mode: "accounts" } });
      if (
        [
          "/api/games",
          "/api/films",
          "/api/playbook",
          "/api/playbook-options",
          "/admin/audit",
        ].includes(path)
      )
        return route.fulfill({ json: [] });
      if (path === "/admin/teams") return route.fulfill({ json: teams });
      if (path === "/admin/teams/three/delete" && request.method()==="POST") {
        transfers.push(request.postDataJSON());
        teams.pop();
        return route.fulfill({json:{}});
      }
      if (path === "/admin/users" && request.method() === "POST") {
        createdMember = request.postDataJSON();
        return route.fulfill({ status: 201, json: {} });
      }
      if (path === "/admin/users") return route.fulfill({ json: users });
      if (path === "/admin/users/a/reset-password" && request.method() === "POST") {
        resetRequests++;
        return route.fulfill({json:{link:"https://example.test/#reset=single",expires_at:"2030-01-01T00:00:00Z"}});
      }
      if (path === "/admin/invitations/old-invite" && request.method()==="DELETE") {
        cancellations++;
        return route.fulfill({json:{}});
      }
      if (path === "/admin/diagnostics")
        return route.fulfill({
          json: {
            email_configured: false,
            email_delivery_failed: false,
            processing_failures: [],
          },
        });
      if (path === "/admin/invitations" && request.method() === "GET")
        return route.fulfill({
          json: [
            {
              id: "old-invite",
              email: invitedEmail,
              team_id: "two",
              role: "coach",
              expires_at: "2030-01-01T00:00:00Z",
            },
          ],
        });
      if (path === "/admin/invitations") {
        sentInvite = request.postDataJSON();
        return route.fulfill({
          json: {
            link: "https://example.test/#invite=secret",
            expires_at: "2030-01-01T00:00:00Z",
            delivered: emailDelivered,
          },
        });
      }
      if (
        path === "/admin/teams/one/members/a/tags" ||
        path === "/admin/teams/two/members/b/tags"
      ) {
        const body = request.postDataJSON();
        const user = path.includes("/members/a/") ? users[0] : users[1];
        writes++;
        if (
          body.version !== user.tags_version ||
          body.membership_id !== user.membership_id
        ) {
          return route.fulfill({
            status: 409,
            json: { detail: "Do not display this" },
          });
        }
        user.tags = body.tags;
        user.tags_version++;
        return route.fulfill({
          json: { tags: body.tags, tags_version: user.tags_version },
        });
      }
      return route.fulfill({ status: 404, json: { detail: path } });
    });
    try {
      await page.goto(base);
      await page
        .getByLabel(locale === "de" ? "Mein Profil" : "My profile", { exact: true })
        .click();
      await page
        .getByRole("button", {
          name: locale === "de" ? "Plattformverwaltung" : "Platform administration",
        })
        .click();
      const tabs = page.getByRole("tablist", {
        name: locale === "de" ? "Verwaltungsbereiche" : "Administration sections",
      });
      const tab = section => tabs.locator("#admin-tab-" + section);
      await page.locator("#admin-panel").waitFor();
      assert.equal(await tabs.getByRole("tab").count(), 6);
      await tab("users").press("End");
      assert.equal(await tab("diagnostics").getAttribute("aria-selected"), "true");
      await tab("diagnostics").press("ArrowRight");
      assert.ok(await tab("users").evaluate(el=>el === document.activeElement));
      for (const section of [
        "users",
        "create",
        "teams",
        "invitations",
        "audit",
        "diagnostics",
      ]) {
        await tab(section).click();
        assert.equal(await tab(section).getAttribute("aria-selected"), "true");
        assert.equal(await page.locator("#admin-panel").isVisible(), true);
        if (section === "invitations")
          await page.getByText(invitedEmail, { exact: true }).waitFor();
        if (section === "teams") {
          const heights=await page.locator(".adminTeams :is(label,button)").evaluateAll(nodes=>nodes.map(el=>el.clientHeight));
          assert.ok(Math.max(...heights) < 80, "Team actions and fields must not wrap vertically: " + heights);
          const deleteLabel = locale === "de" ? "Team löschen" : "Delete team";
          const transfer = id => page.locator("#destination-" + id);
          const remove = id => page.locator(".adminTeamRow").filter({has:transfer(id)})
            .getByRole("button", {name: deleteLabel, exact:true});
          assert.ok(await remove("one").isDisabled());
          assert.equal(await transfer("one").locator('option[value="one"]').count(), 0);
          await transfer("one").selectOption("three");
          assert.ok(await remove("one").isEnabled());
          assert.ok(await remove("three").isDisabled());
          await transfer("three").selectOption("two");
          const dialog=page.getByRole("alertdialog",{name:deleteLabel});
          await remove("three").click();
          await dialog.waitFor();
          const warning = await dialog.innerText();
          assert.match(warning, /Three.*Two/);
          assert.match(warning, locale === "de"
            ? /nur die Rolle und Tags des Zielteams/
            : /only their role and tags from the destination team/);
          assert.match(warning, locale === "de"
            ? /Einladungen und Beitrittscodes des gelöschten Teams werden ungültig/
            : /Invitations and join codes for the deleted team will stop working/);
          await page.keyboard.press("Escape");
          assert.deepEqual(transfers, []);
          await remove("three").click();
          await dialog.locator(".confirmAction").click();
          await transfer("three").waitFor({state:"detached"});
          assert.deepEqual(transfers,[{destination_team_id:"two"}]);
          assert.equal(await transfer("one").inputValue(), "");
          assert.ok(await remove("one").isDisabled());
          await tab("users").click();
          assert.equal(await page.locator(".adminConsole [role=alert]").count(), 0);
          await tab(section).click();
        }
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `${section} must fit the viewport`,
        );
      }
      await tab("users").click();
      assert.equal(await page.locator(".adminConsole :is(details, summary)").count(), 0);
      for (const width of [320,390,600,740,980,1024,1100,1440,1920]) {
        await page.setViewportSize({width,height:900});
        const issues = await page.locator(".adminConsole").evaluate(root => {
          const elements = root.querySelectorAll("button,input,select,.adminTableWrap");
          return Array.from(elements).filter(el=>{
            const box=el.getBoundingClientRect();
            return box.width > 0 && (box.x < 0 || box.right > innerWidth+1 ||
              (el.matches(".adminTableWrap,button") && el.scrollWidth>el.clientWidth+1));
          }).map(el=>el.outerHTML.slice(0,100));
        });
        assert.deepEqual(issues, [], locale + " at " + width + "px: " + JSON.stringify(issues));
        const layout = await page.locator(".adminConsole").evaluate(root => {
          const rect = selector => root.querySelector(selector).getBoundingClientRect();
          return {
            filterToggle: rect(".adminFiltersToggle").width,
            filterHeight: rect(".adminRosterFilters").height,
            positions: [...root.querySelectorAll(".adminRowActions")].map(group =>
              new Set([...group.querySelectorAll("button")].map(el=>el.getBoundingClientRect().top)).size),
            permissions:[...root.querySelectorAll(".adminPermission")].map(el=>el.getBoundingClientRect().height),
          };
        });
        assert.ok(layout.filterHeight < 70, "Filter bar should remain a single row");
        assert.equal(layout.filterToggle > 0, width<=980);
        assert.deepEqual(layout.positions, [1,1]);
        assert.equal(layout.permissions[0],layout.permissions[1]);
      }
      await page.setViewportSize({width:320,height:900});
      const roster = page.locator(".adminTable tbody");
      const search = page.getByLabel(
        locale === "de" ? "Konten suchen" : "Search accounts",
      );
      await search.fill("BOB");
      assert.equal(
        await roster
          .locator("tr")
          .filter({ hasText: "alice@example.com" })
          .count(),
        0,
      );
      assert.equal(
        await roster
          .locator("tr")
          .filter({ hasText: "bob@example.com" })
          .count(),
        1,
      );
      const account = roster.locator("tr").filter({ hasText: "bob@example.com" });

      const resetLabel=locale==="de"?"Reset-Link":"Reset link";
      assert.equal(await account.locator(".adminRowActions button:visible").count(), 3);
      assert.ok(await account.getByRole("button", {name:resetLabel}).isDisabled());
      const changes = [];
      page.on("request", (request) => {
        if (request.method() !== "GET" && request.url().includes("/admin/users/b"))
          changes.push(request.url());
      });
      for (const [label, danger] of [
        [locale === "de" ? "Aktivieren" : "Enable", false],
        [locale === "de" ? "Sitzungen widerrufen" : "Revoke sessions", true],
      ]) {
        const opener = account.getByRole("button", { name: label, exact: true });
        await opener.click();
        const dialog = page.getByRole("alertdialog", { name: label, exact: true });
        await dialog.waitFor();
        assert.equal(await dialog.getAttribute("data-danger"), String(danger));
        assert.match(await dialog.innerText(), /bob@example.com/);
        const [cancel, action] = await dialog.locator("button").evaluateAll((buttons) =>
          buttons.map((button) => {
            const { x, y, width, height } = button.getBoundingClientRect();
            return { x, y, width, height, focused: button === document.activeElement };
          }),
        );
        assert.ok(cancel.focused && !action.focused);
        assert.equal(cancel.y, action.y);
        assert.equal(cancel.height, action.height);
        assert.ok(Math.abs(cancel.width-action.width)<1);
        assert.ok(cancel.x > 0 && action.x + action.width < 320);
        assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "detached" });
        assert.ok(await opener.evaluate((el) => document.activeElement === el));
      }
      assert.deepEqual(changes, []);

      await search.fill("");
      const active=roster.locator("tr").filter({hasText:"alice@example.com"});
      const reset=active.getByRole("button",{name:resetLabel});
      await reset.click();
      const confirmation=page.getByRole("alertdialog", {name:resetLabel});
      await confirmation.waitFor();
      assert.match(await confirmation.innerText(), /alice@example.com/);
      await page.keyboard.press("Escape");
      assert.ok(await reset.evaluate(el=>document.activeElement===el));
      assert.equal(resetRequests, 0);
      await reset.click();
      await confirmation.getByRole("button",{name:resetLabel,exact:true}).click();
      const access=page.locator(".issuedLink input");
      await access.waitFor();
      assert.equal(resetRequests,1);
      assert.equal(await access.inputValue(),"https://example.test/#reset=single");
      assert.ok(await access.evaluate(el=>el===document.activeElement && el.readOnly));
      await page.getByRole("button",{name:locale==="de"?"Ausblenden":"Dismiss",exact:true}).click();
      await access.waitFor({state:"detached"});
      const filters = page.locator(".adminRosterFilters");
      const toggle=filters.locator(".adminFiltersToggle");
      await toggle.click();
      const filterGeometry=()=>filters.locator("#admin-account-search,.adminFiltersToggle,.adminClear").evaluateAll(nodes=>nodes.map(el=>{
        const {x,width,height}=el.getBoundingClientRect();return [x,width,height];
      }));
      const initial=await filterGeometry();
      await filters
        .getByRole("combobox", { name: "Team", exact: true })
        .selectOption("two");
      await filters
        .getByRole("combobox", {
          name: locale === "de" ? "Teamrolle" : "Team role",
          exact: true,
        })
        .selectOption("player");
      await filters
        .getByRole("combobox", { name: "Status", exact: true })
        .selectOption("disabled");
      assert.equal(
        await roster
          .locator("tr")
          .filter({ hasText: "bob@example.com" })
          .count(),
        1,
      );
      assert.equal(
        await roster
          .locator("tr")
          .filter({ hasText: "alice@example.com" })
          .count(),
        0,
      );
      await filters
        .getByRole("combobox", { name: "Status", exact: true })
        .selectOption("active");
      assert.equal(await toggle.locator(".adminFilterBadge").innerText(), "3");
      assert.deepEqual(await filterGeometry(), initial);
      await page
        .getByText(
          locale === "de" ? "Keine passenden Konten." : "No matching accounts.",
        )
        .waitFor();
      await filters
        .getByRole("combobox", { name: "Status", exact: true })
        .selectOption("");
      await filters
        .getByRole("combobox", {
          name: locale === "de" ? "Teamrolle" : "Team role",
          exact: true,
        })
        .selectOption("");
      await filters
        .getByRole("combobox", { name: "Team", exact: true })
        .selectOption("");
      await page
        .getByRole("combobox", {
          name: locale === "de" ? "Mitglieds-Tag" : "Member tag",
          exact: true,
        })
        .selectOption("Defense");
      assert.equal(
        await roster
          .locator("tr")
          .filter({ hasText: "bob@example.com" })
          .count(),
        1,
      );
      assert.equal(
        await roster
          .locator("tr")
          .filter({ hasText: "alice@example.com" })
          .count(),
        0,
      );
      await page
        .getByRole("combobox", {
          name: locale === "de" ? "Mitglieds-Tag" : "Member tag",
          exact: true,
        })
        .selectOption("");
      const editor = page.getByLabel(
        locale === "de"
          ? "Mitglieds-Tags für alice@example.com"
          : "Member tags for alice@example.com",
      );
      const form = page
        .getByRole("row")
        .filter({ hasText: "alice@example.com" })
        .locator(".memberTagsForm");
      const save = form.getByRole("button", {
        name: locale === "de" ? "Tags speichern" : "Save tags",
      });
      await editor.scrollIntoViewIfNeeded();
      const boxes = await form.evaluate((el) => {
        const identity = el
          .closest("tr").querySelector(".adminIdentity")
          .getBoundingClientRect();
        const input = el.querySelector("input").getBoundingClientRect();
        return {
          identity: { left: identity.left, right: identity.right },
          input: { left: input.left, right: input.right },
        };
      });
      assert.ok(
        boxes.identity.left >= 0 &&
          boxes.identity.right <= 320 &&
          boxes.input.left >= 0 && boxes.input.right <= 320,
      );
      await editor.fill("Captain, captain");
      await save.click();
      await form.getByRole("alert").waitFor();
      assert.equal(writes, 0);
      await editor.fill("Captain, Offense");
      await save.click();
      await page
        .getByRole("combobox", {
          name: locale === "de" ? "Mitglieds-Tag" : "Member tag",
          exact: true,
        })
        .selectOption("Captain");
      assert.equal(
        await roster
          .locator("tr")
          .filter({ hasText: "bob@example.com" })
          .count(),
        0,
      );
      await editor.fill("Draft");
      users[0].tags = ["Remote"];
      users[0].tags_version++;
      await page
        .getByRole("combobox", {
          name: locale === "de" ? "Mitglieds-Tag" : "Member tag",
          exact: true,
        })
        .selectOption("");
      const bobForm = roster
        .locator("tr")
        .filter({ hasText: "bob@example.com" })
        .locator(".memberTagsForm");
      await bobForm.locator("input").fill("Defense, Special");
      await bobForm
        .getByRole("button", {
          name: locale === "de" ? "Tags speichern" : "Save tags",
        })
        .click();
      await page
        .getByRole("status")
        .filter({
          hasText:
            locale === "de" ? "Änderungen gespeichert." : "Changes saved.",
        })
        .waitFor();
      assert.equal(await editor.inputValue(), "Draft");
      await save.click();
      await form.getByRole("alert").waitFor();
      assert.equal(await editor.inputValue(), "Draft");
      assert.deepEqual(users[0].tags, ["Remote"]);
      await form
        .getByRole("button", {
          name: locale === "de" ? "Liste neu laden" : "Reload roster",
        })
        .click();
      assert.equal(await editor.inputValue(), "Draft");
      await form.getByText(/Remote/).waitFor();
      assert.equal(await save.isDisabled(), true);
      users[0].tags = ["Newer"];
      users[0].tags_version++;
      const replace = form.getByRole("button", {
        name:
          locale === "de" ? "Gespeicherte Tags ersetzen" : "Replace saved tags",
      });
      await replace.click();
      assert.deepEqual(users[0].tags, ["Newer"]);
      await form
        .getByRole("button", {
          name: locale === "de" ? "Liste neu laden" : "Reload roster",
        })
        .click();
      await form.getByText(/Newer/).waitFor();
      await replace.click();
      await page
        .getByRole("combobox", {
          name: locale === "de" ? "Mitglieds-Tag" : "Member tag",
          exact: true,
        })
        .selectOption("Draft");
      await editor.fill("");
      await save.click();
      await page.waitForFunction(
        () =>
          document.querySelector(".adminRosterFilters label:last-child select")
            ?.value === "",
      );
      assert.equal(
        await roster
          .locator("tr")
          .filter({ hasText: "bob@example.com" })
          .count(),
        1,
      );
      await editor.fill("Keep orphan");
      users[0].team_id = "two";
      users[0].membership_id = "replacement";
      users[0].tags = [];
      users[0].tags_version = 0;
      await bobForm.locator("input").fill("Defense");
      await bobForm
        .getByRole("button", {
          name: locale === "de" ? "Tags speichern" : "Save tags",
        })
        .click();
      await page.getByText("Keep orphan", { exact: false }).first().waitFor();
      assert.equal(
        await roster
          .locator("tr")
          .filter({ hasText: "alice@example.com" })
          .locator(".memberTagsForm")
          .count(),
        0,
      );
      await page
        .getByRole("button", {
          name: locale === "de" ? "Entwurf verwerfen" : "Discard draft",
        })
        .click();
      await tab("create").click();
      await page.locator("#member-email").fill("invalid-email");
      assert.equal(
        await page
          .locator("#member-email")
          .evaluate((input) => input.validity.typeMismatch),
        true,
      );
      await page.locator("#member-email").fill("new-member@example.com");
      assert.equal(
        await page
          .locator("#member-email")
          .evaluate((input) => input.validity.valid),
        true,
      );
      await page.locator("#member-password").fill("a secure password");
      await page.locator("#member-team").selectOption("one");
      await page.locator("#member-role").selectOption("coach");
      await page.locator(".adminForm button").click();
      await page
        .getByRole("status")
        .filter({
          hasText: locale === "de" ? "Mitglied erstellt" : "Member created",
        })
        .waitFor();
      assert.deepEqual(createdMember, {
        email: "new-member@example.com",
        password: "a secure password",
        team_id: "one",
        role: "coach",
      });
      assert.equal(await page.locator("#member-password").inputValue(), "");
      await tab("invitations").click();
      const cancelInvite=locale==="de"?"Einladung stornieren":"Cancel invitation";
      await page.getByRole("button", {name:cancelInvite,exact:true}).click();
      const warning=page.getByRole("alertdialog",{name:cancelInvite});
      await warning.waitFor();
      assert.ok((await warning.innerText()).includes(invitedEmail));
      await page.keyboard.press("Escape");
      assert.equal(cancellations,0);
      await page.locator("#invite-email").fill("new@example.com");
      await page.locator("#invite-team").selectOption("one");
      await page.locator("#invite-role").selectOption("player");
      await page.locator(".inviteForm button").click();
      await page
        .getByLabel(
          locale === "de" ? "Einmaliger Zugangslink" : "Single-use access link",
        )
        .waitFor();
      assert.deepEqual(sentInvite, {
        email: "new@example.com",
        role: "player",
        team_id: "one",
      });
      await page
        .getByRole("status")
        .filter({
          hasText:
            locale === "de"
              ? "E-Mail wurde nicht gesendet"
              : "Email was not sent",
        })
        .waitFor();
      emailDelivered = true;
      await page.locator(".inviteForm button").click();
      await page
        .getByRole("status")
        .filter({
          hasText:
            locale === "de"
              ? "Einladung per E-Mail gesendet"
              : "Invitation email sent",
        })
        .waitFor();
      await page
        .getByRole("button", {
          name: locale === "de" ? "Link neu ausstellen" : "Reissue link",
        })
        .click();
      assert.deepEqual(sentInvite, {
        email: invitedEmail,
        role: "coach",
        team_id: "two",
      });
      await page.getByRole("button",{name:cancelInvite,exact:true}).click();
      await warning.getByRole("button",{name:cancelInvite,exact:true}).click();
      await page.getByRole("status").filter({hasText:locale==="de"?"Änderungen gespeichert.":"Changes saved."}).waitFor();
      assert.equal(cancellations,1);
    } finally {
      await context.close();
      await browser.close();
    }
  });
}

test("maintainer section survives reload and browser Back from profile", async (t) => {
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  await page.route("**/config", route => route.fulfill({ json: { apiUrl: base + "/mock-api" } }));
  await page.route("**/mock-api/**", route => {
    const path = new URL(route.request().url()).pathname.replace("/mock-api", "");
    if (path === "/api/me") return route.fulfill({ json: {
      username: "Maintainer", user_id: "one", role: "coach", mode: "accounts",
      team_id: "team", team_name: "Test", is_maintainer: true,
    }});
    if (path === "/admin/diagnostics") return route.fulfill({json: {
      email_configured:false, processing_failures:[],
    }});
    return route.fulfill({json: []});
  });
  const auditURL = base + "/profile/admin?section=audit";
  const audit = page.getByRole("tab", {name: "Audit history", exact: true});
  const profile = page.getByLabel("My profile", {exact:true});
  async function expectAudit() {
    await page.waitForURL(auditURL);
    await page.getByRole("tabpanel", {name:"Audit history"}).waitFor();
    assert.equal(await audit.getAttribute("aria-selected"), "true");
  }
  await page.goto(base);
  await profile.click();
  await page.getByRole("button", {name:"Platform administration"}).click();
  await page.waitForURL(base + "/profile/admin");
  const historyLength = await page.evaluate(() => history.length);
  await audit.click();
  await expectAudit();
  assert.equal(await page.evaluate(() => history.length), historyLength);
  await page.reload();
  await expectAudit();
  await profile.click();
  await page.waitForURL(base + "/profile");
  await page.getByRole("button", {name:"Platform administration"}).waitFor();
  await page.goBack();
  await expectAudit();
});

for (const locale of ["en", "de"]) {
  test(`maintainer edits member login, name, password and photo safely (${locale})`, async t => {
    const browser = await chromium.launch({
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
    page.setDefaultTimeout(5000);
    await page.addInitScript(lang => localStorage.setItem("filmhub-locale", lang), locale);
    const de = locale === "de";
    const originalEmail = de ? "a".repeat(60) + "@" + ("b".repeat(60) + ".").repeat(3) + "test" : "jordan@example.test";
    const member = {
      id: "member", name: "Jordan Lee", email: originalEmail, team_id: "one",
      role: "player", disabled: false, is_maintainer: false, membership_id: "member-one",
      tags: ["Receiver"], tags_version: 0, avatar_version: null,
    };
    const changes = [], photos = [];
    let conflict = false;
    await page.route("**/config", route => route.fulfill({ json: { apiUrl: base + "/mock-api" } }));
    await page.route("**/mock-api/**", route => {
      const request=route.request();
      const url=new URL(request.url());
      const path=url.pathname.replace("/mock-api", "");
      if (path === "/api/me") return route.fulfill({ json: {
        username: "Maintainer", user_id: "owner", role: "coach", mode: "accounts",
        team_id: "one", team_name: "Test", is_maintainer: true,
      }});
      if (path === "/admin/users") return route.fulfill({json:[member]});
      if (path === "/admin/teams") return route.fulfill({json:[{id:"one",name:"Test"}]});
      if (path === "/admin/diagnostics") return route.fulfill({json:{processing_failures:[]}});
      if (path === "/admin/users/member/profile") {
        assert.equal(request.method(),"PATCH");
        const payload=request.postDataJSON();
        changes.push(payload);
        if (conflict) return route.fulfill({status:409,json:{detail:"This email is already in use."}});
        if (payload.first_name) {
          member.name = [payload.first_name,payload.last_name].filter(Boolean).join(" ");
          for(const key of ["first_name","last_name","jersey_number","position"]) member[key]=payload[key];
        }
        if (payload.email) member.email=payload.email;
        return route.fulfill({json:member});
      }
      if (path === "/admin/users/member/avatar") {
        assert.equal(url.searchParams.get("expected_actor_id"),"owner");
        assert.equal(url.searchParams.get("version"),member.avatar_version||"none");
        const method=request.method();
        photos.push(method);
        if (method === "PUT") {
          assert.equal(request.headers()["content-type"],"image/png");
          member.avatar_version="new-photo";
          return route.fulfill({json:{avatar_version:member.avatar_version}});
        }
        assert.equal(method,"DELETE");
        member.avatar_version=null;
        return route.fulfill({status:204});
      }
      return route.fulfill({json:[]});
    });
    await page.goto(base+"/profile/admin");
    const edit = page.getByRole("button",{name:(de?"Konto bearbeiten: ":"Edit user: ")+member.email,exact:true});
    const editor=page.getByRole("dialog",{name:de?"Konto bearbeiten":"Edit user",exact:true});
    const name=editor.locator("#admin-member-first-name");
    const last=editor.locator("#admin-member-last-name");
    const jersey=editor.locator("#admin-member-jersey-number");
    const position=editor.locator("#admin-member-position");
    const email=editor.locator("#admin-member-email");
    const password=editor.locator("#admin-member-new-password");
    const repeat=editor.locator("#admin-member-repeat");
    const current=editor.locator("#admin-member-current");
    const save=editor.getByRole("button",{name:de?"Änderungen speichern":"Save changes",exact:true});
    const drafts=page.locator(".memberTagsForm input");
    await drafts.fill("Keep draft");
    await edit.click();
    assert.equal(await name.inputValue(),"Jordan");
    assert.equal(await last.inputValue(),"Lee");
    assert.ok(await editor.evaluate(el=>{
      const rect=selector=>el.querySelector(selector).getBoundingClientRect();
      return rect("footer").y-rect(".memberEditPhoto").bottom<=21 && rect("header").bottom+21>=rect("label").y;
    }),"The account dialog should fit its contents");
    assert.ok(await save.isDisabled());
    await name.fill("Discard");
    await page.keyboard.press("Escape");
    await editor.waitFor({state:"detached"});
    await page.waitForFunction(()=>document.activeElement?.classList.contains("adminEditUser"));
    assert.ok(await edit.evaluate(el=>document.activeElement===el));
    assert.deepEqual(changes, []);
    await edit.click();
    await name.fill("  Jordan Blake  ");
    await last.fill(" Moore ");
    await jersey.fill("09");
    await position.fill("Safety");
    assert.equal(await current.count(),0);
    await save.click();
    await editor.waitFor({state:"detached"});
    await page.waitForFunction(()=>document.activeElement?.classList.contains("adminEditUser"));
    assert.ok(await edit.evaluate(el=>document.activeElement===el));
    assert.deepEqual(changes,[{expected_actor_id:"owner",expected_name:"Jordan Lee",expected_email:member.email,
      expected_profile:{first_name:null,last_name:null,jersey_number:null,position:null},
      first_name:"Jordan Blake",last_name:"Moore",jersey_number:"09",position:"Safety"}]);
    assert.equal(await drafts.inputValue(),"Keep draft");
    await edit.click();
    assert.deepEqual(await Promise.all([name,last,jersey,position].map(el=>el.inputValue())),["Jordan Blake","Moore","09","Safety"]);
    await email.fill("NEW@example.test");
    await editor.getByRole("button",{name:de?"Passwort ändern":"Change password"}).click();
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:width===390?390:740});
      assert.ok(await editor.evaluate(node=>{
        const box=node.getBoundingClientRect();
        const footer=node.querySelector("footer").getBoundingClientRect();
        return box.x>=0&&box.y>=0&&box.right<=innerWidth+1&&box.bottom<=innerHeight+1&&
          footer.bottom<=box.bottom+1&&node.scrollWidth<=node.clientWidth+1;
      }));
    }
    await password.fill("new member password");
    await repeat.fill("different password");
    await current.fill("maintainer secret");
    await save.click();
    await editor.getByRole("alert").waitFor();
    assert.equal(changes.length,1);
    await repeat.fill("new member password");
    conflict=true;
    await save.click();
    await editor.getByText(de?"Diese E-Mail-Adresse ist bereits vergeben.":"This email is already in use.").waitFor();
    for(const input of [password,repeat,current]) assert.equal(await input.inputValue(),"");
    assert.equal(await email.inputValue(),"NEW@example.test");
    assert.equal(await editor.locator("#admin-editor-login").getAttribute("title"),originalEmail);
    // Scrolling a native fieldset can paint fields over the footer in Chromium.
    // Test actual hit targets with both a visible error and a long login identifier.
    for(const [width,height] of [[320,568],[568,320],[390,400]]) {
      await page.setViewportSize({width,height});
      for (const input of [name,last,jersey,position,email,password,repeat,current]) {
        await input.focus();
        // A mobile browser may finish scrolling the focused field on a later frame.
        await page.waitForFunction(id=>{
          const el=document.getElementById(id);
          const rect=el.getBoundingClientRect();
          return el===document.activeElement && el===document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
        },await input.getAttribute("id"));
      }
      assert.ok(await editor.evaluate(el=>{
        const area=el.querySelector(".memberEditScroll").getBoundingClientRect();
        const footer=el.querySelector("footer").getBoundingClientRect();
        return area.height>=90 && area.bottom<=footer.top+1 && footer.bottom<=innerHeight &&
          [...el.querySelectorAll("footer button, footer [role=alert]")].every(control=>{
            const box=control.getBoundingClientRect();
            return control.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
          });
      }),`Editor feedback or actions covered at ${width}×${height}`);
    }
    conflict=false;
    await password.fill("new member password");
    await repeat.fill("new member password");
    await current.fill("maintainer secret");
    await save.click();
    await editor.waitFor({state:"detached"});
    assert.deepEqual(changes[2],{
      expected_actor_id:"owner", expected_name:"Jordan Blake Moore", expected_email:originalEmail,
      new_password:"new member password", current_password:"maintainer secret", email:"NEW@example.test",
    });
    assert.equal(await drafts.inputValue(),"Keep draft");
    await page.locator(".adminEditUser").click();
    await editor.locator('input[type="file"]').setInputFiles({name:"photo.png",mimeType:"image/png",buffer:Buffer.from("photo fixture")});
    const approve=page.locator(".confirmAction");
    await approve.click();
    const remove=editor.getByRole("button",{name:de?"Foto entfernen":"Remove photo"});
    await remove.click();
    await approve.waitFor();
    await page.keyboard.press("Escape");
    await approve.waitFor({state:"detached"});
    assert.deepEqual(photos,["PUT"]);
    await remove.click();
    await approve.click();
    await remove.waitFor({state:"detached"});
    assert.deepEqual(photos,["PUT","DELETE"]);
    assert.doesNotMatch(page.url(),/secret|password|photo/);
    await editor.getByRole("button",{name:de?"Abbrechen":"Cancel"}).click();
    await editor.waitFor({state:"detached"});
  });
}

test("maintainers add a second team and scope role, tags, filters and removal to that membership", async (t) => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
  const teams = [{ id: "one", name: "Men" }, { id: "two", name: "Women" }];
  const first = { team_id: "one", membership_id: "m1", role: "player", tags: ["Defense"], tags_version: 0 };
  const person = { ...first, memberships: [first], id: "user", name: "Sam Lee", email: "sam@example.test", disabled: false, is_maintainer: false };
  const calls = [];
  await page.route("**/config", (route) => route.fulfill({ json: { apiUrl: base + "/mock-api" } }));
  await page.route("**/mock-api/**", (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace("/mock-api", "");
    if (path === "/api/me") return route.fulfill({json: {
      mode: "accounts", username: "Alex", user_id: "owner", role: "coach", team_id: "one", is_maintainer: true,
    }});
    if (path === "/admin/users") return route.fulfill({ json: [person] });
    if (path === "/admin/teams") return route.fulfill({ json: teams });
    if (path === "/admin/diagnostics") return route.fulfill({ json: { processing_failures: [] } });
    if (req.method() === "GET") return route.fulfill({json: []});
    const body = req.postDataJSON();
    calls.push([path, req.method(), body]);
    if (path === "/admin/teams/two/members/user" && req.method() === "POST") {
      person.memberships.push({ team_id: "two", role: body.role, membership_id: "m2", tags: ["Offense"], tags_version: 0 });
    } else if (path === "/admin/teams/two/memberships/m2" && req.method() === "PATCH") {
      person.memberships[1].role = body.role;
    } else if (path === "/admin/teams/two/memberships/m2" && req.method() === "DELETE") {
      person.memberships.pop();
    } else if (path === "/admin/teams/two/members/user/tags" && req.method() === "PUT") {
      person.memberships[1].tags = body.tags;
      person.memberships[1].tags_version++;
    } else return route.fulfill({ status:404 });
    return route.fulfill({json:{}});
  });
  await page.goto(base + "/profile/admin");
  const open = page.getByRole("button", {name: "Memberships: sam@example.test"});
  const panel = page.getByRole("dialog", { name: "Memberships" });
  await open.click();
  assert.ok(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth));
  await panel.getByLabel("Add team").selectOption("two");
  await panel.getByLabel("Team role").selectOption("coach");
  await panel.getByRole("button", {name: "Assign team"}).click();
  const picker = page.getByRole("combobox", {name:"Team for sam@example.test", exact:true});
  await picker.selectOption("two");
  const role = page.getByRole("combobox", {name:"Team role for sam@example.test",exact:true});
  const tags = page.getByLabel("Member tags for sam@example.test");
  assert.equal(await role.inputValue(),"coach");
  assert.equal(await tags.inputValue(),"Offense");
  await page.locator(".adminFiltersToggle").click();
  const filters = page.locator("#admin-account-filters");
  await filters.getByRole("combobox",{name:"Team",exact:true}).selectOption("two");
  await filters.getByRole("combobox",{name:"Member tag",exact:true}).selectOption("Defense");
  await page.getByText("No matching accounts.").waitFor();
  await page.locator(".adminClear").click();
  assert.equal(await role.locator('option[value="manager"]').count(),0);
  await role.selectOption("player");
  await page.locator(".confirmAction").click();
  await page.waitForFunction(() => document.querySelector(".adminRoster td:nth-child(3) select")?.value === "player");
  await tags.fill("QB");
  await page.getByRole("button", {name:"Save tags"}).click();
  await open.click();
  await panel.getByRole("button",{name:"Remove from team: Women"}).click();
  await page.locator(".confirmAction").click();
  await page.waitForFunction(() => document.querySelector(".adminTeamPicker select")?.value === "one");
  assert.deepEqual(calls, [
    ["/admin/teams/two/members/user","POST",{role:"coach"}],
    ["/admin/teams/two/memberships/m2","PATCH",{role:"player"}],
    ["/admin/teams/two/members/user/tags","PUT",{tags:["QB"],version:0,membership_id:"m2"}],
    ["/admin/teams/two/memberships/m2","DELETE",null],
  ]);
  assert.equal(await role.inputValue(),"player");
  assert.equal(await tags.inputValue(),"Defense");
});

for (const locale of ["en", "de"]) {
  test(`maintainer health, alerts and logical storage (${locale})`, async t => {
    const browser = await chromium.launch({
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 320, height: 900 } });
    page.setDefaultTimeout(6000);
    const de = locale === "de";
    await page.clock.install();
    await page.addInitScript(lang => {
      localStorage.setItem("filmhub-locale", lang);
      localStorage.setItem("filmhub-theme", lang === "en" ? "light" : "dark");
    }, locale);
    const gib = 1024 ** 3;
    const at = "2026-03-15T12:15:00Z";
    const snapshot = {
      checked_at: at,
      disk: { total_bytes: 100*gib, used_bytes: 96*gib, free_bytes: 4*gib, low: true },
      worker: { online: false, last_seen: at },
      queue: { queued: 123, processing: 1, failed: 1, deleting: 3 },
      processing_failures: [{ id: "film-7", team_id: "one", error: "private" }],
      email_configured: true, email_delivery_failed: false, alerts: "failed",
      backups: {
        backup: { at, success: true, duration_seconds: 45, stale: true },
        verify: { at, success: false, duration_seconds: 152 },
      },
    };
    let storageReads = 0, fail = false, writes = 0, polls = 0;
    await page.route("**/config", route => route.fulfill({ json: { apiUrl: base + "/mock-api" } }));
    await page.route("**/mock-api/**", route => {
      const path = new URL(route.request().url()).pathname.replace("/mock-api", "");
      if (path === "/api/me") return route.fulfill({ json: {
        username: "Maintainer", user_id: "ops", mode: "accounts", is_maintainer: true,
        role: "coach", team_id: "one", team_name: "Falcons", organizations: [],
        memberships: [{ team_id: "one", team_name: "Falcons", role: "coach" }],
      }});
      if (path === "/admin/teams") return route.fulfill({ json: [{ id: "one", name: "Falcons" }] });
      if (path.startsWith("/admin/diagnostics") && route.request().method() !== "GET") writes++;
      if (path === "/admin/diagnostics") {
        polls++;
        if (fail) return route.fulfill({ status: 503, json: { detail: "private" } });
        return route.fulfill({ json: snapshot });
      }
      if (path === "/admin/diagnostics/storage") {
        storageReads++;
        if (storageReads === 1) return route.fulfill({ status: 503, json: { detail: "private" } });
        return route.fulfill({ json: [{ id: "club", name: "Far North Club", teams: [
          { id: "one", name: "Falcons", films: 5, original_bytes: 3*gib, playback_bytes: 2*gib },
          { id: "two", name: "Thunder".repeat(15), trash: true, films: 1, original_bytes: gib, playback_bytes: 0, incomplete: true },
        ] }] });
      }
      return route.fulfill({ json: [] });
    });
    await page.goto(base + "/profile/admin?section=diagnostics");
    const report = page.locator(".adminDiagnostics");
    await report.getByText("4 GiB", { exact: true }).waitFor();
    assert.equal(storageReads, 0);
    const queueRows = await report.locator(".healthQueue dt").evaluateAll(items =>
      items.map(item => item.getBoundingClientRect().top)
    );
    assert.equal(queueRows[0], queueRows[1]);
    assert.equal(queueRows[2], queueRows[3]);
    assert.ok(queueRows[0] < queueRows[2]);
    assert.equal(await page.locator(".localeSwitch option:checked").innerText(), de ? "DE" : "EN");
    await report.getByText(de ? "Überfällig" : "Overdue").waitFor();
    await report.getByText(de ? "Kein Signal vom Worker" : "No worker heartbeat").waitFor();
    assert.equal(await report.getByRole("progressbar").evaluate(el => el.value / el.max), 0.96);
    await report.locator("summary").first().press("Enter");
    const retry = page.getByRole("button", { name: de ? "Erneut versuchen" : "Retry", exact: true });
    await retry.click();
    await report.getByText("6 GiB*", { exact: true }).waitFor();
    await report.getByText(de ? /Papierkorb$/ : /Trash$/).waitFor();
    await report.locator("summary").last().click();
    await report.getByText("Film film-7").waitFor();
    assert.ok(!(await report.innerText()).includes("private"));
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => window.scrollTo(0, 0));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok(await report.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    fail = true;
    await page.getByRole("button", { name: de ? "Aktualisieren" : "Refresh", exact: true }).click();
    await retry.waitFor();
    assert.ok(await report.getByText("4 GiB", { exact: true }).isVisible());
    fail = false;
    snapshot.worker.online = true;
    snapshot.backups = {};
    snapshot.processing_failures = [];
    snapshot.queue.failed = 0;
    snapshot.alerts = "off";
    snapshot.disk = null;
    await retry.click();
    await report.getByText("Worker online").waitFor();
    await report.getByText(de ? /Speicher nicht verfügbar/ : /Storage unavailable/).waitFor();
    assert.equal(await report.getByText(de ? "Nicht eingerichtet" : "Not configured").count(), 2);
    const previousPolls = polls;
    const previousReads = storageReads;
    snapshot.queue.queued = 127;
    await page.clock.fastForward(31000);
    await report.getByText("127", { exact: true }).waitFor();
    assert.equal(polls, previousPolls + 1);
    assert.equal(storageReads, previousReads, "automatic polls skip playback file scans");
    assert.equal(writes, 0);
  });
}
