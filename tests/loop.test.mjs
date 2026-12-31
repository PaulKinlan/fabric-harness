// The agent's loop, with a model that stops too early. What it is told then isn't shown, because the person didn't write it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../templates/blank/agent/plugins/loop.js";

const say = (content, finish_reason = "stop") => [{ choices: [{ delta: { content }, finish_reason }] }];
const write = (content) => [{ choices: [{ delta: { tool_calls: [{ index: 0, id: `w${Math.random()}`, function: { name: "write_file", arguments: JSON.stringify({ path: "app/index.js", content }) } }] }, finish_reason: "tool_calls" }] }];
const tryAt = (path, body) => [{ choices: [{ delta: { tool_calls: [{ index: 0, id: `t${Math.random()}`, function: { name: "try_app", arguments: JSON.stringify({ path, ...(body && { body }) }) } }] }, finish_reason: "tool_calls" }] }];
const PROBLEM = "The requested module './client.js' does not provide an export named 'default'";

/** An address that works only when it is asked with the body "fixed". */
async function tried({ path, body }) {
  if (body !== "fixed") throw new Error("The app failed: nope");
  return `{"status":200,"text":"${path}"}`;
}
/** Sends one message. `answers` are the model's, in turn. An app is broken while its file says "bad". */
async function turn(answers, { file = "good", check = true, talk = null, faults = () => [], saved = [], onApply, same = false, messages = [] } = {}) {
  const asked = [],
    lives = [],
    listeners = {},
    files = { "AGENTS.md": "", "app/index.js": file },
    problem = () => (files["app/index.js"].startsWith("bad") ? PROBLEM + files["app/index.js"].slice(3) : null);
  let ended;
  const over = new Promise((next) => (ended = next));
  const ctx = {
    effect: (work) => work(),
    on: (name, heard) => ((listeners[name] = heard), () => {}),
    bail() {},
    emit(name, what) {
      if (name === "talk/changed") lives.push(agent.live);
      listeners[name]?.(what);
      if (name === "turn/end") ended(what);
    },
  };
  const base = { messages, say: (content) => base.messages.push({ role: "note", content }) },
    agent = Object.assign(Object.create(base), {
      instructions: [],
      refresh: async () => [],
      tools: new Map([
        ["write_file", { name: "write_file", run: async ({ path, content }) => ((files[path] = content), ctx.emit("files/changed", { path }), `Wrote ${path}`) }],
        ["try_app", { name: "try_app", run: tried }],
        ["echo", { name: "echo", run: async (args) => JSON.stringify(args) }],
      ]),
      api: {
        about: { title: "t", safe: false },
        files: { all: async () => files },
        talk: { load: () => talk, save: (one) => saved.push(one) },
        faults,
        reload() {},
        begin: async () => {},
        ...(check && { check: typeof check === "function" ? check : async () => problem() }),
        finish: async () => ({ same, problem: problem() }),
        async *ask({ messages }) {
          asked.push(messages);
          const next = answers[asked.length - 1] ?? say("Nothing more.");
          yield* typeof next === "function" ? next() : next;
        },
      },
    });
  apply(ctx, agent);
  onApply?.();
  if (!base.busy) base.send("Make a quiz");
  const done = await over;
  return { done, asked, shown: base.messages, lives };
}
const last = (messages) => messages.at(-1).content;
const notes = (messages) => messages.filter((one) => one.role === "note").map((one) => one.content);

test("an app that doesn't start goes back to the model with the reason, until it does", async () => {
  const { done, asked, shown } = await turn([write("bad"), say("Done."), write("good"), say("Mended.")]);
  assert.equal(done.ok, true);
  assert.equal(asked.length, 4);
  assert.match(last(asked[2]), /doesn't start[\s\S]*client\.js/);
  assert.deepEqual(notes(shown), []);
  assert.deepEqual(shown.filter((one) => one.role === "user" && !one.app).map((one) => one.content), ["Make a quiz"]);
  // It stays in the talk while the model works on it, and the model isn't sent our mark.
  assert.match(JSON.stringify(asked[3].slice(1)), /client\.js/);
  assert.ok(asked[3].every((one) => !("app" in one)));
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
test("the same error again asks for another way, and a new error starts from none", async () => {
  const { asked } = await turn([write("bad"), say("Done."), write("bad"), say("Done."), write("bad 2"), say("Done."), write("good"), say("Mended.")]);
  assert.equal(asked.length, 8);
  assert.doesNotMatch(last(asked[2]), /same error/);
  assert.match(last(asked[4]), /same error as before[\s\S]*another way/);
  assert.doesNotMatch(last(asked[6]), /same error/);
  // More than three errors in all are fine when each is a new one.
  const many = await turn([...[1, 2, 3, 4, 5].flatMap((n) => [write(`bad ${n}`), say("Done.")]), write("good"), say("Mended.")]);
  assert.equal(many.asked.length, 12);
  assert.deepEqual(notes(many.shown), []);
});
test("an address that still fails goes back to the model, and a call that fails three times says so", async () => {
  const { asked, shown } = await turn([write("good"), tryAt("/api"), say("Done."), tryAt("/api", "fixed"), say("Done.")]);
  assert.match(last(asked[3]), /GET \/api: Error: The app failed: nope/);
  assert.equal(asked.length, 5);
  assert.deepEqual(notes(shown), []);
  const three = await turn([write("good"), tryAt("/api"), tryAt("/api"), tryAt("/api"), tryAt("/api", "fixed"), say("Done.")]);
  assert.doesNotMatch(last(three.asked[3]), /same error/);
  assert.match(last(three.asked[4]), /same error/);
});
test("a model that fails for a moment is asked again, and a refusal isn't", async () => {
  const failing = (error) => () => {
    throw error;
  };
  const again = await turn([failing(Object.assign(new Error("The site's model didn't answer"), { status: 502 })), say("Hello.")]);
  assert.equal(again.done.ok, true);
  assert.equal(again.asked.length, 2);
  const refused = await turn([failing(new Error("No model is connected")), say("Hello.")]);
  assert.equal(refused.asked.length, 1);
  assert.equal(refused.done.error, "No model is connected");
});
test("an error in the page after a change starts the agent once more, and not for ever", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const saved = [],
    given = { talk: { messages: [], busy: false, watch: 1 }, faults: () => ["quiz is not defined"], saved, onApply: () => t.mock.timers.tick(4000) };
  const { asked, shown } = await turn([write("good"), say("Mended.")], given);
  assert.match(asked[0].at(-1).content, /quiz is not defined/);
  assert.equal(shown.filter((one) => one.role === "user" && !one.app).length, 0);
  assert.equal(saved.at(-1).watch, 0); // The next page is only looked at.
  assert.doesNotMatch(notes(shown).join(), /yours to fix/);

  // The last try didn't help, so the owner hears what still fails, and the model isn't asked.
  const after = await turn([say("Hello.")], { ...given, talk: { ...given.talk, watch: 0 } });
  assert.equal(after.asked.length, 1);
  assert.match(last(after.asked[0]), /Make a quiz/);
  assert.match(notes(after.shown)[0], /yours to fix now[\s\S]*quiz is not defined/);
  // A try that changes nothing ends there too.
  const nothing = await turn([say("I can't find it.")], { ...given, same: true });
  assert.match(notes(nothing.shown)[0], /yours to fix now[\s\S]*quiz is not defined/);
  const quiet = await turn([say("Hello.")], { ...given, faults: () => [] });
  assert.equal(quiet.asked.length, 1);
  assert.match(last(quiet.asked[0]), /Make a quiz/);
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

// DeepSeek sometimes writes the call into the text as DSML: with a leading space in the names (V4.1), or without one (V4).
const dsmlCall = (name, args, { space = " ", block = "calls" } = {}) => {
  const open = (tag, attrs = "") => "<｜DSML｜" + space + tag + attrs + ">",
    close = (tag) => "<" + "/｜DSML｜" + space + tag + ">",
    params = Object.entries(args)
      .map(([key, value]) => open("parameter", ' name="' + key + '" string="' + (typeof value === "string") + '"') + (typeof value === "string" ? value : JSON.stringify(value)) + close("parameter"))
      .join("\n");
  return open(block) + "\n" + open("invoke", ' name="' + name + '"') + "\n" + params + "\n" + close("invoke") + "\n" + close(block);
};

test("a call written into the text as DSML runs, and the chat never shows the markup", async () => {
  const wrote = dsmlCall("write_file", { path: "app/index.js", content: "good" }),
    streamed = [...wrote].map((one) => ({ choices: [{ delta: { content: one } }] })).concat([say("", "stop")]);
  const { done, asked, shown, lives } = await turn([streamed, say("It is done.")]);
  assert.equal(done.ok, true);
  assert.equal(asked.length, 2);
  assert.deepEqual(shown.filter((one) => one.role === "tool").map((one) => one.content), ["Wrote app/index.js"]);
  assert.equal(last(asked[1]), "Wrote app/index.js");
  assert.ok(lives.every((one) => !/DSML|parameter|invoke|write_file/.test(one)), lives.join("|"));
  assert.ok(shown.every((one) => typeof one.content !== "string" || !/DSML|parameter|invoke/.test(one.content)));
  assert.equal(shown.at(-1).content, "It is done.");
});

test("DSML left on its own in the text is taken out, and the model is told to call the tool itself", async () => {
  const close = (name, space = " ") => "<" + "/｜DSML｜" + space + name + ">",
    leaked = "\n" + close("invoke") + "\n" + close("calls");
  const { asked, shown } = await turn([say(leaked, "stop"), say("Sorry, all done.")]);
  assert.equal(asked.length, 2);
  assert.match(last(asked[1]), /tool call as text/);
  assert.ok(shown.every((one) => typeof one.content !== "string" || !one.content.includes("DSML")));
  assert.equal(shown.at(-1).content, "Sorry, all done.");

  // A parameter whose call was lost, with the bars doubled as they sometimes leak, after a word.
  const head = "<｜｜DSML｜｜ parameter name=\"path\" string=\"true\">app/index.js" + "<" + "/｜｜DSML｜｜ parameter>";
  const lost = await turn([say("Trying.\n" + head + "\n" + close("invoke"), "stop"), say("Done.")]);
  assert.equal(lost.asked.length, 2);
  assert.equal(lost.shown.find((one) => one.role === "tool"), undefined);
  assert.match(last(lost.asked[1]), /tool call as text/);
  assert.deepEqual(lost.shown.filter((one) => one.role === "assistant").map((one) => one.content), ["Trying.", "Done."]);
});

test("DSML with the older names and JSON arguments runs too, and one that was cut off doesn't", async () => {
  const old = dsmlCall("echo", { path: "/x", count: 5, yes: true }, { space: "", block: "tool_calls" });
  const ran = await turn([say(old, "stop"), say("Done.")]);
  assert.equal(ran.done.ok, true);
  assert.equal(ran.shown.find((one) => one.role === "tool").content, JSON.stringify({ path: "/x", count: 5, yes: true }));

  const whole = dsmlCall("write_file", { path: "app/index.js", content: "bad" }),
    cut = whole.slice(0, whole.length - 30);
  const stopped = await turn([say(cut, "stop"), write("good"), say("Done.")]);
  assert.equal(stopped.done.ok, true);
  assert.deepEqual(stopped.shown.filter((one) => one.role === "tool").map((one) => one.content), ["Wrote app/index.js"]);
  assert.match(last(stopped.asked[1]), /tool call as text/);
});

test("DSML kept in an older talk is taken out of it and out of the chat", async () => {
  const was = [
    { role: "user", content: "Make a quiz" },
    { role: "assistant", content: "Sure.\n" + dsmlCall("write_file", { path: "app/index.js", content: "bad" }) },
    { role: "user", content: "Did it work?" },
    { role: "assistant", content: dsmlCall("write_file", { path: "app/index.js", content: "bad" }) },
  ];
  const { asked, shown } = await turn([say("Yes.")], { messages: was });
  assert.ok(shown.every((one) => typeof one.content !== "string" || !one.content.includes("DSML")));
  assert.ok(asked[0].every((one) => typeof one.content !== "string" || !one.content.includes("DSML")));
  assert.deepEqual(shown.filter((one) => one.role === "assistant").map((one) => one.content), ["Sure.", "Yes."]);
});
