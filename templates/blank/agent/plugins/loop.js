// The loop: asks the model, runs the tools that it picks, and asks again until it is done.
import { prompt } from "../prompt.js";

const STEPS = 60,
  REPAIRS = 3, // How often in one request the model is told to go on, when it stopped too early.
  BUDGET = 160_000; // Characters of the talk sent with a question: at most about 40,000 tokens.

const sizeOf = (message) => (typeof message.content === "string" ? message.content.length : JSON.stringify(message.content ?? "").length) + (message.tool_calls ? JSON.stringify(message.tool_calls).length : 0) + 16;
/** The newest part of the talk that fits in BUDGET. Starts at a message that can stand without the ones before it. */
function trimmed(messages) {
  const kept = [];
  let total = 0;
  for (let at = messages.length - 1; at >= 0; at--) {
    const message = messages[at];
    if (message.role === "note" || (message.role === "assistant" && !message.content && !message.tool_calls)) continue;
    const size = sizeOf(message);
    if (kept.length && total + size > BUDGET) break;
    kept.unshift(message);
    total += size;
  }
  while (kept.length && (kept[0].role === "tool" || (kept[0].role === "assistant" && kept[0].tool_calls))) kept.shift();
  return kept;
}

export function apply(ctx, agent) {
  const base = Object.getPrototypeOf(agent), // Shared by all plugins, so that this one can be loaded again in the middle of a request.
    { api } = agent;
  let stopper = null;
  const waiting = []; // Messages sent while the agent is working on another.
  const changed = () => ctx.emit("talk/changed");
  const save = (busy) => api.talk.save({ messages: base.messages.slice(-200), busy });

  /** `nudge` is for this question only. It isn't kept, because the person didn't write it. */
  async function answer(system, signal, nudge) {
    const calls = [];
    let text = "",
      reason = null;
    const tools = [...agent.tools.values()].map(({ name, description, parameters }) => ({ type: "function", function: { name, description, parameters } }));
    const messages = [{ role: "system", content: system }, ...trimmed(base.messages), ...(nudge ? [{ role: "user", content: nudge }] : [])];
    for await (const { choices } of api.ask({ messages, tools }, { signal })) {
      const choice = choices?.[0];
      if (!choice) continue;
      reason = choice.finish_reason ?? reason;
      text += choice.delta?.content ?? "";
      for (const part of choice.delta?.tool_calls ?? []) {
        const call = (calls[part.index ?? 0] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
        call.id ||= part.id ?? "";
        call.function.name += part.function?.name ?? "";
        call.function.arguments += part.function?.arguments ?? "";
      }
      base.live = text;
      changed();
    }
    base.live = "";
    const made = calls.filter(Boolean);
    for (const [i, call] of made.entries()) call.id ||= `call-${Date.now()}-${i}`;
    if (text || made.length) base.messages.push({ role: "assistant", content: text || null, ...(made.length && { tool_calls: made }) });
    changed();
    return { calls: made, reason, text };
  }

  /** What to tell the model when it stopped before the work was done, or null. */
  async function unfinished({ reason, text }, touched) {
    if (reason === "length") return "(From the app, not the person.) Your last answer was cut off, because it was too long. Go on from there in smaller pieces, and write long files in parts.";
    if (!text) return "(From the app, not the person.) Your last answer was empty. Go on with the work, or say what changed if it is done.";
    const problem = touched.some((path) => path.startsWith("app/")) && (await check());
    return problem ? `(From the app, not the person.) The app doesn't start like this, so people would still get the version before. Mend it, and try it again:\n${problem}` : null;
  }
  // An older server has no check, and finish() still says what is wrong.
  const check = async () => {
    try {
      return (await api.check?.()) ?? null;
    } catch {
      return null;
    }
  };

  async function use(call, reason) {
    const { name } = call.function,
      tool = agent.tools.get(name);
    try {
      if (!tool) throw new Error(`There is no tool called ${name}`);
      let args;
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch {
        throw new Error(reason === "length" ? "Your answer was cut off before the call was complete. Write the file in smaller pieces" : "The arguments aren't JSON");
      }
      const stopped = ctx.bail("tool/before", { name, args });
      if (typeof stopped === "string") throw new Error(stopped);
      const result = await tool.run(args);
      ctx.emit("tool/after", { name, args, result });
      return result;
    } catch (error) {
      return `Error: ${error.message}`;
    }
  }

  // Every call needs an answer, or the model refuses the talk from then on.
  const mendTalk = () => {
    const talk = base.messages,
      answered = new Set(talk.filter((one) => one.role === "tool").map((one) => one.tool_call_id));
    for (let i = talk.length - 1; i >= 0; i--)
      for (const call of talk[i].tool_calls ?? [])
        if (!answered.has(call.id)) talk.splice(i + 1, 0, { role: "tool", tool_call_id: call.id, content: "Error: this was stopped before it ran" });
  };

  async function send(text) {
    if (base.busy) {
      waiting.push(text);
      base.say(`Queued: ${text}`);
      return;
    }
    base.busy = true;
    base.live = "";
    stopper = new AbortController();
    const { signal } = stopper,
      touched = [];
    const listening = [ctx.on("files/changed", ({ path }) => void touched.push(path))];
    let done = { ok: false, changed: false };
    mendTalk();
    base.messages.push({ role: "user", content: text });
    changed();
    save(true);
    try {
      await api.begin(text);
      ctx.emit("turn/start", { text });
      const broken = await Promise.race([check(), new Promise((next) => setTimeout(next, 2000, null))]); // From an earlier request, or a push. The person doesn't wait long for it: an app that hangs takes 10 seconds to check.
      const system = [
        prompt({ ...api.about, files: await api.files.all() }),
        ...[...agent.instructions].map((one) => one.text),
        ...(broken ? [`The newest version of the app doesn't start, so people get an older one. Mend this when you change the app:\n${broken}`] : []),
      ].join("\n\n");
      let nudge = null,
        repairs = 0;
      for (let step = 0; ; step++) {
        if (step >= STEPS) throw new Error(`Stopped after ${STEPS} steps. Send another message to go on`);
        const given = await answer(system, signal, nudge),
          { calls, reason } = given;
        nudge = null;
        if (!calls.length) {
          nudge = await unfinished(given, touched);
          signal.throwIfAborted();
          if (!nudge) break;
          if (repairs++ < REPAIRS) continue;
          if (reason === "length" || !given.text) throw new Error("The model stopped before it was done. Say “carry on” to go on");
          break; // finish() says what is wrong.
        }
        for (const call of calls) {
          signal.throwIfAborted();
          const before = touched.length,
            result = await use(call, reason),
            problems = await agent.refresh(touched.slice(before));
          base.messages.push({ role: "tool", tool_call_id: call.id, content: [result, ...problems].join("\n") });
          changed();
          save(true);
        }
      }
      done.ok = true;
    } catch (error) {
      done.error = signal.aborted ? "Stopped" : error.message;
    }
    try {
      const saved = await api.finish();
      done.changed = !saved.same;
      if (saved.problem) base.messages.push({ role: "note", content: `The app doesn't start like this, so people still get the version before. ${saved.problem}` });
    } catch (error) {
      done = { ok: false, changed: true, error: error.message };
    }
    if (done.error) base.messages.push({ role: "note", content: done.error });
    if (done.changed && api.about.draft && !api.about.safe)
      base.say(`This app is a draft. It is deleted on ${new Date(api.about.ends).toLocaleDateString(undefined, { day: "numeric", month: "long" })} unless you save it. Choose Save and share in the menu at the left edge.`);
    base.busy = false;
    base.live = "";
    for (const off of listening) off();
    save(false);
    changed();
    ctx.emit("turn/end", done);
    if (done.changed && !api.about.safe && !waiting.length) api.reload();
    if (waiting.length) send(waiting.shift());
  }

  base.send = send;
  base.stop = () => stopper?.abort();
  if (api.talk.load()?.busy && !base.busy) base.messages.push({ role: "note", content: "The last request was cut off when the page closed. Say “carry on” to finish it." });
}
