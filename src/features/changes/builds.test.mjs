// What keeps a change that nobody approved away from the token that deploys.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { whyNoBranch } from "./builds.js";
import { startBuilds } from "./stand-in.mjs";

let cloudflare;
before(async () => (cloudflare = await startBuilds()));
after(() => cloudflare?.stop());

test("nothing is pushed while Cloudflare would build a branch with a token that may deploy", async () => {
  const { env } = cloudflare,
    now = async (on, branches, live = "deploys") => {
      cloudflare.settings = { previews_enabled: on, production_settings: { build_token_uuid: live }, previews_base_config: branches && { build_token_uuid: branches } };
      return whyNoBranch(env);
    };
  assert.equal(await now(false, "deploys"), null);
  assert.equal(await now(false, null), null);
  assert.equal(await now(true, "reads"), null);
  for (const given of [[true, "deploys"], [true, "another"], [true, null], [undefined, "deploys"], [true, "reads", "reads"]]) assert.match(await now(...given), /Turn it off/, String(given));
  assert.match(await whyNoBranch({ ...env, BUILDS_TEST_TOKEN: undefined }), /Turn it off/);
  assert.match(await whyNoBranch({ ...env, BUILDS_TOKEN: "" }), /can't see/);
  await assert.rejects(whyNoBranch({ ...env, BUILDS_TOKEN: "wrong" }), /Not allowed/);
});
