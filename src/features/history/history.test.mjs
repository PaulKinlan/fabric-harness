// The versions of an app and its git address, for its owner and for others.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { promisify } from "node:util";
import { at, person as visitor, useBrowser } from "../../../tests/browser.mjs";
import { enter, NOTES } from "../../../tests/app.mjs";
import { APP, owner, pair, agentAt, write } from "../../../tests/people.mjs";
import { ask } from "../../../tests/site.mjs";

const run = promisify(execFile),
  shots = process.env.SHOTS;
useBrowser({ ADMIN_CODE: "a-setup-code-for-the-tests" });
const draft = async () => enter((await ask(`${at.site}/_fabric/start`, { body: {} })).json);

test("the owner of a draft goes back to a version, and data stays", async () => {
  const { app, cookie, change, page, api } = await draft(),
    get = async (path, as = cookie) => ask(`${app}/_fabric/history/${path}`, { cookie: as }),
    back = (n, as = cookie) => ask(`${app}/_fabric/history/go-back`, { cookie: as, body: { n } });
  await change("Make notes", { "app/index.js": NOTES, "app/extra.js": "export default 1;" });
  await page("/add?id=a&text=milk");
  await change("Say plans", { "app/index.js": NOTES.replace("<h1>Notes", "<h1>Plans"), "app/extra.js": null });
  assert.match(await page(), /Plans/);

  const { versions, live, head, clone } = (await get("data")).json;
  assert.deepEqual(versions.map((one) => one.message), ["Say plans", "Make notes", "A blank page"]);
  assert.equal(versions[0].oid, live);
  assert.equal(live, head);
  assert.equal(clone, null);
  const { changes, paths } = (await get(`version?n=${versions[0].n}`)).json;
  assert.deepEqual(changes.map(({ path, after }) => [path, after === null]), [["app/extra.js", true], ["app/index.js", false]]);
  assert.ok(paths.includes("agent/main.js"));

  // Nobody else sees a draft's versions, or can go back.
  assert.deepEqual((await get("data", null)).json.versions, []);
  assert.equal((await get(`version?n=${versions[0].n}`, null)).status, 404);
  assert.equal((await back(versions[1].n, null)).status, 403);
  for (const n of [0, -1, "x", 999]) assert.equal((await back(n)).status, 404);

  assert.deepEqual((await back(versions[1].n)).json, { same: false, problem: null });
  assert.match(await page(), /Notes.*a=milk/);
  const after = (await get("data")).json.versions;
  assert.equal(after.length, 4);
  assert.equal(after[0].message, "Go back to: Make notes");
  assert.equal((await back(versions[1].n)).json.same, true);
  assert.equal((await get("data")).json.versions.length, 4);
  await api("undo", { step: after[0].n });
  assert.match(await page(), /Plans/);
});

test("older versions come 50 at a time", { timeout: 60_000 }, async () => {
  const { app, cookie, change } = await draft();
  for (let i = 1; i <= 52; i++) await change(`Change ${i}`, { "app/count.js": `${i}` });
  const first = (await ask(`${app}/_fabric/history/data`, { cookie })).json;
  assert.equal(first.versions.length, 50);
  assert.equal(first.more, true);
  const rest = (await ask(`${app}/_fabric/history/data?before=${first.versions.at(-1).n}`, { cookie })).json;
  assert.deepEqual(rest.versions.map((one) => one.message), ["Change 2", "Change 1", "A blank page"]);
  assert.equal(rest.more, false);
});

test("a saved app shows its repository and versions to anyone, and its owner goes back in the page", { timeout: 120_000 }, async () => {
  const ann = await owner("Ann"),
    { page, app, id } = ann,
    work = agentAt(at.site, await pair(ann, id)),
    list = (await ask(`${app}/_fabric/history/data`)).json;
  assert.equal(list.versions.length, 1);
  const tools = (await ask(`${app}/_fabric/source`)).json;
  const { version } = await work("publish", { app: id, base: tools.version, note: "Make notes", changes: write(APP) });
  await work("write_data", { app: id, note: "Private words", put: [{ key: "note:x", value: "tea" }] });
  await work("publish", { app: id, base: version, note: "Say plans", changes: write(APP.replace("<h1>Notes", "<h1>Plans")) });

  // From the dashboard, signed in.
  await page.goto(`${at.site}/_fabric/dashboard`);
  await page.getByRole("button", { name: /^History and git of/ }).click();
  await page.waitForURL(`${app}/_fabric/history`);
  await page.getByText("Private words").waitFor();
  assert.equal(await page.locator("#versions > li").count(), 4);
  assert.equal(await page.locator(".live").count(), 1);
  const newest = page.locator(".version", { hasText: "Say plans" });
  await newest.locator("summary").first().click();
  await newest.locator(".added", { hasText: "<h1>Plans" }).waitFor();
  await newest.locator(".gone", { hasText: "<h1>Notes" }).waitFor();
  assert.equal(await newest.getByRole("button", { name: "Go back" }).count(), 0);
  if (shots) {
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.screenshot({ path: `${shots}/history.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: `${shots}/history-phone.png`, fullPage: true });
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
  }

  // The address in the page is one that git can clone.
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  const command = await page.evaluate(() => navigator.clipboard.readText()),
    folder = await mkdtemp(`${tmpdir()}/selvedge-history-`);
  assert.equal(command, `git clone ${app}/_fabric/git my-app`);
  try {
    const git = (...args) => run("git", ["-c", "http.proxy=", ...args], { cwd: folder, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", no_proxy: "*" } });
    await git(...command.split(" ").slice(1));
    assert.match(await readFile(`${folder}/my-app/app/index.js`, "utf8"), /Plans/);
    assert.match((await git("-C", "my-app", "log", "-3", "--format=%s")).stdout, /Say plans.*\nMake notes/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }

  // A push that changes the server and a picture, and not the app, shows what it changed.
  const { body: key } = await ann.page.evaluate(async () => ({ body: await (await fetch("/_fabric/api/git-key", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json() })),
    clone = await mkdtemp(`${tmpdir()}/selvedge-history-`);
  try {
    const git = (...args) => run("git", ["-c", "http.proxy=", "-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd: clone, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", no_proxy: "*" } });
    await git("clone", "-q", key.url.replace("//", `//owner:${key.key}@`), ".");
    await writeFile(`${clone}/README.md`, "My own words\n");
    await git("commit", "-qam", "Say it my way");
    await writeFile(`${clone}/dot.bin`, Buffer.from([0, 1, 2, 255]));
    await git("add", "dot.bin");
    await git("commit", "-qm", "Add a dot");
    await git("push", "-q", "origin", "HEAD:main");
  } finally {
    await rm(clone, { recursive: true, force: true });
  }
  await page.reload();
  const pushed = page.locator(".version", { hasText: "Pushed with git" });
  await pushed.getByText("Show changes").click();
  await pushed.locator(".added", { hasText: "My own words" }).waitFor();
  await pushed.getByText("This file isn't text").waitFor();
  await pushed.getByText("2 files changed").waitFor();
  await pushed.getByText("2 commits").click();
  await pushed.getByText("Say it my way").waitFor();
  if (shots) await page.screenshot({ path: `${shots}/history-push.png`, fullPage: true });

  const older = page.locator(".version", { hasText: "Make notes" });
  await older.locator("summary").first().click();
  await older.getByRole("button", { name: "Go back to this version" }).click();
  if (shots) await page.screenshot({ path: `${shots}/history-go-back.png` });
  await page.getByRole("dialog").getByRole("button", { name: "Go back to it" }).click();
  await page.getByText("The app is back at that version.").waitFor();
  assert.match((await ask(app)).text, /Notes.*note:x=tea/);
  await page.getByRole("button", { name: "Push with git" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Make a new one" }).click();
  await page.getByRole("dialog").getByText(/git clone http:\/\/owner:/).waitFor();

  // A visitor sees what is in git, and not the step that only changed data.
  const bo = await visitor();
  await bo.page.goto(app);
  await bo.menu();
  await bo.page.getByRole("link", { name: "History and git" }).click();
  await bo.page.getByText("Go back to: Make notes").waitFor();
  assert.equal(await bo.page.getByText("Private words").count(), 0);
  await bo.page.locator(".version", { hasText: "Say plans" }).locator("summary").first().click();
  await bo.page.locator(".added", { hasText: "<h1>Plans" }).waitFor();
  assert.equal(await bo.page.getByRole("button", { name: /Go back|Push/ }).count(), 0);
  assert.equal((await ask(`${app}/_fabric/history/go-back`, { body: { n: 1 } })).status, 403);

  // A copy says where it came from.
  await bo.page.getByRole("button", { name: "Make my own copy" }).click();
  await bo.page.waitForURL((url) => url.origin !== app && !url.pathname.startsWith("/_fabric"));
  const copy = new URL(bo.page.url()).origin;
  await bo.page.goto(`${copy}/_fabric/history#git`);
  assert.equal(await bo.page.locator("#origin a").getAttribute("href"), `${app}/`);
  await bo.page.getByText("It gets a git repository when it is saved").waitFor();
  assert.deepEqual([...ann.problems, ...bo.problems], []);
});

test("the homepage shows its versions, and only an admin can go back", async () => {
  const { json: all, status } = await ask(`${at.site}/_fabric/history/data`);
  assert.equal(status, 200);
  assert.equal(all.owner, false);
  assert.equal(all.push, false);
  assert.equal(all.clone, `${at.site}/_fabric/git`);
  assert.equal(all.versions.length, 1);
  assert.equal((await ask(`${at.site}/_fabric/history`)).status, 200);
  assert.equal((await ask(`${at.site}/_fabric/history/version?n=${all.versions[0].n}`)).status, 200);
  assert.equal((await ask(`${at.site}/_fabric/history/go-back`, { body: { n: all.versions[0].n } })).status, 403);
  assert.equal((await ask(`${at.site}/_fabric/historyx`)).status, 401);
});
