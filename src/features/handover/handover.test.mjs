// The shelf above the chat and the requests that go to paired agents (docs/chat-panel.md), with a real browser and passkeys.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, useBrowser } from "../../../tests/browser.mjs";
import { agentAt, APP, owner, pair, person, rpc, write } from "../../../tests/people.mjs";
import { ask } from "../../../tests/site.mjs";

const CODE = "a-setup-code-for-the-tests",
  shots = process.env.SHOTS;
useBrowser({ ADMIN_CODE: CODE });
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const send = async (page, text) => {
  await page.getByLabel("Message to the agent").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
};
const suggest = async (app, given = {}) =>
  ask(`${app}/_fabric/pull-requests`, {
    method: "POST",
    headers: { origin: "" },
    body: { note: "Say hello", name: "Helper", base: (await ask(`${app}/_fabric/source`)).json.version, changes: [{ path: "app/index.js", old: "<h1>Notes</h1>", new: "<h1>Hello</h1>" }], ...given },
  });

test("someone pairs an agent from the chat, hands it a request, and reads what came of it", async () => {
  const ada = await owner("Ada"),
    { page } = ada;
  await page.goto(ada.app);
  await page.getByText("No agent is paired yet").waitFor();
  assert.ok(await page.getByLabel("Send to").isHidden());
  const [small] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Pair an agent" }).click()]);
  await small.getByRole("button", { name: "Make a code" }).click();
  await small.locator("#done").waitFor();
  const text = await small.locator("#text").textContent();
  assert.match(text, /Then wait for what I ask in the app's chat: call the tool wait_for_request/);
  await page.getByText("Waiting for the agent to pair…").waitFor();
  const [, to, code] = /POST to (\S+) .*"code": "([^"]+)"/.exec(text),
    { token } = (await ask(to, { body: { code, name: "Claude Code" } })).json,
    use = agentAt(ada.app, token);
  await page.getByText("Claude Code can work here now").waitFor();
  await small.getByRole("button", { name: "Close this window" }).waitFor();
  await Promise.all([small.waitForEvent("close"), small.getByRole("button", { name: "Close this window" }).click()]);

  // It waits, and gets the request at once.
  const next = use("wait_for_request");
  await page.getByRole("button", { name: "Claude Code, waiting for work" }).waitFor({ timeout: 20_000 });
  assert.match(await page.getByLabel("Send to").evaluate((one) => one.selectedOptions[0].textContent), /^Claude Code/);
  const began = Date.now();
  await send(page, "Make it a list of notes");
  const { request, note } = await next;
  assert.ok(Date.now() - began < 5000);
  assert.equal(request.text, "Make it a list of notes");
  assert.deepEqual([request.app, request.url], [ada.id, `${ada.app}/`]);
  assert.match(note, /ask the person first/);
  await page.getByText("Claude Code started just now").waitFor();
  assert.equal(await page.getByLabel("Message to the agent").inputValue(), "");
  await shot(page, "shelf-1-handed");
  assert.equal((await use("wait_for_request")).request.id, request.id); // It wasn't finished.
  await use("publish", { base: (await use("list_files")).version, note: "Make notes", changes: write(APP) });
  await use("finish_request", { id: request.id, answer: "It lists your notes now. <b>x</b>" });
  await use("finish_request", { id: request.id, answer: "Again" }, true);
  await page.getByText("It lists your notes now. <b>x</b>").waitFor();
  await shot(page, "shelf-2-finished");
  await page.getByRole("button", { name: "Show the app as it is now" }).click();
  await page.getByRole("heading", { name: "Notes" }).waitFor();
  await page.getByRole("button", { name: "Clear" }).click();
  await page.getByText("It lists your notes now.").waitFor({ state: "detached" });

  // The page's agent is still there, and gets what is sent to it.
  await page.getByLabel("Send to").selectOption("page");
  await send(page, "Hi");
  await page.getByRole("heading", { name: "Bring your own agent" }).waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: /^Claude Code/ }).click();
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.locator("dialog").getByRole("button", { name: "Disconnect" }).click();
  await page.getByText("No agent is paired yet").waitFor();
  assert.equal((await rpc(ada.app, token, "tools/list")).status, 401);
  assert.deepEqual(ada.problems, []);
});

test("the owner reads, accepts and answers what waits in the chat, or hands it to an agent", async () => {
  const bo = await owner("Bo"),
    { page } = bo,
    use = agentAt(bo.app, await pair(bo, bo.id, "Codex"));
  await use("publish", { base: (await use("list_files")).version, note: "Make notes", changes: write(APP) });
  const write1 = await ask(`${bo.app}/_fabric/inbox`, { method: "POST", body: "Does it work offline? <b>x</b>", headers: { origin: "", "content-type": "text/plain" } });
  assert.equal(write1.status, 202);
  assert.equal((await suggest(bo.app)).status, 201);
  await page.goto(bo.app);
  await page.getByRole("button", { name: "2 waiting for you" }).click();
  await page.getByText("Does it work offline? <b>x</b>").waitFor();
  await page.getByLabel("Your answer").fill("Yes, it");
  await page.getByRole("button", { name: "Read the changes" }).click();
  await page.getByText("<h1>Hello</h1>").waitFor();
  await shot(page, "shelf-3-waiting");
  // Something new doesn't take away what is being written.
  await suggest(bo.app, { note: "Add a file", changes: [{ path: "app/extra.txt", new: "more" }] });
  await page.getByRole("button", { name: "3 waiting for you" }).waitFor({ timeout: 30_000 });
  assert.equal(await page.getByLabel("Your answer").inputValue(), "Yes, it");
  await page.getByLabel("Your answer").fill("Yes, it does.");
  await page.locator(".item").filter({ hasText: "offline" }).getByRole("button", { name: "Send" }).click();
  await page.getByRole("button", { name: "2 waiting for you" }).waitFor();
  assert.match((await ask(write1.headers.location)).text, /owner: Yes, it does\./);

  await page.locator(".item").filter({ hasText: "Add a file" }).getByRole("button", { name: "Hand to an agent" }).click();
  await page.getByText("Waits until Codex asks for work").waitFor();
  const { request } = await use("wait_for_request"),
    [, id] = /suggestion (\S+) in/.exec(request.text);
  assert.doesNotMatch(request.text, /Add a file/); // A stranger wrote that.
  await use("decline_suggestion", { id, answer: "Not now" });
  await use("finish_request", { id: request.id, answer: "I declined it." });
  await page.getByText("I declined it.").waitFor();

  await page.locator(".item").filter({ hasText: "Say hello" }).getByRole("button", { name: "Accept" }).click();
  await page.getByRole("heading", { name: "Hello" }).waitFor();
  await page.getByText("Accepted, and live.").waitFor();
  assert.deepEqual(bo.problems, []);
});

test("a request goes only to the agent it was handed to, and only from the owner", async () => {
  const [cy, dee] = [await owner("Cy"), await owner("Dee")],
    mine = await pair(cy, cy.id, "One"),
    other = await pair(cy, cy.id, "Two"),
    every = await pair(cy, null, "All");
  const hand = (page, body, step = "") => page.evaluate(async ([body, step]) => {
    const answer = await fetch(`/_fabric/handover${step}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: answer.status, body: await answer.json() };
  }, [body, step]);
  await cy.page.goto(cy.app);
  const { agents } = (await hand(cy.page)).body,
    id = (name) => agents.find((one) => one.name === name).id;
  assert.deepEqual(agents.map((one) => [one.name, one.every, one.state]).sort(), [["All", true, "away"], ["One", false, "away"], ["Two", false, "away"]]);
  assert.ok(!JSON.stringify(agents).includes("hash"));
  await dee.page.goto(cy.app);
  assert.equal((await hand(dee.page)).status, 403);
  assert.equal((await hand(dee.page, { agent: id("One"), text: "x" })).status, 403);
  await dee.page.goto(dee.app);
  assert.equal((await hand(dee.page, { agent: id("One"), text: "x" })).status, 404);
  assert.equal((await hand(dee.page, { agent: id("One") }, "/disconnect")).status, 404);
  assert.equal((await ask(`${cy.app}/_fabric/handover`, { method: "POST", headers: { authorization: `Bearer ${mine}`, origin: "" }, body: {} })).status, 403);

  const { body } = await hand(cy.page, { agent: id("One"), text: "For one" });
  await agentAt(cy.app, other)("finish_request", { id: body.id, answer: "Mine" }, true);
  // An agent for all apps asks on the main site, and says no app.
  await hand(cy.page, { agent: id("All"), text: "For all" });
  assert.equal((await agentAt(at.site, every)("wait_for_request")).request.text, "For all");
  assert.equal((await agentAt(cy.app, mine)("wait_for_request")).request.text, "For one");
  await hand(cy.page, { id: body.id }, "/remove");
  await agentAt(cy.app, mine)("finish_request", { id: body.id, answer: "Late" }, true);
});

test("on the homepage, an admin sees what waits in all their apps, and hands work to an agent of the homepage", async () => {
  const eve = await owner("Eve"),
    { page, call } = eve,
    use = agentAt(eve.app, await pair(eve, eve.id, "Codex"));
  await use("publish", { base: (await use("list_files")).version, note: "Make notes", changes: write(APP) });
  await suggest(eve.app);
  assert.equal((await call("/_fabric/handover")).status, 403);
  assert.equal((await call("/api/admin-code", { code: CODE })).status, 200);
  await pair(eve, null, "All");
  const home = agentAt(at.site, await pair(eve, "home", "Claude Code"));
  await page.goto(at.site);
  await page.getByRole("button", { name: "Change this app" }).click();
  await page.getByRole("button", { name: /^Claude Code/ }).waitFor();
  assert.equal((await call("/_fabric/handover")).body.agents.length, 1); // The one for all apps doesn't get the homepage.
  await page.getByRole("button", { name: "1 waiting for you" }).click();
  await page.getByRole("link", { name: "A new app" }).waitFor();
  await page.getByRole("button", { name: "Read the changes" }).click();
  await page.getByText("<h1>Hello</h1>").waitFor();
  await shot(page, "shelf-4-homepage");
  await page.getByRole("button", { name: "Accept" }).click();
  await page.getByText("Accepted, and live.").waitFor();
  assert.match((await ask(eve.app)).text, /<h1>Hello/);
  await page.getByLabel("Send to").selectOption({ index: 1 });
  await send(page, "Make the footer blue");
  await page.getByText("Waits until Claude Code asks for work").waitFor();
  assert.equal((await home("wait_for_request")).request.url, `${at.site}/`);
  await page.setViewportSize({ width: 390, height: 780 });
  await shot(page, "shelf-5-phone");
  // Someone else can't answer in this person's app.
  const fay = await person("Fay");
  await page.context().clearCookies();
  assert.equal((await call("/_fabric/inbox/items")).status, 401);
  await fay.page.goto(`${at.site}/sign-in`);
  await fay.signUp();
  await fay.page.getByRole("button", { name: "Sign out Fay" }).waitFor();
  assert.equal((await fay.call("/_fabric/inbox/decline", { app: eve.id, id: "x" })).status, 404);
  assert.deepEqual((await fay.call("/_fabric/inbox/items")).body.items, []);
});

test("an agent that was paired before works in another app and on the homepage after one tap, with the token it has", async () => {
  const gil = await owner("Gil"),
    { page, call } = gil,
    first = agentAt(gil.app, await pair(gil, gil.id, "Only here")),
    token = await pair(gil, null, "Claude Code"),
    home = agentAt(at.site, token),
    hal = await owner("Hal");
  assert.equal((await call("/api/admin-code", { code: CODE })).status, 200);
  await home("list_files", { app: "home" }, true);
  await page.goto(at.site);
  await page.getByRole("button", { name: "Change this app" }).click();
  await page.getByText("You have 2 agents, but not here yet").waitFor();
  const [small] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Use one here" }).click()]);
  await small.getByText("can change the homepage for everyone").first().waitFor();
  await shot(small, "also-1-offer");
  await small.getByRole("button", { name: "Use Claude Code for the homepage" }).click();
  await small.getByText("“Claude Code” can change the homepage now.").waitFor();
  assert.match(await small.locator("#text").textContent(), /with the token that you have.*_fabric\/mcp, with "home" as the app.*Then wait for what I ask/);
  await shot(small, "also-2-done");
  await small.getByRole("button", { name: "Close this window" }).click();
  await page.getByRole("button", { name: /^Claude Code/ }).waitFor();
  assert.ok((await home("list_files", { app: "home" })).files["app/page.html"]);
  assert.deepEqual((await home("list_apps")).map(({ app }) => app), ["home", gil.id]);
  await send(page, "Make the footer blue");
  assert.equal((await home("wait_for_request")).request.app, "home");

  // The one for a single app got nothing by that, and nobody gives an agent what isn't theirs.
  await first("list_files");
  const agents = (await call("/_fabric/agents")).body,
    [one, every] = ["Only here", "Claude Code"].map((name) => agents.find((agent) => agent.name === name));
  assert.deepEqual([one.also, every.also], [[], ["home"]]);
  assert.equal((await call("/_fabric/agents/also", { id: one.id, app: hal.id })).status, 403);
  assert.equal((await call("/_fabric/agents/also", { id: one.id })).status, 400);
  assert.equal((await hal.call("/_fabric/agents/also", { id: one.id, app: hal.id })).status, 404);
  assert.equal((await hal.call("/_fabric/agents/also", { id: one.id, app: "home" })).status, 403);
  await page.goto(`${at.site}/_fabric/dashboard`);
  await page.getByText("Can change all your apps, and the site's homepage").waitFor();
  assert.equal((await call("/_fabric/agents/revoke", { id: every.id })).status, 200);
  assert.equal((await rpc(at.site, token, "tools/list")).status, 401);
  assert.deepEqual(gil.problems, []);
});
