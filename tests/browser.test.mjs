// The "Ready when" list in docs/design.md, in a real browser. The model follows a script, so this tests everything but the model.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { promisify } from "node:util";
import { at, make, newApp, person, script, useBrowser, useOwn } from "./browser.mjs";

const run = promisify(execFile);
useBrowser();

test("a blank page becomes a packing list, is saved, shared and forked", { timeout: 120_000 }, async () => {
  const one = await person(),
    { page } = one;
  await one.passkeys();
  await newApp(one, script(make, { name: "try_app", path: "/" }, "It is a packing list now."));
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  await page.getByText("It is a packing list now.", { exact: true }).waitFor();
  await page.getByLabel("Item").fill("Socks");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("listitem").getByText("Socks", { exact: false }).first().waitFor();
  await one.shot("2-app");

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
  await one.shot("3-menu");
  await page.locator("#menu").getByRole("button", { name: /^Undo:/ }).first().click();
  await page.getByRole("button", { name: "Undo it" }).click();
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Remove Hat" }).count(), 0);
  await page.getByRole("button", { name: "Remove Socks" }).waitFor();

  // Save it, with a passkey.
  await one.menu();
  await page.getByRole("button", { name: "Save and share" }).click();
  await page.getByLabel("New here? Your name").fill("Ann");
  await one.shot("4-save");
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
  assert.match(await readFile(`${folder}/src/core/worker.js`, "utf8"), /export default/);
  const parent = (await git("rev-parse", "HEAD")).stdout.trim();
  const file = `${folder}/app/index.js`;
  await writeFile(file, (await readFile(file, "utf8")).replace("<h1>Packing list</h1>", "<h1>Pushed</h1>"));
  await writeFile(`${folder}/src/core/worker.js`, "broken("); // It has no effect here.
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

test("the app can remove its own chat, and the edit address brings it back", { timeout: 60_000 }, async () => {
  const one = await person(),
    { page } = one;
  await newApp(one, script(make, "Made."));
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  await page.getByText("Made.", { exact: true }).waitFor();
  await Promise.all([page.waitForEvent("load"), one.say(script({ name: "delete_file", path: "agent/plugins/chat.js" }, "Gone."))]);
  await page.getByLabel("Message to the agent").waitFor({ state: "detached" });
  await page.goto(`${new URL(page.url()).origin}/_fabric/edit`);
  await page.getByLabel("Message to the agent").waitFor();
  await one.shot("5-edit");
  await one.menu();
  await page.getByRole("button", { name: "Put the built-in agent back into the app" }).click();
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  await page.getByLabel("Message to the agent").waitFor();
});
test("an agent that doesn't start is replaced by the built-in one", { timeout: 60_000 }, async () => {
  const one = await person(),
    { page } = one;
  await newApp(one, script(make, "Made."));
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  await one.say(script({ name: "write_file", path: "agent/main.js", content: "export const start = 1 +;" }, "Broke it."));
  await page.getByText("this is the built-in one").waitFor();
  await one.say(script({ name: "delete_file", path: "agent/main.js" }, "Still here."));
  await page.getByText("Still here.", { exact: true }).waitFor();
});
test("a new plugin works in the same request, and a broken one doesn't take the old one with it", { timeout: 60_000 }, async () => {
  const one = await person(),
    { page } = one;
  const plugin = (body) => ({ name: "write_file", path: "agent/plugins/dice.js", content: `export function apply(ctx, agent) { ${body} }` });
  const dice = plugin('agent.tool({ name: "roll", description: "Roll", parameters: { type: "object", properties: {} }, run: () => "rolled 4" }); ctx.on("data/changed", ({ key }) => { window.heard = key; });');
  await newApp(one, script(dice, { name: "roll" }, plugin("throw new Error('no dice');"), { name: "roll" }, { name: "put_data", key: "k", value: 1 }, "Rolled."));
  await page.getByText("Rolled.", { exact: true }).waitFor();
  // The page loads again when the request is done, so this waits in a way that lasts through that.
  const talk = JSON.parse(await (await page.waitForFunction(() => JSON.stringify(JSON.parse(localStorage.selvedgeTalk ?? '{"messages":[]}').messages.filter((one) => one.role === "tool").map((one) => one.content)))).jsonValue());
  assert.equal(talk[1], "rolled 4");
  assert.match(talk[2], /no dice/);
  assert.equal(talk[3], "rolled 4");
});
test("on a phone, the chat leaves room for the app", async () => {
  const one = await person();
  await one.page.setViewportSize({ width: 390, height: 800 });
  await newApp(one, script(make, "Made."));
  await one.page.getByRole("heading", { name: "Packing list" }).waitFor();
  await one.page.getByText("Made.", { exact: true }).waitFor();
  await one.shot("phone-1");
  const box = await one.page.locator(".dock").boundingBox();
  assert.ok(box.y > 300 && box.width === 390);
});
test("an error in the page after a change goes back to the agent, and a change that works doesn't", { timeout: 60_000 }, async () => {
  const one = await person(),
    { page } = one,
    withScript = (code) => ({ name: "write_file", path: "app/index.js", content: `export default { fetch: () => new Response("<!doctype html><title>Quiz</title><h1>Quiz</h1><script>${code}</script>", { headers: { "content-type": "text/html" } }) };` });
  await newApp(one, script(withScript("startQuiz()"), "Made it."));
  await page.getByRole("heading", { name: "Quiz" }).waitFor();
  await page.getByText("Found something that doesn't work yet").first().waitFor();
  await page.getByText(/You said: \(From the app, not the person.*startQuiz is not defined/s).waitFor();
  // That try changed nothing, so it is the owner's now, and the chat says what still fails.
  await page.getByText(/yours to fix now.*startQuiz is not defined/s).waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/follow-up.png` });
  await one.say(script(withScript("document.title = 'Ready'"), "Mended it."));
  await page.getByText("Mended it.").waitFor();
  await page.waitForFunction(() => document.title === "Ready");
  await page.waitForTimeout(5000);
  assert.equal(await page.getByText("Found something that doesn't work yet").count(), 1);
});
