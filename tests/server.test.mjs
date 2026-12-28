// What the core does for every app.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, enter, NOTES, start, useSite } from "./app.mjs";
import { ask } from "./site.mjs";

useSite();

test("a new app is a blank page with the agent's script, at its own address", async () => {
  const app = await start(),
    page = await ask(`${app.app}/`);
  assert.match(page.text, /<body><\/body>/);
  assert.match(page.text, /src="\/_fabric\/agent\.js"><\/script>$/);
  assert.match(page.headers["content-security-policy"], /default-src 'self'/);
  assert.equal((await app.api("state")).owner, true);
  assert.equal((await ask(`${app.app}/_fabric/api/state`)).json.owner, false);
});
test("a ticket works once", async () => {
  const made = (await ask(`${at.site}/_fabric/start`, { body: { harness: "pi" } })).json;
  assert.equal((await ask(made.enter)).status, 302);
  assert.equal((await ask(made.enter)).status, 400);
});
test("only the owner, from the app's own page, can change it", async () => {
  const app = await start();
  assert.equal((await ask(`${app.app}/_fabric/api/begin`, { body: { message: "x" } })).status, 403);
  assert.equal((await ask(`${app.app}/_fabric/api/begin`, { body: { message: "x" }, cookie: app.cookie, headers: { origin: at.site } })).status, 403);
});
test("the agent tries a working copy, and it goes live as one step", async () => {
  const app = await start();
  await app.api("begin", { message: "Make notes" });
  await app.api("edit", { path: "app/index.js", text: NOTES });
  assert.match((await app.api("try", { path: "/" })).text, /Notes/);
  assert.doesNotMatch(await app.page(), /Notes/);
  assert.equal((await app.api("finish", {})).problem, null);
  assert.match(await app.page(), /Notes/);
  assert.equal((await app.api("history"))[0].message, "Make notes");
});
test("the app has no network, and doesn't see the owner's cookie", async () => {
  const app = await start({ "app/index.js": NOTES });
  assert.match(await app.page("/net"), /blocked/);
  assert.doesNotMatch(await app.page("/seen"), /cookie/);
});
test("a version that doesn't start is kept, and doesn't go live", async () => {
  const app = await start({ "app/index.js": NOTES });
  const done = await app.change("Break it", { "app/index.js": "export default {" });
  assert.ok(done.problem);
  assert.match(await app.page(), /Notes/);
  assert.match((await app.api("work").catch(() => app.api("files")))["app/index.js"], /^export default \{$/);
  assert.equal((await app.change("Mend it", { "app/index.js": NOTES.replace("Notes", "Mended") })).problem, null);
  assert.match(await app.page(), /Mended/);
});
test("undo takes back one request's code and data, and leaves what someone changed since", async () => {
  const app = await start({ "app/index.js": NOTES });
  await ask(`${app.app}/add?id=a&text=first`);
  await app.api("begin", { message: "Rename and tidy" });
  await app.api("edit", { path: "app/index.js", text: NOTES.replace("Notes", "Tidy") });
  await app.api("data", { op: "put", key: "note:a", value: "agent" });
  await app.api("try", { path: "/add?id=b&text=agent" });
  await app.api("finish", {});
  await ask(`${app.app}/add?id=b&text=visitor`);
  const step = (await app.api("history"))[0];
  const undone = await app.api("undo", { step: step.n });
  assert.deepEqual(undone.data, { changed: ["note:a"], kept: ["note:b"] });
  assert.match(await app.page(), /<h1>Notes<\/h1><p>note:a=first,note:b=visitor/);
  await app.api("undo", { step: step.n });
  assert.match(await app.page(), /<h1>Tidy<\/h1><p>note:a=agent,note:b=visitor/);
});
test("a change to lines that changed in the meantime is refused, and one to other lines goes in", async () => {
  const app = await start({ "app/index.js": NOTES, "app/notes.txt": "one\ntwo\nthree\nfour" });
  await app.change("Change the first line", { "app/notes.txt": "ONE\ntwo\nthree\nfour" });
  const { n } = (await app.api("history"))[0];
  await app.api("begin", { message: "Change the last line" });
  await app.api("undo", { step: n }); // Someone else changes the app while the agent works.
  await app.api("edit", { path: "app/notes.txt", text: "ONE\ntwo\nthree\nFOUR" });
  await app.api("finish", {});
  assert.equal((await app.api("files"))["app/notes.txt"], "one\ntwo\nthree\nFOUR");
  await app.api("begin", { message: "Change the first line too" });
  await app.api("undo", { step: n });
  await app.api("edit", { path: "app/notes.txt", text: "1\ntwo\nthree\nFOUR" });
  assert.match((await app.api("finish", {}, 409)).error, /same lines in app\/notes\.txt/);
  assert.equal((await app.api("files"))["app/notes.txt"], "ONE\ntwo\nthree\nFOUR");
});
test("a request that only changed data can be undone", async () => {
  const app = await start({ "app/index.js": NOTES });
  await app.api("begin", { message: "Add milk" });
  await app.api("data", { op: "put", key: "note:m", value: "milk" });
  await app.api("finish", {});
  assert.match(await app.page(), /milk/);
  await app.api("undo", { step: (await app.api("history"))[0].n });
  assert.doesNotMatch(await app.page(), /milk/);
});
test("in normal use, a person undoes the last thing they did", async () => {
  const app = await start({ "app/index.js": NOTES });
  await app.page("/add?id=a&text=one");
  await app.page("/remove?id=a");
  assert.doesNotMatch(await app.page(), /one/);
  await app.api("undo-last", {});
  assert.match(await app.page(), /one/);
});
test("/_fabric says how to go on, and the source can be read", async () => {
  const app = await start({ "app/index.js": NOTES });
  assert.match((await ask(`${app.app}/_fabric`)).text, /POST http.*\/_fabric\/fork/);
  assert.equal((await ask(`${app.app}/_fabric/source`)).json.files["app/index.js"], NOTES);
});
test("an app's files go in app/ and agent/, away from the server's", async () => {
  const app = await start();
  await app.api("begin", { message: "Change the server" });
  assert.match((await app.api("edit", { path: "src/core/worker.js", text: "" }, 400)).error, /in app\/ or agent\//);
  assert.equal((await ask(`${at.site}/_fabric/fork`, { body: { files: { "app/index.js": NOTES, "wrangler.jsonc": "{}" } } })).status, 400);
});
