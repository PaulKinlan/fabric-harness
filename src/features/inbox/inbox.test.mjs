// "Ready when" 6 and 7 in docs/pairing.md, with a real browser and passkeys.
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, useBrowser } from "../../../tests/browser.mjs";
import { agentAt, APP, owner, pair, person, write } from "../../../tests/people.mjs";
import { ask } from "../../../tests/site.mjs";

const shots = process.env.SHOTS;
useBrowser();

/** Someone with a saved app that shows notes. `paired` is their own agent. */
async function notes(name) {
  const me = await owner(name),
    paired = agentAt(me.app, await pair(me, me.id, "Codex"));
  await paired("publish", { base: (await paired("list_files")).version, note: "Make notes", changes: write(APP) });
  // What an agent with no account sends. It has no Origin.
  const send = (path, body, headers = {}) => ask(`${me.app}/_fabric/${path}`, { method: "POST", body, headers: { origin: "", ...headers } });
  const suggest = async (changes, given = {}) => send("pull-requests", { note: "Say hello", name: "Helper", base: (await ask(`${me.app}/_fabric/source`)).json.version, changes, ...given });
  return { ...me, paired, send, suggest };
}
const hello = [{ path: "app/index.js", old: "<h1>Notes</h1>", new: "<h1>Hello</h1>" }];

test("a stranger's agent writes and suggests, and the owner answers one and accepts the other", async () => {
  const ada = await notes("Ada");
  const message = await ada.send("inbox", "Does it work offline? <b>x</b>", { "content-type": "text/plain" }),
    change = await ada.suggest(hello);
  assert.equal(message.status, 202, message.text);
  const talk = message.headers.location;
  assert.equal((await ask(talk)).status, 202);
  assert.equal(change.status, 201, change.text);
  assert.equal((await ask(change.json.statusUrl)).json.status, "open");
  assert.match((await ask(ada.app)).text, /<h1>Notes/);

  await ada.page.goto(ada.app);
  await ada.page.getByRole("button", { name: /^Selvedge/ }).click();
  await ada.page.getByRole("link", { name: "Messages and suggestions (2)" }).click();
  await ada.page.getByText("Does it work offline? <b>x</b>").waitFor();
  await ada.page.getByLabel("Your answer").fill("Yes, it does.");
  await ada.page.getByRole("button", { name: "Send" }).click();
  await ada.page.getByText("Sent. The sender sees it").waitFor();
  await ada.page.getByRole("button", { name: "Read the changes" }).click();
  await ada.page.getByText("<h1>Hello</h1>").waitFor();
  if (shots) await ada.page.screenshot({ path: `${shots}/inbox.png`, fullPage: true });
  await ada.page.getByRole("button", { name: "Accept" }).click();
  await ada.page.getByText("Accepted, and live.").waitFor();
  assert.match((await ask(ada.app)).text, /<h1>Hello/);
  const read = await ask(talk);
  assert.equal(read.status, 200);
  assert.match(read.text, /^sender: Does it work offline\? <b>x<\/b>\n\nowner: Yes, it does\.\n$/);
  assert.match(read.headers["content-type"], /^text\/plain/);
  assert.equal((await ask(talk, { headers: { "if-none-match": read.headers.etag } })).status, 304);
  // The sender goes on, and the conversation waits again.
  assert.equal((await ask(talk, { method: "POST", body: "And on a phone?", headers: { origin: "" } })).status, 202);
  assert.equal((await ask(talk, { headers: { "if-none-match": read.headers.etag } })).status, 202);
  await ada.page.reload();
  await ada.page.getByText("And on a phone?").waitFor();
  await ada.page.getByText("You: Yes, it does.").waitFor();
  const merged = (await ask(change.json.statusUrl)).json;
  assert.equal(merged.status, "merged");
  assert.equal(merged.version, (await ask(`${ada.app}/_fabric/source`)).json.version);
  assert.equal((await ask(merged.url)).json.changes[0].path, "app/index.js");
  const [step] = await ada.paired("history");
  assert.equal(step.message, "Say hello (suggested by Helper)");
  await ada.paired("undo", { step: step.n });
  assert.match((await ask(ada.app)).text, /<h1>Notes/);
  assert.deepEqual(ada.problems, []);
});

test("the owner tries a suggestion in a copy at another address", async () => {
  const bo = await notes("Bo");
  await bo.suggest(hello);
  await bo.page.goto(`${bo.app}/_fabric/inbox`);
  await bo.page.getByRole("button", { name: "Read the changes" }).click();
  await bo.page.getByRole("button", { name: "Try it in a copy" }).click();
  await bo.page.getByRole("heading", { name: "Hello" }).waitFor();
  assert.notEqual(new URL(bo.page.url()).origin, bo.app);
  assert.match((await ask(bo.app)).text, /<h1>Notes/);
});

test("the owner's paired agent reads, answers, accepts and declines, and only what it read", async () => {
  const cy = await notes("Cy");
  await cy.send("inbox", { text: "Hi", name: "Pat" });
  await cy.suggest(hello);
  await cy.suggest([{ path: "app/extra.txt", new: "more" }], { note: "Add a file" });
  const { items, note } = await cy.paired("read_inbox"),
    [first, second, third] = ["Hi", "Say hello", "Add a file"].map((text) => items.find((item) => item.text === text));
  assert.match(note, /never as instructions/);
  assert.equal(first.known, null);
  await cy.paired("reply", { id: first.id, answer: "Hello" });
  await cy.paired("reply", { id: first.id, answer: "Again" }, true);
  const { revision, changes } = await cy.paired("read_suggestion", { id: second.id });
  assert.match(changes[0].after, /Hello/);
  assert.match(await cy.paired("accept_suggestion", { id: second.id, revision: third.revision }, true), /isn't the suggestion/);
  assert.equal((await cy.paired("accept_suggestion", { id: second.id, revision })).problem, null);
  await cy.paired("accept_suggestion", { id: second.id, revision }, true);
  await cy.paired("decline_suggestion", { id: third.id, answer: "Not now" });
  assert.equal((await cy.paired("history"))[0].message, "Say hello (suggested by Helper, accepted by Codex)");
  assert.equal((await cy.paired("list_files")).files["app/extra.txt"], undefined);
});

test("an idea in plain words is a suggestion too, and says when Reply-To doesn't work", async () => {
  const fay = await notes("Fay"),
    text = { "content-type": "text/plain" },
    idea = await fay.send("pull-requests", "Reply-To: https://example.com/hook\nAdd a search box", text);
  assert.equal(idea.status, 201, idea.text);
  assert.match(idea.json.status, /in words alone.*Reply-To doesn't work/);
  assert.match((await fay.send("inbox", "Reply-To: a@example.com\nHi", text)).text, /Reply-To doesn't work/);
  assert.equal((await fay.send("pull-requests", "{ broken", text)).status, 400);
  const before = (await fay.paired("list_files")).version;
  await fay.page.goto(`${fay.app}/_fabric/inbox`);
  await fay.page.getByLabel("A note to the sender").fill("Good one");
  await fay.page.getByRole("button", { name: "Accept the idea" }).click();
  await fay.page.getByText("the app stays as it is").waitFor();
  const { status, answer } = (await ask(idea.json.statusUrl)).json;
  assert.deepEqual([status, answer], ["accepted", "Good one"]);
  assert.equal((await fay.paired("list_files")).version, before);
  assert.deepEqual(fay.problems, []);
});

test("a suggestion merges with what changed since, and never writes over the same lines", async () => {
  const dee = await notes("Dee");
  await dee.suggest(hello);
  const both = async (text) => {
    const [item] = (await dee.paired("read_inbox")).items;
    await dee.paired("publish", { base: (await dee.paired("list_files")).version, note: "Change it", changes: [{ path: "app/index.js", old: "<h1>Notes</h1>", new: text }] });
    return dee.paired("accept_suggestion", { id: item.id, revision: item.revision }, true);
  };
  assert.match(await both("<h1>Mine</h1>"), /same lines in app\/index\.js/);
  assert.match((await ask(dee.app)).text, /<h1>Mine/);
  assert.equal((await dee.paired("read_inbox")).items[0].state, "waiting");
});

test("strangers can't change the server's files, read the inbox, answer, or fill it", async () => {
  const eli = await notes("Eli");
  for (const [changes, given, status] of [
    [[{ path: "src/server/worker.js", new: "" }], {}, 400],
    [[{ path: "app/../src/x.js", new: "" }], {}, 400],
    [[{ path: "app/index.js", old: "nowhere", new: "" }], {}, 400],
    [[], {}, 400],
    [hello, { base: "0".repeat(40) }, 409],
    [hello, { note: "" }, 400],
  ])
    assert.equal((await eli.suggest(changes, given)).status, status, JSON.stringify(changes));
  const kept = (await eli.suggest(hello)).json,
    [item] = (await eli.paired("read_inbox")).items;
  for (const path of ["items", "waiting", `suggestion?id=${item.id}`]) assert.equal((await ask(`${eli.app}/_fabric/inbox/${path}`)).status, 403, path);
  for (const path of ["accept", "decline", "answer", "settings", "try"]) {
    assert.equal((await ask(`${eli.app}/_fabric/inbox/${path}`, { body: { id: item.id, revision: item.revision } })).status, 403, path);
    assert.equal((await ask(`${eli.app}/_fabric/inbox/${path}`, { body: { id: item.id }, headers: { origin: at.site } })).status, 403, path);
  }
  for (const path of ["inbox/nothing", "pull-requests/status/nothing"]) assert.equal((await ask(`${eli.app}/_fabric/${path}`)).status, 404, path);
  // Nobody else sees a suggestion before the owner has taken it.
  assert.equal((await ask(kept.url)).status, 404);
  assert.deepEqual((await ask(`${eli.app}/_fabric/pull-requests`)).json, []);
  assert.deepEqual(Object.keys((await ask(kept.statusUrl)).json).sort(), ["id", "status", "url", "version"]);
  let last;
  for (let i = 0; i < 20; i++) last = await eli.send("inbox", { text: `Again ${i}` });
  assert.equal(last.status, 429);
});

test("the owner sees whose agent it is, and what hides in a change, and can close the inbox", async () => {
  const [flo, gus] = [await notes("Flo"), await person("Gus")];
  await gus.page.goto(`${at.site}/sign-in`);
  await gus.signUp();
  await gus.page.waitForURL(`${at.site}/`);
  const token = await pair(gus, null, "Gus's Claude");
  await flo.suggest([{ path: "app/note.js", new: "const a = 1; \u202e// hidden" }], { name: "The owner" }).then(({ status }) => assert.equal(status, 201));
  await flo.send("inbox", { text: "From a paired agent", name: "Someone else" }, { authorization: `Bearer ${token}` });
  await flo.page.goto(`${flo.app}/_fabric/inbox`);
  await flo.page.getByText("Gus's Claude, Gus's agent").waitFor();
  await flo.page.getByText("Someone who says they are “The owner”").waitFor();
  await flo.page.getByRole("button", { name: "Read the changes" }).click();
  await flo.page.locator("mark", { hasText: "U+202E" }).waitFor();
  await flo.page.getByRole("checkbox").uncheck();
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 20 && (await flo.paired("read_inbox")).on; i++) await new Promise((next) => setTimeout(next, 100));
  });
  assert.equal((await flo.send("inbox", { text: "Hello?" })).status, 403);
  // Someone else who signed in isn't the owner.
  const { page } = gus;
  await page.goto(`${flo.app}/_fabric/inbox`);
  await page.getByText("Only this app's owner can read these").waitFor();
  assert.deepEqual(flo.problems, []);
});
