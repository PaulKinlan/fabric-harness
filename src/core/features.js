// Puts the features together. Each folder in src/features/ has a server.js that gives an object with any of these:
//
//   site      its addresses on the main site, such as { "GET /admin": handler }
//   app       its addresses in an app. They are all under /_fabric/, because the rest belongs to the app's own code
//   one       its addresses on a site with one app, besides those in `app`
//   objects   what it adds to the Durable Objects: { App: { tables, methods, state, on } }, also for Accounts and Meter.
//             `tables` is SQL that can run again and again. In the others, `this` is the object. `on` hears what happens
//             there, such as { passkey({ id, made }) {} }, which signing in tells
//   state     what it adds to the answer of /_fabric/api/state
//   links     where someone who is signed in can go: [{ place, href, text, show: (user) => true or false }]. The first page, the menu and the
//             bar on our own pages show them. With `under`, the address of another one, it is a part of that one, and not on the first page.
//             `short` is its text in the bar, `bar: true` keeps it out of the menu, and `waiting: (visit) => number` counts what waits there
//   before    runs before every request. When it gives a Response, that is the answer
//   gives     lists for another feature, by name, which that one reads with visit.site.given(name): { tools: [...] }
//   names     what it adds to the JSON of /_fabric: [{ on: ["app", "site"], names: (visit, source) => ({ inbox: "/_fabric/inbox" }) }]
//   about     its parts of what /_fabric tells people and agents (about.js)
//
// A handler gets the request as a Visit (visit.js), and gives a Response, or a value that goes out as JSON. A POST has to come from the
// site's own pages. `{ outside: true, run: handler }` lets in other programs too, which send no Origin.
// `ANY` in place of the method takes every one, from anywhere, for what goes on to an app's own code.
// An address that ends in /* takes everything under it.
//
// Two features can't have the same address, table or method. The build stops then.
import { Refused } from "./core.js";
import { json } from "./visit.js";

const SCOPES = ["site", "app", "one"],
  FIELDS = [...SCOPES, "objects", "state", "links", "before", "about", "names", "gives"];

/** Gives the whole site from { name: feature }. `classes` are the Durable Objects, by name, which get their tables and methods here. */
export function putTogether(features, classes) {
  const all = Object.entries(features),
    routes = Object.fromEntries(SCOPES.map((scope) => [scope, new Map()])),
    owners = new Map();
  const claim = (what, name) => {
    if (owners.has(what)) throw new Error(`${name} and ${owners.get(what)} both have ${what}`);
    owners.set(what, name);
  };
  for (const [name, feature] of all) {
    for (const field of Object.keys(feature)) if (!FIELDS.includes(field)) throw new Error(`${name} gives "${field}", which nothing uses`);
    for (const scope of SCOPES)
      for (const [address, given] of Object.entries(feature[scope] ?? {})) {
        const [, method, path] = /^(GET|POST|ANY) (\/\S*)$/.exec(address) ?? [];
        if (!method) throw new Error(`${name}: "${address}" isn't GET, POST or ANY and a path`);
        if (scope !== "site" && !/^\/_fabric(\/|$)/.test(path)) throw new Error(`${name}: ${path} belongs to the app's own code. Put it under /_fabric/`);
        // A site with one app has the addresses of both.
        for (const one of scope === "site" ? ["site"] : ["app", "one"]) claim(`${address} (${one})`, name);
        const at = routes[scope].get(path) ?? {};
        at[method] = typeof given === "function" ? { run: given } : given;
        routes[scope].set(path, at);
      }
    for (const [object, { tables = "", methods = {}, state, on }] of Object.entries(feature.objects ?? {})) {
      const kind = classes[object];
      if (!kind) throw new Error(`${name}: there is no object ${object}`);
      for (const [, table] of tables.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)) claim(`the table ${table} in ${object}`, name);
      if (/CREATE (TABLE|INDEX) (?!IF NOT EXISTS)/.test(tables)) throw new Error(`${name}: its tables in ${object} need IF NOT EXISTS`);
      for (const [method, work] of Object.entries(methods)) {
        if (method in kind.prototype) throw new Error(`${name}: ${object} has a method ${method} already`);
        Object.defineProperty(kind.prototype, method, { value: work, writable: true, configurable: true });
      }
      if (tables) kind.has.tables.push(tables);
      if (state) kind.has.states.push(state);
      if (on) kind.has.listeners.push(on);
    }
  }

  const find = (scopes, path) => {
    for (const exact of [path, path.replace(/\/$/, "")]) for (const scope of scopes) if (routes[scope].has(exact)) return routes[scope].get(exact);
    let best;
    for (const scope of scopes)
      for (const [address, at] of routes[scope])
        if (address.endsWith("/*") && path.startsWith(address.slice(0, -1)) && !(best?.address.length >= address.length)) best = { address, at };
    return best?.at;
  };
  const site = {
    /** The answer to a visit, or undefined when no feature has this address. */
    async answer(visit) {
      const { request, url } = visit;
      visit.site = site;
      for (const [, { before }] of all) {
        const early = await before?.(visit);
        if (early) return early;
      }
      const at = find(visit.app ? (visit.env.HOME ? ["app"] : ["one", "app"]) : ["site"], url.pathname);
      if (!at) return;
      const route = at[request.method === "HEAD" ? "GET" : request.method] ?? at.ANY;
      if (!route) throw new Refused(405, "Not here");
      if (request.method === "POST" && route !== at.ANY && !(route.outside && !request.headers.has("origin"))) visit.fromHere();
      const answer = await route.run(visit);
      return answer instanceof Response ? answer : json(answer);
    },
    given: (name) => all.flatMap(([, feature]) => feature.gives?.[name] ?? []),
    linksFor: (user) =>
      all
        .flatMap(([, feature]) => feature.links ?? [])
        .filter((link) => !link.show || link.show(user))
        .sort((a, b) => a.place - b.place)
        .map(({ place, show, waiting, ...link }) => ({ ...link, ...(waiting && { counts: true }) })),
    /** [href, number] for each place where something can wait. One that doesn't answer is left out. */
    async waitingFor(user, visit) {
      const links = user ? all.flatMap(([, feature]) => feature.links ?? []).filter((link) => link.waiting && (!link.show || link.show(user))) : [];
      const counts = await Promise.allSettled(links.map(async (link) => [link.href, await link.waiting(visit)]));
      return counts.flatMap(({ value, reason }) => (value ? [value] : (console.error("waiting", reason), [])));
    },
    async state(visit, state) {
      const parts = await Promise.all(all.map(([, feature]) => feature.state?.(visit, state)));
      return Object.assign({}, state, ...parts);
    },
    /** What the JSON of /_fabric says is here, for `on`, "app" or "site". */
    names: (on, visit, source) => Object.assign({}, ...all.flatMap(([, feature]) => feature.names ?? []).filter((one) => one.on.includes(on)).map((one) => one.names(visit, source))),
    /** The parts of /_fabric for `on`, "app" or "site", in order. */
    about(on, visit, source) {
      const parts = all.flatMap(([, feature]) => feature.about ?? []).filter((part) => part.on.includes(on));
      return (part) =>
        parts
          .filter((one) => one.in === part)
          .sort((a, b) => a.place - b.place)
          .map((one) => one.text(visit, source));
    },
  };
  return site;
}
