// The main site is at HOME. Each app is at an address of its own under it, so a browser keeps them apart:
//   selvedge.example          the blank page, and signing in
//   <id>.selvedge.example     an app. Its /_fabric/ belongs to the server, and the rest to the app's own code
// Without a HOME, the site is one app, at whatever address it has. Signing in is under its /_fabric/ then.
import cordisFiles from "../../dist/templates/cordis.json";
import homeFiles from "../../dist/templates/home.json";
import piFiles from "../../dist/templates/pi.json";
import pairing, { pairedAs } from "../features/pairing/server.js";
import { admin } from "./admin.js";
import { newId, readBytes, readJson, Refused, unwrap } from "./core.js";
import { UNNAMED } from "./app.js";
import { about, aboutHome } from "./fabric.js";
import { passGit } from "./git.js";
import { askSiteModel, siteModel } from "./model.js";
import { askSite, siteOf } from "./move.js";
import { bringProject, PROJECT } from "./project.js";
export { Accounts, Meter } from "./accounts.js";
export { App } from "./app.js";

const ID = /^[a-z0-9]{16}$/;
const templates = { cordis: cordisFiles, pi: piFiles };
// The main site's first page, as an app: its own app/, and the agent.
const homeApp = { title: "A copy of Selvedge", harness: "cordis", files: { ...Object.fromEntries(Object.entries(cordisFiles).filter(([path]) => !path.startsWith("app/"))), ...homeFiles } };

const json = (value, init = {}) => Response.json(value ?? null, { ...init, headers: { "cache-control": "no-store", ...init.headers } });
const redirect = (to, headers = {}) => new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer", ...headers } });

// __Host- keeps an app from setting a cookie for its neighbours. Browsers only take that name over https.
const cookieName = (url) => (url.protocol === "https:" ? "__Host-selvedge" : "selvedge");
const cookieOf = (request, url) =>
  request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((part) => part.startsWith(`${cookieName(url)}=`))
    ?.slice(cookieName(url).length + 1);
const cookie = (value, url, days) => `${cookieName(url)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86_400}${url.protocol === "https:" ? "; Secure" : ""}`;
const senderOf = (request) => request.headers.get("cf-connecting-ip") ?? "local";

// The server's own pages.
const ownPolicy = (env) =>
  `default-src 'none'; script-src 'self' ${env.ROUTER}; style-src 'self'; img-src 'self' data:; connect-src 'self' ${env.ROUTER}; frame-src ${env.ROUTER}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;
// An app's pages. They load only from the app itself. The router is there for the agent, and brings its own hidden frame.
const appPolicy = (env) =>
  `default-src 'self' 'unsafe-inline' data: blob:; script-src 'self' 'unsafe-inline' data: blob: ${env.ROUTER}; connect-src 'self' data: blob: ${env.ROUTER}; frame-src 'self' blob: data: ${env.ROUTER}; form-action 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (!env.HOME) return await oneApp(request, env, url);
      if (url.hostname === env.HOME) return await home(request, env, url);
      const id = url.hostname.endsWith(`.${env.HOME}`) ? url.hostname.slice(0, -env.HOME.length - 1) : "";
      if (!ID.test(id)) throw new Refused(404, "There is no app here");
      return await atApp(request, env, url, id);
    } catch (error) {
      if (error instanceof Refused) return json({ error: error.message, ...error.more }, { status: error.status });
      console.error(error);
      return json({ error: "Something went wrong here" }, { status: 500 });
    }
  },
};

const appAddress = (url, id, home) => `${url.protocol}//${id}.${home}${url.port ? `:${url.port}` : ""}`;
const homeAddress = (url, env) => `${url.protocol}//${env.HOME}${url.port ? `:${url.port}` : ""}`;

async function ownPage(env, url, name) {
  const page = await env.ASSETS.fetch(new URL(`/${name}`, url));
  return new Response(page.body, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": ownPolicy(env),
      "referrer-policy": "strict-origin",
      "x-content-type-options": "nosniff",
      "cache-control": "no-cache, no-transform", // Or Cloudflare may add its own script, which the policy then blocks.
    },
  });
}

async function makeApp(request, env, url, given) {
  const { full } = await env.METER.getByName("apps").take([
    [senderOf(request), 50],
    ["everyone", 5000],
  ]);
  if (full) throw new Refused(429, "Too many new apps today. Try again tomorrow");
  const id = newId(),
    { ticket, problem } = unwrap(await env.APPS.getByName(id).create(id, given)),
    at = appAddress(url, id, env.HOME);
  await env.ACCOUNTS.getByName("all").madeApp(id, given.harness);
  return { id, url: `${at}/`, enter: `${at}/_fabric/in?ticket=${ticket}`, problem };
}

/** A new blank app, asked for from the first page or a copy of it. */
async function startApp(request, env, url) {
  fromHere(request, url);
  const { harness } = await readJson(request, 1000);
  if (!Object.hasOwn(templates, harness)) throw new Refused(400, "Choose an agent: cordis or pi");
  return json(await makeApp(request, env, url, { harness, title: UNNAMED, files: templates[harness] }));
}
/** A copy of an app, with the files that the asker sent in place of its own. */
async function forkApp(request, env, url, copy, from) {
  // An outside agent has no Origin, and gets nothing here that depends on who it is.
  if (request.headers.has("origin")) fromHere(request, url);
  const given = await readJson(request),
    { files, title, ...rest } = await copy();
  return json(await makeApp(request, env, url, { ...rest, files: given.files ?? files, title: String(given.title ?? title), from }));
}

/** A copy of an app that is on a site of its own. That site has no more addresses to give, so the copy is here. */
async function copyFrom(request, env, url) {
  if (request.headers.has("origin")) fromHere(request, url);
  const { origin, hostname } = siteOf((await readJson(request, 5000)).from, url);
  if (hostname === env.HOME || hostname.endsWith(`.${env.HOME}`)) throw new Refused(400, "That app is on this site. Copy it from its own menu");
  const { files, seed, title, harness, version } = await askSite(`${origin}/_fabric/copy`, undefined, 5_000_000);
  if (!files || !/^[0-9a-f]{40}$/.test(version)) throw new Refused(502, "That site has no app that can be copied");
  return json(await makeApp(request, env, url, { files, seed, title: String(title), harness: harness === "pi" ? "pi" : "cordis", from: origin, base: { url: `${origin}/_fabric/git`, oid: version } }));
}

const fromHere = (request, url) => {
  if (request.headers.get("origin") !== url.origin) throw new Refused(403, "Only this site's own pages can do that");
};

// What a feature gets with a request to one of its own addresses. `id` is the app, or undefined on the main site.
const forFeature = (request, env, url, id) => ({
  ...{ request, env, url, id },
  home: env.HOME ? homeAddress(url, env) : url.origin,
  atApp: (app) => (env.HOME ? appAddress(url, app, env.HOME) : url.origin),
  signIn: env.HOME ? "/sign-in" : "/_fabric/sign-in",
  secret: cookieOf(request, url),
  sender: senderOf(request),
  fromHere: () => fromHere(request, url),
  page: (name) => ownPage(env, url, name),
  newApp(harness, title) {
    if (!Object.hasOwn(templates, harness)) throw new Refused(400, "Choose an agent: cordis or pi");
    return makeApp(request, env, url, { harness, title, files: templates[harness] });
  },
});

// --- The main site ---

async function home(request, env, url) {
  const [what, step, ...more] = url.pathname.split("/").filter(Boolean),
    accounts = env.ACCOUNTS.getByName("all");
  if (what === "_fabric") {
    const feature = pairing.site[`${request.method} ${url.pathname}`];
    if (feature) return feature(forFeature(request, env, url));
    if (url.pathname.startsWith("/_fabric/git/")) return projectGit(request, env, url, url.pathname.slice("/_fabric/git/".length));
    if (request.method === "POST" && url.pathname === "/_fabric/start") return startApp(request, env, url);
    if (request.method === "POST" && url.pathname === "/_fabric/fork") return forkApp(request, env, url, () => homeApp, "home");
    if (request.method === "GET" && url.pathname === "/_fabric/source")
      return json({ id: "home", title: "Selvedge", from: null, files: homeApp.files }, { headers: { "access-control-allow-origin": "*" } });
    if (url.pathname === "/_fabric/copy") {
      if (request.method === "GET") return ownPage(env, url, "copy");
      if (request.method === "POST") return copyFrom(request, env, url);
    }
    if (request.method === "GET" && url.pathname === "/_fabric")
      return new Response(aboutHome(url.origin, homeApp), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-cache" } });
  }
  if (what !== "api") {
    if (request.method !== "GET" && request.method !== "HEAD") throw new Refused(405, "Not here");
    if (!what) return ownPage(env, url, "home");
    if ((what === "sign-in" || what === "admin") && !step) return ownPage(env, url, what);
    return env.ASSETS.fetch(request);
  }
  if (more.length) throw new Refused(404, "Not found");
  const secret = cookieOf(request, url);
  if (step === "me") {
    const user = await accounts.who(secret);
    return json({ user, apps: user ? (await accounts.appsOf(user.id)).map((app) => ({ ...app, url: appAddress(url, app.id, env.HOME) })) : [] });
  }
  if (request.method === "GET" && /^admin(-models)?$/.test(step)) return json(await admin(env, secret, step));
  if (request.method !== "POST") throw new Refused(405, "Not here");
  fromHere(request, url);
  if (/^admin-(code|person|settings)$/.test(step)) return json(await admin(env, secret, step, await readJson(request, 5000)));
  if (step === "sign-out") {
    await accounts.signOut(secret);
    return json({}, { headers: { "set-cookie": cookie("", url, 0) } });
  }
  if (step === "enter") {
    // From here into an app, as someone the app then knows.
    const user = await accounts.who(secret),
      { app, claim } = await readJson(request, 1000);
    if (!user) throw new Refused(401, "Sign in first");
    if (!ID.test(app ?? "")) throw new Refused(404, "There is no app here");
    if (claim && !(await accounts.mayAdd(user.id))) throw new Refused(409, "You can have up to 100 apps");
    const { claimed, title, ticket } = unwrap(await env.APPS.getByName(app).welcome({ id: user.id, name: user.name }, claim)); // The app's code isn't told who is an admin.
    if (claimed) await accounts.addApp(user.id, app, title);
    return json({ url: `${appAddress(url, app, env.HOME)}/_fabric/in?ticket=${ticket}` });
  }
  return signIn(request, url, accounts, step);
}
async function signIn(request, url, accounts, step) {
  const signed = unwrap(await accounts.signIn(step, await readJson(request, 50_000), { origin: url.origin, host: url.hostname }));
  if (!signed.secret) return json(signed);
  return json({ user: signed.user }, { headers: { "set-cookie": cookie(signed.secret, url, 30) } });
}

// --- A site with one app ---

const personOf = (user) => user && { id: user.id, name: user.name }; // All that an app is told.

async function oneApp(request, env, url) {
  const app = env.APPS.getByName("own"),
    { owned, blank } = unwrap(await app.open()),
    path = url.pathname;
  if (path === "/_fabric/sign-in") return ownPage(env, url, "sign-in");
  if (path === "/" && !owned && blank) return redirect("/_fabric/sign-in?setup");
  const step = /^\/_fabric\/account\/([a-z-]+)$/.exec(path)?.[1];
  if (!step) return atApp(request, env, url, "own");
  const accounts = env.ACCOUNTS.getByName("all"),
    secret = cookieOf(request, url);
  if (step === "me") return json({ user: await accounts.who(secret), apps: [] });
  if (request.method !== "POST") throw new Refused(405, "Not here");
  fromHere(request, url);
  if (step !== "setup") return signIn(request, url, accounts, step);
  const user = await accounts.who(secret);
  if (!user) throw new Refused(401, "Sign in first");
  await countSetup(env);
  unwrap(await app.takeOver(personOf(user), (await readJson(request, 1000)).code));
  return json({});
}
async function countSetup(env) {
  if ((await env.METER.getByName("apps").take([["setup", 100]])).full) throw new Refused(429, "Too many tries with a setup code today");
}
/** Who is asking, in an app. A site with one app has one place to sign in, and otherwise each app keeps its own. */
const whoIs = async (request, env, url, app) => (env.HOME ? app.who(cookieOf(request, url)) : personOf(await env.ACCOUNTS.getByName("all").who(cookieOf(request, url))));

// --- An app ---

async function atApp(request, env, url, id) {
  const app = env.APPS.getByName(id);
  if (url.pathname === "/_fabric" || url.pathname.startsWith("/_fabric/")) return fabric(request, env, url, id, app);
  const user = await whoIs(request, env, url, app);
  const got = await app.run(await askedOf(request, url), user);
  if (got.error) {
    const { owner } = unwrap(await app.state(user?.id ?? null));
    const page = `<!doctype html><meta name="viewport" content="width=device-width"><title>This app failed</title><h1>This app failed</h1><p>${escape(owner ? got.error : "Its owner can put this right.")}</p>`;
    return shown(page, { status: got.status, headers: [["content-type", "text/html; charset=utf-8"]] }, env);
  }
  return shown(got.ok.body, got.ok, env);
}
const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt()};`);

async function askedOf(request, url) {
  const headers = [...request.headers].filter(([name]) => !/^(cookie|authorization|cf-.*|x-forwarded-.*|x-real-ip)$/.test(name));
  return { url: url.href, method: request.method, headers, body: /^(GET|HEAD)$/.test(request.method) ? null : (await readBytes(request, 5_000_000)).buffer };
}

const OWN_HEADERS =
  /^(set-cookie|clear-site-data|service-worker-allowed|strict-transport-security|content-security-policy.*|access-control-.*|link|refresh|report-to|reporting-endpoints|nel|document-policy.*|.*-authenticate|alt-svc|content-length|content-encoding|transfer-encoding)$/;
// The agent's script takes a moment to come. Until then, what the app asks of `selvedge` waits for it.
const TAIL = `<script>{let ready;const all=new Promise(yes=>ready=yes);window.selvedge={ready,ask:(...a)=>all.then(s=>s.ask(...a)),undo:()=>all.then(s=>s.undo())}}</script><script type="module" src="/_fabric/agent.js"></script>`;
// The app's answer. A page gets the policy, and at its end the script that brings the agent.
function shown(body, { status, headers }, env) {
  const kept = new Headers(headers.filter(([name]) => !OWN_HEADERS.test(name.toLowerCase())));
  kept.set("content-security-policy", appPolicy(env));
  kept.set("x-content-type-options", "nosniff");
  kept.set("referrer-policy", "same-origin");
  const response = new Response([101, 204, 205, 304].includes(status) ? null : body, { status: status === 101 ? 500 : status, headers: kept });
  if (!/^text\/html/i.test(kept.get("content-type") ?? "")) return response;
  response.headers.append("cache-control", "no-transform"); // As in ownPage.
  return new HTMLRewriter()
    .onDocument({ end: (end) => void end.append(TAIL, { html: true }) })
    .transform(response);
}

const BUILT_IN = /^\/_fabric\/(agent\.js|sign-in\.js|pair\/page\.(?:js|css)|lib\/[a-z]+\.js|built-in\/(?:cordis|pi)\/agent\/[\w./-]+|own\.css|edit\.js|favicon\.svg)$/;

async function fabric(request, env, url, id, app) {
  const path = url.pathname,
    get = request.method === "GET" || request.method === "HEAD";
  const feature = pairing[env.HOME ? "app" : "site"][`${request.method} ${path}`];
  if (feature) return feature(forFeature(request, env, url, id));
  if (path.startsWith("/_fabric/git")) return git(request, env, url, id, app, path.slice("/_fabric/git/".length));
  if (get) {
    if (path === "/_fabric") {
      const source = unwrap(await app.source());
      return new Response(about(url.origin, source, env.HOME ? null : env.COPIES_AT), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-cache" } });
    }
    if (path === "/_fabric/in") {
      const secret = unwrap(await app.enter(url.searchParams.get("ticket") ?? ""));
      return redirect(url.searchParams.get("to") === "edit" ? "/_fabric/edit" : "/", { "set-cookie": cookie(secret, url, 30) });
    }
    if (path === "/_fabric/source") return json(unwrap(await app.source()), { headers: { "access-control-allow-origin": "*" } });
    if (path === "/_fabric/copy") {
      const { files, seed, title, harness, base } = unwrap(await app.copy());
      return json({ files, seed, title, harness, version: base.oid }, { headers: { "access-control-allow-origin": "*" } });
    }
    if (path === "/_fabric/edit") return ownPage(env, url, "edit");
    if (BUILT_IN.test(path)) {
      const file = await env.ASSETS.fetch(new URL(path, url));
      const headers = new Headers(file.headers);
      headers.set("cache-control", "no-cache");
      return new Response(file.body, { status: file.status, headers });
    }
  }
  // Another site asks this, with a move code.
  if (path === "/_fabric/move" && request.method === "POST") return json(unwrap(await app.leave(await readJson(request, 10_000))));
  const who = await whoIs(request, env, url, app),
    me = who?.id ?? null;

  // The agent's own files, as modules. The number in the address changes when they do.
  const own = /^\/_fabric\/files\/\w+\/(.+)$/.exec(path)?.[1];
  if (own && get) {
    const files = unwrap(await app.work(me)),
      text = files[decodeURIComponent(own)];
    if (text === undefined) throw new Refused(404, `There is no ${own}`);
    const type = { js: "text/javascript", css: "text/css", json: "application/json" }[own.split(".").pop()] ?? "text/plain";
    return new Response(text, { headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }

  if (!env.HOME && request.method === "POST" && (path === "/_fabric/start" || path === "/_fabric/fork"))
    throw new Refused(409, `This site holds one app.${env.COPIES_AT ? ` Others can be made at ${env.COPIES_AT}` : ""}`);
  if (path === "/_fabric/start" && request.method === "POST") return startApp(request, env, url);
  if (path === "/_fabric/fork" && request.method === "POST") return forkApp(request, env, url, async () => unwrap(await app.copy()), id);

  const action = /^\/_fabric\/api\/([a-z-]+)$/.exec(path)?.[1];
  if (!action) throw new Refused(404, "Not found");
  if (action === "state") {
    const state = unwrap(await app.state(me));
    const places = env.HOME
      ? { signIn: `${homeAddress(url, env)}/sign-in?app=${id}` }
      : { signIn: "/_fabric/sign-in", one: true, owned: unwrap(await app.open()).owned, copyAt: env.COPIES_AT ? `${env.COPIES_AT}/_fabric/copy?from=${encodeURIComponent(url.origin)}` : null };
    return json({ ...state, ...places, user: who, router: env.ROUTER, siteModel: !state.from && (await siteModel(env)) });
  }
  if (action === "history") return json(unwrap(await app.history(me)));
  if (action === "files") return json(unwrap(await app.work(me)));
  if (request.method !== "POST") throw new Refused(405, "Not here");
  fromHere(request, url);
  if (action === "model") {
    // The site pays for new apps. Whoever makes a copy brings an account of their own.
    if (unwrap(await app.state(me)).from) throw new Refused(403, "A copy doesn't use this site's account. Connect your own");
    return askSiteModel(env, request, await readJson(request), { person: me?.startsWith("draft-") ? "" : (me ?? ""), app: id });
  }
  if (action === "undo-last") return json(unwrap(await app.undoLast(me)));
  const body = await readJson(request);
  if (action === "move-code") return json({ code: `${url.origin}/_fabric/move#${unwrap(await app.moveCode(me))}` });
  if (action === "bring" && !env.HOME) {
    if (body.setup !== undefined) await countSetup(env);
    return json(unwrap(await app.arrive({ who: me, setup: body.setup, code: body.code }, url.href)));
  }
  if (action === "begin") return json(unwrap(await app.begin(me, body.message)));
  if (action === "edit") return json(unwrap(await app.edit(me, { path: String(body.path), text: body.text === null ? null : String(body.text) })));
  if (action === "finish") return json(unwrap(await app.finish(me)));
  if (action === "undo") return json(unwrap(await app.undo(me, Number(body.step))));
  if (action === "data") return json(unwrap(await app.data(me, body)));
  if (action === "git-key") return json({ key: unwrap(await app.newKey(me)), url: `${url.origin}/_fabric/git` });
  if (action === "claim") return json({ url: `${homeAddress(url, env)}/sign-in?app=${id}#claim=${unwrap(await app.claimCode(me))}` });
  if (action === "sign-out") {
    await (env.HOME ? app : env.ACCOUNTS.getByName("all")).signOut(cookieOf(request, url) ?? "");
    return json({}, { headers: { "set-cookie": cookie("", url, 0) } });
  }
  if (action === "try") {
    if (!who) throw new Refused(401, "Sign in first");
    const to = new URL(String(body.path ?? "/"), url),
      method = String(body.method ?? "GET").toUpperCase();
    if (to.origin !== url.origin || to.pathname.startsWith("/_fabric")) throw new Refused(400, "That address isn't the app's");
    if (!/^(GET|HEAD|POST|PUT|PATCH|DELETE)$/.test(method)) throw new Refused(400, "That method can't be used");
    const got = unwrap(
      await app.tryOut(who, { url: to.href, method, headers: body.type ? [["content-type", String(body.type)]] : [], body: body.body ? new TextEncoder().encode(String(body.body)).buffer : null }),
    );
    const header = (name) => got.headers.find(([one]) => one === name)?.[1] ?? null;
    return json({ status: got.status, type: header("content-type"), location: header("location"), text: new TextDecoder().decode(got.body).slice(0, 20_000) });
  }
  throw new Refused(404, "Not found");
}

/** Selvedge's own repository. Anyone can clone it, and nobody can push here. */
async function projectGit(request, env, url, path) {
  if (path === "git-receive-pack" || url.searchParams.get("service") === "git-receive-pack") throw new Refused(403, "This repository can be cloned, and not pushed to");
  if (!["info/refs", "git-upload-pack"].includes(path)) throw new Refused(404, "Not found");
  if (path === "info/refs") await bringProject(env);
  return (await passGit(env, PROJECT, path, request)).response;
}

async function git(request, env, url, id, app, path) {
  if (!["info/refs", "git-upload-pack", "git-receive-pack"].includes(path)) throw new Refused(404, "Not found");
  const writes = path === "git-receive-pack" || url.searchParams.get("service") === "git-receive-pack",
    given = /^Basic (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  let key = null;
  try {
    key = given ? atob(given).split(":").slice(1).join(":") : null;
  } catch {
    // Not a password.
  }
  if (Number(request.headers.get("content-length")) > 20_000_000) throw new Refused(413, "That is too large");
  const paired = await pairedAs(env, key);
  return app.git(key, writes, path, request, paired && (!paired.app || paired.app === id) ? paired : null);
}
