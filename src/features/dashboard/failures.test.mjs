import assert from "node:assert/strict";
import { test } from "node:test";
import { at, enter, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite();

const BROKEN = `export default {
  async fetch(request) {
    if (new URL(request.url).pathname === "/broken") throw new Error("nope");
    return new Response("<h1>ok</h1>", { headers: { "content-type": "text/html" } });
  },
};`;

test("a request that a live app fails is counted, logged, shown and cleared by the next version", { timeout: 90_000 }, async () => {
  const app = await enter((await ask(`${at.site}/_fabric/start`, { body: {} })).json);
  await app.change("A page that can fail", { "app/index.js": BROKEN });
  assert.equal((await ask(`${app.app}/`)).status, 200);

  const failed = await ask(`${app.app}/broken`, { cookie: app.cookie });
  assert.equal(failed.status, 500);
  assert.match(failed.text, /This app failed/);
  assert.match(failed.text, /The app failed: nope/);
  assert.match(failed.text, /Open the editor/);
  assert.match(failed.text, /Reference [0-9a-f]{8}/);
  assert.match(failed.headers["x-request-id"] ?? "", /^[0-9a-f]{8}$/);

  const state = await app.api("state");
  assert.equal(state.failures.count, 1);
  assert.equal(state.failures.path, "/broken");

  // A visitor learns less, and the same kind of reference.
  const other = await ask(`${app.app}/broken`);
  assert.equal(other.status, 500);
  assert.match(other.text, /Its owner can put this right/);
  assert.doesNotMatch(other.text, /nope/);

  await new Promise((next) => setTimeout(next, 500));
  const logged = at.log().split("\n").filter((line) => line.includes('"status":500') && line.includes('"error":"The app failed: nope"'));
  assert.ok(logged.length >= 2, at.log().split("\n").filter((line) => /failed|rid/.test(line)).slice(-20).join("\n"));
  assert.match(logged[0], /"rid":"[0-9a-f]{8}"/);

  // A new live version clears what the last one failed on.
  await app.change("Fix it", { "app/index.js": `export default { async fetch(request) { return new Response("<h1>fixed</h1>", { headers: { "content-type": "text/html" } }); } };` });
  assert.equal((await ask(`${app.app}/broken`)).status, 200);
  assert.equal((await app.api("state")).failures, null);
});

test("the page watches for script faults, and sends them to the app's failures", { timeout: 90_000 }, async () => {
  const app = await enter((await ask(`${at.site}/_fabric/start`, { body: {} })).json),
    page = await app.page("/");
  assert.match(page, /page\/core\/faults\.js\?v=/);
  assert.match(page, /agent\.js\?v=/);
  const sent = await ask(`${app.app}/_fabric/api/fault`, { body: { path: "/broken", message: "boom" }, cookie: app.cookie });
  assert.equal(sent.status, 200);
  const state = await app.api("state");
  assert.equal(state.failures.count, 1);
  assert.equal(state.failures.path, "/broken");
  assert.match(state.failures.message, /Script: boom/);
  // An app that isn't there can't be given faults.
  assert.equal((await ask(`${at.site.replace("localhost", "abcdefghijkmnpqr.localhost")}/_fabric/api/fault`, { body: { path: "/", message: "x" } })).status, 404);
});
