// The addresses of the core: what an app is made of, and how its owner's agent changes it. It has the same shape as a feature.
import { writeAbout } from "./about.js";
import { Refused, unwrap } from "./core.js";
import { forAnyone, json, plain, redirect } from "./visit.js";

const PROTOCOL = "https://fabric.stevekrouse.com/protocol";
// Where a ticket can lead, besides the app itself.
const ENTRANCES = new Map([["edit", "/_fabric/edit"], ["history", "/_fabric/history"], ["pair", "/_fabric/pair"]]);
const TYPES = { js: "text/javascript", css: "text/css", json: "application/json" };

/** /_fabric, in words, or in JSON for a program that asks for it: https://fabric.stevekrouse.com/protocol */
function about(visit, source, site, on) {
  const help = writeAbout(visit, source, site.about(on, visit, source)),
    headers = { ...forAnyone.headers, vary: "accept" };
  if (!/\bapplication\/json\b/i.test(visit.request.headers.get("accept") ?? "")) return plain(help, headers);
  return json({ app: `${visit.url.origin}/`, version: source.version, protocol: PROTOCOL, ...site.names(on, visit, source), help }, { headers });
}

/** `site` gives the whole site, once it is put together. */
export const routes = (site) => ({
  site: {
    async "GET /api/me"(visit) {
      const user = await visit.account();
      return { user, links: user ? site().linksFor(user).filter((link) => !link.under) : [], apps: user ? (await visit.accounts.appsOf(user.id)).map((app) => ({ ...app, url: visit.appAt(app.id) })) : [] };
    },
    async "GET /_fabric"(visit) {
      const source = unwrap(await visit.homepage.source());
      return about(visit, source, site(), "site");
    },
    "GET /_fabric/source": async ({ homepage }) => json(unwrap(await homepage.source()), forAnyone),
    async "ANY /api/*"() {
      throw new Refused(404, "Not found");
    },
  },
  app: {
    async "GET /_fabric"(visit) {
      const source = unwrap(await visit.app.source());
      return about(visit, source, site(), "app");
    },
    "GET /_fabric/source": async ({ app }) => json(unwrap(await app.source()), forAnyone),
    /** Lets one browser in, with a ticket. */
    async "GET /_fabric/in"(visit) {
      const secret = unwrap(await visit.app.enter(visit.url.searchParams.get("ticket") ?? ""));
      return redirect(ENTRANCES.get(visit.url.searchParams.get("to")) ?? "/", visit.cookie(secret, 30));
    },
    /** The agent's own files, as modules. The number in the address changes when they do. */
    async "GET /_fabric/files/*"(visit) {
      const path = /^\/_fabric\/files\/\w+\/(.+)$/.exec(visit.path)?.[1];
      if (!path) throw new Refused(404, "Not found");
      const text = unwrap(await visit.app.work(await visit.me()))[decodeURIComponent(path)];
      if (text === undefined) throw new Refused(404, `There is no ${path}`);
      const type = TYPES[path.split(".").pop()] ?? "text/plain";
      return new Response(text, { headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    },

    async "GET /_fabric/api/state"(visit) {
      const state = unwrap(await visit.app.state(await visit.me()));
      return site().state(visit, { ...state, user: await visit.who(), router: visit.env.ROUTER });
    },
    "GET /_fabric/api/history": async (visit) => unwrap(await visit.app.history(await visit.me())),
    "GET /_fabric/api/failures": async (visit) => unwrap(await visit.app.failures(await visit.me())),
    "GET /_fabric/api/files": async (visit) => unwrap(await visit.app.work(await visit.me())),
    "POST /_fabric/api/begin": async (visit) => unwrap(await visit.app.begin(await visit.me(), (await visit.body()).message)),
    async "POST /_fabric/api/edit"(visit) {
      const { path, text } = await visit.body();
      return unwrap(await visit.app.edit(await visit.me(), { path: String(path), text: text === null ? null : String(text) }));
    },
    "POST /_fabric/api/check": async (visit) => unwrap(await visit.app.checkWork(await visit.me())),
    "POST /_fabric/api/finish": async (visit) => unwrap(await visit.app.finish(await visit.me())),
    "POST /_fabric/api/undo": async (visit) => unwrap(await visit.app.undo(await visit.me(), Number((await visit.body()).step))),
    "POST /_fabric/api/undo-last": async (visit) => unwrap(await visit.app.undoLast(await visit.me())),
    "POST /_fabric/api/data": async (visit) => unwrap(await visit.app.data(await visit.me(), await visit.body())),
    async "POST /_fabric/api/fault"(visit) {
      const { path, message } = await visit.body(4000);
      return unwrap(await visit.app.recordFault(String(path ?? "/"), String(message ?? "")));
    },
    async "POST /_fabric/api/try"(visit) {
      const { url } = visit,
        body = await visit.body(),
        who = await visit.who();
      if (!who) throw new Refused(401, "Sign in first");
      const to = new URL(String(body.path ?? "/"), url),
        method = String(body.method ?? "GET").toUpperCase();
      if (to.origin !== url.origin || to.pathname.startsWith("/_fabric")) throw new Refused(400, "That address isn't the app's");
      if (!/^(GET|HEAD|POST|PUT|PATCH|DELETE)$/.test(method)) throw new Refused(400, "That method can't be used");
      const got = unwrap(
        await visit.app.tryOut(who, { url: to.href, method, headers: body.type ? [["content-type", String(body.type)]] : [], body: body.body ? new TextEncoder().encode(String(body.body)).buffer : null }),
      );
      const header = (name) => got.headers.find(([one]) => one === name)?.[1] ?? null;
      return { status: got.status, type: header("content-type"), location: header("location"), text: new TextDecoder().decode(got.body).slice(0, 20_000) };
    },
    async "POST /_fabric/api/sign-out"(visit) {
      await (visit.env.HOME ? visit.app : visit.accounts).signOut(visit.secret ?? "");
      return json({}, { headers: visit.cookie("", 0) });
    },
  },
});
