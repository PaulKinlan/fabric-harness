// New apps: a blank one, a fork of an app, and a copy of an app that is on a site of its own.
import { UNNAMED } from "../../core/app.js";
import { newId, outcome, Refused, unwrap, within } from "../../core/core.js";
import { askSite, siteOf } from "../../core/other-site.js";
import { load, Store } from "../../core/run.js";
import { MOST_BODY } from "../../core/shared/attached.js";
import { blank } from "../../core/templates.js";
import { forAnyone, ID, json, plain } from "../../core/visit.js";

const MOST = MOST_BODY + 2_500_000; // Attached files, and an app's own.
/** Who may make a new app, and how many a day, until an admin changes it. `who` is "anyone", "account" (a passkey), "approved" (verified email and admin approval) or "nobody". */
const NEW_APPS = { each: 50, all: 5000, who: "approved" },
  LIMITS = { each: 100_000, all: 1_000_000 },
  WHO = ["anyone", "account", "approved", "nobody"],
  SIGNED_IN = "Make an account with a passkey to make an app, or sign in first",
  NEED_APPROVED = "You need an approved account to make an app. Create a passkey and verify your email to request access",
  NOT_APPROVED = "Your account doesn't have access yet. Verify your email and wait for an admin to approve it";

/** Refuses when new apps are off, or when they need an account/approval and the visitor lacks it. Gives what was read, for makeApp, so that one request reads it once. */
async function allowed(visit, back = "") {
  const settings = await visit.env.METER.getByName("all").newApps(),
    user = await visit.account();
  if (settings.who === "nobody" || settings.each === 0 || settings.all === 0) throw new Refused(403, "New apps are turned off for now. Try again another day");
  if ((settings.who === "account" || settings.who === "approved") && !user)
    throw new Refused(401, settings.who === "approved" ? NEED_APPROVED : SIGNED_IN, { signIn: `${visit.home}/sign-in${back ? `?back=${encodeURIComponent(back)}` : ""}` });
  if (settings.who === "approved" && !(await visit.accounts.hasAccess(user.id)))
    throw new Refused(403, NOT_APPROVED, { requestAccess: `${visit.home}/_fabric/access` });
  return { settings, user };
}
/** `attached` are files for the agent (src/features/attachments), which go with the first request. `back` is where signing in comes back to. `ok` is what `allowed` already gave for this request. */
async function makeApp(visit, given, attached, back = "", ok) {
  const { env } = visit,
    { settings, user } = ok ?? (await allowed(visit, back));
  // Someone with an account is counted by it, and anyone else by their address, hashed as elsewhere.
  const { full } = await env.METER.getByName("apps").take([
    [user ? `acct:${user.id}` : `ip:${await visit.visitor()}`, settings.each],
    ["everyone", settings.all],
  ]);
  if (full) throw new Refused(429, "Too many new apps today. Try again tomorrow");
  const id = newId(),
    { ticket, problem } = unwrap(await env.APPS.getByName(id).create(id, given)),
    at = visit.appAt(id);
  await visit.accounts.madeApp(id);
  const files = attached?.length ? unwrap(await env.APPS.getByName(id).attach(`draft-${id}`, attached)) : [];
  return { id, url: `${at}/`, enter: `${at}/_fabric/in?ticket=${ticket}`, problem, attached: files };
}

/** A new blank app, asked for from the first page or a copy of it. */
async function start(visit) {
  oneOnly(visit);
  const ok = await allowed(visit),
    { title = UNNAMED, attached } = await visit.body(MOST),
    made = await makeApp(visit, { title: String(title), files: blank }, attached, "", ok);
  if (ok.user) await visit.env.APPS.getByName(made.id).startedBy(ok.user.id); // For the count of free questions.
  return made;
}
/** A copy of an app, with the files that the asker sent in place of its own. `back` says where signing in comes back to. */
const fork = (from, copy, back) => ({
  outside: true, // It gets nothing here that depends on who it is.
  async run(visit) {
    oneOnly(visit);
    const go = back?.(visit) ?? "",
      ok = await allowed(visit, go),
      given = await visit.body(MOST),
      { files, title, ...rest } = await copy(visit);
    return makeApp(visit, { ...rest, files: given.files ?? files, title: String(given.title ?? title), from: from(visit) }, given.attached, go, ok);
  },
});
/** A copy of an app that is on a site of its own, or of one on this site whose page sent the person here to sign in first. */
async function copyFrom(visit) {
  const { env, url } = visit,
    body = await visit.body(5000);
  if (body.app !== undefined) {
    // An app on this site, after signing in at the page that makes a copy.
    const id = String(body.app);
    if (!ID.test(id)) throw new Refused(404, "There is no app here");
    const back = `/_fabric/copy?app=${id}`,
      ok = await allowed(visit, back),
      { files, title, ...rest } = unwrap(await env.APPS.getByName(id).copy());
    return makeApp(visit, { ...rest, files, title: String(title), from: id }, undefined, back, ok);
  }
  const { origin, hostname } = siteOf(body.from, url);
  if (hostname === env.HOME || hostname.endsWith(`.${env.HOME}`)) throw new Refused(400, "That app is on this site. Copy it from its own menu");
  const back = `/_fabric/copy?from=${encodeURIComponent(origin)}`,
    ok = await allowed(visit, back),
    { files, seed, title, version } = await askSite(`${origin}/_fabric/copy`, undefined, 5_000_000);
  if (!files || !/^[0-9a-f]{40}$/.test(version)) throw new Refused(502, "That site has no app that can be copied");
  return makeApp(visit, { files, seed, title: String(title), from: origin, base: { url: `${origin}/_fabric/git`, oid: version } }, undefined, back, ok);
}
function oneOnly({ env }) {
  if (!env.HOME) throw new Refused(409, `This site holds one app.${env.COPIES_AT ? ` Others can be made at ${env.COPIES_AT}` : ""}`);
}

// --- In the Meter called "all" ---

const inMeter = {
  /** Who may make a new app, and how many a day. The Worker's vars, until an admin changes them. */
  async newApps() {
    const given = (name, fallback, most) => {
      const text = this.env[name], value = text === undefined || text === "" ? NaN : Math.floor(Number(text));
      return Number.isFinite(value) ? Math.min(Math.max(value, 0), most) : fallback;
    };
    return {
      each: given("NEW_APPS_EACH", NEW_APPS.each, LIMITS.each),
      all: given("NEW_APPS_ALL", NEW_APPS.all, LIMITS.all),
      who: WHO.includes(this.env.NEW_APPS_WHO) ? this.env.NEW_APPS_WHO : NEW_APPS.who,
      ...(await this.ctx.storage.get("newApps")),
    };
  },
  /** For admins: changes the settings of new apps, and gives them all back. */
  changeNewApps(changes) {
    return outcome(async () => {
      const next = {};
      for (const name of ["each", "all"])
        if (changes[name] !== undefined) {
          const value = changes[name];
          if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > LIMITS[name])
            throw new Refused(400, `That limit has to be a whole number from 0 to ${LIMITS[name].toLocaleString("en")}`);
          next[name] = value;
        }
      if (changes.who !== undefined) {
        if (!WHO.includes(changes.who)) throw new Refused(400, "That isn't one of the ways to let people make apps");
        next.who = changes.who;
      }
      await this.ctx.storage.put("newApps", { ...((await this.ctx.storage.get("newApps")) ?? {}), ...next });
      return this.newApps();
    });
  },
};

const methods = {
  /** What a fork starts with: the live code, and only the data that the app's share() gives. */
  copy() {
    return outcome(async () => {
      const about = this.need(),
        files = this.files("live");
      if (!this.read("live")) throw new Refused(409, "This app has no version that starts yet");
      let seed = {};
      try {
        seed = await within(10_000, (await load(this.env, files)).share(new Store(this.log, "", {})));
        if (JSON.stringify(seed).length > 1_000_000) seed = {};
      } catch (error) {
        console.warn("share()", error);
      }
      // A draft has no repository to fork, so its copy starts where it did.
      const base = about.draft ? about.base : { repo: about.id, oid: this.read("live") };
      return { files, seed, base, title: about.title };
    });
  },
};

const forking = (site) => `## Fork it

\`POST ${site}/_fabric/fork\` with JSON \`{ "title": "...", "files": { "app/index.js": "..." } }\`. Leave out \`files\` for a plain copy, or send all of them to change it.
The answer has \`url\`, where the fork runs, and \`enter\`, which makes one browser its owner. \`enter\` works once, for five minutes, so give it to the person you work for and to nobody else.
The owner of a fork pairs an agent of their own with it, such as you, or connects a model account of their own for the agent in its page. This site's account doesn't pay for forks.
A fork is a draft for seven days. Its owner keeps it by choosing Save in it. \`problem\` says why the code doesn't start, if it doesn't.
If the answer is 401, it has \`signIn\`: give that address to the person you work for, to open and sign in (or make a passkey). Then try again. A 403 with \`requestAccess\` means the person needs to verify their email and wait for admin approval at that address. A 403 without it means new apps are off for now. A 429 means the day's limit is reached; try again tomorrow.
`;
const forkingElsewhere = (site, at) =>
  at
    ? `## Fork it

This site holds one app, so a fork runs at ${at}. \`POST ${at}/_fabric/copy\` with JSON \`{ "from": "${site}" }\`.
The answer has \`url\`, where the fork runs, and \`enter\`, which makes one browser its owner. \`enter\` works once, for five minutes, so give it to the person you work for and to nobody else.
A fork is a draft for seven days. Its owner keeps it by choosing Save in it.
If the answer is 401, it has \`signIn\`: give that address to the person you work for, to open and sign in. Then try again.
`
    : `## Fork it

This site holds one app. To fork it, host a clone yourself.
`;

const howToFork = ({ env, url }) => (env.HOME ? forking(url.origin) : forkingElsewhere(url.origin, env.COPIES_AT));

export default {
  site: {
    "GET /_fabric/fork": (visit) => plain(howToFork(visit), forAnyone.headers),
    "POST /_fabric/start": start,
    "POST /_fabric/fork": fork(() => "home", async ({ homepage }) => unwrap(await homepage.copy())),
    "GET /_fabric/copy": (visit) => visit.page("copies/copy"),
    "POST /_fabric/copy": { outside: true, run: copyFrom },
  },
  app: {
    "GET /_fabric/fork": (visit) => plain(howToFork(visit), forAnyone.headers),
    "POST /_fabric/start": start,
    "POST /_fabric/fork": fork(({ id }) => id, async ({ app }) => unwrap(await app.copy()), ({ id }) => `/_fabric/copy?app=${id}`),
    /** What another site makes a copy from. It runs the app's share(), so each read is counted. */
    async "GET /_fabric/copy"(visit) {
      const { env, app } = visit,
        { full } = await env.METER.getByName("public").take([
          [`copy:${visit.id}`, 60],
          [`ip:${await visit.visitor()}`, 200],
          ["all", 20_000],
        ]);
      if (full) throw new Refused(429, "Too many copies of this app today. Try again tomorrow");
      const { files, seed, title, base } = unwrap(await app.copy());
      return json({ files, seed, title, version: base.oid }, forAnyone);
    },
  },
  objects: { App: { methods }, Meter: { methods: inMeter } },
  about: [{ on: ["app", "site"], in: "sections", place: 10, text: howToFork }],
  names: [{ on: ["app", "site"], names: () => ({ fork: "/_fabric/fork" }) }],
};
