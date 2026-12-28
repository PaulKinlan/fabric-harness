// An app that was made with the pi agent goes on with the agent that apps have now.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, make, person, script, useBrowser, useOwn } from "../../../tests/browser.mjs";
import { ask } from "../../../tests/site.mjs";

useBrowser();

const blank = async () => {
  const { url } = (await ask(`${at.site}/_fabric/start`, { body: {} })).json;
  return { url, files: (await ask(`${url}_fabric/copy`)).json.files };
};
const PI = {
  "agent/main.js": 'import { Agent } from "/_fabric/lib/pi.js";\nimport { asChat } from "./model.js";\nexport async function start() {}',
  "agent/model.js": 'import { createAssistantMessageEventStream } from "/_fabric/lib/pi.js";\nexport const asChat = 1;',
  "agent/README.md": "It runs on pi-agent-core.",
};
// What pi kept in the browser.
const TALK = {
  messages: [
    { role: "user", content: [{ type: "text", text: "Make a packing list" }] },
    { role: "assistant", stopReason: "toolUse", content: [{ type: "text", text: "I'll write it." }, { type: "toolCall", id: "c1", name: "write_file", arguments: { path: "app/index.js" } }] },
    { role: "toolResult", toolCallId: "c1", content: [{ type: "text", text: "Saved" }] },
    { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "The list is there." }] },
  ],
  notes: [{ at: 4, content: "A note from before." }],
  busy: false,
};

test("an app made with pi gets the new agent when its owner opens it, with the talk and the owner's changes", { timeout: 60_000 }, async () => {
  const one = await person(),
    { page } = one,
    { url, files } = await blank(),
    own = Object.fromEntries(Object.entries(files).filter(([path]) => !path.startsWith("agent/plugins/")));
  own["agent/chat.js"] = own["agent/chat.js"].replace("What should change?", "My own words");
  own["app/index.js"] = make.content;
  const made = (await ask(`${url}_fabric/fork`, { body: { title: "Packing", files: { ...own, ...PI } } })).json,
    app = new URL(made.url).origin;
  await page.addInitScript((talk) => (localStorage.selvedgeTalk ??= talk), JSON.stringify(TALK));

  // Nobody but the owner changes it.
  assert.equal((await ask(`${app}/_fabric/api/state`)).json.onPi, undefined);
  assert.equal((await ask(`${app}/_fabric/api/leave-pi`, { body: {} })).status, 403);

  await page.goto(made.enter);
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  await page.getByPlaceholder("My own words").waitFor();
  for (const text of ["Make a packing list", "The list is there.", "A note from before."]) await page.getByText(text, { exact: true }).waitFor();
  assert.equal(await page.getByText("this is the built-in one").count(), 0);

  const get = (action) => page.evaluate((action) => fetch(`/_fabric/api/${action}`).then((answer) => answer.json()), action),
    now = await get("files");
  assert.ok(now["agent/plugins/loop.js"]);
  assert.equal(now["agent/model.js"], undefined);
  assert.doesNotMatch(Object.values(now).join(), /lib\/pi\.js/);
  const steps = await get("history");
  assert.deepEqual(steps.map((step) => step.undoes), ["agent", null]);
  assert.equal((await get("state")).title, "Packing");

  // It happens once, and the agent works.
  await page.reload();
  await page.getByPlaceholder("My own words").waitFor();
  assert.equal((await get("history")).length, 2);
  await one.say(script({ name: "edit_file", path: "app/index.js", old: "<h1>Packing list</h1>", new: "<h1>Trip</h1>" }, "Renamed."));
  await useOwn(page);
  await page.getByRole("heading", { name: "Trip" }).waitFor();
  await page.getByText("Renamed.", { exact: true }).waitFor();
  await page.getByText("The list is there.", { exact: true }).waitFor();
});
