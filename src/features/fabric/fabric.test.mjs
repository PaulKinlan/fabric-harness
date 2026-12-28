// Reading an app the way the Fabric protocol says: https://fabric.stevekrouse.com/protocol
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { at, NOTES, start, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";

useSite();
const accept = { accept: "application/json" };

async function readable(site) {
  const page = await ask(`${site}/`);
  assert.equal(page.headers.link, '</_fabric>; rel="fabric"');
  assert.match((await ask(`${site}/_fabric`)).headers["content-type"], /^text\/plain/);
  const answer = await ask(`${site}/_fabric`, { headers: accept }),
    about = answer.json;
  assert.equal(answer.headers.vary, "accept");
  assert.equal(about.app, `${site}/`);
  assert.equal(about.protocol, "https://fabric.stevekrouse.com/protocol");
  assert.equal(about.source, `/_fabric/source/${about.version}`);
  const files = (await ask(site + about.source)).json;
  assert.ok(files["app/index.js"]);
  for (const path of ["app/index.js", "AGENTS.md"].filter((path) => files[path])) {
    const file = await ask(`${site}/_fabric/source/live/${path}`);
    assert.equal(createHash("sha256").update(file.text).digest("hex"), files[path]);
    assert.match(file.headers["content-type"], /^text\/plain/);
    assert.equal(file.headers["x-content-type-options"], "nosniff");
    assert.equal(file.headers["access-control-allow-origin"], "*");
  }
  for (const path of [about.data, about.fork, about.pullRequests].filter(Boolean)) assert.equal((await ask(site + path)).status, 200, path);
  return about;
}

test("a program that knows Fabric can find and read an app, and its older versions", async () => {
  const { app, change, page } = await start(NOTES && { "app/index.js": NOTES }),
    first = await readable(app);
  assert.equal(first.inbox, "/_fabric/inbox");
  assert.equal(first.pullRequests, "/_fabric/pull-requests");
  await page("/add?id=a&text=milk");
  await page("/add?id=secret&text=hidden");
  assert.deepEqual((await ask(app + first.data)).json, { notes: [["note:a", "milk"]] });
  await change("Change it", { "app/index.js": `${NOTES}// newer` });
  const second = await readable(app);
  assert.notEqual(second.version, first.version);
  assert.equal((await ask(`${app}${first.source}/app/index.js`)).text, NOTES);
  for (const path of ["source/live/nothing", "source/live/%", `source/${"0".repeat(40)}`, `data/${first.version}`, "nothing"]) assert.equal((await ask(`${app}/_fabric/${path}`)).status, 404, path);
});

test("the main site can be found and read too, and takes no messages", async () => {
  const about = await readable(at.site);
  assert.equal(about.inbox, undefined);
  assert.match((await ask(`${at.site}/llms.txt`)).text, /_fabric/);
});
