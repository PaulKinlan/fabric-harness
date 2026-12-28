// "Ready when" 1 to 5 in docs/pairing.md, with a real browser, passkeys and git.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { ask, startSite } from "../../../tests/site.mjs";
import { applyChanges } from "./changes.js";

const { chromium } = createRequire(import.meta.url)("playwright");
const run = promisify(execFile),
  shots = process.env.SHOTS;
let at, browser;
before(
  async () => {
    at = await startSite({ port: 8921 });
    browser = await chromium.launch();
    if (shots) await mkdir(shots, { recursive: true });
  },
  { timeout: 90_000 },
);
after(async () => {
  await browser?.close();
  await at?.stop();
});

const APP = `export default {
  async fetch(request, { store, user }) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/add") { await store.put("note:" + searchParams.get("id"), searchParams.get("text")); return new Response("ok"); }
    if (pathname === "/seen") return Response.json([...request.headers.keys()]);
    return new Response("<h1>Notes</h1><p>" + (await store.list("note:")).map(([key, text]) => key + "=" + text).join(",") + "</p>", { headers: { "content-type": "text/html" } });
  },
};`;

async function person(name) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] }),
    page = await context.newPage(),
    problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.setDefaultTimeout(12_000);
  const client = await context.newCDPSession(page);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const signUp = async () => {
    await page.getByLabel("New here? Your name").fill(name);
    await page.getByRole("button", { name: "Make a passkey" }).click();
  };
  // Asks from the main site's page, so with its cookie and origin.
  const call = async (path, body) => {
    if (!page.url().startsWith(`${at.site}/`)) await page.goto(`${at.site}/`);
    return page.evaluate(
      async ([path, body]) => {
        const response = await fetch(path, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json() };
      },
      [path, body],
    );
  };
  return { page, problems, signUp, call };
}
/** Someone with a saved app. */
async function owner(name) {
  const me = await person(name),
    made = (await ask(`${at.site}/_fabric/start`, { body: { harness: "cordis" } })).json;
  await me.page.goto(made.enter);
  const url = new URL(made.url).origin,
    claim = await me.page.evaluate(async () => (await (await fetch("/_fabric/api/claim", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json()).url);
  await me.page.goto(claim);
  await me.signUp();
  await me.page.waitForURL(`${url}/**`);
  return { ...me, app: url, id: made.id };
}
/** Pairs by a code that the person makes. */
async function pair({ call }, app, name = "Tester") {
  const { body } = await call("/_fabric/agents/code", { app }),
    answer = await ask(`${at.site}/_fabric/agents/claim`, { body: { code: body.code, name } });
  assert.equal(answer.status, 200, answer.text);
  return answer.json.token;
}
const rpc = (site, token, method, params) => ask(`${site}/_fabric/mcp`, { body: { jsonrpc: "2.0", id: 1, method, params }, headers: { authorization: `Bearer ${token}` } });
const agentAt = (site, token) => async (name, given = {}, refused = false) => {
  const answer = await rpc(site, token, "tools/call", { name, arguments: given });
  assert.equal(answer.status, 200, answer.text);
  const { result } = answer.json;
  assert.equal(result.isError, refused, `${name}: ${result.content[0].text}`);
  return refused ? result.content[0].text : JSON.parse(result.content[0].text);
};
const write = (text) => [{ path: "app/index.js", new: text }];

test("an agent asks, the person signs in and approves, and the code pairs it", async () => {
  const ada = await owner("Ada");
  const asked = await ask(`${ada.app}/_fabric/agents/register`, { body: { name: "Claude\u202e  Code" } });
  assert.equal(asked.status, 201);
  const { agentId, verifyUrl, confirmUrl } = asked.json;
  assert.equal((await ask(confirmUrl, { body: { agentId, code: "CONF-00000000" } })).status, 409);
  await ada.page.context().clearCookies();
  await ada.page.goto(verifyUrl);
  await ada.page.getByRole("button", { name: "Use a passkey I have here" }).click();
  await ada.page.getByText("“Claude Code” asks to act for you, Ada.").waitFor();
  assert.ok(await ada.page.getByRole("radio", { name: /^Only/ }).isChecked());
  if (shots) await ada.page.screenshot({ path: `${shots}/pair-approve.png` });
  await ada.page.getByRole("button", { name: "Approve" }).click();
  await ada.page.locator("#done").waitFor();
  const code = await ada.page.locator("#text").textContent();
  assert.match(code, /^CONF-/);
  if (shots) await ada.page.screenshot({ path: `${shots}/pair-code.png` });
  assert.equal((await ask(confirmUrl, { body: { agentId, code: "CONF-00000000" } })).status, 403);
  const paired = await ask(confirmUrl, { body: { agentId, code } });
  assert.equal(paired.status, 200, paired.text);
  assert.equal((await ask(confirmUrl, { body: { agentId, code } })).status, 404);
  assert.equal(paired.json.app, ada.id);
  assert.ok((await agentAt(ada.app, paired.json.token)("list_files")).files["AGENTS.md"]);
  await ada.page.reload();
  await ada.page.getByText("This link has been used").waitFor();
  assert.deepEqual(ada.problems, []);
});

test("five wrong codes end a pairing", async () => {
  const bo = await owner("Bo"),
    { agentId, confirmUrl } = (await ask(`${bo.app}/_fabric/agents/register`, { body: { name: "Guesser" } })).json,
    { code } = (await bo.call("/_fabric/agents/approve", { id: agentId, app: null })).body;
  const tries = await Promise.all(Array.from({ length: 5 }, (_, i) => ask(confirmUrl, { body: { agentId, code: `CONF-0000000${i}` } })));
  assert.ok(tries.every(({ status }) => status === 403));
  assert.equal((await ask(confirmUrl, { body: { agentId, code } })).status, 404);
});

test("a person starts from the app's menu, and the agent publishes with no page open", async () => {
  const cy = await owner("Cy");
  await cy.page.getByRole("button", { name: /^Selvedge/ }).click();
  await cy.page.getByRole("link", { name: "Pair an agent" }).click();
  await cy.page.getByRole("button", { name: "Make a code" }).click();
  await cy.page.locator("#done").waitFor();
  const text = await cy.page.locator("#text").textContent();
  if (shots) await cy.page.screenshot({ path: `${shots}/pair-prompt.png` });
  const [, to, code] = /POST to (\S+) .*"code": "([^"]+)"/.exec(text);
  const { token } = (await ask(to, { body: { code, name: "Codex" } })).json;
  assert.equal((await ask(to, { body: { code, name: "Codex" } })).status, 403);
  await cy.page.goto("about:blank");

  const use = agentAt(cy.app, token),
    { version } = await use("list_files");
  const tried = await use("try_changes", { base: version, changes: write(APP), path: "/" });
  assert.match(tried.text, /Notes/);
  assert.doesNotMatch((await ask(`${cy.app}/`)).text, /Notes/);
  const done = await use("publish", { base: version, note: "Make notes", changes: write(APP) });
  assert.equal(done.problem, null);
  assert.equal(done.live, done.version);
  assert.match((await ask(`${cy.app}/`)).text, /Notes/);

  // Trying keeps nothing.
  await use("try_changes", { path: "/add?id=a&text=tried" });
  assert.deepEqual(await use("read_data", { prefix: "note:" }), []);
  await use("write_data", { note: "Add milk", put: [{ key: "note:m", value: "milk" }] });
  assert.match((await ask(`${cy.app}/`)).text, /note:m=milk/);
  const steps = await use("history");
  assert.deepEqual(steps.slice(0, 2).map(({ message }) => message), ["Add milk (Codex)", "Make notes (Codex)"]);

  // The owner takes both back, from the menu.
  await cy.page.goto(`${cy.app}/`);
  for (const [message, gone] of [["Add milk", /milk/], ["Make notes", /Notes/]]) {
    await cy.page.getByRole("button", { name: /^Selvedge/ }).click();
    const loaded = cy.page.waitForEvent("load");
    await cy.page.getByRole("listitem").filter({ hasText: `${message} (Codex)` }).getByRole("button", { name: "Undo" }).click();
    await loaded;
    assert.doesNotMatch((await ask(`${cy.app}/`)).text, gone);
  }
  // The app's code never sees the token.
  await use("publish", { base: (await use("list_files")).version, note: "Again", changes: write(APP) });
  assert.doesNotMatch((await ask(`${cy.app}/seen`, { headers: { authorization: `Bearer ${token}` } })).text, /authorization/);
});

test("a token for one app doesn't work anywhere else, and no token reaches the account", async () => {
  const [dee, eli] = [await owner("Dee"), await owner("Eli")],
    one = await pair(dee, dee.id),
    every = await pair(dee, null);
  assert.equal((await dee.call("/_fabric/agents/code", { app: eli.id })).status, 403);
  for (const token of [one, every]) {
    await agentAt(eli.app, token)("list_files", {}, true);
    await agentAt(at.site, token)("list_files", { app: eli.id }, true);
    await agentAt(eli.app, token)("publish", { base: "x", note: "x", changes: write("x") }, true);
    const headers = { authorization: `Bearer ${token}` };
    for (const [path, body] of [["/_fabric/agents"], ["/_fabric/agents/code", {}], ["/_fabric/agents/revoke", { id: "x" }], ["/api/admin"]])
      assert.ok([401, 403].includes((await ask(at.site + path, { headers, body })).status), path);
    assert.equal((await ask(`${at.site}/api/me`, { headers })).json.user, null);
    assert.equal((await ask(`${dee.app}/_fabric/api/begin`, { headers, body: { message: "x" } })).status, 403);
  }
  await agentAt(at.site, one)("make_app", { title: "Mine" }, true);
  assert.deepEqual((await agentAt(at.site, one)("list_apps")).map(({ app }) => app), [dee.id]);
  const made = await agentAt(at.site, every)("make_app", { title: "Made by an agent" });
  assert.equal((await dee.call("/api/me")).body.apps.find(({ id }) => id === made.app).title, "Made by an agent");
  const { version } = await agentAt(at.site, every)("list_files", { app: made.app });
  await agentAt(at.site, every)("publish", { app: made.app, base: version, note: "Notes", changes: write(APP) });
  assert.match((await ask(made.url)).text, /Notes/);
  // From another site's page, even with the cookie.
  assert.equal((await ask(`${at.site}/_fabric/agents/code`, { body: {}, headers: { origin: dee.app } })).status, 403);
  // A draft has no account to pair with.
  const draft = (await ask(`${at.site}/_fabric/start`, { body: { harness: "pi" } })).json;
  await agentAt(new URL(draft.url).origin, every)("list_files", {}, true);
});

test("the token is a git password, until the person disconnects the agent", async () => {
  const flo = await owner("Flo"),
    token = await pair(flo, flo.id, "Gitty"),
    folder = await mkdtemp(`${tmpdir()}/selvedge-git-`);
  const git = async (...args) => (await run("git", ["-c", "http.proxy=", "-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd: folder, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", no_proxy: "*" } })).stdout.trim();
  const push = async (text) => {
    await writeFile(`${folder}/app/index.js`, text);
    await git("commit", "-qam", "Change");
    await git("push", "-q", "origin", "HEAD:main");
  };
  try {
    const address = new URL(`${flo.app}/_fabric/git`);
    Object.assign(address, { username: "agent", password: token });
    await git("clone", "-q", address.href, ".");
    assert.match(await readFile(`${folder}/AGENTS.md`, "utf8"), /app\//);
    await push(APP);
    assert.match((await ask(`${flo.app}/`)).text, /Notes/);
    assert.equal((await agentAt(flo.app, token)("history"))[0].message, "Pushed with git (Gitty)");

    const { body: agents } = await flo.call("/_fabric/agents");
    assert.deepEqual(agents.map(({ name, app }) => [name, app]), [["Gitty", flo.id]]);
    assert.ok(agents[0].used);
    assert.ok(!JSON.stringify(agents).includes(token));
    assert.equal((await flo.call("/_fabric/agents/revoke", { id: agents[0].id })).status, 200);
    assert.equal((await rpc(flo.app, token, "tools/list")).status, 401);
    await assert.rejects(push(APP.replace("Notes", "Later")));
    assert.doesNotMatch((await ask(`${flo.app}/`)).text, /Later/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("the built-in agent and a paired one work at the same time, and neither loses work unsaid", async () => {
  const gus = await owner("Gus"),
    use = agentAt(gus.app, await pair(gus, gus.id));
  const api = (action, body) => gus.page.evaluate(async ([action, body]) => { const r = await fetch(`/_fabric/api/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; }, [action, body]);
  let { version } = await use("list_files");
  ({ version } = await use("publish", { base: version, note: "Lines", changes: [{ path: "app/lines.txt", new: "one\ntwo\nthree\nfour" }] }));
  await gus.page.goto(`${gus.app}/_fabric/edit`);
  await api("begin", { message: "Change the last line" });
  await api("edit", { path: "app/lines.txt", text: "one\ntwo\nthree\nFOUR" });
  await use("publish", { base: version, note: "Change the first line", changes: [{ path: "app/lines.txt", old: "one", new: "ONE" }] });
  assert.equal((await api("finish", {})).status, 200);
  assert.equal((await use("read_file", { path: "app/lines.txt" })).text, "ONE\ntwo\nthree\nFOUR");
  assert.match(await use("publish", { base: version, note: "Mine", changes: [{ path: "app/lines.txt", old: "four", new: "4" }] }, true), /same lines in app\/lines\.txt/);
  assert.equal((await use("read_file", { path: "app/lines.txt" })).text, "ONE\ntwo\nthree\nFOUR");
});

test("publish refuses the server's files, and a version that doesn't start doesn't go live", async () => {
  const hal = await owner("Hal"),
    use = agentAt(hal.app, await pair(hal, hal.id)),
    { version } = await use("list_files");
  assert.match(await use("publish", { base: version, note: "x", changes: [{ path: "src/server/worker.js", new: "" }] }, true), /in app\/ or agent\//);
  const broken = await use("publish", { base: version, note: "Break it", changes: write("export default {") });
  assert.ok(broken.problem);
  assert.equal(broken.live, version);
  assert.equal((await ask(`${hal.app}/`)).status, 200);
});

test("it speaks MCP", async () => {
  const ivy = await owner("Ivy"),
    token = await pair(ivy, ivy.id);
  const start = (await rpc(ivy.app, token, "initialize", { protocolVersion: "2025-06-18" })).json.result;
  assert.equal(start.protocolVersion, "2025-06-18");
  assert.ok((await rpc(ivy.app, token, "tools/list")).json.result.tools.every(({ name, inputSchema, run }) => name && inputSchema.type === "object" && !run));
  assert.ok((await rpc(at.site, token, "tools/list")).json.result.tools.find(({ name }) => name === "publish").inputSchema.required.includes("app"));
  assert.equal((await ask(`${ivy.app}/_fabric/mcp`, { body: { jsonrpc: "2.0", method: "notifications/initialized" }, headers: { authorization: `Bearer ${token}` } })).status, 202);
  assert.match((await ask(`${ivy.app}/_fabric`)).text, /agents\/register/);
});

test("changes fit exactly once, or not at all", () => {
  const files = { "app/a": "one two two" };
  assert.deepEqual(applyChanges(files, [{ path: "app/a", old: "one", new: "$&" }]), { "app/a": "$& two two" });
  assert.deepEqual(applyChanges(files, [{ path: "app/a", new: null }]), {});
  for (const change of [{ path: "app/a", old: "two", new: "2" }, { path: "app/a", old: "three", new: "3" }, { path: "app/b", new: null }, { path: "app/a" }, null])
    assert.throws(() => applyChanges(files, [change]));
});

test("it works on a site with one app too, where the app and signing in share an address", { timeout: 90_000 }, async () => {
  const own = await startSite({ port: 8922, vars: { HOME: "", SETUP_CODE: "a-setup-code-for-tests" } });
  try {
    const { agentId, verifyUrl, confirmUrl } = (await ask(`${own.site}/_fabric/agents/register`, { body: { name: "Claude" } })).json;
    const jo = await person("Jo");
    await jo.page.goto(`${own.site}/_fabric/sign-in?setup#code=a-setup-code-for-tests`);
    await jo.signUp();
    await jo.page.getByRole("button", { name: /^Selvedge/ }).waitFor();
    await jo.page.context().clearCookies();
    await jo.page.goto(verifyUrl);
    await jo.page.getByRole("button", { name: "Use a passkey I have here" }).click();
    await jo.page.getByRole("button", { name: "Approve" }).waitFor();
    assert.equal(await jo.page.getByRole("radio").count(), 1);
    await jo.page.getByRole("button", { name: "Approve" }).click();
    await jo.page.locator("#done").waitFor();
    const { token, mcp } = (await ask(confirmUrl, { body: { agentId, code: await jo.page.locator("#text").textContent() } })).json;
    assert.equal(mcp, `${own.site}/_fabric/mcp`);
    const use = agentAt(own.site, token);
    await use("publish", { base: (await use("list_files")).version, note: "Notes", changes: write(APP) });
    assert.match((await ask(own.site)).text, /Notes/);
    // Someone else who signs in there can't pair with the owner's app.
    const kim = await person("Kim");
    await kim.page.goto(`${own.site}/_fabric/sign-in`);
    await kim.signUp();
    await kim.page.waitForURL(`${own.site}/`);
    await kim.page.goto(`${own.site}/_fabric/pair`);
    await kim.page.getByText("which isn't saved in your account").waitFor();
    assert.ok(await kim.page.getByRole("radio").isDisabled());
    assert.deepEqual(jo.problems, []);
  } finally {
    await own.stop();
  }
});
