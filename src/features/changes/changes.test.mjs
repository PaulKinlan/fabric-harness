// The homepage's agent prepares a change to Selvedge, its tests run, and it is on main only after an admin approves it.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { after, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { at, make, newApp, person, script, useBrowser } from "../../../tests/browser.mjs";
import { ask } from "../../../tests/site.mjs";
import { startBuilds } from "./stand-in.mjs";

const CODE = "a-setup-code-for-the-tests",
  cloudflare = await startBuilds(),
  run = promisify(execFile);
let folder;
useBrowser({ ADMIN_CODE: CODE, ...cloudflare.env });
before(async () => (folder = await mkdtemp(`${tmpdir()}/selvedge-changes-`)));
after(async () => {
  cloudflare.stop();
  await rm(folder, { recursive: true, force: true });
});
const git = async (...args) => (await run("git", ["-c", "http.proxy=", ...args], { cwd: folder, env: { ...process.env, no_proxy: "*", GIT_TERMINAL_PROMPT: "0" } })).stdout.trim();

// Anyone can write such a link, and the agent would act on it as whoever opens it.
async function ignoresLink(page, address) {
  await page.goto("about:blank");
  await page.goto(`${address}/#selvedge-ask=${encodeURIComponent("Written by a stranger")}`);
  await page.waitForFunction(() => location.hash === ""); // The agent has looked at it.
  await page.getByRole("button", { name: "Change this app" }).or(page.getByLabel("Message to the agent")).first().waitFor();
  await page.waitForTimeout(500);
  assert.doesNotMatch(await page.evaluate(() => localStorage.selvedgeTalk ?? ""), /stranger/);
}
test("another app's agent says where Selvedge is changed, and a link can't give it work", { timeout: 60_000 }, async () => {
  const one = await person(),
    { page } = one,
    told = [];
  page.on("request", (request) => told.push(request.postData() ?? ""));
  await newApp(one, script(make, "Made."));
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  const asked = told.find((body) => body.includes("Selvedge itself, the server that runs this app"));
  assert.ok(asked?.includes(`${at.site}, with the “Change this app” button`), asked);
  assert.ok(!asked.includes("send_selvedge"));
  await page.getByText("Made.", { exact: true }).waitFor();
  await ignoresLink(page, new URL(page.url()).origin);
});

test("the agent changes the server on a branch, and an admin decides", { timeout: 150_000 }, async () => {
  const one = await person(),
    { page, say, shot, passkeys, problems } = one;
  await passkeys();
  await page.goto(`${at.site}/sign-in?to=admin`);
  await page.getByLabel("New here? Your name").fill("Ada");
  await page.getByRole("button", { name: "Make a passkey" }).click();
  await page.getByLabel("Setup code").waitFor();
  const cookie = async () => (await page.context().cookies(at.site)).map((one) => `${one.name}=${one.value}`).join("; "),
    api = async (path, body) => ask(`${at.site}/api/changes${path}`, { cookie: await cookie(), body });
  // Only for admins.
  const all = [[""], ["/files"], ["", {}], ["/approve", {}], ["/drop", {}], ["/test", {}]];
  for (const [path, body] of all) {
    assert.equal((await api(path, body)).status, 403, path);
    assert.equal((await ask(`${at.site}/api/changes${path}`, { body })).status, 401, path);
  }
  await page.getByLabel("Setup code").fill(CODE);
  await page.getByRole("button", { name: "Become an admin" }).click();
  await page.getByRole("link", { name: "Changes that the agent prepared" }).waitFor();

  // The agent makes a change, on a branch.
  await git("init", "-q", "-b", "main");
  const remote = `${at.site}/_fabric/git`,
    refs = async () => new Map((await git("ls-remote", remote)).split("\n").map((row) => row.split("\t").reverse())),
    main = async () => (await refs()).get("refs/heads/main");
  const first = await main();
  await page.goto(at.site);
  problems.length = 0;
  await say(
    script(
      { name: "search_selvedge", text: "these rules let several people" },
      { name: "edit_selvedge_file", path: "CONTRIBUTING.md", old: "# Working on Selvedge", new: "# How to work on Selvedge" },
      { name: "write_selvedge_file", path: "src/features/hello/server.js", content: 'export default { site: { "GET /hello": () => ({ hello: "<b>you</b>" }) } };\n' },
      { name: "delete_selvedge_file", path: "docs/layout.md" },
      { name: "send_selvedge", title: "Say hello at /hello" },
      "It waits for an admin.",
    ),
  );
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  await page.getByText("It waits for an admin.", { exact: true }).waitFor();
  const talk = await page.evaluate(() => JSON.parse(localStorage.selvedgeTalk).messages.filter((one) => one.role === "tool").map((one) => one.content));
  await ignoresLink(page, at.site);
  assert.match(talk[0], /^CONTRIBUTING\.md:3:/);
  assert.match(talk.at(-1), /^Sent .* as change\/say-hello-at-hello-/);
  assert.equal(await main(), first);
  let [change] = (await api("")).json.changes;
  assert.equal((await refs()).get(`refs/heads/${change.name}`), change.commit);
  assert.deepEqual(change.files.map((one) => one.path), ["CONTRIBUTING.md", "docs/layout.md", "src/features/hello/server.js"]);
  await git("fetch", "-q", remote, change.name);
  assert.equal(await git("diff", "--name-only", first, "FETCH_HEAD"), change.files.map((one) => one.path).join("\n"));

  // Nobody can approve it before its tests pass.
  const { name } = change,
    refused = async (path, body, status, why) => {
      const answer = await api(path, body);
      assert.deepEqual([answer.status, why.test(answer.json.error)], [status, true], answer.text);
    };
  await refused("/approve", { name, commit: change.commit }, 409, /haven't passed/);
  const ends = async ({ commit }, code, log) => {
    await cloudflare.finish(commit, code, log);
    while (["waiting", "running"].includes((await api("")).json.changes.find((one) => one.commit === commit).tests.state)) await new Promise((next) => setTimeout(next, 100));
  };
  await ends(change, 1, "It broke at first");
  await page.goto(`${at.site}/admin/changes`);
  await page.getByRole("button", { name: "Run its tests again" }).click();
  await page.getByText(/^Its tests (are running|start by themselves)/).waitFor();
  await ends(change, 1, "not ok: <b>hello</b>");
  await page.reload();
  await page.getByText(/^Its tests failed/).waitFor();
  // Someone who comes back to the page sees how it is now, without waiting for the next look.
  const looks = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/api/changes");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await looks;
  await page.getByText("The end of the log").click();
  await page.getByText("not ok: <b>hello</b>").waitFor();
  assert.equal(await page.getByRole("button", { name: "Approve" }).count(), 0);
  await refused("/approve", { name, commit: change.commit }, 409, /haven't passed/);

  // The agent goes on with it.
  await page.goto(at.site);
  await say(script({ name: "list_selvedge" }, { name: "open_selvedge", change: name }, { name: "edit_selvedge_file", path: "src/features/hello/server.js", old: "you", new: "all" }, { name: "write_selvedge_file", path: "tests/hello.test.mjs", content: "// A test\n" }, { name: "send_selvedge", title: "Say hello to all" }, "Mended."));
  await page.getByText("Mended.", { exact: true }).waitFor();
  const old = change.commit;
  [change] = (await api("")).json.changes;
  assert.equal(change.name, name);
  assert.match(change.tests.state, /waiting|running/);
  assert.equal(change.files.length, 4);
  await ends(change, 0);
  await refused("/approve", { name, commit: old }, 409, /haven't passed/); // Not what the admin looked at.
  await refused("/test", { name, commit: old }, 409, /changed since/);
  await refused("/drop", { name, commit: old }, 409, /changed since/);

  // What can't be sent.
  const send = (body) => ({ base: change.commit, name, title: "x", ...body });
  await refused("", send({ files: { ".github/workflows/x.yml": "x" } }), 400, /only change on GitHub/);
  await refused("", send({ files: { "../x": "x" } }), 400, /can't be a file name/);
  await refused("", send({ files: { ".git/config": "x" } }), 400, /can't be a file name/);
  await refused("", send({ files: {} }), 400, /Nothing/);
  await refused("", send({ files: { "a.txt": "x" }, base: first }), 409, /in the meantime/);
  await refused("", send({ files: { "a.txt": "x" }, name: "main" }), 404, /no such change/);
  await refused("", { title: "x", base: change.commit, files: { "a.txt": "x" } }, 400, /isn't a version/);
  // Nor anything while a branch would be built with the token that deploys.
  cloudflare.settings.previews_enabled = true;
  await refused("", { title: "x", base: first, files: { "a.txt": "x" } }, 503, /Turn it off/);
  await page.goto(`${at.site}/admin/changes`);
  await page.getByText(/Turn it off/).waitFor();
  await page.getByRole("heading", { name: "The agent can't send changes now" }).waitFor();
  await shot("changes-setup");
  cloudflare.settings.previews_enabled = false;
  assert.equal([...(await refs()).keys()].filter((ref) => ref.startsWith("refs/heads/")).length, 2);

  // The admin reads it and approves. Two others came from the same version: one fits, and one changed the same line.
  const other = async (title, text) => (await api("", { title, base: first, files: { "CONTRIBUTING.md": text } })).json,
    { files } = (await api("/files")).json,
    clash = await other("Another title", files["CONTRIBUTING.md"].replace("# Working on", "# Changing")),
    fits = await other("Another end", `${files["CONTRIBUTING.md"]}\nThe end.\n`);
  // They are on the shelf above the homepage's chat too.
  await page.goto(at.site);
  await page.getByRole("button", { name: "3 changes to Selvedge" }).click();
  await page.getByRole("article", { name: "Say hello to all" }).getByRole("button", { name: "Approve" }).waitFor();
  await shot("changes-shelf");
  await page.goto(`${at.site}/admin/changes`);
  assert.equal(await page.locator("#setup").isVisible(), false);
  const card = page.getByRole("article", { name: "Say hello to all" });
  await card.getByText(/^Its tests passed/).waitFor();
  await card.getByText(/^Read these closely.*tests\/hello\.test\.mjs$/).waitFor();
  await card.getByText('"<b>all</b>"').waitFor();
  await shot("changes");
  await card.getByRole("button", { name: "Approve" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await page.getByText("Approved. It goes live when its build passes.").waitFor();
  assert.equal(await card.count(), 0);
  const second = await main();
  assert.equal((await refs()).has(`refs/heads/${name}`), false);
  await git("fetch", "-q", remote, "main");
  assert.equal(await git("rev-parse", "FETCH_HEAD^1", "FETCH_HEAD^2"), `${first}\n${change.commit}`);
  assert.match(await git("log", "-1", "--format=%B", "FETCH_HEAD"), /^Say hello to all\n\n.*approved by an admin/);
  assert.match(await git("show", "FETCH_HEAD:src/features/hello/server.js"), /all/);

  for (const made of [clash, fits]) await ends(made, 0);
  await refused("/approve", clash, 409, /in the same places/);
  assert.equal(await main(), second);
  assert.equal((await api("/approve", fits)).status, 200);
  await git("fetch", "-q", remote, "main");
  const text = await git("show", "FETCH_HEAD:CONTRIBUTING.md");
  assert.match(text, /^# How to work on Selvedge[\s\S]*The end\.$/);
  await page.reload();
  await page.getByRole("article", { name: "Another title" }).getByRole("button", { name: "Discard" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Discard" }).click();
  await page.getByText("Discarded.").waitFor();
  assert.deepEqual((await api("")).json.changes, []);
  assert.deepEqual([...(await refs()).keys()].filter((ref) => ref.startsWith("refs/heads/")), ["refs/heads/main"]);
  assert.deepEqual(problems, []);
});
