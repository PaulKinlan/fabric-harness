import assert from "node:assert/strict";
import { test } from "node:test";
import { at, enter, NOTES, start, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite();

test("the first page can be read and forked, and a fork makes new apps too", async () => {
  const about = (await ask(`${at.site}/_fabric`)).text,
    { files } = (await ask(`${at.site}/_fabric/source`)).json;
  assert.match(about, /POST http:\/\/localhost:\d+\/_fabric\/fork/);
  assert.ok(files["app/index.js"] && files["agent/main.js"] && files["AGENTS.md"]);
  const made = (await ask(`${at.site}/_fabric/fork`, { body: {} })).json;
  assert.equal(made.problem, null);
  const app = await enter(made);
  assert.match(await app.page(), /What should this page be\?/);
  assert.match(await app.page("/home.mjs"), /_fabric\/start/);
  assert.equal((await app.api("state")).owner, true);
  await app.change("Rename it", { "app/page.html": files["app/page.html"].replace("What should this page be?", "What do you need?") });
  assert.match(await app.page(), /What do you need\?/);
  assert.match((await ask(at.site)).text, /What should this page be\?/);
  // The site's account doesn't pay for a copy.
  assert.equal((await app.api("state")).siteModel, false);
  await app.api("model", { messages: [{ role: "user", content: "Hello" }] }, 403);
  // From the copy, a new blank app. Only from its own page.
  const blank = await ask(`${app.app}/_fabric/start`, { body: { harness: "pi" } });
  const fresh = await enter(blank.json);
  assert.match(await fresh.page(), /<body><\/body>/);
  assert.equal((await fresh.api("state")).siteModel, true);
  for (const path of ["start", "fork"]) assert.equal((await ask(`${at.site}/_fabric/${path}`, { body: { harness: "pi" }, headers: { origin: app.app } })).status, 403);
});
test("a fork is a copy with only the shared data, and the first app stays the same", async () => {
  const app = await start({ "app/index.js": NOTES });
  await app.page("/add?id=a&text=open");
  await app.page("/add?id=secret&text=hidden");
  const fork = await enter((await ask(`${app.app}/_fabric/fork`, { body: {}, headers: { origin: undefined } }).catch(() => ask(`${app.app}/_fabric/fork`, { body: {} }))).json);
  assert.match(await fork.page(), /open/);
  assert.doesNotMatch(await fork.page(), /hidden/);
  await fork.change("Change the fork", { "app/index.js": NOTES.replace("Notes", "Forked") });
  assert.match(await fork.page(), /Forked/);
  assert.match(await app.page(), /<h1>Notes/);
});
