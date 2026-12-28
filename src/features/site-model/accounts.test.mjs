// Whose free questions are counted. Everyone here has the same IP address.
import assert from "node:assert/strict";
import { test } from "node:test";
import { enter } from "../../../tests/app.mjs";
import { at, useBrowser } from "../../../tests/browser.mjs";
import { owner, person } from "../../../tests/people.mjs";
import { ask } from "../../../tests/site.mjs";

useBrowser({ SITE_MODEL_EACH: "2" });

const question = { messages: [{ role: "user", content: "hello" }] };
const say = async ({ app, cookie }) => (await ask(`${app}/_fabric/api/model`, { body: question, cookie })).status;
const today = async ({ call }) => (await call("/_fabric/dashboard/data")).body.usage.questions;
/** Goes from the main site into a saved app, as `who`. */
const inside = async (who, id) => enter({ enter: (await who.call("/api/enter", { app: id })).body.url, url: who.app });

test("someone who is signed in has a count of their own, in all their apps", { timeout: 90_000 }, async () => {
  const ann = await owner("Ann"),
    bo = await owner("Bo"),
    anyone = await enter((await ask(`${at.site}/_fabric/start`, { body: {} })).json);
  assert.deepEqual([await say(anyone), await say(anyone), await say(anyone)], [200, 200, 429]);

  const saved = await inside(ann, ann.id);
  assert.equal(await today(ann), 0);
  assert.equal(await say(saved), 200);
  // A new app that Ann starts while signed in counts for Ann too, before it is saved.
  const fresh = await enter((await ann.call("/_fabric/start", {})).body);
  assert.equal(await say(fresh), 200);
  assert.equal(await today(ann), 2);
  assert.deepEqual([await say(saved), await say(fresh)], [429, 429]);
  // Someone else who opens Ann's draft doesn't use Ann's questions, or learn whose it is.
  assert.equal(await say({ app: fresh.app }), 429);
  assert.doesNotMatch(JSON.stringify(await fresh.api("state")), /Ann/);

  assert.equal(await today(bo), 0);
  assert.equal(await say(await inside(bo, bo.id)), 200);
  assert.equal(await today(bo), 1);
  assert.equal(await today(ann), 2);
});
test("a copy that someone saved doesn't use the site's model either", { timeout: 90_000 }, async () => {
  const cy = await person("Cy");
  await cy.call("/api/me");
  await cy.page.goto(`${at.site}/sign-in`);
  await cy.signUp();
  await cy.page.waitForURL(`${at.site}/`);
  const made = (await ask(`${at.site}/_fabric/fork`, { body: {} })).json,
    draft = await enter(made),
    claim = new URL((await draft.api("claim", {})).url).hash.slice("#claim=".length),
    { body } = await cy.call("/api/enter", { app: made.id, claim });
  const saved = await enter({ enter: body.url, url: made.url });
  assert.deepEqual([(await saved.api("state")).draft, (await saved.api("state")).siteModel], [false, false]);
  assert.equal(await say(saved), 403);
  assert.equal(await today(cy), 0);
});
