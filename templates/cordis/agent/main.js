// Loads the plugins, and loads one again when its file changes.
import { Context } from "/_fabric/lib/cordis.js";

export async function start(api) {
  const ctx = new Context(),
    running = new Map(), // path -> { fiber, module }
    tools = new Map(),
    instructions = new Set();
  const agent = {
    api,
    tools,
    instructions,
    messages: api.talk.load()?.messages ?? [],
    say: (note) => (agent.messages.push({ role: "note", content: note }), ctx.emit("talk/changed")),
  };
  // A plugin's own view of the agent, so that what it adds goes away with it.
  const viewFor = (own) => ({
    __proto__: agent,
    tool: (tool) =>
      own.effect(() => {
        const before = tools.get(tool.name);
        tools.set(tool.name, tool);
        return () => {
          if (tools.get(tool.name) !== tool) return;
          if (before) tools.set(tool.name, before);
          else tools.delete(tool.name);
        };
      }),
    instruct: (text) =>
      own.effect(() => {
        const one = { text };
        instructions.add(one);
        return () => instructions.delete(one);
      }),
  });
  const run = async (path, module) => {
    let failed;
    const fiber = ctx.plugin({
      name: path,
      async apply(own) {
        try {
          await module.apply(own, viewFor(own));
        } catch (error) {
          failed = error;
        }
      },
    });
    await fiber;
    if (failed) {
      await fiber.dispose();
      throw failed;
    }
    running.set(path, { fiber, module });
  };
  const load = async (path, coming = api.load(path)) => {
    const module = await coming;
    if (typeof module.apply !== "function") throw new Error(`${path} needs to export apply(ctx, agent)`);
    const before = running.get(path);
    await before?.fiber.dispose();
    running.delete(path);
    try {
      await run(path, module);
    } catch (error) {
      if (before) await run(path, before.module);
      throw error;
    }
  };
  const isPlugin = (path) => /^agent\/plugins\/[^/]+\.js$/.test(path);

  /** Loads what changed since. Gives what went wrong, for the model. */
  agent.refresh = async (paths) => {
    if (api.about.builtIn || !paths.some((path) => path.startsWith("agent/"))) return [];
    const files = await api.files.all(),
      problems = [];
    // A file that plugins import could be behind any of them.
    const all = paths.some((path) => path.startsWith("agent/") && !isPlugin(path));
    for (const path of running.keys())
      if (!(path in files)) {
        await running.get(path).fiber.dispose();
        running.delete(path);
      }
    for (const path of Object.keys(files).filter((path) => isPlugin(path) && (all || paths.includes(path))))
      await load(path).catch((error) => problems.push(`${path} didn't load, so the one before it still runs: ${error.message}`));
    return problems;
  };

  const files = api.about.builtIn ? await (await fetch(`/_fabric/built-in/${api.about.harness}/agent/files.json`)).json() : await api.files.all();
  const problems = [];
  // They come over the network together, and start one after another.
  const coming = Object.keys(files)
    .filter(isPlugin)
    .map((path) => [path, api.load(path)]);
  for (const [, module] of coming) module.catch(() => {}); // Reported below.
  for (const [path, module] of coming) await load(path, module).catch((error) => problems.push(`${path} didn't load: ${error.message}`));
  if (!agent.send) throw new Error(problems[0] ?? "No plugin gives the agent a loop");
  if (api.about.notice) agent.say(api.about.notice);
  for (const one of problems) agent.say(one);
  ctx.emit("talk/changed");
  const first = api.firstAsk();
  if (first) agent.send(first);
}
