// Admins push to Selvedge's own repository, and scripts/sync.mjs keeps another copy of it, such as GitHub's, the same.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { ask, startSite } from "../../../tests/site.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const run = promisify(execFile),
  CODE = "a-setup-code-for-the-tests",
  shots = process.env.SHOTS,
  root = new URL("../../../", import.meta.url).pathname,
  config = { "http.proxy": "", "user.name": "t", "user.email": "t@t.invalid", "init.defaultBranch": "main" },
  env = { ...process.env, GIT_TERMINAL_PROMPT: "0", no_proxy: "*", GIT_CONFIG_COUNT: String(Object.keys(config).length) };
for (const [at, [name, value]] of Object.entries(config).entries()) Object.assign(env, { [`GIT_CONFIG_KEY_${at}`]: name, [`GIT_CONFIG_VALUE_${at}`]: value });
let at, browser, folder;
before(
  async () => {
    at = await startSite({ vars: { SITE_MODEL: "on", ADMIN_CODE: CODE } });
    browser = await chromium.launch();
    folder = await mkdtemp(`${tmpdir()}/selvedge-project-`);
    if (shots) await mkdir(shots, { recursive: true });
  },
  { timeout: 90_000 },
);
after(async () => {
  await browser?.close();
  await at?.stop();
  if (folder) await rm(folder, { recursive: true, force: true });
});
const gitIn = (cwd) => async (...args) => (await run("git", args, { cwd, env })).stdout.trim();

test("an admin pushes with a password of their own, and a copy elsewhere stays the same", { timeout: 120_000 }, async () => {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage(),
    client = await page.context().newCDPSession(page),
    address = `${at.site}/_fabric/git`;
  page.setDefaultTimeout(12_000);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto(`${at.site}/sign-in?to=admin`);
  await page.getByLabel("New here? Your name").fill("Ada");
  await page.getByRole("button", { name: "Make a passkey" }).click();
  await page.getByLabel("Setup code").waitFor();
  const cookie = (await page.context().cookies(at.site)).map((one) => `${one.name}=${one.value}`).join("; "),
    api = (step, body) => ask(`${at.site}/api/${step}`, { cookie, body });
  // Only for admins.
  for (const [step, body] of [["project"], ["project-key", {}], ["project-key-drop", {}]]) {
    assert.equal((await api(step, body)).status, 403, step);
    assert.equal((await ask(`${at.site}/api/${step}`, { body })).status, 401, step);
  }
  await page.getByLabel("Setup code").fill(CODE);
  await page.getByRole("button", { name: "Become an admin" }).click();
  await page.getByText(/^The newest version is live/).waitFor();
  // One for each program.
  const newPassword = async (name) => {
    await page.getByLabel("What the new password is for").fill(name);
    await page.getByRole("button", { name: "Make a git password" }).click();
    await page.getByText(`The password for “${name}”`).waitFor();
    return page.locator("#key code").textContent();
  };
  const password = await newPassword("GitHub"),
    agents = await newPassword("An agent"),
    keys = async () => (await api("project")).json.keys;
  assert.notEqual(password, agents);
  assert.deepEqual((await keys()).map((one) => [one.name, one.used]), [["GitHub", null], ["An agent", null]]);
  assert.equal((await api("project-key", { name: " " })).status, 400);
  assert.equal((await api("project-key", { name: "github" })).status, 409);
  assert.equal((await api("project-key-drop", { id: 99 })).status, 404);
  if (shots) await page.locator("section", { has: page.locator("#project-title") }).screenshot({ path: `${shots}/project.png` });

  const mine = `${folder}/mine`,
    git = gitIn(mine),
    as = (key) => address.replace("://", `://ada:${key}@`);
  await gitIn(folder)("clone", "-q", address, mine);
  const first = await git("rev-parse", "HEAD");
  await writeFile(`${mine}/README.md`, "Pushed");
  await git("commit", "-qam", "Push to the site");
  await assert.rejects(git("push", "-q", as("not-the-password"), "main"));
  await git("push", "-q", as(password), "main");
  const pushed = await git("rev-parse", "HEAD");
  // It is there, and the server that runs is still the one from before, until a build.
  assert.deepEqual({ ...(await api("project")).json, keys: 0 }, { url: address, running: first, newest: pushed, keys: 0 });
  await page.reload();
  await page.getByText(/goes live when its build passes/).waitFor();

  // An admin's change to the homepage goes on top of it.
  const step = async (action, body) => assert.equal((await ask(`${at.site}/_fabric/api/${action}`, { cookie, body })).status, 200, action);
  await step("begin", { message: "Change the homepage" });
  await step("edit", { path: "app/note.txt", text: "Hello" });
  await step("finish", {});
  await git("pull", "-q", "--ff-only", address, "main");
  assert.equal(await git("rev-parse", "HEAD~1"), pushed);

  // A copy elsewhere takes that in. With the password, what is new there comes here, also when both have changed.
  const hub = `${folder}/hub.git`,
    copy = `${folder}/copy`,
    there = gitIn(copy),
    sync = async (key) => (await run(process.execPath, [`${root}scripts/sync.mjs`, address], { cwd: copy, env: { ...env, ...(key && { SELVEDGE_GIT_PASSWORD: key }) } })).stdout;
  await gitIn(folder)("clone", "-q", "--bare", mine, hub);
  await gitIn(hub)("update-ref", "refs/heads/main", first);
  await gitIn(folder)("clone", "-q", hub, copy);
  const tips = async () => [await gitIn(hub)("rev-parse", "main"), (await there("ls-remote", address, "refs/heads/main")).split("\t")[0]];
  assert.match(await sync(), /^Took in/);
  let [here, site] = await tips();
  assert.equal(here, site);
  await there("pull", "-q");
  assert.match(await sync(), /the same/);
  await writeFile(`${copy}/LICENSE`, "Changed there");
  await there("commit", "-qam", "Merged on GitHub");
  await there("push", "-q", "origin", "main");
  assert.match(await sync(), /add a secret/);
  assert.match(await sync(password), /^Sent/);
  [here, site] = await tips();
  assert.equal(here, site);
  await git("pull", "-q", address, "main");
  await writeFile(`${mine}/README.md`, "Again");
  await git("commit", "-qam", "Again");
  await git("push", "-q", as(password), "main");
  await writeFile(`${copy}/LICENSE`, "Changed there again");
  await there("commit", "-qam", "Again on GitHub");
  await there("push", "-q", "origin", "main");
  assert.match(await sync(password), /^Merged both/);
  [here, site] = await tips();
  assert.equal(here, site);
  await there("fetch", "-q", "origin");
  assert.equal(await there("show", "origin/main:README.md"), "Again");
  assert.equal(await there("show", "origin/main:LICENSE"), "Changed there again");
  // The same lines on both sides: nothing changes, and it says so.
  await git("pull", "-q", address, "main");
  await writeFile(`${mine}/README.md`, "One");
  await git("commit", "-qam", "One");
  await git("push", "-q", as(password), "main");
  await writeFile(`${copy}/README.md`, "Other");
  await there("commit", "-qam", "Other");
  await there("push", "-q", "origin", "main");
  const were = await tips();
  await assert.rejects(sync(password), /by hand/);
  assert.deepEqual(await tips(), were);

  // Revoking one leaves the other.
  const used = await keys();
  assert.ok(used[0].used > used[0].at);
  assert.equal(used[1].used, null);
  await page.reload();
  await page.getByRole("button", { name: "Revoke GitHub" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revoke" }).click();
  await page.getByText("It doesn't work any more").waitFor();
  assert.deepEqual((await keys()).map((one) => one.name), ["An agent"]);
  assert.deepEqual((await api("admin")).json.audit.filter((one) => one.action.startsWith("project-key")).map((one) => `${one.action} ${one.detail}`).sort(), ["project-key.create An agent", "project-key.create GitHub", "project-key.revoke GitHub"]);
  await writeFile(`${mine}/README.md`, "Late");
  await git("commit", "-qam", "Late");
  await git("pull", "-q", "--rebase", "-X", "theirs", address, "main");
  await assert.rejects(git("push", "-q", as(password), "main"), /Authentication failed|401|could not read/);
  await git("push", "-q", as(agents), "main");
});
