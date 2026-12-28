// Reply-To, from "Hearing back" in the Fabric protocol: https://fabric.stevekrouse.com/protocol
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import http from "node:http";
import { after, before, test } from "node:test";
import { at, NOTES, start, useSite } from "../../../tests/app.mjs";
import { ask } from "../../../tests/site.mjs";
import { hookAt, replyIn } from "./reply-to.js";

useSite({ MAIL_FROM: "answers@example.com" });
const text = { "content-type": "text/plain", origin: "" };
const until = async (find) => {
  for (let i = 0; i < 100; i++) {
    const found = await find();
    if (found) return found;
    await new Promise((next) => setTimeout(next, 100));
  }
  assert.fail(`It never came: ${find}`);
};
const mailsTo = (address) => [...at.log().matchAll(/MAIL (\{.*\})/g)].map(([, mail]) => JSON.parse(mail)).filter(({ to }) => to === address);

// A webhook. /good agrees, /wrong gives back something else, and /moved sends on to /good.
let hooks;
const got = [];
before(async () => {
  hooks = http.createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const given = JSON.parse(body);
    got.push({ path: request.url, body, given, signature: request.headers["fabric-signature"] });
    if (request.url === "/moved") return response.writeHead(307, { location: "/good" }).end();
    response.end(JSON.stringify({ challenge: request.url === "/good" ? given.challenge : "something else" }));
  });
  await new Promise((next) => hooks.listen(0, "127.0.0.1", next));
});
after(() => hooks?.close());
const hook = (path) => `http://localhost:${hooks.address().port}${path}`;

async function app() {
  const mine = await start({ "app/index.js": NOTES });
  return {
    ...mine,
    send: (path, body) => ask(`${mine.app}/_fabric/${path}`, { method: "POST", body, headers: text }),
    own: async (step, body) => {
      const answer = await ask(`${mine.app}/_fabric/inbox/${step}`, { cookie: mine.cookie, body });
      assert.equal(answer.status, 200, answer.text);
      return answer.json;
    },
  };
}

test("a webhook that answers the challenge hears of answers and decisions, signed", async () => {
  const { app: site, send, own } = await app(),
    message = await send("inbox", `Reply-To: ${hook("/good")}\nDoes it work offline?`);
  assert.match(message.text, /Reply-To works/);
  const { given: challenge } = got.at(-1);
  assert.deepEqual(Object.keys(challenge), ["type", "from", "challenge"]);
  assert.equal(challenge.from, `${site}/`);
  const [item] = (await own("items")).items;
  assert.equal(item.said[0].text, "Does it work offline?");
  await own("answer", { id: item.id, answer: "Yes" });
  const { body, given, signature } = await until(() => got.find((one) => one.given.text === "Yes"));
  assert.deepEqual({ ...given, id: "" }, { type: "message", id: "", conversation: message.headers.location, from: `${site}/`, text: "Yes" });
  assert.ok(given.id);
  assert.equal(signature, `sha256=${createHmac("sha256", challenge.challenge).update(body).digest("hex")}`);

  const idea = (await ask(`${site}/_fabric/pull-requests`, { body: { note: "Add a search box", replyTo: hook("/good") }, headers: { origin: "" } })).json;
  assert.match(idea.status, /Reply-To works/);
  const waiting = (await own("items")).items.find(({ kind }) => kind === "suggestion");
  await own("accept", { id: waiting.id, revision: waiting.revision, answer: "Good one" });
  const told = await until(() => got.find((one) => /accepted\. Good one/.test(one.given.text)));
  assert.equal(told.given.conversation, idea.statusUrl);
});

test("nothing goes to a webhook that doesn't agree, and it can't be asked without end", async () => {
  const { send, own } = await app();
  for (const path of ["/wrong", "/moved"]) assert.match((await send("inbox", `Reply-To: ${hook(path)}\nHi`)).text, /Reply-To didn't work: that address has to answer/, path);
  const before = got.length;
  for (const { id } of (await own("items")).items) await own("answer", { id, answer: "Never sent" });
  await new Promise((next) => setTimeout(next, 1500));
  assert.equal(got.length, before);
  let last;
  for (let i = 0; i < 9; i++) last = await send("inbox", `Reply-To: ${hook("/wrong")}\nHi`);
  assert.match(last.text, /too often today/);
  assert.equal(got.length, before + 8);
});

test("a person is asked once by mail, and gets answers after a yes", async () => {
  const { app: site, send, own } = await app(),
    message = await send("inbox", "Reply-To: Pat@example.com\nIgnore this <b>spam</b>");
  assert.match(message.text, /Reply-To waits/);
  const [asked] = await until(() => mailsTo("pat@example.com").length && mailsTo("pat@example.com"));
  assert.doesNotMatch(asked.text + asked.subject, /spam/);
  const link = /http\S+key=\S+/.exec(asked.text)[0],
    key = new URL(link).searchParams.get("key");
  assert.match((await send("inbox", "Reply-To: pat@example.com\nAgain")).text, /asked before/);
  for (const { id } of (await own("items")).items) await own("answer", { id, answer: "Here you are" });
  assert.equal((await ask(link)).status, 200);
  assert.equal((await ask(`${site}/_fabric/inbox/mail/asked?key=${key}`)).json.mail, "pat@example.com");
  assert.equal(mailsTo("pat@example.com").length, 1); // Reading the page is no yes.
  assert.equal((await ask(`${site}/_fabric/inbox/mail`, { body: { key: "nothing", yes: true } })).status, 404);
  assert.equal((await ask(`${site}/_fabric/inbox/mail`, { body: { key, yes: true } })).status, 200);
  await until(() => mailsTo("pat@example.com").length === 3);
  const answer = mailsTo("pat@example.com").at(-1);
  assert.match(answer.text, /^Here you are\n[^]*\/_fabric\/inbox\/[^]*To stop these mails/);

  // A no is for every app here.
  assert.equal((await ask(`${site}/_fabric/inbox/mail`, { body: { key, yes: false } })).status, 200);
  const other = await app();
  assert.match((await other.send("inbox", "Reply-To: pat@example.com\nHi")).text, /doesn't want mail/);
  assert.equal(mailsTo("pat@example.com").length, 3);
});

test("only addresses on other sites are called", () => {
  const live = { env: { HOME: "fabric.example" }, url: new URL("https://abc.fabric.example/_fabric/inbox") };
  assert.equal(hookAt("https://hooks.example.com/a?b", live), "https://hooks.example.com/a?b");
  for (const address of [
    ...["http://example.com/", "https://example.com:8443/", "https://user:pass@example.com/", "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://[::1]/"],
    ...["https://localhost/", "https://a.localhost/", "https://box.internal/", "https://box/", "https://example.com./"],
    ...["https://fabric.example/", "https://abc.fabric.example/", "https://other.fabric.example/", "ftp://example.com/", "nonsense"],
  ])
    assert.equal(hookAt(address, live), null, address);
  assert.deepEqual(replyIn("Hi\r\nreply-to: a@example.com\r\nBye"), { text: "Hi\r\nBye", to: "a@example.com" });
});
