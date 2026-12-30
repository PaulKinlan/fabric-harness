// The main site is at HOME. Each app is at an address of its own under it, so a browser keeps them apart:
//   selvedge.example          the blank page, and signing in
//   <id>.selvedge.example     an app. Its /_fabric/ belongs to the server, and the rest to the app's own code
// Without a HOME, the site is one app, at whatever address it has. Signing in is under its /_fabric/ then.
// What there is under these addresses comes from the features (features.js).
import { features } from "../../dist/features.js";
import { Accounts } from "./accounts.js";
import { App } from "./app.js";
import { Refused, unwrap } from "./core.js";
import { putTogether } from "./features.js";
import { Meter } from "./meter.js";
import { routes } from "./routes.js";
import { appPolicy, serve, TAIL } from "./serve.js";
import { ID, json, Visit } from "./visit.js";
export { Accounts, App, Meter };
export * from "../../dist/objects.js"; // Durable Objects that a feature adds.

const site = putTogether({ core: routes(() => site), ...features }, { Accounts, App, Meter });

export default {
  async fetch(request, env) {
    const url = new URL(request.url),
      started = Date.now(),
      rid = crypto.randomUUID().slice(0, 8);
    let visit;
    const labelled = (response) => {
      try {
        response.headers.set("x-request-id", rid);
      } catch {
        // A response whose headers can't be changed is still a good answer.
      }
      return response;
    };
    try {
      if (!env.HOME) visit = new Visit(request, env, url, "own");
      else if (url.hostname === env.HOME) visit = new Visit(request, env, url);
      else {
        const id = url.hostname.endsWith(`.${env.HOME}`) ? url.hostname.slice(0, -env.HOME.length - 1) : "";
        if (!ID.test(id)) throw new Refused(404, "There is no app here");
        visit = new Visit(request, env, url, id);
      }
      visit.rid = rid;
      return labelled(await (env.HOME && url.hostname === env.HOME ? atHome(visit) : atApp(visit)));
    } catch (error) {
      const where = { rid, app: visit?.id ?? null, path: url.pathname, ms: Date.now() - started };
      if (error instanceof Refused) {
        if (error.status >= 500) console.error(JSON.stringify({ ...where, status: error.status, error: error.message }));
        return labelled(json({ error: error.message, ...error.more }, { status: error.status }));
      }
      console.error(JSON.stringify({ ...where, status: 500, error: String(error?.stack ?? error).slice(0, 1200) }));
      return labelled(json({ error: "Something went wrong here" }, { status: 500 }));
    }
  },
};

async function atHome(visit) {
  const answer = await site.answer(visit);
  if (!answer) throw new Refused(404, "Not found");
  return answer;
}

async function atApp(visit) {
  const { env, path, app } = visit,
    answer = await site.answer(visit);
  if (answer) return answer;
  if (path === "/_fabric" || path.startsWith("/_fabric/")) {
    const file = await visit.file();
    if (!file) throw new Refused(404, "Not found");
    return file;
  }
  const user = await visit.who();
  return serve(visit, app, user, { isOwner: async () => unwrap(await app.state(user?.id ?? null)).owner, policy: appPolicy(env), tail: TAIL });
}
