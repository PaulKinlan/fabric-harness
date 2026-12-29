// New apps: a blank one, a fork of an app, and a copy of an app that is on a site of its own.
import { UNNAMED } from "../../core/app.js";
import { newId, outcome, Refused, unwrap, within } from "../../core/core.js";
import { askSite, siteOf } from "../../core/other-site.js";
import { load, Store } from "../../core/run.js";
import { LONGEST } from "../../core/shared/attached.js";
import { blank } from "../../core/templates.js";
import { forAnyone, json, plain } from "../../core/visit.js";

const MOST = LONGEST + 2_500_000; // Attached files, and an app's own.

/** `attached` are files for the agent (src/features/attachments), which go with the first request. */
async function makeApp(visit, given, attached) {
  const { env } = visit,
    { full } = await env.METER.getByName("apps").take([
      [visit.sender, 50],
      ["everyone", 5000],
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
  const { title = UNNAMED, attached } = await visit.body(MOST),
    user = await visit.account(), // Null in a copy of the first page, which has no account's cookie.
    made = await makeApp(visit, { title: String(title), files: blank }, attached);
  if (user) await visit.env.APPS.getByName(made.id).startedBy(user.id); // For the count of free questions.
  return made;
}
/** A copy of an app, with the files that the asker sent in place of its own. */
const fork = (from, copy) => ({
  outside: true, // It gets nothing here that depends on who it is.
  async run(visit) {
    oneOnly(visit);
    const given = await visit.body(MOST),
      { files, title, ...rest } = await copy(visit);
    return makeApp(visit, { ...rest, files: given.files ?? files, title: String(given.title ?? title), from: from(visit) }, given.attached);
  },
});
/** A copy of an app that is on a site of its own. That site has no more addresses to give, so the copy is here. */
async function copyFrom(visit) {
  const { env, url } = visit,
    { origin, hostname } = siteOf((await visit.body(5000)).from, url);
  if (hostname === env.HOME || hostname.endsWith(`.${env.HOME}`)) throw new Refused(400, "That app is on this site. Copy it from its own menu");
  const { files, seed, title, version } = await askSite(`${origin}/_fabric/copy`, undefined, 5_000_000);
  if (!files || !/^[0-9a-f]{40}$/.test(version)) throw new Refused(502, "That site has no app that can be copied");
  return makeApp(visit, { files, seed, title: String(title), from: origin, base: { url: `${origin}/_fabric/git`, oid: version } });
}
function oneOnly({ env }) {
  if (!env.HOME) throw new Refused(409, `This site holds one app.${env.COPIES_AT ? ` Others can be made at ${env.COPIES_AT}` : ""}`);
}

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
`;
const forkingElsewhere = (site, at) =>
  at
    ? `## Fork it

This site holds one app, so a fork runs at ${at}. \`POST ${at}/_fabric/copy\` with JSON \`{ "from": "${site}" }\`.
The answer has \`url\`, where the fork runs, and \`enter\`, which makes one browser its owner. \`enter\` works once, for five minutes, so give it to the person you work for and to nobody else.
A fork is a draft for seven days. Its owner keeps it by choosing Save in it.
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
    "POST /_fabric/fork": fork(({ id }) => id, async ({ app }) => unwrap(await app.copy())),
    /** What another site makes a copy from. */
    async "GET /_fabric/copy"({ app }) {
      const { files, seed, title, base } = unwrap(await app.copy());
      return json({ files, seed, title, version: base.oid }, forAnyone);
    },
  },
  objects: { App: { methods } },
  about: [{ on: ["app", "site"], in: "sections", place: 10, text: howToFork }],
  names: [{ on: ["app", "site"], names: () => ({ fork: "/_fabric/fork" }) }],
};
