// The first requests after a deploy, which all find that the repository is behind.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ask, startSite } from "../../../tests/site.mjs";

let at;
before(async () => (at = await startSite()), { timeout: 90_000 });
after(() => at?.stop());

test("requests that bring the repository up to date together all get an answer", async () => {
  const answers = await Promise.all(Array.from({ length: 4 }, () => ask(`${at.site}/_fabric/git/info/refs?service=git-upload-pack`)));
  assert.deepEqual(answers.map((one) => one.status), [200, 200, 200, 200], at.log());
});
