// Each app has the agent among its own files, so what we mend in ours doesn't reach it by itself. When the owner opens an app whose agent is
// still one that we shipped, it gets the newest, as one commit. An agent that the owner changed stays as it is.
import { createHash } from "node:crypto";
import { outcome, unwrap } from "../../core/core.js";
import { blank } from "../../core/templates.js";
import shipped from "./shipped.json";

const hashOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 24),
  isShipped = (path, text) => shipped[path].includes(hashOf(text)),
  agent = Object.keys(blank).filter((path) => path.startsWith("agent/"));

/** The files to replace, or null when there is nothing to do. The agent's files go together, because they rely on each other. A file that
 * the owner deleted stays away, and plugins that they added stay. */
export function newer(files) {
  const old = (path) => path in files && files[path] !== blank[path],
    take = [];
  if (agent.every((path) => !old(path) || isShipped(path, files[path]))) take.push(...agent.filter(old));
  // How apps work is for any agent.
  if (old("AGENTS.md") && isShipped("AGENTS.md", files["AGENTS.md"])) take.push("AGENTS.md");
  return take.length ? Object.fromEntries(take.map((path) => [path, blank[path]])) : null;
}

/** Not while a request is under way, or was cut off: its work would start again from the new version. */
const due = (app) => app.read("about")?.id !== "home" && !app.read("turn") && Boolean(newer(app.files("head")));

const methods = {
  updateAgent(who) {
    return outcome(async () => {
      this.need(who);
      return this.inTurn(async () => {
        if (!due(this)) return { updated: false }; // Another tab was first.
        await this.change(async (repo, head) => {
          const was = await repo.files(head);
          // `undoes` keeps it out of the list of steps, as when an app left the pi agent.
          return { was, files: { ...was, ...newer(was) }, conflicts: [], step: { message: "Update the agent", by: who, undoes: "agent" } };
        });
        return { updated: true };
      });
    });
  },
};

export default {
  app: { "POST /_fabric/api/update-agent": async (visit) => unwrap(await visit.app.updateAgent(await visit.me())) },
  objects: {
    App: {
      methods,
      state({ yours }) {
        return yours && due(this) ? { agentOld: true } : {};
      },
    },
  },
};
