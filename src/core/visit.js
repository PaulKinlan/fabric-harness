// One request, and what a feature needs to answer it.
import assets from "../../dist/assets.json";
import pages from "../../dist/pages.json";
import { readJson, Refused, sha256 } from "./core.js";

export const ID = /^[a-z0-9]{16}$/;

export const json = (value, init = {}) => Response.json(value ?? null, { ...init, headers: { "cache-control": "no-store", ...init.headers } });
export const redirect = (to, headers = {}) => new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer", ...headers } });
export const forAnyone = { headers: { "access-control-allow-origin": "*" } };
export const plain = (text, headers) => new Response(text, { headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-cache", ...headers } });

// __Host- keeps an app from setting a cookie for its neighbours. Browsers only take that name over https.
const cookieName = (url) => (url.protocol === "https:" ? "__Host-selvedge" : "selvedge");

// The server's own pages.
export const ownPolicy = (env) =>
  `default-src 'none'; script-src 'self' ${env.ROUTER}; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' ${env.ROUTER}; frame-src ${env.ROUTER}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;

// What brings the bar with the site's places (src/features/places/). The edit page has the menu instead, and needs all of its height.
const BAR = [
  `<link rel="stylesheet" href="/_fabric/page/places/bar.css?v=${assets["page/places/bar.css"] ?? ""}" /><script type="module" src="/_fabric/page/places/bar.js?v=${assets["page/places/bar.js"] ?? ""}"></script></head>`,
  '<nav id="places" aria-label="Site"></nav>',
];
const withBar = (page) => page.replace("</head>", BAR[0]).replace(/<body[^>]*>/, (body) => body + BAR[1]);

export const personOf = (user) => user && { id: user.id, name: user.name };

export class Visit {
  #who;
  #account;
  /** The site that this is a visit to (features.js). */
  site;
  /** The account that pays for the site's model, when it isn't who() that does. */
  payer;
  /** `id` is the app's, and is missing on the main site. */
  constructor(request, env, url, id) {
    this.request = request;
    this.env = env;
    this.url = url;
    this.path = url.pathname;
    this.id = id;
    this.app = id && env.APPS.getByName(id);
    this.accounts = env.ACCOUNTS.getByName("all");
    /** A short id for this request, in its logs and on its error page (worker.js). */
    this.rid = null;
  }
  /** The main site's first page, which is an app too. */
  get homepage() {
    return this.env.HOMEPAGE.getByName("home");
  }
  /** The same request, as one for an app that doesn't keep who is signed in itself. `account` is someone signed in, for what the server runs for them, as a paired agent's tool does. */
  to({ id, app, who, payer, account }) {
    const visit = new Visit(this.request, this.env, this.url, id);
    visit.app = app;
    visit.payer = payer;
    visit.rid = this.rid;
    visit.#who = Promise.resolve(who);
    if (account !== undefined) visit.#account = Promise.resolve(account);
    return visit;
  }
  get sender() {
    return this.request.headers.get("cf-connecting-ip") ?? "local";
  }
  /** What a limit for each visitor is counted by. */
  async visitor() {
    return (await sha256(this.sender)).slice(0, 16);
  }
  body(most) {
    return readJson(this.request, most);
  }
  /** Refuses what another site's page asks. */
  fromHere() {
    if (this.request.headers.get("origin") !== this.url.origin) throw new Refused(403, "Only this site's own pages can do that");
  }

  // --- Who is here ---

  /** The secret in the cookie, which is of this address only. */
  get secret() {
    const name = `${cookieName(this.url)}=`;
    return this.request.headers
      .get("cookie")
      ?.split(/;\s*/)
      .find((part) => part.startsWith(name))
      ?.slice(name.length);
  }
  /** The header that keeps a secret for some days. None for 0 days. */
  cookie(value, days) {
    return { "set-cookie": `${cookieName(this.url)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86_400}${this.url.protocol === "https:" ? "; Secure" : ""}` };
  }
  /** Who is signed in on the main site, or on a site with one app: { id, name, admin }, or null. Read once for this visit. */
  account() {
    if (this.#account) return this.#account;
    if (!this.secret) return Promise.resolve(null);
    return (this.#account = this.accounts.who(this.secret));
  }
  /** Who is asking, in an app: { id, name }, which is all that an app is told, or null. A site with one app has one place to sign in, and otherwise each app keeps its own. */
  who() {
    if (!this.#who && !this.secret) return null;
    return (this.#who ??= this.env.HOME ? this.app.who(this.secret) : this.account().then(personOf));
  }
  async me() {
    return (await this.who())?.id ?? null;
  }

  // --- Addresses and pages ---

  get home() {
    return `${this.url.protocol}//${this.env.HOME}${this.#port}`;
  }
  appAt(id) {
    return `${this.url.protocol}//${id}.${this.env.HOME}${this.#port}`;
  }
  get #port() {
    return this.url.port ? `:${this.url.port}` : "";
  }
  /** A script or style of our own pages, or null when this isn't the address of one. */
  async file() {
    if (!/^(GET|HEAD)$/.test(this.request.method)) return null;
    // Keep the browser's conditional headers, so that an unchanged file is a 304 and needs no body.
    const sending = new Headers();
    for (const name of ["if-none-match", "if-modified-since"]) {
      const value = this.request.headers.get(name);
      if (value) sending.set(name, value);
    }
    const file = await this.env.ASSETS.fetch(new Request(new URL(this.path, this.url), { method: "GET", headers: sending }));
    if (file.status === 304) return new Response(null, { status: 304, headers: { etag: file.headers.get("etag") ?? "", "cache-control": "no-cache" } });
    if (!file.ok) return null;
    const headers = new Headers(file.headers),
      key = this.path.startsWith("/_fabric/") ? this.path.slice("/_fabric/".length) : "",
      immutable = Boolean(assets[key]) && this.url.searchParams.get("v") === assets[key];
    headers.set("cache-control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
    return new Response(file.body, { status: file.status, headers });
  }
  /** One of our own pages: "admin/admin" is src/features/admin/page/admin.html. */
  page(name) {
    return new Response(this.env.HOME && name !== "editor/edit" ? withBar(pages[name]) : pages[name], {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": ownPolicy(this.env),
        "referrer-policy": "strict-origin",
        "x-content-type-options": "nosniff",
        "cache-control": "no-cache, no-transform", // Or Cloudflare may add its own script, which the policy then blocks.
      },
    });
  }
}
