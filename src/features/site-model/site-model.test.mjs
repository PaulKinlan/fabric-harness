import assert from "node:assert/strict";
import { test } from "node:test";
import { enter, start, useSite } from "../../../tests/app.mjs";
import { ask, startSite } from "../../../tests/site.mjs";

useSite({ SITE_MODEL_EACH: "2" });

test("the site's model answers, and has a limit for each visitor", async () => {
  const app = await start();
  const question = { messages: [{ role: "user", content: "hello" }] };
  for (let i = 0; i < 2; i++) assert.match((await ask(`${app.app}/_fabric/api/model`, { body: question, cookie: app.cookie })).text, /You /);
  const full = await ask(`${app.app}/_fabric/api/model`, { body: question, cookie: app.cookie });
  assert.equal(full.status, 429);
  assert.match(full.text, /You have used today's/);
});
test("the site's model stops for everyone at its limit in dollars", async () => {
  const other = await startSite({ vars: { SITE_MODEL: "on", SITE_DOLLARS: "1" } });
  try {
    const made = await enter((await ask(`${other.site}/_fabric/start`, { body: { harness: "pi" } })).json),
      say = (content) => ask(`${made.app}/_fabric/api/model`, { body: { messages: [{ role: "user", content }] }, cookie: made.cookie });
    assert.equal((await say("Take 800000 tokens")).status, 200);
    await new Promise((next) => setTimeout(next, 300));
    assert.equal((await say("Take 100000 tokens")).status, 200);
    await new Promise((next) => setTimeout(next, 300));
    const full = await say("hello");
    assert.equal(full.status, 429);
    assert.match(full.text, /used up for today/);
  } finally {
    await other.stop();
  }
});
