// Moving an app from one site to another, with a move code. `app` is the Durable Object of the app.
import { outcome, random, Refused, sha256, unwrap } from "../../core/core.js";
import { withRepo } from "../../core/git.js";
import { askSite, siteOf } from "../../core/other-site.js";

const DAY = 86_400_000,
  PAGE = 2_000_000; // Characters of data in one answer.

// --- Leaving ---

/** Lets another site fetch the app, with the data that everyone shares and the owner's own. */
async function moveCode(app, who) {
  if (app.need(who).draft) throw new Refused(409, "Save the app first. It then has a repository to move");
  const secret = random();
  app.write("move", { hash: await sha256(secret), until: Date.now() + DAY });
  return secret;
}
/** One page of the app's data, after the record `after`. The first page has the rest of the app too. `done` ends it. */
async function leave(app, { secret, after = null, done }) {
  const { owner, title, harness } = app.need(),
    move = app.read("move");
  if (!move || move.until < Date.now() || move.hash !== (await sha256(String(secret)))) throw new Refused(403, "That move code has been used, or is too old. Make a new one in the app's menu");
  if (done) {
    app.sql.exec("DELETE FROM meta WHERE name = 'move'");
    return {};
  }
  const own = `user:${owner}`,
    scopeOf = (mine) => (mine ? own : ""),
    data = [];
  let size = 0,
    more = false;
  for (const { scope, key, value } of app.sql.exec("SELECT scope, key, value FROM data WHERE scope IN ('', ?) AND (scope, key) > (?, ?) ORDER BY scope, key", own, ...(after ? [scopeOf(after[0]), String(after[1])] : ["", ""]))) {
    if (size > PAGE) {
      more = true;
      break;
    }
    data.push([scope === own, key, value]);
    size += key.length + value.length;
  }
  return {
    data,
    more,
    ...(!after && { title, harness, head: app.read("head"), steps: app.sql.exec("SELECT n, oid, turn, message, at, undoes, undone FROM steps ORDER BY n").toArray() }),
  };
}

// --- Arriving ---

/** Brings an app here from the site that `code` is for, in place of a blank one or of an older version of the same app. */
async function arrive(app, { who, setup, code }, here) {
  if (setup === undefined) app.need(who);
  else await app.checkSetup(setup);
  const from = siteOf(code, here),
    secret = from.hash.slice(1),
    { id, owner } = app.need();
  if (!secret) throw new Refused(400, "That isn't a move code");
  const { sql } = app;
  if (sql.exec("SELECT count(*) AS n FROM data").one().n) throw new Refused(409, "This site has data of its own already, and bringing an app would replace it");
  sql.exec("DROP TABLE IF EXISTS bringing");
  sql.exec("CREATE TABLE bringing (scope TEXT, key TEXT, value TEXT)");
  try {
    let first,
      after = null;
    for (;;) {
      const page = await askSite(`${from.origin}/_fabric/move`, { secret, after });
      first ??= page;
      for (const [mine, key, value] of page.data) sql.exec("INSERT INTO bringing VALUES (?, ?, ?)", mine ? `user:${owner}` : "", key, value);
      if (!page.more) break;
      after = page.data.at(-1);
    }
    const { oid, files, extra } = await withRepo(app.env, id, async (repo) => {
      const mine = await repo.head(),
        theirs = first.head;
      await repo.takeFrom(`${from.origin}/_fabric/git`);
      if (!(await repo.has(theirs))) throw new Refused(502, "The app's repository didn't come along. Try again");
      if (mine === theirs || (await repo.comesAfter(mine, theirs))) return { oid: mine, files: await repo.files(mine), extra: mine !== theirs };
      const blank = app.read("blank") === mine;
      if (!blank && !(await repo.comesAfter(theirs, mine))) throw new Refused(409, "The app changed here and there. Merge the two with git first, and deploy that");
      await repo.startFrom(theirs);
      if (!(await repo.push({ force: blank }))) throw new Refused(409, "The app's repository couldn't be written. Try again");
      return { oid: theirs, files: await repo.files(theirs) };
    });
    app.ctx.storage.transactionSync(() => {
      sql.exec("INSERT INTO data SELECT scope, key, value FROM bringing");
      sql.exec("DELETE FROM log");
      sql.exec("DELETE FROM steps");
      for (const { n, oid, turn, message, at, undoes, undone } of first.steps)
        sql.exec("INSERT INTO steps (n, oid, turn, message, at, by, undoes, undone) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", n, oid, turn, message, at, owner, undoes, undone);
      if (extra) app.step({ oid, message: "Changed before the first deploy", by: owner });
      sql.exec("DELETE FROM meta WHERE name IN ('blank', 'turn')");
      app.write("about", { ...app.need(), title: String(first.title).slice(0, 200), harness: first.harness === "pi" ? "pi" : "cordis" });
    });
    const { problem } = await app.settle(oid, files);
    await askSite(`${from.origin}/_fabric/move`, { secret, done: true }).catch((error) => console.warn("The move code still works", error));
    return { title: first.title, problem };
  } finally {
    sql.exec("DROP TABLE IF EXISTS bringing");
  }
}

const methods = {
  moveCode(who) {
    return outcome(() => moveCode(this, who));
  },
  leave(asked) {
    return outcome(() => leave(this, asked));
  },
  arrive(given, here) {
    return outcome(() => this.inTurn(() => arrive(this, given, new URL(here))));
  },
};

export default {
  site: { "GET /move": (visit) => visit.page("move/move") },
  app: {
    /** Another site asks this, with a move code. */
    "POST /_fabric/move": { outside: true, run: async (visit) => unwrap(await visit.app.leave(await visit.body(10_000))) },
    "POST /_fabric/api/move-code": async (visit) => ({ code: `${visit.url.origin}/_fabric/move#${unwrap(await visit.app.moveCode(await visit.me()))}` }),
  },
  one: {
    async "POST /_fabric/api/bring"(visit) {
      const { setup, code } = await visit.body();
      return unwrap(await visit.app.arrive({ who: await visit.me(), setup, code }, visit.url.href));
    },
  },
  objects: { App: { methods } },
  about: [
    {
      on: ["app"],
      in: "sections",
      place: 20,
      text: ({ url }) => `## Host it yourself

A clone is a whole site for this one app. With Node 22 and a Cloudflare account on the Workers Paid plan:

    git clone ${url.origin}/_fabric/git my-app
    cd my-app
    npm install
    npm run deploy

It prints a link that makes one person the owner. The app's data comes along when its owner makes a move code in the app's menu, and you add \`-- --bring '<code>'\` to the last command.
`,
    },
  ],
};
