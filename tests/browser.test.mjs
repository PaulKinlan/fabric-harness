// The "Ready when" list in docs/design.md, in a real browser, for both agents. The model follows a script, so this tests everything but the model.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { ask, startRouter, startSite } from "./site.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const run = promisify(execFile);
const shots = process.env.SHOTS;
let at, router, browser;
before(
  async () => {
    router = await startRouter();
    at = await startSite({ port: 8912, vars: { ROUTER: router.address, SITE_MODEL: "on", SITE_MODEL_EACH: "10000", SITE_MODEL_ALL: "10000" } });
    browser = await chromium.launch();
    if (shots) await mkdir(shots, { recursive: true });
  },
  { timeout: 90_000 },
);
after(async () => {
  await browser?.close();
  await at?.stop();
  router?.stop();
});

const script = (...steps) => `Do this.\n\`\`\`script\n${JSON.stringify(steps)}\n\`\`\``;
const LIST = `const escape = (text) => String(text).replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");
export default {
  async fetch(request, { store }) {
    const url = new URL(request.url);
    if (request.method === "POST") {
      const form = await request.formData();
      if (form.get("remove")) await store.delete(form.get("remove"));
      else await store.put("item:" + crypto.randomUUID(), form.get("item"));
      return Response.redirect(new URL("/", url), 303);
    }
    const items = await store.list("item:");
    return new Response("<!doctype html><title>Packing</title><h1>Packing list</h1><ul>" + items.map(([key, text]) => "<li>" + escape(text) + "<form method=post><button name=remove value='" + key + "'>Remove " + escape(text) + "</button></form></li>").join("") + "</ul><form method=post><label>Item <input name=item></label><button>Add</button></form><button id=q>Ask</button><button id=u>Undo</button><script>q.onclick = async () => { try { q.textContent = await selvedge.ask('hi') } catch (e) { q.textContent = e.message } }; u.onclick = async () => { await selvedge.undo(); location.reload() }</script>", { headers: { "content-type": "text/html; charset=utf-8" } });
  },
  async share({ store }) { return { items: await store.list("item:") }; },
  async seed({ items = [] }, { store }) { for (const [key, text] of items) await store.put(key, text); },
};`;
const make = { name: "write_file", path: "app/index.js", content: LIST };

async function person() {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } }),
    page = await context.newPage(),
    problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.setDefaultTimeout(12_000);
  const say = async (text) => {
    await page.getByLabel("Message to the agent").fill(text);
    await page.getByRole("button", { name: "Send", exact: true }).click();
  };
  const menu = async () => {
    await page.getByRole("button", { name: /^Selvedge/ }).click();
    await page.locator("#menu").getByRole("heading").first().waitFor();
  };
  const passkeys = async () => {
    const client = await context.newCDPSession(page);
    await client.send("WebAuthn.enable");
    await client.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  };
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
  return { context, page, problems, say, menu, passkeys, shot };
}
/** A copy doesn't offer the site's account. */
async function useOwn(page) {
  await page.getByRole("button", { name: "Use my own account" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Start on this site's account" }).count(), 0);
  await page.getByRole("button", { name: "Use my own account" }).click();
}
async function newApp(one, harness, wish) {
  const { page } = one;
  await page.goto(at.site);
  await page.getByLabel("What should this page be?").fill(wish);
  await page.getByLabel(harness === "pi" ? "pi" : "DeepSeek", { exact: true }).check();
  await one.shot(`${harness}-1-start`);
  await page.getByRole("button", { name: "Make it" }).click();
  await page.getByRole("button", { name: "Start on this site's account" }).click();
}

for (const harness of ["cordis", "pi"])
  test(`${harness}: a blank page becomes a packing list, is saved, shared and forked`, { timeout: 120_000 }, async () => {
    const one = await person(),
      { page } = one;
    await one.passkeys();
    await newApp(one, harness, script(make, { name: "try_app", path: "/" }, "It is a packing list now."));
    await page.getByRole("heading", { name: "Packing list" }).waitFor();
    await page.getByText("It is a packing list now.", { exact: true }).waitFor();
    await page.getByLabel("Item").fill("Socks");
    await page.getByRole("button", { name: "Add" }).click();
    await page.getByRole("listitem").getByText("Socks", { exact: false }).first().waitFor();
    await one.shot(`${harness}-2-app`);

    // In normal use: remove something, and take that back from the app itself.
    await page.getByRole("button", { name: "Remove Socks" }).click();
    await page.waitForFunction(() => !document.querySelector("li"));
    await page.locator("#u").click();
    await page.getByRole("button", { name: "Remove Socks" }).waitFor();

    // The app may only use the model after a yes.
    await page.locator("#q").click();
    await page.getByRole("button", { name: "Don't allow" }).click();
    await page.getByText("didn't let this app").waitFor();

    // One request changes code and data, and is taken back whole.
    await one.say(script({ name: "edit_file", path: "app/index.js", old: "<h1>Packing list</h1>", new: "<h1>Trip</h1>" }, { name: "put_data", key: "item:x", value: "Hat" }, "Renamed."));
    await page.getByRole("heading", { name: "Trip" }).waitFor();
    await page.getByRole("button", { name: "Remove Hat" }).waitFor();
    await one.menu();
    await one.shot(`${harness}-3-menu`);
    await page.locator("#menu").getByRole("button", { name: "Undo", exact: true }).first().click();
    await page.getByRole("heading", { name: "Packing list" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Remove Hat" }).count(), 0);
    await page.getByRole("button", { name: "Remove Socks" }).waitFor();

    // Save it, with a passkey.
    await one.menu();
    await page.getByRole("button", { name: "Save and share" }).click();
    await page.getByLabel("New here? Your name").fill("Ann");
    await one.shot(`${harness}-4-save`);
    await page.getByRole("button", { name: "Make a passkey" }).click();
    await page.getByRole("heading", { name: "Packing list" }).waitFor();
    const app = new URL(page.url()).origin;
    await one.menu();
    await page.getByRole("button", { name: "Copy the link" }).waitFor();

    // Someone else opens it, and makes a copy.
    const two = await person();
    await two.page.goto(app);
    await two.page.getByRole("button", { name: "Remove Socks" }).waitFor();
    assert.equal(await two.page.getByLabel("Message to the agent").count(), 0);
    await two.menu();
    await two.page.getByRole("button", { name: "Make my own copy" }).click();
    await two.page.waitForURL((url) => url.origin !== app);
    await two.page.getByRole("button", { name: "Remove Socks" }).waitFor();
    await two.say(script({ name: "edit_file", path: "app/index.js", old: "<h1>Packing list</h1>", new: "<h1>My fork</h1>" }, "Done."));
    await useOwn(two.page);
    await two.page.getByRole("heading", { name: "My fork" }).waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Packing list" }).waitFor();

    // git: clone, push something that works, then something that doesn't.
    await one.menu();
    await page.getByRole("button", { name: "Use git" }).click();
    const address = (await page.locator("dialog code").textContent()).replace("git clone ", "");
    await page.getByRole("button", { name: "Close" }).click();
    const folder = await mkdtemp(`${tmpdir()}/selvedge-git-`);
    const { hostname } = new URL(app),
      git = (...args) => run("git", ["-c", `http.curloptResolve=${hostname}:${at.port}:127.0.0.1`, "-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "http.proxy=", ...args], { cwd: folder, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", no_proxy: "*" } });
    await git("clone", "-q", address, ".");
    assert.match((await git("log", "--format=%s")).stdout, /Undo: Do this[\s\S]*A blank page/);
    // It is a fork of Selvedge: the server came along, and the history goes on from Selvedge's.
    const { commit } = JSON.parse(await readFile(new URL("../dist/project.json", import.meta.url), "utf8"));
    await git("merge-base", "--is-ancestor", commit, "HEAD");
    assert.match(await readFile(`${folder}/src/server/worker.js`, "utf8"), /export default/);
    const parent = (await git("rev-parse", "HEAD")).stdout.trim();
    const file = `${folder}/app/index.js`;
    await writeFile(file, (await readFile(file, "utf8")).replace("<h1>Packing list</h1>", "<h1>Pushed</h1>"));
    await writeFile(`${folder}/src/server/worker.js`, "broken("); // It has no effect here.
    await git("commit", "-qam", "Rename it");
    await git("push", "-q", "origin", "main");
    await page.reload();
    await page.getByRole("heading", { name: "Pushed" }).waitFor();
    await writeFile(file, "export default {");
    await git("commit", "-qam", "Break it");
    await git("push", "-q", "origin", "main");
    await page.reload();
    await page.getByRole("heading", { name: "Pushed" }).waitFor();
    await one.menu();
    await page.getByText("The newest version doesn't start").waitFor();
    // Without the password, nobody can push.
    await assert.rejects(git("push", "-q", `${app}/_fabric/git`, "main"));

    // The copy is saved after the first app went on, and still starts where it was made.
    await two.passkeys();
    await two.menu();
    await two.page.getByRole("button", { name: "Save and share" }).click();
    await two.page.getByLabel("New here? Your name").fill("Bo");
    await two.page.getByRole("button", { name: "Make a passkey" }).click();
    await two.page.getByRole("heading", { name: "My fork" }).waitFor();
    const copy = new URL(two.page.url());
    await git("-c", `http.curloptResolve=${copy.hostname}:${at.port}:127.0.0.1`, "fetch", "-q", `${copy.origin}/_fabric/git`, "main:copy");
    assert.equal((await git("rev-parse", "copy~2")).stdout.trim(), parent);
    assert.deepEqual((await git("log", "--format=%s", "-2", "copy")).stdout.trim().split("\n").map((line) => line.slice(0, 5)), ["Do th", "Fork "]);
    await rm(folder, { recursive: true, force: true });
    assert.deepEqual(one.problems.filter((problem) => !/favicon|404/.test(problem)), []);
  });

const chatFile = { cordis: "agent/plugins/chat.js", pi: "agent/chat.js" };
for (const harness of ["cordis", "pi"])
  test(`${harness}: the app can remove its own chat, and the edit address brings it back`, { timeout: 60_000 }, async () => {
    const one = await person(),
      { page } = one;
    await newApp(one, harness, script(make, "Made."));
    await page.getByRole("heading", { name: "Packing list" }).waitFor();
    const gone = harness === "cordis" ? { name: "delete_file", path: chatFile.cordis } : { name: "write_file", path: chatFile.pi, content: "export const makeChat = () => ({ show() {} });" };
    await page.getByText("Made.", { exact: true }).waitFor();
    await Promise.all([page.waitForEvent("load"), one.say(script(gone, "Gone."))]);
    await page.getByLabel("Message to the agent").waitFor({ state: "detached" });
    await page.goto(`${new URL(page.url()).origin}/_fabric/edit`);
    await page.getByLabel("Message to the agent").waitFor();
    await one.shot(`${harness}-5-edit`);
    await one.menu();
    await page.getByRole("button", { name: "Put the built-in agent back into the app" }).click();
    await page.getByRole("heading", { name: "Packing list" }).waitFor();
    await page.getByLabel("Message to the agent").waitFor();
  });
for (const harness of ["cordis", "pi"])
  test(`${harness}: an agent that doesn't start is replaced by the built-in one`, { timeout: 60_000 }, async () => {
    const one = await person(),
      { page } = one;
    await newApp(one, harness, script(make, "Made."));
    await page.getByRole("heading", { name: "Packing list" }).waitFor();
    await one.say(script({ name: "write_file", path: "agent/main.js", content: "export const start = 1 +;" }, "Broke it."));
    await page.getByText("this is the built-in one").waitFor();
    await one.say(script({ name: "delete_file", path: "agent/main.js" }, "Still here."));
    await page.getByText("Still here.", { exact: true }).waitFor();
  });
test("cordis: a new plugin works in the same request, and a broken one doesn't take the old one with it", { timeout: 60_000 }, async () => {
  const one = await person(),
    { page } = one;
  const plugin = (body) => ({ name: "write_file", path: "agent/plugins/dice.js", content: `export function apply(ctx, agent) { ${body} }` });
  const dice = plugin('agent.tool({ name: "roll", description: "Roll", parameters: { type: "object", properties: {} }, run: () => "rolled 4" }); ctx.on("data/changed", ({ key }) => { window.heard = key; });');
  await newApp(one, "cordis", script(dice, { name: "roll" }, plugin("throw new Error('no dice');"), { name: "roll" }, { name: "put_data", key: "k", value: 1 }, "Rolled."));
  await page.getByText("Rolled.", { exact: true }).waitFor();
  // The page loads again when the request is done, so this waits in a way that lasts through that.
  const talk = JSON.parse(await (await page.waitForFunction(() => JSON.stringify(JSON.parse(localStorage.selvedgeTalk ?? '{"messages":[]}').messages.filter((one) => one.role === "tool").map((one) => one.content)))).jsonValue());
  assert.equal(talk[1], "rolled 4");
  assert.match(talk[2], /no dice/);
  assert.equal(talk[3], "rolled 4");
});
test("a visitor asks the first page's agent for a change, and gets a copy that the agent changes", { timeout: 60_000 }, async () => {
  const one = await person(),
    { page } = one;
  await page.goto(at.site);
  await page.getByRole("link", { name: "Sign in" }).waitFor();
  await one.shot("home-1");
  await page.getByRole("button", { name: "Change this page" }).click();
  await one.shot("home-2-agent");
  await one.say(script({ name: "edit_file", path: "app/page.html", old: "What should this page be?", new: "What shall we make?" }, "Changed the question."));
  await useOwn(page);
  await page.getByLabel("What shall we make?").waitFor();
  await page.getByText("Changed the question.", { exact: true }).waitFor();
  await one.shot("home-3-copy");
  const copy = new URL(page.url()).origin;
  assert.notEqual(copy, at.site);
  // The copy does what the first page does.
  await page.getByLabel("What shall we make?").fill(script(make, "Made."));
  await page.getByRole("button", { name: "Make it" }).click();
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  assert.ok(![copy, at.site].includes(new URL(page.url()).origin));
  await page.goto(at.site);
  await page.getByLabel("What should this page be?").waitFor();
  assert.deepEqual(one.problems, []);
});
test("on a phone, the first page has room for its agent", async () => {
  const one = await person();
  await one.page.setViewportSize({ width: 390, height: 800 });
  await one.page.goto(at.site);
  const button = one.page.getByRole("button", { name: "Change this page" }),
    link = await one.page.getByRole("link", { name: "Sign in" }).boundingBox();
  assert.ok(link.x + link.width < (await button.boundingBox()).x);
  await one.shot("phone-home-1");
  await button.click();
  await one.shot("phone-home-2");
});
test("on a phone, the chat leaves room for the app", async () => {
  const one = await person();
  await one.page.setViewportSize({ width: 390, height: 800 });
  await newApp(one, "cordis", script(make, "Made."));
  await one.page.getByRole("heading", { name: "Packing list" }).waitFor();
  await one.page.getByText("Made.", { exact: true }).waitFor();
  await one.shot("phone-1");
  const box = await one.page.locator(".dock").boundingBox();
  assert.ok(box.y > 300 && box.width === 390);
});
