// An app moves from a site with many apps to a site of its own, as in docs/own-infrastructure.md. Both run on this computer.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { ask, freePort, startProxy, startRouter, startSite } from "../../../tests/site.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const run = promisify(execFile),
  root = new URL("../../../", import.meta.url).pathname,
  shots = process.env.SHOTS,
  SETUP = "a-setup-code-for-tests";
let port, many, router, browser, folder;
const stops = [];
before(
  async () => {
    router = await startRouter();
    port = await freePort(); // The same one after each deploy, because the passkeys are for it.
    many = await startSite({ vars: { ROUTER: router.address, SITE_MODEL: "on", SITE_MODEL_EACH: "10000", SITE_MODEL_ALL: "10000" } });
    browser = await chromium.launch();
    folder = await mkdtemp(`${tmpdir()}/selvedge-own-`);
    if (shots) await mkdir(shots, { recursive: true });
  },
  { timeout: 90_000 },
);
after(async () => {
  await browser?.close();
  for (const stop of stops) await stop();
  await many?.stop();
  router?.stop();
  if (folder) await rm(folder, { recursive: true, force: true });
});

const script = (...steps) => `Do this.\n\`\`\`script\n${JSON.stringify(steps)}\n\`\`\``;
const LIST = `export default {
  async fetch(request, { store, mine }) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/add") { await store.put("item:" + searchParams.get("t"), searchParams.get("t")); await mine?.put("last", searchParams.get("t")); return Response.redirect(new URL("/", request.url), 303); }
    const items = (await store.list("item:")).map(([, text]) => text).join(", ");
    return new Response("<!doctype html><title>List</title><h1>Packing list</h1><p id=all>" + items + "</p><p id=last>" + ((await mine?.get("last")) ?? "none") + "</p>", { headers: { "content-type": "text/html; charset=utf-8" } });
  },
  async share({ store }) { return { items: await store.list("item:") }; },
  async seed({ items = [] }, { store }) { for (const [key, text] of items) await store.put(key, text); },
};`;
async function person() {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } }),
    page = await context.newPage(),
    client = await context.newCDPSession(page);
  page.setDefaultTimeout(12_000);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return {
    page,
    async say(text) {
      await page.getByLabel("Message to the agent").fill(text);
      await page.getByRole("button", { name: "Send", exact: true }).click();
    },
    async menu() {
      await page.getByRole("button", { name: /^Selvedge/ }).click();
      await page.locator("#menu").getByRole("heading").first().waitFor();
    },
    async passkey(name) {
      await page.getByLabel("New here? Your name").fill(name);
      await page.getByRole("button", { name: "Make a passkey" }).click();
    },
    text: (id) => page.locator(id).textContent(),
    shot: (name) => shots && page.screenshot({ path: `${shots}/${name}.png` }),
  };
}
const gitIn = (cwd) => async (...args) =>
  (await run("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "http.proxy=", ...args], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", no_proxy: "*" } })).stdout.trim();
/** What `npm install` and the build do in a clone. */
async function prepare(clone) {
  await symlink(`${root}node_modules`, `${clone}/node_modules`).catch(() => {});
  await run(process.execPath, [`${clone}/scripts/build.mjs`], { cwd: clone });
}
const ownSite = async (clone, port, keep, setup = SETUP) => {
  const site = await startSite({ port, root: `${clone}/`, keep, vars: { HOME: "", ROUTER: router.address, COPIES_AT: many.site, SETUP_CODE: setup } });
  stops.push(site.stop);
  return site;
};

test("an app moves with git clone, and keeps its code, history and data", { timeout: 150_000 }, async () => {
  // On the site with many apps: make an app, save it, and use it.
  const ann = await person(),
    { page } = ann;
  await page.goto(many.site);
  await page.getByLabel("What should this page be?").fill(script({ name: "write_file", path: "app/index.js", content: LIST }, "Made."));
  await page.getByRole("button", { name: "Make it" }).click();
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  await ann.menu();
  await page.getByRole("button", { name: "Save and share" }).click();
  await ann.passkey("Ann");
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  const first = new URL(page.url()).origin;
  await page.goto(`${first}/add?t=Socks`);
  await ask(`${first}/add?t=Hat`);
  await ann.menu();
  await page.getByRole("button", { name: "Move to your own Cloudflare" }).click();
  await page.locator("dialog code").waitFor();
  await ann.shot("own-1-move");
  const commands = await page.locator("dialog code").textContent(),
    [, code] = /--bring '(.+)'/.exec(commands);
  assert.match(commands, new RegExp(`^git clone ${first}/_fabric/git my-app\n`));

  // On its own: a clone, with the server that came along.
  const clone = `${folder}/my-app`,
    keep = `${folder}/data`,
    proxy = await startProxy(first);
  stops.push(proxy.stop);
  await mkdir(keep);
  await gitIn(folder)("clone", "-q", `${proxy.address}/_fabric/git`, clone);
  const git = gitIn(clone);
  await prepare(clone);
  let own = await ownSite(clone, port, keep);
  assert.match((await ask(own.site)).text, /Packing list/);
  assert.equal((await ask(`${own.site}/_fabric/api/state`)).json.owner, false);
  const bring = (body) => ask(`${own.site}/_fabric/api/bring`, { body });
  const here = code.replace(first, proxy.address);
  assert.equal((await bring({ code: here })).status, 403);
  assert.equal((await bring({ code: here, setup: "a-wrong-setup-code" })).status, 403);
  const brought = await bring({ code: here, setup: SETUP });
  assert.equal(brought.status, 200, brought.text);
  assert.equal(brought.json.problem, null);
  assert.equal((await ask(`${proxy.address}/_fabric/move`, { body: { secret: new URL(code).hash.slice(1) } })).status, 403); // It worked once.

  // The setup link makes one person the owner.
  await page.goto(`${own.site}/_fabric/sign-in?setup#code=${SETUP}`);
  await ann.shot("own-2-setup");
  await ann.passkey("Ann");
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  assert.equal(await ann.text("#all"), "Hat, Socks");
  assert.equal(await ann.text("#last"), "Socks"); // The owner's own data.
  await ann.menu();
  await page.locator("#menu").getByText("Do this.").first().waitFor();
  await ann.shot("own-3-menu");
  const bo = await person();
  await bo.page.goto(`${own.site}/_fabric/sign-in?setup#code=${SETUP}`);
  await bo.passkey("Bo");
  await bo.page.getByText("used already").waitFor();

  // The agent works there, with the owner's own model account.
  await page.goto(own.site);
  await ann.say(script({ name: "edit_file", path: "app/index.js", old: "<h1>Packing list</h1>", new: "<h1>Trip</h1>" }, "Renamed."));
  await page.getByRole("button", { name: "Connect a model account" }).click();
  await page.getByRole("heading", { name: "Trip" }).waitFor();
  assert.match((await ask(first)).text, /Packing list/);

  // Undo takes back a step from before the move too.
  const state = (await ask(`${own.site}/_fabric/source`)).json;
  assert.match(state.files["app/index.js"], /Trip/);

  // A clone of the new site has all of it. A changed server works after a deploy, and so does a changed app.
  await git("pull", "-q", `${own.site}/_fabric/git`, "main");
  assert.match(await git("log", "--format=%s", "-3"), /^Do this[^\n]*\nDo this[^\n]*\nA blank page$/);
  await writeFile(`${clone}/src/core/about.js`, (await readFile(`${clone}/src/core/about.js`, "utf8")).replace("This app can be read", "My own server says: this app can be read"));
  await writeFile(`${clone}/app/index.js`, (await readFile(`${clone}/app/index.js`, "utf8")).replace("<h1>Trip</h1>", "<h1>Deployed</h1>"));
  await git("commit", "-qam", "Change the server and the app");
  await prepare(clone);
  await own.stop();
  own = await ownSite(clone, port, keep);
  await page.goto(own.site);
  await page.getByRole("heading", { name: "Deployed" }).waitFor();
  assert.equal(await ann.text("#all"), "Hat, Socks");
  assert.match((await ask(`${own.site}/_fabric`)).text, /My own server says/);

  // What was changed on the site stays when a deploy doesn't have it.
  await ann.say(script({ name: "edit_file", path: "app/index.js", old: "<h1>Deployed</h1>", new: "<h1>On the site</h1>" }, "Renamed."));
  await page.getByRole("heading", { name: "On the site" }).waitFor();
  await writeFile(`${clone}/app/index.js`, (await readFile(`${clone}/app/index.js`, "utf8")).replace("<h1>Deployed</h1>", "<h1>Lost</h1>"));
  await git("commit", "-qam", "Change it here too");
  await prepare(clone);
  await own.stop();
  own = await ownSite(clone, port, keep);
  assert.match((await ask(own.site)).text, /On the site/);

  // A visitor's copy goes to the site with many apps, and is a fork of this one.
  const cy = await person(),
    at = own.site.replace("localhost", "127.0.0.1");
  await cy.page.goto(at);
  await cy.menu();
  await cy.page.getByRole("button", { name: "Make my own copy" }).click();
  await cy.shot("own-4-copy");
  await cy.page.getByRole("heading", { name: "Make a copy" }).waitFor();
  await cy.page.getByRole("button", { name: "Make my own copy" }).click();
  await cy.page.getByRole("heading", { name: "On the site" }).waitFor();
  const copy = new URL(cy.page.url());
  assert.match(copy.host, new RegExp(`^[a-z0-9]{16}\\.localhost:${many.port}$`));
  assert.equal(await cy.text("#all"), "Hat, Socks");
  assert.equal(await cy.text("#last"), "none");
  assert.equal(await cy.page.evaluate(() => fetch("/_fabric/api/model", { method: "POST", body: "{}" }).then((answer) => answer.status)), 403); // The site doesn't pay for this copy either.
  await cy.menu();
  await cy.page.getByRole("button", { name: "Save and share" }).click();
  await cy.passkey("Cy");
  await cy.page.getByRole("heading", { name: "On the site" }).waitFor();
  const through = await startProxy(copy.origin);
  stops.push(through.stop);
  await git("fetch", "-q", `${through.address}/_fabric/git`, "main:copy");
  await git("fetch", "-q", `${own.site}/_fabric/git`, "main:own");
  assert.equal(await git("rev-parse", "copy~1"), await git("rev-parse", "own"));
});

test("a site without an app starts blank, asks for its owner, and takes an app in", { timeout: 60_000 }, async () => {
  const own = await ownSite(root.slice(0, -1)),
    dee = await person(),
    { page } = dee;
  await page.goto(own.site);
  await page.getByRole("heading", { name: "Make this app yours" }).waitFor();
  await page.getByLabel("Setup code").fill("not-the-setup-code");
  await dee.passkey("Dee");
  await page.getByText("That setup code is wrong").waitFor();
  await page.reload();
  await page.getByLabel("Setup code").fill(SETUP);
  await page.getByRole("button", { name: "Go on as Dee" }).click();
  await page.getByLabel("Message to the agent").waitFor();
  // Bring an app, with a code from the menu of the other site.
  const made = (await ask(`${many.site}/_fabric/start`, { body: {} })).json;
  assert.equal((await ask(`${own.site}/_fabric/start`, { body: {} })).status, 409);
  const there = await person(), // Another browser, because cookies don't tell two ports of localhost apart.
    other = there.page;
  await other.goto(made.enter);
  await there.menu();
  assert.equal(await other.getByRole("button", { name: "Move to your own Cloudflare" }).count(), 0); // Not while it is a draft.
  await other.getByRole("button", { name: "Save and share" }).click();
  await there.passkey("Dee");
  await other.getByLabel("Message to the agent").waitFor();
  const app = new URL(other.url()).origin,
    proxy = await startProxy(app);
  stops.push(proxy.stop);
  await there.menu();
  await other.getByRole("button", { name: "Move to your own Cloudflare" }).click();
  const [, code] = /--bring '(.+)'/.exec(await other.locator("dialog code").textContent());
  await page.goto(own.site);
  await dee.menu();
  await page.getByRole("button", { name: "Bring an app here" }).click();
  await dee.shot("own-5-bring");
  await page.getByLabel("Move code").fill(code.replace(app, proxy.address));
  await page.getByRole("button", { name: "Bring it here" }).click();
  await page.waitForFunction(() => fetch("/_fabric/api/state").then((answer) => answer.json()).then((state) => state.title === "A new app" && state.owner));
});

test("an app moves with the deploy button", { timeout: 60_000 }, async () => {
  const eve = await person(),
    { page } = eve;
  await page.goto((await ask(`${many.site}/_fabric/start`, { body: {} })).json.enter);
  await eve.menu();
  await page.getByRole("button", { name: "Save and share" }).click();
  await eve.passkey("Eve");
  await page.getByLabel("Message to the agent").waitFor();
  const app = new URL(page.url()).origin,
    proxy = await startProxy(app);
  stops.push(proxy.stop);
  await eve.menu();
  await page.getByRole("button", { name: "Move to your own Cloudflare" }).click();
  await eve.shot("own-6-ways");
  await page.getByRole("button", { name: "Use the button" }).click();
  await page.getByRole("heading", { name: "Move your app to your own Cloudflare" }).waitFor();
  await eve.shot("own-7-button");
  assert.equal(await page.getByRole("link", { name: "Deploy to Cloudflare" }).getAttribute("href"), "https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FPaulKinlan%2Ffabric-harness");
  const setup = await page.getByLabel("Setup code").inputValue(),
    code = new URLSearchParams(new URL(page.url()).hash.slice(1)).get("code");
  assert.match(setup, /^[0-9a-f]{36}$/);
  await page.reload();
  assert.equal(await page.getByLabel("Setup code").inputValue(), setup);
  await page.getByLabel("The new site's address").fill(many.site);
  await page.getByRole("button", { name: "Bring my app there" }).click();
  await page.getByText("That is this site").waitFor();

  // What Cloudflare does: a new site from the main repository, with that setup code.
  const own = await ownSite(root.slice(0, -1), undefined, undefined, setup);
  // The Worker can't look up <id>.localhost, so the page gets the address of the proxy.
  await page.goto(`${many.site}/move`);
  await page.getByText("This page needs a move code").waitFor();
  await page.goto(`${many.site}/move#${new URLSearchParams({ code: code.replace(app, proxy.address), setup })}`);
  await page.reload();
  await page.getByLabel("The new site's address").fill(own.site);
  await page.getByRole("button", { name: "Bring my app there" }).click();
  await page.getByRole("heading", { name: "Make this app yours" }).waitFor();
  await eve.shot("own-8-arrive");
  await eve.passkey("Eve");
  await page.getByLabel("Message to the agent").waitFor();
  const state = await page.evaluate(() => fetch("/_fabric/api/state").then((answer) => answer.json()));
  assert.equal(state.owner, true);
});
