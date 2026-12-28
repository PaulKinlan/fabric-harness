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

test("each change says whether it is code or data, and Undo says what it will do", { timeout: 60_000 }, async () => {
  const { page, app, id, ...ann } = await owner("Una"),
    work = agentAt(at.site, await pair(ann, id)),
    { version } = (await ask(`${app}/_fabric/source`)).json;
  await work("publish", { app: id, base: version, note: "Make notes", changes: write(APP) });
  await work("write_data", { app: id, note: "Add tea and milk", put: [{ key: "note:x", value: "tea" }, { key: "note:y", value: "milk" }] });
  const menu = async () => {
      await page.getByRole("button", { name: /^Selvedge/ }).click();
      await page.locator("#menu").getByRole("heading").first().waitFor();
    },
    row = (text) => page.locator("#menu li", { hasText: text }),
    dialog = page.getByRole("dialog");
  await page.setViewportSize({ width: 412, height: 860 });
  await page.goto(`${app}/`);
  await menu();
  await row("Add tea and milk").getByText("2 saved records").waitFor();
  await row("Make notes").getByText(/^Code · [0-9a-f]{7}$/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Undo what I last saved in the app" }).count(), 0);
  if (shots) await page.screenshot({ path: `${shots}/steps-menu.png` });

  // Data only: the records go, and there is no commit.
  await row("Add tea and milk").getByRole("button").click();
  await dialog.getByText("The code stays as it is, so there is no commit.").waitFor();
  await dialog.getByRole("button", { name: "Undo it" }).click();
  await page.getByText("Took back “Add tea and milk (Tester)”.").waitFor();
  assert.doesNotMatch((await ask(`${app}/`)).text, /tea/);
  const head = async () => (await page.evaluate(async () => (await (await fetch("/_fabric/history/data")).json()).versions));
  assert.equal((await head()).length, 3);

  // Code: it names the files, makes a commit, and the menu leads to that.
  await menu();
  await row("Make notes").getByRole("button").click();
  await dialog.getByText("Files: app/index.js").waitFor();
  await dialog.getByText("Saved data stays as it is.").waitFor();
  if (shots) await page.screenshot({ path: `${shots}/steps-undo.png` });
  await dialog.getByRole("button", { name: "Undo it" }).click();
  await page.getByText("Took back “Make notes (Tester)”.").waitFor();
  const [undo] = await head();
  assert.equal(undo.message, "Undo: Make notes (Tester)");
  await menu();
  await row("Make notes").getByRole("link", { name: undo.oid.slice(0, 7) }).click();
  await page.waitForURL(`${app}/_fabric/history#v${undo.n}`);
  await page.locator(`#v${undo.n} .lines`).first().waitFor();

  // The history page has the same steps, and the same undo.
  await page.getByRole("button", { name: "Redo: Add tea and milk" }).click();
  await dialog.getByRole("button", { name: "Redo it" }).click();
  await page.getByText("Put back “Add tea and milk (Tester)”.").waitFor();
  const made = page.locator(".version", { has: page.locator(".message", { hasText: /^Make notes/ }) });
  await made.locator("summary").first().click();
  await made.getByRole("button", { name: "Redo: Make notes" }).click();
  await dialog.getByRole("button", { name: "Redo it" }).click();
  await page.getByText("Put back “Make notes (Tester)”.").waitFor();
  assert.match((await ask(`${app}/`)).text, /note:x=tea,note:y=milk/);
  if (shots) await page.screenshot({ path: `${shots}/steps-history.png`, fullPage: true });

  // What the owner saved by using the app is apart from both.
  await page.goto(`${app}/add?id=z&text=salt`);
  await page.goto(`${app}/`);
  await menu();
  await page.getByRole("button", { name: "Undo what I last saved in the app" }).click();
  await dialog.getByText("Records: note:z").waitFor();
  const before = (await head()).length;
  await dialog.getByRole("button", { name: "Undo it" }).click();
  await page.getByText("Took back what you last saved. The code is the same.").waitFor();
  assert.doesNotMatch((await ask(`${app}/`)).text, /salt/);
  assert.equal((await head()).length, before);
  // A visitor isn't told about records.
  assert.equal((await ask(`${app}/_fabric/history/data`)).json.versions[0].records, undefined);
  assert.equal((await ask(`${app}/_fabric/history/last-save`)).json, null);
  assert.deepEqual(ann.problems, []);
});
