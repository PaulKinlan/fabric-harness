// What keeps a change that nobody approved away from the token that deploys, and what counts as tested.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { logOf, testsOf, whyNoTests } from "./builds.js";
import { startBuilds } from "./stand-in.mjs";

let cloudflare;
before(async () => (cloudflare = await startBuilds()));
after(() => cloudflare?.stop());

test("a branch is only built with a token of its own, and by the tests", async () => {
  const { env, settings } = cloudflare,
    good = structuredClone(settings);
  assert.equal(await whyNoTests(env), null);
  const refuses = async (change, why) => {
    cloudflare.settings = structuredClone(good);
    change(cloudflare.settings);
    assert.match(await whyNoTests(env), why);
  };
  await refuses((now) => (now.previews_enabled = false), /is off/);
  await refuses((now) => (now.previews_base_config = null), /no settings/);
  await refuses((now) => (now.previews_base_config.build_token_uuid = "deploys"), /deploys this site/);
  await refuses((now) => (now.previews_base_config.build_token_uuid = "another"), /nobody has confirmed.*another$/);
  // The token comes first, so that nobody is told to turn the builds on while it is wrong.
  await refuses((now) => ((now.previews_enabled = false), (now.previews_base_config.build_token_uuid = "deploys")), /deploys this site/);
  await refuses((now) => delete now.previews_base_config.build_token_uuid, /deploys this site/);
  await refuses((now) => delete now.production_settings.build_token_uuid, /deploys this site/);
  await refuses((now) => (now.previews_base_config.build_command = "npm run build"), /doesn't run the tests/);
  cloudflare.settings = good;
  assert.match(await whyNoTests({ ...env, BUILDS_TEST_TOKEN: undefined }), /nobody has confirmed/);
  assert.match(await whyNoTests({ ...env, BUILDS_TOKEN: "" }), /setup isn't finished/);
  await assert.rejects(whyNoTests({ ...env, BUILDS_TOKEN: "wrong" }), /Not allowed/);
});

test("only the newest build of that commit and branch counts, when it ran the tests", async () => {
  const { env } = cloudflare,
    change = { name: "change/one", commit: "a1" },
    state = async (one = change) => (await testsOf(env, [one]))[0].state;
  assert.deepEqual(await testsOf(env, []), []);
  assert.equal(await state(), "waiting");
  cloudflare.build({ name: "main", commit: "a1" }, "success");
  cloudflare.build(change, "success", "npm run build");
  assert.equal(await state(), "waiting");
  cloudflare.build(change);
  assert.equal(await state(), "running");
  for (const outcome of ["fail", "skipped", "cancelled", "terminated"]) {
    cloudflare.build(change, outcome);
    assert.equal(await state(), "failed", outcome);
  }
  cloudflare.build(change, "success");
  assert.equal(await state(), "passed");
  assert.equal(await state({ ...change, commit: "a2" }), "waiting");
  cloudflare.logs["build-0"] = ["one", "two", "three"];
  assert.equal(await logOf(env, "build-0"), "one\ntwo\nthree");
});
