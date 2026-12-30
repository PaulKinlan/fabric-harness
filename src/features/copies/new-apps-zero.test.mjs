import assert from "node:assert/strict";
import { test } from "node:test";
import { at, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite({ NEW_APPS_ALL: "0" });

test("a limit of 0 turns new apps off, and says so rather than that the day's are used up", async () => {
  const refused = await ask(`${at.site}/_fabric/start`, { body: {} });
  assert.equal(refused.status, 403);
  assert.match(refused.json.error, /turned off/);
});
