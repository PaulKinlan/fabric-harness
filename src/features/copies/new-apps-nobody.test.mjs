import assert from "node:assert/strict";
import { test } from "node:test";
import { at, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite({ NEW_APPS_WHO: "nobody" });

test("when new apps are off, no way of making one works", async () => {
  for (const [path, body] of [["start", {}], ["fork", {}], ["copy", { from: "https://elsewhere.example" }]]) {
    const refused = await ask(`${at.site}/_fabric/${path}`, { body });
    assert.equal(refused.status, 403, path);
    assert.match(refused.json.error, /turned off/);
  }
});
