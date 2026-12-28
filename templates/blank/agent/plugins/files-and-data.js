// The tools that change the app's files and its data.
import { asText, makeTools } from "../tools.js";

export function apply(ctx, agent) {
  const heard = (kind, what) => ctx.emit(kind === "file" ? "files/changed" : "data/changed", kind === "file" ? { path: what } : { key: what });
  for (const text of agent.api.notes ?? []) agent.instruct(text);
  for (const tool of [...makeTools(agent.api, heard), ...(agent.api.tools ?? [])]) agent.tool({ ...tool, run: async (args) => asText(await tool.run(args)) });
}
