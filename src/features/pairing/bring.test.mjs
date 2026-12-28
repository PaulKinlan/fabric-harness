// Pairing comes before connecting a model account, wherever the agent in the page needs one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, make, newApp, person as visitor, script, useBrowser } from "../../../tests/browser.mjs";
import { agentAt, APP, owner, write } from "../../../tests/people.mjs";
import { ask } from "../../../tests/site.mjs";

useBrowser({ SITE_MODEL_EACH: "1" });
const buttons = (page) => page.locator("dialog button").allTextContents();

test("a visitor's request goes to their own agent, and the copy is saved on the way", { timeout: 60_000 }, async () => {
  const one = await visitor(),
    { page } = one,
    wish = "Make it blue & round,\nwith 100% more #notes + cheer";
  await one.passkeys();
  await page.goto(at.site);
  await page.getByRole("button", { name: "Change this page" }).click();
  await one.say(wish);
  await page.getByRole("heading", { name: "Bring your own agent" }).waitFor();
  assert.deepEqual(await buttons(page), ["Pair my own agent", "Connect a model account", "Cancel"]);
  await one.shot("bring-1-copy");
  const copy = new URL(page.url()).origin;
  await page.getByRole("button", { name: "Pair my own agent" }).click();
  await page.getByText("After that, you pair your agent with it.").waitFor();
  await one.shot("bring-2-save");
  await page.getByLabel("New here? Your name").fill("Fay");
  await page.getByRole("button", { name: "Make a passkey" }).click();
  await page.waitForURL((url) => url.origin === at.site && url.pathname === "/_fabric/pair");
  await page.getByRole("button", { name: "Make a code" }).waitFor();
  assert.ok(await page.getByRole("radio", { name: /^Only/ }).isChecked());
  assert.equal(await page.getByLabel("What should it do first?").inputValue(), wish);
  await one.shot("bring-3-pair");
  await page.getByRole("button", { name: "Make a code" }).click();
  await page.locator("#done").waitFor();
  const text = await page.locator("#text").textContent();
  await one.shot("bring-4-prompt");
  assert.ok(text.includes(`Then read ${copy}/_fabric, and work on the app`));
  assert.ok(text.endsWith(`Then do this: ${wish}`));
  const [, to, code] = /POST to (\S+) .*"code": "([^"]+)"/.exec(text),
    { token } = (await ask(to, { body: { code, name: "Codex" } })).json,
    use = agentAt(copy, token);
  await use("publish", { base: (await use("list_files")).version, note: "Make notes", changes: write(APP) });

  // The person is the owner in the app too, and the request isn't sent again.
  await page.getByRole("link", { name: "Open the app" }).click();
  await page.getByRole("heading", { name: "Notes" }).waitFor();
  await page.getByText("Your own agent takes it from here").waitFor();
  assert.equal(await page.getByText("The last request was cut off").count(), 0);
  assert.equal(await page.locator("dialog").count(), 0);
  await one.menu();
  await page.getByRole("button", { name: "Copy the link" }).waitFor();
  assert.deepEqual(one.problems, []);
});

test("when the free questions run out, both are offered, and the request goes on with a model account", { timeout: 60_000 }, async () => {
  const one = await visitor(),
    { page } = one;
  await newApp(one, script(make, "Made."));
  await page.getByRole("heading", { name: "The free questions are used up" }).waitFor();
  assert.deepEqual(await buttons(page), ["Pair my own agent", "Connect a model account", "Cancel"]);
  await one.shot("bring-5-used-up");
  await page.getByRole("button", { name: "Connect a model account" }).click();
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  await page.getByText("Made.", { exact: true }).waitFor();
});

test("someone who isn't signed in on the main site any more keeps the request", { timeout: 60_000 }, async () => {
  const { page, app } = await owner("Gus"),
    [main] = (await page.context().cookies(at.site)).filter(({ domain }) => domain.replace(/^\./, "") === new URL(at.site).hostname);
  await page.context().clearCookies({ name: main.name, domain: main.domain });
  await page.getByLabel("Message to the agent").fill("Add a clock");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  // Pairing comes first here too.
  await page.getByRole("button", { name: "Start on this site's account" }).waitFor();
  assert.deepEqual((await buttons(page)).slice(0, 2), ["Pair my own agent", "Start on this site's account"]);
  await page.getByRole("button", { name: "Pair my own agent" }).click();
  await page.getByRole("button", { name: "Use a passkey I have here" }).click();
  await page.getByRole("button", { name: "Make a code" }).waitFor();
  assert.equal(await page.getByLabel("What should it do first?").inputValue(), "Add a clock");
  assert.equal(new URL(page.url()).searchParams.get("app"), new URL(app).hostname.split(".")[0]);
});

test("a new blank app offers pairing first, from its ribbon too", { timeout: 60_000 }, async () => {
  const one = await visitor(),
    { page } = one;
  await page.goto((await ask(`${at.site}/_fabric/start`, { body: {} })).json.enter);
  await one.menu();
  await page.getByRole("button", { name: "Connect a model" }).click();
  await page.getByRole("heading", { name: "Bring your own agent" }).waitFor();
  assert.deepEqual(await buttons(page), ["Pair my own agent", "Start on this site's account", "Connect a model account", "Cancel"]);
  await one.shot("bring-6-blank");
  await page.getByRole("button", { name: "Cancel" }).click();
  await one.menu();
  await page.locator("#menu").getByRole("button", { name: "Pair an agent" }).click();
  await page.getByText("After that, you pair your agent with it.").waitFor();
});
