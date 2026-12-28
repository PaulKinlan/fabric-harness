import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { ask, startSite } from "./site.mjs";

const run = promisify(execFile);
let at;
before(async () => (at = await startSite({ port: 8911, vars: { SITE_MODEL: "on", SITE_MODEL_EACH: "2" } })), { timeout: 90_000 });
after(() => at?.stop());

const NOTES = `export default {
  async fetch(request, { store, user }) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/add") { await store.put("note:" + searchParams.get("id"), searchParams.get("text")); return Response.redirect(new URL("/", request.url), 303); }
    if (pathname === "/remove") { await store.delete("note:" + searchParams.get("id")); return new Response("ok"); }
    if (pathname === "/net") { try { await fetch("https://example.com"); return new Response("reached"); } catch { return new Response("blocked"); } }
    if (pathname === "/seen") return Response.json([...request.headers.keys()]);
    const notes = (await store.list("note:")).map(([key, text]) => key + "=" + text).join(",");
    return new Response("<h1>Notes</h1><p>" + notes + "</p><i>" + (user?.name ?? "nobody") + "</i>", { headers: { "content-type": "text/html" } });
  },
  async share({ store }) { return { notes: (await store.list("note:")).filter(([key]) => key !== "note:secret") }; },
  async seed(data, { store }) { for (const [key, text] of data.notes ?? []) await store.put(key, text); },
};`;
const cookieFrom = (answer) => answer.headers["set-cookie"][0].split(";")[0];
async function enter(made) {
  const went = await ask(made.enter);
  assert.equal(went.status, 302, went.text);
  const app = new URL(made.url).origin,
    cookie = cookieFrom(went);
  const api = async (action, body, status = 200) => {
    const answer = await ask(`${app}/_fabric/api/${action}`, { cookie, body });
    assert.equal(answer.status, status, `${action}: ${answer.text}`);
    return answer.json;
  };
  const change = async (message, files) => {
    await api("begin", { message });
    for (const [path, text] of Object.entries(files)) await api("edit", { path, text });
    return api("finish", {});
  };
  return { app, cookie, api, change, page: async (path = "/") => (await ask(app + path, { cookie })).text };
}
const start = async (files) => {
  const app = await enter((await ask(`${at.site}/_fabric/start`, { body: { harness: "cordis" } })).json);
  if (files) await app.change("Make notes", files);
  return app;
};

test("a new app is a blank page with the agent's script, at its own address", async () => {
  const app = await start(),
    page = await ask(`${app.app}/`);
  assert.match(page.text, /<body><\/body>/);
  assert.match(page.text, /src="\/_fabric\/agent\.js"><\/script>$/);
  assert.match(page.headers["content-security-policy"], /default-src 'self'/);
  assert.equal((await app.api("state")).owner, true);
  assert.equal((await ask(`${app.app}/_fabric/api/state`)).json.owner, false);
});
test("the first page can be read and forked, and a fork makes new apps too", async () => {
  const about = (await ask(`${at.site}/_fabric`)).text,
    { files } = (await ask(`${at.site}/_fabric/source`)).json;
  assert.match(about, /POST http:\/\/localhost:\d+\/_fabric\/fork/);
  assert.ok(files["app/index.js"] && files["agent/main.js"] && files["AGENTS.md"]);
  const made = (await ask(`${at.site}/_fabric/fork`, { body: {} })).json;
  assert.equal(made.problem, null);
  const app = await enter(made);
  assert.match(await app.page(), /What should this page be\?/);
  assert.match(await app.page("/home.mjs"), /_fabric\/start/);
  assert.equal((await app.api("state")).owner, true);
  await app.change("Rename it", { "app/page.html": files["app/page.html"].replace("What should this page be?", "What do you need?") });
  assert.match(await app.page(), /What do you need\?/);
  assert.match((await ask(at.site)).text, /What should this page be\?/);
  // The site's account doesn't pay for a copy.
  assert.equal((await app.api("state")).siteModel, false);
  await app.api("model", { messages: [{ role: "user", content: "Hello" }] }, 403);
  // From the copy, a new blank app. Only from its own page.
  const blank = await ask(`${app.app}/_fabric/start`, { body: { harness: "pi" } });
  const fresh = await enter(blank.json);
  assert.match(await fresh.page(), /<body><\/body>/);
  assert.equal((await fresh.api("state")).siteModel, true);
  for (const path of ["start", "fork"]) assert.equal((await ask(`${at.site}/_fabric/${path}`, { body: { harness: "pi" }, headers: { origin: app.app } })).status, 403);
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
test("a fork is a copy with only the shared data, and the first app stays the same", async () => {
  const app = await start({ "app/index.js": NOTES });
  await app.page("/add?id=a&text=open");
  await app.page("/add?id=secret&text=hidden");
  const fork = await enter((await ask(`${app.app}/_fabric/fork`, { body: {}, headers: { origin: undefined } }).catch(() => ask(`${app.app}/_fabric/fork`, { body: {} }))).json);
  assert.match(await fork.page(), /open/);
  assert.doesNotMatch(await fork.page(), /hidden/);
  await fork.change("Change the fork", { "app/index.js": NOTES.replace("Notes", "Forked") });
  assert.match(await fork.page(), /Forked/);
  assert.match(await app.page(), /<h1>Notes/);
});
test("/_fabric says how to go on, and the source can be read", async () => {
  const app = await start({ "app/index.js": NOTES });
  assert.match((await ask(`${app.app}/_fabric`)).text, /POST http.*\/_fabric\/fork/);
  assert.equal((await ask(`${app.app}/_fabric/source`)).json.files["app/index.js"], NOTES);
});
test("an app's files go in app/ and agent/, away from the server's", async () => {
  const app = await start();
  await app.api("begin", { message: "Change the server" });
  assert.match((await app.api("edit", { path: "src/server/worker.js", text: "" }, 400)).error, /in app\/ or agent\//);
  assert.equal((await ask(`${at.site}/_fabric/fork`, { body: { files: { "app/index.js": NOTES, "wrangler.jsonc": "{}" } } })).status, 400);
});
test("Selvedge itself can be cloned, with its history, and not pushed to", async () => {
  const folder = await mkdtemp(`${tmpdir()}/selvedge-git-`),
    git = async (...args) => (await run("git", ["-c", "http.proxy=", ...args], { cwd: folder, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", no_proxy: "*" } })).stdout.trim();
  try {
    await git("clone", "-q", `${at.site}/_fabric/git`, ".");
    const { commit } = JSON.parse(await readFile(new URL("../dist/project.json", import.meta.url), "utf8"));
    assert.equal(await git("rev-parse", "HEAD"), commit);
    assert.match(await readFile(`${folder}/src/server/worker.js`, "utf8"), /export default/);
    await writeFile(`${folder}/README.md`, "Mine");
    await git("-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "-qam", "Mine");
    await assert.rejects(git("push", "-q", "origin", "HEAD:main"));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
test("the site's model answers, and has a limit for each visitor", async () => {
  const app = await start();
  const question = { messages: [{ role: "user", content: "hello" }] };
  for (let i = 0; i < 2; i++) assert.match((await ask(`${app.app}/_fabric/api/model`, { body: question, cookie: app.cookie })).text, /You /);
  const full = await ask(`${app.app}/_fabric/api/model`, { body: question, cookie: app.cookie });
  assert.equal(full.status, 429);
  assert.match(full.text, /You have used today's/);
});
test("the site's model stops for everyone at its limit in dollars", async () => {
  const other = await startSite({ port: 8913, vars: { SITE_MODEL: "on", SITE_DOLLARS: "1" } });
  try {
    const made = await enter((await ask(`${other.site}/_fabric/start`, { body: { harness: "pi" } })).json),
      say = (content) => ask(`${made.app}/_fabric/api/model`, { body: { messages: [{ role: "user", content }] }, cookie: made.cookie });
    assert.equal((await say("Take 800000 tokens")).status, 200);
    await new Promise((next) => setTimeout(next, 300));
    assert.equal((await say("Take 100000 tokens")).status, 200);
    await new Promise((next) => setTimeout(next, 300));
    const full = await say("hello");
    assert.equal(full.status, 429);
    assert.match(full.text, /used up for today/);
  } finally {
    await other.stop();
  }
});
