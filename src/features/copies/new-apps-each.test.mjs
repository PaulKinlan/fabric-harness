import assert from "node:assert/strict";
import { test } from "node:test";
import { at, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite({ NEW_APPS_EACH: "1", NEW_APPS_ALL: "10" });

test("each visitor's address is counted on its own", async () => {
  const atAddress = (address) => ask(`${at.site}/_fabric/start`, { body: {}, headers: { "cf-connecting-ip": address } });
  const one = await atAddress("203.0.113.1");
  assert.equal(one.status, 200, one.text);
  const again = await atAddress("203.0.113.1");
  assert.equal(again.status, 429);
  assert.match(again.json.error, /Too many new apps today/);
  const two = await atAddress("203.0.113.2");
  assert.equal(two.status, 200, two.text);
});
