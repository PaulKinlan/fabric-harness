// People with passkeys and saved apps, and agents that are paired with them, for the tests. They need useBrowser() (browser.mjs).
import assert from "node:assert/strict";
import { at, person as visitor } from "./browser.mjs";
import { ask } from "./site.mjs";

export const APP = `export default {
  async fetch(request, { store, user }) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/add") { await store.put("note:" + searchParams.get("id"), searchParams.get("text")); return new Response("ok"); }
    if (pathname === "/seen") return Response.json([...request.headers.keys()]);
    return new Response("<h1>Notes</h1><p>" + (await store.list("note:")).map(([key, text]) => key + "=" + text).join(",") + "</p>", { headers: { "content-type": "text/html" } });
  },
};`;
export const write = (text) => [{ path: "app/index.js", new: text }];

export async function person(name) {
  const { page, passkeys, context } = await visitor(),
    problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await passkeys();
  const signUp = async () => {
    await page.getByLabel("New here? Your name").fill(name);
    await page.getByRole("button", { name: "Make a passkey" }).click();
  };
  // Asks from the main site's page, so with its cookie and origin.
  const call = async (path, body) => {
    if (!page.url().startsWith(`${at.site}/`)) await page.goto(`${at.site}/`);
    return page.evaluate(
      async ([path, body]) => {
        const response = await fetch(path, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json() };
      },
      [path, body],
    );
  };
  return { page, problems, signUp, call };
}
/** Someone with a saved app. */
export async function owner(name) {
  const me = await person(name),
    made = (await ask(`${at.site}/_fabric/start`, { body: { harness: "cordis" } })).json;
  await me.page.goto(made.enter);
  const url = new URL(made.url).origin,
    claim = await me.page.evaluate(async () => (await (await fetch("/_fabric/api/claim", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json()).url);
  await me.page.goto(claim);
  await me.signUp();
  await me.page.waitForURL(`${url}/**`);
  return { ...me, app: url, id: made.id };
}
/** Pairs by a code that the person makes. */
export async function pair({ call }, app, name = "Tester") {
  const { body } = await call("/_fabric/agents/code", { app }),
    answer = await ask(`${at.site}/_fabric/agents/claim`, { body: { code: body.code, name } });
  assert.equal(answer.status, 200, answer.text);
  return answer.json.token;
}
export const rpc = (site, token, method, params) => ask(`${site}/_fabric/mcp`, { body: { jsonrpc: "2.0", id: 1, method, params }, headers: { authorization: `Bearer ${token}` } });
export const agentAt = (site, token) => async (name, given = {}, refused = false) => {
  const answer = await rpc(site, token, "tools/call", { name, arguments: given });
  assert.equal(answer.status, 200, answer.text);
  const { result } = answer.json;
  assert.equal(result.isError, refused, `${name}: ${result.content[0].text}`);
  return refused ? result.content[0].text : JSON.parse(result.content[0].text);
};
