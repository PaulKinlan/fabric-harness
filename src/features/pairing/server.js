// Pairs outside agents with someone's account, or with one of their apps. A paired agent then does what the owner can, with the tools in tools.js.
import { readJson, Refused, unwrap } from "../../server/core.js";
import { json, mcp } from "./tools.js";

const all = (env) => env.ACCOUNTS.getByName("all");
const tokenOf = (request) => /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];

/** Who a request with a token acts for, or null. `git` puts the token where a password goes. */
export const pairedAs = (env, token) => (token?.startsWith("selvedge_agent_") ? all(env).pairedAs(token) : null);

// An agent has no session yet, so these only have limits.
async function limited({ env, sender }) {
  const { full } = await env.METER.getByName("pairing").take([
    [sender, 60],
    ["everyone", 10_000],
  ]);
  if (full) throw new Refused(429, "Too many tries at pairing today. Try again tomorrow");
}
const given = (token, { agent, person, app }, { url, home, atApp }) =>
  json({
    token,
    agent,
    person: person.name,
    app,
    mcp: `${app ? atApp(app) : home}/_fabric/mcp`,
    how: `Keep the token secret, and send it only to ${app ? atApp(app) : `${home} and the addresses of its apps`}. Send it as "Authorization: Bearer <token>" to the MCP address, or use it as the password for git. ${url.origin}/_fabric says more.`,
  });

async function register(ctx) {
  await limited(ctx);
  const { name } = await readJson(ctx.request, 4096),
    { id, agent, until } = unwrap(await all(ctx.env).pairAsk(name, ctx.id ?? null));
  return json(
    {
      agentId: id,
      name: agent,
      verifyUrl: `${ctx.home}/_fabric/pair?agent=${id}`,
      confirmUrl: `${ctx.url.origin}/_fabric/agents/confirm`,
      expiresAt: new Date(until).toISOString(),
      how: "Give verifyUrl to the person you work for. They approve there and get a code to pass back to you. Then POST { agentId, code } to confirmUrl.",
    },
    { status: 201 },
  );
}
async function confirm(ctx) {
  await limited(ctx);
  const { agentId, code } = await readJson(ctx.request, 4096),
    { token, ...paired } = unwrap(await all(ctx.env).pairConfirm(String(agentId), String(code)));
  return given(token, paired, ctx);
}
async function claim(ctx) {
  await limited(ctx);
  const { code, name } = await readJson(ctx.request, 4096),
    { token, ...paired } = unwrap(await all(ctx.env).pairClaim(String(code), name));
  return given(token, paired, ctx);
}

// For a signed-in person, from the site's own pages. A token doesn't work for these, so an agent can't pair another one.
const own = (work) => async (ctx) => {
  if (ctx.request.method === "POST") ctx.fromHere();
  const answer = await work(all(ctx.env), ctx, ctx.request.method === "POST" ? await readJson(ctx.request, 4096) : {});
  if (answer.status === 401) throw new Refused(401, answer.error, { signIn: ctx.signIn });
  return json(unwrap(answer));
};
const list = own((people, { secret }) => people.pairedOf(secret));
const revoke = own((people, { secret }, { id }) => people.unpair(secret, String(id)));
const asking = own((people, { secret, url }) => people.pairAsking(secret, url.searchParams.get("agent"), url.searchParams.get("app")));
const approve = own((people, { secret }, { id, app }) => people.pairApprove(secret, String(id), app ? String(app) : null));
const code = own((people, { secret }, { app }) => people.pairCode(secret, app ? String(app) : null));

async function tools(ctx) {
  const paired = await pairedAs(ctx.env, tokenOf(ctx.request));
  if (!paired) return json({ error: `This needs a paired agent's token. ${ctx.url.origin}/_fabric says how to pair` }, { status: 401, headers: { "www-authenticate": 'Bearer realm="Selvedge"' } });
  return mcp(ctx, paired);
}

const forAgents = {
  "POST /_fabric/agents/register": register,
  "POST /_fabric/agents/confirm": confirm,
  "POST /_fabric/agents/claim": claim,
  "POST /_fabric/mcp": tools,
  "GET /_fabric/mcp": () => new Response(null, { status: 405, headers: { allow: "POST" } }),
};
const forPeople = {
  "GET /_fabric/pair": (ctx) => ctx.page("_fabric/pair/page"),
  "GET /_fabric/agents": list,
  "POST /_fabric/agents/revoke": revoke,
  "GET /_fabric/agents/asking": asking,
  "POST /_fabric/agents/approve": approve,
  "POST /_fabric/agents/code": code,
};
// `site` is where people sign in, and `app` an app at an address of its own. A site with one app is both.
export default { site: { ...forAgents, ...forPeople }, app: forAgents };
