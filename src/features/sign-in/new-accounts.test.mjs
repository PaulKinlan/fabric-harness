import assert from "node:assert/strict";
import { test } from "node:test";
import { at, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite({ NEW_ACCOUNTS_EACH: "1", NEW_ACCOUNTS_ALL: "5" });

test("a visitor can only start so many new passkeys a day", async () => {
  const first = await ask(`${at.site}/api/new-options`, { body: { name: "Ada" } });
  assert.equal(first.status, 200, first.text);
  assert.ok(first.json.options);
  const second = await ask(`${at.site}/api/new-options`, { body: { name: "Bo" } });
  assert.equal(second.status, 429);
  assert.match(second.json.error, /Too many new passkeys today/);
});
