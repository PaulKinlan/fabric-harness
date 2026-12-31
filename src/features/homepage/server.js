// The main site's first page. It is an app that the admins own together (objects.js), and anyone can copy it. The server adds page/edge.js.
import { Refused, unwrap } from "../../core/core.js";
import { serve } from "../../core/serve.js";
import { ownPolicy, personOf } from "../../core/visit.js";
import { Homepage } from "./objects.js";

// People sign in at this address, so a page here can't have scripts in its HTML.
const policy = (env) => ownPolicy(env).replace("style-src 'self'", "style-src 'self' 'unsafe-inline'; font-src 'self'; media-src 'self'").replace("frame-ancestors 'none'", "frame-ancestors 'self'"),
  TAIL = `<script type="module" src="/_fabric/page/homepage/edge.js"></script>`;

async function page(visit) {
  const user = await visit.account();
  return serve(visit, visit.homepage, personOf(user), { isOwner: () => Boolean(user?.admin), policy: policy(visit.env), tail: TAIL });
}

// What the homepage has of an app's own addresses. People sign in here in another way, and its repository can't be pushed to.
const AGENT = /^\/_fabric\/(edit|files\/.+|attach|attached\/[a-z0-9]+|api\/(state|failures|history|editor(\/(save|discard|publish|begin|finish))?|files|model|begin|edit|try|check|finish|undo|undo-last|data))$/;

const HISTORY = /^\/_fabric\/history(\/|$)/;

/** The files of our own pages and the versions, for everyone, and the agent, for admins. */
async function agent(visit) {
  const file = await visit.file();
  if (file) return file;
  if (HISTORY.test(visit.path)) {
    const user = await visit.account();
    return visit.site.answer(visit.to({ id: "home", app: visit.homepage, who: user?.admin ? { id: Homepage.owner, name: user.name } : null }));
  }
  unwrap(await visit.accounts.mustBeAdmin(visit.secret));
  if (!AGENT.test(visit.path)) throw new Refused(404, "Not found");
  const { id, name } = await visit.account();
  return visit.site.answer(visit.to({ id: "home", app: visit.homepage, who: { id: Homepage.owner, name }, payer: id }));
}

export default { site: { "ANY /*": page, "GET /_fabric/*": agent, "POST /_fabric/*": agent } };
