import assert from "node:assert/strict";
import { test } from "node:test";
import { at, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite({ NEW_APPS_WHO: "account" });

test("when only accounts can make apps, a visitor is sent to sign in", async () => {
  const made = await ask(`${at.site}/_fabric/start`, { body: {} });
  assert.equal(made.status, 401);
  assert.match(made.json.error, /passkey/);
  assert.equal(made.json.signIn, `${at.site}/sign-in`);
  const fork = await ask(`${at.site}/_fabric/fork`, { body: {} });
  assert.equal(fork.status, 401);
  assert.equal(fork.json.signIn, `${at.site}/sign-in`);
  // A copy of an app that is on another site also needs an account, and comes back to the copy page.
  const copy = await ask(`${at.site}/_fabric/copy`, { body: { from: "https://elsewhere.example" } });
  assert.equal(copy.status, 401);
  assert.equal(copy.json.signIn, `${at.site}/sign-in?back=${encodeURIComponent(`/_fabric/copy?from=${encodeURIComponent("https://elsewhere.example")}`)}`);
  // And so does a copy of one here, from the page that makes copies.
  const app = "abcdefghijkmnpqr",
    ofApp = await ask(`${at.site}/_fabric/copy`, { body: { app } });
  assert.equal(ofApp.status, 401);
  assert.equal(ofApp.json.signIn, `${at.site}/sign-in?back=${encodeURIComponent(`/_fabric/copy?app=${app}`)}`);
  assert.equal((await ask(`${at.site}/_fabric/copy`, { body: { app: "not-an-id" } })).status, 404);
});
