// Admins change the homepage by talking to its agent, and a deploy leaves what they changed.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { ask, freePort, startRouter, startSite } from "../../../tests/site.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const run = promisify(execFile),
  root = new URL("../../../", import.meta.url).pathname,
  CODE = "a-setup-code-for-the-tests",
  shots = process.env.SHOTS;
let at, router, browser, admin, folder, copy, keep, port;
const git = async (...args) =>
  (await run("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "http.proxy=", ...args], { cwd: copy, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", no_proxy: "*" } })).stdout.trim();
const start = async () => {
  await run("node", ["scripts/build.mjs"], { cwd: copy });
  at = await startSite({ port, root: `${copy}/`, keep, vars: { ROUTER: router.address, SITE_MODEL: "on", SITE_MODEL_EACH: "10000", SITE_MODEL_ALL: "10000", ADMIN_CODE: CODE } });
};
const deploy = async (message, path, was, now) => {
  const text = await readFile(`${copy}/${path}`, "utf8");
  assert.ok(text.includes(was));
  await writeFile(`${copy}/${path}`, text.replace(was, now));
  await git("commit", "-qam", message);
  await at.stop();
  await start();
};
// A deploy reaches the homepage after the first visit, which doesn't wait for it.
const homepage = async (wanted) => {
  let text;
  for (let i = 0; i < 80; i++) {
    text = (await ask(at.site)).text;
    if (wanted.test(text)) return text;
    await new Promise((next) => setTimeout(next, 250));
  }
  assert.match(text, wanted, at.log());
};
before(
  async () => {
    // A Selvedge of its own, so that the test can deploy new versions of it.
    folder = await mkdtemp(`${tmpdir()}/selvedge-home-`);
    copy = `${folder}/copy`;
    keep = `${folder}/kept`;
    await mkdir(keep);
    const { stdout } = await run("git", ["ls-files", "-co", "--exclude-standard"], { cwd: root });
    for (const path of new Set(stdout.trim().split("\n"))) await cp(`${root}${path}`, `${copy}/${path}`).catch((error) => assert.equal(error.code, "ENOENT")); // Deleted, and not committed yet.
    await git("init", "-q", "-b", "main");
    await writeFile(`${copy}/.git/info/exclude`, "node_modules\n"); // A link, which .gitignore doesn't name.
    await symlink(`${root}node_modules`, `${copy}/node_modules`);
    await git("add", "-A");
    await git("commit", "-qm", "Selvedge");
    router = await startRouter();
    port = await freePort(); // The same one after each deploy, because the passkeys are for it.
    await start();
    browser = await chromium.launch();
    if (shots) await mkdir(shots, { recursive: true });
  },
  { timeout: 90_000 },
);
after(async () => {
  await browser?.close();
  await at?.stop();
  router?.stop();
  if (folder) await rm(folder, { recursive: true, force: true });
});

const script = (...steps) => `Do this.\n\`\`\`script\n${JSON.stringify(steps)}\n\`\`\``;
async function person(name) {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage(),
    problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.setDefaultTimeout(12_000);
  const client = await page.context().newCDPSession(page);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto(`${at.site}/sign-in`);
  await page.getByLabel("New here? Your name").fill(name);
  await page.getByRole("button", { name: "Make a passkey" }).click();
  await page.getByRole("button", { name: `Sign out ${name}` }).waitFor();
  const cookie = async () => (await page.context().cookies(at.site)).map((one) => `${one.name}=${one.value}`).join("; ");
  const say = async (text) => {
    await page.getByLabel("Message to the agent").fill(text);
    await page.getByRole("button", { name: "Send", exact: true }).click();
  };
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
  return { page, problems, cookie, say, shot };
}

test("only an admin gets the homepage's real agent", { timeout: 60_000 }, async () => {
  const visitor = await person("Vic");
  await visitor.page.getByRole("button", { name: "Change this page" }).waitFor();
  for (const [action, body] of [["state"], ["files"], ["history"], ["begin", { message: "x" }], ["edit", { path: "app/page.html", text: "x" }], ["check", {}], ["finish", {}], ["undo", { step: 1 }], ["data", { op: "list" }], ["model", { messages: [] }]]) {
    assert.equal((await ask(`${at.site}/_fabric/api/${action}`, { body, cookie: await visitor.cookie() })).status, 403, action);
    assert.equal((await ask(`${at.site}/_fabric/api/${action}`, { body })).status, 401, action);
  }
});

test("an admin changes the homepage by talking to its agent, and can undo it", { timeout: 90_000 }, async () => {
  admin = await person("Ada");
  const { page, say, shot } = admin;
  await page.goto(`${at.site}/admin`);
  await page.getByLabel("Setup code").fill(CODE);
  await page.getByRole("button", { name: "Become an admin" }).click();
  await page.getByText("Ada").first().waitFor();
  await page.goto(at.site);
  admin.problems.length = 0; // The refusal at /admin, from before.
  await page.getByRole("button", { name: "Change this app" }).click();
  await say(script({ name: "edit_file", path: "app/page.html", old: "What do you want to make?", new: "What shall we make?" }, { name: "edit_file", path: "agent/chat.js", old: "a", new: "b" }, { name: "try_app", path: "/" }, "Changed the question."));
  await page.getByRole("button", { name: "Start on this site's account" }).click();
  await page.getByText("Changed the question.", { exact: true }).waitFor();
  await page.getByLabel("What shall we make?").waitFor();
  const signOut = page.getByRole("button", { name: "Sign out Ada" });
  await signOut.waitFor();
  // The links and the button are different elements, and their text is on one line.
  const textTop = (one) => one.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect().top;
  });
  const gap = Math.abs((await textTop(page.getByRole("link", { name: "Admin" }))) - (await textTop(signOut)));
  assert.ok(gap < 1, `Admin and Sign out are ${gap}px apart`);
  await shot("home-admin-1");
  const talk = await page.evaluate(() => JSON.parse(localStorage.selvedgeTalk).messages.filter((one) => one.role === "tool").map((one) => one.content));
  assert.ok(talk.some((text) => /can be changed in a copy|exactly once|times/.test(text)));
  // Everyone gets it, and so does a copy.
  assert.match((await ask(at.site)).text, /What shall we make\?/);
  const made = (await ask(`${at.site}/_fabric/fork`, { body: {} })).json,
    cookie = (await ask(made.enter)).headers["set-cookie"][0].split(";")[0];
  assert.match((await ask(made.url, { cookie })).text, /What shall we make\?/);
  // It is a commit in Selvedge's repository, in the homepage's folder.
  await git("fetch", "-q", `${at.site}/_fabric/git`, "main");
  assert.equal(await git("diff", "--name-only", "HEAD", "FETCH_HEAD"), "templates/home/app/page.html");

  await page.getByRole("button", { name: /^Selvedge/ }).click();
  await page.getByText("goes live for everyone").waitFor();
  await shot("home-admin-2-menu");
  await page.locator("#menu").getByRole("button", { name: /^Undo:/ }).first().click();
  await page.getByRole("button", { name: "Undo it" }).click();
  await page.getByLabel("What do you want to make?").waitFor();
  assert.match((await ask(at.site)).text, /What do you want to make\?/);

  // Its versions are at the same address as an app's, and an admin can go back to one.
  const history = `${at.site}/_fabric/history`,
    { owner, versions } = (await ask(`${history}/data`, { cookie: await admin.cookie() })).json,
    goBack = async (n, who = admin) => assert.equal((await ask(`${history}/go-back`, { body: { n }, cookie: await who.cookie() })).status, who === admin ? 200 : 403);
  assert.equal(owner, true);
  await goBack(versions.at(-2).n, await person("Val"));
  await goBack(versions.at(-2).n);
  assert.match((await ask(at.site)).text, /What shall we make\?/);
  await goBack(versions.at(-1).n);
  assert.match((await ask(at.site)).text, /What do you want to make\?/);
  assert.deepEqual(admin.problems, []);
});

test("a deploy brings its own homepage changes, and leaves the admin's", { timeout: 180_000 }, async () => {
  const { page, say } = admin;
  await say(script({ name: "edit_file", path: "app/page.html", old: "What do you want to make?", new: "What shall we make?" }, "Changed it again."));
  await page.getByText("Changed it again.", { exact: true }).waitFor();
  await page.getByLabel("What shall we make?").waitFor();

  // Something else on the page, and something in the server.
  await deploy("Another button", "templates/home/app/page.html", "Make it", "Build it");
  assert.match(await homepage(/Build it/), /What shall we make\?/);
  // The repository has both, on top of what was deployed.
  await git("fetch", "-q", `${at.site}/_fabric/git`, "main");
  await git("merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD");
  assert.match(await git("show", "FETCH_HEAD:templates/home/app/page.html"), /What shall we make\?[\s\S]*Build it/);

  // The same line. The admin's homepage stays, and the server's files are the new ones.
  await writeFile(`${copy}/README.md`, "A new README\n");
  await deploy("Another question", "templates/home/app/page.html", "What do you want to make?", "What do you need?");
  await page.goto(at.site);
  await page.getByRole("button", { name: /^Selvedge/ }).waitFor(); // The agent waits for the repository, so the deploy is in now.
  await page.getByLabel("What shall we make?").waitFor();
  assert.match((await ask(at.site)).text, /What shall we make\?/);
  await git("fetch", "-q", `${at.site}/_fabric/git`, "main");
  await git("merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD");
  assert.equal(await git("show", "FETCH_HEAD:README.md"), "A new README");
  // The history says what the deploy changed, also in the server.
  const { versions } = (await ask(`${at.site}/_fabric/history/data`)).json,
    deployed = (await ask(`${at.site}/_fabric/history/version?n=${versions[0].n}`)).json;
  assert.equal(versions[0].message, "Deployed");
  assert.equal(deployed.changes.find((one) => one.path === "README.md").after, "A new README\n");
  assert.ok(deployed.commits.includes("Another question"));

  // The admin can go on, and undo what came before the deploys.
  await page.getByRole("button", { name: /^Selvedge/ }).click();
  await page.locator("#menu").getByRole("button", { name: /^Undo:/ }).first().click();
  await page.getByRole("button", { name: "Undo it" }).click();
  await page.getByLabel("What do you want to make?").waitFor();
  assert.match((await ask(at.site)).text, /Build it/);
  // Once the homepage is taken back to GitHub, a deploy just goes on from it.
  await git("fetch", "-q", `${at.site}/_fabric/git`, "main");
  await git("merge", "-q", "FETCH_HEAD");
  const merged = await git("rev-parse", "HEAD");
  await at.stop();
  await start();
  await git("fetch", "-q", `${at.site}/_fabric/git`, "main");
  assert.equal(await git("rev-parse", "FETCH_HEAD"), merged);
});
