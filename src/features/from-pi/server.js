// Apps made with the pi agent, which new apps could choose until 28 December 2026. When its owner opens one, it gets the agent that all
// apps have now, as one commit. The browser asks for that (src/core/edge/agent.js), and turns the kept talk into the new shape.
import { outcome, unwrap } from "../../core/core.js";
import { blank } from "../../core/templates.js";

const PI = "/_fabric/lib/pi.js", // Its loop, which the server doesn't have any more.
  ITS_OWN = ["agent/main.js", "agent/model.js", "agent/README.md"];
const agent = Object.fromEntries(Object.entries(blank).filter(([path]) => path.startsWith("agent/")));

/** Both agents had the same chat, tools and prompt, so those stay as the owner has them. */
const withoutPi = (files) => ({ ...agent, ...Object.fromEntries(Object.entries(files).filter(([path]) => !ITS_OWN.includes(path))) });

function onPi(app) {
  return Boolean(app.sql.exec("SELECT text FROM files WHERE which = 'head' AND path = 'agent/main.js'").toArray()[0]?.text.includes(PI));
}

const methods = {
  leavePi(who) {
    return outcome(async () => {
      this.need(who);
      return this.inTurn(async () => {
        if (!onPi(this)) return {}; // Another tab was first.
        await this.change(async (repo, head) => {
          const was = await repo.files(head);
          // `undoes` keeps it out of the list of steps. Undoing it would bring back an agent that can't start.
          return { was, files: withoutPi(was), conflicts: [], step: { message: "Change to the DeepSeek agent", by: who, undoes: "agent" } };
        });
        return {};
      });
    });
  },
};

export default {
  app: { "POST /_fabric/api/leave-pi": async (visit) => unwrap(await visit.app.leavePi(await visit.me())) },
  objects: {
    App: {
      methods,
      state({ yours }) {
        return yours && onPi(this) ? { onPi: true } : {};
      },
    },
  },
};
