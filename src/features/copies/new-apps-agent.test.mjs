// A paired agent makes an app as its person, so the account that is signed in pays the account's limits, and the gate counts it too.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, useBrowser } from "../../../tests/browser.mjs";
import { agentAt, pair, person } from "../../../tests/people.mjs";

const CODE = "a-setup-code-for-the-agents";
useBrowser({ NEW_APPS_WHO: "account", NEW_APPS_EACH: "1", ADMIN_CODE: CODE });

test("a paired agent makes an app as its person, counted for their account", { timeout: 60_000 }, async () => {
  const me = await person("Mo");
  await me.page.goto(`${at.site}/sign-in`);
  await me.signUp();
  await me.page.waitForURL(`${at.site}/`);
  const agent = agentAt(at.site, await pair(me, null, "Maker"));
  const made = await agent("make_app", { title: "Made by an agent" });
  assert.equal(made.title, "Made by an agent");
  assert.match(made.url, /^http:\/\/[a-z0-9]{16}\.localhost:\d+\/$/);
  // The person's one new app a day is used up, whoever asks.
  assert.match(await agent("make_app", { title: "Another" }, true), /Too many new apps today/);
  // And an admin can turn new apps off under the agent too.
  assert.equal((await me.call("/api/admin-code", { code: CODE })).status, 200);
  assert.equal((await me.call("/api/admin-new-apps", { who: "nobody" })).status, 200);
  assert.match(await agent("make_app", { title: "One more" }, true), /turned off/);
  assert.deepEqual(me.problems, []);
});
