// Makes the agent. pi-agent-core brings the loop.
import { Agent } from "/_fabric/lib/pi.js";
import { makeChat } from "./chat.js";
import { asChat, makeStream } from "./model.js";
import { prompt } from "./prompt.js";
import { asText, makeTools } from "./tools.js";

const STEPS = 60;

/** Return a text to stop a tool. The model hears the text. */
function beforeTool({ name, args }) {}

export async function start(api) {
  const kept = api.talk.load();
  let notes = kept?.notes ?? [],
    busy = false,
    steps = 0,
    system = "";
  const tools = makeTools(api).map((tool) => ({
    name: tool.name,
    label: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    executionMode: "sequential",
    async execute(_id, args) {
      const stopped = args.unreadable ?? beforeTool({ name: tool.name, args });
      if (typeof stopped === "string") throw new Error(stopped);
      if (++steps > STEPS) {
        agent.abort();
        throw new Error(`Stopped after ${STEPS} steps`);
      }
      return { content: [{ type: "text", text: asText(await tool.run(args)) }], details: {} };
    },
  }));
  const agent = new Agent({
    initialState: {
      systemPrompt: "",
      model: { id: "chosen", name: "chosen", api: "openai-completions", provider: "selvedge", baseUrl: "", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128_000, maxTokens: 16_000 },
      tools,
      messages: kept?.messages ?? [],
    },
    streamFn: makeStream(api, () => ({ system, tools: agent.state.tools })),
  });

  const chat = makeChat(api.root, { onSend: send, onStop: () => agent.abort() });
  // A note belongs after the message that was last when it came.
  const note = (content) => notes.push({ at: agent.state.messages.length, content });
  const show = (partial) => {
    const all = [];
    agent.state.messages.forEach((message, i) => {
      for (const one of notes) if (one.at === i) all.push({ role: "note", content: one.content });
      all.push(...asChat([message]).filter((one) => one.role !== "system"));
    });
    for (const one of notes) if (one.at >= agent.state.messages.length) all.push({ role: "note", content: one.content });
    chat.show(all, { busy, live: partial ? (asChat([{ ...partial, stopReason: "stop" }])[0]?.content ?? "") : "" });
  };
  const save = () => api.talk.save({ messages: agent.state.messages.slice(-200), notes: notes.slice(-20), busy });

  agent.subscribe((event) => {
    if (event.type === "message_update") show(event.message);
    if (event.type === "message_end" || event.type === "tool_execution_end") {
      show();
      save();
    }
  });

  async function send(text) {
    if (busy) return;
    busy = true;
    steps = 0;
    let changed = false;
    show();
    try {
      await api.begin(text);
      system = prompt({ ...api.about, files: await api.files.all() });
      await agent.prompt(text);
      const last = agent.state.messages.at(-1);
      if (last?.errorMessage) note(last.errorMessage);
    } catch (error) {
      note(error.message);
    }
    try {
      const saved = await api.finish();
      changed = !saved.same;
      if (saved.problem) note(`The app doesn't start like this, so people still get the version before. ${saved.problem}`);
    } catch (error) {
      changed = true;
      note(error.message);
    }
    busy = false;
    save();
    show();
    // A change to the agent's own files starts it again too, because it starts with the page.
    if (changed && !api.about.safe) api.reload();
  }

  if (kept?.busy) note("The last request was cut off when the page closed. Say “carry on” to finish it.");
  if (api.about.notice) note(api.about.notice);
  show();
  const first = api.firstAsk();
  if (first) send(first);
}
