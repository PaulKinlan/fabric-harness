// For tests that use an app without a browser: a site, and an app in it with its owner's cookie.
import assert from "node:assert/strict";
import { after, before } from "node:test";
import { ask, startSite } from "./site.mjs";

/** The site of this test file. */
export let at;
export function useSite(vars = {}) {
  before(async () => (at = await startSite({ vars: { SITE_MODEL: "on", ...vars } })), { timeout: 90_000 });
  after(() => at?.stop());
}

export const NOTES = `export default {
  async fetch(request, { store, user }) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/add") { await store.put("note:" + searchParams.get("id"), searchParams.get("text")); return Response.redirect(new URL("/", request.url), 303); }
    if (pathname === "/remove") { await store.delete("note:" + searchParams.get("id")); return new Response("ok"); }
    if (pathname === "/net") { try { await fetch("https://example.com"); return new Response("reached"); } catch { return new Response("blocked"); } }
    if (pathname === "/seen") return Response.json([...request.headers.keys()]);
    const notes = (await store.list("note:")).map(([key, text]) => key + "=" + text).join(",");
    return new Response("<h1>Notes</h1><p>" + notes + "</p><i>" + (user?.name ?? "nobody") + "</i>", { headers: { "content-type": "text/html" } });
  },
  async share({ store }) { return { notes: (await store.list("note:")).filter(([key]) => key !== "note:secret") }; },
  async seed(data, { store }) { for (const [key, text] of data.notes ?? []) await store.put(key, text); },
};`;
const cookieFrom = (answer) => answer.headers["set-cookie"][0].split(";")[0];
/** Goes into a new app as its owner. */
export async function enter(made) {
  const went = await ask(made.enter);
  assert.equal(went.status, 302, went.text);
  const app = new URL(made.url).origin,
    cookie = cookieFrom(went);
  const api = async (action, body, status = 200) => {
    const answer = await ask(`${app}/_fabric/api/${action}`, { cookie, body });
    assert.equal(answer.status, status, `${action}: ${answer.text}`);
    return answer.json;
  };
  const change = async (message, files) => {
    await api("begin", { message });
    for (const [path, text] of Object.entries(files)) await api("edit", { path, text });
    return api("finish", {});
  };
  return { app, cookie, api, change, page: async (path = "/") => (await ask(app + path, { cookie })).text };
}
/** A new app, with `files` in it. */
export const start = async (files) => {
  const app = await enter((await ask(`${at.site}/_fabric/start`, { body: { harness: "cordis" } })).json);
  if (files) await app.change("Make notes", files);
  return app;
};
