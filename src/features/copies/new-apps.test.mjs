import assert from "node:assert/strict";
import { test } from "node:test";
import { at, enter, NOTES, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite({ NEW_APPS_ALL: "1" });

test("only one new app can be made in a day, for everyone", async () => {
  const made = await ask(`${at.site}/_fabric/start`, { body: {} });
  assert.equal(made.status, 200, made.text);
  const app = await enter(made.json);
  assert.match(await app.page(), /<body><\/body>/);
  // Nor from an app's page, nor a copy of one that is saved.
  const again = await ask(`${at.site}/_fabric/start`, { body: {} });
  assert.equal(again.status, 429);
  assert.match(again.json.error, /Too many new apps today/);
  const fork = await ask(`${app.app}/_fabric/fork`, { body: {} });
  assert.equal(fork.status, 429);
  await app.change("Add notes", { "app/index.js": NOTES });
  assert.equal((await ask(`${app.app}/_fabric/fork`, { body: {} })).status, 429);
});
