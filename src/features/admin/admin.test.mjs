// The admin page, in a real browser with passkeys, and what its addresses refuse.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { ask, startSite } from "../../../tests/site.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const CODE = "a-setup-code-for-the-tests",
  shots = process.env.SHOTS;
let at, browser;
before(
  async () => {
    at = await startSite({ vars: { SITE_MODEL: "on", SITE_MODEL_EACH: "10000", SITE_MODEL_ALL: "10000", SITE_GATEWAY_DOLLARS: "5", ADMIN_CODE: CODE } });
    browser = await chromium.launch();
    if (shots) await mkdir(shots, { recursive: true });
  },
  { timeout: 90_000 },
);
after(async () => {
  await browser?.close();
  await at?.stop();
});

async function person(name) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } }),
    page = await context.newPage(),
    problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.setDefaultTimeout(12_000);
  const client = await context.newCDPSession(page);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto(`${at.site}/admin`);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("New here? Your name").fill(name);
  await page.getByRole("button", { name: "Make a passkey" }).click();
  await page.getByLabel("Setup code").waitFor();
  // Asks from the page, so with its cookie and origin.
  const api = (step, body) =>
    page.evaluate(
      async ([step, body]) => {
        const response = await fetch(`/api/${step}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: response.status, ...(await response.json()) };
      },
      [step, body],
    );
  const enter = async (code) => {
    await page.getByLabel("Setup code").fill(code);
    await page.getByRole("button", { name: "Become an admin" }).click();
  };
  const save = async (form = "#settings") => {
    await page.locator(form).getByRole("button", { name: "Save", exact: true }).click();
    await page.locator(`${form} [role="status"]`, { hasText: /^Saved\./ }).waitFor();
  };
  return { page, problems, api, enter, save, id: (await api("me")).user.id };
}
async function newApp() {
  const made = (await ask(`${at.site}/_fabric/start`, { body: {} })).json,
    cookie = (await ask(made.enter)).headers["set-cookie"][0].split(";")[0],
    app = new URL(made.url).origin;
  return {
    id: made.id,
    say: (content) => ask(`${app}/_fabric/api/model`, { body: { messages: [{ role: "user", content }] }, cookie }),
    api: async (step, body) => (await ask(`${app}/_fabric/api/${step}`, { body, cookie })).json,
    state: async () => (await ask(`${app}/_fabric/api/state`, { cookie })).json,
  };
}

test("someone who isn't signed in, or comes from an app's page, gets nothing", async () => {
  for (const step of ["admin", "admin-models"]) assert.equal((await ask(`${at.site}/api/${step}`)).status, 401);
  for (const step of ["admin-code", "admin-person", "admin-settings", "admin-new-apps"]) {
    assert.equal((await ask(`${at.site}/api/${step}`, { body: { code: CODE } })).status, 401);
    assert.equal((await ask(`${at.site}/api/${step}`, { body: {}, headers: { origin: `http://abc.localhost:${at.port}` } })).status, 403);
  }
});

test("the first admin uses the code, adds another, and changes the budget and the model", { timeout: 120_000 }, async () => {
  const ada = await person("Ada"),
    bob = await person("Bob"),
    app = await newApp();
  assert.match((await app.say("Take 100000 tokens")).text, /said/); // $0.12
  await app.api("begin", { message: "A quiz about my secret" });
  await app.api("edit", { path: "app/client.js", text: "let quiz;" });
  await app.api("edit", { path: "app/index.js", text: 'import client from "./client.js"; export default {};' });
  for (const path of ["/client.js", "/client.js?name=Ada"]) await app.api("try", { path });
  assert.ok((await app.api("finish", {})).problem);

  await ada.enter("not-the-right-setup-code");
  await ada.page.getByText(/That code is wrong/).waitFor();
  await ada.enter(CODE);
  await ada.page.getByRole("heading", { name: "Today" }).waitFor();
  await bob.enter(CODE);
  await bob.page.getByText(/was used already/).waitFor();
  for (const [step, body] of [["admin"], ["admin-models"], ["admin-person", { person: bob.id, admin: true }], ["admin-settings", { dollars: 900 }], ["admin-new-apps", { all: 900 }]]) assert.equal((await bob.api(step, body)).status, 403, step);

  // What was spent, in all, by who and in which app.
  assert.equal(await ada.page.locator("#spent").textContent(), "$0.12");
  assert.match(await ada.page.getByRole("row", { name: /Not signed in/ }).textContent(), /1\$0\.12/);
  assert.match(await ada.page.locator("#apps").getByRole("row", { name: new RegExp(`Draft ${app.id.slice(0, 6)}`) }).textContent(), /1\$0\.12/);
  await ada.page.getByText("A newer version is out: deepseek-v4.2-flash-0110.").waitFor();
  assert.deepEqual(await ada.page.locator("#model option").allTextContents(), ["deepseek-ai/deepseek-v4.1-flash-1214", "deepseek-ai/deepseek-v4.2-flash-0110", "test/other-shape"]);
  // What failed in an app, without what was asked.
  const failed = ada.page.locator("#problems");
  assert.match(await failed.getByRole("row", { name: /Agent's try/ }).textContent(), /\/client\.js.*does not provide an export named 'default'[\s\S]*app\/client\.txt[\s\S]*2$/);
  assert.match(await failed.getByRole("row", { name: /Version doesn't start/ }).textContent(), /1$/);
  assert.doesNotMatch(await failed.textContent(), /secret|name=Ada/);
  assert.equal((await bob.api("admin")).problems, undefined);
  if (shots) {
    await failed.scrollIntoViewIfNeeded();
    await ada.page.locator("section", { has: failed }).screenshot({ path: `${shots}/errors.png` });
    await ada.page.screenshot({ path: `${shots}/admin.png`, fullPage: true });
    await ada.page.setViewportSize({ width: 390, height: 844 });
    await ada.page.emulateMedia({ colorScheme: "dark" });
    await ada.page.screenshot({ path: `${shots}/admin-phone.png`, fullPage: true });
    await ada.page.emulateMedia({ colorScheme: "light" });
    await ada.page.setViewportSize({ width: 1200, height: 900 });
  }

  // The last admin stays. With another, either can go.
  assert.equal((await ada.api("admin-person", { person: ada.id, admin: false })).status, 409);
  await ada.page.getByRole("button", { name: "Make Bob an admin" }).click();
  await ada.page.getByRole("button", { name: "Cancel" }).click();
  assert.equal((await bob.api("admin")).status, 403);
  await ada.page.getByRole("button", { name: "Make Bob an admin" }).click();
  await ada.page.getByRole("button", { name: "Make admin", exact: true }).last().click();
  await ada.page.getByRole("button", { name: "Remove Bob as an admin" }).waitFor();
  assert.equal((await bob.api("admin")).status, 200);
  assert.equal((await bob.api("me")).user.admin, true);

  // The budget applies to the next question.
  await ada.page.getByLabel("Dollars a day, for everyone").fill("0.1");
  await ada.save();
  assert.equal((await app.say("hello")).status, 429);
  await ada.page.getByLabel("Dollars a day, for everyone").fill("5");
  await ada.save();
  assert.equal((await app.say("hello")).status, 200);
  for (const wrong of [{ dollars: -1 }, { dollars: "5" }, { dollars: null }, { all: 1.5 }, { each: 1e9 }, { model: "@cf/test/no-tools" }]) assert.equal((await ada.api("admin-settings", wrong)).status, 400, JSON.stringify(wrong));

  // A model that the agents can't read is refused, and the old one stays. A new one brings its own price.
  assert.equal((await ada.api("admin-settings", { model: "@cf/test/other-shape" })).status, 422);
  assert.match((await app.say("Which model?")).text, /v4\.1-flash-1214/);
  await ada.page.getByRole("button", { name: "Choose it" }).click();
  await ada.save();
  assert.match((await app.say("Which model?")).text, /v4\.2-flash-0110/);
  const before = (await ada.api("admin")).usage.today.dollars;
  await app.say("Take 10000 tokens");
  await new Promise((next) => setTimeout(next, 300));
  assert.ok(Math.abs((await ada.api("admin")).usage.today.dollars - before - 1.01) < 0.001);

  assert.equal((await app.state()).siteModel, true);
  await ada.page.getByLabel("Let people start on the site's account").uncheck();
  await ada.save();
  assert.equal((await app.state()).siteModel, false);
  assert.equal((await app.say("hello")).status, 404);

  // New apps: who can make one, and how many a day.
  await ada.page.getByLabel("Who can make an app").selectOption("account");
  await ada.page.getByLabel("New apps a day, for everyone").fill("2");
  await ada.save("#new-apps");
  const refused = await ask(`${at.site}/_fabric/start`, { body: {} });
  assert.equal(refused.status, 401);
  assert.match(refused.json.error, /passkey/);
  assert.equal(refused.json.signIn, `${at.site}/sign-in`);
  for (const wrong of [{ all: -1 }, { all: 1.5 }, { each: "2" }, { who: "all" }]) assert.equal((await ada.api("admin-new-apps", wrong)).status, 400, JSON.stringify(wrong));
  await ada.page.getByLabel("Who can make an app").selectOption("nobody");
  await ada.save("#new-apps");
  assert.equal((await ask(`${at.site}/_fabric/start`, { body: {} })).status, 403);
  await ada.page.getByLabel("Who can make an app").selectOption("anyone");
  await ada.save("#new-apps");
  assert.equal((await ask(`${at.site}/_fabric/start`, { body: {} })).status, 200);
  assert.equal((await ask(`${at.site}/_fabric/start`, { body: {} })).status, 429);

  await bob.api("admin-person", { person: ada.id, admin: false });
  assert.equal((await ada.api("admin")).status, 403);
  // What admins did is kept in the audit trail.
  const trail = (await bob.api("admin")).audit;
  for (const action of ["admin.code", "admin.grant", "admin.remove", "site-model.change", "new-apps.change"]) assert.ok(trail.some((one) => one.action === action), action);
  await bob.page.goto(`${at.site}/admin`);
  await bob.page.getByRole("heading", { name: "Recent actions" }).waitFor();
  await bob.page.locator("#audit", { hasText: /site model change/ }).waitFor();
  assert.deepEqual([...ada.problems, ...bob.problems], []);
});
