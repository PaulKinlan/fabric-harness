// The edit page: its files, saving, publishing, the preview and the agent beside it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, make, newApp, person, script, useBrowser } from "../../../tests/browser.mjs";
import { ask } from "../../../tests/site.mjs";
import { Workspace } from "./workspace.js";

const CODE = "a-setup-code-for-the-tests";
useBrowser({ ADMIN_CODE: CODE });

const lines = (...given) => given.join("\n");
test("what isn't saved stays when a newer version comes", () => {
  const files = new Workspace();
  files.take({ at: "1", files: { "app/a.js": lines("one", "two", "three", "four"), "app/b.js": "b", "app/c.js": "c" } });
  files.now["app/a.js"] = lines("ONE", "two", "three", "four");
  files.now["app/b.js"] = "mine";
  files.remove("app/c.js");
  files.add("app/new.js", "new");
  assert.deepEqual(files.unsaved, ["app/a.js", "app/b.js", "app/c.js", "app/new.js"]);
  files.take({ at: "2", files: { "app/a.js": lines("one", "two", "three", "FOUR"), "app/b.js": "theirs", "app/c.js": "c" } });
  assert.equal(files.now["app/a.js"], lines("ONE", "two", "three", "FOUR"));
  assert.equal(files.now["app/b.js"], "mine");
  assert.deepEqual([...files.clashes], ["app/b.js"]);
  assert.deepEqual(files.changes, { "app/a.js": lines("ONE", "two", "three", "FOUR"), "app/b.js": "mine", "app/c.js": null, "app/new.js": "new" });
  files.revert("app/b.js");
  assert.equal(files.now["app/b.js"], "theirs");
  assert.equal(files.clashes.size, 0);
});
test("typing on while it saves isn't lost", () => {
  const files = new Workspace();
  files.take({ at: "1", files: { "app/a.js": "a" } });
  files.now["app/a.js"] = "ab";
  const sent = { ...files.now };
  files.now["app/a.js"] = "abc";
  files.take({ at: "2", files: { "app/a.js": "ab" } }, sent);
  assert.equal(files.now["app/a.js"], "abc");
  assert.deepEqual(files.unsaved, ["app/a.js"]);
  assert.equal(files.clashes.size, 0);
});
test("a file needs a name that the app can have", () => {
  const files = new Workspace();
  files.take({ at: "1", files: { "app/a.js": "a" } });
  for (const path of ["app/a.js", "src/x.js", "app/../x.js", "app/", ""]) assert.throws(() => files.add(path), undefined, path);
});

/** Someone with a packing list, on its edit page. */
async function editing() {
  const one = await person(),
    { page } = one;
  await newApp(one, script(make, "Made."));
  await page.getByRole("heading", { name: "Packing list" }).waitFor();
  await page.getByText("Made.", { exact: true }).waitFor();
  const app = new URL(page.url()).origin;
  await page.goto(`${app}/_fabric/edit`);
  const code = page.locator(".cm-content"),
    preview = page.frameLocator("#preview iframe");
  await code.waitFor();
  /** Puts `text` in place of the first `was`, as someone would who types it. */
  const retype = async (was, text) => {
    await code.click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("ControlOrMeta+f");
    await page.locator(".cm-search [name=search]").fill("");
    await page.locator(".cm-search [name=search]").pressSequentially(was);
    await page.locator(".cm-search [name=search]").press("Enter");
    await page.keyboard.press("Escape");
    await page.keyboard.insertText(text);
  };
  const tab = (name) => page.locator("#panes").getByRole("button", { name, exact: true }),
    see = async (name) => tab(name).click();
  const asOther = async (path = "/") => (await ask(`${app}${path}`)).text;
  return { ...one, app, code, preview, retype, tab, see, asOther, said: (text) => page.locator("#said", { hasText: text }).waitFor() };
}

test("a change shows only to its owner until it is published", { timeout: 90_000 }, async () => {
  const one = await editing(),
    { page, app, preview, asOther } = one;
  await one.see("Preview");
  await preview.getByRole("heading", { name: "Packing list" }).waitFor();
  assert.equal(await preview.getByLabel("Message to the agent").count(), 0);
  await one.see("Code");
  await one.retype("<h1>Packing list", "<h1>Trip");
  await page.getByText("1 file not saved").waitFor();
  // Each file is where it was left, and a new one starts at its start.
  const across = () => page.evaluate(() => document.querySelector("#editor").shadowRoot.querySelector(".cm-scroller").scrollLeft);
  await one.code.press("End");
  await page.waitForFunction(() => document.querySelector("#editor").shadowRoot.querySelector(".cm-scroller").scrollLeft > 0);
  await page.locator("#tree").getByRole("button", { name: "page.html" }).click();
  await page.locator('.cm-content[aria-label="app/page.html"]').waitFor();
  assert.equal(await across(), 0);
  await page.locator("#tree").getByRole("button", { name: "index.js" }).click();
  await page.waitForFunction(() => document.querySelector("#editor").shadowRoot.querySelector(".cm-scroller").scrollLeft > 0);
  await one.shot("edit-1-typed");
  await page.keyboard.press("ControlOrMeta+s");
  await one.said("Saved.");
  await one.see("Preview");
  await preview.getByRole("heading", { name: "Trip" }).waitFor();
  await page.getByText("1 file not published").waitFor();
  assert.match(await asOther(), /Packing list/);
  // The mark that a browser sends gives others nothing.
  assert.match((await ask(`${app}/`, { cookie: "selvedge-edits=1" })).text, /Packing list/);
  assert.match((await ask(`${app}/_fabric/source`)).json.files["app/index.js"], /Packing list/);
  assert.equal((await ask(`${app}/_fabric/api/editor/save`, { body: { at: "x", changes: {} } })).status, 403);
  assert.equal((await ask(`${app}/_fabric/api/editor/publish`, { body: { at: "x" } })).status, 403);

  // It is still there after the page loads again.
  await page.reload();
  await page.getByText("1 file not published").waitFor();
  await one.see("Preview");
  await preview.getByRole("heading", { name: "Trip" }).waitFor();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await one.said("Published.");
  assert.match(await asOther(), /<h1>Trip/);
  await one.shot("edit-2-published");
  assert.equal(await page.locator("#links").getByRole("link", { name: "History" }).getAttribute("href"), "/_fabric/history");

  // It is one step, which can be undone from here.
  await one.menu();
  await page.locator("#menu").getByText("Edit app/index.js").waitFor();
  await page.locator("#menu").getByRole("button", { name: /^Undo:/ }).first().click();
  await page.getByRole("button", { name: "Undo it" }).click();
  await preview.getByRole("heading", { name: "Packing list" }).waitFor();
  await one.see("Code");
  await page.locator(".cm-content", { hasText: "<h1>Packing list" }).waitFor();
  assert.match(await asOther(), /Packing list/);
  assert.deepEqual(one.problems.filter((problem) => !/favicon/.test(problem)), []);
});

test("the code and the preview are tabs, and what the preview shows isn't from the cache", { timeout: 60_000 }, async () => {
  const one = await editing(),
    { page, preview, tab } = one;
  // Either one gets the room beside the files.
  await tab("Preview").click();
  await preview.getByRole("heading", { name: "Packing list" }).waitFor();
  assert.equal(await one.code.isVisible(), false);
  const pane = await page.locator("#preview").boundingBox(),
    room = await page.locator("#room").boundingBox(),
    files = await page.locator("#files").boundingBox();
  assert.ok(pane.width > room.width - files.width - 40, JSON.stringify({ pane, room, files }));
  await tab("Code").click();
  await one.code.waitFor();
  assert.equal(await page.locator("#preview").isVisible(), false);
  // What only the owner sees in the preview never comes from the browser's cache.
  assert.equal(await page.evaluate(() => fetch("/").then((answer) => answer.headers.get("cache-control"))), "no-store");
});

test("a change made somewhere else comes in without a reload", { timeout: 90_000 }, async () => {
  const one = await editing(),
    { page, preview } = one;
  // Another tab, or a paired agent in its terminal, saves and publishes a change.
  await page.evaluate(async () => {
    const given = await (await fetch("/_fabric/api/editor")).json(),
      saved = await (await fetch("/_fabric/api/editor/save", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ at: given.at, changes: { "app/index.js": given.files["app/index.js"].replace("<h1>Packing list</h1>", "<h1>Trip list</h1>") } }) })).json();
    await fetch("/_fabric/api/editor/publish", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ at: saved.at }) });
  });
  // Nothing is clicked, and the page stays in view: the page looks for a newer version by itself.
  await page.locator(".cm-content", { hasText: "Trip list" }).waitFor({ timeout: 20_000 });
  await one.see("Preview");
  await preview.getByRole("heading", { name: "Trip list" }).waitFor({ timeout: 20_000 });
  assert.equal(await page.getByText(/file(s)? not (saved|published)/).count(), 0);
});

test("files are added, renamed and deleted, and a change can be dropped", { timeout: 90_000 }, async () => {
  const one = await editing(),
    { page, app } = one,
    dialog = page.locator("body > dialog"),
    source = async () => (await ask(`${app}/_fabric/source`)).json.files;
  await page.getByRole("button", { name: "New file" }).click();
  await dialog.getByLabel("Path").fill("elsewhere.js");
  await dialog.getByRole("button", { name: "Add" }).click();
  await dialog.getByText("Put it in app/").waitFor();
  await dialog.getByLabel("Path").fill("app/notes/one.md");
  await dialog.getByLabel("Path").press("Enter");
  await page.locator('.cm-content[aria-label="app/notes/one.md"]').click();
  await page.keyboard.type("# Notes");
  await page.getByRole("button", { name: "Rename" }).click();
  await dialog.getByLabel("Path").fill("app/notes/two.md");
  await dialog.getByRole("button", { name: "Rename" }).click();
  await page.locator('.cm-content[aria-label="app/notes/two.md"]').waitFor();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await one.said("Published.");
  assert.equal((await source())["app/notes/two.md"], "# Notes");
  assert.equal("app/notes/one.md" in (await source()), false);

  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Put back" }).click();
  await page.locator('.cm-content[aria-label="app/notes/two.md"]', { hasText: "# Notes" }).waitFor();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.keyboard.press("ControlOrMeta+s");
  await one.said("Saved.");
  assert.ok("app/notes/two.md" in (await source()));
  await page.getByRole("button", { name: "Discard" }).click();
  await dialog.getByRole("button", { name: "Discard them" }).click();
  await one.said("the published app again");
  await page.locator("#tree").getByRole("button", { name: "two.md" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Publish", exact: true }).isDisabled(), true);
});

test("an app that doesn't start can't be published, and can be mended", { timeout: 90_000 }, async () => {
  const one = await editing(),
    { page, asOther } = one;
  await one.retype("export default {", "export default {{");
  await page.keyboard.press("ControlOrMeta+s");
  await page.locator("#problem", { hasText: "can't be published yet" }).waitFor();
  await one.shot("edit-3-broken");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.locator("#problem", { hasText: "nothing was published" }).waitFor();
  assert.match(await asOther(), /Packing list/);
  await one.retype("export default {{", "export default {");
  await page.keyboard.press("ControlOrMeta+s");
  await page.locator("#problem").waitFor({ state: "hidden" });
});

test("the agent works on what isn't published, and what isn't saved stays", { timeout: 90_000 }, async () => {
  const one = await editing(),
    { page, code, preview, asOther } = one;
  await one.retype("<h1>Packing list", "<h1>Trip");
  await page.keyboard.press("ControlOrMeta+s");
  await one.said("Saved.");
  await one.retype("export default {", "// mine\nexport default {");
  // It finds the title that was saved and not published.
  await one.say(script({ name: "edit_file", path: "app/index.js", old: "<h1>Trip</h1>", new: "<h1>Long trip</h1>" }, { name: "try_app", path: "/" }, "Renamed."));
  await page.getByText("Renamed.", { exact: true }).waitFor();
  await one.see("Preview");
  await preview.getByRole("heading", { name: "Long trip" }).waitFor();
  await one.see("Code");
  await code.getByText("// mine").waitFor();
  assert.match(await code.textContent(), /<h1>Long trip/);
  await page.getByText("1 file not saved").waitFor();
  assert.match(await asOther(), /Packing list/);
  await one.shot("edit-4-agent");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await one.said("Published.");
  assert.match(await asOther(), /Long trip/);
});

test("a change in the app itself goes under what isn't published", { timeout: 90_000 }, async () => {
  const one = await editing(),
    { page, app, preview, context } = one;
  await one.retype("<h1>Packing list", "<h1>Trip");
  await page.keyboard.press("ControlOrMeta+s");
  await one.said("Saved.");
  const other = await context.newPage();
  await other.goto(app);
  await other.getByRole("heading", { name: "Trip" }).waitFor();
  await other.getByText("You see changes that aren't published yet").waitFor();
  const tell = async (text) => {
    await other.getByLabel("Message to the agent").fill(text);
    await Promise.all([other.waitForEvent("load"), other.getByRole("button", { name: "Send", exact: true }).click()]);
  };
  await tell(script({ name: "edit_file", path: "app/index.js", old: "export default {", new: "// theirs\nexport default {" }, "Done."));
  assert.match((await ask(`${app}/_fabric/source`)).json.files["app/index.js"], /\/\/ theirs[^]*Packing list/);
  await page.bringToFront();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await one.code.getByText("// theirs").waitFor();
  assert.equal(await page.locator("#live-clash").isVisible(), false);
  await one.see("Preview");
  await preview.getByRole("heading", { name: "Trip" }).waitFor();
  // On the same lines, the owner is told, and theirs goes on top.
  await tell(script({ name: "edit_file", path: "app/index.js", old: "<h1>Packing list</h1>", new: "<h1>Suitcase</h1>" }, "Done."));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.getByText("also changed in the published app").waitFor();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await one.said("Published.");
  assert.match(await one.asOther(), /<h1>Trip.*/s);
  // With the edit page gone, the app is as it is for everyone.
  await page.close();
  assert.deepEqual((await context.cookies()).filter(({ name }) => name === "selvedge-edits"), []);
});

test("the preview and the agent can be hidden, and it fits a phone", { timeout: 90_000 }, async () => {
  const one = await editing(),
    { page, preview } = one;
  await page.getByRole("button", { name: "Agent", exact: true }).click();
  await page.getByLabel("Message to the agent").waitFor({ state: "hidden" });
  await one.shot("edit-5-no-agent");
  const foot = await page.locator("body > footer").boundingBox();
  assert.ok(foot.y + foot.height === 800 && foot.height < 50, JSON.stringify(foot));
  const panes = page.locator("#panes");
  await page.getByRole("button", { name: "Hide preview", exact: true }).click();
  await page.locator("#preview").waitFor({ state: "hidden" });
  assert.equal(await panes.getByRole("button", { name: "Preview" }).count(), 1); // Its tab stays, and opens it again.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await page.locator(".cm-content").waitFor();
  await page.getByRole("button", { name: "Agent", exact: true }).waitFor();
  await one.shot("edit-phone-code");
  await panes.getByRole("button", { name: "Files" }).click();
  await page.locator("#tree").getByRole("button", { name: "page.html" }).waitFor();
  await one.shot("edit-phone-files");
  await panes.getByRole("button", { name: "Preview" }).click();
  await preview.getByRole("heading", { name: "Packing list" }).waitFor();
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);
});

test("someone else can read the files, and not change them", { timeout: 60_000 }, async () => {
  const one = await editing(),
    two = await person();
  await two.page.goto(`${one.app}/_fabric/edit`);
  await two.page.locator(".cm-content", { hasText: "Packing list" }).waitFor();
  await two.page.getByText("Read only").waitFor();
  assert.equal(await two.page.getByRole("button", { name: "Publish", exact: true }).isVisible(), false);
  await two.page.locator(".cm-content").click();
  await two.page.keyboard.type("x");
  assert.doesNotMatch(await two.page.locator(".cm-content").textContent(), /^x/);
});

test("an admin edits the homepage in the same way, and only its app/", { timeout: 90_000 }, async () => {
  const one = await person(),
    { page } = one;
  await one.passkeys();
  await page.goto(`${at.site}/sign-in`);
  await page.getByLabel("New here? Your name").fill("Ada");
  await page.getByRole("button", { name: "Make a passkey" }).click();
  await page.getByRole("button", { name: "Sign out Ada" }).waitFor();
  assert.equal(await page.evaluate(async () => (await fetch("/_fabric/api/editor")).status), 403);
  await page.goto(`${at.site}/admin`);
  await page.getByLabel("Setup code").fill(CODE);
  await page.getByRole("button", { name: "Become an admin" }).click();
  await page.getByText("Ada").first().waitFor();
  await page.goto(`${at.site}/_fabric/edit`);
  await page.locator("#tree").getByRole("button", { name: "page.html" }).click();
  await page.locator(".cm-content", { hasText: "What do you want to make?" }).click();
  const preview = page.frameLocator("#preview iframe");
  await page.locator("#panes").getByRole("button", { name: "Preview", exact: true }).click();
  await preview.getByLabel("What do you want to make?").waitFor();
  const given = await page.evaluate(async () => {
    const { at, files } = await (await fetch("/_fabric/api/editor")).json(),
      save = async (changes) => (await fetch("/_fabric/api/editor/save", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ at, changes }) })).status;
    return [await save({ "agent/chat.js": "x" }), await save({ "app/page.html": files["app/page.html"].replace("What do you want to make?", "What shall we make?") })];
  });
  assert.deepEqual(given, [400, 200]);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await preview.getByLabel("What shall we make?").waitFor();
  assert.match((await ask(at.site, { cookie: "selvedge-edits=1" })).text, /What do you want to make\?/);
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.locator("#said", { hasText: "Published." }).waitFor();
  assert.match((await ask(at.site)).text, /What shall we make\?/);
  await page.locator("#tree summary", { hasText: "agent" }).click();
  await page.locator("#tree").getByRole("button", { name: "chat.js" }).first().click();
  assert.equal(await page.getByRole("button", { name: "Rename" }).isVisible(), false);
});
