// Pairs outside agents with someone's account, or with one of their apps. A paired agent then does what the owner can, with the tools in tools.js.
import { Refused, unwrap } from "../../core/core.js";
import { json, redirect } from "../../core/visit.js";
import { aboutPairing } from "./about.js";
import { accounts } from "./accounts.js";
import { app } from "./app.js";
import { mcp } from "./tools.js";
import { addressOf, HOMEPAGE, siteOf } from "./where.js";

const tokenOf = (request) => /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";

// An agent has no session yet, so these only have limits.
async function limited({ env, sender }) {
  const { full } = await env.METER.getByName("pairing").take([
    [sender, 60],
    ["everyone", 10_000],
  ]);
  if (full) throw new Refused(429, "Too many tries at pairing today. Try again tomorrow");
}
function given({ token, agent, person, app }, visit) {
  const at = app ? addressOf(visit, app) : siteOf(visit);
  return {
    token,
    agent,
    person: person.name,
    app,
    mcp: `${at}/_fabric/mcp`,
    how: `Keep the token secret, and send it only to ${app ? at : `${at} and the addresses of its apps`}. Send it as "Authorization: Bearer <token>" to the MCP address${app === HOMEPAGE ? "" : ", or use it as the password for git"}. ${visit.url.origin}/_fabric says more.`,
  };
}

async function register(visit) {
  await limited(visit);
  const { name } = await visit.body(4096),
    { id, agent, until } = unwrap(await visit.accounts.pairAsk(name, visit.id ?? null));
  return json(
    {
      agentId: id,
      name: agent,
      verifyUrl: `${siteOf(visit)}/_fabric/pair?agent=${id}`,
      confirmUrl: `${visit.url.origin}/_fabric/agents/confirm`,
      expiresAt: new Date(until).toISOString(),
      how: "Give verifyUrl to the person you work for. They approve there and get a code to pass back to you. Then POST { agentId, code } to confirmUrl.",
    },
    { status: 201 },
  );
}
async function confirm(visit) {
  await limited(visit);
  const { agentId, code } = await visit.body(4096);
  return given(unwrap(await visit.accounts.pairConfirm(String(agentId), String(code))), visit);
}
async function claim(visit) {
  await limited(visit);
  const { code, name } = await visit.body(4096);
  return given(unwrap(await visit.accounts.pairClaim(String(code), name)), visit);
}
async function tools(visit) {
  const paired = await visit.accounts.pairedAs(tokenOf(visit.request));
  if (!paired) return json({ error: `This needs a paired agent's token. ${visit.url.origin}/_fabric says how to pair` }, { status: 401, headers: { "www-authenticate": 'Bearer realm="Selvedge"' } });
  return mcp(visit, paired);
}

// For a signed-in person, from the site's own pages. A token doesn't work for these, so an agent can't pair another one.
const own = (work) => async (visit) => {
  const answer = await work(visit, visit.request.method === "POST" ? await visit.body(4096) : {});
  if (answer.status === 401) throw new Refused(401, answer.error, { signIn: visit.env.HOME ? "/sign-in" : "/_fabric/sign-in" });
  return unwrap(answer);
};

const asked = own(({ accounts, secret, url }) => accounts.pairAsking(secret, url.searchParams.get("agent"), url.searchParams.get("app")));
async function asking(visit) {
  const answer = await asked(visit);
  return { ...answer, app: answer.app && { ...answer.app, url: addressOf(visit, answer.app.id) } };
}

const forAgents = {
  "POST /_fabric/agents/register": { outside: true, run: register },
  "POST /_fabric/agents/confirm": { outside: true, run: confirm },
  "POST /_fabric/agents/claim": { outside: true, run: claim },
  "POST /_fabric/mcp": { outside: true, run: tools },
};
const page = (visit) => visit.page("pairing/pair"),
  /** From an app with an address of its own to the main site. What comes after the # goes along by itself. */
  toPage = (visit) => (visit.env.HOME ? redirect(`${siteOf(visit)}/_fabric/pair?app=${visit.id}`) : page(visit));
const forPeople = {
  "GET /_fabric/agents": own(({ accounts, secret }) => accounts.pairedOf(secret)),
  "POST /_fabric/agents/revoke": own(({ accounts, secret }, { id }) => accounts.unpair(secret, String(id))),
  "GET /_fabric/agents/asking": asking,
  "POST /_fabric/agents/approve": own(({ accounts, secret }, { id, app }) => accounts.pairApprove(secret, String(id), app ? String(app) : null)),
  "POST /_fabric/agents/also": own(({ accounts, secret }, { id, app }) => accounts.pairAlso(secret, String(id), app ? String(app) : null)),
  "POST /_fabric/agents/code": own(({ accounts, secret }, { app, here, title }) => accounts.pairCode(secret, app ? String(app) : null, here ? String(here) : null, title ? String(title) : null)),
};

export default {
  // People sign in on the main site, so they pair there. On a site with one app, that is the app's address.
  site: { ...forAgents, ...forPeople, "GET /_fabric/pair": page },
  app: { ...forAgents, "GET /_fabric/pair": toPage },
  one: forPeople,
  objects: { Accounts: accounts, App: app },
  about: [{ on: ["app", "site"], in: "sections", place: 40, text: ({ url }) => aboutPairing(url.origin) }],
};
