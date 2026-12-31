// An admin pairs an agent of their own with the main site's homepage.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, useBrowser } from "../../../tests/browser.mjs";
import { agentAt, owner, pair, person } from "../../../tests/people.mjs";
import { ask } from "../../../tests/site.mjs";

const CODE = "a-setup-code-for-the-tests",
  shots = process.env.SHOTS;
useBrowser({ ADMIN_CODE: CODE });

test("an admin's own agent changes the homepage, until they are no admin any more", { timeout: 90_000 }, async () => {
  const ada = await person("Ada"),
    { page, call } = ada;
  await page.goto(`${at.site}/sign-in`);
  await ada.signUp();
  await page.getByRole("button", { name: "Sign out Ada" }).waitFor();
  assert.equal((await call("/_fabric/agents/code", { app: "home" })).status, 403);
  assert.equal((await call("/api/admin-code", { code: CODE })).status, 200);

  // From the ribbon: a line of its own, and the first choice where a model is chosen.
  await page.goto(at.site);
  const ribbon = () => page.getByRole("button", { name: /^Selvedge/ }).click();
  await ribbon();
  assert.equal(await page.getByRole("link", { name: "Pair an agent" }).getAttribute("href"), `${at.site}/_fabric/pair?app=home`);
  if (shots) await page.screenshot({ path: `${shots}/home-0-menu.png` });
  await page.getByRole("button", { name: "Connect a model" }).click();
  await page.getByRole("button", { name: "Pair my own agent" }).waitFor();
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  await ribbon();
  await page.getByRole("button", { name: "Model: The site's model" }).click();
  await page.getByRole("button", { name: "Pair my own agent" }).waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => delete localStorage.selvedgeModel);
  await page.reload();

  // The homepage's agent needs a model, so pairing is offered first.
  await page.getByRole("button", { name: "Change this app" }).click();
  await page.getByLabel("Message to the agent").fill("Ask another question");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("heading", { name: "Bring your own agent" }).waitFor();
  assert.deepEqual(await page.locator("dialog button").allTextContents(), ["Pair my own agent", "Start on this site's account", "Connect a model account", "Cancel"]);
  if (shots) await page.screenshot({ path: `${shots}/home-1-offer.png` });
  await page.getByRole("button", { name: "Pair my own agent" }).click();
  await page.getByRole("radio", { name: "Only “The homepage”" }).waitFor();
  await page.getByText("It can change the homepage for everyone").waitFor();
  if (shots) await page.screenshot({ path: `${shots}/home-2-pair.png` });
  await page.getByRole("radio", { name: /^All my apps/ }).check();
  await page.getByText("It can read and change the app's code").waitFor();
  await page.getByRole("radio", { name: /homepage/ }).check();
  await page.getByRole("button", { name: "Make a code" }).click();
  await page.locator("#done").waitFor();
  const text = await page.locator("#text").textContent();
  assert.match(text, /^Pair with the homepage of my Selvedge site\..* Then do this: Ask another question After that, wait for what I ask in the app's chat: call the tool wait_for_request/);
  const [, to, code] = /POST to (\S+) .*"code": "([^"]+)"/.exec(text),
    { token, mcp, how } = (await ask(to, { body: { code, name: "Codex" } })).json;
  assert.equal(mcp, `${at.site}/_fabric/mcp`);
  assert.doesNotMatch(how, /git/);
  await page.getByRole("heading", { name: "Paired" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Open the app" }).getAttribute("href"), `${at.site}/`);

  const use = agentAt(at.site, token),
    { version: base, files } = await use("list_files"),
    change = (path) => ({ base, note: "Ask something else", changes: [{ path, old: "What do you want to make?", new: "What shall we make?" }] });
  assert.ok(files["app/page.html"]);
  assert.equal((await use("list_apps"))[0].app, "home");
  assert.match((await use("try_changes", { ...change("app/page.html"), path: "/" })).text, /What shall we make\?/);
  assert.match((await ask(at.site)).text, /What do you want to make\?/);
  await use("publish", { base, note: "x", changes: [{ path: "agent/new.js", new: "x" }] }, true);
  await use("publish", { base, note: "x", changes: [{ path: "src/core/worker.js", new: "x" }] }, true);
  assert.equal((await use("publish", change("app/page.html"))).problem, null);
  assert.match((await ask(at.site)).text, /What shall we make\?/);
  const [{ n, message }] = await use("history");
  assert.equal(message, "Ask something else (Codex)");
  await use("undo", { step: n });
  assert.match((await ask(at.site)).text, /What do you want to make\?/);

  // An agent for all of the admin's apps, and one for another app, don't get the homepage.
  await agentAt(at.site, await pair(ada, null))("list_files", { app: "home" }, true);
  const bo = await owner("Bo");
  await agentAt(at.site, await pair(bo, bo.id))("list_files", { app: "home" }, true);
  assert.equal((await bo.call("/_fabric/agents/code", { app: "home" })).status, 403);

  await page.goto(`${at.site}/_fabric/dashboard`);
  await page.getByText("Can change the site's homepage").waitFor();
  // Without the role, the pairing has no use.
  const { id } = (await bo.call("/api/me")).body.user,
    me = (await call("/api/me")).body.user.id;
  assert.equal((await call("/api/admin-person", { person: id, admin: true })).status, 200);
  const gone = await bo.call("/api/admin-person", { person: me, admin: false });
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  await use("list_files", {}, true);
  assert.deepEqual(ada.problems, []);
});
