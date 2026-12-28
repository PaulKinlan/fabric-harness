// Moving an app from one site to another, and opening the one app of a site of its own. `app` is the Durable Object of the app.
import cordisFiles from "../../dist/templates/cordis.json";
import { newId, random, readBytes, Refused, sha256 } from "./core.js";
import { createRepo, withRepo } from "./git.js";
import { projectCommit, projectPack } from "./project.js";

export const NOBODY = "nobody"; // Owns an app until someone comes with the setup code. Nobody can sign in as this.
const DAY = 86_400_000,
  PAGE = 2_000_000; // Characters of data in one answer.

// --- A site with one app ---

/** Makes the app from the files that were deployed, or a blank one when there are none. After a new deploy, takes in its commits. */
export async function open(app) {
  const about = app.read("about");
  if (about && app.read("deployed") === projectCommit) return;
  const pack = await projectPack(app.env);
  if (!about) {
    const id = app.read("id") ?? newId();
    app.write("id", id); // So that a try that fails halfway doesn't leave a repository behind.
    await createRepo(app.env, id);
    const { oid, files, blank } = await withRepo(app.env, id, async (repo) => {
      await repo.takePack(pack);
      await repo.startFrom(projectCommit);
      const files = await repo.files(projectCommit),
        blank = !files["app/index.js"],
        oid = blank ? await repo.commit(files, cordisFiles, "A blank page") : projectCommit;
      if (!(await repo.push({ force: true }))) throw new Refused(503, "The app's repository couldn't be written. Try again");
      return { oid, blank, files: blank ? cordisFiles : files };
    });
    app.ctx.storage.transactionSync(() => {
      app.write("about", { id, owner: NOBODY, harness: files["agent/plugins/loop.js"] ? "cordis" : "pi", title: "My app", from: null, made: Date.now(), draft: false });
      app.write("deployed", projectCommit);
      if (blank) app.write("blank", oid);
      app.step({ oid, message: blank ? "A blank page" : "The first deploy", by: NOBODY });
    });
    return void (await app.settle(oid, files));
  }
  await withRepo(app.env, about.id, async (repo) => {
    const head = await repo.head();
    if (head && !(await repo.has(projectCommit))) {
      await repo.takePack(pack);
      // What was changed on the site stays, unless the deploy has it too.
      if (await repo.comesAfter(projectCommit, head)) {
        await repo.startFrom(projectCommit);
        if (!(await repo.push())) throw new Refused(503, "The app's repository couldn't be written. Try again");
        app.step({ oid: projectCommit, message: "Deployed a new version", by: about.owner });
        await app.settle(projectCommit, await repo.files(projectCommit));
      } else console.warn("The app has changes that this deploy doesn't have, so its repository stays as it is");
    }
  });
  app.write("deployed", projectCommit);
}

// A code works for one owner. A new one lets someone in again who has lost their passkey.
async function setupHash(app, code) {
  const right = String(app.env.SETUP_CODE ?? "").trim();
  if (right.length < 12) throw new Refused(503, "This site has no setup code yet. Add a secret named SETUP_CODE to its Worker, with 12 characters or more");
  const hash = await sha256(right);
  if ((await sha256(String(code ?? "").trim())) !== hash || app.read("setup") === hash) throw new Refused(403, "That setup code is wrong, or was used already");
  return hash;
}
export async function takeOver(app, person, code) {
  const about = app.need(),
    hash = await setupHash(app, code);
  app.ctx.storage.transactionSync(() => {
    app.write("setup", hash);
    app.write("about", { ...about, owner: person.id });
    for (const table of ["data", "log"]) app.sql.exec(`UPDATE ${table} SET scope = ? WHERE scope = ?`, `user:${person.id}`, `user:${NOBODY}`);
    app.sql.exec("UPDATE steps SET by = ? WHERE by = ?", person.id, NOBODY);
  });
}

// --- Leaving ---

/** Lets another site fetch the app, with the data that everyone shares and the owner's own. */
export async function moveCode(app, who) {
  if (app.need(who).draft) throw new Refused(409, "Save the app first. It then has a repository to move");
  const secret = random();
  app.write("move", { hash: await sha256(secret), until: Date.now() + DAY });
  return secret;
}
/** One page of the app's data, after the record `after`. The first page has the rest of the app too. `done` ends it. */
export async function leave(app, { secret, after = null, done }) {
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

/** Asks another Selvedge site for JSON. */
export async function askSite(address, body, most = 20_000_000) {
  let response;
  try {
    response = await fetch(address, { redirect: "manual", signal: AbortSignal.timeout(30_000), ...(body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  } catch {
    throw new Refused(502, `${new URL(address).host} didn't answer`);
  }
  let answer;
  try {
    answer = JSON.parse(new TextDecoder().decode(await readBytes(response, most)));
  } catch {
    // Not a Selvedge site.
  }
  if (!response.ok || !answer) throw new Refused(502, answer?.error ? `${new URL(address).host} says: ${answer.error}` : `${new URL(address).host} isn't a Selvedge site that can do this`);
  return answer;
}
/** The address of another site: https, and http only for trying things out on one computer. */
export function siteOf(address, here) {
  const url = URL.canParse(String(address)) ? new URL(address) : null;
  if (!url || (url.protocol !== "https:" && !(url.protocol === "http:" && here.protocol === "http:")) || url.username || url.password) throw new Refused(400, "That isn't the address of a site");
  return url;
}

/** Brings an app here from the site that `code` is for, in place of a blank one or of an older version of the same app. */
export async function arrive(app, { who, setup, code }, here) {
  if (setup === undefined) app.need(who);
  else await setupHash(app, setup);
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
