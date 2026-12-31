// The agent's loop, with a model that stops too early. What it is told then isn't shown, because the person didn't write it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../templates/blank/agent/plugins/loop.js";

const say = (content, finish_reason = "stop") => [{ choices: [{ delta: { content }, finish_reason }] }];
const write = (content) => [{ choices: [{ delta: { tool_calls: [{ index: 0, id: `w${Math.random()}`, function: { name: "write_file", arguments: JSON.stringify({ path: "app/index.js", content }) } }] }, finish_reason: "tool_calls" }] }];
const PROBLEM = "The requested module './client.js' does not provide an export named 'default'";

/** Sends one message. `answers` are the model's, in turn. An app is broken while its file says "bad". */
async function turn(answers, { file = "good", check = true } = {}) {
  const asked = [],
    listeners = {},
    files = { "AGENTS.md": "", "app/index.js": file },
    problem = () => (files["app/index.js"] === "bad" ? PROBLEM : null);
  let ended;
  const over = new Promise((next) => (ended = next));
  const ctx = {
    on: (name, heard) => ((listeners[name] = heard), () => {}),
    bail() {},
    emit(name, what) {
      listeners[name]?.(what);
      if (name === "turn/end") ended(what);
    },
  };
  const base = { messages: [], say: (content) => base.messages.push({ role: "note", content }) },
    agent = Object.assign(Object.create(base), {
      instructions: [],
      refresh: async () => [],
      tools: new Map([["write_file", { name: "write_file", run: async ({ path, content }) => ((files[path] = content), ctx.emit("files/changed", { path }), `Wrote ${path}`) }]]),
      api: {
        about: { title: "t", safe: true },
        files: { all: async () => files },
        talk: { load: () => null, save() {} },
        begin: async () => {},
        ...(check && { check: typeof check === "function" ? check : async () => problem() }),
        finish: async () => ({ same: false, problem: problem() }),
        async *ask({ messages }) {
          asked.push(messages);
          yield* answers[asked.length - 1] ?? say("Nothing more.");
        },
      },
    });
  apply(ctx, agent);
  base.send("Make a quiz");
  const done = await over;
  return { done, asked, shown: base.messages };
}
const last = (messages) => messages.at(-1).content;
const notes = (messages) => messages.filter((one) => one.role === "note").map((one) => one.content);

test("an app that doesn't start goes back to the model with the reason, until it does", async () => {
  const { done, asked, shown } = await turn([write("bad"), say("Done."), write("good"), say("Mended.")]);
  assert.equal(done.ok, true);
  assert.equal(asked.length, 4);
  assert.match(last(asked[2]), /doesn't start[\s\S]*client\.js/);
  assert.deepEqual(notes(shown), []);
  assert.deepEqual(shown.filter((one) => one.role === "user").map((one) => one.content), ["Make a quiz"]);
  // It is said once.
  assert.doesNotMatch(JSON.stringify(asked[3].slice(1)), /From the app/);
});
test("an answer that was cut off or empty goes on, and isn't taken for the end", async () => {
  for (const early of [say("", "length"), say("I will now", "length"), say("")]) {
    const { done, asked, shown } = await turn([early, write("good"), say("Done.")]);
    assert.equal(done.ok, true);
    assert.equal(asked.length, 3);
    assert.match(last(asked[1]), /cut off|empty/);
    // Some models refuse an answer that has neither text nor a call.
    assert.ok(shown.every((one) => one.role !== "assistant" || one.content || one.tool_calls));
  }
});
test("it stops after a few times, and the person hears why", async () => {
  const cut = await turn(Array(9).fill(say("", "length")));
  assert.equal(cut.asked.length, 4);
  assert.match(notes(cut.shown)[0], /carry on/);
  const broken = await turn([write("bad"), ...Array(9).fill(say("Done."))]);
  assert.equal(broken.asked.length, 5);
  assert.match(notes(broken.shown)[0], /doesn't start like this[\s\S]*client\.js/);
});
test("a question about an app that is broken already gets an answer, and the model knows about it", async () => {
  const { asked, shown } = await turn([say("It has one page.")], { file: "bad" });
  assert.equal(asked.length, 1);
  assert.match(asked[0][0].content, /doesn't start[\s\S]*client\.js/);
  assert.equal(shown.at(-2).content, "It has one page.");
});
test("a check that hangs doesn't keep the person's question waiting", { timeout: 6000 }, async () => {
  const { asked } = await turn([say("It has one page.")], { check: () => new Promise(() => {}) });
  assert.equal(asked.length, 1);
});
test("it works on a server without the check", async () => {
  const { asked, shown } = await turn([write("bad"), say("Done.")], { check: false });
  assert.equal(asked.length, 2);
  assert.match(notes(shown)[0], /doesn't start like this/);
});
