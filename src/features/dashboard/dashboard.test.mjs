// The dashboard, in a real browser with passkeys, and what its addresses refuse.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { ask, startSite } from "../../../tests/site.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const shots = process.env.SHOTS;
let at, browser;
before(
  async () => {
    at = await startSite({ vars: { SITE_MODEL: "on", SITE_MODEL_EACH: "40", SITE_MODEL_ALL: "10000" } });
    browser = await chromium.launch();
    if (shots) await mkdir(shots, { recursive: true });
  },
  { timeout: 90_000 },
);
after(async () => {
  await browser?.close();
  await at?.stop();
});

async function device() {
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 } }),
    page = await context.newPage(),
    problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.setDefaultTimeout(12_000);
  const client = await context.newCDPSession(page);
  await client.send("WebAuthn.enable");
  const plug = async () => {
    const options = { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true };
    return (await client.send("WebAuthn.addVirtualAuthenticator", { options })).authenticatorId;
  };
  const unplug = (authenticatorId) => client.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
  // Asks from the page, so with its cookie and origin.
  const api = (path, body) =>
    page.evaluate(
      async ([path, body]) => {
        const response = await fetch(path, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: response.status, ...(await response.json()) };
      },
      [path, body],
    );
  return { context, page, problems, client, plug, unplug, api };
}
async function signUp(name) {
  const one = await device();
  one.key = await one.plug();
  await one.page.goto(`${at.site}/_fabric/dashboard`);
  await one.page.getByRole("link", { name: "Sign in" }).click();
  await one.page.getByLabel("New here? Your name").fill(name);
  await one.page.getByRole("button", { name: "Make a passkey" }).click();
  await one.page.getByText("You have no saved apps yet").waitFor();
  return one;
}
/** A saved app of the person's, which asked the site's model once before it was saved and once after. */
async function saveApp({ page, api }) {
  const made = (await ask(`${at.site}/_fabric/start`, { body: {} })).json,
    app = new URL(made.url).origin,
    draft = (await ask(made.enter)).headers["set-cookie"][0].split(";")[0],
    say = (cookie) => ask(`${app}/_fabric/api/model`, { body: { messages: [{ role: "user", content: "hello" }] }, cookie });
  assert.equal((await say(draft)).status, 200);
  const claim = new URL((await ask(`${app}/_fabric/api/claim`, { body: {}, cookie: draft })).json.url).hash.slice("#claim=".length),
    entered = await api("/api/enter", { app: made.id, claim });
  assert.equal(entered.status, 200, entered.error);
  const cookie = (await ask(entered.url)).headers["set-cookie"][0].split(";")[0];
  assert.equal((await say(cookie)).status, 200);
  await page.reload();
  return { id: made.id, app, cookie };
}

test("someone who isn't signed in, or comes from an app's page, gets nothing", async () => {
  const base = `${at.site}/_fabric/dashboard`;
  assert.equal((await ask(`${base}/data`)).status, 401);
  for (const step of ["rename", "delete", "passkey-options", "passkey-add", "passkey-remove"]) {
    assert.equal((await ask(`${base}/${step}`)).status, 405);
    assert.equal((await ask(`${base}/${step}`, { body: {} })).status, 401);
    assert.equal((await ask(`${base}/${step}`, { body: {}, headers: { origin: `http://abc.localhost:${at.port}` } })).status, 403);
  }
});

test("someone sees their apps and usage, and renames and deletes an app", { timeout: 90_000 }, async () => {
  const ann = await signUp("Ann"),
    bo = await signUp("Bo"),
    { page } = ann,
    app = await saveApp(ann),
    row = page.locator("#apps li");
  await row.getByText("1 question from you, and 1 from anyone else or before you signed in").waitFor();
  // The one from before Ann signed in counts for the IP address.
  await page.getByText("1 of 40 free questions used").waitFor();
  await page.getByText("The limit is for your account").waitFor();
  await page.getByText("Only apps that you start from blank can use the site's model").waitFor();
  await bo.page.reload();
  await bo.page.getByText("0 of 40 free questions used").waitFor();

  await page.getByRole("button", { name: /^Rename/ }).click();
  await page.getByLabel("Name", { exact: true }).fill("  Trip   list ");
  await page.getByRole("dialog").getByRole("button", { name: "Rename" }).click();
  await row.getByRole("link", { name: "Trip list" }).waitFor();
  assert.equal((await ask(`${app.app}/_fabric/api/state`)).json.title, "Trip list");
  assert.equal((await ann.api("/_fabric/dashboard/rename", { app: app.id, title: " " })).status, 400);
  if (shots) {
    await page.screenshot({ path: `${shots}/dashboard.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: `${shots}/dashboard-phone.png`, fullPage: true });
    await page.getByRole("button", { name: /^Delete/ }).click();
    await page.screenshot({ path: `${shots}/dashboard-delete.png` });
    await page.getByRole("button", { name: "Cancel" }).click();
  }

  // Edit opens the app's own edit page, signed in.
  await page.getByRole("button", { name: "Edit Trip list" }).click();
  await page.waitForURL(`${app.app}/_fabric/edit`);
  await page.goto(`${at.site}/`);
  await page.getByRole("link", { name: "Dashboard" }).click();
  await row.waitFor();

  // Nobody else can change it, or learn that it is there.
  for (const step of ["rename", "delete"]) assert.equal((await bo.api(`/_fabric/dashboard/${step}`, { app: app.id, title: "Mine" })).status, 404);
  const copy = (await ask(`${app.app}/_fabric/fork`, { body: {} })).json;

  await page.getByRole("button", { name: "Delete Trip list" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  assert.equal((await ask(app.app)).status, 200);
  await page.getByRole("button", { name: "Delete Trip list" }).click();
  await page.getByRole("button", { name: "Delete it" }).click();
  await page.getByText("Trip list was deleted.").waitFor();
  await page.getByText("You have no saved apps yet").waitFor();
  for (const path of ["/", "/_fabric/source", "/_fabric/git/info/refs?service=git-upload-pack", "/_fabric/api/state"]) assert.equal((await ask(app.app + path, { cookie: app.cookie })).status, 404, path);
  assert.equal((await ann.api("/api/enter", { app: app.id })).status, 404);

  // A copy goes on, and can still be saved.
  const draft = (await ask(copy.enter)).headers["set-cookie"][0].split(";")[0],
    there = new URL(copy.url).origin;
  assert.equal((await ask(there)).status, 200);
  const claim = new URL((await ask(`${there}/_fabric/api/claim`, { body: {}, cookie: draft })).json.url).hash.slice("#claim=".length);
  assert.equal((await bo.api("/api/enter", { app: copy.id, claim })).status, 200);
  assert.deepEqual([...ann.problems, ...bo.problems], []);
});

test("someone adds a second passkey, and removing the first signs out other devices", { timeout: 90_000 }, async () => {
  const one = await signUp("Cy"),
    { page } = one,
    app = await saveApp(one);
  const first = (await one.api("/_fabric/dashboard/data")).passkeys;
  assert.equal(first.length, 1);
  assert.match(first[0].name, /Chrome on/);
  assert.equal((await one.api("/_fabric/dashboard/passkey-remove", { id: first[0].id })).status, 409);

  // The same device has one already.
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await page.getByText("There is a passkey for your account here already").waitFor();
  // Another device, signed in with the first passkey.
  const other = await device(),
    { credentials } = await one.client.send("WebAuthn.getCredentials", { authenticatorId: one.key });
  await other.client.send("WebAuthn.addCredential", { authenticatorId: await other.plug(), credential: credentials[0] });
  await other.page.goto(`${at.site}/sign-in?back=/_fabric/dashboard`);
  await other.page.getByRole("button", { name: "Use a passkey I have here" }).click();
  await other.page.getByRole("button", { name: "Add a passkey" }).waitFor();

  await one.unplug(one.key);
  await one.plug();
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await page.getByText("The passkey was added.").waitFor();
  assert.equal(await page.locator("#passkeys li").count(), 2);
  assert.equal(await page.locator("#only").isVisible(), false);

  // A passkey asked for by one person can't be added by another.
  const eve = await signUp("Eve"),
    asked = await one.api("/_fabric/dashboard/passkey-options", {});
  assert.equal((await eve.api("/_fabric/dashboard/passkey-add", { id: asked.id, response: {} })).status, 403);
  assert.equal((await eve.api("/_fabric/dashboard/passkey-remove", { id: first[0].id })).status, 404);

  await page.locator("#passkeys li").first().getByRole("button", { name: "Remove" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await page.getByText("The passkey was removed.").waitFor();
  assert.equal((await one.api("/_fabric/dashboard/data")).passkeys.length, 1);
  assert.equal((await other.api("/_fabric/dashboard/data")).status, 401);
  assert.equal((await ask(`${app.app}/_fabric/api/state`, { cookie: app.cookie })).json.owner, false);

  // Paired agents, with a stand-in for what the pairing feature answers.
  let agents = [
    { id: "a", name: "Helper", app: null, at: Date.now(), used: null },
    { id: "b", name: "Tidy", app: app.id, at: Date.now(), used: Date.now() },
  ];
  await page.route("**/_fabric/agents", (route) => route.fulfill({ json: agents }));
  await page.route("**/_fabric/agents/revoke", (route) => {
    agents = agents.filter((agent) => agent.id !== route.request().postDataJSON().id);
    return route.fulfill({ json: {} });
  });
  await page.reload();
  await page.getByText(/^Can change all your apps\. Paired on .* not used yet$/).waitFor();
  await page.getByText(/^Can change A new app\. Paired on .* last used on/).waitFor();
  if (shots) await page.screenshot({ path: `${shots}/dashboard-agents.png`, fullPage: true });
  await page.getByRole("button", { name: /^Disconnect Helper/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click();
  await page.getByText("Helper was disconnected.").waitFor();
  assert.equal(await page.locator("#agents li").count(), 1);

  // The new one signs in, and the removed one doesn't.
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.waitForURL(`${at.site}/`);
  await page.goto(`${at.site}/sign-in?back=/_fabric/dashboard`);
  await page.getByRole("button", { name: "Use a passkey I have here" }).click();
  await page.getByRole("button", { name: "Add a passkey" }).waitFor();
  await other.page.goto(`${at.site}/sign-in`);
  await other.page.getByRole("button", { name: "Use a passkey I have here" }).click();
  await other.page.getByRole("alert").getByText(/passkey/).waitFor();
  assert.deepEqual([...one.problems, ...eve.problems], []);
});
