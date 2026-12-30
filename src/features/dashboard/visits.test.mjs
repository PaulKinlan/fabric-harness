import assert from "node:assert/strict";
import { test } from "node:test";
import { at, enter, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite();

test("views of an app's pages are counted for its owner, without knowing who wasn't signed in", { timeout: 90_000 }, async () => {
  const app = await enter((await ask(`${at.site}/_fabric/start`, { body: {} })).json);
  assert.equal((await ask(`${app.app}/`, { cookie: app.cookie })).status, 200);
  assert.equal((await ask(`${app.app}/`)).status, 200);
  assert.equal((await ask(`${app.app}/`)).status, 200);
  await new Promise((next) => setTimeout(next, 300));
  const state = await app.api("state");
  assert.equal(state.visits.today, 3);
  assert.equal(state.visits.week, 3);
  // What a visitor sees doesn't say how many people were here.
  const seen = (await ask(`${app.app}/_fabric/api/state`)).json;
  assert.equal(seen.visits, undefined);
});
