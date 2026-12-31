// Runs an app's code. It gets no network, no secrets and no bindings: only a `store` that writes to the log.
import { RpcTarget } from "cloudflare:workers";
import { DataLog, MemoryBackend } from "./shared/datalog.js";
import { sha256, within } from "./core.js";

const START = `
import { WorkerEntrypoint } from "cloudflare:workers";
import app from "./app/index.js";
const storeOf = (far) => ({ get: (key) => far.get(key), put: (key, value) => far.put(key, value), delete: (key) => far.delete(key), list: (prefix) => far.list(prefix) });
export class Run extends WorkerEntrypoint {
  async fetchApp({ url, method, headers, body }, user, store, mine) {
    const request = new Request(url, { method, headers, body: method === "GET" || method === "HEAD" ? undefined : body });
    const answer = await app.fetch(request, { store: storeOf(store), mine: mine && storeOf(mine), user });
    if (!(answer instanceof Response)) throw new Error("fetch() in app/index.js has to return a Response");
    return { status: answer.status, headers: [...answer.headers], body: await answer.arrayBuffer() };
  }
  async share(store) { return (await app.share?.({ store: storeOf(store) })) ?? {}; }
  async seed(data, store) { await app.seed?.(data, { store: storeOf(store) }); }
}
export default { fetch: () => new Response(null, { status: 404 }) };
`;

export class Store extends RpcTarget {
  #log;
  #scope;
  #by;
  constructor(log, scope, by) {
    super();
    this.#log = log;
    this.#scope = scope;
    this.#by = by;
  }
  get(key) {
    return this.#log.get(this.#scope, key);
  }
  put(key, value) {
    this.#log.put(this.#scope, key, value, this.#by);
  }
  delete(key) {
    this.#log.delete(this.#scope, key, this.#by);
  }
  list(prefix) {
    return this.#log.list(this.#scope, prefix);
  }
}

export async function load(env, files) {
  const modules = { "__start.js": { js: START } };
  for (const [path, text] of Object.entries(files)) if (path.startsWith("app/")) modules[path] = path.endsWith(".js") ? { js: text } : { text };
  if (!modules["app/index.js"]) throw new Error("There is no app/index.js");
  const name = await sha256(JSON.stringify(modules));
  return env.LOADER.get(name, () => ({
    compatibilityDate: "2026-10-01",
    mainModule: "__start.js",
    modules,
    env: {},
    globalOutbound: null,
    limits: { cpuMs: 200, subRequests: 200 },
  })).getEntrypoint("Run");
}

// A script for the browser that app/index.js imports fails in one of these ways, and the error alone doesn't say what to do about it.
const FOR_BROWSER = /requested module '[^']*\.js' does not provide an export named|\b(?:document|window|localStorage|navigator\.\w+) is not defined/;
const HINT =
  "\nEvery .js file in app/ runs on the server, as a module. If this one is a script for the browser, give it a name that doesn't end in .js, such as app/client.txt. Then import it as text, and answer its address with the content type text/javascript.";
/** What went wrong, with what to do about it when that is known. */
export const explain = (error) => {
  const message = String(error?.message ?? error);
  return FOR_BROWSER.test(message) && !message.includes(HINT) ? message.slice(0, 240) + HINT : message;
};

export async function runApp(env, files, log, asked, user, by) {
  const app = await load(env, files);
  const answer = await within(10_000, app.fetchApp(asked, user, new Store(log, "", by), user ? new Store(log, `user:${user.id}`, by) : null), "The app took too long");
  if (answer.body.byteLength > 5_000_000) throw new Error("The app's answer is too large");
  return answer;
}

/** Why these files can't go live, or null. The app is asked for its first page, with a copy of its data that is then thrown away. */
export async function whyNot(env, files, entries) {
  try {
    const log = new DataLog(new MemoryBackend());
    for (const [key, value] of entries) log.db.set("", key, value);
    const { status } = await runApp(env, files, log, { url: "https://app.invalid/", method: "GET", headers: [] }, null, {});
    return status >= 500 ? `The app answered ${status} for its first page` : null;
  } catch (error) {
    return explain(error).slice(0, 600);
  }
}
