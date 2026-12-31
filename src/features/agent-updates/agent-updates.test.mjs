// An app gets a newer agent when its own is one that we shipped, and keeps one that the owner changed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { NOTES, start, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite();

const root = new URL("../../../", import.meta.url),
  shipped = JSON.parse(await readFile(new URL("shipped.json", import.meta.url), "utf8")),
  blank = JSON.parse(await readFile(new URL("dist/templates/blank.json", root), "utf8")),
  // As it was on 28 December 2026, before the agent went on after an error.
  OLD = await readFile(new URL("old-loop.txt", import.meta.url), "utf8");

test("every file of the agent is in the list of what we shipped", () => {
  for (const [path, text] of Object.entries(blank))
    if (path === "AGENTS.md" || path.startsWith("agent/")) assert.ok(shipped[path]?.includes(createHash("sha256").update(text).digest("hex").slice(0, 24)), `${path} changed. Run npm run shipped`);
});
test("an older agent becomes the newest once, and the app and what the owner added stay", { timeout: 60_000 }, async () => {
  const app = await start({ "app/index.js": NOTES, "agent/plugins/loop.js": OLD, "agent/plugins/mine.js": "export const apply = () => {};" });
  assert.equal((await ask(`${app.app}/_fabric/api/state`)).json.agentOld, undefined);
  assert.equal((await ask(`${app.app}/_fabric/api/update-agent`, { body: {} })).status, 403);

  // Work that isn't finished stays.
  await app.api("begin", { message: "Half" });
  assert.equal((await app.api("state")).agentOld, undefined);
  assert.equal((await app.api("update-agent", {})).updated, false);
  await app.api("finish", {});

  assert.equal((await app.api("state")).agentOld, true);
  assert.equal((await app.api("update-agent", {})).updated, true);
  const files = await app.api("files");
  assert.equal(files["agent/plugins/loop.js"], blank["agent/plugins/loop.js"]);
  assert.equal(files["app/index.js"], NOTES);
  assert.ok(files["agent/plugins/mine.js"]);
  assert.match(await app.page(), /Notes/);
  assert.equal((await app.api("state")).agentOld, undefined);
  assert.equal((await app.api("history"))[0].undoes, "agent");
});
test("an agent that the owner changed stays, and so does a file that they deleted", { timeout: 60_000 }, async () => {
  const changed = await start({ "agent/plugins/loop.js": OLD, "agent/chat.js": `${blank["agent/chat.js"]}// Mine` });
  assert.equal((await changed.api("state")).agentOld, undefined);
  const without = await start({ "agent/plugins/loop.js": OLD, "agent/plugins/chat.js": null });
  assert.equal((await without.api("update-agent", {})).updated, true);
  assert.equal((await without.api("files"))["agent/plugins/chat.js"], undefined);
});
test("an app that doesn't start gets it too, and the owner's agent hears what failed", { timeout: 60_000 }, async () => {
  const app = await start({ "app/index.js": "export default {", "agent/plugins/loop.js": OLD });
  assert.equal((await app.api("update-agent", {})).updated, true);
  await app.api("fault", { path: "/", message: "quiz is not defined" });
  const [failure] = await app.api("failures");
  assert.match(failure.message, /quiz is not defined/);
  assert.equal((await ask(`${app.app}/_fabric/api/failures`)).status, 403);
});
