import assert from "node:assert/strict";
import { test } from "node:test";
import { enter } from "../../../tests/app.mjs";
import { ask, startSite } from "../../../tests/site.mjs";

test("a question that is too long is refused before anything is spent", { timeout: 90_000 }, async () => {
  const site = await startSite({ vars: { SITE_MODEL: "on", SITE_DOLLARS: "1" } });
  try {
    const made = (await ask(`${site.site}/_fabric/start`, { body: {} })).json,
      app = await enter(made),
      long = "x".repeat(450_000);
    const refused = await ask(`${app.app}/_fabric/api/model`, { body: { messages: [{ role: "user", content: long }] }, cookie: app.cookie });
    assert.equal(refused.status, 413);
    assert.match(refused.json.error, /too long/);
    // The refused question didn't use up the visitor's questions.
    for (let i = 0; i < 2; i++) assert.equal((await ask(`${app.app}/_fabric/api/model`, { body: { messages: [{ role: "user", content: "hello" }] }, cookie: app.cookie })).status, 200);
  } finally {
    await site.stop();
  }
});

test("someone who isn't signed in has a smaller limit for each address", { timeout: 90_000 }, async () => {
  const site = await startSite({ vars: { SITE_MODEL: "on", SITE_MODEL_EACH: "100", SITE_MODEL_ANON: "2" } });
  try {
    const made = (await ask(`${site.site}/_fabric/start`, { body: {} })).json,
      app = await enter(made),
      question = { messages: [{ role: "user", content: "hello" }] };
    for (let i = 0; i < 2; i++) assert.equal((await ask(`${app.app}/_fabric/api/model`, { body: question })).status, 200);
    const full = await ask(`${app.app}/_fabric/api/model`, { body: question });
    assert.equal(full.status, 429);
    assert.match(full.text, /You have used today's/);
  } finally {
    await site.stop();
  }
});
